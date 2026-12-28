//! The only allowed library is the one bundled with this build. No navigation,
//! links, document scripts or network fallback are involved in page previews.
use base64::{engine::general_purpose::STANDARD, Engine};
use image::ImageEncoder;
use pdfium_render::prelude::{PdfRenderConfig, Pdfium};
use std::{path::Path, sync::OnceLock};

fn engine(directory: &Path) -> Result<&'static Pdfium, String> {
    static ENGINE: OnceLock<Result<Pdfium, String>> = OnceLock::new();
    ENGINE
        .get_or_init(|| {
            let path = Pdfium::pdfium_platform_library_name_at_path(directory);
            if !path.is_absolute() {
                return Err("invalid_pdfium_path".into());
            }
            Pdfium::bind_to_library(path)
                .map(Pdfium::new)
                .map_err(|e| format!("PDFium: {e:?}"))
        })
        .as_ref()
        .map_err(Clone::clone)
}

pub fn extract(
    directory: &Path,
    path: &Path,
    mut visit: impl FnMut(u32, String) -> bool,
) -> Result<bool, String> {
    let document = engine(directory)?
        .load_pdf_from_file(path, None)
        .map_err(|e| format!("PDF: {e:?}"))?;
    for index in 0..document.pages().len() {
        let page = document.pages().get(index).map_err(|e| format!("{e:?}"))?;
        let text = page.text().map_err(|e| format!("{e:?}"))?.all();
        if !visit(index as u32 + 1, text) {
            return Ok(false);
        }
    }
    Ok(true)
}

pub fn render(
    directory: &Path,
    path: &Path,
    number: u32,
    width: u32,
) -> Result<(u32, String), String> {
    let document = engine(directory)?
        .load_pdf_from_file(path, None)
        .map_err(|e| format!("PDF: {e:?}"))?;
    let count = document.pages().len();
    if count == 0 {
        return Err("empty_pdf".into());
    }
    let page = document
        .pages()
        .get(number.clamp(1, count as u32) as i32 - 1)
        .map_err(|e| format!("{e:?}"))?;
    let config = PdfRenderConfig::new()
        .set_target_width(width.clamp(240, 2048) as i32)
        .set_maximum_height(3072);
    let bitmap = page
        .render_with_config(&config)
        .map_err(|e| format!("{e:?}"))?;
    let mut bytes = Vec::new();
    image::codecs::png::PngEncoder::new(&mut bytes)
        .write_image(
            &bitmap.as_rgba_bytes(),
            bitmap.width() as u32,
            bitmap.height() as u32,
            image::ExtendedColorType::Rgba8,
        )
        .map_err(|e| e.to_string())?;
    Ok((
        count as u32,
        format!("data:image/png;base64,{}", STANDARD.encode(bytes)),
    ))
}
