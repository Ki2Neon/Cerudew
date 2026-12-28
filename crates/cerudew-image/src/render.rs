//! One inverse transform maps output pixel centers to the immutable source.
//! Frame and tile renders share the same color, matte and compositing rules.
use super::{paint, Source};
use cerudew_core::image_edit::{Kind, Matrix, Point, Rect, Result, Scene, Tone};
use image::{imageops, GrayImage, Luma, RgbaImage};

#[derive(Clone, Copy)]
pub struct View {
    pub area: Rect,
    pub w: u32,
    pub h: u32,
}
impl View {
    /// A rotated bounding box can exceed the output pixel limit even when
    /// both the source and the committed crop are valid. Only materialize a
    /// display-sized version when showing the area outside that crop.
    pub fn uncropped(scene: &mut Scene, size: (u32, u32), long: u32) -> Result<Self> {
        let (w, h) = scene.validate(size)?.extent;
        let scale = (long as f32 / w.max(h)).min(1.);
        scene.settings.geometry.crop = Rect::FULL;
        scene.settings.geometry.output = Some((
            (w * scale).round().max(1.) as u32,
            (h * scale).round().max(1.) as u32,
        ));
        Self::fit(scene, size, long)
    }

    pub fn fit(scene: &Scene, size: (u32, u32), long: u32) -> Result<Self> {
        let l = scene.validate(size)?;
        let (w, h) = (l.width as f32, l.height as f32);
        let scale = (long as f32 / w.max(h)).min(1.);
        Ok(Self {
            area: Rect { x: 0., y: 0., w, h },
            w: (w * scale).round().max(1.) as u32,
            h: (h * scale).round().max(1.) as u32,
        })
    }
    pub fn tile(scene: &Scene, size: (u32, u32), x: u32, y: u32) -> Result<Self> {
        let l = scene.validate(size)?;
        if x >= l.width || y >= l.height {
            return Err("invalid_tile");
        }
        let (w, h) = ((l.width - x).min(512), (l.height - y).min(512));
        Ok(Self {
            area: Rect {
                x: x as f32,
                y: y as f32,
                w: w as f32,
                h: h as f32,
            },
            w,
            h,
        })
    }
    fn transform(self) -> Matrix {
        Matrix::translate(-self.area.x, -self.area.y).then(Matrix::scale(
            self.w as f32 / self.area.w,
            self.h as f32 / self.area.h,
        ))
    }
}

