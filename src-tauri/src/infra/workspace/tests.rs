use super::*;
use cerudew_application::file_workspace::{search, ChangePlan, Conflict, Folder, Folders};
use cerudew_core::file_workspace::{FileQuery, SearchMode};

struct Fixture {
    _dir: tempfile::TempDir,
    files: LocalFiles,
    roots: Folders,
    root: PathBuf,
}

impl Fixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("root");
        fs::create_dir_all(root.join("docs")).unwrap();
        let root = physical_path(&root).unwrap();
        let roots = Folders(vec![Folder {
            id: "one".into(),
            label: "docs".into(),
            path: root.clone(),
        }]);
        let files = LocalFiles {
            state: dir.path().join("cache"),
            pdfium: Path::new(env!("CARGO_MANIFEST_DIR")).join("pdfium"),
        };
        Self {
            _dir: dir,
            files,
            roots,
            root,
        }
    }
    fn plan(&self) -> ChangePlan {
        fs::write(self.root.join("図.png"), "bytes").unwrap();
        for doc in ["A", "B"] {
            fs::write(
                self.root.join(format!("docs/{doc}.md")),
                "😀 ![図](../図.png)\r\n",
            )
            .unwrap();
        }
        let mut plan = ChangePlan::transfers(
            &self.roots,
            &self.files,
            vec![(
                self.root.join("図.png"),
                self.root.join("完成図.png"),
                false,
            )],
            Conflict::Ask,
        )
        .unwrap();
        plan.collect_updates(&self.roots, &self.files, false, || false)
            .unwrap();
        assert_eq!(plan.updates.len(), 2);
        plan
    }
}

