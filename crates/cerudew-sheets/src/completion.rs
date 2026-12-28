//! Source-editor completion uses raw Markdown offsets. Decoding entities or
//! reserializing the cell here would move the caret in the user's document.
use cerudew_contract::sheets::GridFormulaCompletion;
use cerudew_core::sheets::{cell_directive_body, references, Cell};
use std::sync::OnceLock;

fn byte_at(text: &str, mut position: usize) -> Option<usize> {
    for (byte, ch) in text.char_indices() {
        if position == 0 {
            return Some(byte);
        }
        position = position.checked_sub(ch.len_utf16())?;
    }
    (position == 0).then_some(text.len())
}

fn quoted(text: &str) -> bool {
    let mut quote = None;
    for ch in text.chars() {
        if quote == Some(ch) {
            quote = None;
        } else if quote.is_none() && matches!(ch, '"' | '\'') {
            quote = Some(ch);
        }
    }
    quote.is_some()
}

fn identifier(ch: char) -> bool {
    ch.is_ascii_alphanumeric() || matches!(ch, '_' | '.')
}

/// None means ordinary Markdown. Suppress other completion providers inside
/// a formula even when a literal, a reference or a partial name has no match.
pub fn formula(cell: &str, position: usize) -> Option<GridFormulaCompletion> {
    let at = byte_at(cell, position)?;
    let (before, body) = cell[..at].rsplit_once("<!--")?;
    let left = cell_directive_body(body)?.strip_prefix('=')?;
    if left.contains("-->") || before.bytes().rev().take_while(|b| *b == b'\\').count() % 2 == 1 {
        return None;
    }
    let right = if let Some((right, _)) = cell[at..].split_once("-->") {
        // A completed comment must be the cell's actual formula, not an
        // example in inline code or text followed by a different formula.
        let parsed = Cell::parse(cell);
        if parsed.formula.is_none() || parsed.markdown.len() > before.trim().len() {
            return None;
        }
        right
    } else {
        // Allow the first '=' before the closing marker has been typed.
        &cell[at..]
    };
    let mut result = GridFormulaCompletion {
        from: position,
        to: position,
        has_arguments: false,
        candidates: vec![],
    };
    let start = left.trim_end_matches(identifier);
    let prefix = &left[start.len()..];
    let rest = right.trim_start_matches(identifier);
    if quoted(left)
        || (prefix.is_empty() && !left.trim().is_empty())
        || start.ends_with(['$', '!', ':'])
        || rest.starts_with(['!', '$', ':'])
        || references(&cell[at - left.len()..at + right.len()])
            .iter()
            .any(|(span, _)| span.start <= left.len() && left.len() <= span.end)
    {
        return Some(result);
    }
    // Only ASCII belongs to function identifiers, so the lengths of the two
    // portions of the name agree in UTF-8 and the editor's UTF-16 coordinates.
    result.from -= prefix.len();
    result.to += right.len() - rest.len();
    result.has_arguments = rest.trim_start().starts_with('(');
    static NAMES: OnceLock<Vec<String>> = OnceLock::new();
    let names = NAMES.get_or_init(|| {
        crate::catalog::functions()
            .into_iter()
            .map(|f| f.name)
            .collect()
    });
    let query = prefix.to_ascii_uppercase();
    result.candidates = names
        .iter()
        .enumerate()
        .filter_map(|(index, name)| name.starts_with(&query).then_some(index))
        .collect();
    Some(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(marked: &str) -> Option<GridFormulaCompletion> {
        let (left, right) = marked.split_once('¦').unwrap();
        formula(&format!("{left}{right}"), left.encode_utf16().count())
    }

    #[test]
    fn first_equals_lists_the_shared_catalogue() {
        let count = crate::catalog::functions().len();
        for source in ["<!-- c =¦ -->", "1<!-- cerudew =¦", "<!--c =¦ -->"] {
            let result = at(source).unwrap();
            assert_eq!(result.candidates, (0..count).collect::<Vec<_>>());
            assert_eq!(result.from, result.to);
            assert!(!result.has_arguments);
        }
    }

    #[test]
    fn replace_only_the_function_name_in_the_original_utf16_source() {
        let head = "📊12<!-- cerudew =IF(A2>1,\"🐈&amp;\",";
        let result = at(&format!("{head}su¦mx(A2:B2)) --><!-- c @raw:12 -->")).unwrap();
        assert_eq!(result.from, head.encode_utf16().count());
        assert_eq!(result.to, result.from + 4);
        assert!(result.has_arguments);
        let catalog = crate::catalog::functions();
        assert!(result.candidates.iter().any(|&i| catalog[i].name == "SUM"));
        assert!(result
            .candidates
            .iter()
            .all(|&i| catalog[i].name.starts_with("SU")));
        let dotted = at("<!-- c =ceiling.m¦ -->").unwrap();
        assert_eq!(catalog[dotted.candidates[0]].name, "CEILING.MATH");
    }

    #[test]
    fn ignore_literals_references_and_unrelated_comments() {
        for source in [
            "=S¦",
            "<!-- c @raw:=S¦ -->",
            "<!-- c table_name:\"=S¦\" -->",
            "\\<!-- c =S¦ -->",
            "<!-- c =S¦ --> text",
            "<!-- c =1 --> ¦",
        ] {
            assert_eq!(at(source), None, "{source}");
        }
        for source in [
            "<!-- c =\"S¦\" -->",
            "<!-- c =IF(A1,\"a\"\"S¦\",1) -->",
            "<!-- c ='S¦ales'!A1 -->",
            "<!-- c =S¦ales!A1 -->",
            "<!-- c =S¦1 -->",
            "<!-- c =SUM(A1:SU¦) -->",
        ] {
            assert!(at(source).unwrap().candidates.is_empty(), "{source}");
        }
    }
}
