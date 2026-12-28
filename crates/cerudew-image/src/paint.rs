//! Vector and text rasterization shared by the native compositor and WebView
//! overlay tiles. Opacity applies once per stroke, including self-crossings.
use cerudew_core::image_edit::{
    Alignment, ArrowHead, Caption, Kind, Matrix, Object, Point, Result, Style,
};
use cosmic_text::{
    Align, Attrs, Buffer, Color as TextColor, Family, FontSystem, Metrics, Shaping, SwashCache,
    Weight,
};
use tiny_skia::{
    FillRule, FilterQuality, LineCap, LineJoin, Paint, PathBuilder, Pixmap, PixmapPaint, Rect,
    Stroke, StrokeDash, Transform,
};

pub fn transform(m: Matrix) -> Transform {
    let [a, b, c, d, e, f] = m.0;
    Transform::from_row(a, b, c, d, e, f)
}
fn paint(color: u32) -> Paint<'static> {
    let mut p = Paint::default();
    p.set_color_rgba8((color >> 16) as u8, (color >> 8) as u8, color as u8, 255);
    p
}
fn path(obj: &Object) -> PathBuilder {
    let mut p = PathBuilder::new();
    let (w, h) = obj.size;
    let Some(bounds) = Rect::from_xywh(0., 0., w, h) else {
        return p;
    };
    match obj.kind {
        Kind::Rounded => {
            let r = w.min(h) * 0.18;
            p.move_to(r, 0.);
            p.line_to(w - r, 0.);
            p.quad_to(w, 0., w, r);
            p.line_to(w, h - r);
            p.quad_to(w, h, w - r, h);
            p.line_to(r, h);
            p.quad_to(0., h, 0., h - r);
            p.line_to(0., r);
            p.quad_to(0., 0., r, 0.);
            p.close();
        }
        Kind::Rect => p.push_rect(bounds),
        Kind::Ellipse => p.push_oval(bounds),
        Kind::Triangle => {
            p.move_to(w / 2., 0.);
            p.line_to(w, h);
            p.line_to(0., h);
            p.close();
        }
        _ => {
            let first = obj.points[0];
            p.move_to(first.x, first.y);
            for pt in obj.points.iter().skip(1) {
                p.line_to(pt.x, pt.y);
            }
            if obj.kind == Kind::Polygon {
                p.close();
            }
        }
    }
    p
}
fn head(pix: &mut Pixmap, obj: &Object, start: Point, end: Point, t: Transform) {
    let (dx, dy) = (end.x - start.x, end.y - start.y);
    let length = dx.hypot(dy);
    if length < 0.01 {
        return;
    }
    let (x, y) = (dx / length, dy / length);
    let n = obj.style.head_length(length);
    let (a, b) = (end.x - x * n, end.y - y * n);
    let mut p = PathBuilder::new();
    p.move_to(a - y * n * 0.5, b + x * n * 0.5);
    p.line_to(end.x, end.y);
    p.line_to(a + y * n * 0.5, b - x * n * 0.5);
    if obj.style.head == ArrowHead::Diamond {
        p.line_to(a - x * n, b - y * n);
    }
    let paint = paint(obj.style.stroke);
    if obj.style.head == ArrowHead::Open {
        if let Some(path) = p.finish() {
            pix.stroke_path(
                &path,
                &paint,
                &Stroke {
                    width: obj.style.thickness,
                    line_cap: LineCap::Round,
                    line_join: LineJoin::Round,
                    ..Default::default()
                },
                t,
                None,
            );
        }
    } else {
        p.close();
        if let Some(path) = p.finish() {
            pix.fill_path(&path, &paint, FillRule::Winding, t, None);
        }
    }
}
/// Union of pressure-sensitive disks and tangential quads. A single fill
/// avoids extra alpha where successive pointer samples overlap.
pub fn brush(obj: &Object) -> Option<tiny_skia::Path> {
    let mut path = PathBuilder::new();
    let width = |p: Point| obj.style.thickness * 0.5 * p.pressure.clamp(0.08, 1.);
    let mut prev = None::<Point>;
    for cur in obj.points.iter().map(|&p| obj.path_matrix.apply(p)) {
        let radius = width(cur);
        if let Some(old) = prev {
            let (dx, dy) = (cur.x - old.x, cur.y - old.y);
            let len = dx.hypot(dy);
            if len <= 1e-4 {
                continue;
            }
            let (nx, ny) = (-dy / len, dx / len);
            let r = width(old);
            path.move_to(old.x - nx * r, old.y - ny * r);
            path.line_to(cur.x - nx * radius, cur.y - ny * radius);
            path.line_to(cur.x + nx * radius, cur.y + ny * radius);
            path.line_to(old.x + nx * r, old.y + ny * r);
            path.close();
        }
        path.push_circle(cur.x, cur.y, radius);
        prev = Some(cur);
    }
    path.finish()
}
fn fonts() -> std::sync::MutexGuard<'static, FontSystem> {
    use std::sync::{Mutex, OnceLock};
    static FONTS: OnceLock<Mutex<FontSystem>> = OnceLock::new();
    FONTS
        .get_or_init(|| Mutex::new(FontSystem::new()))
        .lock()
        .unwrap_or_else(|p| p.into_inner())
}
fn text_buffer(
    fonts: &mut FontSystem,
    st: &Style,
    text: &str,
    size: f32,
    width: f32,
    height: Option<f32>,
) -> Buffer {
    let family = if st.font.is_empty() {
        Family::SansSerif
    } else {
        Family::Name(&st.font)
    };
    let attrs = Attrs::new().family(family).weight(if st.bold {
        Weight::BOLD
    } else {
        Weight::NORMAL
    });
    let mut buffer = Buffer::new(fonts, Metrics::new(size, size * 1.3));
    buffer.set_size(Some(width), height);
    let align = match st.align {
        Alignment::Left => Align::Left,
        Alignment::Center => Align::Center,
        Alignment::Right => Align::Right,
    };
    buffer.set_text(text, &attrs, Shaping::Advanced, Some(align));
    buffer.shape_until_scroll(fonts, false);
    buffer
}
pub fn caption(style: &Style, text: String, width: f32) -> Result<Caption> {
    if !style.valid() || text.len() > 65536 || !(1.0..=131072.).contains(&width) {
        return Err("invalid_object");
    }
    let buffer = text_buffer(&mut fonts(), style, &text, style.font_size, width, None);
    let rows = buffer.layout_runs().count();
    Ok(Caption { text, rows })
}
fn text(pix: &mut Pixmap, obj: &Object, scale: f32, margin: f32) -> Result<()> {
    let mut fonts = fonts();
    let st = &obj.style;
    let size = (st.font_size * scale).clamp(1., 2048.);
    let (w, h) = (obj.size.0 * scale, obj.size.1 * scale);
    let mut buffer = text_buffer(&mut fonts, st, &obj.text, size, w, Some(h));
    if let (Some(bg), Some(r)) = (st.fill, Rect::from_xywh(margin, margin, w, h)) {
        pix.fill_rect(r, &paint(bg), Transform::identity(), None);
    }
    let mut ink = Pixmap::new(pix.width(), pix.height()).ok_or("image_dimensions")?;
    let mut cache = SwashCache::new();
    let col = TextColor::rgb(
        (st.stroke >> 16) as u8,
        (st.stroke >> 8) as u8,
        st.stroke as u8,
    );
    let outline_width = (st.thickness * scale / 2.).round().clamp(1., 16.) as i32;
    let offset = margin.round() as i32;
    let iw = ink.width() as i32;
    let ih = ink.height() as i32;
    let mut outline = st.outline.map(|_| vec![0u8; (iw * ih) as usize]);
    buffer.draw(&mut fonts, &mut cache, col, |x, y, w, h, c| {
        for row in y + offset..y + offset + h as i32 {
            for col in x + offset..x + offset + w as i32 {
                if row < 0 || row >= ih || col < 0 || col >= iw {
                    continue;
                }
                let idx = (row * iw + col) as usize;
                ink.pixels_mut()[idx] =
                    tiny_skia::ColorU8::from_rgba(c.r(), c.g(), c.b(), c.a()).premultiply();
                if let Some(mask) = outline.as_mut() {
                    for dy in -outline_width..=outline_width {
                        if !(0..ih).contains(&(row + dy)) {
                            continue;
                        }
                        let radius =
                            ((outline_width * outline_width - dy * dy) as f32).sqrt() as i32;
                        let start = (row + dy) * iw;
                        for a in &mut mask[(start + (col - radius).max(0)) as usize
                            ..=(start + (col + radius).min(iw - 1)) as usize]
                        {
                            *a = (*a).max(c.a());
                        }
                    }
                }
            }
        }
    });
    if let (Some(mask), Some(rgb)) = (outline, st.outline) {
        let mut edge = Pixmap::new(pix.width(), pix.height()).ok_or("image_dimensions")?;
        for (p, a) in edge.pixels_mut().iter_mut().zip(mask) {
            *p = tiny_skia::ColorU8::from_rgba((rgb >> 16) as u8, (rgb >> 8) as u8, rgb as u8, a)
                .premultiply();
        }
        pix.draw_pixmap(
            0,
            0,
            edge.as_ref(),
            &PixmapPaint::default(),
            Transform::identity(),
            None,
        );
    }
    pix.draw_pixmap(
        0,
        0,
        ink.as_ref(),
        &PixmapPaint::default(),
        Transform::identity(),
        None,
    );
    Ok(())
}

