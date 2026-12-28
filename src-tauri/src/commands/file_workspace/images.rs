//! Window-scoped image commands. Long jobs copy immutable references and drop
//! the state lock before invoking any decoder, rasterizer, model or OS dialog.
mod protocol;
mod save;
use super::{
    editor, error, files, guard, lock, token, AppState, Arc, AtomicBool, Bridge,
    CommandErrorPayload, DialogExt, HashMap, Manager, Mutex, Ordering, PathBuf, Runtime, Window,
};
use crate::infra::{image_models::Inference, workspace::images as storage};
use cerudew_application::image_edit::{
    Delta, ImageClipboard, ImageSession, Intent, MarkdownOrigin,
};
use cerudew_contract::image_edit::*;
use cerudew_core::{
    file_workspace::{image_reference, ImagePosition, Node},
    image_edit::{Action, Caption, Kind, Mask, Matrix, Point, Rect, Scene, Style, MAX_POINTS},
};
use cerudew_image::{straighten, Source};
pub use protocol::serve;
pub use save::*;
use tauri::ipc::Channel;

fn fail(e: impl ToString) -> CommandErrorPayload {
    let e = e.to_string();
    CommandErrorPayload::new("image_edit", e)
}
fn filename(p: &std::path::Path) -> String {
    p.file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}
fn progress(channel: &Channel<ImageProgress>, operation: &str, stage: &str) {
    let _ = channel.send(ImageProgress {
        operation: operation.to_owned(),
        stage: stage.to_owned(),
    });
}

#[derive(Default)]
pub struct Editors {
    sessions: Mutex<HashMap<String, Arc<Editor>>>,
    clipboard: Arc<Mutex<ImageClipboard>>,
    // The engine starts empty. Only the background panel or a segment request
    // opens a model. Keep it across documents and tray hides until app exit.
    inference: Arc<Inference>,
}
struct Editor {
    token: String,
    clipboard: Arc<Mutex<ImageClipboard>>,
    source: Source,
    inference: Arc<Inference>,
    // The immutable source proxy is the only input. Never reuse a brush-edited
    // mask or a persisted mask of unknown provenance for automatic removal.
    inferred: std::sync::OnceLock<Arc<Mask>>,
    state: Mutex<ImageSession>,
    draft: Mutex<Option<(u64, u64, Scene)>>,
    active: Mutex<Option<String>>,
    stop: AtomicBool,
}
impl Editors {
    pub fn remove(&self, owner: &str) {
        let removed = lock(&self.sessions).remove(owner);
        if let Some(e) = removed {
            e.stop.store(true, Ordering::Release);
        }
    }
    fn get(&self, owner: &str, token: &str) -> Bridge<Arc<Editor>> {
        lock(&self.sessions)
            .get(owner)
            .filter(|e| e.token == token && editor(owner))
            .cloned()
            .ok_or_else(|| fail("invalid_session"))
    }
}
fn lookup(window: &Window, token: &str) -> Bridge<Arc<Editor>> {
    window.state::<Editors>().get(window.label(), token)
}

