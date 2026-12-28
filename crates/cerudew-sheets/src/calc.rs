use crate::{
    dialect::{Samples, Translator},
    query,
};
use cerudew_contract::sheets::*;
use cerudew_core::sheets::*;
use ironcalc_base::{
    cell::CellValue, number_format::format_number, types::Cell as EngineCell, Model,
};
use std::collections::{BTreeMap, BTreeSet};
use std::panic::{catch_unwind, AssertUnwindSafe};
type Key = (usize, usize, usize);
fn code(format: &str) -> Option<String> {
    let len = format.trim_end_matches(|c: char| c.is_ascii_digit()).len();
    let places = if len == format.len() {
        2
    } else {
        if !matches!(
            &format[..len],
            "number" | "group" | "percent" | "yen" | "dollar" | "euro"
        ) {
            return None;
        }
        format[len..].parse::<usize>().ok()?
    };
    if places > 12 {
        return None;
    }
    let frac = if places == 0 {
        String::new()
    } else {
        format!(".{}", "0".repeat(places))
    };
    Some(match &format[..len] {
        "general" | "text" => "General".to_string(),
        "number" => format!("0{frac}"),
        "group" => format!("#,##0{frac}"),
        "percent" => format!("0{frac}%"),
        "yen" => format!("\"¥\"#,##0{frac}"),
        "dollar" => format!("\"$\"#,##0{frac}"),
        "euro" => format!("\"€\"#,##0{frac}"),
        "date" => "yyyy-mm-dd".into(),
        "time" => "hh:mm:ss".into(),
        "datetime" => "yyyy-mm-dd hh:mm:ss".into(),
        _ => return None,
    })
}
pub fn valid_format(f: &str) -> bool {
    code(f).is_some()
}
fn literal(m: &mut Model<'_>, (s, y, x): Key, value: &str, text: bool) -> Result<(), String> {
    let (s, y, x) = (s as u32, y as i32 + 1, x as i32 + 1);
    if value.is_empty() {
        return Ok(());
    }
    if text {
        return m.update_cell_with_text(s, y, x, value);
    }
    if let Some(v) = value.strip_prefix('\'') {
        return m.update_cell_with_text(s, y, x, v);
    }
    if value.eq_ignore_ascii_case("true") || value.eq_ignore_ascii_case("false") {
        return m.update_cell_with_bool(s, y, x, value.eq_ignore_ascii_case("true"));
    }
    if let Ok(n) = value.parse::<f64>() {
        if n.is_finite() {
            return m.update_cell_with_number(s, y, x, n);
        }
    }
    // Never pass a Markdown string beginning with '=' to the formula parser.
    if value.starts_with(|c: char| c.is_ascii_digit() || matches!(c, '$' | '¥' | '€' | '-' | '+'))
        && value.contains([',', '%', '/', '-', ':', '$', '¥', '€'])
    {
        return m.set_user_input(s, y, x, value.to_string());
    }
    if matches!(
        value,
        "#REF!"
            | "#N/A"
            | "#VALUE!"
            | "#DIV/0!"
            | "#NAME?"
            | "#NUM!"
            | "#SPILL!"
            | "#CIRC!"
            | "#CALC!"
    ) {
        return m.update_cell_with_formula(s, y, x, format!("={value}"));
    }
    m.update_cell_with_text(s, y, x, value)
}
fn save_value(m: &Model<'_>, (i, r, c): Key, t: &mut Sheet, output: bool) -> Result<(), String> {
    let format = t.format(r, c).to_string();
    if !output && matches!(format.as_str(), "general" | "text") {
        return Ok(());
    }
    let cell = &mut t.rows[r][c];
    if !output && (cell.empty() || cell.markdown == "<" || cell.markdown == "^") {
        return Ok(());
    }
    let (s, y, x) = (i as u32, r as i32 + 1, c as i32 + 1);
    let value = m.get_cell_value_by_index(s, y, x)?;
    let format = if format == "general" {
        cell.formula
            .as_deref()
            .and_then(crate::dialect::display_format)
            .map(String::from)
            .unwrap_or(format)
    } else {
        format
    };
    let display = match value {
        CellValue::Number(v) => {
            let rendered = if matches!(format.as_str(), "text" | "general") {
                m.get_formatted_cell_value(s, y, x)?
            } else {
                format_number(v, &code(&format).unwrap_or_default(), "en").text
            };
            // "3.00" still parses as 3. Remember the unformatted literal
            // so switching the column back to General removes its padding.
            cell.raw = (rendered.parse::<f64>().ok() != Some(v)
                || (!output && rendered != v.to_string()))
            .then(|| v.to_string());
            rendered
        }
        CellValue::String(v) if output => {
            cell.raw = None;
            v
        }
        CellValue::Boolean(v) if output => {
            cell.raw = None;
            if v {
                "TRUE".into()
            } else {
                "FALSE".into()
            }
        }
        CellValue::None if output => {
            cell.raw = None;
            String::new()
        }
        _ => return Ok(()),
    };
    cell.markdown = escape_value(&display);
    Ok(())
}
fn sheet_id(n: usize) -> String {
    format!("Cerudew_{n}")
}
fn bind(mut r: Reference, id: usize, height: usize, width: usize) -> String {
    let [a, b, c, d] = r.bounds(height, width);
    if (c - a + 1).saturating_mul(d - b + 1) > MAX_CELLS {
        return "#NUM!".into();
    }
    if let Some(end) = &mut r.last {
        r.first.row.get_or_insert(0);
        r.first.col.get_or_insert(0);
        end.row.get_or_insert(height.saturating_sub(1));
        end.col.get_or_insert(width.saturating_sub(1));
    }
    r.file = None;
    r.sheet = Some(sheet_id(id));
    r.label()
}
#[derive(Default)]
struct Dependency {
    edges: Vec<(usize, Rect)>,
    missing: bool,
    stale: bool,
}
fn affected(edges: &[(usize, Rect)], targets: &BTreeSet<Key>) -> bool {
    edges.iter().any(|&(s, [a, b, c, d])| {
        targets
            .range((s, a, 0)..=(s, c, usize::MAX))
            .any(|&(_, _, col)| col >= b && col <= d)
    })
}
fn set_formula(m: &mut Model<'_>, (i, r, c): Key, formula: String) -> Result<(), String> {
    // IronCalc rejects a lone '=' before evaluation. Keep the draft in
    // Markdown and give only this cell a syntax error like other partial calls.
    let formula = if formula == "=" {
        "=#ERROR!".into()
    } else {
        formula
    };
    m.update_cell_with_formula(i as u32, r as i32 + 1, c as i32 + 1, formula)
}
pub fn evaluate(
    book: &mut Workbook,
    files: &[GridFile],
    volatile: bool,
    refresh: &[Key],
    warnings: &mut Vec<String>,
) -> Result<(), String> {
    if !book.tables.iter().any(|t| {
        !t.formats.is_empty()
            || t.rows
                .iter()
                .flatten()
                .any(|v| v.formula.is_some() || v.spill.is_some())
    }) {
        return Ok(());
    }
    let mut m = Model::new_empty("Cerudew", "en", "UTC", "en")?;
    let mut samples = Samples::default();
    let mut deps = BTreeMap::<Key, Dependency>::new();
    let mut formulas = BTreeMap::<Key, String>::new();
    let mut remote = BTreeMap::new();
    let mut next = book.tables.len();
    for i in 0..next {
        if i == 0 {
            m.rename_sheet_by_index(0, &sheet_id(0))?;
        } else {
            m.add_sheet(&sheet_id(i))?;
        }
    }
    for file in files {
        for s in &file.tables {
            if !s.named {
                continue;
            }
            let k = (file.path.clone(), s.name.to_lowercase());
            if let Some(existing) = remote.get_mut(&k) {
                *existing = None;
                continue;
            }
            let w = s.rows.iter().map(Vec::len).max().unwrap_or(0);
            remote.insert(k, Some((next, s.rows.len(), w, s.stale)));
            m.add_sheet(&sheet_id(next))?;
            for (r, row) in s.rows.iter().enumerate() {
                for (c, v) in row.iter().enumerate() {
                    literal(&mut m, (next, r, c), v, false)?;
                }
            }
            next += 1;
        }
    }
    for (i, t) in book.tables.iter().enumerate() {
        for (r, row) in t.rows.iter().enumerate() {
            for (c, v) in row.iter().enumerate() {
                let Some(f) = &v.formula else {
                    continue;
                };
                let key = (i, r, c);
                let mut d = Dependency::default();
                if !crate::dialect::bounded(f) {
                    deps.insert(key, d);
                    formulas.insert(key, "=#NUM!".to_owned());
                    continue;
                }
                let mapped = rewrite(f, |reference| {
                    if let (Some(path), Some(name)) = (&reference.file, &reference.sheet) {
                        let Some(Some((id, rows, cols, stale))) =
                            remote.get(&(path.clone(), name.to_lowercase()))
                        else {
                            d.missing = true;
                            return Some("#REF!".into());
                        };
                        d.stale |= *stale;
                        return Some(bind(reference, *id, *rows, *cols));
                    }
                    let id = if let Some(name) = &reference.sheet {
                        let Some(idx) = book.sheet_index(name) else {
                            d.missing = true;
                            return Some("#REF!".into());
                        };
                        idx
                    } else {
                        i
                    };
                    let target = &book.tables[id];
                    let (h, w) = (target.rows.len(), target.columns());
                    d.edges.push((id, reference.bounds(h, w)));
                    Some(bind(reference, id, h, w))
                });
                deps.insert(key, d);
                formulas.insert(key, mapped);
            }
        }
    }
    let mut stale = deps
        .iter()
        .filter(|(_, d)| d.missing || d.stale)
        .map(|(k, _)| *k)
        .collect::<BTreeSet<_>>();
    if !stale.is_empty() {
        loop {
            let len = stale.len();
            for (k, v) in &deps {
                if !stale.contains(k) && affected(&v.edges, &stale) {
                    stale.insert(*k);
                }
            }
            if len == stale.len() {
                break;
            }
        }
        warnings.push("stale_reference".into());
    }
    let mut queries = vec![];
    for (i, t) in book.tables.iter_mut().enumerate() {
        let google = t.calculation_mode(book.dialect.as_deref()) == TableCalc::Google;
        for r in 0..t.rows.len() {
            for c in 0..t.columns() {
                let key = (i, r, c);
                let keep_text = t.format(r, c) == "text";
                let v = &mut t.rows[r][c];
                if let Some(anchor) = v.spill.as_deref() {
                    let retained = cell_index(anchor)
                        .is_some_and(|(y, x)| deps.get(&(i, y, x)).is_some_and(|d| d.missing));
                    if !retained {
                        *v = Cell::default();
                        continue;
                    }
                    v.stale = true;
                }
                if let Some(f) = formulas.get(&key) {
                    v.stale = stale.contains(&key);
                    if deps[&key].missing {
                        if v.markdown.is_empty() {
                            v.markdown = "#REF!".into();
                        }
                    } else {
                        let saved = if volatile || refresh.contains(&key) {
                            &[][..]
                        } else {
                            &v.volatile
                        };
                        let mut translator = Translator {
                            google,
                            saved,
                            values: vec![],
                            samples: &mut samples,
                        };
                        let formula = translator.translate(f, 0);
                        let formula =
                            if crate::dialect::bounded(&formula) && formula.starts_with('=') {
                                formula
                            } else {
                                "=#NUM!".to_owned()
                            };
                        v.volatile = translator.values;
                        if formula.starts_with("=QUERY(") {
                            queries.push((key, formula));
                        } else {
                            set_formula(&mut m, key, formula)?;
                        }
                        continue;
                    }
                }
                if matches!(v.markdown.as_str(), "^" | "<") {
                    // A non-empty literal prevents array expansion over a merged cell.
                    m.update_cell_with_text(i as u32, r as i32 + 1, c as i32 + 1, "")?;
                } else if !v.empty() {
                    literal(&mut m, key, &v.value(keep_text), keep_text)?;
                }
            }
        }
    }
    let run = |m: &mut Model<'_>| {
        catch_unwind(AssertUnwindSafe(|| m.evaluate())).map_err(|_| "calculation_error".to_string())
    };
    run(&mut m)?;
    for (key, formula) in queries {
        let result = query::calculate(&m, &formula).unwrap_or_else(|_| "=#VALUE!".into());
        set_formula(&mut m, key, result)?;
        run(&mut m)?;
    }
    for index in m.get_all_cells() {
        let i = index.index as usize;
        if i >= book.tables.len() {
            continue;
        }
        let (r, c) = (index.row as usize - 1, index.column as usize - 1);
        let key = (i, r, c);
        if deps.get(&key).is_some_and(|d| d.missing) {
            continue;
        }
        let t = &mut book.tables[i];
        let mut output = formulas.contains_key(&key);
        if let Some(item) = m
            .workbook
            .worksheet(index.index)?
            .cell(index.row, index.column)
        {
            if let EngineCell::SpillCell { a, .. } = item.as_ref() {
                t.grow(r + 1, c + 1)?;
                let (y, x) = (a.0 as usize - 1, a.1 as usize - 1);
                t.rows[r][c].spill = Some(address(y, x));
                t.rows[r][c].stale = stale.contains(&(i, y, x));
                output = true;
            }
        }
        save_value(&m, key, t, output)?;
    }
    Ok(())
}
