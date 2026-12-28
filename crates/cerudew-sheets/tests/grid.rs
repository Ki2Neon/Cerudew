use cerudew_contract::sheets::*;
use cerudew_sheets::{command, patch_text, project_file, view};

fn update(source: &str, action: GridAction, files: &[GridFile]) -> String {
    let output = command(source, action, files).unwrap();
    patch_text(source, &output).unwrap()
}
fn evaluate(source: &str) -> String {
    update(source, GridAction::Recalculate { volatile: false }, &[])
}
#[test]
fn basic() {
    let src="<!-- c calc:excel -->\n\n| A | B | C |\n| - | - | - |\n| **100** | 3 | <!-- c =A2*B2 --> |\n| 200 | 2 | <!-- c =SUM(A2:A3) --> |";
    let text = evaluate(src);
    assert_eq!(text, "<!-- c calc:excel -->\n\n| A       | B   | C                         |\n| ------- | --- | ------------------------- |\n| **100** | 3   | 300<!-- c =A2*B2 -->      |\n| 200     | 2   | 300<!-- c =SUM(A2:A3) --> |");
    assert_eq!(evaluate(&text), text);
}
#[test]
fn bare_and_no_reexecution() {
    let src = "| A | B |\n| - | - |\n| =1+2 | <!-- c =RAND() --> |";
    let text = evaluate(src);
    assert!(text.contains("@v:"), "{text}");
    assert_eq!(evaluate(&text), text);
    assert_eq!(view(&text).tables[0].rows[1][0].text, "=1+2");
}
#[test]
fn names() {
    let a = "<!-- c table_name:\"単価\" -->\n| 製品 | 価格 |\n| - | - |\n| りんご | 100 |\n";
    let b = "| A | B |\n| - | - |\n| 2 | <!-- c =A2*単価!B2 --> |";
    let text = evaluate(&format!("{a}\n{b}"));
    assert!(text.contains("200<!-- c ="), "{text}");
    let external = b.replace("単価!", "'[a.md]単価'!");
    let text = update(
        &external,
        GridAction::Recalculate { volatile: false },
        &[project_file("a.md".into(), "1".into(), a)],
    );
    assert!(text.contains("200<!-- c ="), "{text}");
    let missing = evaluate(&text);
    assert!(
        missing.contains("@stale") && missing.contains("200<!--"),
        "{missing}"
    );
    assert_eq!(view(&missing).links, vec!["a.md"]);
}
#[test]
fn spill() {
    let src = "| A | B |\n| - | - |\n| <!-- c =SEQUENCE(3,2) --> | |";
    let text = evaluate(src);
    let grid = &view(&text).tables[0];
    assert_eq!(grid.rows.len(), 4, "{text}");
    assert_eq!(grid.rows[3][1].text, "6");
    assert_eq!(grid.rows[3][1].spill.as_deref(), Some("A2"));
    assert_eq!(evaluate(&text), text);
    let conflict = evaluate(&src.replace(" | |", " | occupied |"));
    assert!(
        conflict.contains("#SPILL!") && conflict.contains("occupied"),
        "{conflict}"
    );
}
#[test]
fn untagged_formulas_and_pastes_use_the_same_mode_as_the_table_button() {
    let table = "| A | B |\n| - | - |\n| 2 | |";
    for (prefix, expected) in [
        ("", "excel"),
        ("<!-- c calc:google -->\n\n", "google"),
        (
            "<!-- c calc:google -->\n\n<!-- c table_calc:excel -->\n",
            "excel",
        ),
        (
            "<!-- c calc:excel -->\n\n<!-- c table_calc:google -->\n",
            "google",
        ),
    ] {
        let source = format!("{prefix}{table}");
        assert_eq!(view(&source).tables[0].mode.as_deref(), Some(expected));
        let pasted = update(
            &source,
            GridAction::Paste {
                at: GridAddress {
                    table: 0,
                    row: 1,
                    col: 1,
                },
                text: "=A2*3".into(),
                formula: true,
                source: None,
                mode: None,
            },
            &[],
        );
        let projected = view(&pasted);
        assert_eq!(projected.tables[0].mode.as_deref(), Some(expected));
        assert_eq!(projected.tables[0].rows[1][1].text, "6");
    }
}
#[test]
fn modes_and_precision() {
    let src="<!-- c calc:google -->\n\n<!-- c table_number_format:\"B2=group2\" -->\n| A | B | C | D |\n|---|---|---|---|\n| 1 | <!-- c =1234.567 --> | <!-- c =FILTER(A2:A4,A2:A4&#60;3,A2:A4>1) --> | <!-- c =ROUND(B2*1000,0) --> |\n| 2 | | | |\n| 3 | | | |";
    let text = evaluate(&src.replace("&#60;", "&lt;"));
    let g = &view(&text).tables[0];
    assert_eq!(g.rows[1][1].text, "1,234.57", "{text}");
    assert_eq!(g.rows[1][2].text, "2", "{text}");
    assert_eq!(g.rows[1][3].text, "1234567", "{text}");
}