pub fn raster(obj: &Object, requested: f32) -> Result<Pixmap> {
    let m = obj.margin();
    let (r, _) = obj.ink_box();
    let (w, h) = (r.w + 2. * m, r.h + 2. * m);
    let scale = requested
        .min(8192. / w.max(h))
        .min((16_000_000. / (w * h)).sqrt())
        .min(32.);
    let mut pix = Pixmap::new((w * scale).ceil() as u32, (h * scale).ceil() as u32)
        .ok_or("image_dimensions")?;
    let t = transform(Matrix::translate(m - r.x, m - r.y).then(Matrix::scale(
        pix.width() as f32 / w,
        pix.height() as f32 / h,
    )));
    let st = &obj.style;
    if obj.kind == Kind::Text {
        text(&mut pix, obj, scale, m * scale)?;
    } else if obj.kind.stroke() {
        if let Some(path) = brush(obj) {
            pix.fill_path(&path, &paint(st.stroke), FillRule::Winding, t, None);
        }
    } else if let Some(path) = path(obj).finish() {
        // Transform the centreline first: widths, dash intervals and arrow
        // heads are measured only after the geometry has been resized.
        let path = path
            .transform(transform(obj.path_matrix))
            .ok_or("invalid_transform")?;
        if let Some(fill) = st.fill.filter(|_| !obj.kind.line()) {
            pix.fill_path(&path, &paint(fill), FillRule::EvenOdd, t, None);
        }
        let dash = if st.dashed {
            StrokeDash::new(vec![st.thickness * 3., st.thickness * 2.], 0.)
        } else {
            None
        };
        pix.stroke_path(
            &path,
            &paint(st.stroke),
            &Stroke {
                width: st.thickness,
                dash,
                line_cap: LineCap::Round,
                line_join: LineJoin::Round,
                ..Default::default()
            },
            t,
            None,
        );
        if matches!(obj.kind, Kind::Arrow | Kind::DoubleArrow) {
            let (start, end) = obj.segment().ok_or("invalid_object")?;
            head(&mut pix, obj, start, end, t);
            if obj.kind == Kind::DoubleArrow {
                head(&mut pix, obj, end, start, t);
            }
        }
    }
    if st.opacity < 1. {
        for b in pix.data_mut() {
            *b = (*b as f32 * st.opacity).round() as u8;
        }
    }
    Ok(pix)
}

