use super::*;

#[test]
fn an_object_stretch_changes_only_its_path_even_after_rotation_and_photo_resize() {
    let mut doc = Document::new((600, 400)).unwrap();
    doc.apply(Action::Insert(
        Kind::Arrow,
        vec![Point::at(30., 20.), Point::at(150., 30.)],
        Style::default(),
        Caption::default(),
    ))
    .unwrap();
    doc.apply(Action::Transform(1, Matrix::rotate(28.)))
        .unwrap();
    doc.apply(Action::Resize {
        width: 800.,
        height: 325.,
        percent: false,
        locked: false,
        by_height: false,
    })
    .unwrap();
    let stroke_axes = |doc: &Document| {
        let obj = doc.scene().object(1).unwrap();
        let layout = doc.scene().validate(doc.size()).unwrap();
        obj.ink_box().1.then(obj.placement).then(layout.transform).0
    };
    let before = stroke_axes(&doc);
    doc.apply(Action::Transform(1, Matrix::scale(2.5, 0.65)))
        .unwrap();
    doc.apply(Action::Transform(1, Matrix::scale(0.8, 3.)))
        .unwrap();
    let after = stroke_axes(&doc);
    for i in 0..4 {
        assert!((after[i] - before[i]).abs() < 1e-5);
    }
    doc.apply(Action::Insert(
        Kind::Text,
        vec![Point::at(10., 10.)],
        Style::default(),
        "文字".into(),
    ))
    .unwrap();
    let rev = doc.revision();
    assert!(doc
        .apply(Action::Transform(2, Matrix::scale(2., 1.)))
        .is_err());
    assert_eq!(doc.revision(), rev);
    doc.apply(Action::Transform(
        2,
        Matrix::scale(2., 2.).then(Matrix::rotate(35.)),
    ))
    .unwrap();
}

#[test]
fn level_reference_in_resized_flipped_crop_and_keep_quarter_turns() {
    let size = (1800, 900);
    for angle in [-90., 0., 90., 170.] {
        for flip_x in [false, true] {
            for flip_y in [false, true] {
                let mut g = Geometry {
                    angle,
                    flip_x,
                    flip_y,
                    crop: Rect {
                        x: 0.12,
                        y: 0.05,
                        w: 0.7,
                        h: 0.9,
                    },
                    output: Some((780, 230)),
                };
                let m = g.layout(size).unwrap().transform;
                let line = [Point::at(740., 250.), Point::at(1250., 390.)];
                let [a, b] = line.map(|p| m.apply(p));
                let new_angle = g.level(size, [a.x, a.y, b.x, b.y]).unwrap();
                assert!(
                    (g.corrected(-3.) - if angle == 170. { 177. } else { angle - 3. }).abs()
                        < 0.001
                );
                assert!(g.level(size, [a.x, a.y, a.x, a.y]).is_err());
                g.angle = new_angle;
                let [u, v] = line.map(|p| g.layout(size).unwrap().transform.apply(p));
                assert!((u.y - v.y).abs() < 0.01);
            }
        }
    }
}

