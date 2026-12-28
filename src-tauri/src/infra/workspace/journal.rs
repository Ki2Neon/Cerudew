//! Write-ahead undo records for moves and Markdown changes. A matching hash
//! is required even on recovery: never revert a third party's subsequent edit.
use super::{check_components, digest, error, ordinary, LocalFiles};
use cerudew_application::file_workspace::{ChangePlan, Folders, WorkspaceCatalog};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
};

#[derive(Clone, Serialize, Deserialize, Debug)]
enum Step {
    Rename {
        from: PathBuf,
        to: PathBuf,
        hash: String,
    },
    Replace {
        path: PathBuf,
        backup: String,
        before: String,
        after: String,
    },
    Created {
        path: PathBuf,
        hash: String,
    },
    Retire {
        path: PathBuf,
        hash: String,
    },
}

#[derive(Serialize, Deserialize, Default)]
struct Log {
    committed: bool,
    steps: Vec<Step>,
    /// The undo log cannot introduce its own root. Match the separate scope
    /// captured from the editor before writing any transaction steps.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    temporary_scope: Option<String>,
    /// At most one unpublished file or directory is being written at a time.
    #[serde(default)]
    draft: Option<PathBuf>,
}

#[derive(Serialize, Deserialize)]
struct TemporaryScope {
    id: String,
    root: PathBuf,
}

fn save_record(directory: &Path, name: &str, value: &impl Serialize) -> Result<(), String> {
    let mut temp = tempfile::NamedTempFile::new_in(directory).map_err(error)?;
    serde_json::to_writer(&mut temp, value).map_err(error)?;
    temp.as_file().sync_all().map_err(error)?;
    temp.persist(directory.join(name)).map_err(error)?;
    Ok(())
}

fn clear_scope(directory: &Path) -> Result<(), String> {
    let path = directory.join("scope.json");
    if path.try_exists().map_err(error)? {
        fs::remove_file(path).map_err(error)?;
    }
    Ok(())
}

pub(crate) struct Journal {
    directory: PathBuf,
    log: Log,
    _lock: fs::File,
}

fn lock(base: &Path) -> Result<fs::File, String> {
    fs::create_dir_all(base).map_err(error)?;
    let file = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(base.join("operation.lock"))
        .map_err(error)?;
    fs2::FileExt::try_lock_exclusive(&file).map_err(|_| "operation_busy".to_owned())?;
    Ok(file)
}

pub(crate) fn fingerprint(path: &Path) -> Result<String, String> {
    fingerprint_while(path, &|| false)
}

fn fingerprint_while(path: &Path, cancel: &dyn Fn() -> bool) -> Result<String, String> {
    if cancel() {
        return Err("cancelled".into());
    }
    let meta = fs::symlink_metadata(path).map_err(error)?;
    if !ordinary(&meta) {
        return Err("link_or_device".into());
    }
    if meta.is_file() {
        if meta.len() <= 256 * 1024 {
            return digest(path);
        }
        let mut hash = Sha256::new();
        let mut file = fs::File::open(path).map_err(error)?;
        let mut buf = vec![0u8; 256 * 1024];
        loop {
            if cancel() {
                return Err("cancelled".into());
            }
            let len = file.read(&mut buf).map_err(error)?;
            if len == 0 {
                break;
            }
            hash.update(&buf[..len]);
        }
        return Ok(format!("{:x}", hash.finalize()));
    }
    let mut entries = fs::read_dir(path)
        .map_err(error)?
        .map(|item| item.map(|v| v.path()))
        .collect::<Result<Vec<_>, _>>()
        .map_err(error)?;
    entries.sort_unstable();
    let mut hash = Sha256::new();
    for child in entries {
        let name = child.file_name().unwrap().as_encoded_bytes();
        hash.update(name.len().to_le_bytes());
        hash.update(name);
        hash.update(fingerprint_while(&child, cancel)?.as_bytes());
    }
    Ok(format!("dir:{:x}", hash.finalize()))
}

