//! Offline spreadsheet reference host. Readers are scoped to the invoking
//! window. Unattended jobs are limited to co-visible roots, validated again
//! immediately before an atomic replacement. A dependency failure cannot
//! change the outcome of the initiating editor save.
use super::operations::barrier::Barrier;
use super::*;
use crate::commands::file_open::check_workspace_version;
use crate::infra::workspace::Journal;
use cerudew_application::file_workspace::{ChangePlan, TextUpdate, WorkspaceCatalog};
use cerudew_contract::sheets::*;
use cerudew_core::{file_workspace::relative_path, sheets::dependencies::target_path};
use cerudew_sheets::{
    assign_name, project_file,
    workspace::{validate_transforms, Directory},
};
use std::{collections::BTreeMap, fs};

const GRID_EVENT: &str = "grid-sources-changed";
const PENDING: &str = "grid-pending.json";
#[derive(Default)]
pub(super) struct RuntimeState {
    queue: Mutex<Queue>,
    cache: Mutex<Catalog>,
    // Volatile, process-wide copy. Never persisted with the workspace.
    clipboard: Mutex<Option<GridClipboard>>,
}

#[tauri::command]
pub fn grid_session_copy(window: Window, contents: Option<GridClipboard>) -> Bridge<()> {
    guard(&window)?;
    *lock(&window.state::<Runtime>().sheets.clipboard) = contents;
    Ok(())
}

#[tauri::command]
pub fn grid_session_paste(window: Window, token: String) -> Bridge<Option<GridClipboard>> {
    guard(&window)?;
    let runtime = window.state::<Runtime>();
    let contents = lock(&runtime.sheets.clipboard);
    Ok(contents
        .as_ref()
        .filter(|copy| copy.token == token)
        .cloned())
}
#[derive(Default)]
struct Queue {
    running: bool,
    full: bool,
    paths: BTreeSet<PathBuf>,
    exact: BTreeMap<PathBuf, (String, Vec<GridTransform>)>,
}
impl Queue {
    /// File notifications can coalesce several successful saves before the
    /// scanner runs. Apply their exact maps in order against the last digest.
    fn saved(&mut self, path: &Path, version: &str, changes: Vec<GridTransform>) {
        if changes.is_empty() && !self.exact.contains_key(path) {
            return;
        }
        let latest = self.exact.entry(path.to_owned()).or_default();
        latest.0 = version.to_owned();
        latest.1.extend(changes);
    }
}
#[derive(Clone, Serialize, Deserialize)]
struct Pending {
    job: GridJob,
    version: String,
    error: String,
}
#[derive(Default)]
struct Catalog {
    initialized: bool,
    files: Directory,
    pending: BTreeMap<PathBuf, Pending>,
}
impl Catalog {
    fn init(&mut self, app: &AppHandle) -> Result<(), String> {
        if !self.initialized {
            self.pending = load_json_state(app, SCOPE, PENDING)
                .map_err(error)?
                .unwrap_or_default();
            self.initialized = true;
        }
        Ok(())
    }
    fn persist(&self, app: &AppHandle) -> Result<(), String> {
        persist_json_state(app, SCOPE, PENDING, &self.pending).map_err(error)
    }
}

fn allowed(roots: &Folders, local: &LocalFiles, path: &Path) -> bool {
    FileKind::of(path) == FileKind::Markdown
        && !path.starts_with(&local.state)
        && roots.node(path).is_some()
        && !path.components().any(|s| {
            s.as_os_str().to_str().is_some_and(|name| {
                let name = name.to_ascii_lowercase();
                matches!(name.as_str(), ".git" | ".hg" | ".svn" | ".obsidian")
                    || name.starts_with(".cerudew-transfer-")
            })
        })
}
fn read_versioned(path: &Path, local: &LocalFiles) -> Result<(String, String), String> {
    check_components(path, false)?;
    let version = workspace::digest(path)?;
    let text = local.read_version(path, &version)?;
    Ok((version, text))
}
fn paths(roots: &Folders, local: &LocalFiles) -> (BTreeSet<PathBuf>, Vec<String>) {
    let mut files = BTreeSet::new();
    let errors = roots.walk(local, None, |_, path, entry| {
        if entry.kind == FileKind::Markdown && allowed(roots, local, path) {
            files.insert(path.to_owned());
        }
        true
    });
    (files, errors)
}

