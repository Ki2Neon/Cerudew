use super::*;
pub type Rect = [usize; 4];
#[derive(Debug, Clone, PartialEq)]
pub struct Patch {
    pub range: Range<usize>,
    pub text: String,
}

pub fn apply(source: &str, patches: &[Patch]) -> String {
    let mut result = String::new();
    let mut cursor = 0;
    for change in patches {
        result.push_str(&source[cursor..change.range.start]);
        result.push_str(&change.text);
        cursor = change.range.end;
    }
    result.push_str(&source[cursor..]);
    result
}
pub fn utf16_changes(source: &str, patches: &[Patch]) -> Vec<crate::FormatChange> {
    let mut offset = 0;
    let mut utf = 0;
    patches
        .iter()
        .map(|p| {
            let from = utf + source[offset..p.range.start].encode_utf16().count();
            utf = from + source[p.range.clone()].encode_utf16().count();
            offset = p.range.end;
            crate::FormatChange {
                from,
                to: utf,
                insert: p.text.clone(),
            }
        })
        .collect()
}
fn format_fields(sheet: &Sheet) -> [(&'static str, String); 3] {
    [
        (
            "table_name",
            if sheet.named {
                format!("\"{}\"", sheet.name)
            } else {
                String::new()
            },
        ),
        ("table_calc", sheet.dialect.clone().unwrap_or_default()),
        (
            "table_number_format",
            if sheet.formats.is_empty() {
                String::new()
            } else {
                format!(
                    "\"{}\"",
                    sheet
                        .formats
                        .iter()
                        .map(|(k, v)| format!("{k}={v}"))
                        .collect::<Vec<_>>()
                        .join(",")
                )
            },
        ),
    ]
}
impl Workbook {
    /// Compose a grid edit and the resulting padding into one set of patches.
    /// Leave metadata changes separate, so document-level directives and
    /// neighbouring tables keep their own positions and history.
    pub fn aligned_patches(&self, source: &str, before: &Self) -> Vec<Patch> {
        self.edit_patches(source, before, true)
    }

    /// Preserve the original column padding for unattended file updates.
    pub fn patches(&self, source: &str, before: &Self) -> Vec<Patch> {
        self.edit_patches(source, before, false)
    }

    fn edit_patches(&self, source: &str, before: &Self, align: bool) -> Vec<Patch> {
        let mut patches = self.raw_patches(source, before);
        if patches.is_empty() {
            return patches;
        }
        // Work backwards so replacing one slice never shifts earlier indices.
        for (old, new) in before.tables.iter().zip(&self.tables).rev() {
            let range = old.range.clone();
            let start = patches.partition_point(|p| p.range.end <= range.start);
            let end = patches.partition_point(|p| p.range.start < range.end);
            let comments = patches[start..end].iter().any(|p| p.text.contains("<!--"));
            if !align && !comments {
                continue;
            }
            if start == end
                && old.ratio == new.ratio
                && old.dialect == new.dialect
                && old.name == new.name
                && old.named == new.named
                && old.formats == new.formats
            {
                continue;
            }
            let mut edited = String::new();
            let mut at = range.start;
            for patch in &patches[start..end] {
                edited.push_str(&source[at..patch.range.start]);
                edited.push_str(&patch.text);
                at = patch.range.end;
            }
            edited.push_str(&source[at..range.end]);
            let aligned = if align {
                crate::table_format::align_table_fragment(&edited)
            } else {
                None
            };
            // Equal-width results need the same anchors even if no padding changed.
            if aligned.is_none() && !comments {
                continue;
            }
            let text = aligned.unwrap_or(edited);
            if !comments && (old.rows.len() != new.rows.len() || old.columns() != new.columns()) {
                patches.splice(start..end, [Patch { range, text }]);
                continue;
            }
            // Even when a spill adds rows or columns, the formula stays in
            // the same cell. Diff shared rows, then append/remove the tail.
            let mut delta = Vec::new();
            let (mut from, mut to) = (range.start, 0);
            for (i, (a, b)) in source[range.clone()]
                .split('\n')
                .zip(text.split('\n'))
                .enumerate()
            {
                if i > 0 {
                    from += 1;
                    to += 1;
                }
                // A list/quote prefix must not turn into an extra column
                // when the formatter supplies the leading boundary pipe.
                let prefix = source[from..old.lines[i].start].trim_end();
                let skip = if b.starts_with(prefix) {
                    prefix.len()
                } else {
                    0
                };
                let base = from + skip;
                crate::table_format::editor::row_changes(
                    &a[skip..],
                    &b[skip..],
                    i == 1,
                    |span, insert| {
                        delta.push(Patch {
                            range: base + span.start..base + span.end,
                            text: insert.to_owned(),
                        });
                    },
                );
                from += a.len();
                to += b.len();
            }
            if from < range.end || to < text.len() {
                delta.push(Patch {
                    range: from..range.end,
                    text: text[to..].to_owned(),
                });
            }
            patches.splice(start..end, delta);
        }
        patches
    }

    /// Emit only changed cell contents for value changes, preserving all other
    /// bytes including quotes, CRLF, column padding, and unrelated comments.
    fn raw_patches(&self, source: &str, before: &Self) -> Vec<Patch> {
        let nl = if source.contains("\r\n") {
            "\r\n"
        } else {
            "\n"
        };
        let mut result = vec![];
        if self.dialect != before.dialect {
            if let Some(d) = self.dialect.as_ref() {
                result.push(Patch {
                    range: source_start(source)..source_start(source),
                    text: format!("<!-- c calc:{d} -->{nl}{nl}"),
                });
            }
        }
        for (sheet, old) in self.tables.iter().zip(&before.tables) {
            if old.ratio != sheet.ratio {
                if let (Some(range), Some(tracks)) = (old.fields.get("ratio"), &sheet.ratio) {
                    result.push(Patch {
                        range: range.clone(),
                        text: tracks.join(":"),
                    });
                }
            }
            let mut add = vec![];
            for ((key, value), (_, was)) in format_fields(sheet).into_iter().zip(format_fields(old))
            {
                if was == value {
                    continue;
                }
                if let Some(range) = old.fields.get(key) {
                    result.push(Patch {
                        range: range.clone(),
                        text: if value.is_empty() {
                            "\"\"".into()
                        } else {
                            value
                        },
                    });
                } else if !value.is_empty() {
                    add.push(format!("{key}:{value}"))
                }
            }
            if !add.is_empty() {
                // Extend an existing directive without changing its spelling, spacing or other fields.
                if let Some(end) = old.parameter_end {
                    let body_end = end - "-->".len();
                    let line = source[..body_end].rsplit('\n').next().unwrap_or_default();
                    // Anything written after a // comment would be invisible to the parser.
                    let before_comment = crate::cerudew_syntax::comments(line)
                        .into_iter()
                        .find(|c| !c.closed || line[c.span.clone()].starts_with("//"))
                        .map_or(line, |c| &line[..c.span.start]);
                    let at = body_end - line.len() + before_comment.trim_end().len();
                    result.push(Patch {
                        range: at..at,
                        text: format!(" {}", add.join(" ")),
                    });
                } else {
                    result.push(Patch {
                        range: old.range.start..old.range.start,
                        text: format!("{}<!-- c {} -->{nl}", old.indent, add.join(" ")),
                    });
                }
            }
            if sheet.rows == old.rows && sheet.separator == old.separator {
                continue;
            }
            let row_text = |values: Vec<String>| format!("| {} |", values.join(" | "));
            let row = |r: usize| {
                let Some(previous) = old.rows.get(r) else {
                    return row_text(sheet.rows[r].iter().map(Cell::source).collect());
                };
                let parts = table_cell_slices(&source[old.lines[r + usize::from(r > 0)].clone()]);
                row_text(
                    sheet.rows[r]
                        .iter()
                        .enumerate()
                        .map(|(c, cell)| match previous.get(c).zip(parts.get(c)) {
                            Some((prev, part)) => cell.edited_source(prev, part),
                            None => cell.source(),
                        })
                        .collect(),
                )
            };
            if sheet.rows.len() != old.rows.len() || sheet.columns() != old.columns() {
                let mut text = format!(
                    "{}{}{nl}{}{}",
                    old.prefix,
                    row(0),
                    old.indent,
                    row_text(sheet.separator.clone())
                );
                for r in 1..sheet.rows.len() {
                    text.push_str(nl);
                    text.push_str(&old.indent);
                    text.push_str(&row(r));
                }
                result.push(Patch {
                    range: old.range.clone(),
                    text,
                });
                continue;
            }
            if sheet.separator != old.separator {
                result.push(Patch {
                    range: old.lines[1].clone(),
                    text: row_text(sheet.separator.clone()),
                });
            }
            for (r, (a, b)) in sheet.rows.iter().zip(&old.rows).enumerate() {
                if a == b {
                    continue;
                }
                let line = old.lines[r + usize::from(r > 0)].clone();
                let parts = table_cell_slices(&source[line.clone()]);
                if parts.len() != a.len() {
                    result.push(Patch {
                        range: line,
                        text: row(r),
                    });
                    continue;
                }
                for ((cell, prev), part) in a.iter().zip(b).zip(parts) {
                    if cell == prev {
                        continue;
                    }
                    let pos = part.as_ptr() as usize - source.as_ptr() as usize;
                    result.push(Patch {
                        range: pos..pos + part.len(),
                        text: cell.edited_source(prev, part),
                    });
                }
            }
        }
        result.sort_by_key(|p| (p.range.start, p.range.end));
        result
    }
    pub fn transform(&mut self, idx: usize, change: &Transform) {
        self.transform_from(idx, &self.tables[idx].name.clone(), change);
    }
    pub fn transform_from(&mut self, idx: usize, prev: &str, change: &Transform) {
        for (i, sheet) in self.tables.iter_mut().enumerate() {
            sheet.rewrite_formulas(|r| {
                if r.file.is_some() {
                    return None;
                }
                let own = r.sheet.is_none();
                if (own && idx == i)
                    || r.sheet
                        .as_ref()
                        .is_some_and(|name| name.to_lowercase() == prev.to_lowercase())
                {
                    if own && change.renamed.is_some() {
                        return None;
                    }
                    return Some(change.apply(r));
                }
                None
            });
            if i == idx {
                if let Some(ref name) = change.renamed {
                    sheet.name = name.clone();
                    sheet.named = true;
                }
                let formats = std::mem::take(&mut sheet.formats);
                for (key, value) in formats {
                    let new_key = if let Some(c) = col_number(&key) {
                        change
                            .columns
                            .get(c)
                            .copied()
                            .unwrap_or(Some(c))
                            .map(column)
                    } else {
                        references(&key)
                            .first()
                            .map(|(_, r)| change.apply(r.clone()))
                            .filter(|s| s != "#REF!")
                    };
                    if let Some(k) = new_key {
                        sheet.formats.insert(k, value);
                    }
                }
            }
        }
    }
}

impl Cell {
    fn edited_source(&self, previous: &Cell, original: &str) -> String {
        if self.formula.is_some() && self.formula == previous.formula {
            self.source_with_comment(Self::formula_comment(original))
        } else {
            self.source()
        }
    }
}

impl Sheet {
    pub fn rewrite_formulas(&mut self, mut action: impl FnMut(Reference) -> Option<String>) {
        for cell in self.rows.iter_mut().flatten() {
            if let Some(f) = &mut cell.formula {
                *f = rewrite(f, &mut action);
            }
            if let Some(f) = &mut cell.spill {
                *f = rewrite(f, &mut action);
            }
        }
    }
    pub fn validate_rect(&self, [a, b, c, d]: Rect) -> Result<(), String> {
        if a > c || b > d || c >= self.rows.len() || d >= self.columns() {
            Err("out_of_bounds".into())
        } else {
            Ok(())
        }
    }
    pub fn reorder(
        &mut self,
        rows: bool,
        from: usize,
        to: usize,
        op: &str,
    ) -> Result<Transform, String> {
        let n = if rows {
            self.rows.len()
        } else {
            self.columns()
        };
        if from >= n
            || to > n
            || (rows && ((from == 0 && op != "after") || (op == "move" && to == 0)))
        {
            return Err("invalid_axis".into());
        }
        let mut slots = (0..n).map(Some).collect::<Vec<_>>();
        match op {
            "before" | "after" => {
                let idx = from + usize::from(op == "after");
                slots.insert(idx, None);
            }
            "delete" if n > 1 => {
                slots.remove(from);
            }
            "move" if to < n => {
                let value = slots.remove(from);
                slots.insert(to, value);
            }
            _ => return Err("invalid_axis".into()),
        }
        let mut map = vec![None; n];
        for (i, old) in slots.iter().enumerate() {
            if let Some(old) = old {
                map[*old] = Some(i);
            }
        }
        self.merges().validate_axis(rows, &map)?;
        if slots.len() > n {
            self.grow(
                self.rows.len() + usize::from(rows),
                self.columns() + usize::from(!rows),
            )?;
        }
        let mut change = Transform::default();
        if rows {
            let old = std::mem::take(&mut self.rows);
            self.rows = slots
                .iter()
                .map(|item| {
                    item.map_or_else(|| vec![Cell::default(); self.columns()], |i| old[i].clone())
                })
                .collect();
            change.rows = map;
        } else {
            if let Some(widths) = &mut self.ratio {
                *widths = slots
                    .iter()
                    .map(|item| item.map_or_else(|| "1".into(), |i| widths[i].clone()))
                    .collect();
            }
            self.separator = slots
                .iter()
                .map(|item| item.map_or_else(|| "---".to_string(), |i| self.separator[i].clone()))
                .collect();
            for row in &mut self.rows {
                *row = slots
                    .iter()
                    .map(|item| item.map(|i| row[i].clone()).unwrap_or_default())
                    .collect();
            }
            change.columns = map;
        }
        Ok(change)
    }

    pub fn merge(&mut self, [a, b, c, d]: Rect, split: bool) -> Result<(), String> {
        self.validate_rect([a, b, c, d])?;
        if a == 0 {
            return Err("header_merge".into());
        }
        let merges = self.merges();
        if split {
            let owner = merges.owner(a, b);
            for r in (1..self.rows.len()).rev() {
                for col in (0..self.columns()).rev() {
                    if (r, col) != owner && merges.owner(r, col) == owner {
                        self.rows[r][col] = Cell::default();
                    }
                }
            }
            return Ok(());
        }
        merges.check([a, b, c, d], false)?;
        if self.rows[a][b].spill.is_some() {
            return Err("spill_child".into());
        }
        for r in a..=c {
            for col in b..=d {
                if (r, col) == (a, b) {
                    continue;
                }
                if !self.rows[r][col].empty() {
                    return Err("occupied".into());
                }
                self.rows[r][col].markdown = if col == b { "^" } else { "<" }.into();
            }
        }
        Ok(())
    }
    pub fn paste(
        &mut self,
        top: usize,
        left: usize,
        data: &[Vec<Cell>],
        offsets: &[(isize, isize)],
    ) -> Result<(), String> {
        self.grow(
            top.saturating_add(data.len()),
            left.saturating_add(data.iter().map(Vec::len).max().unwrap_or(0)),
        )?;
        let merges = self.merges();
        for (ri, row) in data.iter().enumerate() {
            for (ci, v) in row.iter().enumerate() {
                if merges.owner(top + ri, left + ci) != (top + ri, left + ci) {
                    return Err("partial_merge".into());
                }
                let target = &mut self.rows[top + ri][left + ci];
                if target.spill.is_some() {
                    return Err("spill_child".into());
                }
                let mut cell = v.clone();
                if let Some(&(dy, dx)) = offsets.get(ri) {
                    if let Some(f) = &mut cell.formula {
                        *f = copy_formula(f, dy, dx);
                    }
                }
                *target = cell;
            }
        }
        Ok(())
    }
    pub fn move_cells(
        &mut self,
        rect: Rect,
        y: usize,
        x: usize,
        force: bool,
    ) -> Result<Transform, String> {
        self.validate_rect(rect)?;
        let [a, b, c, d] = rect;
        self.merges().check(rect, true)?;
        for cell in self.rows[a..=c].iter().flat_map(|row| &row[b..=d]) {
            if let Some(anchor) = &cell.spill {
                if !cell_index(anchor)
                    .is_some_and(|(r, col)| (a..=c).contains(&r) && (b..=d).contains(&col))
                {
                    return Err("spill_child".into());
                }
            }
        }
        self.grow(y.saturating_add(c - a + 1), x.saturating_add(d - b + 1))?;
        if y == 0
            && self
                .merges()
                .regions
                .iter()
                .any(|r| r[0] == a && r[1] >= b && r[3] <= d)
        {
            return Err("header_merge".into());
        }
        let mut data = vec![];
        for r in a..=c {
            data.push(self.rows[r][b..=d].to_vec());
            self.rows[r][b..=d].fill(Cell::default());
        }
        self.merges().check([y, x, y + c - a, x + d - b], false)?;
        if !force
            && self.rows[y..=y + c - a]
                .iter()
                .any(|row| row[x..=x + d - b].iter().any(|c| !c.empty()))
        {
            return Err("confirm_overwrite".into());
        }
        self.paste(y, x, &data, &[])?;
        Ok(Transform {
            moved: Some((rect, y, x)),
            ..Default::default()
        })
    }
    pub fn fill(&mut self, rect: Rect, dest: Rect, force: bool) -> Result<(), String> {
        self.validate_rect(rect)?;
        self.validate_rect(dest)?;
        self.merges().check(dest, false)?;
        let [a, b, c, d] = rect;
        let [top, left, bottom, right] = dest;
        let vertical = top < a || bottom > c;
        for r in top..=bottom {
            for col in left..=right {
                if (a..=c).contains(&r) && (b..=d).contains(&col) {
                    continue;
                }
                if self.rows[r][col].spill.is_some() {
                    return Err("spill_child".into());
                }
                if !self.rows[r][col].empty() && !force {
                    return Err("confirm_overwrite".into());
                }
                let source = |i: usize, s: usize, end: usize| {
                    s + (i as isize - s as isize).rem_euclid((end - s + 1) as isize) as usize
                };
                let (sr, sc) = (source(r, a, c), source(col, b, d));
                let mut cell = self.rows[sr][sc].clone();
                if let Some(f) = &mut cell.formula {
                    cell.volatile.clear();
                    *f = copy_formula(f, r as isize - sr as isize, col as isize - sc as isize);
                } else {
                    let (first, last, n, i) = if vertical {
                        (
                            &self.rows[a][sc],
                            &self.rows[c][sc],
                            c - a,
                            r as isize - a as isize,
                        )
                    } else {
                        (
                            &self.rows[sr][b],
                            &self.rows[sr][d],
                            d - b,
                            col as isize - b as isize,
                        )
                    };
                    let number = |cell: &Cell| {
                        cell.raw
                            .clone()
                            .unwrap_or_else(|| cell.plain())
                            .parse::<f64>()
                    };
                    if let (Ok(start), Ok(end)) = (number(first), number(last)) {
                        let step = if n == 0 {
                            1.0
                        } else {
                            (end - start) / n as f64
                        };
                        cell = Cell::input(&(start + step * i as f64).to_string(), false);
                    }
                }
                self.rows[r][col] = cell;
            }
        }
        Ok(())
    }
}

/// Infer only a single unambiguous insertion/deletion or move. Identical
/// candidate rows/columns must not silently redirect references.
pub fn infer_axis(a: &[String], b: &[String]) -> Result<Vec<Option<usize>>, String> {
    if a == b {
        return Ok(vec![]);
    }
    let (small, large, insert) = if a.len() < b.len() {
        (a, b, true)
    } else {
        (b, a, false)
    };
    if a.len() == b.len() {
        let ids: BTreeMap<_, _> = b.iter().enumerate().map(|(i, s)| (s, i)).collect();
        if a.iter().any(|x| !ids.contains_key(x)) {
            return Ok(vec![]);
        }
        if ids.len() != a.len() {
            return Err("ambiguous_axis".into());
        }
        return Ok(a.iter().map(|s| ids.get(s).copied()).collect());
    }
    let delta = large.len() - small.len();
    let prefix = small.iter().zip(large).take_while(|(a, b)| a == b).count();
    let suffix = small
        .iter()
        .rev()
        .zip(large.iter().rev())
        .take_while(|(a, b)| a == b)
        .count();
    if prefix + suffix != small.len() {
        return Err("ambiguous_axis".into());
    }
    Ok((0..a.len())
        .map(|i| {
            if i < prefix {
                Some(i)
            } else if insert {
                Some(i + delta)
            } else {
                i.checked_sub(delta).filter(|j| *j >= prefix)
            }
        })
        .collect())
}
impl Sheet {
    pub fn infer(&self, after: &Self) -> Result<Transform, String> {
        let mut t = Transform::default();
        if self.named && after.named && self.name != after.name {
            t.renamed = Some(after.name.clone());
        }
        let label = |v: &Cell| v.formula.as_ref().unwrap_or(&v.markdown).clone();
        if self.columns() == after.columns() {
            let rows = |s: &Sheet| {
                s.rows
                    .iter()
                    .map(|row| row.iter().map(label).collect::<Vec<_>>().join("\0"))
                    .collect::<Vec<_>>()
            };
            t.rows = infer_axis(&rows(self), &rows(after))?;
        }
        if self.rows.len() == after.rows.len() && t.rows.is_empty() {
            let cols = |s: &Sheet| {
                (0..s.columns())
                    .map(|c| {
                        s.rows
                            .iter()
                            .map(|row| label(&row[c]))
                            .collect::<Vec<_>>()
                            .join("\0")
                    })
                    .collect::<Vec<_>>()
            };
            t.columns = infer_axis(&cols(self), &cols(after))?;
        }
        Ok(t)
    }
}

#[test]
fn remote_value_changes_keep_the_original_comment_outside_the_patch() {
    let src = "| A | B |\r\n|---|---|\r\n|2|1<!-- cerudew  =A2+1  --><!-- c @stale -->|";
    let before = Workbook::parse(src);
    let mut after = before.clone();
    let cell = &mut after.tables[0].rows[1][1];
    cell.markdown = "3".into();
    cell.stale = false;
    let patches = after.patches(src, &before);
    let start = src.find("<!-- cerudew").unwrap();
    let end = src.find("<!-- c @stale").unwrap();
    assert!(patches
        .iter()
        .all(|p| p.range.end <= start || p.range.start >= end));
    assert_eq!(
        apply(src, &patches),
        src.replace("1<!--", "3<!--")
            .replace("<!-- c @stale -->", "")
    );
}
