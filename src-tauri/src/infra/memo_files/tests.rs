use super::*;

fn draft(root: &Path) -> MemoLocation {
    MemoLocation {
        root: root.to_owned(),
        timestamp: "2026-12-27_10-20-30".into(),
        path: None,
        attachments: None,
    }
}
fn save(m: &mut MemoLocation, body: &str, leaving: bool) -> io::Result<WriteOutcome> {
    let result = persist::<io::Error>(
        m,
        body.to_owned(),
        leaving,
        true,
        |_| Ok(()),
        |path| fs::remove_file(path),
    )?;
    if let WriteOutcome::Saved { path, .. } = &result {
        m.path = Some(path.clone());
        m.attachments = None;
    }
    Ok(result)
}

#[test]
fn memo_stays_virtual_then_defers_empty_and_removes_only_on_departure() {
    let dir = tempfile::tempdir().unwrap();
    let mut memo = draft(&dir.path().join("new root"));
    assert!(matches!(
        save(&mut memo, " \n　", false).unwrap(),
        WriteOutcome::Deferred
    ));
    assert!(matches!(
        save(&mut memo, "", true).unwrap(),
        WriteOutcome::Removed
    ));
    assert!(!memo.root.exists());
    save(&mut memo, "first", false).unwrap();
    let path = memo.path.clone().unwrap();
    assert_eq!(
        path,
        memo.root
            .join(&memo.timestamp)
            .join(format!("{}.md", memo.timestamp))
    );
    save(&mut memo, "", false).unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), "first");
    save(&mut memo, "undo", false).unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), "undo");
    assert!(matches!(
        save(&mut memo, "\t", true).unwrap(),
        WriteOutcome::Removed
    ));
    assert!(!path.parent().unwrap().exists());
    assert!(search_memos(&memo.root, "").unwrap().is_empty());
}

#[test]
fn memo_duplicate_names_remain_stable_and_folder_moves_with_companions() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let mut first = draft(root);
    let mut second = draft(root);
    let mut third = draft(root);
    for memo in [&mut first, &mut second, &mut third] {
        save(memo, "## Plan\n# Later", false).unwrap();
    }
    let titles = [
        "Plan",
        "Plan_2026-12-27_10-20-30",
        "Plan_2026-12-27_10-20-30-2",
    ];
    for (memo, name) in [
        (&first, titles[0]),
        (&second, titles[1]),
        (&third, titles[2]),
    ] {
        assert_eq!(
            memo.path.as_ref().unwrap(),
            &root.join(name).join(format!("{name}.md"))
        );
    }
    let old = second.path.clone().unwrap();
    fs::write(old.with_file_name("a.png"), "image").unwrap();
    save(&mut second, "## Plan\namended", false).unwrap();
    assert_eq!(second.path.as_ref().unwrap(), &old);
    save(&mut second, "no title", false).unwrap();
    assert_eq!(second.path.as_ref().unwrap(), &old);
    save(&mut second, "# Design\n![](a.png)", false).unwrap();
    assert!(!old.parent().unwrap().exists());
    assert_eq!(
        fs::read_to_string(root.join("Design/a.png")).unwrap(),
        "image"
    );
    assert!(is_managed_memo(root, &root.join("Design/Design.md")).unwrap());
    assert_eq!(
        search_memos(root, "").unwrap(),
        [
            third.path.unwrap(),
            second.path.unwrap(),
            first.path.unwrap()
        ]
    );
}

#[test]
fn memo_only_sibling_is_enough_to_keep_empty_body() {
    for sibling in ["other.md", "a.png", "subfolder"] {
        let dir = tempfile::tempdir().unwrap();
        let mut memo = draft(dir.path());
        save(&mut memo, "# Keep", false).unwrap();
        let path = memo.path.clone().unwrap();
        let neighbor = path.with_file_name(sibling);
        if sibling == "subfolder" {
            fs::create_dir(&neighbor).unwrap();
        } else {
            fs::write(&neighbor, b"original").unwrap();
        }
        assert!(matches!(
            save(&mut memo, " \n ", true).unwrap(),
            WriteOutcome::Saved { .. }
        ));
        assert_eq!(fs::read(&path).unwrap(), b"");
        assert!(neighbor.exists());
        assert_eq!(search_memos(dir.path(), "").unwrap(), [path]);
    }
}

