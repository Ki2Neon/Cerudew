//! The model is verified locally and never fetched by the running editor.
//! The sidecar stores the resulting grayscale mask, not the model or a file path.
use crate::models::Model;
use image::{
    imageops::{resize, FilterType},
    GrayImage, RgbaImage,
};
use std::borrow::Cow;

pub const INPUT_SIDE: u32 = 1024;

pub fn resize_input(input: &RgbaImage) -> Cow<'_, RgbaImage> {
    if input.dimensions() == (INPUT_SIDE, INPUT_SIDE) {
        Cow::Borrowed(input)
    } else {
        Cow::Owned(resize(input, INPUT_SIDE, INPUT_SIDE, FilterType::Lanczos3))
    }
}

/// Both BiRefNet variants accept normalized RGB and return unbounded logits.
/// The caller resolves and verifies local model bytes before inference.
pub fn segment(
    input: &RgbaImage,
    model: &Model,
    check: impl Fn() -> Result<(), String>,
) -> Result<GrayImage, String> {
    check()?;
    let size = INPUT_SIDE;
    let means = [0.485, 0.456, 0.406];
    let stds = [0.229, 0.224, 0.225];
    let reduced = resize_input(input);
    let side = size as usize;
    let mut data = vec![0.0; 3 * side * side];
    for (i, p) in reduced.pixels().enumerate() {
        for c in 0..3 {
            data[c * side * side + i] = (p[c] as f32 / 255. - means[c]) / stds[c];
        }
    }
    check()?;
    let values = model.predict(data)?;
    check()?;
    if values.len() != side * side || values.iter().any(|n| !n.is_finite()) {
        return Err("invalid_mask".into());
    }
    to_mask(
        values.into_iter().map(|v| 1. / (1. + (-v).exp())).collect(),
        size,
    )
}

fn to_mask(values: Vec<f32>, size: u32) -> Result<GrayImage, String> {
    let lo = values.iter().copied().fold(f32::INFINITY, f32::min);
    let hi = values.iter().copied().fold(f32::NEG_INFINITY, f32::max);
    // Avoid amplifying weak responses into a full-opacity object.
    // Expect foreground and background
    // before adjusting contrast, and leave any previous mask untouched.
    if hi <= 0.5 || lo >= 0.5 || hi - lo < 1e-6 {
        return Err("no_subject".into());
    }
    GrayImage::from_raw(
        size,
        size,
        values
            .into_iter()
            .map(|v| ((v - lo) * 255. / (hi - lo)).round() as u8)
            .collect(),
    )
    .ok_or_else(|| "invalid_mask".into())
}

#[cfg(test)]
mod tests {
    #[test]
    fn low_saliency_is_not_amplified_into_a_false_foreground() {
        for values in [
            vec![0.000001, 0.12, 0.29, 0.31],
            vec![0.51, 0.55, 0.78, 0.99],
            vec![0.5; 4],
        ] {
            assert_eq!(super::to_mask(values, 2).unwrap_err(), "no_subject");
        }
        assert_eq!(
            super::to_mask(vec![0., 0.25, 0.75, 1.], 2)
                .unwrap()
                .into_raw(),
            [0, 64, 191, 255]
        );
    }
    use super::*;
    use image::Rgba;
    #[test]
    #[ignore = "local inference; prepare Lite first, optionally set CERUDEW_BIREFNET"]
    fn run_models() {
        let img = RgbaImage::from_fn(500, 400, |x, y| {
            if (x as i32 - 250).pow(2) + (y as i32 - 200).pow(2) < 100 * 100 {
                Rgba([190, 42, 28, 255])
            } else {
                Rgba([242, 242, 242, 255])
            }
        });
        let run = |model: Model, side| {
            eprintln!("GPU: {}", model.accelerated());
            let now = std::time::Instant::now();
            let mask = segment(&img, &model, || Ok(())).unwrap();
            eprintln!(
                "{side} inference {:?}, center {}, corner {}",
                now.elapsed(),
                mask.get_pixel(side / 2, side / 2)[0],
                mask.get_pixel(0, 0)[0]
            );
            assert_eq!(mask.dimensions(), (side, side));
            assert!(mask.get_pixel(side / 2, side / 2)[0] > 190);
            assert!(mask.get_pixel(0, 0)[0] < 60);
        };
        let dir =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src-tauri/image-models");
        run(
            crate::models::lite(
                std::fs::File::open(dir.join(crate::models::LITE_FILE)).unwrap(),
                true,
            )
            .unwrap(),
            1024,
        );
        if let Some(file) = std::env::var_os("CERUDEW_BIREFNET") {
            let bytes = std::fs::read(file).unwrap();
            assert!(crate::models::Catalogue::bundled().latest().matches(&bytes));
            run(
                crate::models::load(
                    bytes,
                    &crate::models::Catalogue::bundled().latest().sha256,
                    true,
                )
                .unwrap(),
                1024,
            );
        }
    }
}
