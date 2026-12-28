//! Tauri's Windows default is the first ICO frame. Preserve the executable's
//! multi-size taskbar icon and size the caption and notification area separately.
use image::{imageops, ImageBuffer, Rgba};
use tauri::{image::Image, plugin::TauriPlugin, AppHandle, Runtime, Window};

static MASTER: Image<'static> = tauri::include_image!("icons/128x128.png");

fn small_icon_pixels(scale: f64) -> u32 {
    let scale = if scale.is_finite() && scale > 0.0 {
        scale
    } else {
        1.0
    };
    (16.0 * scale).round().clamp(16.0, MASTER.width() as f64) as u32
}

fn small_icon(pixels: u32) -> Image<'static> {
    let source =
        ImageBuffer::<Rgba<u8>, _>::from_raw(MASTER.width(), MASTER.height(), MASTER.rgba())
            .expect("include_image! provides tightly packed RGBA");
    let scaled = imageops::resize(&source, pixels, pixels, imageops::FilterType::Lanczos3);
    Image::new_owned(scaled.into_raw(), pixels, pixels)
}

/// Covers windows opened after startup, including Help, subwindows and memos.
pub(crate) fn init<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("windows-icon")
        .on_window_ready(|window| {
            let scale = window.scale_factor().unwrap_or(1.0);
            update_window(&window, scale);
        })
        .build()
}

pub(crate) fn update_window<R: Runtime>(window: &Window<R>, scale: f64) {
    if let Err(error) = window.set_icon(small_icon(small_icon_pixels(scale))) {
        eprintln!("failed to update window icon: {error}");
    }
}

pub(crate) fn tray_pixels<R: Runtime>(app: &AppHandle<R>) -> u32 {
    let scale = app
        .primary_monitor()
        .ok()
        .flatten()
        .map_or(1.0, |monitor| monitor.scale_factor());
    small_icon_pixels(scale)
}

pub(crate) fn tray_image<R: Runtime>(app: &AppHandle<R>) -> Image<'static> {
    small_icon(tray_pixels(app))
}

/// Reuse the existing tray coordinator tick. Only the tray owner checks the
/// primary display and only a changed physical size requires a new icon.
pub(crate) fn refresh_tray<R: Runtime>(app: &AppHandle<R>, id: &str, previous: &mut u32) {
    let Some(tray) = app.tray_by_id(id) else {
        return;
    };
    let pixels = tray_pixels(app);
    if pixels == *previous {
        return;
    }
    match tray.set_icon(Some(small_icon(pixels))) {
        Ok(()) => *previous = pixels,
        Err(error) => eprintln!("failed to update tray icon: {error}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn caption_and_tray_follow_windows_display_scaling() {
        for (scale, pixels) in [
            (1.0, 16),
            (1.25, 20),
            (1.5, 24),
            (1.75, 28),
            (2.0, 32),
            (2.5, 40),
            (3.0, 48),
            (4.0, 64),
        ] {
            let icon = small_icon(small_icon_pixels(scale));
            assert_eq!((icon.width(), icon.height()), (pixels, pixels));
            assert_eq!(icon.rgba().len(), (pixels * pixels * 4) as usize);
            // The tip and the outer arc must reach both edges at every DPI.
            let rows = icon.rgba().chunks_exact(pixels as usize * 4);
            for edge in [3, pixels as usize * 4 - 1] {
                assert!(
                    rows.clone().any(|row| row[edge] >= 64),
                    "inset at {pixels}px"
                );
            }
            // Check transparency and both brand colors even at 16 physical pixels.
            let mut pixels = icon.rgba().chunks_exact(4);
            assert!(pixels.clone().any(|p| p[3] == 0));
            assert!(pixels
                .clone()
                .any(|p| p[0] < 45 && p[2] > 180 && p[3] > 200));
            assert!(pixels.any(|p| p[0] > 200 && p[1] > 140 && p[2] < 125 && p[3] > 128));
        }
    }

    #[test]
    fn invalid_display_scales_cannot_produce_empty_or_unbounded_icons() {
        assert_eq!(small_icon_pixels(f64::NAN), 16);
        assert_eq!(small_icon_pixels(0.0), 16);
        assert_eq!(small_icon_pixels(-1.0), 16);
        assert_eq!(small_icon_pixels(100.0), MASTER.width());
    }
}