#[test]
fn image_editor_pair_persists_refuses_stale_updates_and_restores_on_crash() {
    use cerudew_application::image_edit::companion;
    use cerudew_core::image_edit::{Action, Kind, Point, Style};
    let f = Fixture::new();
    let photo = f.root.join("原画.png");
    let edit = companion(&photo);
    let source = cerudew_image::encode(
        image::RgbaImage::from_pixel(240, 100, image::Rgba([255, 255, 255, 255])),
        "png",
    )
    .unwrap()
    .0;
    fs::write(&photo, &source).unwrap();
    let (src, mut s) = images::open(photo.clone(), None).unwrap();
    let action = Action::Insert(
        Kind::Rect,
        vec![Point::at(5., 5.), Point::at(110., 80.)],
        Style::default(),
        Default::default(),
    );
    s.document.apply(action).unwrap();
    let new = images::prepare(&src, &s.document, &s.origin, None, false, || Ok(()))
        .unwrap()
        .publish(&f.files, &s.origin, false)
        .unwrap();
    assert_ne!(fs::read(&photo).unwrap(), source);
    assert!(edit.exists());
    let (reopened, mut next) = images::open(photo.clone(), None).unwrap();
    assert_eq!(*reopened.original, source);
    assert_eq!(s.document.scene(), next.document.scene());
    next.document.history(false).unwrap();
    let stale = images::prepare(&src, &s.document, &s.origin, None, false, || Ok(())).unwrap();
    assert!(stale
        .publish(&f.files, &s.origin, false)
        .unwrap_err()
        .contains("image_changed"));
    let before = fs::read(&edit).unwrap();
    {
        let mut j = Journal::begin(&f.files).unwrap();
        j.include_temporary_root(f.root.clone()).unwrap();
        j.publish_image(&edit, new.companion_version.as_deref(), b"incomplete")
            .unwrap();
        // Intentionally interrupt before the corresponding rendered image.
    }
    recover(&f.files, &Folders::default()).unwrap();
    assert_eq!(fs::read(&edit).unwrap(), before);
    let out = images::prepare(&reopened, &next.document, &next.origin, None, false, || {
        Ok(())
    })
    .unwrap();
    out.publish(&f.files, &next.origin, false).unwrap();
    assert_eq!(fs::read(&photo).unwrap(), source);
    fs::write(&edit, b"bad").unwrap();
    let (flat, protected) = images::open(photo, None).unwrap();
    assert!(protected.origin.warning.is_some());
    assert!(images::prepare(
        &flat,
        &protected.document,
        &protected.origin,
        None,
        false,
        || Ok(())
    )
    .is_err());
}
#[test]
fn image_editor_save_as_and_export_preserve_existing_files_and_history_boundaries() {
    use cerudew_application::image_edit::companion;
    use cerudew_core::image_edit::{Action, Mask};
    let f = Fixture::new();
    let input = f.root.join("撮影.jpg");
    let original = cerudew_image::encode(
        image::RgbaImage::from_pixel(80, 50, image::Rgba([0, 80, 255, 255])),
        "jpg",
    )
    .unwrap()
    .0;
    fs::write(&input, &original).unwrap();
    let (source, mut s) = images::open(input.clone(), None).unwrap();
    s.document
        .apply(Action::Mask(
            Mask {
                width: 2,
                height: 1,
                pixels: vec![0, 255],
            }
            .into(),
        ))
        .unwrap();
    let occupied = f.root.join("撮影.png");
    let orphan = companion(&f.root.join("撮影 (2).png"));
    fs::write(&occupied, b"old").unwrap();
    fs::write(&orphan, b"old history").unwrap();
    let converted =
        images::prepare(&source, &s.document, &s.origin, None, false, || Ok(())).unwrap();
    assert!(converted.converted);
    let saved = converted.publish(&f.files, &s.origin, false).unwrap();
    assert_eq!(saved.path, f.root.join("撮影 (3).png"));
    assert_eq!(fs::read(&input).unwrap(), original);
    assert!(!companion(&input).exists());
    assert_eq!(fs::read(&occupied).unwrap(), b"old");
    assert_eq!(fs::read(&orphan).unwrap(), b"old history");
    let (_, reopened) = images::open(saved.path, None).unwrap();
    assert!(reopened.document.can_undo());
    assert_eq!(reopened.document.scene(), s.document.scene());

    let target = f.root.join("output.webp");
    let save = |export| {
        images::prepare(
            &source,
            &s.document,
            &s.origin,
            Some(&target),
            export,
            || Ok(()),
        )
        .unwrap()
        .publish(&f.files, &s.origin, true)
        .unwrap()
    };
    let flat = save(true);
    assert_eq!(flat.path, target);
    assert!(!companion(&flat.path).exists());
    let (img, fresh) = images::open(flat.path, None).unwrap();
    assert_eq!(img.pixels.get_pixel(1, 20)[3], 0);
    assert!(!fresh.document.can_undo());
    assert!(s.document.dirty());
    let copy = save(false);
    assert_eq!(copy.path, f.root.join("output (2).webp"));
    let (img, editable) = images::open(copy.path, None).unwrap();
    assert_eq!(*img.original, original);
    assert_eq!(editable.document.steps(), s.document.steps());
}
#[test]
fn image_editor_workspace_filters_and_transfers_the_pair_together() {
    use cerudew_application::image_edit::companion;
    let f = Fixture::new();
    let src = f.root.join("example.jpg");
    let side = companion(&src);
    fs::write(&src, b"a").unwrap();
    fs::write(&side, b"b").unwrap();
    fs::write(f.root.join(".cerudew-memo.lock"), []).unwrap();
    fs::write(f.root.join(".cerudew-memos.json"), b"{}").unwrap();
    fs::write(f.root.join(".cerudew-transfer-tmp"), []).unwrap();
    fs::write(f.root.join("Cargo.lock"), []).unwrap();
    let names = |text: &str, visible: bool| {
        let mut q = FileQuery::new(text, SearchMode::Name);
        q.show_managed_files = visible;
        let mut names = vec![];
        search(
            &f.roots,
            &f.files,
            None,
            &q,
            || false,
            |m| names.push(m.entry.name.clone()),
        );
        names
    };
    assert!(names("cerudew", false).is_empty());
    let mut shown = names("cerudew", true);
    shown.sort();
    assert_eq!(shown, [".cerudew-memo.lock", "example.jpg.cerudew-edit"]);
    assert_eq!(names("lock", false), vec!["Cargo.lock"]);
    let to = f.root.join("copy.jpg");
    for copy in [true, false] {
        let mut j = Journal::begin(&f.files).unwrap();
        let plan = ChangePlan::transfers(
            &f.roots,
            &f.files,
            vec![(src.clone(), to.clone(), copy)],
            Conflict::Keep,
        )
        .unwrap();
        assert_eq!(plan.transfers.len(), 2);
        j.execute(&f.files, &plan, &|| false, |_, _, _| {}).unwrap();
        j.commit().unwrap();
        let output = if copy {
            to.clone()
        } else {
            f.root.join("copy (2).jpg")
        };
        assert_eq!(fs::read(output.clone()).unwrap(), b"a");
        assert_eq!(fs::read(companion(&output)).unwrap(), b"b");
        assert_eq!(side.exists(), copy);
    }
}
#[test]
fn workspace_temporary_roots_are_per_editor_and_follow_the_attached_document() {
    use cerudew_application::file_workspace::{FileWorkspace, Navigation};
    use cerudew_core::file_workspace::Node;

    let f = Fixture::new();
    let mut ws = FileWorkspace {
        roots: f.roots.clone(),
        ..Default::default()
    };
    let a = f.root.with_file_name("external-a");
    let b = f.root.with_file_name("external-b");
    for folder in [&a, &b, &f.root.join("docs")] {
        fs::create_dir_all(folder).unwrap();
        fs::write(folder.join("read.md"), "# local").unwrap();
    }
    let follow = |folder: &Path, id: &str, show: bool| Navigation::FollowDocument {
        path: Some(folder.join("read.md")),
        temporary_id: id.into(),
        show,
    };
    ws.dispatch("main", follow(&a, "a", false), &f.files)
        .unwrap();
    ws.dispatch("other", follow(&b, "b", true), &f.files)
        .unwrap();
    assert!(!ws.windows["main"].visible);
    assert!(ws.windows["other"].visible);
    assert_eq!(ws.roots.0.len(), 1);
    assert_eq!(ws.watched_roots().0.len(), 3);
    assert_eq!(ws.roots_for("main").0.len(), 2);
    assert!(ws.roots_for("main").root("b").is_err());
    assert!(ws.roots_for("other").root("a").is_err());
    let can_see_a = |ws: &FileWorkspace, label| {
        ws.can_observe_rename(label, &a.join("read.md"), &a.join("renamed.md"))
    };
    assert!(can_see_a(&ws, "main"));
    assert!(!can_see_a(&ws, "other"));
    assert!(!ws.can_observe_rename("main", &a.join("read.md"), &b.join("moved.md")));
    let selected = Node::root("a").child("read.md").unwrap();
    assert_eq!(ws.windows["main"].tree.focus.as_ref(), Some(&selected));
    assert_eq!(
        ws.dispatch("other", Navigation::Reveal(selected), &f.files),
        Err("unknown_root".into()),
    );
    assert!(ws.remove_root("other", "a").is_err());
    assert!(ws.roots_for("main").root("a").is_ok());
    // A newly opened file can beat the directory watcher. Refresh the
    // listing but retain the existing identity for the same parent.
    fs::write(a.join("new.md"), "# new").unwrap();
    ws.dispatch(
        "main",
        Navigation::FollowDocument {
            path: Some(a.join("new.md")),
            temporary_id: "unused".into(),
            show: true,
        },
        &f.files,
    )
    .unwrap();
    assert_eq!(
        ws.windows["main"].tree.focus,
        Node::root("a").child("new.md")
    );
    ws.dispatch("main", follow(&b, "another-b", false), &f.files)
        .unwrap();
    assert!(ws.roots_for("main").root("a").is_err());
    assert!(!can_see_a(&ws, "main"));
    assert_eq!(
        ws.windows["main"].tree.focus,
        Node::root("another-b").child("read.md")
    );
    assert!(ws.windows["main"].visible);
    assert!(ws.windows["other"].tree.visible(&Node::root("b")));
    // Registering the temporary folder projects both views into one shared root.
    let shared = ws.register(Folder {
        id: "shared".into(),
        label: "Shared".into(),
        path: b,
    });
    for label in ["main", "other"] {
        ws.dispatch(label, Navigation::Read, &f.files).unwrap();
        assert!(ws.windows[label].temporary.is_none());
        assert_eq!(ws.windows[label].tree.focus, shared.child("read.md"));
    }
    ws.dispatch("main", follow(&a, "a2", true), &f.files)
        .unwrap();
    ws.dispatch(
        "main",
        follow(&f.root.join("docs"), "unused", false),
        &f.files,
    )
    .unwrap();
    let docs = Node::root("one").child("docs").unwrap();
    assert!(ws.windows["main"].temporary.is_none());
    assert!(ws.windows["main"].tree.expanded.contains(&docs));
    assert_eq!(ws.windows["main"].tree.focus, docs.child("read.md"));
    ws.dispatch("other", follow(&a, "other-a", false), &f.files)
        .unwrap();
    ws.dispatch(
        "other",
        Navigation::FollowDocument {
            path: None,
            temporary_id: "unused".into(),
            show: false,
        },
        &f.files,
    )
    .unwrap();
    assert!(ws.windows["other"].temporary.is_none());
    assert!(ws.windows["other"].tree.focus.is_none());
}