#[test]
fn memo_migrates_flat_legacy_without_moving_shared_assets() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let mut memo = draft(root);
    let legacy = root.join(format!("{}_Plan.md", memo.timestamp));
    fs::write(&legacy, "# Plan").unwrap();
    memo.path = Some(legacy.clone());
    fs::write(root.join("photo.jpg"), "photo").unwrap();
    let first = persist::<io::Error>(
        &memo,
        "# Notes\n![](photo.jpg)".into(),
        false,
        false,
        |_| Ok(()),
        |_| unreachable!(),
    )
    .unwrap();
    assert!(matches!(first, WriteOutcome::NeedsRebase));
    assert_eq!(fs::read_to_string(&legacy).unwrap(), "# Plan");
    assert!(!root.join("Notes").exists());
    save(
        &mut memo,
        "# Notes\r\n![](photo.jpg)\r\n[ref](docs/file.md#part)",
        false,
    )
    .unwrap();
    assert!(!legacy.exists());
    assert_eq!(
        fs::read_to_string(root.join("Notes/Notes.md")).unwrap(),
        "# Notes\r\n![](../photo.jpg)\r\n[ref](../docs/file.md#part)"
    );
    assert!(root.join("photo.jpg").exists());
}

#[test]
fn memo_refuses_foreign_paths_and_rolls_back_on_disk_conflict() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    fs::create_dir(root.join("Private")).unwrap();
    fs::write(root.join("Private/Private.md"), "keep").unwrap();
    let mut memo = draft(root);
    memo.path = Some(root.join("Private/Private.md"));
    assert!(save(&mut memo, "", true).is_err());
    assert_eq!(
        fs::read_to_string(memo.path.take().unwrap()).unwrap(),
        "keep"
    );
    save(&mut memo, "# Original", false).unwrap();
    let result = persist::<io::Error>(
        &memo,
        "# Renamed".to_owned(),
        false,
        true,
        |current| {
            if current.starts_with(root.join("Renamed")) {
                Err(io::Error::other("changed"))
            } else {
                Ok(())
            }
        },
        |_| unreachable!(),
    );
    assert!(result.is_err());
    assert_eq!(
        fs::read_to_string(root.join("Original/Original.md")).unwrap(),
        "# Original"
    );
    assert!(!root.join("Renamed").exists());
    assert_eq!(search_memos(root, "").unwrap(), [memo.path.unwrap()]);
}

#[test]
fn memo_first_asset_is_published_with_its_markdown() {
    let dir = tempfile::tempdir().unwrap();
    let mut memo = draft(dir.path());
    let pending = tempfile::Builder::new()
        .prefix(STAGE)
        .tempdir_in(dir.path())
        .unwrap()
        .keep();
    fs::write(pending.join("a.png"), b"PNG").unwrap();
    memo.attachments = Some(pending.clone());
    assert!(search_memos(dir.path(), "").unwrap().is_empty());
    save(&mut memo, "# Picture\n![](a.png)", false).unwrap();
    assert!(!pending.exists());
    assert_eq!(fs::read(dir.path().join("Picture/a.png")).unwrap(), b"PNG");
}

#[test]
fn memo_recycling_failure_preserves_contents_name_and_creation_key() {
    let dir = tempfile::tempdir().unwrap();
    let mut memo = draft(dir.path());
    save(&mut memo, "# Retained", false).unwrap();
    let old = memo.path.as_ref().unwrap();
    let index = memo.root.join(index::INDEX);
    let previous = fs::read(&index).unwrap();
    let result = persist::<io::Error>(
        &memo,
        "　".into(),
        true,
        true,
        |_| Ok(()),
        |_| Err(io::ErrorKind::PermissionDenied.into()),
    );
    assert_eq!(result.unwrap_err().kind(), io::ErrorKind::PermissionDenied);
    assert_eq!(fs::read_to_string(old).unwrap(), "# Retained");
    assert_eq!(fs::read(index).unwrap(), previous);
    assert_eq!(
        search_memos(dir.path(), "").unwrap(),
        std::slice::from_ref(old)
    );
}

