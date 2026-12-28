pub(super) mod barrier;
use super::*;
use crate::infra::{update_recent_files, workspace::Journal};
use barrier::Barrier;
use cerudew_application::file_workspace::{ChangePlan, Conflict};
use cerudew_core::{
    file_workspace::{insertion, relocate_path},
    RecentFile, RecentFiles,
};
use std::fs;

// A retry must have the same operation, action, clipboard or selection, and
// target versions as the request that produced the collision dialog.
pub(super) struct PendingDecision {
    operation: String,
    action: FileOperation,
    requests: Vec<(PathBuf, PathBuf, bool)>,
    versions: HashMap<PathBuf, String>,
}

#[tauri::command]
pub fn file_workspace_ready(
    window: Window,
    operation: String,
    session: Option<String>,
    revision: u64,
) -> Bridge<()> {
    guard(&window)?;
    let runtime = window.state::<Runtime>();
    let waiting = lock(&runtime.reservations);
    if let Some((_, reply)) = waiting
        .get(window.label())
        .filter(|(op, _)| op == &operation)
    {
        let _ = reply.send(session.map(|id| (id, revision)));
    }
    Ok(())
}
#[tauri::command]
pub fn file_workspace_cancel(window: Window, operation: String) -> Bridge<()> {
    guard(&window)?;
    let runtime = window.state::<Runtime>();
    let mut data = lock(&runtime.data);
    if data
        .pending
        .get(window.label())
        .is_some_and(|p| p.operation == operation)
    {
        data.pending.remove(window.label());
    }
    drop(data);
    if let Some(cancel) = lock(&runtime.cancel).get(&(window.label().into(), operation)) {
        cancel.store(true, Ordering::Relaxed);
    }
    Ok(())
}

#[tauri::command]
pub async fn file_workspace_operation(
    window: Window,
    operation: String,
    action: FileOperation,
    policy: CollisionPolicy,
) -> Bridge<FileOperationReply> {
    guard(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = window.state::<Runtime>();
        let _gate = runtime
            .transfers
            .try_lock()
            .map_err(|_| "operation_busy".to_string())?;
        let cancelled = Arc::new(AtomicBool::new(false));
        let key = (window.label().to_owned(), operation.clone());
        lock(&runtime.cancel).insert(key.clone(), cancelled.clone());
        let result = run(&window, &runtime, &operation, action, policy, &|| {
            cancelled.load(Ordering::Relaxed)
        });
        lock(&runtime.cancel).remove(&key);
        result
    })
    .await
    .map_err(|e| failed(e.to_string()))?
    .map_err(failed)
}

fn os_drag(window: &Window, paths: Vec<PathBuf>) -> Result<(), String> {
    let owner = window.clone();
    let (tx, rx) = mpsc::channel();
    window
        .run_on_main_thread(move || {
            let result = (|| -> Result<(), String> {
                #[cfg(target_os = "linux")]
                let owner = owner.gtk_window().map_err(error)?;
                #[cfg(target_os = "linux")]
                let gtk_paths = paths.clone();
                drag::start_drag(
                    &owner,
                    drag::DragItem::Files(paths),
                    drag::Image::Raw(include_bytes!("../../../icons/32x32.png").to_vec()),
                    |_, _| {},
                    drag::Options::default(),
                )
                .map_err(error)?;
                #[cfg(target_os = "linux")]
                workspace::gtk_transfer::serve_until_drag_end(&owner, &gtk_paths)?;
                Ok(())
            })();
            let _ = tx.send(result);
        })
        .map_err(error)?;
    rx.recv().map_err(error)?
}

fn clipboard<T>(
    runtime: &Runtime,
    run: impl FnOnce(&mut arboard::Clipboard) -> Result<T, arboard::Error>,
) -> Result<T, String> {
    let mut clip = lock(&runtime.clipboard);
    if clip.is_none() {
        *clip = Some(arboard::Clipboard::new().map_err(error)?);
    }
    run(clip.as_mut().unwrap()).map_err(error)
}

