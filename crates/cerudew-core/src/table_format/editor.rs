//! Automatic source alignment for editable documents. The Markdown parser
//! identifies real tables and their container prefixes. Only the pipe rows
//! are handed to the formatter, never the surrounding list, quote or notes.
use super::{
    format_table_lines, has_table_delimiter_pipe, line_range_intersects_table, table_cell_slices,
    visual_width, TableFormatLineRange, TableFormatOptions,
};
use crate::{render_markdown_preview::markdown_options, FormatChange};
use pulldown_cmark::{Event, Parser, Tag};
use std::ops::Range;

pub(crate) struct Table {
    pub(crate) first: usize,
    pub(crate) rows: Vec<Range<usize>>,
}

pub(crate) fn tables(source: &str) -> Vec<Table> {
    if !source.contains('|') || !source.contains('-') {
        return Vec::new();
    }
    let mut tables = Vec::new();
    let mut previous = 0;
    let mut line = 1;
    for (event, range) in Parser::new_ext(source, markdown_options()).into_offset_iter() {
        let Event::Start(Tag::Table(_)) = event else {
            continue;
        };
        line += source[previous..range.start]
            .bytes()
            .filter(|b| *b == b'\n')
            .count();
        previous = range.start;

        let rows = table_rows(source, range);
        if rows.len() >= 2 {
            tables.push(Table { first: line, rows });
        }
    }
    tables
}

pub(super) fn table_rows(source: &str, range: Range<usize>) -> Vec<Range<usize>> {
    // The parser starts after the header's container, including a list
    // marker on that line. The separator tells us how many quote markers
    // to retain on subsequent lines. A literal '>' in a cell is data.
    let mut rows = Vec::new();
    let mut start = range.start;
    let mut quotes = 0;
    for (index, raw) in source[range].split_inclusive('\n').enumerate() {
        let text = raw.trim_end_matches(['\r', '\n']);
        let mut body = text.trim_start_matches([' ', '\t']);
        if index == 1 {
            quotes = body
                .bytes()
                .take_while(|c| matches!(c, b'>' | b' ' | b'\t'))
                .filter(|c| *c == b'>')
                .count();
        }
        if index > 0 {
            for _ in 0..quotes {
                let Some(rest) = body.strip_prefix('>') else {
                    break;
                };
                body = rest.trim_start_matches([' ', '\t']);
            }
        }
        // CommonMark may treat following prose as a one-cell row.
        // Do not add pipes to unrelated text.
        if !has_table_delimiter_pipe(body) {
            break;
        }
        rows.push(start + text.len() - body.len()..start + text.len());
        start += raw.len();
    }
    rows
}

/// The editor never infers a new Markdown alignment. Unmarked columns
/// continue to inherit the table's or the document's alignment.
fn align(source: &str, tables: Vec<Table>, mut replace: impl FnMut(Range<usize>, String, bool)) {
    let options = TableFormatOptions {
        infer_numeric_alignment: false,
        ..Default::default()
    };
    let prefix = |at| source[..at].rsplit('\n').next().unwrap_or_default();
    for table in tables {
        let rows: Vec<_> = table.rows.iter().map(|r| &source[r.clone()]).collect();
        let column = visual_width(prefix(table.rows[0].start), &options);
        let Ok((formatted, _)) = format_table_lines(&rows, options, table.first, column) else {
            continue;
        };
        for (index, (mut range, mut text)) in table.rows.into_iter().zip(formatted).enumerate() {
            // Match the first pipe of the header, including the width of a
            // list marker on that line. Preserve the quote markers themselves.
            let indent = prefix(range.start);
            if index > 0 && visual_width(indent, &options) != column {
                let fixed = indent.trim_end_matches([' ', '\t']);
                let spaces = column.saturating_sub(visual_width(fixed, &options));
                range.start -= indent.len() - fixed.len();
                text.insert_str(0, &" ".repeat(spaces));
            }
            if source[range.clone()] != text {
                replace(range, text, index == 1);
            }
        }
    }
}

/// Align an isolated, edited table fragment. Never pass the whole editor buffer.
pub fn align_table_fragment(source: &str) -> Option<String> {
    let mut output = String::new();
    let mut offset = 0;
    align(source, tables(source), |range, text, _| {
        output.push_str(&source[offset..range.start]);
        output.push_str(&text);
        offset = range.end;
    });
    if offset == 0 {
        return None;
    }
    output.push_str(&source[offset..]);
    Some(output)
}