struct ColorTransform {
    tone: Tone,
    lut: [f32; 256],
    cos: f32,
    sin: f32,
}
impl ColorTransform {
    fn new(t: Tone) -> Self {
        let gamma = t.gamma.recip();
        let gain = t.exposure.exp2();
        let lut = std::array::from_fn(|i| {
            let v = ((i as f32 / 255. * gain - 0.5) * (1. + t.contrast / 100.)
                + 0.5
                + t.brightness / 100.)
                .max(0.);
            255. * v.powf(gamma)
        });
        let (sin, cos) = t.hue.to_radians().sin_cos();
        Self {
            tone: t,
            lut,
            cos: cos * (1. + t.saturation / 100.),
            sin: sin * (1. + t.saturation / 100.),
        }
    }
    fn apply(&self, rgb: &mut [u8; 4]) {
        let t = self.tone;
        let [r, g, b] = [rgb[0], rgb[1], rgb[2]].map(|c| self.lut[c as usize]);
        let y = 0.299 * r + 0.587 * g + 0.114 * b;
        let (u, v) = ((b - y) * 0.564, (r - y) * 0.713);
        let (u, v) = (u * self.cos - v * self.sin, u * self.sin + v * self.cos);
        let l = (y / 255.).clamp(0., 1.);
        let k = y + t.highlights * l * l + t.shadows * (1. - l) * (1. - l);
        rgb[0] = (k + 1.403 * v + t.temperature * 0.65).round() as u8;
        rgb[1] = (k - 0.344 * u - 0.714 * v).round() as u8;
        rgb[2] = (k + 1.773 * u - t.temperature * 0.65).round() as u8;
    }
}
fn neighbors(x: f32, y: f32, w: u32, h: u32) -> [(usize, f32); 4] {
    let x = (x - 0.5).clamp(0., (w - 1) as f32);
    let y = (y - 0.5).clamp(0., (h - 1) as f32);
    let (x0, y0) = (x as u32, y as u32);
    let (fx, fy) = (x - x0 as f32, y - y0 as f32);
    let (x1, y1) = ((x0 + 1).min(w - 1), (y0 + 1).min(h - 1));
    [
        ((y0 * w + x0) as usize, (1. - fx) * (1. - fy)),
        ((y0 * w + x1) as usize, fx * (1. - fy)),
        ((y1 * w + x0) as usize, (1. - fx) * fy),
        ((y1 * w + x1) as usize, fx * fy),
    ]
}
fn sample(img: &RgbaImage, p: Point) -> [u8; 4] {
    let (w, h) = img.dimensions();
    if p.x < 0. || p.y < 0. || p.x >= w as f32 || p.y >= h as f32 {
        return [0; 4];
    }
    if p.x.fract() == 0.5 && p.y.fract() == 0.5 {
        return img.get_pixel(p.x as u32, p.y as u32).0;
    }
    let mut sum = [0.; 4];
    for (i, weight) in neighbors(p.x, p.y, w, h) {
        let pix = &img.as_raw()[i * 4..][..4];
        let alpha = weight * pix[3] as f32;
        for i in 0..3 {
            sum[i] += alpha * pix[i] as f32;
        }
        sum[3] += alpha;
    }
    let [r, g, b, a] = sum;
    if a < 0.5 {
        return [0; 4];
    }
    [
        (r / a).round() as u8,
        (g / a).round() as u8,
        (b / a).round() as u8,
        a.round() as u8,
    ]
}
fn matte(s: &Scene, size: (u32, u32), map: Matrix, view: View) -> Result<Option<GrayImage>> {
    if s.mask.is_none() && s.brushes.is_empty() {
        return Ok(None);
    }
    let inv = map.inverse()?;
    let sigma = (s.settings.feather * (map.0[0].hypot(map.0[1]))).min(64.);
    // Include surrounding samples when blurring an enlarged tile.
    let pad = (sigma * 3.).ceil() as u32;
    let (w, h) = (view.w + pad * 2, view.h + pad * 2);
    let mut gray = if let Some(mask) = &s.mask {
        let tm = inv.then(Matrix::scale(
            mask.width as f32 / size.0 as f32,
            mask.height as f32 / size.1 as f32,
        ));
        GrayImage::from_fn(w, h, |x, y| {
            let p = tm.apply(Point::at(
                x as f32 - pad as f32 + 0.5,
                y as f32 - pad as f32 + 0.5,
            ));
            let v = neighbors(p.x, p.y, mask.width, mask.height)
                .into_iter()
                .map(|(i, k)| mask.pixels[i] as f32 * k)
                .sum::<f32>();
            Luma([v.round() as u8])
        })
    } else {
        GrayImage::from_pixel(w, h, Luma([255]))
    };
    if !s.brushes.is_empty() {
        let mut pix = tiny_skia::Pixmap::new(w, h).ok_or("image_dimensions")?;
        for (p, &alpha) in pix.pixels_mut().iter_mut().zip(gray.as_raw()) {
            *p = tiny_skia::PremultipliedColorU8::from_rgba(alpha, alpha, alpha, 255).unwrap();
        }
        for brush in &s.brushes {
            let m = brush
                .placement
                .then(map)
                .then(Matrix::translate(pad as f32, pad as f32));
            let v = if brush.kind == Kind::Restore { 255 } else { 0 };
            let mut paint = tiny_skia::Paint::default();
            paint.set_color_rgba8(v, v, v, (brush.style.opacity * 255.).round() as u8);
            if let Some(path) = paint::brush(brush) {
                pix.fill_path(
                    &path,
                    &paint,
                    tiny_skia::FillRule::Winding,
                    paint::transform(m),
                    None,
                );
            }
        }
        for (dst, p) in gray.as_mut().iter_mut().zip(pix.pixels()) {
            *dst = p.red();
        }
    }
    if sigma >= 0.1 {
        gray = imageops::fast_blur(&gray, sigma);
    }
    if pad > 0 {
        gray = imageops::crop_imm(&gray, pad, pad, view.w, view.h).to_image();
    }
    Ok(Some(gray))
}