#[test]
fn crop_flip_and_four_turns_preserve_annotated_pixel_locations() {
    let size = (1200, 800);
    let mut g = Geometry {
        angle: 12.,
        flip_x: true,
        flip_y: false,
        crop: Rect {
            x: 0.1,
            y: 0.2,
            w: 0.75,
            h: 0.45,
        },
        output: Some((450, 300)),
    };
    let probe = Point::at(740., 420.);
    let before = g.layout(size).unwrap().transform.apply(probe);
    g.flip(true);
    let mirrored = g.layout(size).unwrap().transform.apply(probe);
    assert!((450. - before.x - mirrored.x).abs() < 0.01 && (before.y - mirrored.y).abs() < 0.01);
    g.flip(true);
    for _ in 0..4 {
        g.quarter_turn(true);
    }
    let after = g.layout(size).unwrap().transform.apply(probe);
    assert!((before.x - after.x).abs() < 0.01 && (before.y - after.y).abs() < 0.01);
    g.resize(size, 50., 1., true, true, false).unwrap();
    let layout = g.layout(size).unwrap();
    assert!((layout.natural.0 * 0.5 - layout.width as f32).abs() <= 0.5);
    assert!((layout.natural.1 * 0.5 - layout.height as f32).abs() <= 0.5);
}
#[test]
fn edit_saved_text_and_undo_without_moving_off_canvas_items() {
    let mut d = Document::new((800, 600)).unwrap();
    let id = d
        .apply(Action::Insert(
            Kind::Text,
            vec![Point::at(600., 500.)],
            Style::default(),
            "原稿".into(),
        ))
        .unwrap()
        .unwrap();
    let old = d.scene().object(id).unwrap().clone();
    let mut settings = Settings::default();
    settings.geometry.crop.w = 0.5;
    d.apply(Action::Settings(settings)).unwrap();
    assert_eq!(d.scene().object(id), Some(&old));
    d.apply(Action::Change(id, old.style.clone(), "編集".into()))
        .unwrap();
    d.mark_saved();
    d.history(false).unwrap();
    assert!(d.dirty());
    assert_eq!(d.scene().object(id).unwrap().text, "原稿");
    d.history(true).unwrap();
    assert!(!d.dirty());
    d.history(false).unwrap();
    d.apply(Action::Duplicate(id)).unwrap();
    assert!(!d.can_redo() && d.dirty());
    assert!(Arc::ptr_eq(
        &d.scene().objects[0].points,
        &d.scene().objects[1].points
    ));
    d.apply(Action::Raise(id, true)).unwrap();
    assert_eq!(d.scene().objects[1].id, id);
    d.apply(Action::Lock(id)).unwrap();
    assert_eq!(d.apply(Action::Delete(id)), Err("locked_object"));
}

#[test]
fn history_is_bounded_and_validation_is_atomic() {
    let mut d = Document::new((20, 10)).unwrap();
    for _ in 0..105 {
        d.apply(Action::Flip(true)).unwrap();
    }
    assert_eq!(d.steps().len(), 101);
    assert!(d.dirty());
    let before = d.revision();
    let mut settings = Settings::default();
    settings.tone.gamma = f32::NAN;
    assert!(d.apply(Action::Settings(settings)).is_err());
    assert!(d
        .apply(Action::Resize {
            width: 50000.,
            height: 50000.,
            percent: false,
            locked: false,
            by_height: false
        })
        .is_err());
    assert_eq!(d.revision(), before);
    for _ in 0..100 {
        d.history(false).unwrap();
    }
    assert!(!d.can_undo());
    assert!(d.dirty());
}

#[test]
fn transform_round_trip_and_trim() {
    for angle in [-165., -90., -22., 0., 37., 45., 90., 179.] {
        let mut g = Geometry {
            angle,
            ..Default::default()
        };
        let size = (1800, 900);
        g.trim(size);
        let l = g.layout(size).unwrap();
        let inv = l.transform.inverse().unwrap();
        let pt = Point::at(1400., 741.);
        let got = inv.apply(l.transform.apply(pt));
        assert!((got.x - pt.x).abs() < 0.01 && (got.y - pt.y).abs() < 0.01);
        for p in (Rect {
            x: 0.,
            y: 0.,
            w: l.width as f32,
            h: l.height as f32,
        })
        .corners()
        {
            let p = inv.apply(p);
            assert!(
                (-0.01..=1800.01).contains(&p.x) && (-0.01..=900.01).contains(&p.y),
                "{angle:?} {p:?}"
            );
        }
        g.quarter_turn(true);
        let rotated = g.layout(size).unwrap();
        assert_eq!((l.width, l.height), (rotated.height, rotated.width));
    }
}
