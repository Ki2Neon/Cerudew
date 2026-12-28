//! Physical page projection. The host supplies measured sheets and local clock
//! components. No DOM, clock access or persistence lives in this module.
pub const VARIABLES: &[&str] = &[
    "page",
    "total",
    "abs_page",
    "abs_total",
    "date",
    "time",
    "datetime",
    "year",
    "month",
    "day",
    "hour",
    "minute",
    "second",
];

/// Shared lexical guard for prose, including bare URLs which CommonMark treats
/// as text. Markdown events separately protect code, math and link destinations.
pub(crate) fn variable_allowed(prefix: &str) -> bool {
    if prefix.bytes().rev().take_while(|&c| c == b'\\').count() % 2 == 1 {
        return false;
    }
    let token = prefix.rsplit(char::is_whitespace).next().unwrap_or("");
    !token.contains("://") && !token.starts_with("mailto:") && !token.starts_with("www.")
}

/// CodeMirror uses UTF-16 offsets. Only parse after an opening pair has been
/// typed. Restrict suggestions to text that can also become a rendered field.
pub fn variable_candidates(content: &str, from: usize) -> &'static [&'static str] {
    use pulldown_cmark::{Event, Parser, Tag, TagEnd};
    let mut remaining = from;
    let Some((start, _)) = content.char_indices().find(|&(_, ch)| {
        if remaining == 0 {
            return true;
        }
        remaining = remaining.saturating_sub(ch.len_utf16());
        false
    }) else {
        return &[];
    };
    let prefix = &content[..start];
    if !content[start..].starts_with("{{") || !variable_allowed(prefix) {
        return &[];
    }
    let line = prefix.rsplit('\n').next().unwrap_or("");
    if line
        .rsplit_once("](")
        .is_some_and(|(_, target)| !target.contains(')'))
    {
        return &[];
    }
    let mut literal = false;
    for (event, range) in
        Parser::new_ext(content, crate::render_markdown_preview::markdown_options())
            .into_offset_iter()
    {
        if range.start > start {
            break;
        }
        match event {
            Event::Start(Tag::CodeBlock(_) | Tag::Image { .. }) => literal = true,
            Event::End(TagEnd::CodeBlock | TagEnd::Image) => literal = false,
            Event::Text(_) if !literal && range.contains(&start) => return VARIABLES,
            _ => {}
        }
    }
    &[]
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PageRole {
    Header,
    Footer,
}

impl PageRole {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Header => "header",
            Self::Footer => "footer",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PageSide {
    Both,
    Left,
    Right,
}

impl PageSide {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Both => "both",
            Self::Left => "left",
            Self::Right => "right",
        }
    }
}

pub fn is_right(index: usize, right_binding: bool, cover: bool) -> bool {
    (index % 2 == 1) ^ right_binding ^ cover
}

/// Resolve a source page into the printable face of one sheet. Return indices
/// into the original block list so the WASM boundary never copies region HTML.
/// A side-specific empty block is a deliberate override of the shared one.
pub fn face<'a>(
    spread: bool,
    right: bool,
    right_binding: bool,
    inside: Option<&'a str>,
    outside: Option<&'a str>,
    blocks: &[(PageRole, PageSide)],
) -> (Option<&'a str>, Option<&'a str>, Vec<usize>, bool) {
    let side = if right {
        PageSide::Right
    } else {
        PageSide::Left
    };
    let (left_margin, right_margin) = match (spread, right) {
        (false, _) => (None, None),
        (true, true) => (inside, outside),
        (true, false) => (outside, inside),
    };
    let mut indices = Vec::new();
    for (index, &(role, target)) in blocks.iter().enumerate() {
        let visible = if target == PageSide::Both {
            !spread || !blocks.iter().any(|&(r, s)| r == role && s == side)
        } else {
            spread && target == side
        };
        if visible {
            indices.push(index);
        }
    }
    // Cover and parity affect the binding edge only on spreads.
    let inside_right = if spread { !right } else { right_binding };
    (left_margin, right_margin, indices, inside_right)
}

pub struct Counter<'a> {
    pub start: u32,
    pub reset: bool,
    pub count: bool,
    pub style: &'a str,
}

