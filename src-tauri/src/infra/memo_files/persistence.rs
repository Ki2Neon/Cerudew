use super::{
    index::{Entry, Index, INDEX, LOCK},
    *,
};
use cerudew_core::{memo_action, memo_heading, relocate_memo_content, MemoAction};

#[cfg(desktop)]
use crate::infra::workspace::exclusive_move;

#[cfg(not(desktop))]
fn exclusive_move(from: &Path, to: &Path) -> io::Result<()> {
    if to.try_exists()? {
        return Err(io::ErrorKind::AlreadyExists.into());
    }
    fs::rename(from, to)
}

/// All locations come from the window-bound session, never a save request.
#[derive(Clone, Debug)]
pub struct MemoLocation {
    pub root: PathBuf,
    pub timestamp: String,
    pub path: Option<PathBuf>,
    pub attachments: Option<PathBuf>,
}

#[derive(Debug)]
pub enum WriteOutcome {
    NeedsRebase,
    Deferred,
    Removed,
    Saved {
        path: PathBuf,
        content: String,
        first_save: bool,
    },
}

pub(super) fn has_companions(
    folder: &Path,
    source: Option<&Path>,
    root: &Path,
) -> io::Result<bool> {
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let path = entry.path();
        if Some(path.as_path()) == source {
            continue;
        }
        // Older versions left a zero-length lock in each memo folder.
        if entry.file_name() == LOCK && is_regular_file(&path)? && entry.metadata()?.len() == 0 {
            continue;
        }
        if folder == root && entry.file_name() == INDEX && is_regular_file(&path)? {
            continue;
        }
        // Even another Markdown file, an empty directory, or a link protects this memo.
        return Ok(true);
    }
    Ok(false)
}

fn cleanup_folder(folder: &Path, root: &Path) {
    if folder == root {
        return;
    }
    let lock = folder.join(LOCK);
    if is_regular_file(&lock).unwrap_or(false) && fs::metadata(&lock).is_ok_and(|m| m.len() == 0) {
        let _ = fs::remove_file(lock);
    }
    // Never recursively remove a memo directory: a new sibling may have appeared.
    let _ = fs::remove_dir(folder);
}

fn same_entry(a: &Path, b: &Path) -> bool {
    a == b
        || (a
            .file_name()
            .is_some_and(|n| b.file_name().is_some_and(|m| n.eq_ignore_ascii_case(m)))
            && a.canonicalize()
                .is_ok_and(|p| b.canonicalize().is_ok_and(|q| p == q)))
}

fn choose_name(
    root: &Path,
    folder: Option<&Path>,
    source: Option<&Path>,
    id: &MemoFileName,
    heading: Option<&str>,
    keep: Option<&str>,
) -> io::Result<String> {
    for n in 0..u32::MAX {
        let stem = id.candidate(heading, keep, n);
        let candidate = root.join(&stem);
        if candidate.try_exists()? && !folder.is_some_and(|f| same_entry(f, &candidate)) {
            continue;
        }
        if let Some(f) = folder {
            let child = f.join(format!("{stem}.md"));
            if child.try_exists()? && !source.is_some_and(|p| same_entry(p, &child)) {
                continue;
            }
        }
        return Ok(stem);
    }
    Err(io::Error::other("memo filename sequence exhausted"))
}

/// Both hops use the filer's staging namespace. The watcher can still report
/// independent external moves in this directory, even within the same batch.
fn move_folder(root: &Path, from: &Path, to: &Path) -> io::Result<()> {
    let stage = root.join(format!("{STAGE}memo-{:032x}", rand::random::<u128>()));
    exclusive_move(from, &stage)?;
    if let Err(e) = exclusive_move(&stage, to) {
        exclusive_move(&stage, from).map_err(|rollback| {
            io::Error::other(format!(
                "{e}, could not restore {} from {}: {rollback}",
                from.display(),
                stage.display()
            ))
        })?;
        return Err(e);
    }
    Ok(())
}

fn write_new(path: &Path, content: &str) -> io::Result<()> {
    let mut file = Builder::new()
        .prefix(STAGE)
        .tempfile_in(path.parent().unwrap())?;
    file.write_all(content.as_bytes())?;
    file.as_file().sync_all()?;
    file.persist_noclobber(path).map_err(|e| e.error)?;
    Ok(())
}

/// Called with the root lock held. Publish the index before retiring the old
/// file. If the disk operation fails the previous index is restored.
fn with_index<E: From<io::Error>>(
    root: &Path,
    old: &Index,
    next: Index,
    apply: impl FnOnce() -> Result<(), E>,
) -> Result<(), E> {
    if *old == next {
        return apply();
    }
    next.publish(root)?;
    if let Err(error) = apply() {
        old.publish(root)?;
        return Err(error);
    }
    Ok(())
}

