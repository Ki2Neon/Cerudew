use std::{
    collections::HashMap,
    io,
    path::{Path, PathBuf},
    sync::Mutex,
};

use cerudew_contract::{
    MemoFilePayload, MemoSaveIntent, MemoSaveResultPayload, SaveMemoDocumentRequestPayload,
};
use cerudew_core::{memo_action, EditorPreferences, MemoAction, StartupDocumentMode};
use chrono::Local;
use tauri::{AppHandle, Manager, Runtime, State, Window};
use tauri_plugin_dialog::DialogExt;
use tokio::sync::watch;

use super::{
    error::CommandErrorPayload,
    file_open::{
        check_disk_version, disk_version, resolve_dialog_path, saved_markdown_document_payload,
        update_markdown_document_watch_after_save,
    },
    recent_files::update_memo_history,
};
use crate::{
    infra::memo_files::{self, MemoLocation, WriteOutcome},
    AppState, MAIN_WINDOW_LABEL,
};

type StartupMemoResult = Result<Option<MemoLocation>, CommandErrorPayload>;
type StartupMemoSender = watch::Sender<Option<StartupMemoResult>>;

struct BoundMemo {
    session: String,
    location: MemoLocation,
    /// A blank is staged only for a specific revision and operation. Closing
    /// another window or cancelling a picker cannot commit this request.
    pending: Option<SaveMemoDocumentRequestPayload>,
}

/// Each editor launch owns its startup result, including repeated calls from its WebView.
pub(crate) struct StartupMemos {
    entries: Mutex<HashMap<String, StartupMemoSender>>,
    active: Mutex<HashMap<String, BoundMemo>>,
}

impl Default for StartupMemos {
    fn default() -> Self {
        Self {
            active: Mutex::default(),
            entries: Mutex::new(HashMap::from([(
                MAIN_WINDOW_LABEL.to_owned(),
                watch::channel(None).0,
            )])),
        }
    }
}

impl StartupMemos {
    pub(crate) fn register(
        &self,
        window_label: &str,
    ) -> Result<StartupMemoSender, CommandErrorPayload> {
        let mut entries = self
            .entries
            .lock()
            .map_err(|_| CommandErrorPayload::state_poisoned("startup memos"))?;
        Ok(entries
            .entry(window_label.to_owned())
            .or_insert_with(|| watch::channel(None).0)
            .clone())
    }

    pub(crate) fn get(
        &self,
        window_label: &str,
    ) -> Result<Option<StartupMemoSender>, CommandErrorPayload> {
        let entries = self
            .entries
            .lock()
            .map_err(|_| CommandErrorPayload::state_poisoned("startup memos"))?;
        Ok(entries.get(window_label).cloned())
    }

    pub(crate) fn remove(&self, window_label: &str) {
        if let Ok(mut active) = self.active.lock() {
            active.remove(window_label);
        }
        if let Ok(mut entries) = self.entries.lock() {
            entries.remove(window_label);
        }
    }

    fn bind(
        &self,
        label: &str,
        session: String,
        memo: Option<MemoLocation>,
    ) -> Result<bool, CommandErrorPayload> {
        let mut active = self
            .active
            .lock()
            .map_err(|_| CommandErrorPayload::state_poisoned("active memos"))?;
        if let Some(location) = memo {
            active.insert(
                label.to_owned(),
                BoundMemo {
                    session,
                    location,
                    pending: None,
                },
            );
            Ok(true)
        } else {
            active.remove(label);
            Ok(false)
        }
    }

    fn location(&self, label: &str, session: &str) -> Result<MemoLocation, CommandErrorPayload> {
        self.active
            .lock()
            .map_err(|_| CommandErrorPayload::state_poisoned("active memos"))?
            .get(label)
            .filter(|m| m.session == session)
            .map(|m| m.location.clone())
            .ok_or_else(|| {
                CommandErrorPayload::new(
                    "memo_session_changed",
                    "メモの編集対象が切り替わりました。",
                )
            })
    }