fn expect(path: &Path, hash: &str) -> Result<(), String> {
    check_components(path, false)?;
    if fingerprint(path)? != hash {
        return Err(format!("external_document_changed: {}", path.display()));
    }
    Ok(())
}
pub(crate) fn exclusive_move(from: &Path, to: &Path) -> Result<(), std::io::Error> {
    if to.try_exists()? {
        return Err(std::io::Error::from(std::io::ErrorKind::AlreadyExists));
    }
    #[cfg(windows)]
    {
        use windows::{
            core::HSTRING,
            Win32::Storage::FileSystem::{MoveFileExW, MOVEFILE_WRITE_THROUGH},
        };
        // No COPY_ALLOWED or REPLACE_EXISTING. A drive change must always go
        // through our verified copy path. HSTRING owns each NUL-terminated path.
        unsafe {
            MoveFileExW(
                &HSTRING::from(from),
                &HSTRING::from(to),
                MOVEFILE_WRITE_THROUGH,
            )
        }
        .map_err(|e| std::io::Error::from_raw_os_error(e.code().0 & 0xffff))
    }
    #[cfg(not(windows))]
    {
        use rustix::fs::{renameat_with, RenameFlags, CWD};
        renameat_with(CWD, from, CWD, to, RenameFlags::NOREPLACE).map_err(Into::into)
    }
}
fn copy_new(from: &Path, to: &Path, cancel: &dyn Fn() -> bool) -> Result<(), String> {
    if cancel() {
        return Err("cancelled".into());
    }
    let meta = fs::symlink_metadata(from).map_err(error)?;
    if !ordinary(&meta) {
        return Err("link_or_device".into());
    }
    if meta.is_dir() {
        fs::create_dir(to).map_err(error)?;
        for item in fs::read_dir(from).map_err(error)? {
            let item = item.map_err(error)?;
            copy_new(&item.path(), &to.join(item.file_name()), cancel)?;
        }
    } else {
        let mut input = fs::File::open(from).map_err(error)?;
        let mut output = fs::File::create_new(to).map_err(error)?;
        let mut buf = vec![0u8; 256 * 1024];
        loop {
            if cancel() {
                return Err("cancelled".into());
            }
            let len = input.read(&mut buf).map_err(error)?;
            if len == 0 {
                break;
            }
            output.write_all(&buf[..len]).map_err(error)?;
        }
        output.sync_all().map_err(error)?;
        fs::set_permissions(to, meta.permissions()).map_err(error)?;
    }
    Ok(())
}

/// A saved editor document can live outside all registered roots. Publish a
/// single complete attachment there without extending the recovery sandbox.
pub(crate) fn copy_attachment(from: &Path, to: &Path) -> Result<(), String> {
    check_components(from, false)?;
    check_components(to, true)?;
    if !from.is_file() {
        return Err("invalid_path".into());
    }
    let hash = fingerprint(from)?;
    let stage = tempfile::Builder::new()
        .prefix(".cerudew-transfer-")
        .tempdir_in(to.parent().ok_or("invalid_path")?)
        .map_err(error)?;
    let staged = stage.path().join("attachment");
    copy_new(from, &staged, &|| false)?;
    expect(&staged, &hash)?;
    expect(from, &hash)?;
    check_components(to, true)?;
    exclusive_move(&staged, to).map_err(error)
}

fn write_checked(
    journal: &mut Journal,
    path: &Path,
    bytes: &[u8],
    expected: &str,
) -> Result<(), String> {
    check_components(path, false)?;
    let meta = fs::metadata(path).map_err(error)?;
    if meta.permissions().readonly() {
        return Err(format!("read_only: {}", path.display()));
    }
    // An atomic replacement also emits a rename on Windows. Keep the staging
    // path in the watcher’s private namespace so it cannot look like a move.
    let mut staged = tempfile::Builder::new()
        .prefix(".cerudew-transfer-")
        .rand_bytes(24)
        .tempfile_in(path.parent().ok_or("invalid_path")?)
        .map_err(error)?;
    journal.record_draft(staged.path())?;
    staged.write_all(bytes).map_err(error)?;
    staged
        .as_file()
        .set_permissions(meta.permissions())
        .map_err(error)?;
    staged.as_file().sync_all().map_err(error)?;
    expect(path, expected)?;
    staged.persist(path).map_err(error)?;
    Ok(())
}

fn scratch(path: &Path) -> PathBuf {
    path.with_file_name(format!(".cerudew-transfer-{:032x}", rand::random::<u128>()))
}

