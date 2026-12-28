use unicode_segmentation::UnicodeSegmentation;

use crate::{
    file_workspace::{
        apply_link_edits, index_relative_links, link_edits, managed_file, valid_component, FileKind,
    },
    render_markdown_preview::first_markdown_heading_text,
};
use std::path::{Path, PathBuf};

const TIMESTAMP_LENGTH: usize = 19;
const MAX_HEADING_BYTES: usize = 120;

/// Immutable creation key. Older versions embedded this key in the filename.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct MemoFileName {
    timestamp: String,
    sequence: u32,
}

impl MemoFileName {
    pub fn from_timestamp(timestamp: &str, sequence: u32) -> Self {
        Self {
            timestamp: timestamp.to_owned(),
            sequence,
        }
    }

    pub fn parse(filename: &str) -> Option<Self> {
        let stem = filename.strip_suffix(".md")?;
        let (timestamp, suffix) = stem.split_at_checked(TIMESTAMP_LENGTH)?;
        if !timestamp
            .bytes()
            .enumerate()
            .all(|(index, byte)| match index {
                4 | 7 | 13 | 16 => byte == b'-',
                10 => byte == b'_',
                _ => byte.is_ascii_digit(),
            })
        {
            return None;
        }

        let sequence = if let Some(suffix) = suffix.strip_prefix('-') {
            let sequence = suffix.split('_').next()?.parse::<u32>().ok()?;
            if sequence < 2 {
                return None;
            }
            sequence
        } else if suffix.is_empty() || suffix.starts_with('_') {
            1
        } else {
            return None;
        };
        Some(Self::from_timestamp(timestamp, sequence))
    }

    pub fn timestamp(&self) -> &str {
        &self.timestamp
    }

    pub fn sequence(&self) -> u32 {
        self.sequence
    }

    /// Stable directory identifier, independent of the mutable heading.
    pub fn directory_name(&self) -> String {
        let mut name = self.timestamp.clone();
        if self.sequence > 1 {
            name.push_str(&format!("-{}", self.sequence));
        }
        name
    }

    pub fn parse_directory(name: &str) -> Option<Self> {
        let memo = Self::parse(&format!("{name}.md"))?;
        (memo.directory_name() == name).then_some(memo)
    }

    /// Collision 0 is the preferred name. Preserve an already disambiguated
    /// name while its source heading remains unchanged.
    pub fn candidate(
        &self,
        heading: Option<&str>,
        current: Option<&str>,
        collision: u32,
    ) -> String {
        let preferred = current.or(heading);
        match (preferred, collision) {
            (None, 0) => self.directory_name(),
            (None, n) => format!("{}-{}", self.directory_name(), n + 1),
            (Some(name), 0) => name.to_owned(),
            (Some(name), 1) => format!("{name}_{}", self.timestamp),
            (Some(name), n) => format!("{name}_{}-{n}", self.timestamp),
        }
    }
}

/// An empty edit is reversible until the document is actually left.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MemoAction {
    Save,
    Defer,
    Remove,
    KeepEmpty,
}

pub fn memo_action(content: &str, leaving: bool, has_other_entries: bool) -> MemoAction {
    if !content.trim().is_empty() {
        MemoAction::Save
    } else if !leaving {
        MemoAction::Defer
    } else if has_other_entries {
        MemoAction::KeepEmpty
    } else {
        MemoAction::Remove
    }
}

/// Only parsed Markdown headings participate in naming, including setext.
pub fn memo_heading(content: &str) -> Option<String> {
    let heading = first_markdown_heading_text(content)?;
    let mut name = sanitize_heading(&heading);
    if name.is_empty() {
        return None;
    }
    if !valid_component(&name) {
        name.insert(0, '_');
    }
    Some(name)
}

/// Preserve the targets of relative links when the document (and optionally
/// its containing directory) moves. A file mapping takes priority over its parent.
pub fn relocate_memo_content(
    source: &Path,
    target: &Path,
    move_folder: bool,
    content: &str,
) -> Result<Option<String>, PathBuf> {
    if source == target {
        return Ok(None);
    }
    let mut moves = vec![(source.to_owned(), target.to_owned())];
    if move_folder {
        if let (Some(from), Some(to)) = (source.parent(), target.parent()) {
            moves.push((from.to_owned(), to.to_owned()));
        }
    }
    let edits = link_edits(source, &index_relative_links(content), &moves)?;
    Ok((!edits.is_empty()).then(|| apply_link_edits(content, &edits)))
}