/// Only format tables touched by the supplied physical lines in the new buffer.
/// A row under construction can already be a valid Markdown table row.
/// Avoid filling it with generated pipes while the author is still adding cells.
pub fn sync_markdown_tables(
    source: &str,
    ranges: &[TableFormatLineRange],
    typing_at_end: bool,
) -> Vec<FormatChange> {
    if ranges.is_empty() {
        return Vec::new();
    }
    let mut parsed = tables(source);
    parsed.retain(|t| {
        let last = t.first + t.rows.len() - 1;
        ranges.iter().any(|&range| {
            if !line_range_intersects_table(range, t.first, last) {
                return false;
            }
            if !typing_at_end
                || range.start_line != range.end_line
                || range.start_line < t.first + 2
            {
                return true;
            }
            let row = &source[t.rows[range.start_line - t.first].clone()];
            let columns = table_cell_slices(&source[t.rows[0].clone()]).len();
            table_cell_slices(row).len() >= columns
                && (!super::has_leading_boundary_pipe(row)
                    || super::has_trailing_boundary_pipe(row))
        })
    });
    let mut changes = Vec::new();
    let mut byte = 0;
    let mut utf16 = 0;
    align(source, parsed, |range, text, separator| {
        row_changes(&source[range.clone()], &text, separator, |span, insert| {
            let start = range.start + span.start;
            let end = range.start + span.end;
            let from = utf16 + source[byte..start].encode_utf16().count();
            utf16 = from + source[start..end].encode_utf16().count();
            byte = end;
            changes.push(FormatChange {
                from,
                to: utf16,
                insert: insert.to_owned(),
            });
        });
    });
    changes
}

/// Diff around unchanged cells, preserving caret and ratio anchors during both
/// direct source edits and asynchronous formula recalculation.
pub(crate) fn row_changes(
    row: &str,
    text: &str,
    separator: bool,
    mut emit: impl FnMut(Range<usize>, &str),
) {
    if row == text {
        return;
    }
    let mut change = |before: Range<usize>, after: Range<usize>| {
        let old = &row[before.clone()];
        let new = &text[after];
        if old == new {
            return;
        }
        let prefix = old
            .chars()
            .zip(new.chars())
            .take_while(|(a, b)| a == b)
            .map(|(ch, _)| ch.len_utf8())
            .sum::<usize>();
        let suffix = old[prefix..]
            .chars()
            .rev()
            .zip(new[prefix..].chars().rev())
            .take_while(|(a, b)| a == b)
            .map(|(ch, _)| ch.len_utf8())
            .sum::<usize>();
        emit(
            before.start + prefix..before.end - suffix,
            &new[prefix..new.len() - suffix],
        );
    };
    // Keep cell contents outside the edits so existing selections and
    // the ratio synchronizer's column anchors stay attached to the text.
    let (mut left, mut right) = (0, 0);
    if !separator {
        for (old, new) in table_cell_slices(row)
            .into_iter()
            .zip(table_cell_slices(text))
        {
            if old.is_empty() {
                continue;
            }
            // Recalculation may change both sides of an authored formula
            // (the displayed value and @raw/@v caches). Keep the shared
            // comment outside the replacement so the editor can map the
            // caret and any active completion range through both changes.
            let (old, new) = if old == new {
                (old, new)
            } else {
                let Some((a, b)) = crate::sheets::Cell::formula_comment(old)
                    .zip(crate::sheets::Cell::formula_comment(new))
                    .filter(|(a, b)| a == b)
                else {
                    continue;
                };
                (a, b)
            };
            let a = old.as_ptr() as usize - row.as_ptr() as usize;
            let b = new.as_ptr() as usize - text.as_ptr() as usize;
            change(left..a, right..b);
            left = a + old.len();
            right = b + new.len();
        }
    }
    change(left..row.len(), right..text.len());
}

#[cfg(test)]
mod tests {
    use super::*;

    fn apply(source: &str, line: usize, typing_at_end: bool) -> String {
        let ranges = [TableFormatLineRange {
            start_line: line,
            end_line: line,
        }];
        let changes = sync_markdown_tables(source, &ranges, typing_at_end);
        let mut text: Vec<_> = source.encode_utf16().collect();
        for change in changes.into_iter().rev() {
            text.splice(change.from..change.to, change.insert.encode_utf16());
        }
        String::from_utf16(&text).unwrap()
    }

    #[test]
    fn insertion_aligns_only_edited_tables_and_keeps_unmarked_numbers_unmarked() {
        let first = "名前|数\n-|-\n山田|3";
        let second = "|a|b|c|\n|:-|:-:|-:|\n|1|2|3|";
        let a = "| 名前 | 数  |\n| ---- | --- |\n| 山田 | 3   |";
        let b = "| a    |   b   |    c |\n| :--- | :---: | ---: |\n| 1    |   2   |    3 |";
        let join =
            |x: &str, y: &str| format!("🙂\n<!-- c align:center ratio:3:2 -->\n{x}\n\n{y}\n");
        let source = join(first, second);
        let expected = join(a, b);
        assert_eq!(apply(&source, 8, true), join(first, b));
        assert_eq!(apply(&source, 8, false), join(first, b));
        assert_eq!(apply(&source, 9, true), join(first, b));
        assert_eq!(align_table_fragment(&source).unwrap(), expected);
        assert_eq!(align_table_fragment(&expected), None);
    }