#[test]
fn workspace_temporary_root_has_rollback_without_permanent_registration() {
    let f = Fixture::new();
    let plan = f.plan();
    let mut journal = Journal::begin(&f.files).unwrap();
    journal.include_temporary_root(f.root.clone()).unwrap();
    journal
        .execute(&f.files, &plan, &|| false, |_, _, _| {})
        .unwrap();
    drop(journal);
    assert!(f.root.join("完成図.png").exists());
    let registered = Folders::default();
    let scope_path = f.files.state.join("transaction/scope.json");
    let bytes = fs::read(&scope_path).unwrap();
    let mut stale: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    stale["id"] = serde_json::json!("previous-operation");
    fs::write(&scope_path, serde_json::to_vec(&stale).unwrap()).unwrap();
    assert_eq!(
        recover(&f.files, &registered).unwrap_err(),
        "recovery_outside_root"
    );
    assert!(f.root.join("完成図.png").exists());
    fs::write(&scope_path, bytes).unwrap();
    recover(&f.files, &registered).unwrap();
    assert!(registered.0.is_empty());
    assert_eq!(fs::read(f.root.join("図.png")).unwrap(), b"bytes");
    assert!(!f.root.join("完成図.png").exists());
    assert!(!f.files.state.join("transaction/journal.json").exists());
    assert!(!scope_path.exists());
}

