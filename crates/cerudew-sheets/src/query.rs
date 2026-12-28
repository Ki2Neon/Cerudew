//! Local QUERY evaluator. Input is one bounded range. No SQL, scripts, files or
//! network are passed to a third party. Results are escaped array constants.
use crate::dialect::arguments;
use cerudew_core::sheets::{col_number, references, MAX_CELLS};
use ironcalc_base::{cell::CellValue, Model};
use regex::Regex;
use std::{
    cmp::Ordering,
    collections::{BTreeMap, BTreeSet},
    sync::LazyLock,
};
static CLAUSE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(select|where|group\s+by|order\s+by|pivot|offset|limit|label|format)\b")
        .unwrap()
});
static CONDITION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^\s*([a-z]+\d*)\s*(is not null|is null|contains|starts with|ends with|matches|<>|!=|>=|<=|=|>|<)\s*(.*)$").unwrap()
});
static JOIN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\s+(and|or)\s+").unwrap());
fn compare(a: &str, b: &str) -> Ordering {
    match (a.parse::<f64>(), b.parse::<f64>()) {
        (Ok(x), Ok(y)) => x.total_cmp(&y),
        _ => a.cmp(b),
    }
}
fn idx(s: &str, left: usize, width: usize) -> Result<usize, String> {
    let s = s.trim().to_ascii_uppercase();
    let i = if let Some(n) = s.strip_prefix("COL") {
        n.parse::<usize>().ok().and_then(|n| n.checked_sub(1))
    } else {
        col_number(&s).and_then(|n| n.checked_sub(left))
    };
    i.filter(|c| *c < width)
        .ok_or_else(|| "query_column".into())
}
fn quote(value: &str) -> String {
    if let Ok(n) = value.parse::<f64>() {
        if n.is_finite() {
            return n.to_string();
        }
    }
    format!("\"{}\"", value.replace('"', "\"\""))
}
fn unquoted(s: &str) -> &str {
    s.trim().trim_matches(['\'', '"'])
}
fn aggregate(op: &str, rows: &[&Vec<String>], col: usize) -> String {
    let mut values = rows
        .iter()
        .map(|row| &row[col])
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>();
    values.sort_by(|a, b| compare(a, b));
    let numeric = values
        .iter()
        .filter_map(|x| x.parse::<f64>().ok())
        .collect::<Vec<_>>();
    match op {
        "count" => values.len().to_string(),
        "sum" => numeric.iter().sum::<f64>().to_string(),
        "avg" if !numeric.is_empty() => {
            (numeric.iter().sum::<f64>() / numeric.len() as f64).to_string()
        }
        "max" => values.last().copied().cloned().unwrap_or_default(),
        _ => values.first().copied().cloned().unwrap_or_default(),
    }
}
pub fn calculate(m: &Model<'_>, s: &str) -> Result<String, String> {
    let rest = s.strip_prefix("=QUERY(").ok_or("query")?;
    let (args, len) = arguments(rest).ok_or("query")?;
    if len != rest.len() || args.len() < 2 {
        return Err("query".into());
    }
    let refs = references(args[0]);
    let range = &refs.first().ok_or("query_range")?.1;
    let sheet = range
        .sheet
        .as_deref()
        .and_then(|s| s.strip_prefix("Cerudew_"))
        .and_then(|s| s.parse::<u32>().ok())
        .ok_or("query_range")?;
    let [top, left, bottom, right] = range.bounds(0, 0);
    let width = right - left + 1;
    if width.saturating_mul(bottom - top + 1) > MAX_CELLS {
        return Err("query_range".into());
    }
    let column = |s: &str| idx(s, left, width);
    let text = unquoted(args[1]).replace("\"\"", "\"");
    let hits = CLAUSE
        .find_iter(&text)
        .filter(|mat| text[..mat.start()].matches('\'').count().is_multiple_of(2))
        .collect::<Vec<_>>();
    let mut clauses = BTreeMap::new();
    for (i, mat) in hits.iter().enumerate() {
        let label = mat
            .as_str()
            .split_whitespace()
            .next()
            .unwrap()
            .to_ascii_lowercase();
        clauses.insert(
            label,
            text[mat.end()..hits.get(i + 1).map_or(text.len(), |n| n.start())].trim(),
        );
    }
    let clause = |key: &str| clauses.get(key).copied().unwrap_or("");
    let mut rows = vec![];
    for y in top..=bottom {
        let mut row = vec![];
        for x in left..=right {
            row.push(
                match m.get_cell_value_by_index(sheet, y as i32 + 1, x as i32 + 1)? {
                    CellValue::Number(v) => v.to_string(),
                    CellValue::String(v) => v,
                    CellValue::Boolean(v) => v.to_string(),
                    CellValue::None => String::new(),
                },
            );
        }
        rows.push(row);
    }
    let headers = args
        .get(2)
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or_else(|| {
            usize::from(
                rows.len() > 1
                    && rows[0].iter().all(|v| v.parse::<f64>().is_err())
                    && rows[1].iter().any(|v| v.parse::<f64>().is_ok()),
            )
        });
    if headers > rows.len() {
        return Err("query_headers".into());
    }
    let head = if headers > 0 {
        rows[headers - 1].clone()
    } else {
        vec![String::new(); width]
    };
    rows.drain(..headers);
    let mut conditions = vec![];
    if !clause("where").is_empty() {
        let expr = clause("where");
        let mut start = 0;
        let mut join = false;
        for end in JOIN
            .find_iter(expr)
            .map(|m| (m.start(), m.end()))
            .chain([(expr.len(), expr.len())])
        {
            let cap = CONDITION
                .captures(&expr[start..end.0])
                .ok_or("query_where")?;
            let col = column(&cap[1])?;
            let op = cap[2].to_ascii_lowercase();
            let arg = unquoted(&cap[3]).to_string();
            let regex = if op == "matches" {
                Some(Regex::new(&arg).map_err(|_| "query_regex")?)
            } else {
                None
            };
            conditions.push((join, col, op, arg, regex));
            join = expr[end.0..end.1].trim().eq_ignore_ascii_case("or");
            start = end.1;
        }
    }
    rows.retain(|row| {
        conditions.iter().fold(true, |prior, (or, i, op, arg, re)| {
            let value = &row[*i];
            let order = compare(value, arg);
            let pass = match op.as_str() {
                "is null" => value.is_empty(),
                "is not null" => !value.is_empty(),
                "contains" => value.contains(arg),
                "starts with" => value.starts_with(arg),
                "ends with" => value.ends_with(arg),
                "matches" => re.as_ref().is_some_and(|r| r.is_match(value)),
                "=" => order.is_eq(),
                "<>" | "!=" => order.is_ne(),
                ">" => order.is_gt(),
                "<" => order.is_lt(),
                ">=" => order.is_ge(),
                _ => order.is_le(),
            };
            if *or {
                prior || pass
            } else {
                prior && pass
            }
        })
    });
    let mut selected = vec![];
    if matches!(clause("select"), "" | "*") {
        for i in 0..width {
            selected.push((String::new(), i, cerudew_core::sheets::column(i + left)));
        }
    } else {
        for item in clause("select").split(',').map(str::trim) {
            let (op, name) = item
                .split_once('(')
                .map_or(("", item), |(op, col)| (op, col.trim_end_matches(')')));
            let op = op.trim().to_ascii_lowercase();
            if !matches!(op.as_str(), "" | "sum" | "count" | "min" | "max" | "avg") {
                return Err("query_operation".into());
            }
            selected.push((op, column(name)?, item.to_string()));
        }
    }
    let group = clause("group")
        .split(',')
        .filter(|v| !v.is_empty())
        .map(column)
        .collect::<Result<Vec<_>, _>>()?;
    let pivot = (!clause("pivot").is_empty())
        .then(|| column(clause("pivot")))
        .transpose()?;
    let pivots = if let Some(c) = pivot {
        rows.iter()
            .map(|r| r[c].clone())
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect()
    } else {
        vec![String::new()]
    };
    let mut groups = BTreeMap::<Vec<String>, Vec<&Vec<String>>>::new();
    let grouped = !group.is_empty() || selected.iter().any(|(op, _, _)| !op.is_empty());
    for (id, row) in rows.iter().enumerate() {
        let key = if grouped {
            group.iter().map(|&c| row[c].clone()).collect()
        } else {
            vec![format!("{id:010}")]
        };
        groups.entry(key).or_default().push(row);
    }
    if groups
        .len()
        .saturating_mul(selected.len())
        .saturating_mul(pivots.len())
        > MAX_CELLS
    {
        return Err("query_range".into());
    }
    let mut columns = vec![];
    let mut labels = vec![];
    for (op, i, item) in selected {
        let label = clause("label")
            .split(',')
            .filter_map(|s| s.trim().split_once(' '))
            .find(|(k, _)| k.eq_ignore_ascii_case(&item))
            .map(|(_, v)| unquoted(v).to_string())
            .unwrap_or_else(|| {
                if op.is_empty() {
                    head[i].clone()
                } else {
                    format!("{op} {}", head[i]).trim().to_string()
                }
            });
        for p in &pivots {
            labels.push(format!("{p} {label}").trim().to_string());
            columns.push((op.clone(), i, item.clone(), p));
            if op.is_empty() {
                break;
            }
        }
    }
    let mut data = vec![];
    for group in groups.values() {
        let mut row = vec![];
        for (op, col, _, p) in &columns {
            if op.is_empty() {
                row.push(group[0][*col].clone());
                continue;
            }
            if let Some(i) = pivot {
                let matching = group
                    .iter()
                    .copied()
                    .filter(|r| r[i] == **p)
                    .collect::<Vec<_>>();
                row.push(aggregate(op, &matching, *col));
            } else {
                row.push(aggregate(op, group, *col));
            }
        }
        data.push(row);
    }
    for order in clause("order").split(',').rev().filter(|s| !s.is_empty()) {
        let mut terms = order.split_whitespace();
        let name = terms.next().ok_or("query_order")?;
        let desc = terms.next().is_some_and(|d| d.eq_ignore_ascii_case("desc"));
        let c = columns
            .iter()
            .position(|(_, _, item, _)| item.eq_ignore_ascii_case(name))
            .ok_or("query_order")?;
        data.sort_by(|a, b| {
            let cmp = compare(&a[c], &b[c]);
            if desc {
                cmp.reverse()
            } else {
                cmp
            }
        });
    }
    let offset = clause("offset").parse::<usize>().unwrap_or(0);
    let limit = clause("limit").parse::<usize>().unwrap_or(usize::MAX);
    let mut output = vec![];
    if labels.iter().any(|v| !v.is_empty()) {
        output.push(labels);
    }
    output.extend(data.into_iter().skip(offset).take(limit));
    if output.is_empty() {
        return Ok("=#N/A".into());
    }
    let array = output
        .iter()
        .map(|r| r.iter().map(|v| quote(v)).collect::<Vec<_>>().join(","))
        .collect::<Vec<_>>()
        .join(";");
    Ok(format!("={{{array}}}"))
}