    pub(super) fn pending_asset_path(&self, label: &str, session: Option<&str>) -> Option<PathBuf> {
        let active = self.active.lock().ok()?;
        let memo = active.get(label)?;
        if session.is_some_and(|s| s != memo.session) {
            return None;
        }
        memo.location
            .attachments
            .as_ref()
            .map(|dir| dir.join("pending.md"))
    }

    fn stage_blank(
        &self,
        label: &str,
        request: SaveMemoDocumentRequestPayload,
    ) -> Result<(), CommandErrorPayload> {
        let mut active = self
            .active
            .lock()
            .map_err(|_| CommandErrorPayload::state_poisoned("active memos"))?;
        let memo = active
            .get_mut(label)
            .filter(|m| m.session == request.session_id)
            .ok_or_else(|| {
                CommandErrorPayload::new(
                    "memo_session_changed",
                    "メモの編集対象が切り替わりました。",
                )
            })?;
        memo.pending = Some(request);
        Ok(())
    }

    pub(super) fn take_app_exit_requests(&self) -> Vec<(String, SaveMemoDocumentRequestPayload)> {
        let mut active = self.active.lock().unwrap_or_else(|e| e.into_inner());
        active
            .iter_mut()
            .filter_map(|(label, memo)| {
                let pending = memo
                    .pending
                    .take_if(|p| p.intent == MemoSaveIntent::AppExit)?;
                Some((label.clone(), pending))
            })
            .collect()
    }

    async fn result_for(&self, window_label: &str) -> StartupMemoResult {
        let Some(mut receiver) = self.get(window_label)?.map(|sender| sender.subscribe()) else {
            return Ok(None);
        };
        let result = receiver.wait_for(Option::is_some).await.map_err(|_| {
            CommandErrorPayload::new(
                "memo_startup_failed",
                "起動時のメモを取得できませんでした。",
            )
        })?;
        result.as_ref().cloned().unwrap_or(Ok(None))
    }
}

pub(crate) fn prepare_startup_memo(
    sender: StartupMemoSender,
    preferences: Option<&EditorPreferences>,
) {
    let Some(preferences) = preferences
        .filter(|preferences| preferences.startup_document_mode() == StartupDocumentMode::Memo)
    else {
        sender.send_replace(Some(Ok(None)));
        return;
    };
    let root = memo_files::resolve_memo_directory(preferences.memo_directory());
    let timestamp = Local::now().format("%Y-%m-%d_%H-%M-%S").to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let result = root
            .and_then(|root| memo_files::prepare_startup(&root, &timestamp))
            .map(Some)
            .map_err(|e| {
                memo_io_error(
                    "memo_startup_failed",
                    "起動時のメモを準備できませんでした。",
                    e,
                )
            });
        sender.send_replace(Some(result));
    });
}

/// Repeated WebView bootstraps share one reserved path and one folder.
#[tauri::command]
pub async fn get_startup_memo(
    window: Window,
    state: State<'_, AppState>,
) -> Result<Option<MemoFilePayload>, CommandErrorPayload> {
    Ok(state
        .startup_memos
        .result_for(window.label())
        .await?
        .and_then(|memo| memo.path.as_deref().map(memo_file_payload)))
}

#[tauri::command]
pub fn get_default_memo_directory() -> Result<String, CommandErrorPayload> {
    memo_files::default_memo_directory()
        .map(|directory| directory.to_string_lossy().into_owned())
        .map_err(|error| {
            memo_io_error(
                "memo_directory_failed",
                "既定のメモ保存先を取得できませんでした。",
                error,
            )
        })
}

#[tauri::command]
pub async fn choose_memo_directory(app: AppHandle) -> Result<Option<String>, CommandErrorPayload> {
    let selected =
        tauri::async_runtime::spawn_blocking(move || app.dialog().file().blocking_pick_folder())
            .await
            .map_err(|error| {
                CommandErrorPayload::with_detail(
                    "memo_dialog_failed",
                    "メモ保存先を選択できませんでした。",
                    error.to_string(),
                )
            })?;
    selected
        .map(resolve_dialog_path)
        .transpose()
        .map(|directory| directory.map(|path| path.to_string_lossy().into_owned()))
}