#[test]
fn workspace_recovery_cannot_grant_an_unregistered_parent_from_the_undo_log() {
    let f = Fixture::new();
    let plan = f.plan();
    let mut journal = Journal::begin(&f.files).unwrap();
    journal
        .execute(&f.files, &plan, &|| false, |_, _, _| {})
        .unwrap();
    drop(journal);
    let record = f.files.state.join("transaction/journal.json");
    let mut log: serde_json::Value = serde_json::from_slice(&fs::read(&record).unwrap()).unwrap();
    log["temporary_root"] = serde_json::json!(f.root);
    fs::write(&record, serde_json::to_vec(&log).unwrap()).unwrap();
    assert_eq!(
        recover(&f.files, &Folders::default()).unwrap_err(),
        "recovery_outside_root"
    );
    assert!(!f.root.join("図.png").exists());
    assert!(f.root.join("完成図.png").exists());
    recover(&f.files, &f.roots).unwrap();
    assert!(f.root.join("図.png").exists());
}

#[test]
fn workspace_rollback_after_first_link_and_restart_preserves_original_bytes() {
    for crash in [false, true] {
        let fixture = Fixture::new();
        let plan = fixture.plan();
        let mut journal = Journal::begin(&fixture.files).unwrap();
        let stop = std::cell::Cell::new(false);
        let result = journal.execute(&fixture.files, &plan, &|| stop.get(), |n, _, _| {
            stop.set(n == 2)
        });
        assert_eq!(result.unwrap_err(), "cancelled");
        assert!(!fixture.root.join("図.png").exists());
        if crash {
            drop(journal);
            recover(&fixture.files, &fixture.roots).unwrap();
        } else {
            journal.rollback().unwrap();
        }
        assert_eq!(fs::read(fixture.root.join("図.png")).unwrap(), b"bytes");
        assert!(!fixture.root.join("完成図.png").exists());
        for doc in ["A", "B"] {
            assert_eq!(
                fs::read_to_string(fixture.root.join(format!("docs/{doc}.md"))).unwrap(),
                "😀 ![図](../図.png)\r\n"
            );
        }
    }
}

