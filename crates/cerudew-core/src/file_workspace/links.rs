//! Source ranges, not rendered HTML. Patches apply only to the path bytes of
//! Markdown destinations. Offsets are bytes in the supplied (possibly CRLF) file.
use super::FileKind;
use percent_encoding::{percent_decode_str, percent_encode_byte};
use pulldown_cmark::{CowStr, Event, LinkType, Options, Parser, Tag, TagEnd};
use std::path::{Component, Path, PathBuf};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RelativeLink {
    pub start: usize,
    pub end: usize,
    pub path: String,
    /// Formula path literals have different quoting rules from Markdown URLs.
    pub formula: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LinkEdit {
    pub start: usize,
    pub end: usize,
    pub text: String,
}

fn decode(mut src: &str) -> Option<String> {
    // Markdown escapes protect the following punctuation, including a literal
    // percent sign. Decode only the intervening URL segments, exactly once.
    let mut bytes = Vec::with_capacity(src.len());
    while let Some(i) = src.find('\\') {
        bytes.extend(percent_decode_str(&src[..i]));
        src = &src[i + 1..];
        if let Some(&c) = src.as_bytes().first().filter(|c| c.is_ascii_punctuation()) {
            bytes.push(c);
            src = &src[1..];
        } else {
            bytes.push(b'\\');
        }
    }
    bytes.extend(percent_decode_str(src));
    String::from_utf8(bytes).ok()
}

fn encode(s: &str) -> String {
    // Preserve readable Unicode in Markdown. Only escape ASCII delimiters.
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if c.is_ascii_control() || " %()#?<>\"\\[]|&".contains(c) {
            out.push_str(percent_encode_byte(c as u8));
        } else {
            out.push(c);
        }
    }
    out
}

fn destination(
    source: &str,
    span: std::ops::Range<usize>,
    parsed: &str,
    reference: bool,
) -> Option<RelativeLink> {
    if parsed.is_empty() || parsed.starts_with(['#', '?', '/', '\\']) {
        return None;
    }
    let raw = source.get(span.clone())?;
    let delimiter = if reference { "]:" } else { "](" };
    for (i, _) in raw.match_indices(delimiter) {
        let rest = raw[i + 2..].trim_start();
        let angled = rest.starts_with('<');
        let rest = rest.strip_prefix('<').unwrap_or(rest);
        let offset = span.end - rest.len();
        let mut depth = 0;
        let mut end = rest.len();
        let mut escaped = false;
        for (j, c) in rest.char_indices() {
            if escaped {
                escaped = false;
                continue;
            }
            if c == '\\' {
                escaped = true;
                continue;
            }
            if angled {
                if c == '>' {
                    end = j;
                    break;
                }
            } else if c.is_whitespace() || (c == ')' && depth == 0) {
                end = j;
                break;
            } else if c == '(' {
                depth += 1;
            } else if c == ')' {
                depth -= 1;
            }
        }
        let url = &rest[..end];
        if url != parsed && decode(url) != decode(parsed) {
            continue;
        }
        let path = url.split(['#', '?']).next()?;
        let decoded = decode(path)?;
        if decoded.is_empty() || decoded.starts_with(['/', '\\']) || decoded.contains([':', '\0']) {
            return None;
        }
        return Some(RelativeLink {
            start: offset,
            end: offset + path.len(),
            formula: false,
            path: decoded.replace('\\', "/"),
        });
    }
    None
}