pub(super) fn schedule(app: &AppHandle, paths: &[PathBuf], full: bool) {
    let state = app.state::<Runtime>();
    let mut queue = lock(&state.sheets.queue);
    queue.full |= full;
    for path in paths {
        if FileKind::of(path) == FileKind::Markdown {
            queue.paths.insert(path.clone());
        } else if path.is_dir() {
            queue.full = true;
        }
    }
    if queue.running || !queue.full && queue.paths.is_empty() {
        return;
    }
    queue.running = true;
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<Runtime>();
        loop {
            // Batch duplicate save/rename events. Fingerprints, not time,
            // identify the app's own writes.
            std::thread::sleep(Duration::from_millis(300));
            let _gate = lock(&runtime.transfers);
            let request = {
                let mut q = lock(&runtime.sheets.queue);
                if !q.full && q.paths.is_empty() {
                    q.running = false;
                    return;
                }
                std::mem::replace(
                    &mut *q,
                    Queue {
                        running: true,
                        ..Default::default()
                    },
                )
            };
            if let Err(e) = refresh(&app, &runtime, request, false) {
                eprintln!("[cerudew:grid] {e}");
            }
        }
    });
}
pub(crate) fn saved_grid(app: &AppHandle, path: &Path, version: &str, changes: Vec<GridTransform>) {
    let state = app.state::<Runtime>();
    lock(&state.sheets.queue).saved(path, version, changes);
    schedule(app, &[path.to_owned()], false);
}