pub fn render(
    source: &Source,
    scene: &Scene,
    view: View,
    compose: bool,
    check: impl Fn() -> Result<()>,
) -> Result<RgbaImage> {
    let size = source.pixels.dimensions();
    let layout = scene.validate(size)?;
    let tr = layout.transform.then(view.transform());
    let [a, b, c, d, _, _] = tr.0;
    let reduction = a.hypot(b).max(c.hypot(d));
    let img = if !compose && reduction * size.0.max(size.1) as f32 <= 1536. {
        &source.proxy
    } else {
        &source.pixels
    };
    let small;
    let img = if compose && reduction < 0.75 {
        // Low-pass before the final affine sample. Premultiply to avoid color
        // bleeding through the transparent edges of an imported PNG.
        let mut pre = (**img).clone();
        paint::premultiply(pre.as_mut());
        let mut res = imageops::resize(
            &pre,
            (size.0 as f32 * reduction).round().max(1.) as u32,
            (size.1 as f32 * reduction).round().max(1.) as u32,
            imageops::FilterType::Lanczos3,
        );
        paint::straight(res.as_mut());
        small = res;
        &small
    } else {
        img.as_ref()
    };
    check()?;
    let inv = tr.inverse()?.then(Matrix::scale(
        img.width() as f32 / size.0 as f32,
        img.height() as f32 / size.1 as f32,
    ));
    let mask = matte(scene, size, tr, view)?;
    check()?;
    let mut out = RgbaImage::new(view.w, view.h);
    let tone =
        (scene.settings.tone != Tone::default()).then(|| ColorTransform::new(scene.settings.tone));
    let bg = scene
        .settings
        .background
        .map(|v| [(v >> 16) as u8, (v >> 8) as u8, v as u8]);
    for (y, row) in out.rows_mut().enumerate() {
        if y % 64 == 0 {
            check()?
        }
        for (x, p) in row.enumerate() {
            let xy = inv.apply(Point::at(x as f32 + 0.5, y as f32 + 0.5));
            let mut pixel = sample(img, xy);
            if let Some(m) = &mask {
                pixel[3] = ((pixel[3] as u16 * m.get_pixel(x as u32, y as u32)[0] as u16 + 127)
                    / 255) as u8;
            }
            if let Some(t) = &tone {
                t.apply(&mut pixel);
            }
            if let Some(bg) = bg {
                let alpha = pixel[3] as u16;
                for i in 0..3 {
                    pixel[i] = ((pixel[i] as u16 * alpha + bg[i] as u16 * (255 - alpha) + 127)
                        / 255) as u8;
                }
                pixel[3] = 255;
            } else if pixel[3] == 0 {
                pixel = [0; 4];
            }
            p.0 = pixel;
        }
    }
    if compose && !scene.objects.is_empty() {
        paint::premultiply(out.as_mut());
        let mut pix = tiny_skia::PixmapMut::from_bytes(out.as_mut(), view.w, view.h)
            .ok_or("image_dimensions")?;
        for obj in &scene.objects {
            check()?;
            paint::composite(&mut pix, obj, tr)?;
        }
        paint::straight(out.as_mut());
    }
    Ok(out)
}
