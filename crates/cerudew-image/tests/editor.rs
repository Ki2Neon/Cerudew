use cerudew_core::image_edit::*;
use cerudew_image::{
    archive, decode, encode,
    render::{render, View},
    Source,
};
use image::{Rgba, RgbaImage};

fn load(w: u32, h: u32) -> (Source, Document) {
    let photo = RgbaImage::from_fn(w, h, |x, y| {
        Rgba([(x % 256) as u8, (y % 256) as u8, 180, 255])
    });
    Source::open(encode(photo, "png").unwrap().0, None).unwrap()
}
fn frame(source: &Source, doc: &Document) -> RgbaImage {
    let v = View::fit(doc.scene(), doc.size(), MAX_EDGE).unwrap();
    render(source, doc.scene(), v, true, || Ok(())).unwrap()
}
#[test]
fn stretching_paths_preserves_ink_width_and_reopens_with_undo() {
    for kind in [
        Kind::Rect,
        Kind::Ellipse,
        Kind::Arrow,
        Kind::DoubleArrow,
        Kind::Pen,
        Kind::Marker,
    ] {
        let (src, mut d) = load(400, 260);
        let shape = matches!(kind, Kind::Rect | Kind::Ellipse);
        let y = if shape { 100. } else { 40. };
        d.apply(Action::Insert(
            kind,
            vec![Point::at(20., 40.), Point::at(160., y)],
            Style {
                stroke: 0xff0000,
                thickness: 6.,
                ..Style::default()
            },
            Default::default(),
        ))
        .unwrap();
        d.apply(Action::Transform(1, Matrix::scale(2., 0.5)))
            .unwrap();
        let image = frame(&src, &d);
        let count = (0..36)
            .filter(|&y| image.get_pixel(180, y)[0] > 240)
            .count();
        assert_eq!(count, 6, "{kind:?} must retain its six-pixel stroke");
        let (png, _) = encode(image.clone(), "png").unwrap();
        let bytes = archive::pack(&d, &src.original, &png).unwrap();
        let (src, mut reopened) = Source::open(png, Some(&bytes)).unwrap();
        assert_eq!(frame(&src, &reopened), image);
        reopened.history(false).unwrap();
        assert_eq!(reopened.scene(), &d.steps()[1]);
        reopened.history(true).unwrap();
        assert_eq!(reopened.scene(), d.scene());
    }
}

#[test]
fn stretching_matches_drawing_at_the_final_points_with_heads_dashes_and_pressure() {
    let stretch = Matrix::scale(2., 0.5);
    for (kind, head) in [
        (Kind::Arrow, ArrowHead::Triangle),
        (Kind::DoubleArrow, ArrowHead::Open),
        (Kind::DoubleArrow, ArrowHead::Diamond),
        (Kind::Pen, ArrowHead::Triangle),
        (Kind::Marker, ArrowHead::Triangle),
    ] {
        let (src, mut stretched) = load(400, 220);
        let (_, mut direct) = load(400, 220);
        let mut points = vec![Point::at(24., 68.), Point::at(170., 198.)];
        if kind.stroke() {
            points[0].pressure = 0.2;
            points.insert(1, Point::at(80., 140.));
            points[1].pressure = 0.6;
        }
        let style = Style {
            thickness: 8.,
            head,
            head_scale: 9.,
            dashed: kind.line(),
            ..Style::default()
        };
        let insert = |points| Action::Insert(kind, points, style.clone(), Caption::default());
        let final_points = points.iter().map(|&p| stretch.apply(p)).collect();
        direct.apply(insert(final_points)).unwrap();
        stretched.apply(insert(points)).unwrap();
        stretched.apply(Action::Transform(1, stretch)).unwrap();
        assert!(
            frame(&src, &stretched) == frame(&src, &direct),
            "resizing changed the ink for {kind:?} {head:?}"
        );
    }
}

#[test]
fn preexisting_v1_scaled_ink_and_the_old_redo_branch_are_preserved() {
    let (src, mut doc) = load(640, 480);
    doc.apply(Action::Insert(
        Kind::Rect,
        vec![Point::at(10., 10.), Point::at(100., 100.)],
        Style::default(),
        Caption::default(),
    ))
    .unwrap();
    // A historical v1 edit scales the complete raster. No path_matrix field
    // is written for its identity path, including the redo checkpoint.
    let mut steps = doc.steps().to_vec();
    let mut legacy = doc.scene().clone();
    std::sync::Arc::make_mut(&mut legacy.objects[0]).placement =
        Matrix::scale(2., 3.).then(Matrix::translate(20., 30.));
    steps.push(legacy);
    let mut legacy = Document::restore(doc.size(), steps, 2).unwrap();
    let expected = frame(&src, &legacy);
    legacy.history(false).unwrap();
    let (png, _) = encode(frame(&src, &legacy), "png").unwrap();
    let bytes = archive::pack(&legacy, &src.original, &png).unwrap();
    let (src, mut reopened) = Source::open(png, Some(&bytes)).unwrap();
    reopened.history(true).unwrap();
    assert_eq!(expected, frame(&src, &reopened));
    reopened
        .apply(Action::Transform(1, Matrix::scale(0.5, 0.5)))
        .unwrap();
    let obj = reopened.scene().object(1).unwrap();
    let stroke = obj.ink_box().1.then(obj.placement);
    assert_eq!(&stroke.0[..4], &[2., 0., 0., 3.]);
}

