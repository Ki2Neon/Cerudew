//! Source discovery is independent of syntax highlighting grammars. Ranges
//! are half-open UTF-16 offsets. Never derive them from rendered text.
use super::{param_spec, trim_cerudew_quotes, CodeBlockKind, FormatDocument, Range};
use crate::cerudew_syntax::mask_comments;
use crate::editor_color::{fixed_css, is_value_function, shadow_parts};

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Context {
    Prose,
    Code,
    Css,
    Html,
    Cerudew,
}

impl Context {
    pub(super) fn code(kind: &CodeBlockKind<'_>) -> Self {
        let CodeBlockKind::Fenced(info) = kind else {
            return Self::Code;
        };
        match info
            .split_whitespace()
            .next()
            .unwrap_or_default()
            .to_ascii_lowercase()
            .as_str()
        {
            "css" | "scss" | "less" | "sass" => Self::Css,
            "html" | "svg" | "xml" => Self::Html,
            "cerudew" => Self::Cerudew,
            _ => Self::Code,
        }
    }
}

impl FormatDocument {
    pub fn edit_colors(&self) -> Vec<(usize, usize, String)> {
        let mut result = Vec::new();
        let mut emit = |from: usize, to: usize, css: String| {
            result.push((self.utf16(from), self.utf16(to), css));
        };
        for marker in &self.markers {
            for token in &marker.tokens {
                let Some(spec) = param_spec(&token.key) else {
                    continue;
                };
                if !matches!(spec.rule, "color" | "shadow") {
                    continue;
                }
                let raw = &self.text[token.value_start..token.span.end];
                let visible = mask_comments(raw);
                let value = trim_cerudew_quotes(&visible).trim();
                let mut add = |part: &str| {
                    if let Some(css) = fixed_css(part) {
                        let from = token.value_start
                            + (part.as_ptr() as usize - visible.as_ptr() as usize);
                        emit(from, from + part.len(), css);
                    }
                };
                if spec.rule == "shadow" {
                    for part in shadow_parts(value) {
                        add(part);
                    }
                } else {
                    add(value);
                }
            }
        }
        for range in &self.runs {
            scan(&self.text, range, Context::Prose, &mut emit);
        }
        for (range, context) in &self.color_examples {
            scan(&self.text, range, *context, &mut emit);
        }
        result.sort_unstable_by_key(|hit| hit.0);
        result.dedup_by_key(|hit| hit.0);
        result
    }
}

fn ident(c: u8) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_')
}

fn function_end(bytes: &[u8], open: usize) -> usize {
    let mut depth = 1;
    for (i, &b) in bytes.iter().enumerate().skip(open + 1) {
        match b {
            b'(' => depth += 1,
            b')' => {
                depth -= 1;
                if depth == 0 {
                    return i + 1;
                }
            }
            _ => {}
        }
    }
    bytes.len()
}

fn property(name: &str) -> &str {
    name.trim_end_matches([' ', '\t', '"', '\''])
        .rsplit(|c: char| !c.is_ascii_alphanumeric() && !matches!(c, '-' | '_'))
        .next()
        .unwrap_or_default()
}

fn color_property(name: &str) -> bool {
    let key = property(name).to_ascii_lowercase();
    key.starts_with("--")
        || key.ends_with("-color")
        || key.ends_with("_color")
        || key.ends_with("_background")
        || matches!(
            key.as_str(),
            "color"
                | "background"
                | "backgroundcolor"
                | "bg"
                | "fill"
                | "stroke"
                | "border"
                | "outline"
                | "shadow"
                | "box-shadow"
                | "text-shadow"
                | "background-image"
                | "text-decoration"
                | "bgcolor"
                | "bordercolor"
                | "caret-color"
        )
}

fn path(before: &str) -> bool {
    let word = before
        .rsplit([' ', '\t', '\n', '"', '\'', '(', ')', '<', '>', ',', ';'])
        .next()
        .unwrap_or_default();
    if word.contains(['/', '\\']) || word.contains("www.") {
        return true;
    }
    let attr = before.trim_end_matches([' ', '\t', '\'', '"']);
    attr.ends_with("](")
        || attr.strip_suffix('=').is_some_and(|name| {
            matches!(
                property(name).to_ascii_lowercase().as_str(),
                "href" | "src" | "id" | "poster" | "srcset"
            )
        })
}