fn refresh(
    app: &AppHandle,
    runtime: &Runtime,
    mut queue: Queue,
    retry: bool,
) -> Result<(), String> {
    let local = files(app)?;
    let (roots, scopes, registered) = {
        let data = lock(&runtime.data);
        let ws = &data.workspace;
        let mut scopes = vec![ws.roots.clone()];
        scopes.extend(ws.windows.keys().filter_map(|l| match ws.roots_for(l) {
            std::borrow::Cow::Owned(roots) => Some(roots),
            _ => None,
        }));
        (ws.watched_roots(), scopes, ws.roots.clone())
    };
    let mut cache = lock(&runtime.sheets.cache);
    cache.init(app)?;
    let mut updates = vec![];
    let explicit = queue.paths.clone();
    let stale = cache
        .files
        .paths()
        .filter(|p| !allowed(&roots, &local, p))
        .cloned()
        .collect::<Vec<_>>();
    for p in stale {
        cache.files.remove(&p);
    }
    if queue.full {
        let (found, errors) = paths(&roots, &local);
        queue.paths.extend(found);
        if errors.is_empty() {
            queue.paths.extend(cache.files.paths().cloned());
        } else {
            eprintln!(
                "[cerudew:grid] incomplete directory scan ({} errors)",
                errors.len()
            );
        }
    }
    for path in queue.paths {
        if !allowed(&roots, &local, &path) {
            continue;
        }
        if matches!(path.try_exists(), Ok(false)) {
            if let Some(update) = cache.files.remove(&path) {
                updates.push(update);
            }
            continue;
        }
        let Ok((version, source)) = read_versioned(&path, &local) else {
            continue;
        };
        let known = cache.files.version(&path).is_some();
        let transforms = queue
            .exact
            .remove(&path)
            .filter(|(v, _)| v == &version)
            .map(|(_, tr)| tr);
        if let Some(change) = cache
            .files
            .observe(path.clone(), version, source, transforms)
        {
            if known || explicit.contains(&path) {
                updates.push(change);
            }
        }
    }
    let retry_jobs = cache
        .pending
        .values()
        .filter(|p| retry && allowed(&roots, &local, Path::new(&p.job.path)))
        .map(|p| p.job.clone())
        .collect::<Vec<_>>();
    let jobs = cache.files.plan_including(&updates, &retry_jobs);
    if updates.is_empty() && jobs.is_empty() && !queue.full {
        return Ok(());
    }
    let mut seen = BTreeSet::new();
    let pending_before = !cache.pending.is_empty();
    for job in jobs {
        let path = PathBuf::from(&job.path);
        if !seen.insert(path.clone()) || !allowed(&roots, &local, &path) {
            continue;
        }
        let Some(scope) = scopes.iter().find(|s| {
            allowed(s, &local, &path)
                && job
                    .inputs
                    .iter()
                    .all(|input| allowed(s, &local, Path::new(&input.path)))
        }) else {
            continue;
        };
        let version = cache.files.version(&path).unwrap_or_default().to_owned();
        let result = (|| {
            if let Some(p) = cache.pending.get(&path) {
                if p.version != version
                    || p.job != job && p.job.inputs.iter().any(|i| !i.changes.is_empty())
                {
                    return Err("external_document_changed".into());
                }
            }
            let write = cache
                .files
                .prepare_scoped(&job, None, |p| allowed(scope, &local, p))?;
            if write
                .dependencies
                .iter()
                .any(|(p, _)| Path::new(p) != path && cache.pending.contains_key(Path::new(p)))
            {
                return Err("upstream_pending".into());
            }
            let original = cache.files.source(&path).ok_or("missing_file")?;
            let open = is_open(app, &path);
            if open && !write.structural && !job.inputs.iter().any(|i| !i.changes.is_empty()) {
                // Value-only updates to an open document are speculative. The
                // editor re-reads saved inputs on GRID_EVENT, never auto-saves.
                return Ok(());
            }
            if !open && original == write.content {
                return Ok(());
            }
            let changed = commit(
                app,
                scope,
                &registered,
                &local,
                &path,
                &write,
                false,
                |text| {
                    cache
                        .files
                        .prepare_scoped(&job, Some(text), |p| allowed(scope, &local, p))
                        .map(|w| w.content)
                },
            )?;
            if let Some(new_version) = changed {
                cache
                    .files
                    .observe(path.clone(), new_version, write.content, Some(vec![]));
            }
            Ok::<_, String>(())
        })();
        if let Err(error) = result {
            cache.pending.entry(path).or_insert(Pending {
                version,
                job,
                error,
            });
        } else {
            cache.pending.remove(&path);
        }
    }
    if pending_before || !cache.pending.is_empty() {
        cache.persist(app)?;
    }
    drop(cache);
    notify(app);
    Ok(())
}
fn notify(app: &AppHandle) {
    for label in app.webview_windows().keys().filter(|s| editor(s)) {
        let _ = app.emit_to(label, GRID_EVENT, ());
    }
}
fn is_open(app: &AppHandle, path: &Path) -> bool {
    app.state::<AppState>()
        .application
        .has_attached_document(path)
}

