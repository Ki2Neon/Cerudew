//! Private desktop file workspace. No command accepts an arbitrary absolute
//! source path: pickers, drop events and the OS clipboard originate transfers.
mod browsing;
pub mod images;
mod operations;
mod sheets;
pub use sheets::*;

use super::CommandErrorPayload;
use crate::infra::workspace::watch::{stamp, EntryStamp, LocalWrites};
use crate::{
    infra::{
        app_config_dir,
        json_state_store::{load_json_state, persist_json_state},
        workspace::{self, check_components, error, physical_path, watch, LocalFiles},
    },
    AppState,
};
pub use browsing::*;
use cerudew_application::file_workspace::{
    FileWorkspace, Folder, Folders, Navigation, RootOrder, WorkspaceView,
};
use cerudew_contract::file_workspace::*;
use cerudew_core::file_workspace::{FileKind, FileTree, Node, Sort, TreeRow};
pub use operations::*;
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeSet, HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex, MutexGuard,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, Window};
use tauri_plugin_dialog::DialogExt;

const SCOPE: &str = "file_workspace";
const NAME: &str = "file-workspace.json";
const EVENT: &str = "file-workspace-patch";
type Bridge<T> = Result<T, CommandErrorPayload>;
fn failed(message: impl Into<String>) -> CommandErrorPayload {
    let message = message.into();
    CommandErrorPayload::new("file_workspace", message)
}
fn editor(label: &str) -> bool {
    label == crate::MAIN_WINDOW_LABEL || label.starts_with(crate::TRAY_UNTITLED_WINDOW_LABEL_PREFIX)
}
fn guard(window: &Window) -> Bridge<()> {
    if editor(window.label()) {
        Ok(())
    } else {
        Err(failed("invalid_window"))
    }
}
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}
fn token() -> String {
    format!("{:032x}", rand::random::<u128>())
}
fn send(app: &AppHandle, label: &str, event: FileWorkspacePatch) {
    let _ = app.emit_to(label, EVENT, event);
}
fn broadcast(app: &AppHandle, event: FileWorkspacePatch, skip: Option<&str>) {
    for label in app
        .webview_windows()
        .keys()
        .filter(|s| editor(s) && Some(s.as_str()) != skip)
    {
        send(app, label, event.clone());
    }
}

#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Preferences {
    roots: Vec<FileRoot>,
    windows: HashMap<String, Layout>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Layout {
    width: u32,
    height: u32,
    visible: bool,
    sort: WorkspaceSort,
    #[serde(default)]
    descending: Option<bool>,
    #[serde(default = "show_preview")]
    preview_visible: bool,
    expanded: Vec<FileNode>,
}
fn show_preview() -> bool {
    true
}
impl From<&WorkspaceView> for Layout {
    fn from(v: &WorkspaceView) -> Self {
        Self {
            width: v.width,
            height: v.preview_height,
            visible: v.visible,
            sort: order(v.tree.sort),
            descending: Some(v.tree.descending),
            preview_visible: v.preview_visible,
            expanded: v
                .tree
                .expanded
                .iter()
                .filter(|n| v.temporary.as_ref().is_none_or(|r| r.id != n.root_id))
                .map(Into::into)
                .collect(),
        }
    }
}
fn order(s: Sort) -> WorkspaceSort {
    match s {
        Sort::Name => WorkspaceSort::Name,
        Sort::Size => WorkspaceSort::Size,
        Sort::Modified => WorkspaceSort::Modified,
    }
}
fn sort(s: WorkspaceSort) -> Sort {
    match s {
        WorkspaceSort::Name => Sort::Name,
        WorkspaceSort::Size => Sort::Size,
        WorkspaceSort::Modified => Sort::Modified,
    }
}
fn root_dto(f: &Folder) -> FileRoot {
    FileRoot {
        id: f.id.clone(),
        label: f.label.clone(),
        path: f.path.to_string_lossy().into_owned(),
        temporary: false,
    }
}
fn files(app: &AppHandle) -> Result<LocalFiles, String> {
    Ok(LocalFiles {
        state: app_config_dir(app).map_err(error)?.join("file-workspace"),
        pdfium: app.path().resource_dir().map_err(error)?.join("pdfium"),
    })
}

