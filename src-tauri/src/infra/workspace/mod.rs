//! File system boundary for a private, offline desktop workspace.
#[cfg(target_os = "linux")]
pub(crate) mod gtk_transfer;
pub(crate) mod images;
mod journal;
mod pdf;
mod recycle;
pub(crate) use recycle::recycle;
pub(crate) mod watch;
use cerudew_application::file_workspace::{IndexedDocument, WorkspaceCatalog, WorkspaceFiles};
use cerudew_core::file_workspace::{
    index_relative_links, valid_component, Entry, FileKind, FileQuery, Node, RelativeLink,
    TextFilter,
};
pub(crate) use journal::{copy_attachment, exclusive_move, fingerprint, recover, Journal};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{BufRead, Write},
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

pub(crate) fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
}

pub fn ordinary(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes()
            & windows::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT.0
            != 0
        {
            return false;
        }
    }
    !meta.file_type().is_symlink() && (meta.is_dir() || meta.is_file())
}

/// Check each parent, not only the final component. The root may itself have
/// been replaced after registration. Do not follow reparse points.
pub fn check_components(path: &Path, allow_missing_leaf: bool) -> Result<(), String> {
    if !path.is_absolute() {
        return Err("invalid_path".into());
    }
    let mut current = PathBuf::new();
    for part in path.components() {
        use std::path::Component::*;
        current.push(part);
        match part {
            Prefix(_) | RootDir => continue,
            Normal(_) => (),
            _ => return Err("invalid_path".into()),
        }
        match fs::symlink_metadata(&current) {
            Ok(meta) if !ordinary(&meta) => {
                return Err(format!("link_or_device: {}", current.display()))
            }
            Ok(_) => (),
            Err(e)
                if allow_missing_leaf
                    && e.kind() == std::io::ErrorKind::NotFound
                    && current == path => {}
            Err(e) => return Err(format!("{}: {e}", current.display())),
        }
    }
    Ok(())
}

pub fn physical_path(path: &Path) -> Result<PathBuf, String> {
    let path = path.canonicalize().map_err(error)?;
    #[cfg(windows)]
    {
        let text = path.to_str().ok_or("invalid_path")?;
        if let Some(unc) = text.strip_prefix(r"\\?\UNC\") {
            return Ok(format!(r"\\{unc}").into());
        }
        if let Some(drive) = text
            .strip_prefix(r"\\?\")
            .filter(|p| p.as_bytes().get(1) == Some(&b':'))
        {
            return Ok(drive.into());
        }
    }
    Ok(path)
}

pub fn digest(path: &Path) -> Result<String, String> {
    let mut file = fs::File::open(path).map_err(error)?;
    let mut hash = Sha256::new();
    std::io::copy(&mut file, &mut hash).map_err(error)?;
    Ok(format!("{:x}", hash.finalize()))
}

pub fn modified(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|v| v.duration_since(UNIX_EPOCH).ok())
        .map(|v| v.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Clone)]
pub struct LocalFiles {
    pub state: PathBuf,
    pub pdfium: PathBuf,
}

#[derive(Serialize, Deserialize)]
struct LinkCache {
    version: String,
    format: u8,
    ranges: Vec<(usize, usize, String, bool)>,
}

#[derive(Serialize, Deserialize)]
struct PdfCache {
    version: String,
    pages: Vec<String>,
}

