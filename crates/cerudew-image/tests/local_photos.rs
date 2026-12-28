//! Optional visual diagnostics. The local source photographs and resulting
//! thumbnails are neither bundled nor written next to the original images.
use cerudew_core::image_edit::{Action, Mask};
use cerudew_image::{cutout, render, Source};

#[test]
#[ignore = "local photo inspection in release mode"]
fn compare_cutouts() {
    let Some(inputs) = std::env::var_os("CERUDEW_IMAGE_FIXTURES") else {
        return;
    };
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../artifacts/images");
    std::fs::create_dir_all(&dir).unwrap();
    for (n, file) in std::env::split_paths(&inputs).enumerate() {
        let (source, mut doc) = Source::open(std::fs::read(file).unwrap(), None).unwrap();
        let view = render::View::fit(doc.scene(), doc.size(), 520).unwrap();
        for model in ["input", "lite", "regular"] {
            if model != "input" {
                let engine = if model == "regular" {
                    let Some(path) = std::env::var_os("CERUDEW_BIREFNET") else {
                        continue;
                    };
                    let data = std::fs::read(path).unwrap();
                    assert!(cerudew_image::models::Catalogue::bundled()
                        .latest()
                        .matches(&data));
                    cerudew_image::models::load(
                        data,
                        &cerudew_image::models::Catalogue::bundled().latest().sha256,
                        true,
                    )
                    .unwrap()
                } else {
                    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                        .join("../../src-tauri/image-models")
                        .join(cerudew_image::models::LITE_FILE);
                    cerudew_image::models::lite(std::fs::File::open(path).unwrap(), true).unwrap()
                };
                let start = std::time::Instant::now();
                let mask = match cutout::segment(&source.proxy, &engine, || Ok(())) {
                    Ok(mask) => mask,
                    Err(error) if error == "no_subject" => {
                        eprintln!("fixture {n}, {model} no subject detected");
                        continue;
                    }
                    Err(error) => panic!("{error}"),
                };
                eprintln!(
                    "fixture {n}, {model} inference {:?}, foreground {:.1}%",
                    start.elapsed(),
                    mask.iter().filter(|&&v| v >= 128).count() as f64 * 100. / mask.len() as f64
                );
                doc.apply(Action::Mask(
                    Mask {
                        width: mask.width(),
                        height: mask.height(),
                        pixels: mask.into_raw(),
                    }
                    .into(),
                ))
                .unwrap();
            }
            let photo = render::render(&source, doc.scene(), view, true, || Ok(())).unwrap();
            photo
                .save(dir.join(format!("fixture-{n}-{model}.png")))
                .unwrap();
        }
    }
}
