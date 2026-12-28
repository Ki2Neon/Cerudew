use super::*;
use crate::commands::file_open::{
    remove_markdown_document_watch, update_markdown_document_watch_after_save,
};
use cerudew_application::DocumentSnapshot;

/// A window acknowledges only after CodeMirror has stopped accepting edits
/// and its MutationQueue has drained. A timeout aborts before any file write.
pub(in crate::commands::file_workspace) struct Barrier<'a> {
    app: &'a AppHandle,
    operation: String,
    labels: Vec<String>,
    pub(in crate::commands::file_workspace) ready: HashMap<String, (String, u64)>,
    committed: HashMap<String, (String, Option<String>)>,
}

impl<'a> Barrier<'a> {
    pub(in crate::commands::file_workspace) fn acquire(
        app: &'a AppHandle,
        op: &str,
    ) -> Result<Self, String> {
        let state = app.state::<Runtime>();
        let mut barrier = Self {
            app,
            operation: op.into(),
            labels: vec![],
            ready: HashMap::new(),
            committed: HashMap::new(),
        };
        let labels = lock(&state.data)
            .workspace
            .windows
            .keys()
            .cloned()
            .collect::<Vec<_>>();
        let mut pending = vec![];
        for label in labels {
            if app.get_webview_window(&label).is_none() {
                continue;
            }
            let (send_ready, receive) = mpsc::channel();
            lock(&state.reservations).insert(label.clone(), (op.into(), send_ready));
            barrier.labels.push(label.clone());
            pending.push((label.clone(), receive));
            send(
                app,
                &label,
                FileWorkspacePatch::Prepare {
                    operation: op.into(),
                },
            );
        }
        let timeout = Instant::now() + Duration::from_secs(12);
        for (label, rx) in pending {
            let pair = rx
                .recv_timeout(timeout.saturating_duration_since(Instant::now()))
                .map_err(|_| "editor_busy")?;
            if let Some(info) = pair {
                barrier.ready.insert(label, info);
            } else {
                return Err("editor_busy".into());
            }
        }
        Ok(barrier)
    }

    pub(in crate::commands::file_workspace) fn publish(
        &mut self,
        updates: HashMap<String, DocumentSnapshot>,
        old_paths: &HashMap<String, PathBuf>,
    ) {
        let state = self.app.state::<AppState>();
        for (label, snapshot) in updates {
            let version = snapshot.file_path.as_ref().and_then(|path| {
                let version = workspace::digest(Path::new(path)).ok()?;
                if let Some(previous) = old_paths.get(&label) {
                    update_markdown_document_watch_after_save(
                        &state,
                        &label,
                        previous,
                        Path::new(path),
                        &version,
                    );
                }
                Some(version)
            });
            if snapshot.file_path.is_none() {
                remove_markdown_document_watch(&state, &label);
            }
            self.committed.insert(label, (snapshot.session_id, version));
        }
    }
}
impl Drop for Barrier<'_> {
    fn drop(&mut self) {
        let state = self.app.state::<Runtime>();
        for label in &self.labels {
            lock(&state.reservations).remove(label);
            let (session, version) = self
                .committed
                .remove(label)
                .map_or((None, None), |(s, v)| (Some(s), v));
            send(
                self.app,
                label,
                FileWorkspacePatch::Release {
                    operation: self.operation.clone(),
                    session,
                    version,
                },
            );
        }
    }
}