#[test]
fn workspace_commit_and_changed_document_conflict() {
    let f = Fixture::new();
    let mut plan = f.plan();
    let mut journal = Journal::begin(&f.files).unwrap();
    fs::write(f.root.join("docs/B.md"), "edited externally").unwrap();
    assert!(journal
        .execute(&f.files, &plan, &|| false, |_, _, _| {})
        .is_err());
    journal.rollback().unwrap();
    drop(journal);
    assert!(f.root.join("図.png").exists());
    plan.updates.clear();
    plan.collect_updates(&f.roots, &f.files, false, || false)
        .unwrap();
    let mut journal = Journal::begin(&f.files).unwrap();
    journal
        .execute(&f.files, &plan, &|| false, |_, _, _| {})
        .unwrap();
    journal.commit().unwrap();
    assert_eq!(
        fs::read_to_string(f.root.join("docs/A.md")).unwrap(),
        "😀 ![図](../完成図.png)\r\n"
    );
    assert_eq!(
        fs::read_to_string(f.root.join("docs/B.md")).unwrap(),
        "edited externally"
    );
}

#[test]
fn workspace_rejects_escape_and_nested_symlink() {
    let f = Fixture::new();
    for path in [
        "../cache",
        "/absolute",
        "a\\..\\b",
        "x:stream",
        "C:/tmp/a",
        "docs//a",
    ] {
        assert!(f.files.resolve(&f.root, path, true).is_err());
    }
    let outside = f._dir.path().join("outside");
    fs::create_dir(&outside).unwrap();
    let nested = f.root.join("docs/link");
    #[cfg(windows)]
    let link = std::os::windows::fs::symlink_dir(&outside, &nested);
    #[cfg(unix)]
    let link = std::os::unix::fs::symlink(&outside, &nested);
    if link.is_ok() {
        assert!(f
            .files
            .resolve(&f.root, "docs/link/escape.md", true)
            .is_err());
    }
}

fn test_pdf() -> String {
    let mut document = "%PDF-1.4\n".to_owned();
    let body = "BT /F1 18 Tf 20 80 Td (Dimension 25) Tj ET";
    let mut offsets = vec![0];
    for (i,object) in [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 120] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        &format!("<< /Length {} >>\nstream\n{body}\nendstream",body.len()),
    ].iter().enumerate(){
        offsets.push(document.len());
        document.push_str(&format!("{} 0 obj\n{object}\nendobj\n",i+1));
    }
    let xref = document.len();
    document.push_str("xref\n0 6\n0000000000 65535 f \n");
    for pos in offsets.into_iter().skip(1) {
        document.push_str(&format!("{pos:010} 00000 n \n"));
    }
    document.push_str(&format!(
        "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n"
    ));
    document
}

#[test]
fn workspace_pdf_preview_and_page_search_offline() {
    let f = Fixture::new();
    let path = f.root.join("drawing.pdf");
    fs::write(&path, test_pdf()).unwrap();
    let (pages, png) = f.files.pdf_preview(&path, 1, 400).unwrap();
    assert_eq!(pages, 1);
    assert!(png.starts_with("data:image/png;base64,iVBOR"));
    for _ in 0..2 {
        let mut matches = vec![];
        let skipped = search(
            &f.roots,
            &f.files,
            None,
            &FileQuery::new("Dimension", SearchMode::Body),
            || false,
            |m| matches.push((m.page, m.excerpt)),
        );
        assert_eq!(skipped, 0);
        assert_eq!(matches, vec![(Some(1), "Dimension 25".into())]);
    }
}

