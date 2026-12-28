//! Summaries are scoped to one visible library. Stream one update per parent
//! directory so one large tree never blocks opening or selecting a document.
use cerudew_contract::{LibraryFileCountsPayload, LibraryFolderSummaryPayload};
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::{Emitter, Manager, State, Window};

use super::CommandErrorPayload;
use crate::{
    infra::{library_files::count_folder, load_recent_files, memo_files},
    AppState,
};

#[derive(Default)]
pub struct LibraryScans(Mutex<HashMap<String, (String, Arc<AtomicBool>)>>);

impl LibraryScans {
    fn begin(&self, label: &str, operation: &str) -> Arc<AtomicBool> {
        let cancelled = Arc::new(AtomicBool::new(false));
        if let Some((_, old)) = self
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(label.to_owned(), (operation.to_owned(), cancelled.clone()))
        {
            old.store(true, Ordering::Relaxed);
        }
        cancelled
    }

    pub fn stop(&self, label: &str, operation: Option<&str>) {
        let mut scans = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if scans
            .get(label)
            .is_some_and(|(id, _)| operation.is_none_or(|op| op == id))
        {
            if let Some((_, cancel)) = scans.remove(label) {
                cancel.store(true, Ordering::Relaxed);
            }
        }
    }
}

#[tauri::command]
pub fn cancel_library_file_counts(window: Window, state: State<'_, AppState>, operation: String) {
    state.library_scans.stop(window.label(), Some(&operation));
}

#[tauri::command]
pub async fn count_library_files(
    window: Window,
    state: State<'_, AppState>,
    operation: String,
    paths: Vec<String>,
) -> Result<(), CommandErrorPayload> {
    if operation.is_empty()
        || operation.len() > 64
        || !operation
            .bytes()
            .all(|b| b.is_ascii_hexdigit() || b == b'-')
    {
        return Err(CommandErrorPayload::new(
            "invalid_library_operation",
            "invalid operation",
        ));
    }
    let label = window.label().to_owned();
    let cancel = state.library_scans.begin(&label, &operation);
    let event = format!("library-counts-{operation}");
    let result = tauri::async_runtime::spawn_blocking(move || {
        let app = window.app_handle();
        let mut allowed = load_recent_files(app)?
            .files()
            .iter()
            .map(|f| f.file_path().to_owned())
            .collect::<HashSet<_>>();
        if paths.iter().any(|p| !allowed.contains(p)) {
            let root = super::memo::configured_directory(&app.state::<AppState>())?;
            if let Ok(memos) = memo_files::search_memos(&root, "") {
                allowed.extend(memos.into_iter().map(|p| p.to_string_lossy().into_owned()));
            }
        }
        let mut groups = HashMap::<PathBuf, Vec<String>>::new();
        let mut order = vec![];
        for file in paths {
            if !allowed.remove(&file) {
                continue;
            }
            let mut dir = PathBuf::from(&file);
            if !dir.is_absolute() || !dir.pop() {
                continue;
            }
            let group = groups.entry(dir.clone()).or_default();
            if group.is_empty() {
                order.push(dir);
            }
            group.push(file);
        }
        for dir in order {
            let Some((counts, incomplete)) = count_folder(&dir, || cancel.load(Ordering::Relaxed))
            else {
                break;
            };
            let summary = LibraryFolderSummaryPayload {
                paths: groups.remove(&dir).unwrap_or_default(),
                counts: LibraryFileCountsPayload {
                    markdown: counts.markdown,
                    image: counts.image,
                    video: counts.video,
                    model: counts.model,
                    other: counts.other,
                    incomplete,
                },
            };
            if window.emit_to(window.label(), &event, summary).is_err() {
                break;
            }
        }
        Ok::<_, CommandErrorPayload>(())
    })
    .await;
    state.library_scans.stop(&label, Some(&operation));
    result.map_err(|e| CommandErrorPayload::new("library_counts_failed", e.to_string()))?
}
