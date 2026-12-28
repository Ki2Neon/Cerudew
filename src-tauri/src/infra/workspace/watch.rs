//! One watcher per root set, independent of editor windows. Coalesce bursts;
//! re-list on overflow or missed notifications. A rename hint never authorizes a write.
use super::{check_components, error};
use crossbeam_channel::{bounded, never, select_biased, tick, Sender};
use notify::{
    event::{ModifyKind, RenameMode},
    Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher,
};
use std::{
    collections::{BTreeSet, HashMap},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};

#[derive(Default)]
pub struct Changes {
    pub paths: BTreeSet<PathBuf>,
    pub renames: BTreeSet<(PathBuf, PathBuf)>,
    pub rescan: bool,
}

/// Avoid re-reading an entire tree or hashing a file on the notifier thread.
#[derive(PartialEq, Eq)]
pub(crate) struct EntryStamp {
    directory: bool,
    len: u64,
    created: Option<std::time::SystemTime>,
    modified: std::time::SystemTime,
}
pub(crate) fn stamp(path: &Path) -> Result<EntryStamp, String> {
    check_components(path, false)?;
    let meta = std::fs::symlink_metadata(path).map_err(error)?;
    Ok(EntryStamp {
        directory: meta.is_dir(),
        len: meta.len(),
        created: meta.created().ok(),
        modified: meta.modified().map_err(error)?,
    })
}

/// Notifications from the operating system can arrive after the edited tree
/// has already been published. Never debounce by pathname alone: the next
/// writer of the very same file may be an external editor.
#[derive(Default)]
pub(crate) struct LocalWrites(HashMap<PathBuf, (Instant, Option<EntryStamp>)>);

impl LocalWrites {
    pub fn record(&mut self, path: &Path) {
        let expected = match path.try_exists() {
            Ok(false) => None,
            Ok(true) => match stamp(path) {
                Ok(stamp) => Some(stamp),
                Err(_) => return,
            },
            Err(_) => return,
        };
        if self.0.len() >= 8192 {
            self.0.clear();
        }
        self.0.insert(path.to_owned(), (Instant::now(), expected));
    }

    pub fn filter(&mut self, batch: &mut Changes) {
        self.0
            .retain(|_, (at, _)| at.elapsed() < Duration::from_secs(8));
        batch.paths.retain(|p| {
            let Some((_, expected)) = self.0.get(p) else {
                return true;
            };
            let changed = match expected {
                Some(value) => stamp(p).as_ref().ok() != Some(value),
                None => !matches!(p.try_exists(), Ok(false)),
            };
            if changed {
                self.0.remove(p);
            }
            changed
        });
        batch
            .renames
            .retain(|(from, to)| !self.0.contains_key(from) || !self.0.contains_key(to));
    }
}

pub struct DirectoryWatch {
    _watcher: Option<RecommendedWatcher>,
    stop: Sender<()>,
}

impl Drop for DirectoryWatch {
    fn drop(&mut self) {
        let _ = self.stop.send(());
    }
}

fn internal(p: &Path) -> bool {
    p.components().any(|c| {
        c.as_os_str().to_str().is_some_and(|s| {
            s.starts_with(".cerudew-transfer-")
                || matches!(s, ".git" | ".obsidian" | ".svn" | ".hg")
        })
    })
}

fn gather(events: Vec<notify::Result<Event>>, exclude: &Path) -> Changes {
    let mut batch = Changes::default();
    let mut pairs = HashMap::new();
    let mut preceding = None;
    for event in events {
        let Ok(event) = event else {
            batch.rescan = true;
            continue;
        };
        if event.need_rescan() {
            batch.rescan = true;
        }
        let from = preceding.take();
        if matches!(event.kind, EventKind::Access(_)) {
            continue;
        }
        let tracker = event.tracker();
        let paths = event.paths;
        if paths.is_empty() || paths.iter().any(|p| p.starts_with(exclude)) {
            continue;
        }
        batch
            .paths
            .extend(paths.iter().filter(|p| !internal(p)).cloned());
        let EventKind::Modify(ModifyKind::Name(mode)) = event.kind else {
            continue;
        };
        let pair = match (mode, paths.as_slice()) {
            (RenameMode::Both, [a, b]) => Some((a.clone(), b.clone())),
            (RenameMode::From, [a]) => {
                if let Some(ticket) = tracker {
                    pairs.insert(ticket, a.clone());
                } else if cfg!(windows) {
                    preceding = Some(a.clone());
                }
                None
            }
            (RenameMode::To, [b]) => tracker
                .and_then(|ticket| pairs.remove(&ticket))
                .or(from)
                .map(|a| (a, b.clone())),
            _ => None,
        };
        if let Some((a, b)) = pair {
            if !internal(&a) && !internal(&b) && !a.exists() && b.exists() {
                batch.renames.insert((a, b));
            }
        }
    }
    batch
}