impl Journal {
    pub fn include_temporary_root(&mut self, path: PathBuf) -> Result<(), String> {
        check_components(&path, false)?;
        if !path.is_dir() || super::physical_path(&path)? != path {
            return Err("invalid_root".into());
        }
        let scope = TemporaryScope {
            id: format!("{:032x}", rand::random::<u128>()),
            root: path,
        };
        save_record(&self.directory, "scope.json", &scope)?;
        self.log.temporary_scope = Some(scope.id);
        Ok(())
    }
    pub fn begin(files: &LocalFiles) -> Result<Self, String> {
        let directory = files.state.join("transaction");
        let guard = lock(&directory)?;
        if directory.join("journal.json").try_exists().map_err(error)? {
            return Err("recovery_required".into());
        }
        clear_scope(&directory)?;
        Ok(Self {
            directory,
            log: Log::default(),
            _lock: guard,
        })
    }
    fn persist(&self) -> Result<(), String> {
        save_record(&self.directory, "journal.json", &self.log)
    }
    fn record_draft(&mut self, path: &Path) -> Result<(), String> {
        // Persist the name while the TempDir / NamedTempFile is still empty.
        // Normal completion drops or renames it without touching user files.
        self.clean_draft()?;
        self.log.draft = Some(path.to_owned());
        self.persist()
    }
    fn clean_draft(&self) -> Result<(), String> {
        if let Some(path) = &self.log.draft {
            if path.try_exists().map_err(error)? {
                // The process that created the draft may have been killed.
                // Never recursively erase an orphan that another writer may
                // have changed since the interruption.
                super::recycle(path)?;
            }
        }
        Ok(())
    }
    fn push(&mut self, step: Step) -> Result<(), String> {
        self.log.steps.push(step);
        if let Err(e) = self.persist() {
            self.log.steps.pop();
            return Err(e);
        }
        Ok(())
    }
    fn relocate(&mut self, from: &Path, to: &Path, hash: &str) -> Result<bool, String> {
        check_components(from, false)?;
        check_components(to, true)?;
        self.push(Step::Rename {
            from: from.into(),
            to: to.into(),
            hash: hash.into(),
        })?;
        match exclusive_move(from, to) {
            Ok(()) => Ok(true),
            Err(e) => {
                self.log.steps.pop();
                self.persist()?;
                if e.kind() == std::io::ErrorKind::CrossesDevices {
                    Ok(false)
                } else {
                    Err(e.to_string())
                }
            }
        }
    }
    fn retire(&mut self, path: &Path, hash: &str) -> Result<(), String> {
        let to = scratch(path);
        expect(path, hash)?;
        if !self.relocate(path, &to, hash)? {
            return Err("stage_failed".into());
        }
        self.push(Step::Retire {
            path: to,
            hash: hash.into(),
        })
    }
    pub fn execute(
        &mut self,
        files: &LocalFiles,
        plan: &ChangePlan,
        cancel: &dyn Fn() -> bool,
        mut progress: impl FnMut(usize, usize, &Path),
    ) -> Result<(), String> {
        let total = plan.transfers.len() + plan.updates.len();
        // Validate every source before the first write, and again before replacing it.
        for t in plan.transfers.iter().filter(|t| t.replace) {
            if cancel() {
                return Err("cancelled".into());
            }
            let version = plan
                .approved_replacements
                .get(&t.to)
                .ok_or("unsafe_overwrite")?;
            expect(&t.to, version)?;
        }
        for u in &plan.updates {
            if cancel() {
                return Err("cancelled".into());
            }
            files.read_version(&u.original, &u.version)?;
        }
        for (index, t) in plan.transfers.iter().enumerate() {
            if cancel() {
                return Err("cancelled".into());
            }
            progress(index + 1, total, &t.from);
            check_components(&t.from, false)?;
            check_components(&t.to, true)?;
            if t.replace {
                self.retire(
                    &t.to,
                    plan.approved_replacements
                        .get(&t.to)
                        .ok_or("unsafe_overwrite")?,
                )?;
            }
            let hash = fingerprint_while(&t.from, cancel)?;
            if t.case_only {
                let stage = scratch(&t.from);
                if !self.relocate(&t.from, &stage, &hash)?
                    || !self.relocate(&stage, &t.to, &hash)?
                {
                    return Err("stage_failed".into());
                }
                continue;
            }
            if !t.copy && self.relocate(&t.from, &t.to, &hash)? {
                continue;
            }
            let stage = tempfile::Builder::new()
                .prefix(".cerudew-transfer-")
                .rand_bytes(24)
                .tempdir_in(t.to.parent().ok_or("invalid_path")?)
                .map_err(error)?;
            self.record_draft(stage.path())?;
            let staged = stage.path().join("copy");
            copy_new(&t.from, &staged, cancel)?;
            expect(&staged, &hash)?;
            expect(&t.from, &hash)?;
            if cancel() {
                return Err("cancelled".into());
            }
            self.push(Step::Created {
                path: t.to.clone(),
                hash: hash.clone(),
            })?;
            if let Err(e) = exclusive_move(&staged, &t.to) {
                self.log.steps.pop();
                self.persist()?;
                return Err(error(e));
            }
            if !t.copy {
                expect(&t.to, &hash)?;
                self.retire(&t.from, &hash)?;
            }
        }
        for (index, u) in plan.updates.iter().enumerate() {
            if cancel() {
                return Err("cancelled".into());
            }
            progress(plan.transfers.len() + index + 1, total, &u.final_path);
            let text = files.read_version(&u.final_path, &u.version)?;
            let backup = format!("original-{index}");
            let mut output = fs::File::create(self.directory.join(&backup)).map_err(error)?;
            output.write_all(text.as_bytes()).map_err(error)?;
            output.sync_all().map_err(error)?;
            self.push(Step::Replace {
                path: u.final_path.clone(),
                backup,
                before: u.version.clone(),
                after: format!("{:x}", Sha256::digest(u.content.as_bytes())),
            })?;
            write_checked(self, &u.final_path, u.content.as_bytes(), &u.version)?;
            files.invalidate(&u.original);
            files.invalidate(&u.final_path);
        }
        if cancel() {
            return Err("cancelled".into());
        }
        Ok(())
    }
    /// Publish one binary member of an image transaction. The same recovery
    /// code as a Markdown replace checks both versions before restoring bytes.
    pub(crate) fn publish_image(
        &mut self,
        path: &Path,
        expected: Option<&str>,
        bytes: &[u8],
    ) -> Result<(), String> {
        let hash = format!("{:x}", Sha256::digest(bytes));
        if let Some(version) = expected {
            expect(path, version)?;
            if hash == version {
                return Ok(());
            }
            let backup = format!("original-{}", self.log.steps.len());
            let mut file = fs::File::create(self.directory.join(&backup)).map_err(error)?;
            std::io::copy(&mut fs::File::open(path).map_err(error)?, &mut file).map_err(error)?;
            file.sync_all().map_err(error)?;
            drop(file);
            expect(&self.directory.join(&backup), version)?;
            self.push(Step::Replace {
                path: path.to_owned(),
                before: version.to_owned(),
                backup,
                after: hash,
            })?;
            write_checked(self, path, bytes, version)?;
        } else {
            check_components(path, true)?;
            if path.try_exists().map_err(error)? {
                return Err("image_changed".into());
            }
            let mut draft = tempfile::Builder::new()
                .prefix(".cerudew-transfer-")
                .rand_bytes(24)
                .tempfile_in(path.parent().ok_or("invalid_path")?)
                .map_err(error)?;
            self.record_draft(draft.path())?;
            draft.write_all(bytes).map_err(error)?;
            draft.as_file().sync_all().map_err(error)?;
            self.push(Step::Created {
                path: path.to_owned(),
                hash,
            })?;
            if let Err(e) = draft.persist_noclobber(path) {
                self.log.steps.pop();
                self.persist()?;
                return Err(error(e));
            }
        }
        Ok(())
    }
    fn clear(&self) -> Result<(), String> {
        let path = self.directory.join("journal.json");
        if path.try_exists().map_err(error)? {
            fs::remove_file(path).map_err(error)?;
        }
        for step in &self.log.steps {
            if let Step::Replace { backup, .. } = step {
                let _ = fs::remove_file(self.directory.join(backup));
            }
        }
        clear_scope(&self.directory)
    }
    pub fn rollback(&mut self) -> Result<(), String> {
        self.clean_draft()?;
        // An interrupted rollback resumes at its last unconfirmed inverse.
        // Replaying the entire log would mistake an already restored
        // overwrite destination for the earlier, staged copy.
        while let Some(step) = self.log.steps.last().cloned() {
            let mut restored_backup = None;
            match &step {
                Step::Retire { .. } => (),
                Step::Rename { from, to, hash } => {
                    if from.try_exists().map_err(error)? {
                        expect(from, hash)?;
                    } else {
                        expect(to, hash)?;
                        check_components(from, true)?;
                        exclusive_move(to, from).map_err(error)?;
                    }
                }
                Step::Created { path, hash } => {
                    if path.try_exists().map_err(error)? {
                        expect(path, hash)?;
                        super::recycle(path)?;
                    }
                }
                Step::Replace {
                    path,
                    backup,
                    before,
                    after,
                } => {
                    check_components(path, false)?;
                    if digest(path)? != *before {
                        let bytes = fs::read(self.directory.join(backup)).map_err(error)?;
                        if format!("{:x}", Sha256::digest(&bytes)) != *before {
                            return Err("invalid_backup".into());
                        }
                        write_checked(self, path, &bytes, after)?;
                    }
                    restored_backup = Some(self.directory.join(backup));
                }
            }
            self.log.steps.pop();
            self.persist()?;
            if let Some(backup) = restored_backup {
                let _ = fs::remove_file(backup);
            }
        }
        self.clear()
    }
    #[cfg(test)]
    pub fn commit(&mut self) -> Result<(), String> {
        self.seal()?;
        self.cleanup()
    }
    pub fn seal(&mut self) -> Result<(), String> {
        if self.log.steps.is_empty() {
            return Ok(());
        }
        self.log.committed = true;
        if let Err(e) = self.persist() {
            self.log.committed = false;
            return Err(e);
        }
        Ok(())
    }
    pub fn cleanup(&self) -> Result<(), String> {
        self.clean_draft()?;
        for step in &self.log.steps {
            if let Step::Retire { path, hash } = step {
                if path.try_exists().map_err(error)? {
                    expect(path, hash)?;
                    super::recycle(path)?;
                }
            }
        }
        self.clear()
    }
}