#[tauri::command]
pub async fn search_saved_memos(
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<MemoFilePayload>, CommandErrorPayload> {
    let directory = configured_directory(&state)?;
    let matches =
        tauri::async_runtime::spawn_blocking(move || memo_files::search_memos(&directory, &query))
            .await
            .map_err(|error| {
                CommandErrorPayload::with_detail(
                    "memo_search_failed",
                    "メモを検索できませんでした。",
                    error.to_string(),
                )
            })?;
    matches
        .map(|files| files.iter().map(|path| memo_file_payload(path)).collect())
        .map_err(|error| memo_io_error("memo_search_failed", "メモを検索できませんでした。", error))
}

/// Bind an authenticated editor session to its original root. Changes to the
/// default location only affect subsequent opens.
#[tauri::command]
pub async fn bind_memo_session(
    window: Window,
    state: State<'_, AppState>,
    session_id: String,
) -> Result<bool, CommandErrorPayload> {
    let label = window.label();
    let path = state
        .application
        .attached_document_path(label, &session_id)
        .map_err(|detail| CommandErrorPayload::new("memo_session_changed", detail))?;
    let location = if let Some(path) = path {
        let root = configured_directory(&state)?;
        tauri::async_runtime::spawn_blocking(move || {
            memo_files::is_managed_memo(&root, &path).map(|managed| {
                managed.then_some(MemoLocation {
                    root,
                    path: Some(path),
                    timestamp: String::new(),
                    attachments: None,
                })
            })
        })
        .await
        .map_err(|e| CommandErrorPayload::new("memo_path_failed", e.to_string()))?
        .map_err(|e| memo_io_error("memo_path_failed", "メモのパスを確認できませんでした。", e))?
    } else {
        None
    };
    state.startup_memos.bind(label, session_id, location)
}

/// Give the existing importer a destination directory without publishing an
/// empty Markdown file. Only this window can use the virtual destination.
#[tauri::command]
pub async fn prepare_memo_assets(
    window: Window,
    session_id: String,
) -> Result<String, CommandErrorPayload> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = window.state::<AppState>();
        let _gate = state
            .markdown_document_io_gate
            .lock()
            .map_err(|_| CommandErrorPayload::state_poisoned("markdown document I/O"))?;
        let label = window.label();
        let mut location = state.startup_memos.location(label, &session_id)?;
        if let Some(path) = location.path {
            return Ok(path.to_string_lossy().into_owned());
        }
        if location.attachments.is_none() {
            std::fs::create_dir_all(&location.root).map_err(memo_save_io_error)?;
            #[cfg(desktop)]
            crate::infra::workspace::check_components(&location.root, false)
                .map_err(|e| memo_save_io_error(io::Error::other(e)))?;
            let dir = tempfile::Builder::new()
                .prefix(".cerudew-transfer-memo-")
                .tempdir_in(&location.root)
                .map_err(memo_save_io_error)?
                .keep();
            location.attachments = Some(dir);
            state
                .startup_memos
                .bind(label, session_id.clone(), Some(location))?;
        }
        state
            .startup_memos
            .pending_asset_path(label, Some(&session_id))
            .map(|p| p.to_string_lossy().into_owned())
            .ok_or_else(|| {
                CommandErrorPayload::new(
                    "memo_session_changed",
                    "メモの編集対象が切り替わりました。",
                )
            })
    })
    .await
    .map_err(|e| CommandErrorPayload::new("memo_save_failed", e.to_string()))?
}

#[tauri::command]
pub async fn save_memo_document(
    app: AppHandle,
    window: Window,
    request: SaveMemoDocumentRequestPayload,
) -> Result<MemoSaveResultPayload, CommandErrorPayload> {
    let window_label = window.label().to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        persist_memo(&app, &app.state::<AppState>(), &window_label, request)
    })
    .await
    .map_err(|error| {
        CommandErrorPayload::with_detail(
            "memo_save_failed",
            "メモを保存できませんでした。",
            error.to_string(),
        )
    })?
}