    #[test]
    fn typing_a_partial_row_does_not_create_columns() {
        for row in ["|", "|x", "|x|", "|x|y", "x|"] {
            let text = format!("|A|B|\n|-|-|\n{row}");
            assert_eq!(apply(&text, 3, true), text);
        }
        assert_eq!(
            apply("|A|B|\n|-|-|\n|x|y|", 3, true),
            "| A   | B   |\n| --- | --- |\n| x   | y   |"
        );
    }

    #[test]
    fn symbols_use_the_same_japanese_grid_typing_at_end_and_cell_edit() {
        let source = "|記号|ID|\n|-|-|\n|●|1|\n|■|2|\n|♥|3|\n|ｶﾞ|4|";
        let expected = "| 記号 | ID  |\n| ---- | --- |\n| ●   | 1   |\n| ■   | 2   |\n| ♥    | 3   |\n| ｶﾞ   | 4   |";
        assert_eq!(align_table_fragment(source).as_deref(), Some(expected));
        assert_eq!(apply(source, 2, true), expected);
        assert_eq!(apply(source, 4, false), expected);
        assert_eq!(align_table_fragment(expected), None);
        assert_eq!(apply(expected, 4, false), expected);
    }

    #[test]
    fn preserve_containers_merge_markers_and_literal_pipes() {
        let source = "> 1. |X|B|\n>    |-|-|\n>    |a\\|b|<|\n>    |^|<|\n\n  |A|B|\n  |-|-|\n  |🙂|語|\n# Heading | prose";
        let expected = "> 1. | X    | B   |\n>    | ---- | --- |\n>    | a\\|b | <   |\n>    | ^    | <   |\n\n  | A   | B   |\n  | --- | --- |\n  | 🙂  | 語  |\n# Heading | prose";
        assert_eq!(align_table_fragment(source).unwrap(), expected);
        assert_eq!(
            apply(source, 2, true),
            format!(
                "{}\n\n{}",
                expected.split("\n\n").next().unwrap(),
                source.split("\n\n").last().unwrap()
            )
        );
        assert_eq!(align_table_fragment(expected), None);
    }

    #[test]
    fn embedded_tabs_use_line_tab_stops_and_retain_their_text() {
        for prefix in ["", "  ", "> "] {
            let source = ["|A|long header|", "|-|--:|", "|a\tb|x\ty|"]
                .map(|line| format!("{prefix}{line}"))
                .join("\n");
            let aligned = align_table_fragment(&source).unwrap();
            let pipes = |line: &str| {
                line.match_indices('|')
                    .map(|(at, _)| visual_width(&line[..at], &Default::default()))
                    .collect::<Vec<_>>()
            };
            let positions = pipes(aligned.lines().next().unwrap());
            assert!(
                aligned.lines().all(|line| pipes(line) == positions),
                "{aligned}"
            );
            assert!(aligned.contains("a\tb") && aligned.contains("x\ty"));
            assert_eq!(align_table_fragment(&aligned), None);
        }
    }

    #[test]
    fn uneven_indentation_and_unclosed_code_spans_are_stable_on_reopen() {
        let source = "  |A|B|\n |-|-|\n|1|`bad|\n\n> |Y|\n>  |-|\n>|1|";
        let expected = "  | A   | B    |\n  | --- | ---- |\n  | 1   | `bad |\n\n> | Y   |\n> | --- |\n> | 1   |";
        assert_eq!(align_table_fragment(source).unwrap(), expected);
        assert_eq!(
            apply(source, 2, true),
            format!(
                "{}\n\n{}",
                expected.split("\n\n").next().unwrap(),
                source.split("\n\n").last().unwrap()
            )
        );
        assert_eq!(align_table_fragment(expected), None);
    }

    #[test]
    fn literals_invalid_separators_and_non_table_lines_stay_unchanged() {
        let literal = "|A|B|\n|-|-|\n|1|2|";
        let protected = format!("~~~\n{literal}\n~~~\n\n    |a|b|\n    |-|-|\n\n<!--\n{literal}\n-->\n\n<pre>\n{literal}\n</pre>\n\nx|y\ntext|text");
        assert_eq!(align_table_fragment(&protected), None);
        let source = format!("{protected}\n\n{literal}\nordinary text");
        assert_eq!(apply(&source, 3, true), source);
        assert_eq!(
            align_table_fragment(&source).unwrap(),
            format!("{protected}\n\n| A   | B   |\n| --- | --- |\n| 1   | 2   |\nordinary text")
        );
    }
}