#[test]
fn memo_case_only_edits_and_matching_asset_names_never_replace_a_sibling() {
    let dir = tempfile::tempdir().unwrap();
    let mut memo = draft(dir.path());
    save(&mut memo, "# Case", false).unwrap();
    fs::write(dir.path().join("Case/Shared.md"), "unrelated").unwrap();
    save(&mut memo, "# case", false).unwrap();
    let current = dir.path().join("case/case.md");
    assert_eq!(memo.path.as_ref(), Some(&current));
    assert_eq!(fs::read_to_string(current).unwrap(), "# case");
    save(&mut memo, "# Shared", false).unwrap();
    let expected = format!("Shared_{}", memo.timestamp);
    let folder = dir.path().join(&expected);
    assert_eq!(
        memo.path.as_ref(),
        Some(&folder.join(format!("{expected}.md")))
    );
    assert_eq!(
        fs::read_to_string(folder.join("Shared.md")).unwrap(),
        "unrelated"
    );
}

#[test]
fn memo_keeps_the_same_name_after_undo_even_if_its_duplicate_is_gone() {
    let dir = tempfile::tempdir().unwrap();
    let mut first = draft(dir.path());
    let mut other = draft(dir.path());
    save(&mut first, "# Plan", false).unwrap();
    save(&mut other, "# Plan", false).unwrap();
    let name = other.path.clone();
    save(&mut other, "body", false).unwrap();
    save(&mut first, "", true).unwrap();
    save(&mut other, "# Plan", false).unwrap();
    assert_eq!(other.path, name);
}

#[test]
fn startup_memos_reserve_distinct_paths_and_only_list_used_memos() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("new root");
    let timestamp = "2026-12-27_10-20-30";
    let mut first = prepare_startup(&root, timestamp).unwrap();
    let mut second = prepare_startup(&root, timestamp).unwrap();
    let path = first.path.as_ref().unwrap().clone();
    let other = second.path.as_ref().unwrap().clone();
    assert_eq!(path, root.join(timestamp).join(format!("{timestamp}.md")));
    assert_ne!(path, other);
    assert_eq!(fs::read_to_string(&path).unwrap(), "");
    assert!(is_managed_memo(&root, &path).unwrap());
    assert!(search_memos(&root, "").unwrap().is_empty());
    assert!(matches!(
        save(&mut first, "　", false).unwrap(),
        WriteOutcome::Deferred
    ));
    assert!(path.exists());
    assert!(matches!(
        save(&mut second, "used", false).unwrap(),
        WriteOutcome::Saved {
            first_save: true,
            ..
        }
    ));
    assert_eq!(search_memos(&root, "").unwrap(), vec![other.clone()]);
    assert!(matches!(
        save(&mut first, "", true).unwrap(),
        WriteOutcome::Removed
    ));
    assert!(!path.parent().unwrap().exists());
    assert_eq!(fs::read_to_string(&other).unwrap(), "used");
}

#[test]
fn startup_memo_preserves_companions_and_external_content() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let mut memo = prepare_startup(root, "2026-12-27_10-20-30").unwrap();
    let path = memo.path.as_ref().unwrap().clone();
    fs::write(&path, "edited outside").unwrap();
    let refused = persist::<io::Error>(
        &memo,
        String::new(),
        true,
        true,
        |_| Err(io::Error::other("conflict")),
        |_| panic!("must not recycle"),
    );
    assert!(refused.is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), "edited outside");
    assert_eq!(search_memos(root, "").unwrap(), vec![path.clone()]);
    let companion = path.with_file_name("assets");
    fs::create_dir(&companion).unwrap();
    assert!(matches!(
        save(&mut memo, "", true).unwrap(),
        WriteOutcome::Saved {
            first_save: true,
            ..
        }
    ));
    assert!(companion.is_dir() && path.is_file());
    assert_eq!(search_memos(root, "").unwrap(), vec![path]);
}