#[test]
fn workspace_search_streams_lines_and_recovers_a_corrupt_filter() {
    let f = Fixture::new();
    let path = f.root.join("docs/code.txt");
    fs::write(
        &path,
        format!("{}基準寸法\r\nend", "plain line\r\n".repeat(1700)),
    )
    .unwrap();
    let search_lines = |word: &str| {
        let mut lines = vec![];
        let skipped = search(
            &f.roots,
            &f.files,
            None,
            &FileQuery::new(word, SearchMode::Body),
            || false,
            |m| lines.push(m.line.unwrap()),
        );
        assert_eq!(skipped, 0);
        lines
    };
    assert!(search_lines("別の項目").is_empty());
    let filter = f.files.cache(&path).with_extension("text");
    assert!(filter.is_file());
    assert_eq!(search_lines("寸法"), [1701]);
    fs::write(&filter, b"partial").unwrap();
    assert_eq!(search_lines("基準"), [1701]);
    f.files.invalidate(&path);
    assert!(!filter.exists());
    fs::write(path, "changed\n").unwrap();
    assert_eq!(search_lines("changed"), [1]);
    assert!(search_lines("寸法").is_empty());
}

#[test]
fn workspace_replacement_requires_the_confirmed_version() {
    let f = Fixture::new();
    let from = f.root.join("one.txt");
    let to = f.root.join("two.txt");
    fs::write(&from, "source").unwrap();
    fs::write(&to, "original").unwrap();
    let mut plan = ChangePlan::transfers(
        &f.roots,
        &f.files,
        vec![(from.clone(), to.clone(), true)],
        Conflict::Replace,
    )
    .unwrap();
    let mut journal = Journal::begin(&f.files).unwrap();
    assert_eq!(
        journal
            .execute(&f.files, &plan, &|| false, |_, _, _| {})
            .unwrap_err(),
        "unsafe_overwrite"
    );
    plan.approved_replacements
        .insert(to.clone(), fingerprint(&to).unwrap());
    fs::write(&to, "external change").unwrap();
    assert!(journal
        .execute(&f.files, &plan, &|| false, |_, _, _| {})
        .unwrap_err()
        .starts_with("external_document_changed"));
    journal.rollback().unwrap();
    assert_eq!(fs::read_to_string(to).unwrap(), "external change");
    assert_eq!(fs::read_to_string(from).unwrap(), "source");
}

#[test]
fn workspace_case_only_rename_relinks_and_can_be_rolled_back() {
    let f = Fixture::new();
    let from = f.root.join("Part.PNG");
    let to = f.root.join("part.png");
    let doc = f.root.join("docs/index.md");
    fs::write(&from, "image").unwrap();
    fs::write(&doc, "![Diagram](../Part.PNG)").unwrap();
    let mut plan = ChangePlan::transfers(
        &f.roots,
        &f.files,
        vec![(from.clone(), to.clone(), false)],
        Conflict::Ask,
    )
    .unwrap();
    assert!(plan.collisions.is_empty());
    assert_eq!(plan.transfers[0].case_only, to.exists());
    plan.collect_updates(&f.roots, &f.files, false, || false)
        .unwrap();
    let mut journal = Journal::begin(&f.files).unwrap();
    journal
        .execute(&f.files, &plan, &|| false, |_, _, _| {})
        .unwrap();
    assert_eq!(physical_path(&to).unwrap(), to);
    assert_eq!(fs::read_to_string(&doc).unwrap(), "![Diagram](../part.png)");
    drop(journal);
    recover(&f.files, &f.roots).unwrap();
    assert_eq!(physical_path(&from).unwrap(), from);
    assert_eq!(fs::read_to_string(&doc).unwrap(), "![Diagram](../Part.PNG)");
}

