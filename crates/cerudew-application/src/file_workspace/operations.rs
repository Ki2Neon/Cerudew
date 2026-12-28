use super::{Folders, WorkspaceFiles};
use crate::image_edit::companion;
use cerudew_core::file_workspace::{
    apply_link_edits, link_edits, relocate_path, valid_component, FileKind, RelativeLink,
};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Conflict {
    Ask,
    Keep,
    Replace,
    Skip,
}
#[derive(Debug, Clone)]
pub struct Transfer {
    pub from: PathBuf,
    pub to: PathBuf,
    pub copy: bool,
    pub replace: bool,
    /// Both spellings designate one directory entry on this volume.
    pub case_only: bool,
}

#[derive(Default, Debug)]
pub struct ChangePlan {
    pub transfers: Vec<Transfer>,
    pub collisions: Vec<PathBuf>,
    pub moves: Vec<(PathBuf, PathBuf)>,
    pub updates: Vec<TextUpdate>,
    /// Canonical, unsaved working copies by session. Never passed to the
    /// journal. Derived from a revision checked by the workspace barrier.
    pub working_copies: HashMap<String, String>,
    /// Versions the user saw while choosing Replace. Missing means unapproved.
    pub approved_replacements: HashMap<PathBuf, String>,
}

#[derive(Debug)]
pub struct TextUpdate {
    pub original: PathBuf,
    pub final_path: PathBuf,
    pub version: String,
    pub content: String,
}

pub struct IndexedDocument {
    pub version: String,
    pub links: Vec<RelativeLink>,
}

pub trait WorkspaceCatalog: WorkspaceFiles {
    fn exists(&self, path: &Path) -> Result<bool, String>;
    fn existing_path(&self, path: &Path) -> Result<Option<PathBuf>, String> {
        Ok(self.exists(path)?.then(|| path.to_owned()))
    }
    fn index(&self, path: &Path) -> Result<IndexedDocument, String>;
    fn read_version(&self, path: &Path, version: &str) -> Result<String, String>;
    fn is_directory(&self, path: &Path) -> Result<bool, String>;
}

fn available_name(
    dest: &Path,
    directory: bool,
    used: &HashSet<PathBuf>,
    files: &impl WorkspaceCatalog,
) -> Result<PathBuf, String> {
    let name = dest
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("invalid_path")?;
    let (stem, suffix) = if !directory {
        let stem = dest.file_stem().and_then(|n| n.to_str()).unwrap_or(name);
        (stem, &name[stem.len()..])
    } else {
        (name, "")
    };
    for n in 2..=100_000 {
        let p = dest.with_file_name(format!("{stem} ({n}){suffix}"));
        if !used.contains(&p)
            && !files.exists(&p)?
            && (directory
                || FileKind::of(&p) != FileKind::Image
                || (!used.contains(&companion(&p)) && !files.exists(&companion(&p))?))
        {
            return Ok(p);
        }
    }
    Err("name_exhausted".into())
}