fn persist_memo<R: Runtime>(
    app: &AppHandle<R>,
    state: &AppState,
    window_label: &str,
    request: SaveMemoDocumentRequestPayload,
) -> Result<MemoSaveResultPayload, CommandErrorPayload> {
    let _gate = state
        .markdown_document_io_gate
        .lock()
        .map_err(|_| CommandErrorPayload::state_poisoned("markdown document I/O"))?;
    let session_id = &request.session_id;
    let mut location = state.startup_memos.location(window_label, session_id)?;
    let (path, snapshot) = state.application.frontend_file_persistence_snapshot(
        window_label,
        session_id,
        request.expected_revision,
    )?;
    if location.path != path {
        return Err(CommandErrorPayload::new(
            "memo_session_changed",
            "メモの編集対象が切り替わりました。",
        ));
    }
    let mut bytes = Vec::new();
    snapshot.write_to(&mut bytes).map_err(memo_save_io_error)?;
    let content = String::from_utf8(bytes).expect("valid editor UTF-8");
    let version = disk_version(&content);
    let blank = memo_action(&content, false, false) == MemoAction::Defer;
    let stage_departure = matches!(
        request.intent,
        MemoSaveIntent::SaveAs | MemoSaveIntent::AppExit
    );
    if blank && (stage_departure || request.overwrite_expected_version.is_some()) {
        if let Some(path) = &path {
            check_disk_version(
                path,
                request.expected_disk_version.as_deref(),
                request.overwrite_expected_version.as_deref(),
            )?;
        }
        if stage_departure {
            state.startup_memos.stage_blank(window_label, request)?;
        }
        return Ok(MemoSaveResultPayload::Deferred);
    }
    if request.intent != MemoSaveIntent::Save
        && !blank
        && request.expected_disk_version.as_deref() == Some(&version)
    {
        return Ok(MemoSaveResultPayload::Deferred);
    }
    let outcome = save_location(&location, content, &request)?;
    match outcome {
        WriteOutcome::NeedsRebase => Ok(MemoSaveResultPayload::NeedsRebase),
        WriteOutcome::Deferred => Ok(MemoSaveResultPayload::Deferred),
        WriteOutcome::Removed => {
            super::file_open::remove_markdown_document_watch(state, window_label);
            if let Some(old) = path {
                update_memo_history(app, &location.root, Some(&old), None)?;
            }
            state
                .startup_memos
                .bind(window_label, session_id.clone(), None)?;
            Ok(MemoSaveResultPayload::Removed)
        }
        WriteOutcome::Saved {
            path: saved_path,
            content,
            first_save,
        } => {
            let saved = saved_markdown_document_payload(&saved_path, disk_version(&content));
            let rebased = state.application.mark_frontend_file_snapshot_persisted(
                session_id,
                path.as_deref(),
                &snapshot,
                saved.file_name.clone(),
                saved.file_path.clone(),
                (version != saved.disk_version).then_some(content.as_str()),
            )?;
            if let Some(old) = path.as_deref() {
                update_markdown_document_watch_after_save(
                    state,
                    window_label,
                    old,
                    &saved_path,
                    &saved.disk_version,
                );
            }
            location.path = Some(saved_path.clone());
            location.attachments = None;
            let root = location.root.clone();
            state
                .startup_memos
                .bind(window_label, session_id.clone(), Some(location))?;
            if first_save || path.as_deref() != Some(&saved_path) {
                let previous = if first_save { None } else { path.as_deref() };
                if let Err(e) = update_memo_history(app, &root, previous, Some(&saved_path)) {
                    eprintln!("failed to update history after memo save: {e:?}");
                }
            }
            Ok(MemoSaveResultPayload::Saved {
                document: saved,
                rebased: rebased
                    .as_ref()
                    .map(super::external_api::session_payload)
                    .map(Box::new),
            })
        }
    }
}

/// Run only after every window has accepted application exit. Check the
/// session, revision and on-disk version again, including for hidden windows.
pub(super) fn finish_app_exit<R: Runtime>(app: &AppHandle<R>) {
    let state = app.state::<AppState>();
    for (label, mut request) in state.startup_memos.take_app_exit_requests() {
        request.intent = MemoSaveIntent::Leave;
        if let Err(error) = persist_memo(app, &state, &label, request) {
            eprintln!("preserving memo after failed app exit cleanup: {error:?}");
        }
    }
}