fn inserted(
    window: &Window,
    session: String,
    paths: &[PathBuf],
    copy: bool,
) -> Result<String, String> {
    let state = window.state::<AppState>();
    if !state
        .application
        .is_attached_to_window(window.label(), &session)
    {
        return Err("stale_session".into());
    }
    let doc = state.application.session_for_ui(&session).map_err(error)?;
    let pending = doc.file_path.is_none();
    let path = doc
        .file_path
        .map(PathBuf::from)
        .or_else(|| {
            state
                .startup_memos
                .pending_asset_path(window.label(), Some(&session))
        })
        .ok_or("save_first")?;
    check_components(&path, pending)?;
    let dir = path.parent().ok_or("invalid_path")?;
    if paths.iter().any(|p| !p.is_file()) {
        return Err("invalid_path".into());
    }
    let mut markdown = vec![];
    for src in paths {
        let mut target = src.clone();
        if copy {
            if FileKind::of(src).is_asset() {
                let sources = std::slice::from_ref(src);
                let files = if pending {
                    crate::usecase::import_files_into(&state.asset_repository, dir, sources)
                } else {
                    crate::usecase::import_markdown_assets(&state.asset_repository, &path, sources)
                }
                .map_err(error)?;
                target = files[0].copied_path.clone();
            } else {
                let name = src.file_name().ok_or("invalid_name")?;
                let dest = dir.join(name);
                let local = files(window.app_handle())?;
                let plan = ChangePlan::transfers(
                    &Folders::default(),
                    &local,
                    vec![(src.clone(), dest, true)],
                    Conflict::Keep,
                )?;
                target = plan.transfers[0].to.clone();
                workspace::copy_attachment(src, &target)?;
            }
        }
        markdown.push(insertion(&path, &target).ok_or("different_volume")?);
    }
    Ok(markdown.join("\n"))
}