#[test]
fn workspace_attachments_outside_roots_are_created_exclusively() {
    let f = Fixture::new();
    let source = f.root.join("part.pdf");
    let target = physical_path(f._dir.path()).unwrap().join("part.pdf");
    fs::write(&source, b"draft").unwrap();
    copy_attachment(&source, &target).unwrap();
    fs::write(&source, b"revision").unwrap();
    assert!(copy_attachment(&source, &target).is_err());
    assert_eq!(fs::read(&target).unwrap(), b"draft");
    assert!(!f.files.state.join("transaction/journal.json").exists());
}

#[cfg(windows)]
#[test]
fn workspace_rejects_real_windows_junction_without_developer_mode() {
    use std::os::windows::process::CommandExt;
    let f = Fixture::new();
    let link = f.root.join("docs/junction");
    let outside = f._dir.path().join("external");
    fs::create_dir(&outside).unwrap();
    let status=std::process::Command::new("powershell.exe")
        .args(["-NoProfile","-NonInteractive","-Command",
            "New-Item -ItemType Junction -Path $env:CERUDEW_TEST_LINK -Target $env:CERUDEW_TEST_DIR -ErrorAction Stop | Out-Null"])
        .env("CERUDEW_TEST_LINK",&link)
        .env("CERUDEW_TEST_DIR",&outside)
        .creation_flags(0x08000000)
        .status().unwrap();
    assert!(status.success());
    assert!(f
        .files
        .resolve(&f.root, "docs/junction/a.txt", true)
        .unwrap_err()
        .starts_with("link_or_device"));
    assert!(f.files.list(&f.root.join("docs")).unwrap().is_empty());
    fs::remove_dir(link).unwrap();
    assert!(outside.exists());
}