struct Working<'a> {
    editor: &'a Editor,
    command: &'static str,
}
impl Drop for Working<'_> {
    fn drop(&mut self) {
        let mut active = lock(&self.editor.active);
        if let Some(operation) = active.take() {
            self.editor.trace("end", self.command, &operation);
        }
    }
}
impl Editor {
    fn trace(&self, phase: &str, command: &str, operation: &str) {
        if cfg!(any(debug_assertions, feature = "e2e")) {
            let revision = lock(&self.state).document.revision();
            // Do not log the capability, path, caption or pointer samples.
            eprintln!(
                "[cerudew:ipc] {phase} command={command} session={} op={operation} rev={revision}",
                &self.token[..8]
            );
        }
    }
    fn start(&self, command: &'static str, operation: &str) -> Bridge<Working<'_>> {
        if operation.len() > 128
            || !operation
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return Err(fail("invalid_operation"));
        }
        let mut active = lock(&self.active);
        if active.is_some() {
            return Err(fail("operation_busy"));
        }
        self.stop.store(false, Ordering::Release);
        *active = Some(operation.to_owned());
        self.trace("begin", command, operation);
        Ok(Working {
            editor: self,
            command,
        })
    }
    fn check(&self) -> Result<(), &'static str> {
        if self.stop.load(Ordering::Acquire) {
            Err("cancelled")
        } else {
            Ok(())
        }
    }
    fn patch(&self, s: &ImageSession, d: Delta) -> Bridge<ImagePatch> {
        let doc = &s.document;
        let scene = doc.scene();
        let layout = scene.validate(doc.size()).map_err(fail)?;
        let items = d
            .items
            .into_iter()
            .filter_map(|id| scene.object(id))
            .map(|o| ImageItem {
                id: o.id,
                tool: o.kind.into(),
                matrix: o.placement.0,
                line: o.segment().map(|(a, b)| {
                    let (rect, _) = o.ink_box();
                    let arrow = o.kind != Kind::Line;
                    ImageLine {
                        start: [a.x - rect.x, a.y - rect.y],
                        end: [b.x - rect.x, b.y - rect.y],
                        radius: o.style.thickness * 0.5,
                        head: arrow.then(|| o.style.head.into()),
                        head_length: if arrow {
                            o.style.head_length((b.x - a.x).hypot(b.y - a.y))
                        } else {
                            0.
                        },
                    }
                }),
                ink: (o.path_matrix != Matrix::ID).then(|| {
                    let (rect, matrix) = o.ink_box();
                    ImageInk {
                        matrix: matrix.0,
                        width: rect.w,
                        height: rect.h,
                    }
                }),
                margin: o.margin(),
                width: o.size.0,
                height: o.size.1,
                label: o
                    .text
                    .lines()
                    .next()
                    .unwrap_or_default()
                    .chars()
                    .take(40)
                    .collect(),
                visible: o.visible,
                locked: o.locked,
                raster: s.rasters[&o.id],
            })
            .collect();
        let selection = s
            .selected
            .filter(|_| d.selection)
            .and_then(|id| scene.object(id))
            .map(|o| ImageSelection {
                id: o.id,
                style: o.style.clone().into(),
                text: o.text.clone(),
                // Bound transient SVG feedback. A full-resolution stroke
                // never takes a round trip over the JSON command channel.
                preview: if o.kind.line() || o.kind.stroke() || o.kind == Kind::Polygon {
                    let n = o.points.len().min(2048);
                    (0..n)
                        .map(|i| {
                            let p = o.points[i * (o.points.len() - 1) / (n - 1).max(1)];
                            [p.x, p.y, p.pressure]
                        })
                        .collect()
                } else {
                    vec![]
                },
            });
        Ok(ImagePatch {
            token: self.token.clone(),
            name: filename(&s.origin.path),
            revision: doc.revision(),
            photo: s.photo,
            dirty: doc.dirty(),
            can_undo: doc.can_undo(),
            can_redo: doc.can_redo(),
            can_paste: lock(&self.clipboard).available(),
            settings: scene.settings.into(),
            has_mask: scene.mask.is_some() || !scene.brushes.is_empty(),
            width: layout.width,
            height: layout.height,
            natural: layout.natural,
            extent: layout.extent,
            source: doc.size(),
            matrix: layout.transform.0,
            items,
            order: d
                .order
                .then(|| scene.objects.iter().map(|o| o.id).collect()),
            selection_changed: d.selection,
            selection,
            warning: s.origin.warning.clone(),
        })
    }
    fn apply(&self, revision: u64, intent: Intent) -> Bridge<ImagePatch> {
        self.check().map_err(fail)?;
        let mut s = lock(&self.state);
        let delta = s.dispatch(revision, intent).map_err(fail)?;
        self.patch(&s, delta)
    }
}