fn run(
    window: &Window,
    runtime: &Runtime,
    op: &str,
    action: FileOperation,
    policy: CollisionPolicy,
    cancelled: &dyn Fn() -> bool,
) -> Result<FileOperationReply, String> {
    let app = window.app_handle();
    let label = window.label();
    let local = files(app)?;
    let (roots, temporary) = {
        let data = runtime.begin(app, label, &local)?;
        let temporary = data.workspace.windows[label]
            .temporary
            .as_ref()
            .map(|r| r.path.clone());
        (data.workspace.roots_for(label).into_owned(), temporary)
    };
    let state = window.state::<AppState>();
    let resolve = |n: FileNode| roots.path(&local, &n.into(), false);
    let targets = |node: FileNode| -> Result<Vec<PathBuf>, String> {
        let nodes = lock(&runtime.data).workspace.targets(label, node.into());
        Ok(roots
            .sources(&local, nodes)?
            .into_iter()
            .map(|(_, path)| path)
            .collect())
    };
    let mut result = FileOperationReply {
        operation: op.into(),
        path: None,
        markdown: None,
        collisions: vec![],
        failures: vec![],
        changed: 0,
    };
    let mut requests = vec![];
    let mut removed = vec![];
    let mut proposal = None;
    let mut clear_cut = false;
    let mut staged_create = None;
    let requested_action = action.clone();
    let decision = lock(&runtime.data).pending.remove(label);
    if policy != CollisionPolicy::Ask
        && !decision
            .as_ref()
            .is_some_and(|p| p.operation == op && p.action == action)
    {
        return Err("stale_selection".into());
    }
    let policy = match policy {
        CollisionPolicy::Ask => Conflict::Ask,
        CollisionPolicy::Keep => Conflict::Keep,
        CollisionPolicy::Replace => Conflict::Replace,
        CollisionPolicy::Skip => Conflict::Skip,
    };
    match action {
        FileOperation::Open { node } => {
            let source = resolve(node)?;
            if source.is_file() && cerudew_core::is_supported_markdown_path(&source) {
                result.path = Some(source.to_string_lossy().into_owned());
            } else {
                if executable(&source) {
                    return Err("executable_blocked".into());
                }
                tauri_plugin_opener::open_path(source, None::<&str>).map_err(error)?;
            }
            return Ok(result);
        }
        FileOperation::Reveal { node } => {
            tauri_plugin_opener::reveal_item_in_dir(resolve(node)?).map_err(error)?;
            return Ok(result);
        }
        FileOperation::Insert {
            node,
            session,
            copy,
        } => {
            result.markdown = Some(inserted(window, session, &targets(node)?, copy)?);
            return Ok(result);
        }
        FileOperation::CopyPath { node } => {
            let paths = targets(node)?
                .into_iter()
                .map(|p| p.to_string_lossy().into_owned())
                .collect::<Vec<_>>();
            clipboard(runtime, |c| c.set_text(paths.join("\n")))?;
            lock(&runtime.data).cut.clear();
            return Ok(result);
        }
        FileOperation::Drag { node } => {
            os_drag(window, targets(node)?)?;
            return Ok(result);
        }
        FileOperation::Clipboard { node, cut } => {
            let paths = targets(node)?;
            #[cfg(target_os = "linux")]
            workspace::gtk_transfer::set_clipboard(window, paths.clone(), cut)?;
            #[cfg(not(target_os = "linux"))]
            clipboard(runtime, |c| c.set().file_list(&paths))?;
            lock(&runtime.data).cut = if cut { paths } else { vec![] };
            return Ok(result);
        }
        FileOperation::Create {
            parent,
            name,
            directory,
        } => {
            let node = Node::from(parent).child(&name).ok_or("invalid_name")?;
            let path = roots.path(&local, &node, true)?;
            // Use exactly the same conflict handling, journaling and exclusive
            // publication as copy. The empty source stays in application storage.
            let stage = tempfile::tempdir_in(&local.state).map_err(error)?;
            let source = stage.path().join(&name);
            if directory {
                fs::create_dir(&source).map_err(error)?;
            } else {
                fs::File::create_new(&source).map_err(error)?;
            }
            requests.push((source, path, true));
            staged_create = Some(stage);
        }
        FileOperation::Rename { node, name } => {
            let node: Node = node.into();
            let dest = node
                .parent()
                .ok_or("protected_root")?
                .child(&name)
                .ok_or("invalid_name")?;
            requests.push((
                roots.path(&local, &node, false)?,
                roots.path(&local, &dest, true)?,
                false,
            ));
        }
        FileOperation::Delete { node, selection } => {
            let nodes = {
                let data = lock(&runtime.data);
                let tree = &data
                    .workspace
                    .windows
                    .get(label)
                    .ok_or("invalid_window")?
                    .tree;
                if tree.selection_revision != selection
                    || !tree.selected.contains(&Node::from(node.clone()))
                {
                    return Err("stale_selection".into());
                }
                tree.sources()
            };
            removed = roots
                .sources(&local, nodes)?
                .into_iter()
                .map(|(_, path)| path)
                .collect();
            if removed.is_empty() {
                return Err("protected_root".into());
            }
            for path in removed.clone() {
                if path.is_file() && FileKind::of(&path) == FileKind::Image {
                    let side = cerudew_application::image_edit::companion(&path);
                    check_components(&side, true)?;
                    if side.is_file() && !removed.contains(&side) {
                        removed.push(side);
                    }
                }
            }
            if removed.iter().any(|p| roots.is_root_or_ancestor(p)) {
                return Err("protected_root".into());
            }
        }
        FileOperation::Transfer { node, parent, copy } => {
            let selected = lock(&runtime.data).workspace.targets(label, node.into());
            let target_id = parent.root_id.clone();
            let parent = resolve(parent)?;
            for (source, src) in roots.sources(&local, selected)? {
                let to = parent.join(src.file_name().ok_or("invalid_path")?);
                let copy = copy.unwrap_or(source.root_id != target_id);
                requests.push((src, to, copy));
            }
        }
        FileOperation::Paste { parent } => {
            let parent = resolve(parent)?;
            let paths = clipboard(runtime, |c| c.get().file_list())?;
            let cut = lock(&runtime.data).cut.clone();
            clear_cut =
                !cut.is_empty() && paths == cut && paths.iter().all(|p| roots.node(p).is_some());
            for src in paths {
                check_components(&src, false)?;
                let src = physical_path(&src)?;
                let to = parent.join(src.file_name().ok_or("invalid_path")?);
                requests.push((src, to, !clear_cut));
            }
        }
        FileOperation::Drop { parent, token } => {
            let parent = resolve(parent)?;
            let paths = lock(&runtime.data)
                .drops
                .get(label)
                .filter(|(id, _, at)| id == &token && at.elapsed() < Duration::from_secs(300))
                .ok_or("stale_drop")?
                .1
                .clone();
            for src in paths {
                check_components(&src, false)?;
                let src = physical_path(&src)?;
                let to = parent.join(src.file_name().ok_or("invalid_path")?);
                requests.push((src, to, true));
            }
        }
        FileOperation::External { token, accept } => {
            use std::collections::hash_map::Entry;
            let mut data = lock(&runtime.data);
            let Entry::Occupied(entry) = data.offers.entry(token.clone()) else {
                return Ok(result);
            };
            if !entry.get().recipients.contains(label) {
                return Ok(result);
            }
            let RenameOffer {
                from,
                to,
                stamp: original,
                recipients,
            } = entry.remove();
            drop(data);
            let dismiss = FileWorkspacePatch::DismissRename { token };
            for other in &recipients {
                send(app, other, dismiss.clone());
            }
            if !accept {
                return Ok(result);
            }
            if from.try_exists().map_err(error)?
                || roots.node(&from).is_none()
                || roots.node(&to).is_none()
                || stamp(&to).as_ref().ok() != Some(&original)
            {
                return Err("stale_rename".into());
            }
            proposal = Some((from, to));
        }
    }
    let original = if staged_create.is_some() {
        vec![]
    } else {
        requests.clone()
    };
    let mut plan = ChangePlan::transfers(&roots, &local, requests, policy)?;
    if !plan.collisions.is_empty() {
        let mut versions = HashMap::new();
        for path in &plan.collisions {
            if cancelled() {
                return Err("cancelled".into());
            }
            if path.try_exists().map_err(error)? {
                check_components(path, false)?;
                versions.insert(path.clone(), workspace::fingerprint(path)?);
            }
        }
        lock(&runtime.data).pending.insert(
            label.into(),
            PendingDecision {
                operation: op.into(),
                action: requested_action,
                requests: original,
                versions,
            },
        );
        result.collisions = plan
            .collisions
            .iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect();
        return Ok(result);
    }
    if policy != Conflict::Ask {
        let pending = decision.ok_or("stale_selection")?;
        if pending.requests != original {
            return Err("stale_selection".into());
        }
        plan.approved_replacements = pending.versions;
    }
    if let FileOperation::Drop { token, .. } = &requested_action {
        let mut data = lock(&runtime.data);
        if data.drops.get(label).is_some_and(|(id, _, _)| id == token) {
            data.drops.remove(label);
        }
    }
    let external = proposal.is_some();
    if let Some(pair) = proposal {
        plan.moves.push(pair);
    }
    let mut last = None;
    let mut progress = |n, total, path: &Path| {
        if n != total
            && last.is_some_and(|previous: Instant| previous.elapsed() < Duration::from_millis(50))
        {
            return;
        }
        last = Some(Instant::now());
        send(
            app,
            label,
            FileWorkspacePatch::Progress {
                operation: op.into(),
                current: n,
                total,
                name: path
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned(),
            },
        )
    };
    if let Some((path, _)) = plan.moves.first() {
        progress(0, 0, path);
    }
    plan.collect_updates(&roots, &local, external, cancelled)?;
    if cancelled() {
        return Err("cancelled".into());
    }
    let needs_barrier =
        !plan.moves.is_empty() || !removed.is_empty() || plan.transfers.iter().any(|t| t.replace);
    let mut barrier = needs_barrier
        .then(|| Barrier::acquire(app, op))
        .transpose()?;
    let io = needs_barrier.then(|| lock(&state.markdown_document_io_gate));
    let mut previous = HashMap::new();
    if let Some(b) = &barrier {
        for (owner, (session, rev)) in &b.ready {
            let snap = state.application.session_for_ui(session).map_err(error)?;
            if snap.revision != *rev {
                return Err("stale_session".into());
            }
            if let Some(path) = snap.file_path.map(PathBuf::from) {
                let updated = relocate_path(&path, &plan.moves);
                if plan
                    .transfers
                    .iter()
                    .any(|t| t.replace && path.starts_with(&t.to))
                {
                    return Err("open_destination".into());
                }
                if updated != path
                    || (snap.is_dirty && roots.node(&path).is_some() && !plan.moves.is_empty())
                    || plan.updates.iter().any(|u| u.original == path)
                    || removed.iter().any(|p| path.starts_with(p))
                {
                    if snap.staged_file_operation.is_some() || snap.pending_proposal_id.is_some() {
                        return Err("stale_session".into());
                    }
                    crate::commands::file_open::check_workspace_version(
                        &state,
                        owner,
                        &path,
                        if external { &updated } else { &path },
                    )?;
                }
                previous.insert(owner.clone(), path);
            }
        }
    }
    let mut journal = Journal::begin(&local)?;
    if let Some(path) =
        temporary.filter(|root| plan.changed_paths(&removed).any(|p| p.starts_with(root)))
    {
        journal.include_temporary_root(path)?;
    }
    let execute = (|| -> Result<(), String> {
        journal.execute(&local, &plan, cancelled, &mut progress)?;
        if !removed.is_empty() {
            let mut completed = vec![];
            for (index, path) in removed.iter().enumerate() {
                if cancelled() {
                    result.failures.push("cancelled".into());
                    break;
                }
                progress(index + 1, removed.len(), path);
                match workspace::recycle(path) {
                    Ok(()) => completed.push(path.clone()),
                    Err(e) => {
                        result.failures.push(format!("{}: {e}", path.display()));
                        break;
                    }
                }
            }
            removed = completed;
        }
        if let Some(b) = &mut barrier {
            let updates = state.application.apply_workspace_change(
                &plan,
                &roots,
                &removed,
                &b.ready,
                |p| {
                    check_components(p, false)?;
                    fs::read_to_string(p).map_err(error)
                },
                || journal.seal(),
            )?;
            b.publish(updates, &previous);
        } else {
            journal.seal()?;
        }
        Ok(())
    })();
    if let Err(e) = execute {
        journal
            .rollback()
            .map_err(|rollback| format!("{e}; recovery_required: {rollback}"))?;
        return Err(e);
    }
    if let Err(e) = journal.cleanup() {
        result.failures.push(format!("recovery_required: {e}"));
    }
    drop(io);
    drop(barrier);
    result.changed += plan.transfers.len() + plan.updates.len() + removed.len();
    if !plan.moves.is_empty() || !removed.is_empty() {
        if let Err(e) = update_recent_files(app, true, |history| {
            let items = history.files().iter().filter_map(|item| {
                let old = Path::new(item.file_path());
                if removed.iter().any(|p| old.starts_with(p)) {
                    return None;
                }
                let path = relocate_path(old, &plan.moves);
                RecentFile::new(path.file_name()?.to_string_lossy(), path.to_string_lossy())
            });
            RecentFiles::with_limit(items, history.limit())
        }) {
            result.failures.push(e.to_string());
        } else {
            let _ = app.emit("recent-files-changed", ());
        }
    }
    let mut data = lock(&runtime.data);
    if clear_cut {
        data.cut.clear();
    }
    for path in plan.changed_paths(&removed) {
        local.invalidate(path);
        data.own.record(path);
    }
    data.workspace.apply_changes(&plan, &removed);
    sheets::schedule(app, &[], true);
    if let Some(node) = plan
        .transfers
        .first()
        .map(|t| t.to.as_path())
        .and_then(|p| roots.node(p))
    {
        data.workspace
            .dispatch(label, Navigation::Reveal(node), &local)?;
    }
    if let Err(e) = data.save(app) {
        result.failures.push(e);
    }
    let revision = data.workspace.revision;
    drop(data);
    broadcast(
        app,
        FileWorkspacePatch::Invalidate {
            revision,
            preview: false,
        },
        None,
    );
    Ok(result)
}

fn executable(p: &Path) -> bool {
    let ext = p
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase();
    matches!(
        ext.as_str(),
        "exe"
            | "bat"
            | "com"
            | "cmd"
            | "msi"
            | "ps1"
            | "sh"
            | "vbs"
            | "js"
            | "hta"
            | "lnk"
            | "scr"
            | "desktop"
            | "url"
            | "app"
            | "command"
            | "reg"
            | "msc"
    )
}