#[allow(clippy::too_many_arguments)]
fn commit(
    app: &AppHandle,
    roots: &Folders,
    registered: &Folders,
    local: &LocalFiles,
    path: &Path,
    write: &GridWrite,
    naming: bool,
    mut working: impl FnMut(&str) -> Result<String, String>,
) -> Result<Option<String>, String> {
    if !allowed(roots, local, path) {
        return Err("invalid_path".into());
    }
    let state = app.state::<AppState>();
    let runtime = app.state::<Runtime>();
    let mut barrier = is_open(app, path)
        .then(|| Barrier::acquire(app, &token()))
        .transpose()?;
    let _io = lock(&state.markdown_document_io_gate);
    let mut plan = ChangePlan::default();
    let mut previous = HashMap::new();
    if let Some(b) = &barrier {
        for (label, (id, revision)) in &b.ready {
            let snap = state.application.session_for_ui(id).map_err(error)?;
            if snap.file_path.as_deref().map(Path::new) != Some(path) {
                continue;
            }
            if snap.revision != *revision
                || snap.pending_proposal_id.is_some()
                || snap.staged_file_operation.is_some()
            {
                return Err("stale_session".into());
            }
            if naming && snap.is_dirty {
                return Err("save_reference_first".into());
            }
            check_workspace_version(&state, label, path, path)?;
            let content = working(&snap.content)?;
            previous.insert(label.clone(), path.to_owned());
            plan.working_copies.insert(id.clone(), content);
        }
    }
    // A newly attached window may have appeared while acquiring the gate.
    if is_open(app, path) && previous.is_empty() {
        return Err("editor_busy".into());
    }
    for (target, version) in &write.dependencies {
        let target = Path::new(target);
        if !allowed(roots, local, target) {
            return Err("invalid_path".into());
        }
        check_components(target, false)?;
        if workspace::digest(target)? != *version {
            return Err("external_document_changed".into());
        }
    }
    let source = local.read_version(path, &write.version)?;
    let disk_change = source != write.content && (barrier.is_none() || write.structural || naming);
    if disk_change {
        plan.updates.push(TextUpdate {
            original: path.to_owned(),
            final_path: path.to_owned(),
            version: write.version.clone(),
            content: write.content.clone(),
        });
    }
    let mut journal = Journal::begin(local)?;
    if registered.node(path).is_none() {
        let root = roots
            .0
            .iter()
            .find(|r| path.starts_with(&r.path))
            .ok_or("invalid_path")?;
        journal.include_temporary_root(root.path.clone())?;
    }
    let execute = (|| {
        journal.execute(local, &plan, &|| false, |_, _, _| {})?;
        if let Some(b) = &mut barrier {
            let changes = state.application.apply_workspace_change(
                &plan,
                roots,
                &[],
                &b.ready,
                |p| {
                    check_components(p, false)?;
                    fs::read_to_string(p).map_err(error)
                },
                || journal.seal(),
            )?;
            b.publish(changes, &previous);
        } else {
            journal.seal()?;
        }
        Ok::<(), String>(())
    })();
    if let Err(e) = execute {
        journal
            .rollback()
            .map_err(|why| format!("{e}; recovery_required: {why}"))?;
        return Err(e);
    }
    if let Err(e) = journal.cleanup() {
        eprintln!("[cerudew:grid] recovery_required: {e}");
    }
    if disk_change {
        local.invalidate(path);
        let mut data = lock(&runtime.data);
        data.own.record(path);
        data.workspace.invalidate(&[]);
        let revision = data.workspace.revision;
        drop(data);
        broadcast(
            app,
            FileWorkspacePatch::Invalidate {
                revision,
                preview: true,
            },
            None,
        );
        Ok(Some(workspace::digest(path)?))
    } else {
        Ok(None)
    }
}

