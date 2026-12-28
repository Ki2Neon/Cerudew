//! Markdown is the durable workbook. Byte offsets are relative to the supplied
//! source. Adapters expose UTF-16 positions to editors only.
mod clipboard;
pub mod dependencies;
pub use clipboard::insert_table;
mod edit;
pub mod history;
mod merges;
pub use merges::Merges;
mod refs;
pub use edit::*;
pub use refs::*;

use crate::table_format::{editor::tables, table_cell_slices};
use pulldown_cmark::{Event, Parser, Tag, TagEnd};
use std::{
    collections::{BTreeMap, BTreeSet},
    ops::Range,
};

pub const MAX_CELLS: usize = 500_000;
pub const MAX_COLS: usize = 16_384;
pub const MAX_ROWS: usize = 1_048_576;

/// The application preference is used only when inserting a new table.
/// Existing Markdown resolves from table_calc, then calc, then Excel.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum TableCalc {
    #[default]
    Excel,
    Google,
}

impl TableCalc {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "excel" => Some(Self::Excel),
            "google" => Some(Self::Google),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Excel => "excel",
            Self::Google => "google",
        }
    }
}

/// Cell metadata requires a separating space, even while completing a formula.
pub fn cell_directive_body(body: &str) -> Option<&str> {
    crate::strip_directive_marker(body.trim_start())?
        .strip_prefix(' ')
        .map(str::trim_start)
}

pub fn cell_metadata(body: &str) -> bool {
    body.trim_start().starts_with(['=', '@'])
}