#[tauri::command]
pub async fn image_open(window: Window, source: ImageSource) -> Bridge<ImagePatch> {
    guard(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let app = window.app_handle();
        let owner = window.label();
        let runtime = window.state::<Runtime>();
        let local = files(app).map_err(fail)?;
        let roots = runtime
            .begin(app, owner, &local)
            .map_err(fail)?
            .workspace
            .roots_for(owner)
            .into_owned();
        let locate = |session_id: String, revision: u64, pos: ImagePosition| -> Bridge<_> {
            let app_state = window.state::<AppState>();
            let snap =
                app_state
                    .application
                    .attached_document_snapshot(owner, &session_id, revision)?;
            let reference =
                image_reference(&snap.content, pos).ok_or_else(|| fail("unsupported_reference"))?;
            let origin = MarkdownOrigin {
                session_id,
                revision,
                document: PathBuf::from(snap.file_path.ok_or_else(|| fail("save_first"))?),
                reference,
            };
            let path = storage::markdown_path(&origin).map_err(fail)?;
            // A link alone must not grant write access to arbitrary files.
            if roots.node(&path).is_none()
                && !path.starts_with(origin.document.parent().ok_or_else(|| fail("save_first"))?)
            {
                let chosen = app
                    .dialog()
                    .file()
                    .set_directory(path.parent().ok_or_else(|| fail("invalid_path"))?)
                    .set_file_name(filename(&path))
                    .add_filter("Image", &["jpg", "jpeg", "png", "bmp", "webp"])
                    .blocking_pick_file()
                    .ok_or_else(|| fail("cancelled"))?;
                let chosen = crate::commands::file_open::resolve_dialog_path(chosen)?;
                if super::physical_path(&chosen).map_err(fail)? != path {
                    return Err(fail("outside_root"));
                }
            }
            Ok((path, Some(origin)))
        };
        let (path, markdown) = match source {
            ImageSource::Workspace { node } => (
                roots.path(&local, &Node::from(node), false).map_err(fail)?,
                None,
            ),
            ImageSource::Markdown {
                session_id,
                revision,
                offset_utf16,
            } => locate(session_id, revision, ImagePosition::Utf16(offset_utf16))?,
            ImageSource::Preview {
                session_id,
                revision,
                line,
                ordinal,
            } => locate(session_id, revision, ImagePosition::Preview(line, ordinal))?,
        };
        if path.starts_with(&local.state) {
            return Err(fail("invalid_path"));
        }
        let (source, session) = storage::open(path, markdown).map_err(fail)?;
        let editors = window.state::<Editors>();
        let editor = Arc::new(Editor {
            token: token(),
            clipboard: editors.clipboard.clone(),
            source,
            inference: editors.inference.clone(),
            inferred: Default::default(),
            state: Mutex::new(session),
            draft: Mutex::default(),
            active: Mutex::default(),
            stop: AtomicBool::new(false),
        });
        let snap = {
            let s = lock(&editor.state);
            editor.patch(&s, s.snapshot())?
        };
        let mut slots = lock(&editors.sessions);
        if slots.contains_key(owner) {
            return Err(fail("operation_busy"));
        }
        slots.insert(owner.to_string(), editor);
        Ok(snap)
    })
    .await
    .map_err(fail)?
}
/// Begin loading only after the background panel has actually opened. No
/// image pixels are processed until the user requests automatic removal.
#[tauri::command]
pub async fn image_prepare_background(window: Window, token: String) -> Bridge<()> {
    let e = lookup(&window, &token)?;
    if e.inferred.get().is_none() {
        let engine = e.inference.clone();
        tauri::async_runtime::spawn_blocking(move || engine.prepare(window.app_handle()))
            .await
            .map_err(fail)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn image_apply(
    window: Window,
    token: String,
    revision: u64,
    operation: String,
    intent: ImageIntent,
    events: Channel<ImageProgress>,
) -> Bridge<ImagePatch> {
    let e = lookup(&window, &token)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _job = e.start("image_apply", &operation)?;
        use ImageIntent::*;
        let action = match intent {
            Select { id } => return e.apply(revision, Intent::Select(id)),
            Undo => return e.apply(revision, Intent::Undo),
            Redo => return e.apply(revision, Intent::Redo),
            Snapshot => return e.apply(revision, Intent::Snapshot),
            Settings { settings } => Action::Settings(settings.into()),
            Turn { clockwise } => Action::Turn(clockwise),
            Flip { horizontal } => Action::Flip(horizontal),
            Trim { angle } => Action::Trim(angle),
            Resize {
                width,
                height,
                percent,
                locked,
                by_height,
            } => Action::Resize {
                width,
                height,
                percent,
                locked,
                by_height,
            },
            Insert {
                tool,
                points,
                style,
                text,
            } => {
                if points.len() > MAX_POINTS {
                    return Err(fail("invalid_path"));
                }
                let kind = Kind::from(tool);
                let style = Style::from(style);
                let points: Vec<_> = points
                    .into_iter()
                    .map(|[x, y, pressure]| Point { x, y, pressure })
                    .collect();
                let caption = if kind == Kind::Text {
                    let layout = {
                        let s = lock(&e.state);
                        s.document
                            .scene()
                            .validate(s.document.size())
                            .map_err(fail)?
                    };
                    let width = Caption::width(Rect::around(&points), layout, style.font_size);
                    cerudew_image::paint::caption(&style, text, width).map_err(fail)?
                } else {
                    Caption::default()
                };
                Action::Insert(kind, points, style, caption)
            }
            Change { id, style, text } => {
                let style = Style::from(style);
                let width = lock(&e.state)
                    .document
                    .scene()
                    .object(id)
                    .filter(|o| o.kind == Kind::Text)
                    .map(|o| o.size.0);
                let caption = if let Some(w) = width {
                    cerudew_image::paint::caption(&style, text, w).map_err(fail)?
                } else {
                    Caption::default()
                };
                Action::Change(id, style, caption)
            }
            Transform { id, matrix } => Action::Transform(id, Matrix(matrix)),
            Copy { .. } | Cut { .. } | Paste { .. } => {
                e.check().map_err(fail)?;
                let mut state = lock(&e.state);
                let delta = {
                    let mut clipboard = lock(&e.clipboard);
                    match intent {
                        Copy { id } => clipboard.copy(&mut state, revision, id, false),
                        Cut { id } => clipboard.copy(&mut state, revision, id, true),
                        Paste { at: [x, y] } => {
                            clipboard.paste(&mut state, revision, Point::at(x, y))
                        }
                        _ => unreachable!(),
                    }
                }
                .map_err(fail)?;
                return e.patch(&state, delta);
            }
            Duplicate { id } => Action::Duplicate(id),
            Delete { id } => Action::Delete(id),
            Raise { id, up } => Action::Raise(id, up),
            Lock { id } => Action::Lock(id),
            Visibility { id } => Action::Visibility(id),
            Segment => {
                if lock(&e.state).document.revision() != revision {
                    return Err(fail("stale_image"));
                }
                let mask = if let Some(mask) = e.inferred.get() {
                    mask.clone()
                } else {
                    progress(&events, &operation, "model");
                    progress(&events, &operation, "inference");
                    let gray = e
                        .inference
                        .segment(window.app_handle(), &e.source.proxy, || {
                            e.check().map_err(error)
                        })
                        .map_err(fail)?;
                    e.inferred
                        .get_or_init(|| {
                            Arc::new(Mask {
                                width: gray.width(),
                                height: gray.height(),
                                pixels: gray.into_raw(),
                            })
                        })
                        .clone()
                };
                e.check().map_err(fail)?;
                progress(&events, &operation, "matte");
                Action::Mask(mask)
            }
            ClearMask => Action::ClearMask,
            Reset => Action::Reset,
        };
        e.apply(revision, Intent::Edit(action))
    })
    .await
    .map_err(fail)?
}

