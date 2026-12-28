//! An opaque URI is scoped to the requesting editor WebView. It cannot name a
//! file. Immutable keys allow the browser to reuse an unchanged photo or mark.
use super::*;
use cerudew_image::{paint, png_bytes, render};
use tauri::{
    http::{Request, Response},
    UriSchemeContext, UriSchemeResponder, Wry,
};
use tokio::sync::Semaphore;

// Limit peak bitmap memory even when a saved project has many annotations.
// Waiting requests retain only a weak reference and recheck the version
// after admission. They never pin a closed session's original photograph.
static RENDERS: Semaphore = Semaphore::const_new(3);

pub fn serve(
    ctx: UriSchemeContext<'_, Wry>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let key = request.uri().path().trim_start_matches('/').to_owned();
    let token = key.split('.').next().unwrap_or_default();
    let session = ctx
        .app_handle()
        .state::<Editors>()
        .get(ctx.webview_label(), token)
        .ok()
        .map(|e| Arc::downgrade(&e));
    tauri::async_runtime::spawn(async move {
        let image = if let Some(session) = session {
            let _permit = RENDERS.acquire().await.expect("static render queue");
            tauri::async_runtime::spawn_blocking(move || {
                session.upgrade().and_then(|e| read(&e, &key).ok())
            })
            .await
            .unwrap_or_default()
        } else {
            None
        };
        let mut response = Response::builder()
            .header("Content-Type", "image/png")
            .header("X-Content-Type-Options", "nosniff");
        let body = if let Some(png) = image {
            response = response.header("Cache-Control", "no-store");
            png
        } else {
            response = response.status(404);
            vec![]
        };
        responder.respond(response.body(body).unwrap());
    });
}

fn read(e: &Editor, key: &str) -> Result<Vec<u8>, &'static str> {
    let mut parts = key.split('.');
    let _ = parts.next();
    let layer = parts.next().ok_or("invalid_tile")?;
    let version = parts
        .next()
        .and_then(|x| x.parse::<u64>().ok())
        .ok_or("invalid_tile")?;
    let x = parts
        .next()
        .and_then(|x| x.parse::<u32>().ok())
        .ok_or("invalid_tile")?;
    let y = parts
        .next()
        .and_then(|x| x.parse::<u32>().ok())
        .ok_or("invalid_tile")?;
    if parts.next().is_some() {
        return Err("invalid_tile");
    }
    let size = e.source.pixels.dimensions();
    let s = lock(&e.state);
    if layer == "mark" {
        if s.rasters.get(&x) != Some(&version) || !(1..=3200).contains(&y) {
            return Err("stale_image");
        }
        let obj = s
            .document
            .scene()
            .objects
            .iter()
            .find(|o| o.id == x)
            .ok_or("missing_object")?
            .clone();
        drop(s);
        let mut pix = paint::raster(&obj, y as f32 / 100.)?;
        paint::straight(pix.data_mut());
        return png_bytes(pix.data(), pix.width(), pix.height(), true);
    }
    let (scene, view) = match layer {
        "original" => {
            let original = Scene::default();
            let view = render::View::fit(&original, size, 1536)?;
            (original, view)
        }
        "draft" => {
            let cache = lock(&e.draft);
            let (_, _, scene) = cache
                .as_ref()
                .filter(|(id, rev, _)| *id == version && *rev == s.document.revision())
                .ok_or("stale_image")?;
            (scene.clone(), render::View::fit(scene, size, 768)?)
        }
        "fit" | "tile" | "uncropped" if version == s.photo => {
            let mut scene = s.document.scene().clone();
            let view = match layer {
                "uncropped" => render::View::uncropped(&mut scene, size, x.clamp(256, 2048))?,
                "tile" => render::View::tile(&scene, size, x, y)?,
                _ => render::View::fit(&scene, size, x.clamp(256, 2048))?,
            };
            (scene, view)
        }
        _ => return Err("stale_image"),
    };
    drop(s);
    let check = || {
        let stale = if layer == "draft" {
            lock(&e.draft).as_ref().is_none_or(|d| d.0 != version)
        } else {
            layer != "original" && lock(&e.state).photo != version
        };
        if stale {
            Err("stale_image")
        } else {
            Ok(())
        }
    };
    let image = render::render(&e.source, &scene, view, false, check)?;
    check()?;
    png_bytes(&image, view.w, view.h, true)
}