#[derive(Default)]
struct Desktop {
    loaded: bool,
    workspace: FileWorkspace,
    persisted: Preferences,
    warnings: Vec<String>,
    watcher: Option<watch::DirectoryWatch>,
    watched: BTreeSet<PathBuf>,
    own: LocalWrites,
    offers: HashMap<String, RenameOffer>,
    drops: HashMap<String, (String, Vec<PathBuf>, Instant)>,
    cut: Vec<PathBuf>,
    pending: HashMap<String, operations::PendingDecision>,
}

struct RenameOffer {
    from: PathBuf,
    to: PathBuf,
    stamp: EntryStamp,
    recipients: HashSet<String>,
}

type Reservations = HashMap<String, (String, mpsc::Sender<Option<(String, u64)>>)>;
#[derive(Default)]
pub struct Runtime {
    data: Mutex<Desktop>,
    sheets: sheets::RuntimeState,
    transfers: Mutex<()>,
    cancel: Mutex<HashMap<(String, String), Arc<AtomicBool>>>,
    queries: Mutex<HashMap<String, Arc<browsing::SearchTask>>>,
    previews: Mutex<HashMap<String, u64>>,
    reservations: Mutex<Reservations>,
    clipboard: Mutex<Option<arboard::Clipboard>>,
}
impl Runtime {
    #[cfg(feature = "e2e")]
    pub(crate) fn diagnostics(&self) -> std::collections::BTreeMap<String, FileWorkspaceSnapshot> {
        let data = lock(&self.data);
        data.workspace
            .windows
            .keys()
            .map(|label| (label.clone(), snapshot(&data, label, 0, 1, false)))
            .collect()
    }

    pub fn close(&self, app: &AppHandle, label: &str) {
        let mut data = lock(&self.data);
        data.offers.retain(|_, offer| {
            offer.recipients.remove(label);
            !offer.recipients.is_empty()
        });
        if data
            .workspace
            .windows
            .remove(label)
            .is_some_and(|v| v.temporary.is_some())
        {
            if let Ok(local) = files(app) {
                data.start_watch(app, &local);
            }
        }
        data.drops.remove(label);
        data.pending.remove(label);
        if let Some(task) = lock(&self.queries).remove(label) {
            task.cancel();
        }
        lock(&self.previews).remove(label);
        lock(&self.reservations).remove(label);
        for ((owner, _), flag) in lock(&self.cancel).iter() {
            if owner == label {
                flag.store(true, Ordering::Relaxed);
            }
        }
    }
    fn begin(
        &self,
        app: &AppHandle,
        label: &str,
        local: &LocalFiles,
    ) -> Result<MutexGuard<'_, Desktop>, String> {
        let mut data = lock(&self.data);
        if !data.loaded {
            let prefs = load_json_state::<_, Preferences>(app, SCOPE, NAME)
                .map_err(error)?
                .unwrap_or_default();
            data.load(prefs, local);
        }
        if data.watcher.is_none() && !data.workspace.roots.0.is_empty() {
            data.start_watch(app, local);
        }
        if !data.workspace.windows.contains_key(label) {
            let mut view = WorkspaceView::default();
            if let Some(saved) = data.persisted.windows.get(label) {
                view.width = saved.width.clamp(200, 720);
                view.preview_height = saved.height.clamp(90, 1600);
                view.visible = saved.visible;
                view.tree.sort = sort(saved.sort.clone());
                // Previously date and size were descending, and names ascending.
                view.tree.descending = saved.descending.unwrap_or(view.tree.sort != Sort::Name);
                view.preview_visible = saved.preview_visible;
                view.tree.expanded = saved
                    .expanded
                    .iter()
                    .cloned()
                    .map(Node::from)
                    .filter(Node::is_valid)
                    .collect();
            }
            data.workspace.windows.insert(label.into(), view);
        }
        Ok(data)
    }
}
/// Recover before opening the startup document, exposing a view or starting
/// the public API. The recursive watcher waits for the first editor view.
pub(crate) fn initialize(app: &AppHandle) -> Result<(), crate::infra::JsonStateStoreError> {
    let prefs = load_json_state::<_, Preferences>(app, SCOPE, NAME)?.unwrap_or_default();
    if let Ok(local) = files(app) {
        lock(&app.state::<Runtime>().data).load(prefs, &local);
    }
    Ok(())
}
impl Desktop {
    fn load(&mut self, prefs: Preferences, local: &LocalFiles) {
        self.workspace.roots.0 = prefs
            .roots
            .iter()
            .filter(|r| !r.temporary)
            .map(|r| Folder {
                id: r.id.clone(),
                label: r.label.clone(),
                path: PathBuf::from(&r.path),
            })
            .collect();
        if let Err(e) = workspace::recover(local, &self.workspace.roots) {
            self.warnings.push(format!("recovery_required: {e}"));
        }
        self.persisted = prefs;
        self.loaded = true;
    }
    fn save(&mut self, app: &AppHandle) -> Result<(), String> {
        self.persisted.roots = self.workspace.roots.0.iter().map(root_dto).collect();
        for (id, v) in &self.workspace.windows {
            self.persisted.windows.insert(id.clone(), Layout::from(v));
        }
        self.persisted.windows.retain(|label, _| {
            label == crate::MAIN_WINDOW_LABEL || self.workspace.windows.contains_key(label)
        });
        persist_json_state(app, SCOPE, NAME, &self.persisted).map_err(error)
    }
    fn start_watch(&mut self, app: &AppHandle, local: &LocalFiles) {
        // Even with an unchanged set of watched paths, one window may have
        // left a temporary root that is still visible to another editor.
        let workspace = &self.workspace;
        self.offers.retain(|token, offer| {
            offer.recipients.retain(|label| {
                let keep = workspace.can_observe_rename(label, &offer.from, &offer.to);
                if !keep {
                    send(
                        app,
                        label,
                        FileWorkspacePatch::DismissRename {
                            token: token.clone(),
                        },
                    );
                }
                keep
            });
            !offer.recipients.is_empty()
        });
        let paths: BTreeSet<_> = self
            .workspace
            .watched_roots()
            .0
            .into_iter()
            .map(|f| f.path)
            .collect();
        if paths == self.watched {
            return;
        }
        let handle = app.clone();
        self.watcher = watch::start(&paths, local.state.clone(), move |batch| {
            refresh_changes(&handle, batch)
        });
        self.watched = paths;
        sheets::schedule(app, &[], true);
    }
}
pub fn receive_drop(window: &Window, paths: &[PathBuf], x: f64, y: f64) {
    if !editor(window.label()) || paths.is_empty() {
        return;
    }
    let id = token();
    let state = window.state::<Runtime>();
    lock(&state.data).drops.insert(
        window.label().to_owned(),
        (id.clone(), paths.to_vec(), Instant::now()),
    );
    send(
        window.app_handle(),
        window.label(),
        FileWorkspacePatch::Drop { token: id, x, y },
    );
}