fn scan(
    source: &str,
    range: &Range<usize>,
    context: Context,
    emit: &mut impl FnMut(usize, usize, String),
) {
    let raw = &source[range.clone()];
    if context == Context::Prose && !raw.contains(['#', '(', ':', '=']) {
        return;
    }
    if context == Context::Html && raw.trim_start().starts_with("<!--") {
        return;
    }
    let masked = (context == Context::Cerudew).then(|| mask_comments(raw));
    let s = masked.as_deref().unwrap_or(raw);
    let b = s.as_bytes();
    let mut i = 0;
    let mut color_value = false;
    let mut boundary = 0;
    while i < b.len() {
        let start = i;
        if b[i..].starts_with(b"/*") {
            i = s[i + 2..].find("*/").map_or(b.len(), |len| i + len + 4);
            continue;
        }
        let hash = b[i] == b'#';
        if !hash && !ident(b[i]) {
            match b[i] {
                b':' | b'=' => color_value = color_property(&s[..i]),
                b';' | b'{' | b'}' | b'>' | b'\n' => color_value = false,
                _ => {}
            }
            i += 1;
            continue;
        }
        if hash {
            i += 1;
        }
        while i < b.len() && ident(b[i]) {
            i += 1;
        }
        let token = &s[start..i];
        let at = range.start + start;
        let prev = at
            .checked_sub(1)
            .and_then(|n| source.as_bytes().get(n))
            .copied();
        if prev.is_some_and(|c| ident(c) || matches!(c, b'#' | b'\\')) {
            continue;
        }
        let before = &s[..start];
        if hash {
            if !matches!(token.len(), 4 | 5 | 7 | 9)
                || path(before)
                || (prev == Some(b'&') && b.get(i) == Some(&b';'))
            {
                continue;
            }
            // A CSS ID (including a selector list or a pseudo-class) precedes
            // the opening brace. Reuse lookahead for every hash in the rule.
            if boundary < i {
                boundary = s[i..]
                    .find(['{', '}', ';', '<', '\n'])
                    .map_or(b.len(), |n| i + n);
            }
            if b.get(boundary) == Some(&b'{')
                || s[i..].trim_start().starts_with('{')
                || (b.get(i) == Some(&b'.') && b.get(i + 1).is_some_and(u8::is_ascii_alphabetic))
                || (context == Context::Css && matches!(b.get(i), Some(b':' | b'[' | b'>')))
            {
                continue;
            }
        } else if b.get(i) == Some(&b'(') {
            if ["var", "color-mix", "url", "light-dark", "calc"]
                .iter()
                .any(|name| token.eq_ignore_ascii_case(name))
            {
                i = function_end(b, i);
                continue;
            }
            if !is_value_function(token) {
                continue;
            }
            i = function_end(b, i);
            if b.get(i).is_some_and(|c| ident(*c)) || path(before) {
                continue;
            }
        } else {
            if token.len() > 20
                || !token.as_bytes()[0].is_ascii_alphabetic()
                || (context == Context::Prose && !color_value)
            {
                continue;
            }
            let standalone = matches!(context, Context::Code | Context::Css | Context::Cerudew)
                && matches!(
                    before
                        .trim_end_matches([' ', '\t', '\x60', '"', '\''])
                        .as_bytes()
                        .last(),
                    None | Some(b'\n')
                )
                && matches!(
                    s[i..]
                        .trim_start_matches([' ', '\t', '\x60', '"', '\''])
                        .as_bytes()
                        .first(),
                    None | Some(b'\r' | b'\n')
                );
            if !(standalone || color_value) || path(before) {
                continue;
            }
        }
        let value = &s[start..i];
        let visible = value.contains("/*").then(|| mask_comments(value));
        if let Some(css) = fixed_css(visible.as_deref().unwrap_or(value)) {
            emit(at, at + value.len(), css);
            if context == Context::Prose {
                color_value = false;
            }
        }
    }
}