#[test]
fn workspace_damaged_link_index_is_rebuilt_before_rewriting() {
    let f = Fixture::new();
    let file = f.root.join("docs/readme.md");
    fs::write(&file, "[配置](../a.png)").unwrap();
    let first = f.files.index(&file).unwrap();
    let path = f.files.cache(&file);
    let mut data = fs::read(&path).unwrap();
    let start = data.windows(5).position(|part| part == b"a.png").unwrap();
    data[start] = b'b';
    fs::write(&path, &data).unwrap();
    let fresh = f.files.index(&file).unwrap();
    assert_eq!(fresh.links, first.links);
    assert_ne!(fs::read(&path).unwrap(), data);
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires tmpfs and a disposable Linux trash directory"]
fn workspace_verified_move_between_real_volumes() {
    use std::os::unix::fs::MetadataExt;
    let mut f = Fixture::new();
    let other = tempfile::tempdir_in("/dev/shm").unwrap();
    assert_ne!(
        fs::metadata(other.path()).unwrap().dev(),
        fs::metadata(&f.root).unwrap().dev()
    );
    let source = f.root.join("docs");
    let target = other.path().join("dest");
    f.roots.0.push(Folder {
        id: "two".into(),
        label: "memory".into(),
        path: other.path().into(),
    });
    let bytes = vec![42u8; 512 * 1024];
    fs::write(source.join("部品.glb"), &bytes).unwrap();
    fs::write(source.join("note.md"), "![部品](部品.glb)").unwrap();
    let mut plan = ChangePlan::transfers(
        &f.roots,
        &f.files,
        vec![(source.clone(), target.clone(), false)],
        Conflict::Ask,
    )
    .unwrap();
    plan.collect_updates(&f.roots, &f.files, false, || false)
        .unwrap();
    let expected = fingerprint(&source).unwrap();
    let mut journal = Journal::begin(&f.files).unwrap();
    journal
        .execute(&f.files, &plan, &|| false, |_, _, _| {})
        .unwrap();
    assert_eq!(fingerprint(&target).unwrap(), expected);
    assert!(!source.exists());
    journal.commit().unwrap();
    assert_eq!(fs::read(target.join("部品.glb")).unwrap(), bytes);
    assert_eq!(
        fs::read_to_string(target.join("note.md")).unwrap(),
        "![部品](部品.glb)"
    );
    assert!(fs::read_dir(&f.root).unwrap().next().is_none());
}

#[test]
fn workspace_nested_roots_refresh_both_projections_and_share_one_source() {
    use cerudew_application::file_workspace::{FileWorkspace, Navigation};
    use cerudew_core::file_workspace::Node;
    let f = Fixture::new();
    let mut ws = FileWorkspace {
        roots: f.roots.clone(),
        ..Default::default()
    };
    let docs = f.root.join("docs");
    let nested = ws.roots.register(Folder {
        id: "sub".into(),
        label: "nested".into(),
        path: docs.clone(),
    });
    let outer = Node::root("one").child("docs").unwrap();
    let a = docs.join("a.md");
    let b = docs.join("b.md");
    fs::write(&a, "hello").unwrap();
    let mut both = Vec::new();
    for (label, root) in [("main", &outer), ("other", &nested)] {
        let node = root.child("a.md").unwrap();
        ws.dispatch(label, Navigation::Reveal(node.clone()), &f.files)
            .unwrap();
        both.push(node);
    }
    assert_eq!(
        ws.roots.sources(&f.files, both.clone()).unwrap(),
        vec![(both[0].clone(), a.clone())]
    );
    both.push(outer.clone());
    assert_eq!(
        ws.roots.sources(&f.files, both).unwrap(),
        vec![(outer.clone(), docs)]
    );
    fs::rename(&a, &b).unwrap();
    ws.apply_changes(
        &ChangePlan {
            moves: vec![(a, b)],
            ..Default::default()
        },
        &[],
    );
    for (label, root) in [("main", &outer), ("other", &nested)] {
        ws.dispatch(label, Navigation::Read, &f.files).unwrap();
        let tree = &ws.windows[label].tree;
        let renamed = root.child("b.md").unwrap();
        assert!(tree.visible(&renamed));
        assert!(!tree.visible(&root.child("a.md").unwrap()));
        assert_eq!(tree.focus.as_ref(), Some(&renamed));
    }
    ws.invalidate(&[outer.child("collapsed").unwrap()]);
    assert!(!ws.windows["main"].stale);
    assert!(!ws.windows["other"].stale);
}

#[test]
fn workspace_recovery_rejects_a_draft_pointing_to_an_ordinary_document() {
    let f = Fixture::new();
    let doc = f.root.join("notes.md");
    fs::write(&doc, "do not touch").unwrap();
    let dir = f.files.state.join("transaction");
    fs::create_dir_all(&dir).unwrap();
    let record = dir.join("journal.json");
    fs::write(
        &record,
        serde_json::to_vec(&serde_json::json!({
            "committed": false, "steps": [], "draft": doc
        }))
        .unwrap(),
    )
    .unwrap();
    assert_eq!(recover(&f.files, &f.roots).unwrap_err(), "invalid_backup");
    assert_eq!(fs::read(doc).unwrap(), b"do not touch");
    assert!(record.exists());
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires an isolated trash directory"]
fn workspace_interrupted_copy_retires_only_the_recorded_unpublished_directory() {
    let f = Fixture::new();
    let src = f.root.join("source.txt");
    let draft = f.root.join(".cerudew-transfer-abcdefghijklmnopqrstuvwx");
    let other = f.root.join(".cerudew-transfer-012345678901234567891234");
    fs::write(&src, "complete source").unwrap();
    fs::create_dir(&draft).unwrap();
    fs::write(draft.join("copy"), "partial").unwrap();
    fs::write(&other, "unrelated").unwrap();
    let dir = f.files.state.join("transaction");
    fs::create_dir_all(&dir).unwrap();
    let record = dir.join("journal.json");
    fs::write(
        &record,
        serde_json::to_vec(&serde_json::json!({
            "committed": false, "steps": [], "draft": draft
        }))
        .unwrap(),
    )
    .unwrap();
    recover(&f.files, &f.roots).unwrap();
    assert!(!record.exists());
    assert!(!draft.exists());
    assert_eq!(fs::read(src).unwrap(), b"complete source");
    assert_eq!(fs::read(other).unwrap(), b"unrelated");
    recover(&f.files, &f.roots).unwrap();
}