#[test]
fn sheets_query() {
    let src="<!-- c calc:google -->\n\n| Name | Qty | Out |\n| - | - | - |\n| B | 3 | <!-- c =QUERY(A1:B4,\"select A, sum(B) where B > 1 group by A order by sum(B) desc\",1) --> |\n| A | 1 | |\n| B | 5 | |";
    let text = evaluate(src);
    let g = &view(&text).tables[0];
    assert_eq!(g.rows[2][2].text, "B", "{text}");
    assert_eq!(g.rows[2][3].text, "8");
}

#[test]
fn structural_changes_follow_print_widths_and_mixed_directives() {
    let src = "前書き\n\n<!-- c align:center ratio:3:20mm table_name:\"価格\" -->\n| A | B |\n| - | - |\n| 1 | 2 |";
    let change = |text: &str, op: &str, from: usize, to: usize| {
        update(
            text,
            GridAction::Axis {
                table: 0,
                rows: false,
                op: op.into(),
                from,
                to,
            },
            &[],
        )
    };
    let add = change(src, "before", 1, 1);
    assert!(
        add.contains("align:center ratio:3:1:20mm table_name:\"価格\""),
        "{add}"
    );
    let moved = change(&add, "move", 2, 0);
    assert!(moved.contains("ratio:20mm:3:1"));
    assert!(change(&moved, "delete", 2, 2).contains("ratio:20mm:3 "));
    let invalid = src.replace("3:20mm", "0:0");
    assert!(change(&invalid, "after", 0, 0).contains("ratio:0:0"));
    let t = &view(src).tables[0];
    assert_eq!(t.history_from, 5);
    assert_eq!(t.meta_from, t.from);
}

#[test]
fn saved_undo_repairs_lost_links_and_rechecks_edits() {
    use cerudew_sheets::workspace::Directory;
    let mut dir = Directory::default();
    let first = "<!-- c table_name:\"Items\" -->\n| ID | N |\n| - | - |\n| abc | 3 |\n| def | 7 |";
    let target =
        "| X | Y |\n| - | - |\n| 3<!-- c ='[a.md]Items'!B2 --> | 3<!-- c ='[a.md]Items'!B2 --> |";
    let report="<!-- c table_name:\"Report\" -->\n| N |\n| - |\n| 10<!-- c =SUM('[a.md]Items'!B2:B3) --> |";
    let watch = "| N |\n| - |\n| 10<!-- c ='[z.md]Report'!A2 --> |";
    for (path, txt) in [
        ("a.md", first),
        ("x.md", target),
        ("z.md", report),
        ("b.md", watch),
    ] {
        dir.observe(path.into(), "1".into(), txt.into(), None);
    }
    let mut change = command(
        first,
        GridAction::Axis {
            table: 0,
            rows: true,
            op: "delete".into(),
            from: 1,
            to: 1,
        },
        &[],
    )
    .unwrap();
    change.transforms[0].operation = Some("deletion".into());
    let after = patch_text(first, &change).unwrap();
    let up = dir
        .observe(
            "a.md".into(),
            "2".into(),
            after,
            Some(change.transforms.clone()),
        )
        .unwrap();
    let jobs = dir.plan(&[up]);
    assert_eq!(jobs.last().unwrap().path, "b.md");
    let retry = dir.plan_including(&[], &jobs.iter().rev().cloned().collect::<Vec<_>>());
    assert_eq!(retry, jobs);
    for job in &jobs {
        let write = dir.prepare(job, None).unwrap();
        if job.path == "x.md" {
            assert!(write.content.contains("=#REF!"));
        }
        if job.path == "z.md" {
            assert!(write.content.contains("7<!--"));
        }
        dir.observe(
            job.path.clone().into(),
            "2".into(),
            write.content,
            Some(vec![]),
        );
    }
    let mut inverse = change.transforms[0].clone();
    inverse.rows = vec![Some(0), Some(2)];
    inverse.undo = true;
    let up = dir
        .observe("a.md".into(), "3".into(), first.into(), Some(vec![inverse]))
        .unwrap();
    let undo = dir.plan(&[up]);
    assert_eq!(undo.len(), 3);
    for job in undo {
        let write = dir.prepare(&job, None).unwrap();
        match job.path.as_str() {
            "x.md" => {
                assert_eq!(write.content, target);
                let dirty = dir.source("x.md".as_ref()).unwrap().replacen(
                    "#REF!<!-- c =#REF! -->",
                    "6<!-- c =2*3 -->",
                    1,
                );
                let next = dir.prepare(&job, Some(&dirty)).unwrap();
                assert!(next.content.contains("6<!-- c =2*3 -->"));
                assert!(next.content.contains("3<!-- c ='[a.md]Items'!B2 -->"));
            }
            "z.md" => assert_eq!(write.content, report),
            "b.md" => assert_eq!(write.content, watch),
            _ => panic!("unrelated consumer"),
        }
        dir.observe(job.path.into(), "3".into(), write.content, Some(vec![]));
    }
}
#[test]
fn assigning_a_name_does_not_recalculate_a_saved_source() {
    let src = "| N |\n| - |\n| 99<!-- c ='[external.md]Prices'!A2 --> |";
    let named = cerudew_sheets::assign_name(src, 0, "金額".into()).unwrap();
    assert_eq!(named, format!("<!-- c table_name:\"金額\" -->\n{src}"));
    assert!(cerudew_sheets::assign_name(&named, 0, "変更".into()).is_err());
}

