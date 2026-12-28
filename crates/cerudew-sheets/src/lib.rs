//! Rust grid application adapter. The same commands run in WASM for the
//! editor's speculative copy and in native Rust for unattended file updates.
mod calc;
mod replay;
pub mod workspace;
pub use replay::replay;
pub mod catalog;
pub mod completion;
mod dialect;
mod projection;
mod query;
use cerudew_contract::sheets::*;
use cerudew_core::sheets::*;
pub use projection::*;

pub fn transform_payload(name: &str, t: &Transform) -> GridTransform {
    GridTransform {
        name: name.to_string(),
        rows: t.rows.clone(),
        columns: t.columns.clone(),
        renamed: t.renamed.clone(),
        moved: t.moved,
        operation: t.operation.clone(),
        undo: t.undo,
    }
}
pub fn transform_core(t: &GridTransform) -> Transform {
    Transform {
        rows: t.rows.clone(),
        columns: t.columns.clone(),
        renamed: t.renamed.clone(),
        moved: t.moved,
        operation: t.operation.clone(),
        undo: t.undo,
    }
}
pub fn grid_patches(source: &str, edits: &[Patch]) -> Vec<GridPatch> {
    utf16_changes(source, edits)
        .into_iter()
        .map(|p| GridPatch {
            from: p.from,
            to: p.to,
            insert: p.insert,
        })
        .collect()
}
pub fn patch_text(source: &str, result: &GridResult) -> Result<String, String> {
    let mut out = String::new();
    let mut utf = 0;
    let mut chars = source.chars();
    for patch in &result.patches {
        while utf < patch.from {
            let ch = chars.next().ok_or("invalid_patch")?;
            utf += ch.len_utf16();
            out.push(ch);
        }
        if utf != patch.from {
            return Err("invalid_patch".into());
        }
        while utf < patch.to {
            utf += chars.next().ok_or("invalid_patch")?.len_utf16();
        }
        if utf != patch.to {
            return Err("invalid_patch".into());
        }
        out.push_str(&patch.insert);
    }
    out.push_str(chars.as_str());
    Ok(out)
}
fn change(
    name: &str,
    book: &mut Workbook,
    i: usize,
    tr: Transform,
    changes: &mut Vec<GridTransform>,
) {
    if tr != Transform::default() {
        changes.push(transform_payload(name, &tr));
        book.transform_from(i, name, &tr);
    }
}
fn validate_mode(mode: &str) -> Result<(), String> {
    if TableCalc::parse(mode).is_some() {
        Ok(())
    } else {
        Err("mode_required".into())
    }
}
/// A read, workspace refresh or F9 must not materialize implicit table defaults.
/// A user edit records only the owning table's name and effective dialect.
fn record_parameters(book: &mut Workbook, action: &GridAction) -> Result<(), String> {
    let (index, mode) = match action {
        GridAction::Recalculate { .. } => return Ok(()),
        GridAction::Input { at, mode, .. } | GridAction::Paste { at, mode, .. } => {
            (at.table, mode.as_deref())
        }
        GridAction::Source { table, mode, .. } => (*table, mode.as_deref()),
        GridAction::Parameters { table }
        | GridAction::Format { table, .. }
        | GridAction::Clear { table, .. }
        | GridAction::Axis { table, .. }
        | GridAction::Align { table, .. }
        | GridAction::Merge { table, .. }
        | GridAction::Rename { table, .. }
        | GridAction::Mode { table, .. }
        | GridAction::Move { table, .. }
        | GridAction::Fill { table, .. } => (*table, None),
    };
    let sheet = book.tables.get_mut(index).ok_or("missing_table")?;
    sheet.named = true;
    if sheet.dialect.is_none() {
        let inherited = book.dialect.as_deref();
        if let (None, Some(value)) = (inherited, mode) {
            validate_mode(value)?;
        }
        sheet.dialect = Some(
            sheet
                .calculation_mode(inherited.or(mode))
                .as_str()
                .to_owned(),
        );
    }
    Ok(())
}