/// Logical numbers belong to reset-delimited groups. Uncounted sheets do
/// not advance the cursor. They still have a physical index.
pub fn numbers(configs: &[Counter<'_>]) -> Vec<[String; 4]> {
    let mut output = Vec::with_capacity(configs.len());
    let mut start = 0;
    while start < configs.len() {
        let end = configs[start + 1..]
            .iter()
            .position(|c| c.reset)
            .map_or(configs.len(), |n| start + n + 1);
        let group = &configs[start..end];
        let total = group.iter().filter(|c| c.count).count() as u64;
        let mut next = u64::from(configs[start].start);
        for config in group {
            output.push([
                format_number(next, config.style),
                format_number(total, config.style),
                (output.len() + 1).to_string(),
                configs.len().to_string(),
            ]);
            next += u64::from(config.count);
        }
        start = end;
    }
    output
}

fn format_number(mut n: u64, style: &str) -> String {
    if n == 0 {
        return "0".into();
    }
    let mut output = String::new();
    match style {
        "lower-alpha" | "upper-alpha" => {
            while n > 0 {
                n -= 1;
                output.insert(0, (b'A' + (n % 26) as u8) as char);
                n /= 26;
            }
        }
        "lower-roman" | "upper-roman" if n <= 3999 => {
            for (unit, token) in [
                (1000, "M"),
                (900, "CM"),
                (500, "D"),
                (400, "CD"),
                (100, "C"),
                (90, "XC"),
                (50, "L"),
                (40, "XL"),
                (10, "X"),
                (9, "IX"),
                (5, "V"),
                (4, "IV"),
                (1, "I"),
            ] {
                while n >= unit {
                    output.push_str(token);
                    n -= unit;
                }
            }
        }
        _ => return n.to_string(),
    }
    if style.starts_with("lower-") {
        output.make_ascii_lowercase();
    }
    output
}

pub fn clock_fields([y, m, d, h, min, s]: [u32; 6]) -> [String; 9] {
    let date = format!("{y:04}-{m:02}-{d:02}");
    let time = format!("{h:02}:{min:02}:{s:02}");
    let datetime = format!("{date} {time}");
    [
        date,
        time,
        datetime,
        format!("{y:04}"),
        format!("{m:02}"),
        format!("{d:02}"),
        format!("{h:02}"),
        format!("{min:02}"),
        format!("{s:02}"),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn candidates_only_in_markdown_text() {
        for source in [
            "**日本語😀{{}}**",
            "<!-- cerudew { page_role:header -->\n{{\n<!-- cerudew } -->",
            "| A |\n|---|\n| {{ |",
        ] {
            let at = source[..source.find("{{").unwrap()].encode_utf16().count();
            assert_eq!(variable_candidates(source, at), VARIABLES, "{source}");
        }
        for source in [
            r"\{{",
            "~~~\n{{\n~~~",
            "`{{}}`",
            "$x{{}}$",
            "![{{}}](a.png)",
            "[x](url/{{}})",
            "https://a/{{}}",
            "<!-- cerudew color:{{}} -->",
        ] {
            assert!(
                variable_candidates(source, source.find("{{").unwrap()).is_empty(),
                "{source}"
            );
        }
    }

    #[test]
    fn running_blocks_and_binding_edges_follow_physical_sides_only_in_spreads() {
        let blocks = [
            (PageRole::Header, PageSide::Both),
            (PageRole::Footer, PageSide::Both),
            (PageRole::Header, PageSide::Left),
        ];
        let (inside, outside) = (Some("20mm"), Some("10mm"));
        assert_eq!(
            face(false, false, false, inside, outside, &blocks),
            (None, None, vec![0, 1], false)
        );
        assert_eq!(
            face(false, true, true, inside, outside, &blocks),
            (None, None, vec![0, 1], true)
        );
        assert_eq!(
            face(true, false, false, inside, outside, &blocks),
            (outside, inside, vec![1, 2], true)
        );
        assert_eq!(
            face(true, true, true, inside, outside, &blocks),
            (inside, outside, vec![0, 1], false)
        );
    }

    #[test]
    fn binding_and_cover_change_physical_sides_only() {
        for (right, cover, first) in [
            (false, false, false),
            (false, true, true),
            (true, false, true),
            (true, true, false),
        ] {
            assert_eq!(is_right(0, right, cover), first);
            assert_eq!(is_right(1, right, cover), !first);
            assert_eq!(is_right(2, right, cover), first);
        }
    }
    #[test]
    fn group_totals_and_physical_counts_are_independent() {
        let c = |start, reset, count, style| Counter {
            start,
            reset,
            count,
            style,
        };
        let values = numbers(&[
            c(1, false, false, "decimal"),
            c(1, false, true, "decimal"),
            c(4, true, true, "lower-roman"),
            c(4, false, true, "upper-alpha"),
        ]);
        assert_eq!(values[1], ["1", "1", "2", "4"]);
        assert_eq!(values[2], ["iv", "ii", "3", "4"]);
        assert_eq!(values[3], ["E", "B", "4", "4"]);
        assert_eq!(
            clock_fields([2026, 1, 2, 3, 4, 5])[2],
            "2026-01-02 03:04:05"
        );
    }
}
