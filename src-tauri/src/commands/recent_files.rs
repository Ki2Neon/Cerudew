use cerudew_contract::RecentFileLimitPayload;
use cerudew_core::{RecentFile, MAX_RECENT_FILES, MIN_RECENT_FILES};
use tauri::{AppHandle, Emitter, Runtime};

use super::error::CommandErrorPayload;
use crate::{
    dto::{recent_file_from_payload, RecentFilePayload},
    infra::{load_recent_files, update_recent_files, JsonStateStoreError},
};

async fn history_task<T: Send + 'static>(
    operation: impl FnOnce() -> Result<T, JsonStateStoreError> + Send + 'static,
) -> Result<T, CommandErrorPayload> {
    tauri::async_runtime::spawn_blocking(operation)
        .await
        .map_err(|error| CommandErrorPayload::new("history_task", error.to_string()))?
        .map_err(Into::into)
}

// Only invalidate local views. Other processes read the same store on open/focus.
fn notify_change<R: Runtime>(app: &AppHandle<R>) {
    if let Err(error) = app.emit("recent-files-changed", ()) {
        eprintln!("failed to notify file history change: {error}");
    }
}

#[tauri::command]
pub async fn get_recent_files<R: Runtime>(
    app: AppHandle<R>,
    query: Option<String>,
) -> Result<Vec<RecentFilePayload>, CommandErrorPayload> {
    history_task(move || {
        Ok(load_recent_files(&app)?
            .search(query.as_deref().unwrap_or_default())
            .map(Into::into)
            .collect())
    })
    .await
}

#[tauri::command]
pub async fn record_recent_file<R: Runtime>(
    app: AppHandle<R>,
    recent_file: RecentFilePayload,
) -> Result<(), CommandErrorPayload> {
    let file = recent_file_from_payload(recent_file).ok_or_else(|| {
        CommandErrorPayload::new("invalid_recent_file", "recent file requires a file path")
    })?;
    history_task(move || {
        update_recent_files(&app, false, |history| history.record(file))?;
        notify_change(&app);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn get_recent_file_limit<R: Runtime>(
    app: AppHandle<R>,
) -> Result<RecentFileLimitPayload, CommandErrorPayload> {
    history_task(move || Ok((&load_recent_files(&app)?).into())).await
}

#[tauri::command]
pub async fn set_recent_file_limit<R: Runtime>(
    app: AppHandle<R>,
    limit: usize,
) -> Result<RecentFileLimitPayload, CommandErrorPayload> {
    if !(MIN_RECENT_FILES..=MAX_RECENT_FILES).contains(&limit) {
        return Err(CommandErrorPayload::new(
            "invalid_history_limit",
            "invalid file history limit",
        ));
    }
    history_task(move || {
        let updated = update_recent_files(&app, true, |mut history| {
            history.set_limit(limit);
            history
        })?;
        notify_change(&app);
        Ok((&updated).into())
    })
    .await
}

/// A directory move also relocates history entries for companion documents.
/// Replace both generations so recovery cannot revive a removed memo.
pub(crate) fn update_memo_history<R: Runtime>(
    app: &AppHandle<R>,
    root: &std::path::Path,
    previous: Option<&std::path::Path>,
    target: Option<&std::path::Path>,
) -> Result<(), CommandErrorPayload> {
    use cerudew_core::{file_workspace::relocate_path, RecentFiles};
    use std::path::Path;
    let recent =
        |path: &Path| RecentFile::new(path.file_name()?.to_string_lossy(), path.to_string_lossy());
    update_recent_files(app, true, |history| {
        let Some(old) = previous else {
            return if let Some(file) = target.and_then(recent) {
                history.record(file)
            } else {
                history
            };
        };
        let mut moves = Vec::new();
        if let Some(new) = target {
            moves.push((old.to_owned(), new.to_owned()));
            if let (Some(from), Some(to)) = (old.parent().filter(|p| *p != root), new.parent()) {
                moves.push((from.to_owned(), to.to_owned()));
            }
        }
        let files = history.files().iter().filter_map(|item| {
            let path = Path::new(item.file_path());
            if path == old && target.is_none() {
                return None;
            }
            let moved = relocate_path(path, &moves);
            if moved == path {
                Some(item.clone())
            } else {
                recent(&moved)
            }
        });
        RecentFiles::with_limit(files, history.limit())
    })?;
    notify_change(app);
    Ok(())
}
