use super::*;
use crate::file_workspace::{ChangePlan, Folders};
use cerudew_core::file_workspace::{
    apply_link_edits, index_relative_links, link_edits, relocate_path,
};

impl ApplicationService {
    /// Workspace writes must respect private editor sessions too. The public
    /// session listing deliberately excludes documents outside API roots.
    pub fn has_attached_document(&self, path: &Path) -> bool {
        self.lock_state().sessions.values().any(|session| {
            session.attached_window_label.is_some() && session.file_path.as_deref() == Some(path)
        })
    }

    /// Obtain a path and verify ownership under the same lock. The file tree
    /// never needs a copy of the document text, including unsaved edits.
    pub fn attached_document_path(
        &self,
        window: &str,
        session: &str,
    ) -> Result<Option<PathBuf>, String> {
        self.lock_state()
            .sessions
            .get(session)
            .filter(|s| s.attached_window_label.as_deref() == Some(window))
            .map(|s| s.file_path.clone())
            .ok_or_else(|| "stale_session".into())
    }

    /// Collect replacements first. If any open document is stale or has an
    /// outstanding proposal, no session is changed and the caller can roll back
    /// the disk journal. The UI barrier is released after disk watches rebase.
    pub fn apply_workspace_change(
        &self,
        plan: &ChangePlan,
        roots: &Folders,
        removed: &[PathBuf],
        windows: &HashMap<String, (String, u64)>,
        mut saved: impl FnMut(&Path) -> Result<String, String>,
        commit: impl FnOnce() -> Result<(), String>,
    ) -> Result<HashMap<String, DocumentSnapshot>, String> {
        let mut state = self.lock_state();
        let mut staged = vec![];
        for (label, (id, revision)) in windows {
            let Some(current) = state
                .sessions
                .get(id)
                .filter(|s| s.attached_window_label.as_deref() == Some(label))
            else {
                return Err("stale_session".into());
            };
            let Some(old) = current.file_path.as_ref() else {
                continue;
            };
            if roots.node(old).is_none() {
                continue;
            }
            let deleted = removed.iter().any(|p| old.starts_with(p));
            let path = relocate_path(old, &plan.moves);
            if plan
                .transfers
                .iter()
                .any(|transfer| transfer.replace && old.starts_with(&transfer.to))
            {
                return Err("open_destination".into());
            }
            let text = current.document.canonical_text();
            let changes = if deleted || plan.moves.is_empty() {
                vec![]
            } else {
                link_edits(old, &index_relative_links(&text), &plan.moves)
                    .map_err(|_| "different_volume")?
            };
            if !deleted
                && path == *old
                && changes.is_empty()
                && !plan.working_copies.contains_key(id)
                && !plan.updates.iter().any(|u| u.final_path == path)
            {
                continue;
            }
            if current.document.revision() != *revision
                || current.staged_file_operation.is_some()
                || current.pending_proposal_id.is_some()
            {
                return Err("stale_session".into());
            }
            let mut next = current.clone();
            if deleted {
                next.file_path = None;
                next.root_id = None;
                next.relative_path = None;
                next.persisted_fingerprint = None;
                next.externally_visible = false;
                next.document
                    .set_dirty_and_touch(true)
                    .map_err(|e| e.to_string())?;
            } else {
                let disk = normalize_editor_text(&saved(&path)?);
                let working = plan.working_copies.get(id);
                let content = working
                    .cloned()
                    .unwrap_or_else(|| apply_link_edits(&text, &changes));
                if working.is_none() && !current.document.is_dirty() && content != disk.text {
                    return Err(format!("external_document_changed: {}", path.display()));
                }
                next.document
                    .rebase_workspace(content, Some(&disk.text))
                    .map_err(|e| e.to_string())?;
                next.file_path = Some(path.clone());
                next.file_name = path
                    .file_name()
                    .ok_or("invalid_path")?
                    .to_string_lossy()
                    .into_owned();
                let registered = self
                    .file_repository
                    .resolve_registered_path(&state.roots, &path);
                next.root_id = registered.as_ref().map(|(root, _)| root.clone());
                next.externally_visible = next.externally_visible && next.root_id.is_some();
                next.relative_path = registered.as_ref().map(|(_, p)| p.clone());
                next.persisted_fingerprint = registered.and_then(|(id, relative)| {
                    let root = state.roots.iter().find(|r| r.id == id)?;
                    self.file_repository.fingerprint(root, &relative).ok()
                });
            }
            staged.push((label.clone(), next));
        }
        // This is the last fallible operation under the session lock. If the
        // adapter cannot make its commit durable it must revert the disk first.
        commit()?;
        let mut snapshots = HashMap::new();
        for (label, next) in staged {
            let id = next.id.clone();
            snapshots.insert(label, next.snapshot(&self.instance_id));
            state.preview_caches.remove(&id);
            state.preview_impacts.remove(&id);
            state.sessions.insert(id, next);
        }
        Ok(snapshots)
    }
}
