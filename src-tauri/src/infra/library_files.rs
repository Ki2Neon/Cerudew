//! Shallow metadata only: do not open media or follow aliases outside the tree.
use cerudew_core::LibraryFileCounts;
use std::{fs, path::Path};

fn ordinary(metadata: &fs::Metadata) -> bool {
    #[cfg(desktop)]
    {
        super::workspace::ordinary(metadata)
    }
    #[cfg(not(desktop))]
    {
        metadata.is_dir() || metadata.is_file()
    }
}

/// Count each physical entry once. Cancellation is checked within large flat
/// folders too. Inaccessible subtrees produce a partial, explicitly marked count.
pub fn count_folder(
    root: &Path,
    cancelled: impl Fn() -> bool,
) -> Option<(LibraryFileCounts, bool)> {
    let mut counts = LibraryFileCounts::default();
    #[cfg(desktop)]
    if super::workspace::check_components(root, false).is_err() {
        return Some((counts, true));
    }
    let mut incomplete = false;
    let mut pending = vec![root.to_owned()];
    while let Some(folder) = pending.pop() {
        if cancelled() {
            return None;
        }
        if !fs::symlink_metadata(&folder).is_ok_and(|m| m.is_dir() && ordinary(&m)) {
            incomplete = true;
            continue;
        }
        let Ok(items) = fs::read_dir(&folder) else {
            incomplete = true;
            continue;
        };
        for item in items {
            if cancelled() {
                return None;
            }
            let Ok(entry) = item else {
                incomplete = true;
                continue;
            };
            let name = entry.file_name();
            if name.to_str().is_some_and(super::memo_files::internal_name) {
                continue;
            }
            let Ok(metadata) = entry.metadata() else {
                incomplete = true;
                continue;
            };
            if !ordinary(&metadata) {
                continue;
            }
            let path = entry.path();
            if metadata.is_dir() {
                if !path.ends_with("cerudew-cache/models") {
                    pending.push(path);
                }
            } else {
                counts.record(&path);
            }
        }
    }
    Some((counts, incomplete))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn library_counts_nested_media_excludes_internal_files_and_allows_cancel() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for path in [
            "assets/models",
            "empty",
            ".cerudew-transfer-tmp",
            "cerudew-cache/models",
        ] {
            fs::create_dir_all(root.join(path)).unwrap();
        }
        for path in [
            "self.md",
            "assets/two.MD",
            "assets/A.PNG",
            "assets/A.PNG.cerudew-edit",
            "assets/B.jpg",
            "movie.webm",
            "assets/models/item.gltf",
            "assets/models/item.bin",
            "paper.pdf",
            ".cerudew-memo.lock",
            ".cerudew-memos.json",
            ".cerudew-transfer-tmp/temp.md",
            "cerudew-cache/models/generated.glb",
        ] {
            fs::write(root.join(path), "").unwrap();
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(root, root.join("assets/loop")).unwrap();
        assert_eq!(
            count_folder(root, || false),
            Some((
                LibraryFileCounts {
                    markdown: 2,
                    image: 2,
                    video: 1,
                    model: 1,
                    other: 2,
                },
                false
            ))
        );
        assert!(count_folder(root, || true).is_none());
        assert!(count_folder(&root.join("missing"), || false).unwrap().1);
    }
}
