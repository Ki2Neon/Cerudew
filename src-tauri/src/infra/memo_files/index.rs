//! One creation key per memo. Only exact, direct children of the selected
//! directory qualify. Never infer ownership from "folder/folder.md" alone.
use super::*;
use cerudew_core::file_workspace::valid_component;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub(super) const INDEX: &str = ".cerudew-memos.json";
pub(super) use cerudew_core::file_workspace::MEMO_LOCK as LOCK;

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq, Debug)]
pub(super) struct Entry {
    pub created: String,
    pub heading: Option<String>,
    /// Only newly reserved startup documents can be pending. A saved empty
    /// memo with siblings remains discoverable, including after a restart.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub pending: bool,
}

#[derive(Default, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(transparent)]
pub(super) struct Index(pub BTreeMap<String, Entry>);

impl Index {
    pub fn read(root: &Path) -> io::Result<Self> {
        let path = root.join(INDEX);
        if !is_regular_file(&path)? {
            if path.try_exists()? {
                return Err(io::Error::other("invalid memo index"));
            }
            return Ok(Self::default());
        }
        let entries: Self = serde_json::from_reader(File::open(path)?)?;
        for (stem, item) in &entries.0 {
            if !valid_component(stem)
                || matches!(stem.as_str(), "." | "..")
                || MemoFileName::parse_directory(&item.created).is_none()
            {
                return Err(io::Error::other("invalid memo index entry"));
            }
        }
        Ok(entries)
    }

    pub fn publish(&self, root: &Path) -> io::Result<()> {
        let mut file = Builder::new().prefix(STAGE).tempfile_in(root)?;
        serde_json::to_writer(&mut file, self)?;
        file.as_file().sync_all()?;
        file.persist(root.join(INDEX)).map_err(|e| e.error)?;
        Ok(())
    }

    /// Old flat memos and timestamp folders remain readable until first save.
    pub fn identify(&self, root: &Path, path: &Path) -> io::Result<Option<MemoFileName>> {
        let Some(filename) = path.file_name().and_then(|n| n.to_str()) else {
            return Ok(None);
        };
        let Some(parent) = path.parent() else {
            return Ok(None);
        };
        if !is_regular_file(path)? || !is_plain_directory(parent)? {
            return Ok(None);
        }
        let legacy = MemoFileName::parse(filename);
        if parent == root {
            return Ok(legacy);
        }
        let Some(folder) = parent.file_name().and_then(|s| s.to_str()) else {
            return Ok(None);
        };
        if parent.parent() != Some(root) {
            return Ok(None);
        }
        if let Some(entry) = self.0.get(folder) {
            return Ok(if filename.strip_suffix(".md") == Some(folder) {
                MemoFileName::parse_directory(&entry.created)
            } else {
                None
            });
        }
        Ok(legacy.filter(|id| id.directory_name() == folder))
    }

    pub fn next_id(&self, root: &Path, timestamp: &str) -> io::Result<MemoFileName> {
        let mut last = self
            .0
            .values()
            .filter_map(|e| MemoFileName::parse_directory(&e.created))
            .filter(|id| id.timestamp() == timestamp)
            .map(|id| id.sequence())
            .max()
            .unwrap_or(0);
        for entry in fs::read_dir(root)? {
            let name = entry?.file_name();
            if let Some(id) = name
                .to_str()
                .and_then(|n| MemoFileName::parse_directory(n).or_else(|| MemoFileName::parse(n)))
            {
                if id.timestamp() == timestamp {
                    last = last.max(id.sequence());
                }
            }
        }
        let seq = last
            .checked_add(1)
            .ok_or_else(|| io::Error::other("memo sequence exhausted"))?;
        Ok(MemoFileName::from_timestamp(timestamp, seq))
    }
}

pub fn is_managed_memo(directory: &Path, path: &Path) -> io::Result<bool> {
    let Some(parent) = path.parent() else {
        return Ok(false);
    };
    if parent != directory && parent.parent() != Some(directory) {
        return Ok(false);
    }
    if !directory.try_exists()? || !is_plain_directory(directory)? {
        return Ok(false);
    }
    Ok(Index::read(directory)?.identify(directory, path)?.is_some())
}

pub fn search_memos(directory: &Path, query: &str) -> io::Result<Vec<PathBuf>> {
    if !directory.try_exists()? || !is_plain_directory(directory)? {
        return Ok(vec![]);
    }
    let index = Index::read(directory)?;
    let query = lowercase(query.trim());
    let mut matches = Vec::new();
    let mut visit = |path: PathBuf| -> io::Result<()> {
        let Some(id) = index.identify(directory, &path)? else {
            return Ok(());
        };
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        if query.is_empty() || lowercase(&name).contains(&query) || memo_contains(&path, &query) {
            matches.push((id, path));
        }
        Ok(())
    };
    for entry in fs::read_dir(directory)? {
        let entry = entry?;
        let path = entry.path();
        let filename = entry.file_name();
        let Some(name) = filename.to_str() else {
            continue;
        };
        if let Some(entry) = index.0.get(name) {
            if !is_plain_directory(&path)? {
                continue;
            }
            let source = path.join(format!("{name}.md"));
            if entry.pending
                && is_regular_file(&source)?
                && fs::metadata(&source)?.len() == 0
                && !persistence::has_companions(&path, Some(&source), directory)?
            {
                continue;
            }
            visit(source)?;
        } else if MemoFileName::parse_directory(name).is_some() && is_plain_directory(&path)? {
            for child in fs::read_dir(path)? {
                visit(child?.path())?;
            }
        } else if MemoFileName::parse(name).is_some() {
            visit(path)?;
        }
    }
    matches.sort_unstable_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    Ok(matches.into_iter().map(|(_, path)| path).collect())
}