/// Count user files, including the selected document. The workspace visibility
/// preference does not change the library's count of images and attachments.
#[derive(Default, Debug, Clone, PartialEq, Eq)]
pub struct LibraryFileCounts {
    pub markdown: u32,
    pub image: u32,
    pub video: u32,
    pub model: u32,
    pub other: u32,
}

impl LibraryFileCounts {
    pub fn record(&mut self, path: &Path) {
        let kind = FileKind::of(path);
        if path
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|name| managed_file(name, kind))
        {
            return;
        }
        let count = match kind {
            FileKind::Markdown
                if path
                    .extension()
                    .is_some_and(|e| e.eq_ignore_ascii_case("md")) =>
            {
                &mut self.markdown
            }
            FileKind::Image => &mut self.image,
            FileKind::Video => &mut self.video,
            FileKind::Model => &mut self.model,
            _ => &mut self.other,
        };
        *count = count.saturating_add(1);
    }
}

fn sanitize_heading(heading: &str) -> String {
    let portable = heading
        .chars()
        .map(|character| match character {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '-',
            character if character.is_control() => ' ',
            character => character,
        })
        .collect::<String>();
    let end = portable
        .graphemes(true)
        .scan(0, |bytes, grapheme| {
            *bytes += grapheme.len();
            Some(*bytes)
        })
        .take_while(|bytes| *bytes <= MAX_HEADING_BYTES)
        .last()
        .unwrap_or(0);
    portable[..end]
        .trim_matches(|character: char| character.is_whitespace() || character == '.')
        .to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    const TIMESTAMP: &str = "2026-12-08_14-25-30";

    #[test]
    fn accepts_only_the_canonical_directory_without_a_heading() {
        for sequence in [1, 2, 12] {
            let memo = MemoFileName::from_timestamp(TIMESTAMP, sequence);
            assert_eq!(
                MemoFileName::parse_directory(&memo.directory_name()),
                Some(memo)
            );
        }
        for suffix in ["-1", "-02", "-2_plan", "_plan", ".md"] {
            assert!(MemoFileName::parse_directory(&format!("{TIMESTAMP}{suffix}")).is_none());
        }
    }

    #[test]
    fn derives_title_from_the_first_markdown_heading() {
        assert_eq!(
            memo_heading("```md\n# Ignored\n```\n\n**最初** / 見出し\n====\n\n# Next").as_deref(),
            Some("最初 - 見出し")
        );
        assert_eq!(memo_heading("## First\n# Later").as_deref(), Some("First"));
        assert_eq!(memo_heading("No heading"), None);
        assert_eq!(memo_heading("# ..."), None);
        assert_eq!(memo_heading("# CON").as_deref(), Some("_CON"));
        assert_eq!(
            memo_heading(&format!("# {}", "メ".repeat(200))),
            Some("メ".repeat(40))
        );
    }

    #[test]
    fn preserves_creation_order_and_disambiguates_titles() {
        let memo = MemoFileName::from_timestamp(TIMESTAMP, 12);
        assert_eq!(memo.candidate(None, None, 0), format!("{TIMESTAMP}-12"));
        assert_eq!(memo.candidate(Some("Plan"), None, 0), "Plan");
        let duplicate = format!("Plan_{TIMESTAMP}");
        assert_eq!(memo.candidate(Some("Plan"), None, 1), duplicate);
        assert_eq!(
            memo.candidate(Some("Plan"), None, 2),
            format!("{duplicate}-2")
        );
        assert_eq!(memo.candidate(None, Some(&duplicate), 0), duplicate);
        assert_eq!(
            MemoFileName::parse(&format!("{TIMESTAMP}-12_Plan.md")),
            Some(memo)
        );
        assert!(MemoFileName::parse("other.md").is_none());
        assert!(MemoFileName::parse("２０２６-12-08_14-25-30.md").is_none());
    }

    #[test]
    fn only_departure_can_remove_an_empty_memo() {
        for blank in ["", " \t\n\r\n　"] {
            assert_eq!(memo_action(blank, false, false), MemoAction::Defer);
            assert_eq!(memo_action(blank, false, true), MemoAction::Defer);
            assert_eq!(memo_action(blank, true, false), MemoAction::Remove);
            assert_eq!(memo_action(blank, true, true), MemoAction::KeepEmpty);
        }
        for body in ["#", "　あ", "![](a.png)"] {
            assert_eq!(memo_action(body, false, false), MemoAction::Save);
            assert_eq!(memo_action(body, true, true), MemoAction::Save);
        }
    }
}
