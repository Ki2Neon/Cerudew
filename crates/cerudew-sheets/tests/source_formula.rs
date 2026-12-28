use cerudew_contract::sheets::{GridAction, GridResult};
use cerudew_sheets::{command, patch_text, view};

/// CodeMirror remaps selections and open completions only across untouched text.
fn check_anchor(source: &str, result: &GridResult, comment: &str) -> String {
    let text = patch_text(source, result).unwrap();
    let start = source[..source.find(comment).unwrap()]
        .encode_utf16()
        .count();
    let end = start + comment.encode_utf16().count();
    let mut mapped = start;
    for patch in &result.patches {
        assert!(
            patch.to <= start || patch.from >= end,
            "patch {}..{} covers {comment} at {start}..{end}",
            patch.from,
            patch.to,
        );
        if patch.to <= start {
            mapped = mapped + patch.insert.encode_utf16().count() - (patch.to - patch.from);
        }
    }
    assert_eq!(
        text[..text.find(comment).unwrap()].encode_utf16().count(),
        mapped
    );
    text
}

#[test]
fn an_empty_formula_does_not_abort_the_workbook_or_erase_the_equals_sign() {
    let src = "| A | B | C |\n|-|-|-|\n| 42<!-- c = --> | 0<!-- c =SUM(2,3) --> | = |";
    let result = command(src, GridAction::Recalculate { volatile: false }, &[]).unwrap();
    let text = check_anchor(src, &result, "<!-- c = -->");
    let table = &view(&text).tables[0];
    assert_eq!(table.rows[1][0].text, "#ERROR!");
    assert_eq!(table.rows[1][1].text, "5");
    assert_eq!(table.rows[1][2].text, "=");
    assert!(!table.rows[1][2].formula);
}

#[test]
fn equal_width_error_preserves_the_function_being_typed() {
    let src = "📋\n\n<!-- c table_calc:excel -->\n| A      | B                        |\n| ------ | ------------------------ |\n| 123456 | 123456<!-- c =SU(A2) --> |";
    let result = command(
        src,
        GridAction::Source {
            table: 0,
            before: src.replace("SU(", "SUM("),
            mode: None,
        },
        &[],
    )
    .unwrap();
    let text = check_anchor(src, &result, "<!-- c =SU(A2) -->");
    assert!(text.contains("#NAME?<!-- c =SU(A2) -->"), "{text}");
}

#[test]
fn refresh_splits_values_and_raw_metadata_around_authored_comments() {
    let first = "<!-- cerudew   =SIN(A2)   -->";
    let next = "<!-- c =IF(A2&lt;3,1,0) -->";
    let src = format!("| A | B | C |\n|-|-|-|\n|1|9{first}|0{next}<!-- c @raw:0.001 -->|");
    let result = command(&src, GridAction::Recalculate { volatile: false }, &[]).unwrap();
    let text = check_anchor(&src, &result, first);
    check_anchor(&src, &result, next);
    assert!(text.contains(&format!("{first}<!-- c @raw:")), "{text}");
    assert!(text.contains(&format!("1{next}")), "{text}");
    assert!(!text.contains("@raw:0.001"), "{text}");
}

#[test]
fn spill_growth_keeps_the_formula_at_its_original_row_and_column() {
    let formula = "<!-- cerudew  =SEQUENCE(3,2) -->";
    let src = format!("| A |\n| - |\n| {formula} |");
    let result = command(&src, GridAction::Recalculate { volatile: false }, &[]).unwrap();
    let text = check_anchor(&src, &result, formula);
    let table = &view(&text).tables[0];
    assert_eq!(table.rows[1][0].text, "1");
    assert_eq!(table.rows[3][1].text, "6");
}

#[test]
fn quoted_rows_without_boundary_pipes_retain_formula_positions() {
    let formula = "<!-- c =SIN(A2) -->";
    let src = format!("> A | B\n> - | -\n> 1 | 0{formula}");
    let result = command(&src, GridAction::Recalculate { volatile: false }, &[]).unwrap();
    let text = check_anchor(&src, &result, formula);
    assert!(text.contains(&format!("{formula}<!-- c @raw:")), "{text}");
}