impl LocalFiles {
    fn cache(&self, path: &Path) -> PathBuf {
        // A watch event and an IPC path can use different separators on Windows.
        let path = path.components().collect::<PathBuf>();
        self.state.join("index-v1").join(format!(
            "{:x}.index",
            Sha256::digest(path.as_os_str().as_encoded_bytes())
        ))
    }
    pub fn invalidate(&self, path: &Path) {
        let _ = fs::remove_file(self.cache(path));
        let _ = fs::remove_file(self.cache(path).with_extension("text"));
    }
    /// Never apply an offset or display extracted text from a damaged cache.
    /// The envelope covers the payload independently of the source version.
    fn cached<T: serde::de::DeserializeOwned>(&self, path: &Path) -> Option<T> {
        let bytes = fs::read(self.cache(path)).ok()?;
        let (expected, payload) = bytes.split_at_checked(32)?;
        if &Sha256::digest(payload)[..] != expected {
            return None;
        }
        serde_json::from_slice(payload).ok()
    }
    fn persist(&self, path: &Path, record: impl Serialize) {
        fn store(cache: &Path, record: impl Serialize) -> std::io::Result<()> {
            let dir = cache.parent().unwrap();
            fs::create_dir_all(dir)?;
            let mut staged = tempfile::NamedTempFile::new_in(dir)?;
            let payload = serde_json::to_vec(&record)?;
            staged.write_all(&Sha256::digest(&payload))?;
            staged.write_all(&payload)?;
            staged.flush()?;
            staged.persist(cache)?;
            Ok(())
        }
        let _ = store(&self.cache(path), record);
    }
    pub fn pdf_preview(&self, path: &Path, page: u32, width: u32) -> Result<(u32, String), String> {
        pdf::render(&self.pdfium, path, page, width)
    }
    fn cached_pdf(
        &self,
        path: &Path,
        visit: &mut dyn FnMut(Option<u32>, &str) -> bool,
    ) -> Result<(), String> {
        let version = digest(path)?;
        if let Some(cached) = self
            .cached::<PdfCache>(path)
            .filter(|c| c.version == version)
        {
            for (i, p) in cached.pages.iter().enumerate() {
                if !visit(Some((i + 1) as u32), p) {
                    break;
                }
            }
            return Ok(());
        }
        let mut pages = vec![];
        let mut size = 0usize;
        const LIMIT: usize = 16 * 1024 * 1024;
        let complete = pdf::extract(&self.pdfium, path, |page, text| {
            size += text.len();
            let more = visit(Some(page), &text);
            if size <= LIMIT {
                pages.push(text);
            }
            more
        })?;
        if complete && size <= LIMIT {
            self.persist(path, PdfCache { version, pages });
        }
        Ok(())
    }
}

impl WorkspaceFiles for LocalFiles {
    fn resolve(&self, root: &Path, relative: &str, new_file: bool) -> Result<PathBuf, String> {
        let node = Node {
            root_id: "root".into(),
            relative_path: relative.into(),
        };
        if !node.is_valid() {
            return Err("invalid_path".into());
        }
        let path = if relative.is_empty() {
            root.to_owned()
        } else {
            root.join(relative.split('/').collect::<PathBuf>())
        };
        check_components(&path, new_file && !relative.is_empty())?;
        let canonical_root = physical_path(root)?;
        if canonical_root != root || !root.is_dir() {
            return Err("root_changed".into());
        }
        let probe = if new_file && !relative.is_empty() {
            path.parent().ok_or("invalid_path")?
        } else {
            &path
        };
        let canonical = physical_path(probe)?;
        if !canonical.starts_with(&canonical_root) {
            return Err("outside_root".into());
        }
        if new_file && !relative.is_empty() {
            Ok(canonical.join(path.file_name().ok_or("invalid_path")?))
        } else {
            Ok(canonical)
        }
    }
    fn list(&self, folder: &Path) -> Result<Vec<Entry>, String> {
        check_components(folder, false)?;
        let mut entries = vec![];
        for item in fs::read_dir(folder).map_err(error)? {
            let item = item.map_err(error)?;
            let Ok(name) = item.file_name().into_string() else {
                continue;
            };
            if !valid_component(&name)
                || crate::infra::memo_files::internal_name(&name)
                || item.path() == self.state
            {
                continue;
            }
            let meta = match item.metadata() {
                Ok(m) => m,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
                Err(e) => return Err(format!("{}: {e}", item.path().display())),
            };
            if !ordinary(&meta) {
                continue;
            }
            entries.push(Entry {
                name,
                kind: if meta.is_dir() {
                    FileKind::Directory
                } else {
                    FileKind::of(&item.path())
                },
                size: meta.is_file().then_some(meta.len()),
                modified: modified(&meta),
            });
        }
        Ok(entries)
    }
    fn read_body(
        &self,
        path: &Path,
        kind: FileKind,
        query: &FileQuery,
        visit: &mut dyn FnMut(Option<u32>, &str) -> bool,
    ) -> Result<(), String> {
        check_components(path, false)?;
        if kind == FileKind::Pdf {
            return self.cached_pdf(path, visit);
        }
        let file = fs::File::open(path).map_err(error)?;
        let meta = file.metadata().map_err(error)?;
        let cache = self.cache(path).with_extension("text");
        // Small files cost less to read than a cache entry. Never store the
        // original text. Only publish a filter after the entire scan succeeds.
        let stamp = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .filter(|_| meta.len() >= 8192)
            .map(|t| {
                [
                    meta.len().to_le_bytes(),
                    (t.as_nanos() as u64).to_le_bytes(),
                ]
                .concat()
            });
        let cached = stamp.as_ref().and_then(|stamp| {
            let age = fs::metadata(&cache).ok()?.modified().ok()?.elapsed().ok()?;
            if age.as_secs() >= 60 {
                return None;
            }
            let data = fs::read(&cache).ok()?;
            let end = stamp.len() + TextFilter::LENGTH;
            if data.len() != end + 32
                || !data.starts_with(stamp)
                || Sha256::digest(&data[..end])[..] != data[end..]
            {
                return None;
            }
            Some(TextFilter::might_match(&data[stamp.len()..end], query))
        });
        if cached == Some(false) {
            return Ok(());
        }
        let mut filter = stamp
            .as_ref()
            .filter(|_| cached.is_none())
            .map(|_| TextFilter::default());
        let mut input = std::io::BufReader::new(file);
        if input.fill_buf().map_err(error)?.contains(&0) {
            return Ok(());
        }
        let mut text = String::new();
        while input.read_line(&mut text).map_err(error)? != 0 {
            if !visit(None, &text) {
                return Ok(());
            }
            if let Some(f) = &mut filter {
                f.insert_line(&text);
            }
            text.clear();
        }
        if let (Some(mut stamp), Some(f)) = (stamp, filter) {
            stamp.extend_from_slice(f.bytes());
            stamp.extend_from_slice(&Sha256::digest(&stamp));
            if let Some(dir) = cache.parent() {
                if fs::create_dir_all(dir).is_ok() {
                    if let Ok(mut pending) = tempfile::NamedTempFile::new_in(dir) {
                        if pending.write_all(&stamp).is_ok() {
                            let _ = pending.persist(cache);
                        }
                    }
                }
            }
        }
        Ok(())
    }
}

