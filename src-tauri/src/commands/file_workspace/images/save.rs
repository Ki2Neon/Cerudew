use super::*;
use crate::infra::workspace::{check_components, physical_path};
use cerudew_contract::file_workspace::{FileNode, FileWorkspacePatch};
use cerudew_core::file_workspace::relative_url;
use tauri::Emitter;

#[tauri::command]
pub async fn image_save(
    window: Window,
    token: String,
    revision: u64,
    operation: String,
    mode: ImageSaveMode,
    events: Channel<ImageProgress>,
) -> Bridge<Option<ImageSaved>> {
    let editor = lookup(&window, &token)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _job = editor.start("image_save", &operation)?;
        let (doc, origin) = {
            let s = lock(&editor.state);
            if s.document.revision() != revision {
                return Err(fail("stale_image"));
            }
            (s.document.clone(), s.origin.clone())
        };
        let app = window.app_handle();
        let export = mode == ImageSaveMode::Export;
        let chosen = if mode == ImageSaveMode::Save {
            None
        } else {
            let stem = origin
                .path
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy();
            let name = format!("{stem}-{}.png", if export { "export" } else { "copy" });
            let Some(file) = window
                .dialog()
                .file()
                .set_directory(origin.path.parent().ok_or_else(|| fail("invalid_path"))?)
                .set_file_name(name)
                .add_filter("PNG", &["png"])
                .add_filter("JPEG", &["jpg", "jpeg"])
                .add_filter("WebP", &["webp"])
                .add_filter("BMP", &["bmp"])
                .blocking_save_file()
            else {
                return Ok(None);
            };
            let path = crate::commands::file_open::resolve_dialog_path(file)?;
            check_components(&path, true).map_err(fail)?;
            let parent =
                physical_path(path.parent().ok_or_else(|| fail("invalid_path"))?).map_err(fail)?;
            Some(parent.join(path.file_name().ok_or_else(|| fail("invalid_path"))?))
        };
        progress(&events, &operation, "render");
        let prepared = storage::prepare(
            &editor.source,
            &doc,
            &origin,
            chosen.as_deref(),
            export,
            || editor.check(),
        )
        .map_err(fail)?;
        let converted = prepared.converted;
        let local = files(app).map_err(fail)?;
        let runtime = window.state::<Runtime>();
        let _gate = runtime
            .transfers
            .try_lock()
            .map_err(|_| fail("operation_busy"))?;
        let state = window.state::<AppState>();
        let _io = lock(&state.markdown_document_io_gate);
        let change = if let Some(mark) = origin
            .markdown
            .as_ref()
            .filter(|_| converted && chosen.is_none())
        {
            let snap = state.application.attached_document_snapshot(
                window.label(),
                &mark.session_id,
                mark.revision,
            )?;
            if snap.file_path.as_deref().map(std::path::Path::new) != Some(&mark.document) {
                return Err(fail("stale_session"));
            }
            let url = relative_url(&mark.document, &prepared.path)
                .ok_or_else(|| fail("different_volume"))?;
            Some(ImageReplacement {
                session_id: mark.session_id.clone(),
                revision: mark.revision,
                from_utf16: mark.reference.from,
                to_utf16: mark.reference.to,
                insert: mark.reference.replace(&url),
            })
        } else {
            None
        };
        editor.check().map_err(fail)?;
        // Cancellation ends here. A journaled publication must finish or roll back.
        progress(&events, &operation, "write");
        let saved = prepared
            .publish(&local, &origin, chosen.is_some())
            .map_err(fail)?;
        drop(_io);
        let name = filename(&saved.path);
        let node = {
            let mut desktop = lock(&runtime.data);
            let node = desktop
                .workspace
                .roots_for(window.label())
                .node(&saved.path);
            let parents: Vec<_> = desktop
                .workspace
                .watched_roots()
                .nodes(&saved.path)
                .filter_map(|n| n.parent())
                .collect();
            desktop.own.record(&saved.path);
            desktop
                .own
                .record(&cerudew_application::image_edit::companion(&saved.path));
            desktop.workspace.invalidate(&parents);
            let revision = desktop.workspace.revision;
            drop(desktop);
            super::super::broadcast(
                app,
                FileWorkspacePatch::Invalidate {
                    revision,
                    preview: true,
                },
                None,
            );
            node.map(|n| FileNode::from(&n))
        };
        let event = ImageFileChanged {
            path: saved.path.to_string_lossy().into_owned(),
            version: saved.version.clone(),
        };
        for (label, _) in app
            .webview_windows()
            .into_iter()
            .filter(|(k, _)| super::editor(k))
        {
            let _ = app.emit_to(&label, "image-file-changed", &event);
        }
        let mut s = lock(&editor.state);
        if !export {
            s.origin = saved;
            s.document.mark_saved();
        }
        let patch = editor.patch(&s, Delta::default())?;
        Ok(Some(ImageSaved {
            patch,
            change,
            node,
            name,
            converted,
        }))
    })
    .await
    .map_err(fail)?
}