#[test]
fn cached_samples_recalculate_only_on_request_and_arrays_keep_numeric_values() {
    let source="| Start | Random | Sequence | Bound |\n| - | - | - | - |\n| 1 | <!-- c =A2+RAND() --> | <!-- c =RANDARRAY(2,1,10,20,TRUE) --> | <!-- c =RANDBETWEEN(-2,-2) --> |";
    let computed = evaluate(source);
    let grid = &view(&computed).tables[0].rows;
    assert_eq!(grid[1][3].text, "-2", "{computed}");
    assert_eq!(grid.len(), 3);
    for row in &grid[1..] {
        let n = row[2].text.parse::<i32>().unwrap();
        assert!((10..=20).contains(&n));
    }
    assert_eq!(evaluate(&computed), computed);
    let changed = evaluate(&computed.replacen("\n| 1 ", "\n| 3 ", 1));
    let next = &view(&changed).tables[0].rows;
    let delta = next[1][1].text.parse::<f64>().unwrap() - grid[1][1].text.parse::<f64>().unwrap();
    assert!((delta - 2.).abs() < 1e-7);
    assert_eq!(next[2][2].text, grid[2][2].text);
    let explicit = update(&computed, GridAction::Recalculate { volatile: true }, &[]);
    assert_ne!(explicit, computed);
}
#[test]
fn giant_ranges_and_parser_depth_return_cell_errors() {
    for expression in [
        "SUM(A1:XFD1048576)".to_owned(),
        "SEQUENCE(100000,20000)".to_owned(),
        format!("{}1{}", "(".repeat(5000), ")".repeat(5000)),
    ] {
        let src = format!(
            "| Output | valid |\n| - | - |\n| <!-- c ={expression} --> | <!-- c =13+29 --> |"
        );
        let computed = evaluate(&src);
        let row = &view(&computed).tables[0].rows[1];
        assert_eq!(row[0].text, "#NUM!");
        assert_eq!(row[1].text, "42");
    }
}
#[test]
fn multiple_conditions_and_numeric_format_hints() {
    let src="| ID | Value | Class | Total | Weight | Date |\n| - | - | - | - | - | - |\n| X | 2 | B | <!-- c =COUNTUNIQUEIFS(A2:A5,C2:C5,\"B\",B2:B5,\">1\") --> | <!-- c =AVERAGE.WEIGHTED(B2:B5,B2:B5) --> | <!-- c =TO_DATE(45292) --> |\n| Y | 1 | B | | | <!-- c =F2+1 --> |\n| X | 2 | B | | | |\n| Z | 5 | C | | | |";
    let text = evaluate(src);
    let t = &view(&text).tables[0];
    assert_eq!(t.rows[1][3].text, "1", "{text}");
    assert_eq!(t.rows[1][4].text, "3.4");
    assert_eq!(t.rows[1][5].text, "2024-01-01");
    assert_eq!(t.rows[2][5].text, "45293");
}

