//! Platform-independent file workspace. A Node never grants access by itself:
//! infrastructure resolves it against the caller's registered roots.
mod links;
mod tree;
pub use links::*;
pub use tree::*;

use std::path::Path;

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Node {
    pub root_id: String,
    pub relative_path: String,
}

impl Node {
    pub fn root(id: impl Into<String>) -> Self {
        Self {
            root_id: id.into(),
            relative_path: String::new(),
        }
    }

    pub fn child(&self, name: &str) -> Option<Self> {
        valid_component(name).then(|| Self {
            root_id: self.root_id.clone(),
            relative_path: if self.is_root() {
                name.to_owned()
            } else {
                format!("{}/{name}", self.relative_path)
            },
        })
    }

    pub fn is_valid(&self) -> bool {
        !self.root_id.is_empty()
            && (self.is_root() || self.relative_path.split('/').all(valid_component))
    }

    pub fn is_root(&self) -> bool {
        self.relative_path.is_empty()
    }

    pub fn parent(&self) -> Option<Self> {
        (!self.is_root()).then(|| Self {
            root_id: self.root_id.clone(),
            relative_path: self
                .relative_path
                .rsplit_once('/')
                .map(|(p, _)| p.to_owned())
                .unwrap_or_default(),
        })
    }

    pub fn contains(&self, other: &Self) -> bool {
        self.root_id == other.root_id
            && (self.is_root()
                || self == other
                || other
                    .relative_path
                    .strip_prefix(&self.relative_path)
                    .is_some_and(|s| s.starts_with('/')))
    }

    pub fn remap(&self, from: &Self, to: &Self) -> Self {
        if !from.contains(self) {
            return self.clone();
        }
        let suffix = self.relative_path[from.relative_path.len()..].trim_start_matches('/');
        let mut result = to.clone();
        if !suffix.is_empty() {
            if !result.is_root() {
                result.relative_path.push('/');
            }
            result.relative_path.push_str(suffix);
        }
        result
    }
}