fn refresh_changes(app: &AppHandle, mut batch: watch::Changes) {
    let runtime = app.state::<Runtime>();
    let _gate = lock(&runtime.transfers);
    let mut data = lock(&runtime.data);
    let roots = data.workspace.watched_roots();
    let Ok(local) = files(app) else { return };
    let mut parents = HashSet::new();
    let mut affected = HashSet::new();
    data.own.filter(&mut batch);
    sheets::schedule(
        app,
        &batch.paths.iter().cloned().collect::<Vec<_>>(),
        batch.rescan,
    );
    for path in &batch.paths {
        let mut relevant = false;
        for node in roots.nodes(path) {
            relevant = true;
            affected.insert(node.clone());
            parents.insert(node.parent().unwrap_or_else(|| node.clone()));
            if path.is_dir() {
                parents.insert(node);
            }
        }
        if relevant {
            local.invalidate(path);
        }
    }
    if parents.is_empty() && !batch.rescan {
        return;
    }
    for (from, to) in batch.renames {
        if roots.node(&from).is_none()
            || roots.node(&to).is_none()
            || from.exists()
            || !to.exists()
            || data
                .offers
                .values()
                .any(|item| item.from == from && item.to == to)
        {
            continue;
        }
        if data.offers.len() >= 128 {
            continue;
        }
        let recipients: HashSet<_> = data
            .workspace
            .windows
            .keys()
            .filter(|label| data.workspace.can_observe_rename(label, &from, &to))
            .cloned()
            .collect();
        if recipients.is_empty() {
            continue;
        }
        let Ok(stamp) = stamp(&to) else { continue };
        let id = token();
        let event = FileWorkspacePatch::Rename {
            token: id.clone(),
            from: from.to_string_lossy().into_owned(),
            to: to.to_string_lossy().into_owned(),
        };
        for label in &recipients {
            send(app, label, event.clone());
        }
        data.offers.insert(
            id,
            RenameOffer {
                from,
                to,
                stamp,
                recipients,
            },
        );
    }
    data.workspace.invalidate(&if batch.rescan {
        vec![]
    } else {
        parents.into_iter().collect()
    });
    let revision = data.workspace.revision;
    let targets = data
        .workspace
        .windows
        .iter()
        .filter_map(|(label, view)| {
            let preview = view
                .tree
                .focus
                .as_ref()
                .is_some_and(|n| affected.contains(n));
            let projects = batch.rescan
                || affected.iter().any(|n| {
                    view.temporary.as_ref().is_some_and(|r| r.id == n.root_id)
                        || data.workspace.roots.root(&n.root_id).is_ok()
                });
            projects.then(|| (label.clone(), preview))
        })
        .collect::<Vec<_>>();
    drop(data);
    for (label, preview) in targets {
        send(
            app,
            &label,
            FileWorkspacePatch::Invalidate { revision, preview },
        );
    }
}