#[test]
fn markdown_formula_text_remains_literal_even_after_save_and_reload() {
    for value in [
        "Test\\",
        "**x** | _y_",
        "<tag>",
        " 値 ",
        "<!-- c =1+1 -->",
        "a--b",
        "A&B",
        "^",
        "<",
    ] {
        let input = format!("=\"{value}\"");
        let result = update(
            "<!-- c calc:google -->\n\n| Output |\n| - |\n| |",
            GridAction::Input {
                at: GridAddress {
                    table: 0,
                    row: 1,
                    col: 0,
                },
                value: input.clone(),
                formula: true,
                mode: None,
            },
            &[],
        );
        assert_eq!(evaluate(&result), result);
        let cell = &view(&result).tables[0].rows[1][0];
        assert_eq!(cell.input, input, "{result}");
        assert_eq!(cell.text, value, "{result}");
    }
}

#[test]
fn estimate_fixture_works_without_rewriting_and_updates_both_totals() {
    let original = include_str!("../../../markdown_test/inline-tables.md");
    assert_eq!(evaluate(original), original);
    let next = update(
        original,
        GridAction::Input {
            at: GridAddress {
                table: 0,
                row: 1,
                col: 1,
            },
            value: "3".into(),
            formula: false,
            mode: None,
        },
        &[],
    );
    let doc = view(&next);
    assert_eq!(doc.tables[0].rows[1][3].text, "360");
    assert_eq!(doc.tables[1].rows[1][0].text, "1,860");
    assert_eq!(doc.tables[1].rows[1][2].text, "2,046");
}

#[test]
fn copying_an_array_preserves_the_anchor_but_can_copy_values_by_themselves() {
    let before = evaluate("<!-- c calc:excel -->\n\n| A | B | C | D |\n| - | - | - | - |\n| <!-- c =SEQUENCE(2,2) --> | | | |");
    let raw = cerudew_sheets::copy(&before, 0, [1, 0, 2, 1], true).unwrap();
    assert_eq!(
        cerudew_sheets::copy(&before, 0, [1, 0, 2, 1], false).unwrap(),
        "1\t2\n3\t4"
    );
    assert_eq!(
        cerudew_sheets::copy(&before, 0, [2, 1, 2, 1], true).unwrap(),
        "4"
    );
    let dest = update(
        &before,
        GridAction::Paste {
            at: GridAddress {
                table: 0,
                row: 1,
                col: 2,
            },
            text: raw,
            source: Some(vec![[1, 0, 2, 1]]),
            formula: false,
            mode: None,
        },
        &[],
    );
    let grid = &view(&dest).tables[0].rows;
    assert_eq!(grid[1][2].text, "1", "{dest}");
    assert_eq!(grid[2][3].text, "4");
    assert_eq!(grid[2][3].spill.as_deref(), Some("C2"));
}

#[test]
fn bom_survives_first_calculation_and_quoted_metadata() {
    let src = "\u{feff}| A | B |\r\n| --- | --- |\r\n| 21 | |\r\n";
    let mode = Some("excel".into());
    let at = GridAddress {
        table: 0,
        row: 1,
        col: 1,
    };
    let text = update(
        src,
        GridAction::Input {
            at,
            value: "=A2*2".into(),
            formula: true,
            mode,
        },
        &[],
    );
    assert_eq!(text, "\u{feff}<!-- c table_name:\"表1\" table_calc:excel -->\r\n| A   | B                  |\r\n| --- | ------------------ |\r\n| 21  | 42<!-- c =A2*2 --> |\r\n");
    assert_eq!(view(&text).mode, None);
    assert_eq!(view(&text).tables[0].mode.as_deref(), Some("excel"));
    assert_eq!(view(src).tables[0].from, 1);
    let named = update(
        src,
        GridAction::Rename {
            table: 0,
            name: "単価表".into(),
        },
        &[],
    );
    assert!(
        named.starts_with("\u{feff}<!-- c table_name:\"単価表\" table_calc:excel -->\r\n| A"),
        "{named:?}"
    );
    assert_eq!(view(&named).tables[0].name, "単価表");
}

