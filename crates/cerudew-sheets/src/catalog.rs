//! A single catalog backs completion, help and executable examples. Columns
//! in functions.txt are signature, call and expected top-left result.
use cerudew_contract::sheets::GridFunction;
pub const EXAMPLES: &str = include_str!("functions.txt");
pub fn functions() -> Vec<GridFunction> {
    let mut group = "";
    let mut out = vec![];
    for line in EXAMPLES.lines() {
        if let Some(g) = line.strip_prefix('#') {
            group = g;
            continue;
        }
        let mut fields = line.split('|');
        let Some(signature) = fields.next() else {
            continue;
        };
        let Some(example) = fields.next() else {
            continue;
        };
        let Some((name, args)) = signature.split_once('(') else {
            continue;
        };
        let origin = if group == "sheets" {
            "google"
        } else if matches!(
            name,
            "LET"
                | "XLOOKUP"
                | "SUM"
                | "IF"
                | "FILTER"
                | "AVERAGE"
                | "MIN"
                | "MAX"
                | "SORT"
                | "UNIQUE"
                | "SUMIFS"
                | "SUMIF"
                | "IFERROR"
                | "COUNT"
                | "COUNTIFS"
                | "COUNTIF"
                | "VLOOKUP"
                | "INDEX"
                | "TEXTJOIN"
                | "MATCH"
                | "TODAY"
                | "NOW"
        ) {
            "both"
        } else {
            "excel"
        };
        out.push(GridFunction {
            name: name.into(),
            group: group.into(),
            args: args.trim_end_matches(')').into(),
            example: format!("={example}"),
            origin: origin.into(),
        });
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::{command, patch_text, view};
    use cerudew_contract::sheets::GridAction;
    use std::collections::BTreeSet;
    #[test]
    fn examples_match_calculated_cells() {
        let mut names = BTreeSet::new();
        let mut failures = vec![];
        let mut mode = "excel";
        for line in EXAMPLES.lines() {
            if line.starts_with('#') {
                mode = if line == "#sheets" { "google" } else { "excel" };
                continue;
            }
            if line.trim().is_empty() {
                continue;
            }
            let fields = line.split('|').collect::<Vec<_>>();
            assert_eq!(fields.len(), 3, "{line}");
            let (signature, call, want) = (fields[0], fields[1], fields[2]);
            let name = signature.split_once('(').unwrap().0;
            assert!(names.insert(name), "{name}");
            assert!(call.starts_with(&format!("{name}(")), "{call}");
            let doc=format!("<!-- c calc:{mode} -->\n\n| A | B | C | D | E | F |\n| - | - | - | - | - | - |\n| 1 | 10 | Red | | | <!-- c ={call} --> |\n| 2 | 20 | Blue | | | |\n| 3 | 30 | Red | | | |");
            let result = command(&doc, GridAction::Recalculate { volatile: true }, &[])
                .unwrap_or_else(|e| panic!("{call} {e}"));
            let text = patch_text(&doc, &result).unwrap();
            let g = view(&text);
            let got = &g.tables[0].rows[1][5].text;
            let pass = match (got.parse::<f64>(), want.parse::<f64>()) {
                (Ok(a), Ok(b)) => (a - b).abs() <= 1e-6 * b.abs().max(1.),
                (Ok(n), _) if want == "positive" => n > 0.,
                (Ok(n), _) if want == "random" => (0.0..1.).contains(&n),
                _ => got == want,
            };
            if !pass {
                failures.push(format!("{call} got {got:?}, expected {want}"));
            }
        }
        assert_eq!(names.len(), functions().len());
        assert!(
            failures.is_empty() && names.len() >= 400,
            "{}/{} passed\n{}",
            names.len() - failures.len(),
            names.len(),
            failures.join("\n")
        );
    }
}