/// Reserve an ordinary, watchable Markdown file once per startup window.
/// The root lock also serializes simultaneous starts from other processes.
pub fn prepare_startup(root: &Path, timestamp: &str) -> io::Result<MemoLocation> {
    #[cfg(desktop)]
    if let Some(existing) = root.ancestors().find(|p| p.exists()) {
        crate::infra::workspace::check_components(existing, false).map_err(io::Error::other)?;
    }
    fs::create_dir_all(root)?;
    #[cfg(desktop)]
    crate::infra::workspace::check_components(root, false).map_err(io::Error::other)?;
    if !is_plain_directory(root)? {
        return Err(io::Error::other("invalid memo root"));
    }
    let _lock = lock_memo_directory(root)?;
    let index = Index::read(root)?;
    let name = index.next_id(root, timestamp)?.directory_name();
    let folder = root.join(&name);
    let path = folder.join(format!("{name}.md"));
    let mut next = index.clone();
    next.0.insert(
        name.clone(),
        Entry {
            created: name,
            heading: None,
            pending: true,
        },
    );
    with_index(root, &index, next, || -> io::Result<()> {
        fs::create_dir(&folder)?;
        if let Err(error) = File::create_new(&path) {
            let _ = fs::remove_dir(&folder);
            return Err(error);
        }
        Ok(())
    })?;
    Ok(MemoLocation {
        root: root.to_owned(),
        timestamp: timestamp.to_owned(),
        path: Some(path),
        attachments: None,
    })
}

pub fn persist<E: From<io::Error>>(
    location: &MemoLocation,
    content: String,
    leaving: bool,
    editor_locked: bool,
    check_source: impl Fn(&Path) -> Result<(), E>,
    recycle: impl FnOnce(&Path) -> io::Result<()>,
) -> Result<WriteOutcome, E> {
    let root = &location.root;
    let source = location.path.as_deref();
    let original = source
        .and_then(Path::parent)
        .or(location.attachments.as_deref());
    let action = memo_action(&content, leaving, false);
    if action == MemoAction::Defer {
        return Ok(WriteOutcome::Deferred);
    }
    if action == MemoAction::Remove && original.is_none() {
        return Ok(WriteOutcome::Removed);
    }

    if original.is_none() {
        fs::create_dir_all(root)?;
    }
    #[cfg(desktop)]
    crate::infra::workspace::check_components(root, false).map_err(io::Error::other)?;
    if !is_plain_directory(root)? {
        return Err(io::Error::other("invalid memo root").into());
    }
    let _lock = lock_memo_directory(root)?;
    let index = Index::read(root)?;
    let mut next = index.clone();
    let id = if let Some(path) = source {
        let id = index
            .identify(root, path)?
            .ok_or_else(|| io::Error::other("not a managed memo"))?;
        check_source(path)?;
        id
    } else {
        index.next_id(root, &location.timestamp)?
    };
    let folder = original.filter(|p| *p != root);
    if let Some(dir) = folder {
        if dir.parent() != Some(root) || !is_plain_directory(dir)? {
            return Err(io::Error::other("invalid memo directory").into());
        }
    }
    let previous = folder.and_then(Path::file_name).and_then(|s| s.to_str());
    let known = previous.and_then(|name| next.0.remove(name));
    let first_save = source.is_none() || known.as_ref().is_some_and(|entry| entry.pending);

    let action = if action == MemoAction::Remove {
        let parent = original.expect("the virtual case returned above");
        memo_action(&content, leaving, has_companions(parent, source, root)?)
    } else {
        action
    };
    let content = match action {
        MemoAction::Remove => {
            with_index(root, &index, next, || -> Result<(), E> {
                if let Some(path) = source {
                    check_source(path)?;
                    recycle(path)?;
                }
                if let Some(dir) = folder {
                    cleanup_folder(dir, root);
                }
                Ok(())
            })?;
            return Ok(WriteOutcome::Removed);
        }
        MemoAction::KeepEmpty => String::new(),
        MemoAction::Save => content,
        MemoAction::Defer => return Ok(WriteOutcome::Deferred),
    };

    let heading = memo_heading(&content);
    let retain = known
        .as_ref()
        .is_some_and(|entry| heading.is_none() || entry.heading == heading);
    let keep = if retain {
        previous
    } else if heading.is_none() && source.is_some() {
        source.and_then(Path::file_stem).and_then(|s| s.to_str())
    } else {
        None
    };
    let name = choose_name(root, folder, source, &id, heading.as_deref(), keep)?;
    let dest = root.join(&name);
    let path = dest.join(format!("{name}.md"));
    let content = if let Some(old) = source {
        match relocate_memo_content(old, &path, folder.is_some(), &content)
            .map_err(|p| io::Error::other(format!("cannot relocate link {}", p.display())))?
        {
            // No path or content is changed before the UI has drained edits and
            // reserved this revision. Recheck the destination on the next attempt.
            Some(_) if !editor_locked => return Ok(WriteOutcome::NeedsRebase),
            Some(rewritten) => rewritten,
            None => content,
        }
    } else {
        content
    };
    next.0.insert(
        name,
        Entry {
            created: id.directory_name(),
            pending: false,
            // Restoring a removed heading retains its original collision suffix.
            heading: heading.or_else(|| known.and_then(|entry| entry.heading)),
        },
    );

    with_index(root, &index, next, || -> Result<(), E> {
        if let Some(old) = source {
            check_source(old)?;
        }
        match folder {
            None => fs::create_dir(&dest)?,
            Some(dir) if dir != dest => move_folder(root, dir, &dest)?,
            _ => {}
        }
        let result = match source {
            Some(old) => {
                let current = if folder.is_some() {
                    dest.join(old.file_name().unwrap())
                } else {
                    old.to_owned()
                };
                save_memo_contents(&current, &path, &content, || check_source(&current))
            }
            None => write_new(&path, &content).map_err(E::from),
        };
        if result.is_err() {
            match folder {
                None => {
                    let _ = fs::remove_dir(&dest);
                }
                Some(dir) if dir != dest => move_folder(root, &dest, dir)?,
                _ => {}
            }
        }
        result
    })?;
    Ok(WriteOutcome::Saved {
        path,
        content,
        first_save,
    })
}