/// Wire format: little-endian u32 metadata length, UTF-8 JSON, then packed
/// little-endian f32 (x, y, pressure) samples. One transaction per stroke.
#[tauri::command]
pub async fn image_stroke(window: Window, request: tauri::ipc::Request<'_>) -> Bridge<ImagePatch> {
    #[derive(serde::Deserialize)]
    struct Header {
        token: String,
        revision: u64,
        tool: ImageTool,
        style: ImageStyle,
    }
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(fail("invalid_path"));
    };
    let (n, body) = bytes
        .split_at_checked(4)
        .ok_or_else(|| fail("invalid_path"))?;
    let size = u32::from_le_bytes(n.try_into().unwrap()) as usize;
    let (head, tail) = body
        .split_at_checked(size)
        .ok_or_else(|| fail("invalid_path"))?;
    if size > 4096
        || tail.is_empty()
        || tail.len() > MAX_POINTS * 12
        || !tail.len().is_multiple_of(12)
    {
        return Err(fail("invalid_path"));
    }
    let h: Header = serde_json::from_slice(head).map_err(fail)?;
    let tool = Kind::from(h.tool);
    if !tool.stroke() {
        return Err(fail("invalid_path"));
    }
    let e = lookup(&window, &h.token)?;
    let _job = e.start("image_stroke", "stroke")?;
    let points = tail
        .chunks_exact(12)
        .map(|p| {
            let at = |i: usize| f32::from_le_bytes(p[i..i + 4].try_into().unwrap());
            Point {
                x: at(0),
                y: at(4),
                pressure: at(8),
            }
        })
        .collect();
    e.apply(
        h.revision,
        Intent::Edit(Action::Insert(
            tool,
            points,
            h.style.into(),
            Caption::default(),
        )),
    )
}

