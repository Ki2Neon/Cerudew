//! Estimate residual camera roll, not orientation. Reject weak or conflicting
//! line sets. The result is a proposal until the user accepts the angle.
use image::{
    imageops::{grayscale, thumbnail},
    RgbaImage,
};
use imageproc::{
    edges::canny,
    hough::{detect_lines, LineDetectionOptions},
};

pub fn estimate(image: &RgbaImage) -> Option<f32> {
    let scale = (900. / image.width().max(image.height()) as f32).min(1.);
    let (w, h) = (
        (image.width() as f32 * scale).round() as u32,
        (image.height() as f32 * scale).round() as u32,
    );
    if w.min(h) < 32 {
        return None;
    }
    let gray = grayscale(&thumbnail(image, w, h));
    let edges = canny(&gray, 45., 100.);
    let lines = detect_lines(
        &edges,
        LineDetectionOptions {
            vote_threshold: (w.max(h) / 9).max(22),
            suppression_radius: 3,
        },
    );
    let mut votes = [0u32; 45];
    for l in lines {
        let a = (l.angle_in_degrees as i32 + 45) % 90 - 45;
        if (-22..=22).contains(&a) {
            votes[(a + 22) as usize] += 1;
        }
    }
    let (i, &n) = votes.iter().enumerate().max_by_key(|(_, n)| *n)?;
    if n < 2
        || n * 3 < votes.iter().sum::<u32>()
        || votes
            .iter()
            .enumerate()
            .any(|(j, &k)| j.abs_diff(i) > 2 && k * 4 >= n * 3)
    {
        return None;
    }
    // Refine the integer peak using projections on both axes. Long edges
    // accumulate in fewer bins when their residual angle approaches zero.
    let points: Vec<_> = edges
        .enumerate_pixels()
        .filter(|(_, _, p)| p[0] != 0)
        .map(|(x, y, _)| (x as f32, y as f32))
        .collect();
    let mut best = (0u64, 0.);
    for step in -9..=9 {
        let angle = (i as f32 - 22.) + step as f32 / 10.;
        let (s, c) = angle.to_radians().sin_cos();
        let mut counts = [[0u32; 3000]; 2];
        let mut score = 0u64;
        for &(x, y) in &points {
            for (bins, v) in counts.iter_mut().zip([x * c + y * s, y * c - x * s]) {
                let b = &mut bins[(v.round() as i32 + 1450) as usize];
                score += u64::from(*b);
                *b += 1;
            }
        }
        if score > best.0 {
            best = (score, angle);
        }
    }
    Some(-best.1)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn corrects_roll_and_rejects_uniform_images() {
        let lines = RgbaImage::from_fn(520, 430, |x, y| {
            let level = (y as f32 - x as f32 * 0.105).rem_euclid(36.);
            let v = if level < 4. { 0 } else { 255 };
            image::Rgba([v, v, v, 255])
        });
        let angle = estimate(&lines).unwrap();
        assert!((angle + 6.).abs() < 0.4, "{angle}");
        assert!(estimate(&RgbaImage::new(100, 100)).is_none());
    }
}
