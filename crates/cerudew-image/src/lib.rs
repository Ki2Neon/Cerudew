//! Native image processing adapter. The editor state machine lives in cerudew-core.
pub mod archive;
pub mod cutout;
pub mod models;
pub mod paint;
pub mod render;
pub mod straighten;
use cerudew_core::image_edit::{dimensions, Document, Result};
use image::{
    codecs::{jpeg, png, webp},
    DynamicImage, ExtendedColorType, ImageDecoder, ImageEncoder, ImageFormat, ImageReader,
    RgbaImage,
};
use std::{io::Cursor, sync::Arc};

pub const MAX_ORIGINAL: usize = 256 * 1024 * 1024;

pub fn decode(bytes: &[u8]) -> Result<RgbaImage> {
    if bytes.len() > MAX_ORIGINAL {
        return Err("image_too_large");
    }
    let f = image::guess_format(bytes).map_err(|_| "unsupported_image")?;
    let reader = || Cursor::new(bytes);
    match f {
        ImageFormat::WebP
            if webp::WebPDecoder::new(reader())
                .map_err(|_| "invalid_image")?
                .has_animation() =>
        {
            return Err("animated_image")
        }
        ImageFormat::Png
            if png::PngDecoder::new(reader())
                .map_err(|_| "invalid_image")?
                .is_apng()
                .map_err(|_| "invalid_image")? =>
        {
            return Err("animated_image")
        }
        ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::WebP | ImageFormat::Bmp => {}
        _ => return Err("unsupported_image"),
    }
    let mut decoder = ImageReader::with_format(reader(), f)
        .into_decoder()
        .map_err(|_| "invalid_image")?;
    let (w, h) = decoder.dimensions();
    dimensions(w, h)?;
    let orientation = decoder.orientation().map_err(|_| "invalid_image")?;
    let mut img = DynamicImage::from_decoder(decoder).map_err(|_| "invalid_image")?;
    img.apply_orientation(orientation);
    Ok(img.into_rgba8())
}

pub fn png_bytes(pixels: &[u8], w: u32, h: u32, fast: bool) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    let encoder = if fast {
        png::PngEncoder::new_with_quality(
            &mut out,
            png::CompressionType::Fast,
            png::FilterType::Sub,
        )
    } else {
        png::PngEncoder::new(&mut out)
    };
    encoder
        .write_image(pixels, w, h, ExtendedColorType::Rgba8)
        .map_err(|_| "encode_error")?;
    Ok(out)
}

pub fn encode(img: RgbaImage, extension: &str) -> Result<(Vec<u8>, bool)> {
    let fmt = ImageFormat::from_extension(extension).ok_or("unsupported_image")?;
    let (w, h) = img.dimensions();
    if !matches!(
        fmt,
        ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::WebP | ImageFormat::Bmp
    ) {
        return Err("unsupported_image");
    }
    let convert =
        matches!(fmt, ImageFormat::Jpeg | ImageFormat::Bmp) && img.pixels().any(|p| p[3] < 255);
    if convert || fmt == ImageFormat::Png {
        return Ok((png_bytes(&img, w, h, false)?, convert));
    }
    let mut out = Vec::new();
    let d = DynamicImage::ImageRgba8(img);
    if fmt == ImageFormat::Jpeg {
        jpeg::JpegEncoder::new_with_quality(&mut out, 94)
            .encode_image(&d.into_rgb8())
            .map_err(|_| "encode_error")?;
    } else {
        d.write_to(&mut Cursor::new(&mut out), fmt)
            .map_err(|_| "encode_error")?;
    }
    Ok((out, false))
}

/// The original encoding is kept exactly once, including its metadata. Working
/// buffers are immutable so workers can render outside the session lock.
#[derive(Clone)]
pub struct Source {
    pub original: Arc<Vec<u8>>,
    pub pixels: Arc<RgbaImage>,
    pub proxy: Arc<RgbaImage>,
}
impl Source {
    pub fn open(file: Vec<u8>, sidecar: Option<&[u8]>) -> Result<(Self, Document)> {
        let (original, pixels, document) = if let Some(archive) = sidecar {
            let data = archive::unpack(archive, &file)?;
            (data.original, data.raster, data.document)
        } else {
            let pixels = decode(&file)?;
            let d = Document::new(pixels.dimensions())?;
            (file, pixels, d)
        };
        Ok((Self::from_decoded(original, pixels), document))
    }
    pub fn from_decoded(original: Vec<u8>, pixels: RgbaImage) -> Self {
        let pixels = Arc::new(pixels);
        let (w, h) = pixels.dimensions();
        let scale = 1536. / w.max(h) as f32;
        let proxy = if scale >= 1. {
            pixels.clone()
        } else {
            Arc::new(image::imageops::thumbnail(
                &*pixels,
                ((w as f32 * scale) as u32).max(1),
                ((h as f32 * scale) as u32).max(1),
            ))
        };
        Self {
            original: Arc::new(original),
            pixels,
            proxy,
        }
    }
}