#[tauri::command]
pub async fn image_angle(
    window: Window,
    token: String,
    operation: String,
    line: Option<[f32; 4]>,
) -> Bridge<Option<f32>> {
    let e = lookup(&window, &token)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _job = e.start("image_angle", &operation)?;
        let geometry = lock(&e.state).document.scene().settings.geometry;
        let angle = if let Some(line) = line {
            Some(
                geometry
                    .level(e.source.pixels.dimensions(), line)
                    .map_err(fail)?,
            )
        } else {
            straighten::estimate(&e.source.proxy).map(|tilt| geometry.corrected(tilt))
        };
        e.check().map_err(fail)?;
        Ok(angle)
    })
    .await
    .map_err(fail)?
}
#[tauri::command]
pub fn image_preview(
    window: Window,
    token: String,
    revision: u64,
    generation: u64,
    settings: ImageSettings,
    trim: bool,
) -> Bridge<ImageDraft> {
    let e = lookup(&window, &token)?;
    let s = lock(&e.state);
    if s.document.revision() != revision {
        return Err(fail("stale_image"));
    }
    let mut scene = s.document.scene().clone();
    scene.settings = settings.into();
    if trim {
        scene.settings.geometry.trim(s.document.size());
        scene.settings.geometry.output = None;
    }
    let layout = scene.validate(s.document.size()).map_err(fail)?;
    let mut draft = lock(&e.draft);
    if draft.as_ref().is_none_or(|(id, _, _)| *id < generation) {
        *draft = Some((generation, revision, scene));
    }
    Ok(ImageDraft {
        generation,
        width: layout.width,
        height: layout.height,
        matrix: layout.transform.0,
    })
}
#[tauri::command]
pub fn image_cancel(window: Window, token: String, operation: String) -> Bridge<()> {
    let e = lookup(&window, &token)?;
    if lock(&e.active).as_ref() == Some(&operation) {
        e.stop.store(true, Ordering::Release);
    }
    Ok(())
}
#[tauri::command]
pub fn image_close(window: Window, token: String, discard: bool) -> Bridge<()> {
    let e = lookup(&window, &token)?;
    let _job = e.start("image_close", "close")?;
    if !discard && lock(&e.state).document.dirty() {
        return Err(fail("unsaved_image"));
    }
    window.state::<Editors>().remove(window.label());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_engine_survives_closing_all_editors_until_app_exit() {
        let windows = Editors::default();
        let first = windows.inference.clone();
        let second = windows.inference.clone();
        assert!(Arc::ptr_eq(&first, &second));
        let previous = Arc::downgrade(&first);
        drop(first);
        drop(second);
        assert!(Arc::ptr_eq(
            &previous.upgrade().unwrap(),
            &windows.inference
        ));
        drop(windows);
        assert!(previous.upgrade().is_none());
    }
}