fn row(tree: &FileTree, entry: &TreeRow) -> WorkspaceRow {
    let folder = if entry.entry.kind == FileKind::Directory {
        entry.node.clone()
    } else {
        entry.node.parent().unwrap_or_else(|| entry.node.clone())
    };
    WorkspaceRow {
        node: (&entry.node).into(),
        folder: (&folder).into(),
        name: entry.entry.name.clone(),
        kind: entry.entry.kind.into(),
        expanded: entry.expanded,
        depth: entry.depth,
        selected: tree.selected.contains(&entry.node),
        size: entry.entry.size,
        modified: entry.entry.modified,
        error: entry.error.clone(),
    }
}
fn snapshot(
    data: &Desktop,
    label: &str,
    start: usize,
    count: usize,
    follow: bool,
) -> FileWorkspaceSnapshot {
    let view = &data.workspace.windows[label];
    let tree = &view.tree;
    let total = tree.rows.len();
    let count = count.clamp(1, 512);
    let focus_index = tree.focus.as_ref().and_then(|n| tree.position(n));
    let mut start = start.min(total.saturating_sub(count));
    if let Some(index) = focus_index.filter(|i| follow && (*i < start || *i >= start + count)) {
        start = index.saturating_sub(count / 2);
    }
    FileWorkspaceSnapshot {
        revision: data.workspace.revision,
        roots: data
            .workspace
            .roots_for(label)
            .0
            .iter()
            .map(|r| FileRoot {
                temporary: view.temporary.as_ref().is_some_and(|temp| r.id == temp.id),
                ..root_dto(r)
            })
            .collect(),
        start,
        total,
        rows: tree
            .rows
            .iter()
            .skip(start)
            .take(count)
            .map(|r| row(tree, r))
            .collect(),
        focus: focus_index.map(|i| row(tree, &tree.rows[i])),
        focus_index,
        selection_count: tree.selected.len(),
        selection_revision: tree.selection_revision,
        sort: order(tree.sort),
        descending: tree.descending,
        preview_visible: view.preview_visible,
        width: view.width,
        preview_height: view.preview_height,
        visible: view.visible,
        warnings: data.warnings.clone(),
    }
}

