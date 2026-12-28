//! Read-only editor projection of the same physical groups and Markdown
//! containers as formatting. Ranges are half-open UTF-16, lines one-based.
use super::*;

#[derive(Debug)]
pub struct ScopeDelimiter {
    pub from: usize,
    pub opening: bool,
    pub depth: usize,
    pub partner: Option<usize>,
}

#[derive(Debug)]
pub struct DirectiveBinding {
    pub start: usize,
    pub end: usize,
    pub line: usize,
    pub last_line: usize,
    pub closed: bool,
    pub executable: bool,
    pub inline: bool,
    /// Position of the first marker, unique even for adjacent inline objects.
    pub group: usize,
    pub placement: &'static str,
    pub target: Option<&'static str>,
    pub layout_opening: bool,
    pub delimiter: Option<ScopeDelimiter>,
}

impl FormatDocument {
    fn delimiter_offset(&self, m: &Marker) -> usize {
        if m.kind == Kind::Open {
            self.utf16(m.args - 1)
        } else {
            let body = &self.text[m.args..m.span.end - 3];
            let masked = crate::cerudew_syntax::mask_comments(body);
            self.utf16(m.args + masked.len() - masked.trim_start().len())
        }
    }

    /// Keep unfinished comments available to the editor without turning
    /// them into a formatting layer, preset, or paired delimiter.
    pub fn directive_bindings(&self) -> Vec<DirectiveBinding> {
        let mut markers = self.markers.iter().enumerate().peekable();
        let mut result = Vec::new();
        for comment in &self.comments {
            let span = &comment.span;
            let marker = markers.next_if(|(_, m)| m.span.start == span.start);
            let raw = &self.text[span.start + 4..span.end - if comment.closed { 3 } else { 0 }];
            let Some(body) = super::super::parse_cerudew_directive_remainder(
                raw,
                &super::super::DEFAULT_CERUDEW_SCOPE_SYNTAX_CONFIG,
            ) else {
                continue;
            };
            let line = self.line(span.start);
            let inline = !comment.standalone;
            let group = (!inline && marker.is_some())
                .then(|| self.blocks.group(line))
                .flatten();
            let start = self.utf16(span.start);
            let mut binding = DirectiveBinding {
                start,
                end: self.utf16(span.end),
                line: line + 1,
                last_line: self.line(span.end.saturating_sub(1)) + 1,
                closed: comment.closed,
                executable: marker.is_some() || !(comment.closed || inline && raw.contains('\n')),
                inline,
                group: group
                    .and_then(|g| self.lines[g.first].marker)
                    .map_or(start, |i| self.utf16(self.markers[i].span.start)),
                placement: "single",
                target: None,
                layout_opening: false,
                delimiter: None,
            };
            if let Some((i, m)) = marker {
                match group.map(|g| g.target) {
                    Some(DirectiveTarget::Scope { layout }) => {
                        binding.placement = "scope";
                        binding.layout_opening =
                            m.kind == Kind::Open && (layout || self.layout_hints.contains(&i));
                    }
                    Some(DirectiveTarget::Definition) => binding.placement = "definition",
                    Some(DirectiveTarget::Element(n)) => {
                        binding.target = Some(self.lines[n].target)
                    }
                    Some(DirectiveTarget::Standalone(target)) => binding.target = Some(target),
                    _ if m.kind == Kind::Close => binding.placement = "close",
                    _ if m.kind == Kind::Open => binding.placement = "scope",
                    _ if inline => binding.target = m.sample().map(|d| d.target()),
                    _ => {}
                }
                if m.kind == Kind::Single && binding.placement == "single" {
                    // The last value may still contain the next unfinished
                    // key, e.g. "dummy_image:true w".
                    if let Some(sample) = m.tokens.iter().rev().find_map(|t| {
                        let (value, _) = t.value.split_once(char::is_whitespace)?;
                        Dummy::from_field(&t.key, value)
                    }) {
                        binding.target = Some(sample.target());
                    }
                }
                if matches!(m.kind, Kind::Open | Kind::Close) {
                    binding.delimiter = Some(ScopeDelimiter {
                        from: self.delimiter_offset(m),
                        opening: m.kind == Kind::Open,
                        depth: m.depth,
                        partner: m.pair.map(|p| self.delimiter_offset(&self.markers[p])),
                    });
                }
            } else if !comment.closed {
                let (args, opens, closes) = super::super::cerudew_scope_body(body);
                if opens {
                    binding.placement = "scope";
                } else if closes {
                    binding.placement = "close";
                } else {
                    let bundle = super::super::parse_cerudew_param_bundle(args);
                    binding.target = bundle.dummy.map(|d| d.target());
                }
            }
            result.push(binding);
        }
        result
    }
}