#[tauri::command]
pub async fn grid_workspace(
    window: Window,
    session_id: String,
    intent: GridWorkspaceIntent,
) -> Bridge<GridWorkspaceView> {
    guard(&window)?;
    tauri::async_runtime::spawn_blocking(move || invoke(&window, &session_id, intent))
        .await
        .map_err(|e| failed(e.to_string()))?
        .map_err(failed)
}
fn invoke(
    window: &Window,
    session: &str,
    intent: GridWorkspaceIntent,
) -> Result<GridWorkspaceView, String> {
    let app = window.app_handle();
    let label = window.label();
    let state = window.state::<AppState>();
    let runtime = window.state::<Runtime>();
    let local = files(app)?;
    let doc = state
        .application
        .attached_document_path(label, session)?
        .ok_or("save_document_first")?;
    check_components(&doc, false)?;
    let doc = physical_path(&doc)?;
    if matches!(&intent, GridWorkspaceIntent::Folder) {
        super::dispatch(window, FileWorkspaceIntent::PickRoot, 0, 1)?;
    }
    let _gate = lock(&runtime.transfers);
    let (mut roots, registered) = {
        let data = runtime.begin(app, label, &local)?;
        (
            data.workspace.roots_for(label).into_owned(),
            data.workspace.roots.clone(),
        )
    };
    if roots.node(&doc).is_none() {
        roots.0.push(Folder {
            id: token(),
            path: doc.parent().ok_or("invalid_path")?.to_owned(),
            label: String::new(),
        });
    }
    let resolve = |raw: &str| -> Result<PathBuf, String> {
        let target = target_path(&doc, raw).ok_or("invalid_path")?;
        if !allowed(&roots, &local, &target) || target == doc {
            return Err("invalid_path".into());
        }
        check_components(&target, false)?;
        Ok(target)
    };
    let mut view = GridWorkspaceView::default();
    match intent {
        GridWorkspaceIntent::List | GridWorkspaceIntent::Folder => {
            let (files, errors) = paths(&roots, &local);
            for path in files {
                if path != doc {
                    if let Some(relative) = relative_path(&doc, &path) {
                        view.paths.push(relative);
                    }
                }
            }
            view.pending = errors;
        }
        GridWorkspaceIntent::Read { path } => {
            let target = resolve(&path)?;
            let (version, source) = read_versioned(&target, &local)?;
            view.file = Some(project_file(path, version, &source));
        }
        GridWorkspaceIntent::Name {
            path,
            version,
            table,
            name,
        } => {
            let target = resolve(&path)?;
            let source = local.read_version(&target, &version)?;
            let content = assign_name(&source, table, name)?;
            let write = GridWrite {
                version,
                content,
                structural: true,
                dependencies: vec![],
                warnings: vec![],
            };
            let changed = commit(
                app,
                &roots,
                &registered,
                &local,
                &target,
                &write,
                true,
                |_| Ok(write.content.replace("\r\n", "\n")),
            )?;
            if let Some(v) = changed {
                saved_grid(app, &target, &v, vec![]);
            }
            view.file = Some(project_file(
                path,
                workspace::digest(&target)?,
                &write.content,
            ));
        }
        GridWorkspaceIntent::Saved { version, changes } => {
            validate_transforms(&changes)?;
            if workspace::digest(&doc)? != version {
                return Err("external_document_changed".into());
            }
            saved_grid(app, &doc, &version, changes);
        }
        GridWorkspaceIntent::Pending => {}
        GridWorkspaceIntent::Retry => {
            refresh(
                app,
                &runtime,
                Queue {
                    full: true,
                    ..Default::default()
                },
                true,
            )?;
        }
    }
    let mut cache = lock(&runtime.sheets.cache);
    cache.init(app)?;
    for (path, item) in &cache.pending {
        if allowed(&roots, &local, path) {
            if let Some(name) = relative_path(&doc, path) {
                view.pending.push(format!("{name} · {}", item.error));
            }
        }
    }
    for path in &cache.files.warnings {
        if allowed(&roots, &local, path) {
            if let Some(name) = relative_path(&doc, path) {
                view.pending.push(format!("{name} · ambiguous_axis"));
            }
        }
    }
    Ok(view)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rapid_saves_retain_all_maps_with_the_last_version() {
        let path = Path::new("source.md");
        let change = |id: &str| GridTransform {
            name: "単価".into(),
            rows: vec![Some(0), Some(2)],
            columns: vec![],
            moved: None,
            renamed: None,
            operation: Some(id.into()),
            undo: false,
        };
        let mut queue = Queue::default();
        queue.saved(path, "1", vec![change("a")]);
        queue.saved(path, "2", vec![change("b")]);
        queue.saved(path, "3", vec![]);
        assert_eq!(
            queue.exact[path],
            ("3".to_owned(), vec![change("a"), change("b")])
        );
    }
}
