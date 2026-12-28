//! A1 token spans used for both spreadsheet edits and filesystem renames.
//! A quoted formula literal is opaque, even when it contains valid cell addresses.
use super::{MAX_COLS, MAX_ROWS};
use std::ops::Range;

pub fn column(mut c: usize) -> String {
    let mut s = String::new();
    loop {
        s.insert(0, (b'A' + (c % 26) as u8) as char);
        if c < 26 {
            break;
        }
        c = c / 26 - 1;
    }
    s
}
pub fn address(r: usize, c: usize) -> String {
    format!("{}{}", column(c), r + 1)
}
pub fn col_number(s: &str) -> Option<usize> {
    if s.is_empty() || s.len() > 3 || !s.bytes().all(|b| b.is_ascii_alphabetic()) {
        return None;
    }
    let value = s.bytes().fold(0usize, |n, b| {
        n * 26 + (b.to_ascii_uppercase() - b'A' + 1) as usize
    });
    (value <= MAX_COLS).then_some(value - 1)
}
pub fn cell_index(s: &str) -> Option<(usize, usize)> {
    let mut i = 0;
    let p = point(s, &mut i)?;
    if i != s.len() {
        return None;
    }
    Some((p.row?, p.col?))
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Point {
    pub row: Option<usize>,
    pub col: Option<usize>,
    pub abs_row: bool,
    pub abs_col: bool,
}
fn point(s: &str, i: &mut usize) -> Option<Point> {
    let start = *i;
    let b = s.as_bytes();
    let first = b.get(*i) == Some(&b'$');
    if first {
        *i += 1;
    }
    let a = *i;
    while b.get(*i).is_some_and(u8::is_ascii_alphabetic) {
        *i += 1;
    }
    let col = if a == *i {
        None
    } else {
        Some(col_number(&s[a..*i])?)
    };
    let abs_row = if col.is_none() {
        first
    } else if b.get(*i) == Some(&b'$') {
        *i += 1;
        true
    } else {
        false
    };
    let d = *i;
    while b.get(*i).is_some_and(u8::is_ascii_digit) {
        *i += 1;
    }
    let row = if d == *i {
        if abs_row {
            return None;
        }
        None
    } else {
        Some(s[d..*i].parse::<usize>().ok()?.checked_sub(1)?)
    };
    if (row.is_none() && col.is_none()) || row.is_some_and(|n| n >= MAX_ROWS) || *i == start {
        return None;
    }
    Some(Point {
        row,
        col,
        abs_row,
        abs_col: col.is_some() && first,
    })
}

impl Point {
    pub fn label(&self) -> String {
        let mut s = String::new();
        if let Some(c) = self.col {
            if self.abs_col {
                s.push('$')
            }
            s.push_str(&column(c));
        }
        if let Some(r) = self.row {
            if self.abs_row {
                s.push('$')
            }
            s.push_str(&(r + 1).to_string());
        }
        s
    }
    fn shift(&mut self, dy: isize, dx: isize) -> Option<()> {
        if !self.abs_row {
            if let Some(n) = self.row {
                self.row = Some(n.checked_add_signed(dy).filter(|&r| r < MAX_ROWS)?);
            }
        }
        if !self.abs_col {
            if let Some(n) = self.col {
                self.col = Some(n.checked_add_signed(dx).filter(|&c| c < MAX_COLS)?);
            }
        }
        Some(())
    }
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Reference {
    pub file: Option<String>,
    pub sheet: Option<String>,
    pub first: Point,
    pub last: Option<Point>,
}
pub fn sheet_prefix(file: Option<&str>, name: &str) -> String {
    let label = file.map_or_else(
        || name.to_string(),
        |s| {
            format!(
                "[{}]{name}",
                s.replace('%', "%25")
                    .replace(']', "%5D")
                    .replace('[', "%5B")
            )
        },
    );
    if file.is_none()
        && name.chars().all(|ch| ch.is_alphanumeric() || ch == '_')
        && !name.starts_with(|c: char| c.is_ascii_digit())
        && cell_index(name).is_none()
    {
        format!("{label}!")
    } else {
        format!("'{}'!", label.replace('\'', "''"))
    }
}
impl Reference {
    pub fn label(&self) -> String {
        let mut name = self
            .sheet
            .as_deref()
            .map(|n| sheet_prefix(self.file.as_deref(), n))
            .unwrap_or_default();
        name.push_str(&self.first.label());
        if let Some(end) = &self.last {
            name.push(':');
            name.push_str(&end.label());
        }
        name
    }
    pub fn bounds(&self, rows: usize, cols: usize) -> [usize; 4] {
        let end = self.last.as_ref().unwrap_or(&self.first);
        let (r, c) = (self.first.row.unwrap_or(0), self.first.col.unwrap_or(0));
        let (b, d) = (
            end.row.unwrap_or(rows.saturating_sub(1)),
            end.col.unwrap_or(cols.saturating_sub(1)),
        );
        [r.min(b), c.min(d), r.max(b), c.max(d)]
    }
}

fn word(ch: char) -> bool {
    ch.is_alphanumeric() || matches!(ch, '_' | '.')
}
fn reference_at(text: &str) -> Option<(usize, Reference)> {
    let mut i = 0;
    let mut sheet = None;
    let mut file = None;
    if text.starts_with('\'') {
        let mut s = String::new();
        i = 1;
        loop {
            let pos = text[i..].find('\'')? + i;
            s.push_str(&text[i..pos]);
            i = pos + 1;
            if text[i..].starts_with('\'') {
                s.push('\'');
                i += 1;
            } else {
                break;
            }
        }
        if !text[i..].starts_with('!') {
            return None;
        }
        sheet = Some(s);
        i += 1;
    } else {
        let span = text
            .chars()
            .take_while(|ch| word(*ch))
            .map(char::len_utf8)
            .sum::<usize>();
        if span > 0 && text[span..].starts_with('!') {
            sheet = Some(text[..span].to_string());
            i = span + 1;
        }
    }
    if let Some((path, table)) = sheet
        .as_deref()
        .and_then(|s| s.strip_prefix('['))
        .and_then(|s| s.split_once(']'))
    {
        file = Some(
            path.replace("%5D", "]")
                .replace("%5B", "[")
                .replace("%25", "%"),
        );
        sheet = Some(table.to_string());
    }
    let first = point(text, &mut i)?;
    let last = if text[i..].starts_with(':') {
        i += 1;
        let end = point(text, &mut i)?;
        if first.col.is_none() != end.col.is_none() {
            return None;
        }
        Some(end)
    } else if first.row.is_none() || first.col.is_none() {
        return None;
    } else {
        None
    };
    if text[i..].starts_with(|c: char| word(c) || matches!(c, '(' | '!')) {
        return None;
    }
    Some((
        i,
        Reference {
            sheet,
            file,
            first,
            last,
        },
    ))
}
pub fn references(text: &str) -> Vec<(Range<usize>, Reference)> {
    let mut refs = Vec::new();
    let mut offset = 0;
    let mut literal = false;
    let mut boundary = true;
    while let Some(ch) = text[offset..].chars().next() {
        if ch == '"' {
            literal = !literal;
        } else if !literal && boundary && (ch == '\'' || ch == '$' || word(ch)) {
            if let Some((n, reference)) = reference_at(&text[offset..]) {
                refs.push((offset..offset + n, reference));
                offset += n;
                boundary = false;
                continue;
            }
        }
        boundary = !word(ch) && ch != '$';
        offset += ch.len_utf8();
    }
    refs
}

pub fn rewrite(text: &str, mut edit: impl FnMut(Reference) -> Option<String>) -> String {
    let mut out = String::new();
    let mut cursor = 0;
    for (range, r) in references(text) {
        if let Some(replacement) = edit(r) {
            out.push_str(&text[cursor..range.start]);
            out.push_str(&replacement);
            cursor = range.end;
        }
    }
    out.push_str(&text[cursor..]);
    out
}
pub fn copy_formula(text: &str, dy: isize, dx: isize) -> String {
    rewrite(text, |mut r| {
        if r.first.shift(dy, dx).is_none()
            || r.last.as_mut().is_some_and(|p| p.shift(dy, dx).is_none())
        {
            Some("#REF!".into())
        } else {
            Some(r.label())
        }
    })
}
pub fn cycle_reference(formula: &str, utf16: usize) -> (String, usize) {
    let mut result = formula.to_string();
    let mut cursor = utf16;
    for (span, mut r) in references(formula) {
        let n = formula[..span.start].encode_utf16().count();
        if n <= utf16 && utf16 <= formula[..span.end].encode_utf16().count() {
            for p in std::iter::once(&mut r.first).chain(&mut r.last) {
                (p.abs_col, p.abs_row) = match (p.abs_col, p.abs_row) {
                    (false, false) => (true, true),
                    (true, true) => (false, true),
                    (false, true) => (true, false),
                    _ => (false, false),
                };
            }
            let label = r.label();
            cursor = n + label.encode_utf16().count();
            result.replace_range(span, &label);
            break;
        }
    }
    (result, cursor)
}
/// Old coordinates to new coordinates. An empty vector is identity.
/// None represents a deletion. Structural edits move absolute references too.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Transform {
    pub rows: Vec<Option<usize>>,
    pub columns: Vec<Option<usize>>,
    pub renamed: Option<String>,
    pub moved: Option<([usize; 4], usize, usize)>,
    /// The host supplies an opaque identity for an explicit undoable edit.
    /// A guessed edit to external Markdown has no such identity.
    pub operation: Option<String>,
    pub undo: bool,
}
fn axis(
    start: &mut Option<usize>,
    end: Option<&mut Option<usize>>,
    map: &[Option<usize>],
) -> Option<()> {
    let Some(a) = *start else {
        return Some(());
    };
    if map.is_empty() {
        return Some(());
    }
    let mapped = |i: usize| map.get(i).copied().unwrap_or(Some(i));
    if let Some(b) = end.and_then(Option::as_mut) {
        let mut indices = (a.min(*b)..=a.max(*b)).filter_map(mapped);
        let first = indices.next()?;
        let (lo, hi) = indices.fold((first, first), |(l, h), i| (l.min(i), h.max(i)));
        if a <= *b {
            *start = Some(lo);
            *b = hi;
        } else {
            *start = Some(hi);
            *b = lo;
        }
    } else {
        *start = Some(mapped(a)?);
    }
    Some(())
}
impl Transform {
    pub fn apply(&self, mut r: Reference) -> String {
        if let Some(name) = &self.renamed {
            r.sheet = Some(name.clone());
        }
        if let Some(([a, b, c, d], y, x)) = self.moved {
            for p in std::iter::once(&mut r.first).chain(&mut r.last) {
                if let (Some(row), Some(col)) = (p.row, p.col) {
                    if (a..=c).contains(&row) && (b..=d).contains(&col) {
                        p.row = Some(y + row - a);
                        p.col = Some(x + col - b);
                    }
                }
            }
        }
        if axis(
            &mut r.first.row,
            r.last.as_mut().map(|p| &mut p.row),
            &self.rows,
        )
        .is_none()
            || axis(
                &mut r.first.col,
                r.last.as_mut().map(|p| &mut p.col),
                &self.columns,
            )
            .is_none()
        {
            return "#REF!".into();
        }
        r.label()
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quoted_and_mixed() {
        let s = r#"=SUM('他の表'!A2:$B$8,表2!C3,'[../単価.md]明細'!A:A,"A1")+LOG10(A1)"#;
        assert_eq!(references(s).len(), 4);
        assert_eq!(
            copy_formula(s, 1, 2),
            r#"=SUM(他の表!C3:$B$8,表2!E4,'[../単価.md]明細'!C:C,"A1")+LOG10(C2)"#
        );
        assert_eq!(copy_formula("=$A2+B$4+$D$3", 2, 1), "=$A4+C$4+$D$3");
        assert_eq!(cycle_reference("=A2", 3), ("=$A$2".into(), 5));
    }
}