/// Parse quoted CSV and TSV without turning external text into executable formulas.
fn clipboard(s: &str, internal: bool, formula: bool) -> Vec<Vec<Cell>> {
    let raw = if internal {
        s
    } else {
        s.trim_end_matches(['\r', '\n'])
    };
    let sep = if raw.contains('\t') || !raw.contains('\n') || internal {
        '\t'
    } else {
        ','
    };
    let mut rows = Vec::new();
    let mut row = vec![];
    let mut value = String::new();
    let mut quoted = false;
    let mut it = raw.chars().chain(['\n']).peekable();
    while let Some(ch) = it.next() {
        match ch {
            '"' if !internal && quoted && it.peek() == Some(&'"') => {
                it.next();
                value.push(ch);
            }
            '"' if !internal && (value.is_empty() || quoted) => {
                quoted = !quoted;
            }
            '\r' => {}
            _ if !quoted && (ch == sep || ch == '\n') => {
                let cell = if internal {
                    Cell::parse(&value)
                } else {
                    Cell::input(&value, formula)
                };
                row.push(cell);
                value.clear();
                if ch == '\n' {
                    rows.push(std::mem::take(&mut row));
                }
            }
            _ => value.push(ch),
        }
    }
    if quoted {
        return vec![vec![Cell::input(raw, false)]];
    }
    rows
}
/// A range picker may only *assign* an absent name. It has no calculation
/// inputs from the target's other dependencies, so preserve their caches
/// byte-for-byte and never use this path to rename an existing sheet.
pub fn assign_name(source: &str, index: usize, name: String) -> Result<String, String> {
    let before = Workbook::parse(source);
    if before.tables.get(index).ok_or("missing_table")?.named
        || !valid_name(&name)
        || before
            .tables
            .iter()
            .enumerate()
            .any(|(i, s)| i != index && s.name.to_lowercase() == name.to_lowercase())
    {
        return Err("invalid_name".into());
    }
    let mut book = before.clone();
    book.transform(
        index,
        &Transform {
            renamed: Some(name),
            ..Default::default()
        },
    );
    Ok(apply(source, &book.patches(source, &before)))
}