#[test]
fn parameters_are_local_to_the_edited_table_and_preserve_the_nearest_directive() {
    let prefix = "📊\n\n<!-- c table_name:\"表1\" -->\n|A|\n|-|\n\n";
    let header = "<!-- c calc:google -->\n\n";
    let params = "<!-- cerudew ratio:1:2 align:center -->";
    let bare = "| A | B |\n| --- | --- |\n| 1 | 2 |";
    let source = format!("{header}{prefix}{params}\n{bare}\n\n{bare}");
    let projected = view(&source);
    assert_eq!(
        projected.tables[1].parameter_end,
        Some(format!("{header}{prefix}{params}").encode_utf16().count())
    );
    assert_eq!(projected.tables[2].parameter_end, None);
    assert_eq!(evaluate(&source), source);
    let text = update(&source, GridAction::Parameters { table: 1 }, &[]);
    assert!(text.starts_with(&format!(
        "{header}{prefix}<!-- cerudew ratio:1:2 align:center table_name:\"表2\" table_calc:google -->\n"
    )), "{text}");
    assert_eq!(
        update(&text, GridAction::Parameters { table: 1 }, &[]),
        text
    );
    assert!(text.ends_with(&format!("\n\n{bare}")));
    assert_eq!(view(&text).tables[2].name, "表3");
}

#[test]
fn source_edits_inherit_the_document_mode_without_owning_its_directive() {
    let header = "<!-- c calc:google -->\n";
    let table = "| A |\n| --- |\n| 2 |";
    let source = format!("{header}{table}");
    assert_eq!(view(&source).tables[0].parameter_end, None);
    let after = update(
        &source,
        GridAction::Source {
            table: 0,
            before: table.replace('2', "1"),
            mode: None,
        },
        &[],
    );
    assert!(after.starts_with(&format!(
        "{header}<!-- c table_name:\"表1\" table_calc:google -->\n"
    )));
    assert_eq!(view(&after).tables[0].history_from, header.len());
}

#[test]
fn parameters_do_not_land_in_disabled_text() {
    let source = "<!-- c table_name:\"Total\" // preserve this -->\n| A |\n| --- |";
    let after = update(source, GridAction::Parameters { table: 0 }, &[]);
    assert!(after.contains("table_calc:excel // preserve this -->"));
    assert_eq!(
        update(&after, GridAction::Parameters { table: 0 }, &[]),
        after
    );
}

#[test]
fn text_format_uses_source_markdown_for_local_and_linked_inputs() {
    let src = "<!-- c calc:excel -->\n\n<!-- c table_name:\"元\" table_number_format:\"A2=text\" -->\n| A | B | C | D |\n|---|---|---|---|\n| **123** | **123** | <!-- c =LEN(A2) --> | <!-- c =LEN(B2) --> |";
    let text = evaluate(src);
    let cells = &view(&text).tables[0].rows[1];
    assert_eq!(cells[2].text, "7", "{text}");
    assert_eq!(cells[3].text, "3");
    let file = project_file("a.md".into(), "version".into(), &text);
    let linked = update(
        "| X |\n|---|\n| <!-- c =LEN('[a.md]元'!A2) --> |",
        GridAction::Recalculate { volatile: false },
        &[file],
    );
    assert_eq!(view(&linked).tables[0].rows[1][0].text, "7");
}

#[test]
fn column_formats_preserve_cell_overrides_and_can_be_reset() {
    let src = "| Amount |\n| - |\n| 3 |\n| 0.5268 |";
    let format = |source: &str, format: &str, columns: bool| {
        update(
            source,
            GridAction::Format {
                table: 0,
                format: format.to_string(),
                columns,
                rects: vec![if columns { [0, 0, 2, 0] } else { [2, 0, 2, 0] }],
            },
            &[],
        )
    };
    let percent = format(src, "percent1", false);
    let padded = format(&percent, "number2", true);
    let table = &view(&padded).tables[0];
    assert_eq!(table.rows[1][0].text, "3.00");
    assert_eq!(table.rows[1][0].input, "3");
    assert_eq!(table.rows[2][0].text, "52.7%");
    assert_eq!(table.rows[2][0].input, "0.5268");
    assert_eq!(evaluate(&padded), padded);
    let reset = format(&padded, "general", true);
    assert_eq!(view(&reset).tables[0].rows[1][0].text, "3");
    assert_eq!(view(&reset).tables[0].rows[2][0].text, "52.7%");
}