#[test]
fn saved_scene_keeps_source_mask_strokes_text_and_redo() {
    let (source, mut d) = load(640, 480);
    d.apply(Action::Mask(
        Mask {
            width: 2,
            height: 1,
            pixels: vec![0, 255],
        }
        .into(),
    ))
    .unwrap();
    let style = Style {
        fill: Some(0xffdd77),
        font_size: 23.,
        ..Default::default()
    };
    d.apply(Action::Insert(
        Kind::Restore,
        vec![Point::at(10., 10.)],
        Style {
            thickness: 15.,
            ..style.clone()
        },
        Default::default(),
    ))
    .unwrap();
    let id = d
        .apply(Action::Insert(
            Kind::Text,
            vec![Point::at(48., 70.), Point::at(400., 130.)],
            style.clone(),
            "編集\nText".into(),
        ))
        .unwrap()
        .unwrap();
    d.apply(Action::Insert(
        Kind::Arrow,
        vec![Point::at(40., 160.), Point::at(300., 300.)],
        style.clone(),
        Default::default(),
    ))
    .unwrap();
    d.apply(Action::Change(id, style.clone(), "保存済み".into()))
        .unwrap();
    d.history(false).unwrap();
    let output = frame(&source, &d);
    assert_eq!(output.get_pixel(10, 10)[3], 255);
    assert_eq!(output.get_pixel(10, 100)[3], 0);
    assert_eq!(output.get_pixel(400, 400)[3], 192); // bilinear transition between mask samples
    assert_eq!(output.get_pixel(520, 400)[3], 255);
    let (png, converted) = encode(output.clone(), "jpg").unwrap();
    assert!(converted);
    assert_eq!(decode(&png).unwrap(), output);
    let bytes = archive::pack(&d, &source.original, &png).unwrap();
    assert!(matches!(
        archive::unpack(&bytes, &[]),
        Err("sidecar_mismatch")
    ));
    assert!(archive::unpack(&bytes[..bytes.len() / 2], &png).is_err());
    let (src, mut opened) = Source::open(png, Some(&bytes)).unwrap();
    assert_eq!(src.original, source.original);
    assert_eq!(opened.steps(), d.steps());
    assert_eq!(frame(&src, &opened), output);
    assert!(opened.can_redo());
    opened.history(true).unwrap();
    assert_eq!(opened.scene().object(id).unwrap().text, "保存済み");
    opened
        .apply(Action::Change(id, style, "後から変更".into()))
        .unwrap();
    opened.history(false).unwrap();
    assert_eq!(opened.scene().object(id).unwrap().text, "保存済み");
    opened.apply(Action::Reset).unwrap();
    assert_eq!(frame(&src, &opened), *source.pixels);
}
#[test]
fn wrapped_captions_grow_and_shrink_without_losing_the_drawn_box() {
    use cerudew_image::paint::{caption, raster};
    let (_, mut doc) = load(300, 450);
    let style = Style {
        font_size: 24.,
        ..Default::default()
    };
    let id = doc
        .apply(Action::Insert(
            Kind::Text,
            vec![Point::at(0., 0.), Point::at(90., 60.)],
            style.clone(),
            "A".into(),
        ))
        .unwrap()
        .unwrap();
    let long = caption(&style, "文書の説明 abcdefghijklmnopqrstuvwxyz".into(), 90.).unwrap();
    assert!(long.rows > 2);
    doc.apply(Action::Change(id, style.clone(), long)).unwrap();
    let obj = doc.scene().object(id).unwrap();
    let height = obj.size.1;
    let pix = raster(obj, 1.).unwrap();
    let below = (obj.margin() + 60.) as usize * pix.width() as usize;
    assert!(pix.pixels()[below..].iter().any(|p| p.alpha() > 0));
    doc.apply(Action::Change(
        id,
        style.clone(),
        caption(&style, "A".into(), 90.).unwrap(),
    ))
    .unwrap();
    assert_eq!(doc.scene().object(id).unwrap().size.1, 60.);
    doc.history(false).unwrap();
    assert_eq!(doc.scene().object(id).unwrap().size.1, height);
}
#[test]
fn cropped_large_rotations_can_still_display_the_whole_frame() {
    let size = (8000, 8000);
    let mut doc = Document::new(size).unwrap();
    doc.apply(Action::Trim(45.)).unwrap();
    let mut preview = doc.scene().clone();
    let v = View::uncropped(&mut preview, size, 1024).unwrap();
    assert_eq!((v.w, v.h), (1024, 1024));
    assert_eq!(preview.settings.geometry.crop, Rect::FULL);
    assert_ne!(doc.scene().settings.geometry.crop, Rect::FULL);
}
#[test]
fn rotations_and_tiled_preview_are_consistent() {
    let (s, mut d) = load(684, 270);
    d.apply(Action::Flip(true)).unwrap();
    assert_eq!(frame(&s, &d), image::imageops::flip_horizontal(&*s.pixels));
    d.apply(Action::Flip(false)).unwrap();
    d.apply(Action::Turn(true)).unwrap();
    assert_eq!(frame(&s, &d), image::imageops::rotate270(&*s.pixels));
    d.apply(Action::Trim(8.)).unwrap();
    let mut settings = d.scene().settings;
    settings.tone.brightness = 20.;
    settings.tone.temperature = -15.;
    d.apply(Action::Settings(settings)).unwrap();
    let rendered = frame(&s, &d);
    assert!(rendered.pixels().all(|p| p[3] == 255));
    let v = View::tile(d.scene(), d.size(), 512, 0).unwrap();
    let tile = render(&s, d.scene(), v, false, || Ok(())).unwrap();
    let cropped = image::imageops::crop_imm(&rendered, 512, 0, v.w, v.h).to_image();
    let peak = cropped
        .as_raw()
        .iter()
        .zip(tile.as_raw())
        .map(|(a, b)| a.abs_diff(*b))
        .max()
        .unwrap();
    assert!(peak <= 1, "{peak}");
}
#[test]
fn every_mark_renders_editably_with_opacity_and_color_independent_of_photo() {
    let (s, mut d) = load(180, 160);
    let mut settings = Settings::default();
    settings.tone.saturation = -100.;
    d.apply(Action::Settings(settings)).unwrap();
    let before = frame(&s, &d);
    for tool in [
        Kind::Rect,
        Kind::Rounded,
        Kind::Ellipse,
        Kind::Line,
        Kind::Arrow,
        Kind::DoubleArrow,
        Kind::Triangle,
        Kind::Polygon,
        Kind::Pen,
        Kind::Marker,
        Kind::Text,
    ] {
        let mut points = vec![Point::at(30., 20.), Point::at(135., 123.)];
        if tool == Kind::Polygon {
            points.push(Point::at(100., 30.));
        }
        d.apply(Action::Insert(
            tool,
            points,
            Style {
                opacity: 0.5,
                stroke: 0xff0000,
                ..Default::default()
            },
            "日A".into(),
        ))
        .unwrap();
        let out = frame(&s, &d);
        assert!(
            out.pixels().any(|p| p[0] > p[1].saturating_add(30)),
            "{tool:?}"
        );
        d.history(false).unwrap();
        assert_eq!(frame(&s, &d), before);
    }
}
#[test]
fn encodes_supported_formats_and_refuses_invalid_inputs() {
    let (s, _) = load(40, 30);
    for f in ["jpg", "jpeg", "png", "bmp", "webp"] {
        let (data, converted) = encode((*s.pixels).clone(), f).unwrap();
        assert!(!converted);
        assert_eq!(decode(&data).unwrap().dimensions(), (40, 30));
    }
    assert!(decode(b"not an image").is_err());
    assert!(encode((*s.pixels).clone(), "gif").is_err());
}
#[test]
#[ignore = "release performance measurement"]
fn preview_12mp() {
    use std::time::Instant;
    let (source, mut doc) = load(4000, 3000);
    let mut times = Vec::new();
    for n in 1..=20 {
        let mut settings = doc.scene().settings;
        settings.tone.brightness = n as f32;
        let start = Instant::now();
        doc.apply(Action::Settings(settings)).unwrap();
        let view = View::fit(doc.scene(), doc.size(), 768).unwrap();
        let img = render(&source, doc.scene(), view, false, || Ok(())).unwrap();
        let bytes = cerudew_image::png_bytes(&img, img.width(), img.height(), true).unwrap();
        times.push(start.elapsed());
        if n == 20 {
            eprintln!("768px preview: {} bytes", bytes.len());
        }
    }
    times.sort();
    eprintln!("12MP 768px preview + PNG p95 {:?}", times[18]);
    let start = Instant::now();
    let out = frame(&source, &doc);
    eprintln!(
        "12 MP render {:?} size {:?}",
        start.elapsed(),
        out.dimensions()
    );
}