#[tauri::command]
pub async fn file_workspace(
    window: Window,
    intent: FileWorkspaceIntent,
    start: usize,
    count: usize,
) -> Bridge<FileWorkspaceSnapshot> {
    guard(&window)?;
    tauri::async_runtime::spawn_blocking(move || dispatch(&window, intent, start, count))
        .await
        .map_err(|e| failed(e.to_string()))?
        .map_err(failed)
}
fn dispatch(
    window: &Window,
    intent: FileWorkspaceIntent,
    start: usize,
    count: usize,
) -> Result<FileWorkspaceSnapshot, String> {
    use FileWorkspaceIntent::*;
    let app = window.app_handle();
    let local = files(app)?;
    let label = window.label();
    let runtime = window.state::<Runtime>();
    let picked = if matches!(&intent, PickRoot) {
        app.dialog()
            .file()
            .blocking_pick_folder()
            .map(|v| v.into_path().map_err(error))
            .transpose()?
    } else {
        None
    };
    let root_change = matches!(
        &intent,
        PickRoot | RemoveRoot { .. } | LabelRoot { .. } | OrderRoot { .. } | MoveRoot { .. }
    );
    let document_change = matches!(&intent, FollowDocument { .. });
    let _gate = if document_change {
        // A release after a successful rename can trigger a new document path
        // before the operation has finished publishing its tree updates.
        Some(lock(&runtime.transfers))
    } else if root_change {
        Some(runtime.transfers.try_lock().map_err(|_| "operation_busy")?)
    } else {
        None
    };
    let persist = !matches!(
        &intent,
        Read | Select { .. } | Up | FollowDocument { session: None, .. }
    );
    let follow = matches!(
        &intent,
        PickRoot
            | FollowDocument { .. }
            | Reveal { .. }
            | Up
            | Sort { .. }
            | SortDirection { .. }
            | Level { .. }
            | CollapseAll
            | MoveRoot { .. }
    );
    let document = if let FollowDocument {
        session: Some(session),
        ..
    } = &intent
    {
        let state = window.state::<AppState>();
        let path = state.application.attached_document_path(label, session)?;
        path.filter(|p| FileKind::of(p) == FileKind::Markdown)
            .map(|p| {
                check_components(&p, false)?;
                let file = physical_path(&p)?;
                if !file.is_file() || file.starts_with(&local.state) {
                    return Err("invalid_path".to_owned());
                }
                Ok(file)
            })
            .transpose()?
    } else {
        None
    };
    let mut data = runtime.begin(app, label, &local)?;
    let nav = match intent {
        Read => Navigation::Read,
        FollowDocument { show, .. } => Navigation::FollowDocument {
            path: document,
            temporary_id: token(),
            show,
        },
        Layout {
            width,
            height,
            visible,
        } => Navigation::Layout(width, height, visible),
        Sort { sort: s } => Navigation::Sort(sort(s)),
        SortDirection { descending } => Navigation::SortDirection(descending),
        Preview { visible } => Navigation::Preview(visible),
        ManagedFiles { visible } => Navigation::ManagedFiles(visible),
        Level { id, expand } => Navigation::Level(id, expand),
        CollapseAll => Navigation::CollapseAll,
        Up => Navigation::Up,
        Select {
            node,
            toggle,
            range,
        } => Navigation::Select(node.into(), toggle, range),
        Reveal { node } => Navigation::Reveal(node.into()),
        Toggle { node } => Navigation::Toggle(node.into()),
        PickRoot => {
            if let Some(path) = picked {
                let path = physical_path(&path)?;
                check_components(&path, false)?;
                if !path.is_dir() || path.starts_with(&local.state) {
                    return Err("invalid_root".into());
                }
                let title = path
                    .file_name()
                    .unwrap_or_else(|| path.as_os_str())
                    .to_string_lossy()
                    .into_owned();
                let node = data.workspace.register(Folder {
                    id: token(),
                    path,
                    label: title,
                });
                data.workspace
                    .windows
                    .get_mut(label)
                    .unwrap()
                    .tree
                    .expanded
                    .insert(node.clone());
                Navigation::Reveal(node)
            } else {
                Navigation::Read
            }
        }
        RemoveRoot { id } => {
            data.workspace.remove_root(label, &id)?;
            Navigation::Read
        }
        LabelRoot { id, label: title } => {
            if title.trim().is_empty() {
                return Err("invalid_name".into());
            }
            data.workspace
                .roots
                .0
                .iter_mut()
                .find(|r| r.id == id)
                .ok_or("unknown_root")?
                .label = title.trim().into();
            Navigation::Read
        }
        OrderRoot { id, down } => {
            let order = if down { RootOrder::Down } else { RootOrder::Up };
            data.workspace.reorder_root(label, &id, order)?;
            Navigation::Read
        }
        MoveRoot { id, target, after } => {
            let order = if after {
                RootOrder::After(&target)
            } else {
                RootOrder::Before(&target)
            };
            data.workspace.reorder_root(label, &id, order)?;
            Navigation::Read
        }
    };
    if root_change {
        data.workspace.roots_changed();
    }
    data.workspace.dispatch(label, nav, &local)?;
    if root_change || document_change {
        data.start_watch(app, &local);
    }
    if persist {
        data.save(app)?;
    }
    let result = snapshot(&data, label, start, count, follow);
    drop(data);
    if root_change {
        broadcast(
            app,
            FileWorkspacePatch::Invalidate {
                revision: result.revision,
                preview: false,
            },
            Some(label),
        );
    }
    Ok(result)
}