pub fn command(source: &str, action: GridAction, files: &[GridFile]) -> Result<GridResult, String> {
    let before = Workbook::parse(source);
    let mut book = before.clone();
    let mut changes = vec![];
    let mut warnings = vec![];
    let mut volatile = false;
    let mut refresh = Vec::new();
    let preview_changes = matches!(&action, GridAction::Mode { .. });
    let table = |i: usize| before.tables.get(i).ok_or("missing_table");
    record_parameters(&mut book, &action)?;
    match action {
        GridAction::Parameters { .. } => {}
        GridAction::Input {
            at, value, formula, ..
        } => {
            let GridAddress {
                table: i,
                row: r,
                col: c,
            } = at;
            table(i)?.validate_rect([r, c, r, c])?;
            if table(i)?.rows[r][c].spill.is_some() {
                return Err("spill_child".into());
            }
            if formula && value.starts_with('=') {
                refresh.push((i, r, c));
            }
            book.tables[i].rows[r][c] = Cell::input(&value, formula);
        }
        GridAction::Clear { table: i, rects } => {
            let t = table(i)?;
            let merges = t.merges();
            for rect in rects {
                t.validate_rect(rect)?;
                let [a, b, c, d] = rect;
                for r in a..=c {
                    for col in b..=d {
                        let orig = &t.rows[r][col];
                        if let Some(ref origin) = orig.spill {
                            if !cell_index(origin)
                                .is_some_and(|(y, x)| (a..=c).contains(&y) && (b..=d).contains(&x))
                            {
                                return Err("spill_child".into());
                            }
                        }
                        if merges.owner(r, col) == (r, col) {
                            book.tables[i].rows[r][col] = Cell::default();
                        }
                    }
                }
            }
        }
        GridAction::Paste {
            at,
            text,
            source,
            formula,
            ..
        } => {
            let GridAddress {
                table: i,
                row: r,
                col: c,
            } = at;
            table(i)?.validate_rect([r, c, r, c])?;
            let data = clipboard(&text, source.is_some(), formula);
            // Non-contiguous selections are packed vertically on the clipboard.
            // Each block has its own displacement and may end with an empty row.
            let mut offsets = vec![];
            if let Some(rectangles) = source {
                for [top, left, bottom, right] in rectangles {
                    if top > bottom
                        || left > right
                        || bottom >= MAX_ROWS
                        || right >= MAX_COLS
                        || bottom - top >= data.len().saturating_sub(offsets.len())
                    {
                        return Err("out_of_bounds".into());
                    }
                    let y = r + offsets.len();
                    let offset = (y as isize - top as isize, c as isize - left as isize);
                    offsets.resize(offsets.len() + bottom - top + 1, offset);
                }
                if data.len() != offsets.len() {
                    return Err("out_of_bounds".into());
                }
            }
            book.tables[i].paste(r, c, &data, &offsets)?;
            for (y, row) in data.iter().enumerate() {
                for (x, cell) in row.iter().enumerate() {
                    if cell.formula.is_some() {
                        refresh.push((i, r + y, c + x));
                    }
                }
            }
        }
        GridAction::Format {
            table: i,
            rects,
            format,
            columns,
        } => {
            let t = table(i)?;
            if !calc::valid_format(&format) {
                return Err("invalid_format".into());
            }
            let target = &mut book.tables[i];
            for rect in rects {
                t.validate_rect(rect)?;
                let [a, b, c, d] = rect;
                for col in b..=d {
                    if columns {
                        target.formats.insert(column(col), format.clone());
                    }
                    for r in a..=c {
                        let key = address(r, col);
                        if columns && target.formats.contains_key(&key) {
                            continue;
                        }
                        let cell = &mut target.rows[r][col];
                        if let Some(raw) = cell.raw.take() {
                            cell.markdown = escape_value(&raw);
                        }
                        if !columns {
                            target.formats.insert(key, format.clone());
                        }
                    }
                }
            }
        }
        GridAction::Rename { table: i, name } => {
            let t = table(i)?;
            if !valid_name(&name)
                || book
                    .tables
                    .iter()
                    .enumerate()
                    .any(|(n, s)| n != i && s.name.to_lowercase() == name.to_lowercase())
            {
                return Err("invalid_name".into());
            }
            change(
                &t.name,
                &mut book,
                i,
                Transform {
                    renamed: Some(name),
                    ..Default::default()
                },
                &mut changes,
            );
        }
        GridAction::Mode { table: i, mode } => {
            table(i)?;
            validate_mode(&mode)?;
            book.tables[i].dialect = Some(mode);
        }
        GridAction::Axis {
            table: i,
            rows,
            op,
            from,
            to,
        } => {
            let t = table(i)?;
            let tr = book.tables[i].reorder(rows, from, to, &op)?;
            change(&t.name, &mut book, i, tr, &mut changes);
        }
        GridAction::Move {
            table: i,
            rect,
            to: [y, x],
            force,
        } => {
            let t = table(i)?;
            let tr = book.tables[i].move_cells(rect, y, x, force)?;
            change(&t.name, &mut book, i, tr, &mut changes);
        }
        GridAction::Fill {
            table: i,
            rect,
            to,
            force,
        } => {
            table(i)?;
            book.tables[i].fill(rect, to, force)?;
        }
        GridAction::Merge {
            table: i,
            rect,
            split,
        } => {
            table(i)?;
            book.tables[i].merge(rect, split)?;
        }
        GridAction::Align {
            table: i,
            rect,
            alignment,
        } => {
            table(i)?.validate_rect(rect)?;
            book.tables[i].separator[rect[1]..=rect[3]].fill(
                match alignment.as_str() {
                    "left" => ":---",
                    "right" => "---:",
                    "center" => ":---:",
                    _ => "---",
                }
                .to_string(),
            );
        }
        GridAction::Recalculate { volatile: v } => volatile = v,
        GridAction::Source {
            table: i,
            before: src,
            ..
        } => {
            let t = table(i)?;
            if let Some(old) = Workbook::parse(&src).tables.first() {
                if old.columns() == t.columns() && old.rows.len() == t.rows.len() {
                    for (y, row) in t.rows.iter().enumerate() {
                        for (x, cell) in row.iter().enumerate() {
                            if cell.formula.is_some() && cell.formula != old.rows[y][x].formula {
                                refresh.push((i, y, x));
                            }
                        }
                    }
                }
                match old.infer(t) {
                    Ok(tr) => change(
                        if old.named { &old.name } else { &t.name },
                        &mut book,
                        i,
                        tr,
                        &mut changes,
                    ),
                    Err(e) => warnings.push(e),
                }
            }
        }
    }
    // A direct A1 edit can name an implicit peer just like a drag.
    if !refresh.is_empty() {
        let names = refresh
            .iter()
            .filter_map(|&(i, r, c)| book.tables[i].rows[r][c].formula.as_deref())
            .flat_map(references)
            .filter_map(|(_, r)| if r.file.is_none() { r.sheet } else { None })
            .collect::<std::collections::BTreeSet<_>>();
        for sheet in &mut book.tables {
            if names.contains(&sheet.name) {
                sheet.named = true;
            }
        }
    }
    calc::evaluate(&mut book, files, volatile, &refresh, &mut warnings)?;
    let mut affected = vec![];
    if preview_changes {
        for (i, (a, b)) in before.tables.iter().zip(&book.tables).enumerate() {
            for (r, row) in b.rows.iter().enumerate() {
                for (c, cell) in row.iter().enumerate() {
                    if a.rows
                        .get(r)
                        .and_then(|row| row.get(c))
                        .map(|x| &x.markdown)
                        != Some(&cell.markdown)
                    {
                        affected.push(format!(
                            "{}!{} → {}",
                            book.tables[i].name,
                            address(r, c),
                            cell.plain()
                        ));
                    }
                }
            }
        }
    }
    Ok(GridResult {
        patches: grid_patches(source, &book.aligned_patches(source, &before)),
        affected,
        warnings,
        transforms: changes,
    })
}