pub fn composite(pix: &mut tiny_skia::PixmapMut<'_>, obj: &Object, view: Matrix) -> Result<()> {
    if !obj.visible {
        return Ok(());
    }
    let (r, ink) = obj.ink_box();
    let matrix = ink.then(obj.placement).then(view);
    let [a, b, c, d, _, _] = matrix.0;
    let tile = raster(obj, a.hypot(b).max(c.hypot(d)))?;
    let m = obj.margin();
    let mapping = Matrix::scale(
        (r.w + 2. * m) / tile.width() as f32,
        (r.h + 2. * m) / tile.height() as f32,
    )
    .then(Matrix::translate(-m, -m))
    .then(matrix);
    pix.draw_pixmap(
        0,
        0,
        tile.as_ref(),
        &PixmapPaint {
            quality: FilterQuality::Bilinear,
            ..Default::default()
        },
        transform(mapping),
        None,
    );
    Ok(())
}

pub fn premultiply(data: &mut [u8]) {
    for p in data.chunks_exact_mut(4) {
        let a = p[3];
        if a == 255 {
            continue;
        }
        for c in &mut p[..3] {
            *c = ((*c as u16 * a as u16 + 127) / 255) as u8;
        }
    }
}
pub fn straight(data: &mut [u8]) {
    for p in data.chunks_exact_mut(4) {
        let a = p[3];
        if a == 255 || a == 0 {
            continue;
        }
        for c in &mut p[..3] {
            *c = ((*c as u16 * 255 + a as u16 / 2) / a as u16).min(255) as u8;
        }
    }
}