pub(crate) fn recover(files: &LocalFiles, roots: &Folders) -> Result<(), String> {
    let directory = files.state.join("transaction");
    let guard = lock(&directory)?;
    let path = directory.join("journal.json");
    if !path.try_exists().map_err(error)? {
        return clear_scope(&directory);
    }
    let log: Log = serde_json::from_reader(fs::File::open(path).map_err(error)?).map_err(error)?;
    let mut roots = roots.clone();
    if let Some(id) = &log.temporary_scope {
        let path = directory.join("scope.json");
        check_components(&path, false)?;
        let scope: TemporaryScope =
            serde_json::from_reader(fs::File::open(path).map_err(error)?).map_err(error)?;
        if scope.id != *id {
            return Err("recovery_outside_root".into());
        }
        let root = scope.root;
        check_components(&root, false)?;
        if !root.is_dir() || root.starts_with(&files.state) || super::physical_path(&root)? != root
        {
            return Err("invalid_root".into());
        }
        roots.register(cerudew_application::file_workspace::Folder {
            id: "recovery".into(),
            label: String::new(),
            path: root,
        });
    }
    let validate = |p: &Path| {
        if p.starts_with(&files.state) || roots.node(p).is_none_or(|n| n.is_root()) {
            return Err("recovery_outside_root");
        }
        Ok(())
    };
    if let Some(p) = &log.draft {
        validate(p)?;
        let suffix = p
            .file_name()
            .and_then(|name| name.to_str())
            .and_then(|name| name.strip_prefix(".cerudew-transfer-"))
            .ok_or("invalid_backup")?;
        if suffix.len() != 24 || !suffix.bytes().all(|c| c.is_ascii_alphanumeric()) {
            return Err("invalid_backup".into());
        }
    }
    for step in &log.steps {
        match step {
            Step::Rename { from, to, .. } => {
                validate(from)?;
                validate(to)?;
            }
            Step::Replace { path, backup, .. } => {
                validate(path)?;
                if backup
                    .strip_prefix("original-")
                    .is_none_or(|n| n.parse::<usize>().is_err())
                {
                    return Err("invalid_backup".into());
                }
            }
            Step::Created { path, .. } | Step::Retire { path, .. } => validate(path)?,
        }
    }
    let mut journal = Journal {
        directory,
        log,
        _lock: guard,
    };
    if journal.log.committed {
        journal.cleanup()
    } else {
        journal.rollback()
    }
}