pub fn index_relative_links(source: &str) -> Vec<RelativeLink> {
    let parser = Parser::new_ext(
        source,
        Options::ENABLE_TABLES | Options::ENABLE_FOOTNOTES | Options::ENABLE_TASKLISTS,
    );
    let mut out = parser
        .reference_definitions()
        .iter()
        .filter_map(|(_, def)| destination(source, def.span.clone(), &def.dest, true))
        .collect::<Vec<_>>();
    // Delimiters can occur inside a label (code or nested image) and in
    // quoted titles. Start at the end of the last parsed child of the label.
    let mut labels: Vec<(usize, Option<CowStr<'_>>)> = vec![];
    for (event, span) in parser.into_offset_iter() {
        if matches!(event, Event::End(TagEnd::Link | TagEnd::Image)) {
            if let Some((start, Some(dest))) = labels.pop() {
                if let Some(link) = destination(source, start..span.end, &dest, false) {
                    out.push(link);
                }
            }
        }
        if let Some((end, _)) = labels.last_mut() {
            *end = (*end).max(span.end);
        }
        if let Event::Start(
            Tag::Link {
                link_type,
                dest_url,
                ..
            }
            | Tag::Image {
                link_type,
                dest_url,
                ..
            },
        ) = event
        {
            labels.push((
                span.start,
                (link_type == LinkType::Inline).then_some(dest_url),
            ));
        }
    }
    if source.contains("'[") && source.contains("<!--") {
        for (start, end, path) in crate::sheets::file_links(source) {
            if !path.is_empty() && !path.starts_with(['/', '\\']) && !path.contains([':', '\0']) {
                out.push(RelativeLink {
                    start,
                    end,
                    path: path.replace('\\', "/"),
                    formula: true,
                });
            }
        }
    }
    out.sort_unstable_by_key(|l| l.start);
    out.dedup_by_key(|l| l.start);
    out
}

pub fn normalize_path(path: &Path) -> Option<PathBuf> {
    let mut result = PathBuf::new();
    for part in path.components() {
        match part {
            Component::ParentDir => {
                if !result.pop() {
                    return None;
                }
            }
            Component::CurDir => (),
            p => result.push(p.as_os_str()),
        }
    }
    Some(result)
}

pub fn relocate_path(path: &Path, moves: &[(PathBuf, PathBuf)]) -> PathBuf {
    for (from, to) in moves {
        if let Ok(suffix) = path.strip_prefix(from) {
            return if suffix.as_os_str().is_empty() {
                to.clone()
            } else {
                to.join(suffix)
            };
        }
        #[cfg(windows)]
        {
            let n = from.components().count();
            if path.components().count() >= n
                && path
                    .components()
                    .zip(from.components())
                    .all(|(a, b)| a.as_os_str().eq_ignore_ascii_case(b.as_os_str()))
            {
                let mut result = to.clone();
                result.extend(path.components().skip(n));
                return result;
            }
        }
    }
    path.to_path_buf()
}

/// Both paths must be in the same native namespace. A drive change cannot be
/// represented by a Markdown relative destination.
pub fn relative_url(document: &Path, target: &Path) -> Option<String> {
    relative_path(document, target).map(|path| encode(&path))
}

pub fn relative_path(document: &Path, target: &Path) -> Option<String> {
    let dir = document.parent()?;
    let shared = dir
        .components()
        .zip(target.components())
        .take_while(|(a, b)| a == b)
        .count();
    if shared == 0 && (dir.is_absolute() || target.is_absolute()) {
        return None;
    }
    let mut parts = vec![".."; dir.components().count() - shared];
    for part in target.components().skip(shared) {
        match part {
            Component::Normal(s) => parts.push(s.to_str()?),
            _ => return None,
        }
    }
    Some(if parts.is_empty() {
        ".".into()
    } else {
        parts.join("/")
    })
}

pub fn insertion(document: &Path, target: &Path) -> Option<String> {
    let url = relative_url(document, target)?;
    let kind = FileKind::of(target);
    let image = kind.is_asset();
    let name = if image || kind == FileKind::Markdown {
        target.file_stem()?
    } else {
        target.file_name()?
    };
    let label = name
        .to_str()?
        .replace('\\', "\\\\")
        .replace('[', "\\[")
        .replace(']', "\\]");
    Some(format!("{}[{label}]({url})", if image { "!" } else { "" }))
}

pub fn link_edits(
    document: &Path,
    links: &[RelativeLink],
    moves: &[(PathBuf, PathBuf)],
) -> Result<Vec<LinkEdit>, PathBuf> {
    let next = relocate_path(document, moves);
    let Some(parent) = document.parent() else {
        return Ok(vec![]);
    };
    let mut edits = vec![];
    for link in links {
        let Some(target) = normalize_path(&parent.join(&link.path)) else {
            continue;
        };
        let new_target = relocate_path(&target, moves);
        if next.parent() == Some(parent) && new_target == target {
            continue;
        }
        if next
            .parent()
            .and_then(|p| normalize_path(&p.join(&link.path)))
            .as_ref()
            == Some(&new_target)
        {
            continue;
        }
        let path = relative_path(&next, &new_target).ok_or(new_target)?;
        let mut text = if link.formula {
            crate::sheets::formula_path(&path)
        } else {
            encode(&path)
        };
        if link.path.starts_with("./") && !text.starts_with("../") {
            text.insert_str(0, "./");
        }
        if link.path.ends_with('/') && !text.ends_with('/') {
            text.push('/');
        }
        edits.push(LinkEdit {
            start: link.start,
            end: link.end,
            text,
        });
    }
    Ok(edits)
}

pub fn apply_link_edits(source: &str, edits: &[LinkEdit]) -> String {
    let mut result = String::with_capacity(source.len());
    let mut pos = 0;
    for e in edits {
        result.push_str(&source[pos..e.start]);
        result.push_str(&e.text);
        pos = e.end;
    }
    result.push_str(&source[pos..]);
    result
}

/// One image occurrence, independent of its possibly shared link definition.
/// The replacement is a single UTF-16 edit against the pinned document.
#[derive(Clone, Debug, PartialEq)]
pub struct ImageReference {
    pub path: String,
    pub from: u32,
    pub to: u32,
    prefix: String,
    suffix: String,
}
impl ImageReference {
    pub fn replace(&self, url: &str) -> String {
        format!("{}{}{}", self.prefix, url, self.suffix)
    }
}
#[derive(Clone, Copy, Debug)]
pub enum ImagePosition {
    Utf16(u32),
    /// One-based document line and zero-based image ordinal on this line.
    Preview(u32, u32),
}

pub fn image_reference(source: &str, position: ImagePosition) -> Option<ImageReference> {
    let parser = Parser::new_ext(source, crate::render_markdown_preview::markdown_options());
    let mut ordinal = 0;
    let (line_start, line_end) = match position {
        ImagePosition::Preview(line, _) => {
            let start = match line {
                0 => return None,
                1 => 0,
                n => source.match_indices('\n').nth(n as usize - 2)?.0 + 1,
            };
            (
                start,
                source[start..]
                    .find('\n')
                    .map(|n| n + start)
                    .unwrap_or(source.len()),
            )
        }
        ImagePosition::Utf16(offset) => {
            let mut units = 0;
            let mut byte = 0;
            for c in source.chars() {
                if units >= offset as usize {
                    break;
                }
                units += c.len_utf16();
                byte += c.len_utf8();
            }
            if units != offset as usize {
                return None;
            }
            (byte, byte)
        }
    };
    for (event, span) in parser.into_offset_iter() {
        if span.start > line_end {
            break;
        }
        let Event::Start(Tag::Image {
            link_type,
            dest_url,
            title,
            ..
        }) = event
        else {
            continue;
        };
        match position {
            ImagePosition::Utf16(_) => {
                // Pulldown offsets are half-open. At a shared boundary
                // the opening '!' belongs to the next image.
                if span.end <= line_start {
                    continue;
                }
            }
            ImagePosition::Preview(_, index) => {
                if span.start < line_start {
                    continue;
                }
                let path = dest_url.split(['?', '#']).next()?;
                if matches!(
                    FileKind::of(Path::new(path)),
                    FileKind::Model | FileKind::Video
                ) {
                    continue;
                }
                if ordinal != index {
                    ordinal += 1;
                    continue;
                }
            }
        }
        let path_url = dest_url.split(['#', '?']).next()?;
        let path = decode(path_url)?.replace('\\', "/");
        if path.starts_with("//")
            || path.contains('\0')
            || path.contains(':') && !Path::new(&path).is_absolute()
            || FileKind::of(Path::new(&path)) != FileKind::Image
        {
            return None;
        }
        let offset = |b: usize| source[..b].encode_utf16().count() as u32;
        let raw = source.get(span.clone())?;
        if link_type == LinkType::Inline {
            if let Some(link) = destination(source, span.clone(), &dest_url, false) {
                return Some(ImageReference {
                    path,
                    from: offset(link.start),
                    to: offset(link.end),
                    prefix: String::new(),
                    suffix: String::new(),
                });
            }
        }
        // Expand this occurrence only. Shared definitions (including shortcut
        // and collapsed references) and other uses keep their original URL.
        let mut depth = 0;
        let mut escaped = false;
        let mut end = None;
        for (i, c) in raw.char_indices() {
            if escaped {
                escaped = false;
                continue;
            }
            if c == '\\' {
                escaped = true;
                continue;
            }
            if c == '[' {
                depth += 1;
            }
            if c == ']' {
                depth -= 1;
                if depth == 0 {
                    end = Some(i + 1);
                    break;
                }
            }
        }
        let mut suffix = dest_url[path_url.len()..].to_owned();
        if !title.is_empty() {
            suffix.push_str(" \"");
            suffix.push_str(&title.replace('\\', "\\\\").replace('"', "\\\""));
            suffix.push('"');
        }
        suffix.push(')');
        return Some(ImageReference {
            path,
            from: offset(span.start + end?),
            to: offset(span.end),
            prefix: "(".into(),
            suffix,
        });
    }
    None
}

#[test]
fn resolves_one_occurrence_preserving_titles_and_references() {
    let md =
        "😀\n![a](原%20画.jpg?x#y \"first\") ![b][ref] ![c][ref]\n\n[ref]: photos/p.jpg \"title\"";
    let a = image_reference(md, ImagePosition::Preview(2, 0)).unwrap();
    assert_eq!(a.path, "原 画.jpg");
    assert_eq!(a.from, 8);
    assert_eq!(a.replace("out.png"), "out.png");
    let b = image_reference(md, ImagePosition::Preview(2, 1)).unwrap();
    let c = image_reference(md, ImagePosition::Preview(2, 2)).unwrap();
    assert_eq!(b.path, "photos/p.jpg");
    assert_eq!(b.replace("photos/p.png"), "(photos/p.png \"title\")");
    assert!(b.to < c.from);
    assert_eq!(
        Some(c.clone()),
        image_reference(md, ImagePosition::Utf16(c.from - 1))
    );
    assert!(image_reference("`![x](a.png)`", ImagePosition::Utf16(3)).is_none());
    assert!(image_reference("![x](https://host/a.png)", ImagePosition::Utf16(3)).is_none());
    assert_eq!(
        image_reference("![a](a.png)![b](b.png)", ImagePosition::Utf16(11))
            .unwrap()
            .path,
        "b.png"
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn markdown_escapes_and_url_escapes_are_decoded_once() {
        assert_eq!(
            decode(r"\%20%20%2520\(%E6%97%A5\)").as_deref(),
            Some("%20 %20(日)")
        );
        assert_eq!(decode(r"a\\%20b\z%4X%").as_deref(), Some(r"a\ b\z%4X%"));
        assert_eq!(decode("%FF"), None);
        let path = "資料/a %()#?<>\"\\[]|&\u{7f}";
        assert_eq!(
            encode(path),
            "資料/a%20%25%28%29%23%3F%3C%3E%22%5C%5B%5D%7C%26%7F"
        );
        assert_eq!(decode(&encode(path)).as_deref(), Some(path));
    }
    fn rewrite(doc: &str, src: &str, from: &str, to: &str) -> String {
        let changes = link_edits(
            Path::new(doc),
            &index_relative_links(src),
            &[(from.into(), to.into())],
        )
        .unwrap();
        apply_link_edits(src, &changes)
    }

    #[test]
    fn skips_identical_destination_text_in_labels_and_titles() {
        let text = r#"[![x](a.png)](a.png "see [x](a.png)") [`[x](a.png)`](a.png?at=4:30#pos)"#;
        assert_eq!(
            rewrite("P/doc.md", text, "P/a.png", "P/b.png"),
            r#"[![x](b.png)](b.png "see [x](a.png)") [`[x](a.png)`](b.png?at=4:30#pos)"#
        );
    }

    #[test]
    fn edits_only_destinations_preserving_labels_titles_crlf_and_escapes() {
        let source="😀 ![画](../image/a%20b.png#size \"title\")\r\n[x](<../image/a b.png?x=2>)\r\n\r\n[ref]: ../image/a%20b.png 'a'\r\n\r\n[read][ref]\r\n";
        assert_eq!(
            rewrite(
                "P/docs/A.md",
                source,
                "P/image/a b.png",
                "P/image/図(1).png"
            ),
            source
                .replace("a%20b.png", "図%281%29.png")
                .replace("a b.png", "図%281%29.png")
        );
    }
    #[test]
    fn ignores_code_comments_absolute_links_and_fragments() {
        let src="`[a](a.md)`\n\n~~~\n[x](a.md)\n~~~\n<!-- [a](a.md) -->\n[a](#a) [a](https://a.md) [a](/a.md) [a](C:/a.md)";
        assert!(index_relative_links(src).is_empty());
    }
    #[test]
    fn move_document_or_entire_tree_handles_internal_and_external_references() {
        let src = "[A](a.md) ![photo](../p.png)";
        assert_eq!(
            rewrite("P/docs/d.md", src, "P/docs", "P/sub/docs"),
            "[A](a.md) ![photo](../../p.png)"
        );
        assert_eq!(
            rewrite("P/docs/d.md", src, "P/docs/d.md", "P/d.md"),
            "[A](docs/a.md) ![photo](p.png)"
        );
        assert_eq!(rewrite("P/docs/d.md", src, "P", "Q"), src);
    }
    #[test]
    fn nested_links_and_repeated_labels_are_not_replaced_as_text() {
        assert_eq!(
            rewrite("P/A.md", "[![a.md](a.md)](a.md) a.md", "P/a.md", "P/b.md"),
            "[![a.md](b.md)](b.md) a.md"
        );
        assert_eq!(
            insertion(Path::new("P/docs/x.md"), Path::new("P/p/図.png")).unwrap(),
            "![図](../p/図.png)"
        );
        assert_eq!(
            insertion(Path::new("P/docs/x.md"), Path::new("P/spec.pdf")).unwrap(),
            "[spec.pdf](../spec.pdf)"
        );
    }
}