pub fn start(
    roots: &BTreeSet<PathBuf>,
    exclude: PathBuf,
    mut dispatch: impl FnMut(Changes) + Send + 'static,
) -> Option<DirectoryWatch> {
    if roots.is_empty() {
        return None;
    }
    let (sender, receiver) = bounded::<notify::Result<Event>>(16384);
    let overflow = Arc::new(AtomicBool::new(false));
    let full = Arc::clone(&overflow);
    let (stop, shutdown) = bounded(1);
    let mut watcher = RecommendedWatcher::new(
        move |event| {
            if sender.try_send(event).is_err() {
                full.store(true, Ordering::Release);
            }
        },
        Config::default().with_follow_symlinks(false),
    )
    .ok();
    let mut fallback = watcher.is_none();
    if let Some(w) = &mut watcher {
        for path in roots {
            if check_components(path, false).is_err()
                || w.watch(path, RecursiveMode::Recursive).is_err()
            {
                fallback = true;
            }
        }
    }
    let interval = Duration::from_secs(if fallback { 5 } else { 60 });
    std::thread::spawn(move || {
        // Prioritize shutdown and periodic reconciliation even under a continuous
        // event stream. Failed watcher creation still leaves the timer active.
        let rescan = tick(interval);
        let mut receiver = receiver;
        loop {
            let mut batch = select_biased! {
                recv(shutdown) -> _ => break,
                recv(rescan) -> _ => Changes { rescan: true, ..Changes::default() },
                recv(receiver) -> first => {
                    let Ok(first) = first else {
                        receiver = never();
                        continue;
                    };
                    let deadline = Instant::now() + Duration::from_millis(350);
                    let mut events = vec![first];
                    while events.len() < 8192 && Instant::now() < deadline {
                        let quiet = Instant::now() + Duration::from_millis(90);
                        let Ok(event) = receiver.recv_deadline(quiet.min(deadline)) else { break };
                        events.push(event);
                    }
                    if shutdown.try_recv().is_ok() {
                        break;
                    }
                    gather(events, &exclude)
                }
            };
            batch.rescan |= overflow.swap(false, Ordering::AcqRel);
            if batch.rescan || !batch.paths.is_empty() {
                dispatch(batch);
            }
        }
    });
    Some(DirectoryWatch {
        _watcher: watcher,
        stop,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Windows reports an atomic replacement as a rename from the staging file.
    /// A real rename immediately after the save must still reach the filer.
    #[cfg(windows)]
    #[test]
    fn memo_save_does_not_offer_external_rename() {
        use crate::infra::memo_files::save_memo_contents;
        let dir = tempfile::tempdir().unwrap();
        let memo = dir.path().join("meeting.md");
        std::fs::write(&memo, "before").unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let _watcher = start(
            &[dir.path().to_owned()].into_iter().collect(),
            dir.path().join("state"),
            move |batch| {
                let _ = tx.send(batch);
            },
        )
        .unwrap();
        let changes_for = |path: &Path| {
            let deadline = Instant::now() + Duration::from_secs(5);
            loop {
                let batch = rx
                    .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                    .expect("the workspace watcher did not observe the saved file");
                if batch.paths.contains(path) {
                    break batch.renames;
                }
            }
        };
        save_memo_contents::<std::io::Error>(&memo, &memo, "after", || Ok(())).unwrap();
        let renames = changes_for(&memo);
        assert!(
            renames.is_empty(),
            "internal save offered as rename: {renames:?}"
        );
        let outside = dir.path().join("external.md");
        std::fs::rename(&memo, &outside).unwrap();
        assert!(changes_for(&outside).contains(&(memo, outside)));
    }

    #[test]
    fn a_local_move_is_not_replayed_but_the_next_writer_is_observed() {
        let tmp = tempfile::tempdir().unwrap();
        let from = tmp.path().join("before.md");
        let to = tmp.path().join("after.md");
        std::fs::write(&to, "ours").unwrap();
        let mut own = LocalWrites::default();
        own.record(&from);
        own.record(&to);
        let mut batch = Changes {
            paths: [from.clone(), to.clone()].into_iter().collect(),
            renames: [(from.clone(), to.clone())].into_iter().collect(),
            rescan: false,
        };
        own.filter(&mut batch);
        assert!(batch.paths.is_empty() && batch.renames.is_empty());
        std::fs::write(&from, "recreated").unwrap();
        std::fs::write(&to, "edited elsewhere").unwrap();
        batch.paths.extend([from.clone(), to.clone()]);
        own.filter(&mut batch);
        assert_eq!(batch.paths, [from, to].into_iter().collect());
    }

    #[test]
    fn only_correlated_external_rename_is_offered() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("A.png");
        let b = dir.path().join("B.png");
        std::fs::write(&b, "B").unwrap();
        let from = Event::new(EventKind::Modify(ModifyKind::Name(RenameMode::From)))
            .add_path(a)
            .set_tracker(2);
        let to = Event::new(EventKind::Modify(ModifyKind::Name(RenameMode::To)))
            .add_path(b)
            .set_tracker(2);
        let exclude = dir.path().join("state");
        assert_eq!(
            gather(vec![Ok(from.clone()), Ok(to.clone())], &exclude)
                .renames
                .len(),
            1
        );
        assert!(gather(vec![Ok(from), Ok(to.set_tracker(3))], &exclude)
            .renames
            .is_empty());
    }
}
