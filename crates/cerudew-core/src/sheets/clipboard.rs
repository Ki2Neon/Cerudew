//! A whole table is an independent Markdown block. Its source never needs
//! to leave the application to support a paste into another document.
use super::*;
use crate::table_format::align_table_fragment;

impl Sheet {
    /// Keep the sheet's own attributes, excluding surrounding list/quote
    /// markers, document defaults and unrelated comments.
    pub fn clipboard_source(&self, source: &str) -> String {
        let mut fields = self
            .fields
            .iter()
            .filter(|(key, _)| {
                key.as_str() != "calc"
                    && crate::cerudew_param_schema::param_spec(key)
                        .is_some_and(|spec| spec.contexts.contains(&"table"))
            })
            .collect::<Vec<_>>();
        fields.sort_by_key(|(_, range)| range.start);
        let mut result = String::new();
        if !fields.is_empty() {
            result.push_str("<!-- c");
            for (key, range) in fields {
                result.push(' ');
                result.push_str(key);
                result.push(':');
                result.push_str(&source[range.clone()]);
            }
            result.push_str(" -->\n");
        }
        for (i, line) in self.lines.iter().enumerate() {
            if i > 0 {
                result.push('\n');
            }
            result.push_str(&source[line.clone()]);
        }
        result
    }
}

fn byte_at(text: &str, mut utf16: usize) -> Option<usize> {
    for (at, ch) in text.char_indices() {
        if utf16 == 0 {
            return Some(at);
        }
        utf16 = utf16.checked_sub(ch.len_utf16())?;
    }
    (utf16 == 0).then_some(text.len())
}

fn unique_name(name: &str, names: &BTreeSet<String>) -> String {
    let mut n = 2;
    loop {
        let suffix = format!("_{n}");
        let stem = name.chars().take(80 - suffix.len()).collect::<String>();
        let next = stem + &suffix;
        if !names.contains(&next.to_lowercase()) {
            return next;
        }
        n += 1;
    }
}

/// Build one replacement for a UTF-16 selection in the editor's LF buffer.
/// None means that the destination is literal text or an existing cell:
/// let its normal paste handler consume the tab-separated values.
pub fn insert_table(
    source: &str,
    from: usize,
    to: usize,
    table: &str,
    mode: &str,
) -> Option<String> {
    let start = byte_at(source, from)?;
    let end = start + byte_at(&source[start..], to.checked_sub(from)?)?;
    let (left, right) = (&source[..start], &source[end..]);
    let target = Workbook::parse(source);
    let mut names = BTreeSet::new();
    for t in &target.tables {
        if start <= t.meta_start && end >= t.range.end {
            continue;
        }
        if start < t.range.end && end > t.meta_start {
            return None;
        }
        names.insert(t.name.to_lowercase());
    }
    let original = Workbook::parse(table);
    let [sheet] = original.tables.as_slice() else {
        return None;
    };
    let mut copy = original.clone();
    if sheet.named && names.contains(&sheet.name.to_lowercase()) {
        // Transform the isolated sheet, never the destination workbook.
        copy.transform(
            0,
            &Transform {
                renamed: Some(unique_name(&sheet.name, &names)),
                ..Default::default()
            },
        );
    }
    let destination_mode = target
        .dialect
        .as_deref()
        .and_then(TableCalc::parse)
        .unwrap_or_default();
    if sheet.dialect.is_none() && TableCalc::parse(mode)? != destination_mode {
        copy.tables[0].dialect = Some(mode.to_string());
    }
    let block = apply(table, &copy.patches(table, &original));
    let block = align_table_fragment(&block).unwrap_or(block);
    let before = if left.is_empty() || left.ends_with("\n\n") {
        ""
    } else if left.ends_with('\n') {
        "\n"
    } else {
        "\n\n"
    };
    let after = if right.is_empty() || right.starts_with("\n\n") {
        ""
    } else if right.starts_with('\n') {
        "\n"
    } else {
        "\n\n"
    };
    let insert = format!("{before}{block}{after}");
    // Check the final Markdown context, including fenced examples and HTML.
    let expected_end = start + before.len() + block.len();
    let destination = format!("{left}{insert}{right}");
    Workbook::parse(&destination)
        .tables
        .iter()
        .any(|t| t.range.start >= start && t.range.end == expected_end)
        .then_some(insert)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_prose_rewrite_only_local_self_references_and_keep_settings() {
        let input = "<!-- c calc:google -->\n<!-- c align:center ratio:2:3 table_cell_padding_x:3mm -->\n<!-- c table_name:\"Items\" table_number_format:\"A=group2\" -->\n| A | B |\n| - | -: |\n| 2 | 6<!-- c =Items!A2+'[x.md]Items'!A2+Other!A2 --> |";
        let fragment = Workbook::parse(input).tables[0].clipboard_source(input);
        assert!(!fragment.contains(" calc:"));
        let dest = "🌿前置換後\n\n<!-- c table_name:\"items\" -->\n|X|\n|-|\n\n<!-- c table_name:\"Items_2\" -->\n|Y|\n|-|";
        let inserted = insert_table(dest, 3, 5, &fragment, "google").unwrap();
        assert!(inserted.starts_with("\n\n<!-- c"));
        assert!(inserted.ends_with("\n\n"));
        assert!(inserted.contains("table_calc:google"));
        assert!(inserted.contains("align:center ratio:2:3 table_cell_padding_x:3mm"));
        assert!(inserted.contains("table_number_format:\"A=group2\""));
        assert!(inserted.contains("table_name:\"Items_3\""));
        assert!(
            inserted.contains("=Items_3!A2+'[x.md]Items'!A2+Other!A2"),
            "{inserted}"
        );
        assert!(align_table_fragment(&inserted).is_none());
        assert!(insert_table(dest, 1, 1, &fragment, "google").is_none());
    }

    #[test]
    fn plain_markdown_paste_respects_block_boundaries_and_literals() {
        let table = "|A|B|\n|-|-|\n|x\\|y|<|\n|^|<|";
        let result = insert_table("", 0, 0, table, "excel").unwrap();
        assert!(result.starts_with("| A "));
        assert!(result.ends_with('|'));
        assert!(result.contains("x\\|y"));
        assert_eq!(
            insert_table("a\n\n\n\nb", 3, 3, table, "excel").unwrap(),
            result
        );
        assert!(insert_table("~~~\n\n~~~", 4, 4, table, "excel").is_none());
        assert!(insert_table(table, 2, 2, table, "excel").is_none());
        assert_eq!(
            insert_table(table, 0, 0, table, "excel").unwrap(),
            format!("{result}\n\n")
        );
    }
}