pub(super) fn is_same_memo_target(
    state: &AppState,
    label: &str,
    session: &str,
    target: &Path,
) -> bool {
    state
        .startup_memos
        .location(label, session)
        .ok()
        .and_then(|m| m.path)
        .is_some_and(|old| {
            old == target
                || old
                    .canonicalize()
                    .is_ok_and(|p| target.canonicalize().is_ok_and(|q| p == q))
        })
}

/// Under the document I/O gate, after verifying the new copy, before
/// switching the session path. Failed and cancelled writes never reach this.
pub(super) fn finish_save_as(
    window: &Window,
    session: &str,
    revision: u64,
) -> Result<(), CommandErrorPayload> {
    let state = window.state::<AppState>();
    let label = window.label();
    let pending = {
        let active = state
            .startup_memos
            .active
            .lock()
            .map_err(|_| CommandErrorPayload::state_poisoned("active memos"))?;
        let Some(memo) = active.get(label).filter(|m| m.session == session) else {
            return Ok(());
        };
        memo.pending
            .as_ref()
            .filter(|p| p.intent == MemoSaveIntent::SaveAs && p.expected_revision == revision)
            .map(|p| (memo.location.clone(), p.clone()))
    };
    if let Some((location, mut request)) = pending {
        request.intent = MemoSaveIntent::Leave;
        let result = save_location(&location, String::new(), &request)?;
        let target = match &result {
            WriteOutcome::Saved { path, .. } => Some(path.as_path()),
            WriteOutcome::Removed => None,
            WriteOutcome::Deferred | WriteOutcome::NeedsRebase => unreachable!(),
        };
        let first_save = matches!(
            result,
            WriteOutcome::Saved {
                first_save: true,
                ..
            }
        );
        if first_save || location.path.as_deref() != target {
            update_memo_history(
                window.app_handle(),
                &location.root,
                if first_save {
                    None
                } else {
                    location.path.as_deref()
                },
                target,
            )?;
        }
    }
    state.startup_memos.bind(label, session.to_owned(), None)?;
    Ok(())
}

fn save_location(
    location: &MemoLocation,
    content: String,
    request: &SaveMemoDocumentRequestPayload,
) -> Result<WriteOutcome, CommandErrorPayload> {
    memo_files::persist(
        location,
        content,
        request.intent == MemoSaveIntent::Leave,
        request.editor_locked,
        |current| {
            check_disk_version(
                current,
                request.expected_disk_version.as_deref(),
                request.overwrite_expected_version.as_deref(),
            )
            .map_err(MemoSaveError::Source)
        },
        |path| {
            #[cfg(desktop)]
            {
                crate::infra::workspace::recycle(path).map_err(io::Error::other)
            }
            #[cfg(not(desktop))]
            {
                trash::delete(path).map_err(io::Error::other)
            }
        },
    )
    .map_err(|error| match error {
        MemoSaveError::Disk(error) => memo_save_io_error(error),
        MemoSaveError::Source(error) => error,
    })
}

#[derive(Debug)]
enum MemoSaveError {
    Disk(io::Error),
    Source(CommandErrorPayload),
}

impl From<io::Error> for MemoSaveError {
    fn from(error: io::Error) -> Self {
        Self::Disk(error)
    }
}

pub(super) fn configured_directory(state: &AppState) -> Result<PathBuf, CommandErrorPayload> {
    let preferences = state
        .editor_preferences
        .lock()
        .map_err(|_| CommandErrorPayload::state_poisoned("editor preferences"))?;
    memo_files::resolve_memo_directory(preferences.memo_directory()).map_err(|error| {
        memo_io_error(
            "memo_directory_failed",
            "メモ保存先を取得できませんでした。",
            error,
        )
    })
}

fn memo_file_payload(path: &Path) -> MemoFilePayload {
    MemoFilePayload {
        file_name: path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        file_path: path.to_string_lossy().into_owned(),
    }
}