fn encode(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('|', "&#124;")
        .replace('\x60', "&#96;")
        .replace("--", "&#45;&#45;")
        .replace('<', "&lt;")
        .replace('\n', "&#10;")
        .replace('\r', "&#13;")
}
fn decode(s: &str) -> String {
    s.replace("&#124;", "|")
        .replace("&#96;", "\x60")
        .replace("&#45;", "-")
        .replace("&lt;", "<")
        .replace("&#10;", "\n")
        .replace("&#13;", "\r")
        .replace("&amp;", "&")
}
pub fn escape_value(s: &str) -> String {
    let mut result = String::new();
    for (n, ch) in s.char_indices() {
        match ch {
            ' ' if n == 0 || n + 1 == s.len() => result.push_str("&#32;"),
            '\n' => result.push_str("&#10;"),
            '\r' => result.push_str("&#13;"),
            '&' => result.push_str("&amp;"),
            '<' => result.push_str("&lt;"),
            '|' | '\\' | '*' | '_' | '[' | ']' | '\x60' | '^' | '~' => {
                result.push('\\');
                result.push(ch);
            }
            _ => result.push(ch),
        }
    }
    result
}
/// Preserve Markdown spans while protecting the enclosing row on cell input.
pub fn escape_input(s: &str) -> String {
    let mut out = String::new();
    let mut escaped = false;
    for ch in s.chars() {
        if ch == '|' && !escaped {
            out.push('\\')
        }
        match ch {
            '\r' => {}
            '\n' => out.push_str("&#10;"),
            _ => out.push(ch),
        }
        escaped = ch == '\\' && !escaped;
    }
    // Literal input cannot introduce hidden calculation directives on reload.
    out = out.replace("<!--", "&lt;!--");
    if escaped {
        out.push('\\');
    }
    if matches!(out.as_str(), "<" | "^") {
        out.insert(0, '\\');
    }
    out
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct Cell {
    /// Original Markdown, stripped of formula metadata.
    pub markdown: String,
    /// Formula includes the leading '='. Bare '=' in source remains text.
    pub formula: Option<String>,
    pub raw: Option<String>,
    pub spill: Option<String>,
    pub volatile: Vec<String>,
    pub stale: bool,
}

impl Cell {
    fn trailing_directive(content: &str) -> Option<(&str, &str)> {
        let (before, body) = content.strip_suffix("-->")?.rsplit_once("<!--")?;
        if before.bytes().rev().take_while(|b| *b == b'\\').count() % 2 == 1 {
            return None;
        }
        Some((before, cell_directive_body(body)?.trim_end()))
    }

    /// Original source slice, including the marker, whitespace and encoded entities.
    /// A derived value or trailing cache can change without editing this comment.
    pub(crate) fn formula_comment(text: &str) -> Option<&str> {
        let mut content = text.trim_end();
        while let Some((before, body)) = Self::trailing_directive(content) {
            if body.starts_with('=') {
                return Some(&content[before.len()..]);
            }
            if !body.starts_with('@') {
                break;
            }
            content = before.trim_end();
        }
        None
    }

    pub fn parse(text: &str) -> Self {
        let mut cell = Self::default();
        let mut content = text.trim();
        while let Some((before, body)) = Self::trailing_directive(content) {
            if body.starts_with('=') && cell.formula.is_none() {
                cell.formula = Some(decode(body));
            } else if body.starts_with('@') {
                for field in body.split_ascii_whitespace() {
                    if let Some(value) = field.strip_prefix("@raw:") {
                        cell.raw = Some(decode(value))
                    } else if let Some(value) = field.strip_prefix("@spill:") {
                        cell.spill = Some(value.to_string())
                    } else if let Some(value) = field.strip_prefix("@v:") {
                        cell.volatile.push(value.to_string())
                    } else if field == "@stale" {
                        cell.stale = true
                    } else {
                        return Self {
                            markdown: text.to_string(),
                            ..Default::default()
                        };
                    }
                }
            } else {
                break;
            }
            content = before.trim_end();
        }
        cell.markdown = content.to_string();
        cell
    }
    pub fn input(value: &str, formula: bool) -> Self {
        if formula && value.starts_with('=') {
            Self {
                formula: Some(value.to_string()),
                ..Default::default()
            }
        } else {
            Self {
                markdown: escape_input(
                    value
                        .strip_prefix("'=")
                        .map(|_| &value[1..])
                        .unwrap_or(value),
                ),
                ..Default::default()
            }
        }
    }
    pub fn source(&self) -> String {
        self.source_with_comment(None)
    }
    fn source_with_comment(&self, original: Option<&str>) -> String {
        let mut s = self.markdown.clone();
        if let Some(comment) = original {
            s.push_str(comment)
        } else if let Some(f) = &self.formula {
            s.push_str(&format!("<!-- c {} -->", encode(f)))
        }
        let mut info = Vec::new();
        if let Some(r) = &self.raw {
            info.push(format!("@raw:{}", encode(r)))
        }
        if let Some(r) = &self.spill {
            info.push(format!("@spill:{r}"))
        }
        for v in &self.volatile {
            info.push(format!("@v:{v}"))
        }
        if self.stale {
            info.push("@stale".into())
        }
        if !info.is_empty() {
            s.push_str(&format!("<!-- c {} -->", info.join(" ")))
        }
        s
    }
    pub fn empty(&self) -> bool {
        self.markdown.is_empty() && self.formula.is_none() && self.spill.is_none()
    }
    /// Text format preserves literal Markdown. Ordinary cells and already
    /// evaluated formulas pass their numeric or rendered plain value.
    pub fn value(&self, text: bool) -> String {
        if let Some(raw) = &self.raw {
            return raw.clone();
        }
        if text
            && self.formula.is_none()
            && self.spill.is_none()
            && !matches!(self.markdown.as_str(), "^" | "<")
        {
            return self.markdown.replace("\\|", "|");
        }
        self.plain()
    }
    pub fn plain(&self) -> String {
        if self.markdown == "^" || self.markdown == "<" {
            return String::new();
        }
        if !self
            .markdown
            .contains(['\\', '*', '_', '~', '[', '<', '&', '\x60'])
        {
            return self.markdown.clone();
        }
        self.spans().into_iter().map(|(_, t)| t).collect()
    }
    /// Marks: bold, italic, strike, code, link, underline. No user HTML in a grid.
    pub fn spans(&self) -> Vec<(u8, String)> {
        let mut out = Vec::new();
        let mut mask = 0;
        let src = format!("x {}", self.markdown);
        let mut first = true;
        for event in Parser::new_ext(&src, crate::render_markdown_preview::markdown_options()) {
            let (kind, text) = match event {
                Event::Start(Tag::Strong) => {
                    mask |= 1;
                    continue;
                }
                Event::End(TagEnd::Strong) => {
                    mask &= !1;
                    continue;
                }
                Event::Start(Tag::Emphasis) => {
                    mask |= 2;
                    continue;
                }
                Event::End(TagEnd::Emphasis) => {
                    mask &= !2;
                    continue;
                }
                Event::Start(Tag::Strikethrough) => {
                    mask |= 4;
                    continue;
                }
                Event::End(TagEnd::Strikethrough) => {
                    mask &= !4;
                    continue;
                }
                Event::Start(Tag::Link { .. }) => {
                    mask |= 16;
                    continue;
                }
                Event::End(TagEnd::Link) => {
                    mask &= !16;
                    continue;
                }
                Event::InlineHtml(t) if t.as_ref() == "<u>" => {
                    mask |= 32;
                    continue;
                }
                Event::InlineHtml(t) if t.as_ref() == "</u>" => {
                    mask &= !32;
                    continue;
                }
                Event::Text(t) => (mask, t.into_string()),
                Event::Code(t) => (mask | 8, t.into_string()),
                _ => continue,
            };
            let text = if first {
                first = false;
                text.strip_prefix("x ").unwrap_or(&text).to_string()
            } else {
                text
            };
            if !text.is_empty() {
                out.push((kind, text))
            }
        }
        out
    }
}
#[derive(Clone, Debug, Default)]
pub struct Sheet {
    pub range: Range<usize>,
    pub lines: Vec<Range<usize>>,
    pub fields: BTreeMap<String, Range<usize>>,
    /// Inline display hides only the sheet-only comments. History includes
    /// mixed table directives (e.g. a printed ratio alongside alignment).
    pub meta_start: usize,
    pub history_start: usize,
    /// Byte offset just after the nearest standalone table directive's closing delimiter.
    pub parameter_end: Option<usize>,
    pub ratio: Option<Vec<String>>,
    pub prefix: String,
    pub indent: String,
    pub name: String,
    pub named: bool,
    pub dialect: Option<String>,
    pub formats: BTreeMap<String, String>,
    pub rows: Vec<Vec<Cell>>,
    pub separator: Vec<String>,
}

fn source_start(s: &str) -> usize {
    if s.starts_with('\u{feff}') {
        '\u{feff}'.len_utf8()
    } else {
        0
    }
}
fn field_value(s: &str) -> String {
    s.trim().trim_matches(['"', '\'']).to_string()
}
pub fn valid_name(s: &str) -> bool {
    !s.trim().is_empty()
        && s.trim() == s
        && s.chars().count() <= 80
        && !s.contains(['|', '!', '[', ']', '"', '\\', '<', '>'])
        && !s.contains("--")
        && !s.chars().any(char::is_control)
}
fn fields_on_line(source: &str, line: Range<usize>) -> Option<BTreeMap<String, Range<usize>>> {
    let raw = source[line.clone()].trim_start_matches(['>', ' ', '\t']);
    let body = crate::render_markdown_preview::parse_cerudew_comment_body(raw)?;
    // A surrounding scope or a preset is not owned by the following sheet.
    if body.starts_with(['{', '}']) || body.starts_with("define:") {
        return None;
    }
    let offset = body.as_ptr() as usize - source.as_ptr() as usize;
    Some(
        crate::parse_cerudew_directive(body)
            .nodes
            .into_iter()
            .filter_map(|node| {
                let v = node.value?;
                Some((node.key, offset + v.start..offset + v.end))
            })
            .collect(),
    )
}
#[derive(Debug, Clone, Default)]
pub struct Workbook {
    pub dialect: Option<String>,
    pub tables: Vec<Sheet>,
}
impl Workbook {
    pub fn parse(source: &str) -> Self {
        let mut book = Self::default();
        if !source.contains('|') {
            return book;
        }
        // Keep a UTF-8 BOM outside every editable slice, including the first
        // table's metadata and any newly inserted document-level dialect.
        let offset = source_start(source);
        for (pos, line) in source[offset..]
            .split_inclusive('\n')
            .scan(offset, |start, s| {
                let p = *start;
                *start += s.len();
                Some((p, s))
            })
        {
            if line.trim().is_empty() {
                continue;
            }
            let Some(fields) = fields_on_line(source, pos..pos + line.trim_end().len()) else {
                break;
            };
            if let Some(v) = fields.get("calc") {
                book.dialect = Some(field_value(&source[v.clone()]));
            }
        }
        let mut names = BTreeSet::new();
        for table in tables(&source[offset..]) {
            let mut lines = table.rows;
            if offset != 0 {
                for line in &mut lines {
                    line.start += offset;
                    line.end += offset;
                }
            }
            let start = lines[0].start;
            let line_start = source[..start].rfind('\n').map_or(offset, |n| n + 1);
            let mut meta_start = line_start;
            let mut history_start = line_start;
            let mut parameter_end = None;
            let mut ratios = 0;
            let mut fields = BTreeMap::new();
            let mut pos = line_start;
            while pos > offset {
                let end = pos - 1;
                let before = source[..end].rfind('\n').map_or(offset, |n| n + 1);
                let Some(values) = fields_on_line(source, before..end) else {
                    break;
                };
                let sheet_only = !values.is_empty()
                    && values.keys().all(|k| {
                        matches!(
                            k.as_str(),
                            "table_name" | "table_calc" | "table_number_format"
                        )
                    });
                if values.contains_key("ratio") {
                    ratios += 1;
                }
                if values.keys().any(|key| {
                    key != "calc"
                        && crate::cerudew_param_schema::param_spec(key)
                            .is_some_and(|spec| spec.contexts.contains(&"table"))
                }) {
                    parameter_end
                        .get_or_insert_with(|| before + source[before..end].trim_end().len());
                    history_start = before;
                }
                if sheet_only && pos == meta_start {
                    meta_start = before;
                }
                for (key, value) in values {
                    fields.entry(key).or_insert(value);
                }
                pos = before;
            }
            let field = |key: &str| fields.get(key).map(|r| field_value(&source[r.clone()]));
            let name = field("table_name").unwrap_or_default();
            if !name.is_empty() {
                names.insert(name.to_lowercase());
            }
            let dialect = field("table_calc");
            let mut formats = BTreeMap::new();
            if let Some(spec) = field("table_number_format") {
                for pair in spec.split(',') {
                    if let Some((key, value)) = pair.split_once('=') {
                        formats.insert(key.to_uppercase(), value.to_string());
                    }
                }
            }
            let mut separator = table_cell_slices(&source[lines[1].clone()])
                .into_iter()
                .map(String::from)
                .collect::<Vec<_>>();
            let mut rows = lines
                .iter()
                .enumerate()
                .filter(|(i, _)| *i != 1)
                .map(|(_, r)| {
                    table_cell_slices(&source[r.clone()])
                        .into_iter()
                        .map(Cell::parse)
                        .collect::<Vec<_>>()
                })
                .collect::<Vec<_>>();
            let cols = rows
                .iter()
                .map(Vec::len)
                .max()
                .unwrap_or(0)
                .max(separator.len());
            if cols == 0 || cols > MAX_COLS || cols.saturating_mul(rows.len()) > MAX_CELLS {
                continue;
            }
            // Only a single, valid declaration owns the print widths. Do
            // not normalize or repair invalid or shadowed author directives.
            let ratio = field("ratio")
                .filter(|raw| {
                    ratios == 1
                        && crate::cerudew_ratio::Ratio::parse(raw).is_some_and(|r| r.len() == cols)
                })
                .map(|raw| raw.split([':', ',']).map(|s| s.trim().to_owned()).collect());
            separator.resize(cols, "---".to_string());
            for row in &mut rows {
                row.resize(cols, Cell::default())
            }
            let indent = source[..lines[1].start]
                .rsplit('\n')
                .next()
                .unwrap_or_default()
                .to_string();
            book.tables.push(Sheet {
                range: line_start..lines.last().unwrap().end,
                lines,
                fields,
                meta_start,
                history_start,
                parameter_end,
                ratio,
                prefix: source[line_start..start].to_string(),
                indent,
                named: !name.is_empty(),
                name,
                dialect,
                formats,
                rows,
                separator,
            });
        }
        let mut count = 1;
        for table in &mut book.tables {
            if !table.named {
                loop {
                    table.name = format!("表{count}");
                    count += 1;
                    if names.insert(table.name.to_lowercase()) {
                        break;
                    }
                }
            }
        }
        book
    }
    /// Reserve implicit names as well, so insertion never renumbers a displayed peer.
    pub fn next_table_name(&self) -> String {
        let names: BTreeSet<_> = self.tables.iter().map(|t| t.name.as_str()).collect();
        (1..)
            .map(|n| format!("表{n}"))
            .find(|s| !names.contains(s.as_str()))
            .unwrap()
    }
    pub fn sheet_index(&self, name: &str) -> Option<usize> {
        let mut matching = self
            .tables
            .iter()
            .enumerate()
            .filter(|(_, t)| t.named && t.name.to_lowercase() == name.to_lowercase());
        let (i, _) = matching.next()?;
        matching.next().is_none().then_some(i)
    }
}

impl Sheet {
    pub fn calculation_mode(&self, document: Option<&str>) -> TableCalc {
        self.dialect
            .as_deref()
            .or(document)
            .and_then(TableCalc::parse)
            .unwrap_or_default()
    }

    pub fn columns(&self) -> usize {
        self.separator.len()
    }
    pub fn format(&self, r: usize, c: usize) -> &str {
        self.formats
            .get(&address(r, c))
            .or_else(|| self.formats.get(&column(c)))
            .map_or("general", String::as_str)
    }
    pub fn grow(&mut self, height: usize, width: usize) -> Result<(), String> {
        let width = width.max(self.columns());
        let height = height.max(self.rows.len());
        if width > MAX_COLS || height > MAX_ROWS || width.saturating_mul(height) > MAX_CELLS {
            return Err("grid_limit".into());
        }
        if self.columns() != width {
            for row in &mut self.rows {
                row.resize(width, Cell::default());
            }
            self.separator.resize(width, "---".to_string());
            if let Some(widths) = &mut self.ratio {
                widths.resize(width, "1".into());
            }
        }
        self.rows
            .resize_with(height, || vec![Cell::default(); width]);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parse_and_patch_preserves_markup_and_line_endings() {
        let source="<!-- c calc:excel -->\r\n\r\n<!-- c table_name:\"明細\" table_calc:google table_number_format:\"B=number2\" -->\r\n| A | B |\r\n| --- | ---: |\r\n| **100** | 200<!-- c =A2*2 --> |\r\n後続\r\n\r\n~~~\r\n| A |\r\n| - |\r\n~~~";
        let before = Workbook::parse(source);
        assert_eq!(before.tables.len(), 1);
        assert_eq!(before.dialect.as_deref(), Some("excel"));
        let sheet = &before.tables[0];
        assert_eq!(sheet.dialect.as_deref(), Some("google"));
        assert_eq!(sheet.name, "明細");
        assert_eq!(sheet.format(1, 1), "number2");
        assert_eq!(sheet.rows[1][0].plain(), "100");
        assert!(before.patches(source, &before).is_empty());
        let mut after = before.clone();
        after.tables[0].rows[1][1].markdown = "300".to_string();
        assert_eq!(
            apply(source, &after.patches(source, &before)),
            source.replace("200", "300")
        );
    }
    #[test]
    fn literal_and_metadata_roundtrip() {
        let mut cell = Cell::input("=IF(A1<2,\"-->|\",\"--\")", true);
        cell.markdown = "42".to_string();
        cell.raw = Some("42.125".to_string());
        cell.volatile.push("0.5".to_string());
        cell.stale = true;
        let s = cell.source();
        assert!(!s.contains('|'));
        assert_eq!(Cell::parse(&s), cell);
        assert_eq!(Cell::parse("=A1").formula, None);
        assert_eq!(Cell::parse("[100](url)").plain(), "100");
        let html = crate::render_markdown_preview(&format!("| A |\n|---|\n| {s} |")).html;
        assert!(
            !html.contains("IF(") && html.contains("42") && html.contains("⚠"),
            "{html}"
        );
    }
    #[test]
    fn mapped_ranges_and_fills() {
        let mut w =
            Workbook::parse("| A | B |\n| - | - |\n| 3 | 6<!-- c =A2*$A$2 --> |\n| 4 | |\n| | |");
        let t = &mut w.tables[0];
        t.fill([1, 0, 2, 0], [1, 0, 3, 0], false).unwrap();
        assert_eq!(t.rows[3][0].plain(), "5");
        t.fill([1, 1, 1, 1], [1, 1, 3, 1], false).unwrap();
        assert_eq!(t.rows[3][1].formula.as_deref(), Some("=A4*$A$2"));
        let tr = t.reorder(true, 1, 2, "move").unwrap();
        w.transform(0, &tr);
        assert_eq!(w.tables[0].rows[3][1].formula.as_deref(), Some("=A4*$A$3"));
    }
}

/// Raw cell intervals in source order, for selection mapping across display modes.
pub fn cell_ranges(source: &str, line: Range<usize>) -> Vec<Range<usize>> {
    table_cell_slices(&source[line])
        .iter()
        .map(|s| {
            let i = s.as_ptr() as usize - source.as_ptr() as usize;
            i..i + s.len()
        })
        .collect()
}

/// Path spans refer to the original Markdown bytes. Only actual formula
/// comments count, so quoted strings and examples in code are untouched.
pub fn file_links(source: &str) -> Vec<(usize, usize, String)> {
    let mut links = vec![];
    for sheet in Workbook::parse(source).tables {
        for (r, row) in sheet.rows.iter().enumerate() {
            let range = sheet.lines[r + usize::from(r > 0)].clone();
            for (cell, part) in row.iter().zip(table_cell_slices(&source[range])) {
                if cell.formula.is_none() {
                    continue;
                }
                for body in part
                    .split("<!--")
                    .skip(1)
                    .filter_map(|raw| raw.split_once("-->").map(|(b, _)| b.trim()))
                {
                    let Some(body) = cell_directive_body(body) else {
                        continue;
                    };
                    if !body.starts_with('=') {
                        continue;
                    }
                    for (span, reference) in references(body) {
                        let Some(path) = reference.file else {
                            continue;
                        };
                        let Some(raw) = body[span]
                            .strip_prefix("'[")
                            .and_then(|s| s.split_once(']'))
                            .map(|p| p.0)
                        else {
                            continue;
                        };
                        let start = raw.as_ptr() as usize - source.as_ptr() as usize;
                        links.push((start, start + raw.len(), decode(&path)));
                    }
                }
            }
        }
    }
    links
}
pub fn formula_path(path: &str) -> String {
    encode(
        &path
            .replace('%', "%25")
            .replace(']', "%5D")
            .replace('[', "%5B")
            .replace('\'', "''"),
    )
}
#[test]
fn formula_file_move_uses_markdown_offsets() {
    use crate::file_workspace::*;
    use std::path::{Path, PathBuf};
    let source="| A |\r\n|---|\r\n| 3<!-- c ='[a.md]明細'!B2+LEN(\"'[a.md]表'!A3\") --> |\r\n\r\n[項目](a.md)\r\n";
    let links = index_relative_links(source);
    assert_eq!(links.len(), 2);
    let moves = [(
        PathBuf::from("project/a.md"),
        PathBuf::from("project/価格 & O'Keefe [a].md"),
    )];
    let edits = link_edits(Path::new("project/b.md"), &links, &moves).unwrap();
    let text = apply_link_edits(source, &edits);
    assert!(
        text.contains("[価格 &amp; O''Keefe %5Ba%5D.md]明細"),
        "{text}"
    );
    assert!(text.contains("LEN(\"'[a.md]表'!A3\")"));
    assert!(text.contains("(価格%20%26%20O'Keefe%20%5Ba%5D.md)"));
    assert_eq!(index_relative_links(&text)[0].path, "価格 & O'Keefe [a].md");
}