impl WorkspaceCatalog for LocalFiles {
    fn existing_path(&self, path: &Path) -> Result<Option<PathBuf>, String> {
        self.exists(path)?.then(|| physical_path(path)).transpose()
    }
    fn exists(&self, path: &Path) -> Result<bool, String> {
        check_components(path, true)?;
        path.try_exists().map_err(error)
    }
    fn is_directory(&self, path: &Path) -> Result<bool, String> {
        check_components(path, false)?;
        Ok(path.is_dir())
    }
    fn index(&self, path: &Path) -> Result<IndexedDocument, String> {
        check_components(path, false)?;
        let text = fs::read_to_string(path).map_err(error)?;
        let version = format!("{:x}", Sha256::digest(text.as_bytes()));
        if let Some(cached) = self.cached::<LinkCache>(path).filter(|c| {
            c.format == 2
                && c.version == version
                && c.ranges
                    .iter()
                    .all(|(a, b, _, _)| a < b && text.get(*a..*b).is_some())
                && c.ranges.windows(2).all(|w| w[0].1 <= w[1].0)
        }) {
            return Ok(IndexedDocument {
                version,
                links: cached
                    .ranges
                    .into_iter()
                    .map(|(start, end, path, formula)| RelativeLink {
                        start,
                        end,
                        path,
                        formula,
                    })
                    .collect(),
            });
        }
        let links = index_relative_links(&text);
        self.persist(
            path,
            LinkCache {
                format: 2,
                version: version.clone(),
                ranges: links
                    .iter()
                    .map(|l| (l.start, l.end, l.path.clone(), l.formula))
                    .collect(),
            },
        );
        Ok(IndexedDocument { version, links })
    }
    fn read_version(&self, path: &Path, version: &str) -> Result<String, String> {
        check_components(path, false)?;
        let text = fs::read_to_string(path).map_err(error)?;
        if format!("{:x}", Sha256::digest(text.as_bytes())) != version {
            return Err("external_document_changed".into());
        }
        Ok(text)
    }
}
#[cfg(test)]
mod tests;
#[cfg(all(test, windows))]
mod windows_transfer_tests;