fn memo_save_io_error(error: io::Error) -> CommandErrorPayload {
    memo_io_error("memo_save_failed", "メモを保存できませんでした。", error)
}

fn memo_io_error(code: &str, message: &str, error: io::Error) -> CommandErrorPayload {
    CommandErrorPayload::with_detail(code, format!("{message} {error}"), error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dto::EditorPreferencesPayload;
    use std::time::Duration;

    async fn wait_for_startup(memos: &StartupMemos, label: &str) -> Option<MemoLocation> {
        tokio::time::timeout(Duration::from_secs(5), memos.result_for(label))
            .await
            .expect("startup result completed")
            .expect("startup document loaded")
    }

    #[test]
    fn only_the_approved_exit_can_consume_a_pending_blank_revision() {
        let memos = StartupMemos::default();
        let bind = |window: &str, session: &str| {
            memos
                .bind(
                    window,
                    session.to_owned(),
                    Some(MemoLocation {
                        root: PathBuf::from("memos"),
                        timestamp: "2026-12-08_14-25-30".into(),
                        path: None,
                        attachments: None,
                    }),
                )
                .unwrap();
        };
        let request = |session: &str, intent| SaveMemoDocumentRequestPayload {
            session_id: session.to_owned(),
            expected_revision: 4,
            editor_locked: false,
            expected_disk_version: Some("before".into()),
            overwrite_expected_version: None,
            intent,
        };
        bind("main", "A");
        bind("tray", "B");
        assert!(memos
            .stage_blank("tray", request("A", MemoSaveIntent::AppExit))
            .is_err());
        memos
            .stage_blank("main", request("A", MemoSaveIntent::AppExit))
            .unwrap();
        memos
            .stage_blank("tray", request("B", MemoSaveIntent::SaveAs))
            .unwrap();
        // A cancellation discards the approval. The picker in the other
        // window has no authority to retire the main window's memo.
        assert_eq!(
            memos.take_app_exit_requests(),
            [("main".to_owned(), request("A", MemoSaveIntent::AppExit))]
        );
        assert!(memos.take_app_exit_requests().is_empty());
        memos
            .stage_blank("main", request("A", MemoSaveIntent::AppExit))
            .unwrap();
        bind("main", "C");
        assert!(memos.take_app_exit_requests().is_empty());
    }

    #[tokio::test]
    async fn tray_editor_startup_memos_are_cached_per_window() {
        let memos = StartupMemos::default();
        let directory = tempfile::tempdir().expect("create test memo directory");
        let tray_label = "tray-untitled-1";
        let untitled_label = "tray-untitled-2";
        let external_label = "tray-untitled-3";
        let untitled = EditorPreferences::default();
        let memo = EditorPreferences::from(EditorPreferencesPayload {
            startup_document_mode: "memo".to_owned(),
            memo_directory: Some(directory.path().to_string_lossy().into_owned()),
            ..EditorPreferencesPayload::from(&untitled)
        });

        prepare_startup_memo(
            memos.register(tray_label).expect("register tray memo"),
            Some(&memo),
        );
        prepare_startup_memo(
            memos
                .register(untitled_label)
                .expect("register untitled window"),
            Some(&untitled),
        );

        let memo = wait_for_startup(&memos, tray_label)
            .await
            .expect("tray memo exists");
        let repeated = wait_for_startup(&memos, tray_label)
            .await
            .expect("tray memo exists");
        assert_eq!(repeated.timestamp, memo.timestamp);
        assert_eq!(memo.path, repeated.path);
        assert!(memo.path.unwrap().is_file());
        assert!(memo_files::search_memos(directory.path(), "")
            .unwrap()
            .is_empty());
        assert!(wait_for_startup(&memos, untitled_label).await.is_none());
        assert!(wait_for_startup(&memos, external_label).await.is_none());
        assert!(memos
            .get(MAIN_WINDOW_LABEL)
            .unwrap()
            .unwrap()
            .borrow()
            .is_none());

        memos.remove(tray_label);
        assert!(wait_for_startup(&memos, tray_label).await.is_none());
    }
}
