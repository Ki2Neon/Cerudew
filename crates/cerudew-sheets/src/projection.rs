use super::*;
use std::collections::BTreeSet;

pub fn view(source: &str) -> GridView {
    let book = Workbook::parse(source);
    let mut files = BTreeSet::new();
    let (mut byte, mut count) = (0, 0);
    let mut utf = |pos: usize| {
        count += source[byte..pos].encode_utf16().count();
        byte = pos;
        count
    };
    let mut tables = vec![];
    for t in book.tables {
        let history_from = utf(t.history_start);
        let meta_from = utf(t.meta_start);
        let from = utf(t.range.start);
        let parameter_end = t
            .parameter_end
            .map(|end| from - source[end..t.range.start].encode_utf16().count());
        let mut rows: Vec<Vec<GridCell>> = vec![];
        let merges = t.merges();
        for (r, row) in t.rows.iter().enumerate() {
            let line = &t.lines[r + usize::from(r > 0)];
            let parts = cell_ranges(source, line.clone());
            rows.push(vec![]);
            for (c, cell) in row.iter().enumerate() {
                let range = parts.get(c).cloned().unwrap_or(line.end..line.end);
                let (y, x) = merges.owner(r, c);
                let owner = ((r, c) != (y, x)).then_some((y, x));
                if owner.is_some() {
                    let anchor = &mut rows[y][x];
                    anchor.height = anchor.height.max(r - y + 1);
                    anchor.width = anchor.width.max(c - x + 1);
                }
                if let Some(f) = &cell.formula {
                    for (_, reference) in references(f) {
                        if let Some(path) = reference.file {
                            files.insert(path);
                        }
                    }
                }
                let spans = if cell.markdown.contains(['*', '_', '~', '[', '<', '\x60']) {
                    cell.spans()
                } else {
                    vec![]
                };
                rows[r].push(GridCell {
                    text: if owner.is_none() && matches!(cell.markdown.as_str(), "<" | "^") {
                        cell.markdown.clone()
                    } else {
                        cell.plain()
                    },
                    input: cell
                        .formula
                        .clone()
                        .or_else(|| cell.raw.clone())
                        .unwrap_or_else(|| cell.markdown.replace("\\|", "|")),
                    from: utf(range.start),
                    to: utf(range.end),
                    spans,
                    format: t.format(r, c).to_string(),
                    spill: cell.spill.clone(),
                    formula: cell.formula.is_some(),
                    stale: cell.stale,
                    owner,
                    height: 1,
                    width: 1,
                });
            }
        }
        let mode = t.calculation_mode(book.dialect.as_deref());
        tables.push(GridTable {
            columns: (0..t.columns()).map(column).collect(),
            from,
            to: utf(t.range.end),
            meta_from,
            history_from,
            parameter_end,
            name: t.name,
            named: t.named,
            mode: Some(mode.as_str().to_owned()),
            alignments: t
                .separator
                .iter()
                .map(|v| {
                    if v.ends_with(':') {
                        if v.starts_with(':') {
                            "center"
                        } else {
                            "right"
                        }
                    } else {
                        "left"
                    }
                    .to_string()
                })
                .collect(),
            rows,
        });
    }
    GridView {
        tables,
        mode: book.dialect,
        links: files.into_iter().collect(),
    }
}
pub fn project_file(path: String, version: String, source: &str) -> GridFile {
    let tables = Workbook::parse(source)
        .tables
        .into_iter()
        .map(|s| {
            let stale = s.rows.iter().flatten().any(|c| c.stale);
            let rows = s
                .rows
                .iter()
                .enumerate()
                .map(|(r, row)| {
                    row.iter()
                        .enumerate()
                        .map(|(c, cell)| {
                            let force = s.format(r, c) == "text";
                            let text = cell.value(force);
                            if force && !text.is_empty() {
                                format!("'{text}")
                            } else {
                                text
                            }
                        })
                        .collect()
                })
                .collect();
            GridLinkedTable {
                name: s.name,
                named: s.named,
                rows,
                stale,
            }
        })
        .collect();
    GridFile {
        path,
        version,
        tables,
    }
}
pub fn copy(source: &str, sheet: usize, rect: Rect, raw: bool) -> Result<String, String> {
    let w = Workbook::parse(source);
    let t = w.tables.get(sheet).ok_or("missing_table")?;
    copy_range(t, rect, raw)
}

fn copy_range(t: &Sheet, rect: Rect, raw: bool) -> Result<String, String> {
    t.validate_rect(rect)?;
    let [a, b, c, d] = rect;
    Ok(t.rows[a..=c]
        .iter()
        .map(|row| {
            row[b..=d]
                .iter()
                .map(|cell| {
                    if !raw {
                        let text = cell.plain();
                        return if text.contains(['\t', '\r', '\n']) || text.starts_with('"') {
                            format!("\"{}\"", text.replace('"', "\"\""))
                        } else {
                            text
                        };
                    }
                    if let Some(origin) = cell.spill.as_deref() {
                        // An included anchor will regenerate these cells. A
                        // child copied on its own is a literal value.
                        if cell_index(origin)
                            .is_some_and(|(y, x)| (a..=c).contains(&y) && (b..=d).contains(&x))
                        {
                            return String::new();
                        }
                        return escape_value(&cell.plain());
                    }
                    cell.source().replace('\t', "&#9;")
                })
                .collect::<Vec<_>>()
                .join("\t")
        })
        .collect::<Vec<_>>()
        .join("\n"))
}

pub fn copy_selection(
    source: &str,
    index: usize,
    rects: Vec<Rect>,
    token: String,
) -> Result<GridClipboard, String> {
    let book = Workbook::parse(source);
    let t = book.tables.get(index).ok_or("missing_table")?;
    let ranges = |raw| -> Result<String, String> {
        Ok(rects
            .iter()
            .map(|&rect| copy_range(t, rect, raw))
            .collect::<Result<Vec<_>, _>>()?
            .join("\n"))
    };
    let whole = rects.as_slice() == [[0, 0, t.rows.len() - 1, t.columns() - 1]];
    Ok(GridClipboard {
        token,
        plain: ranges(false)?,
        raw: ranges(true)?,
        table: whole.then(|| t.clipboard_source(source)),
        mode: t
            .calculation_mode(book.dialect.as_deref())
            .as_str()
            .to_string(),
        rects,
    })
}
pub fn range_label(file: Option<&str>, name: Option<&str>, [a, b, c, d]: Rect) -> String {
    let prefix = name.map(|s| sheet_prefix(file, s)).unwrap_or_default();
    let start = address(a, b);
    if (a, b) == (c, d) {
        format!("{prefix}{start}")
    } else {
        format!("{prefix}{start}:{}", address(c, d))
    }
}
pub fn ranges(formula: &str, rows: usize, columns: usize) -> Vec<GridReference> {
    references(formula)
        .into_iter()
        .map(|(_, r)| GridReference {
            rect: r.bounds(rows, columns),
            file: r.file,
            table: r.sheet,
        })
        .collect()
}