/// Match the portable subset of filenames. In particular a Windows ADS, device,
/// or drive prefix must never become a child path via an IPC argument.
pub fn valid_component(name: &str) -> bool {
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    !name.is_empty()
        && !name.ends_with([' ', '.'])
        && !name.contains(['/', '\\', ':', '"', '?', '*', '<', '>', '|'])
        && !name.chars().any(char::is_control)
        && !matches!(
            stem.as_str(),
            "CON" | "NUL" | "PRN" | "AUX" | "CONIN$" | "CONOUT$"
        )
        && !(stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.as_bytes()[3].is_ascii_digit())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FileKind {
    Directory,
    Markdown,
    Image,
    Video,
    Model,
    Pdf,
    Text,
    Other,
}

impl FileKind {
    pub fn of(path: &Path) -> Self {
        let extension = path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        match extension.as_str() {
            "md" | "markdown" | "mdown" | "mkd" => Self::Markdown,
            "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp" => Self::Image,
            "mp4" | "webm" | "ogg" | "mov" | "m4v" => Self::Video,
            "glb" | "gltf" | "obj" | "stl" | "fbx" => Self::Model,
            "pdf" => Self::Pdf,
            "txt" | "log" | "csv" | "tsv" | "rs" | "c" | "cpp" | "cc" | "h" | "hpp" | "cs"
            | "java" | "go" | "py" | "rb" | "php" | "js" | "ts" | "jsx" | "tsx" | "mjs" | "cjs"
            | "css" | "sh" | "ps1" | "bat" | "cmd" | "sql" | "lua" | "r" | "tex" | "toml"
            | "xml" | "html" | "json" | "jsonc" | "yaml" | "yml" | "ini" | "conf" | "cfg"
            | "kt" | "swift" | "vue" | "diff" | "patch" | "puml" | "dot" | "mmd" | "rst" | "v"
            | "sv" | "vhd" | "cmake" => Self::Text,
            _ => Self::Other,
        }
    }
    pub fn is_asset(self) -> bool {
        matches!(self, Self::Image | Self::Video | Self::Model)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SearchMode {
    All,
    Name,
    Body,
}

pub const EDIT_SUFFIX: &str = ".cerudew-edit";
pub const MEMO_LOCK: &str = ".cerudew-memo.lock";

/// Keep ordinary dotfiles and third-party lock files visible.
pub fn managed_file(name: &str, kind: FileKind) -> bool {
    kind != FileKind::Directory
        && (name == MEMO_LOCK
            || name
                .strip_suffix(EDIT_SUFFIX)
                .is_some_and(|stem| FileKind::of(Path::new(stem)) == FileKind::Image))
}

pub struct FileQuery {
    pub show_managed_files: bool,
    name: crate::fuzzy::Query,
    text: String,
    mode: SearchMode,
}

/// A conservative UTF-8 trigram filter for repeated literal searches. One
/// missing bit rules out a file. A positive result still requires a text scan.
pub struct TextFilter([u8; 2048]);

impl Default for TextFilter {
    fn default() -> Self {
        Self([0; 2048])
    }
}
impl TextFilter {
    pub const LENGTH: usize = 2048;
    fn bits(text: &str) -> impl Iterator<Item = (usize, u8)> + '_ {
        text.as_bytes().windows(3).map(|b| {
            let n = u32::from_le_bytes([b[0], b[1], b[2], 0]);
            let key = (n.wrapping_mul(0x9e3779b1) >> 18) as usize;
            (key / 8, 1u8 << (key % 8))
        })
    }
    pub fn insert_line(&mut self, line: &str) {
        for (i, mask) in Self::bits(line) {
            self.0[i] |= mask;
        }
    }
    pub fn bytes(&self) -> &[u8] {
        &self.0
    }
    pub fn might_match(bytes: &[u8], query: &FileQuery) -> bool {
        bytes.len() != Self::LENGTH || Self::bits(&query.text).all(|(i, mask)| bytes[i] & mask != 0)
    }
}

impl FileQuery {
    pub fn new(text: &str, mode: SearchMode) -> Self {
        Self {
            name: crate::fuzzy::Query::new(text),
            show_managed_files: false,
            text: text.to_owned(),
            mode,
        }
    }
    pub fn matches_name(&self, name: &str) -> bool {
        self.mode != SearchMode::Body && self.name.score(name) > 0
    }
    pub fn search_body(&self) -> bool {
        self.mode != SearchMode::Name
    }
    pub fn excerpt(&self, line: &str) -> Option<String> {
        let at = line.find(&self.text)?;
        let start = line[..at]
            .char_indices()
            .rev()
            .nth(31)
            .map_or(0, |(i, _)| i);
        Some(line[start..].chars().take(150).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn portable_names_and_subtrees() {
        for s in [
            "a/b", "..", "dir\\a", "f:stream", "PRN.txt", "Lpt2", "x.", "x ", "",
        ] {
            assert!(!valid_component(s), "{s}");
        }
        let root = Node::root("1");
        let a = root.child("日本語").unwrap();
        let b = Node::root("2").child("other").unwrap();
        assert!(a.contains(&a.child("b").unwrap()));
        assert!(!a.contains(&root.child("日本語2").unwrap()));
        assert_eq!(a.child("b").unwrap().remap(&a, &b), b.child("b").unwrap());
    }

    #[test]
    fn text_filter_cannot_exclude_a_matching_line_or_short_pattern() {
        let mut filter = TextFilter::default();
        filter.insert_line("外形寸法は ABC-123 😀");
        for query in ["寸", "外形寸法", "3 😀", "A", "12"] {
            assert!(TextFilter::might_match(
                filter.bytes(),
                &FileQuery::new(query, SearchMode::Body)
            ));
        }
        let absent = FileQuery::new("missing", SearchMode::Body);
        assert!(!TextFilter::might_match(filter.bytes(), &absent));
        assert!(TextFilter::might_match(&[], &absent));
    }
    #[test]
    fn search_handles_japanese_text_and_fuzzy_names() {
        let q = FileQuery::new("寸法", SearchMode::All);
        assert!(q.matches_name("寸_法.md"));
        assert_eq!(
            q.excerpt("外形寸法の確認").as_deref(),
            Some("外形寸法の確認")
        );
        assert!(!FileQuery::new("x", SearchMode::Body).matches_name("x"));
    }
}