impl ChangePlan {
    /// All destinations, moved sources and removed files. Each non-copy
    /// transfer already has a corresponding entry in the move map.
    pub fn changed_paths<'a>(
        &'a self,
        removed: &'a [PathBuf],
    ) -> impl Iterator<Item = &'a PathBuf> {
        self.moves
            .iter()
            .flat_map(|(a, b)| [a, b])
            .chain(self.transfers.iter().filter(|t| t.copy).map(|t| &t.to))
            .chain(self.updates.iter().map(|u| &u.final_path))
            .chain(removed.iter())
    }

    /// The caller has already resolved the source and the destination parent.
    /// Never overwrite another item in the same batch or a registered root.
    pub fn transfers(
        folders: &Folders,
        files: &impl WorkspaceCatalog,
        requests: Vec<(PathBuf, PathBuf, bool)>,
        policy: Conflict,
    ) -> Result<Self, String> {
        let mut plan = Self::default();
        let mut used = HashSet::new();
        let sources: Vec<_> = requests.iter().map(|(from, _, _)| from.clone()).collect();
        let paired: HashSet<_> = sources
            .iter()
            .filter(|p| FileKind::of(p) == FileKind::Image && folders.node(p).is_some())
            .map(|p| companion(p))
            .collect();
        for (from, mut to, copy) in requests {
            if paired.contains(&from) {
                continue;
            }
            if !copy && folders.is_root_or_ancestor(&from) {
                return Err("protected_root".into());
            }
            if !copy && from == to {
                continue;
            }
            if from != to && (to.starts_with(&from) || from.starts_with(&to)) {
                return Err("cyclic_transfer".into());
            }
            if !to
                .file_name()
                .and_then(|s| s.to_str())
                .is_some_and(valid_component)
            {
                return Err("invalid_name".into());
            }
            let directory = files.is_directory(&from)?;
            let mut replace = false;
            let existing = files.existing_path(&to)?;
            let is_image = !directory && FileKind::of(&from) == FileKind::Image;
            let source_side = companion(&from);
            let has_side =
                is_image && paired.contains(&source_side) && files.exists(&source_side)?;
            if has_side
                && (files.is_directory(&source_side)? || FileKind::of(&to) != FileKind::Image)
            {
                return Err("invalid_image_companion".into());
            }
            let dest_side = if is_image {
                files.existing_path(&companion(&to))?
            } else {
                None
            };
            let case_only =
                !copy && !used.contains(&to) && existing.as_ref() == Some(&from) && from != to;
            let mut replace_side = false;
            if used.contains(&to) || ((existing.is_some() || dest_side.is_some()) && !case_only) {
                // Compare and approve the actual destination (including its
                // case), so an alias cannot bypass root or source protection.
                let actual = existing.as_ref().unwrap_or(&to);
                match policy {
                    Conflict::Ask => {
                        if existing.is_some() || used.contains(&to) {
                            plan.collisions.push(actual.clone());
                        }
                        if let Some(side) = dest_side {
                            plan.collisions.push(side);
                        }
                        continue;
                    }
                    Conflict::Skip => continue,
                    Conflict::Keep => to = available_name(&to, directory, &used, files)?,
                    Conflict::Replace => {
                        if used.contains(actual)
                            || folders.is_root_or_ancestor(actual)
                            || sources
                                .iter()
                                .any(|p| p.starts_with(actual) || actual.starts_with(p))
                        {
                            return Err("unsafe_overwrite".into());
                        }
                        to = actual.clone();
                        replace = existing.is_some();
                        if let Some(side) = &dest_side {
                            if !has_side
                                || files.is_directory(side)?
                                || sources.contains(side)
                                || used.contains(side)
                                || folders.is_root_or_ancestor(side)
                                || *side != companion(&to)
                            {
                                return Err("unsafe_overwrite".into());
                            }
                            replace_side = true;
                        }
                    }
                }
            }
            used.insert(to.clone());
            if !copy {
                plan.moves.push((from.clone(), to.clone()));
            }
            let target_side = companion(&to);
            plan.transfers.push(Transfer {
                from,
                to,
                copy,
                replace,
                case_only,
            });
            if has_side {
                if !used.insert(target_side.clone()) {
                    return Err("unsafe_overwrite".into());
                }
                if !copy {
                    plan.moves.push((source_side.clone(), target_side.clone()));
                }
                plan.transfers.push(Transfer {
                    from: source_side,
                    to: target_side,
                    copy,
                    replace: replace_side,
                    case_only,
                });
            }
        }
        Ok(plan)
    }

    /// Re-index changed documents from disk before a move. This does not trust
    /// the watcher or cache to have seen every modification. A missing root,
    /// unreadable document or ambiguous change prevents a partial batch.
    pub fn collect_updates(
        &mut self,
        folders: &Folders,
        files: &impl WorkspaceCatalog,
        external: bool,
        cancelled: impl Fn() -> bool,
    ) -> Result<(), String> {
        if self.moves.is_empty() {
            return Ok(());
        }
        let mut failure = None;
        let behind: Vec<_> = self
            .moves
            .iter()
            .map(|(a, b)| (b.clone(), a.clone()))
            .collect();
        let errors = folders.walk(files, None, |_, path, entry| {
            if cancelled() {
                return false;
            }
            if entry.kind != FileKind::Markdown
                || self
                    .transfers
                    .iter()
                    .any(|t| t.replace && path.starts_with(&t.to))
            {
                return true;
            }
            let old = if external {
                relocate_path(path, &behind)
            } else {
                path.to_owned()
            };
            let result = (|| -> Result<(), String> {
                let indexed = files.index(path)?;
                let edits = link_edits(&old, &indexed.links, &self.moves)
                    .map_err(|target| format!("different_volume: {}", target.display()))?;
                if edits.is_empty() {
                    return Ok(());
                }
                let source = files.read_version(path, &indexed.version)?;
                self.updates.push(TextUpdate {
                    original: path.to_owned(),
                    final_path: relocate_path(&old, &self.moves),
                    version: indexed.version,
                    content: apply_link_edits(&source, &edits),
                });
                Ok(())
            })();
            if let Err(e) = result {
                failure = Some(format!("{}: {e}", path.display()));
                return false;
            }
            true
        });
        if cancelled() {
            return Err("cancelled".into());
        }
        if let Some(e) = failure.or_else(|| errors.into_iter().next()) {
            return Err(e);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Mock;
    impl WorkspaceFiles for Mock {
        fn list(&self, _: &Path) -> Result<Vec<super::super::Entry>, String> {
            unreachable!()
        }
        fn resolve(&self, _: &Path, _: &str, _: bool) -> Result<PathBuf, String> {
            unreachable!()
        }
        fn read_body(
            &self,
            _: &Path,
            _: FileKind,
            _: &cerudew_core::file_workspace::FileQuery,
            _: &mut dyn FnMut(Option<u32>, &str) -> bool,
        ) -> Result<(), String> {
            unreachable!()
        }
    }
    impl WorkspaceCatalog for Mock {
        fn exists(&self, path: &Path) -> Result<bool, String> {
            Ok(path.ends_with("read.md"))
        }
        fn is_directory(&self, p: &Path) -> Result<bool, String> {
            Ok(p.ends_with("docs"))
        }
        fn index(&self, _: &Path) -> Result<IndexedDocument, String> {
            unreachable!()
        }
        fn read_version(&self, _: &Path, _: &str) -> Result<String, String> {
            unreachable!()
        }
    }

    #[test]
    fn refuses_cycles_and_colliding_sources_before_writing() {
        let plan = |from: &str, to: &str, policy| {
            ChangePlan::transfers(
                &Folders::default(),
                &Mock,
                vec![(from.into(), to.into(), true)],
                policy,
            )
        };
        assert_eq!(
            plan("docs", "docs/sub", Conflict::Keep).unwrap_err(),
            "cyclic_transfer"
        );
        assert_eq!(
            plan("read.md", "read.md", Conflict::Replace).unwrap_err(),
            "unsafe_overwrite"
        );
        assert_eq!(
            plan("a", "read.md", Conflict::Ask)
                .unwrap()
                .collisions
                .len(),
            1
        );
        assert_eq!(
            plan("a", "read.md", Conflict::Keep).unwrap().transfers[0].to,
            Path::new("read (2).md")
        );
        assert!(plan("a", "read.md", Conflict::Skip)
            .unwrap()
            .transfers
            .is_empty());
    }
}
