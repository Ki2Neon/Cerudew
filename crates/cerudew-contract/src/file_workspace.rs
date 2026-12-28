//! Desktop workspace IPC. Paths originating from the UI are root-relative.
//! Directory access comes from the OS picker or an attached editor session.
//! Native drops and the clipboard can additionally introduce transfer sources.
use cerudew_core::file_workspace as core;
use serde::{Deserialize, Serialize};

macro_rules! payload {
    ($item:item) => {
        #[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
        #[cfg_attr(feature = "bindings", derive(ts_rs::TS))]
        #[cfg_attr(feature = "bindings", ts(export))]
        $item
    };
}

payload! {
    #[serde(rename_all = "camelCase")]
    pub struct FileNode {
        pub root_id: String,
        pub relative_path: String,
    }
}
impl From<&core::Node> for FileNode {
    fn from(n: &core::Node) -> Self {
        Self {
            root_id: n.root_id.clone(),
            relative_path: n.relative_path.clone(),
        }
    }
}
impl From<FileNode> for core::Node {
    fn from(n: FileNode) -> Self {
        Self {
            root_id: n.root_id,
            relative_path: n.relative_path,
        }
    }
}

payload! {
    #[serde(rename_all = "camelCase")]
    pub enum WorkspaceKind {
        Directory,
        Markdown,
        Text,
        Image,
        Video,
        Model,
        Pdf,
        Other,
    }
}
impl From<core::FileKind> for WorkspaceKind {
    fn from(kind: core::FileKind) -> Self {
        use core::FileKind::*;
        match kind {
            Directory => Self::Directory,
            Markdown => Self::Markdown,
            Text => Self::Text,
            Image => Self::Image,
            Video => Self::Video,
            Model => Self::Model,
            Pdf => Self::Pdf,
            Other => Self::Other,
        }
    }
}
payload! {
    #[serde(rename_all = "camelCase")]
    pub enum WorkspaceSort {
        Name,
        Modified,
        Size,
    }
}
payload! {
    #[serde(rename_all = "camelCase")]
    pub enum FileSearchMode {
        All,
        Name,
        Body,
    }
}
payload! {
    #[serde(rename_all = "camelCase")]
    pub enum CollisionPolicy {
        Ask,
        Replace,
        Keep,
        Skip,
    }
}
payload! {
    #[serde(rename_all = "camelCase")]
    pub struct FileRoot {
        pub id: String,
        pub label: String,
        pub path: String,
        #[serde(default)]
        pub temporary: bool,
    }
}
payload! {
    #[serde(rename_all = "camelCase")]
    pub struct WorkspaceRow {
        pub node: FileNode,
        pub folder: FileNode,
        pub name: String,
        pub kind: WorkspaceKind,
        pub depth: usize,
        pub expanded: bool,
        pub selected: bool,
        pub size: Option<u64>,
        pub modified: u64,
        pub error: Option<String>,
    }
}
payload! {
    #[serde(rename_all = "camelCase")]
    pub struct FileWorkspaceSnapshot {
        pub roots: Vec<FileRoot>,
        pub revision: u64,
        pub start: usize,
        pub total: usize,
        pub rows: Vec<WorkspaceRow>,
        pub focus: Option<WorkspaceRow>,
        pub focus_index: Option<usize>,
        pub selection_count: usize,
        pub selection_revision: u64,
        pub sort: WorkspaceSort,
        pub descending: bool,
        pub preview_visible: bool,
        pub width: u32,
        pub preview_height: u32,
        pub visible: bool,
        pub warnings: Vec<String>,
    }
}
payload! {
    #[serde(tag = "kind", rename_all = "camelCase")]
    pub enum FileWorkspaceIntent {
        Read,
        PickRoot,
        RemoveRoot {
            id: String,
        },
        LabelRoot {
            id: String,
            label: String,
        },
        OrderRoot {
            id: String,
            down: bool,
        },
        MoveRoot {
            id: String,
            target: String,
            after: bool,
        },
        Level {
            id: String,
            expand: bool,
        },
        CollapseAll,
        Toggle {
            node: FileNode,
        },
        Select {
            node: FileNode,
            toggle: bool,
            range: bool,
        },
        Reveal {
            node: FileNode,
        },
        FollowDocument {
            session: Option<String>,
            show: bool,
        },
        Up,
        Sort {
            sort: WorkspaceSort,
        },
        SortDirection {
            descending: bool,
        },
        Preview {
            visible: bool,
        },
        ManagedFiles { visible:bool },
        Layout {
            width: u32,
            height: u32,
            visible: bool,
        },
    }
}
payload! {
    #[serde(tag = "kind", rename_all = "camelCase")]
    pub enum FileOperation {
        Create {
            parent: FileNode,
            name: String,
            directory: bool,
        },
        Rename {
            node: FileNode,
            name: String,
        },
        Delete {
            node: FileNode,
            selection: u64,
        },
        Transfer {
            node: FileNode,
            parent: FileNode,
            copy: Option<bool>,
        },
        Clipboard {
            node: FileNode,
            cut: bool,
        },
        Paste {
            parent: FileNode,
        },
        Drop {
            parent: FileNode,
            token: String,
        },
        CopyPath {
            node: FileNode,
        },
        Drag {
            node: FileNode,
        },
        Open {
            node: FileNode,
        },
        Reveal {
            node: FileNode,
        },
        Insert {
            node: FileNode,
            session: String,
            copy: bool,
        },
        External {
            token: String,
            accept: bool,
        },
    }
}
payload! {
    #[serde(rename_all = "camelCase")]
    pub struct FileOperationReply {
        pub operation: String,
        pub path: Option<String>,
        pub markdown: Option<String>,
        pub collisions: Vec<String>,
        pub failures: Vec<String>,
        pub changed: usize,
    }
}
payload! {
    #[serde(rename_all = "camelCase")]
    pub struct WorkspacePreview {
        pub generation: u64,
        pub kind: WorkspaceKind,
        pub path: String,
        pub name: String,
        pub size: u64,
        pub modified: u64,
        pub content: Option<String>,
        pub pages: Option<u32>,
        pub limited: bool,
    }
}
payload! {
    #[serde(rename_all = "camelCase")]
    pub struct WorkspaceMatch {
        pub node: FileNode,
        pub name: String,
        pub kind: WorkspaceKind,
        pub line: Option<usize>,
        pub page: Option<u32>,
        pub excerpt: String,
        pub occurrences: usize,
        pub root_label: String,
    }
}
payload! {
    #[serde(tag = "kind", rename_all = "camelCase")]
    pub enum FileWorkspacePatch {
        Invalidate {
            revision: u64,
            preview: bool,
        },
        Search {
            generation: u64,
            start: usize,
            total: usize,
            rows: Vec<WorkspaceMatch>,
            done: bool,
            skipped: usize,
        },
        Progress {
            operation: String,
            current: usize,
            total: usize,
            name: String,
        },
        Rename {
            token: String,
            from: String,
            to: String,
        },
        DismissRename {
            token: String,
        },
        Drop {
            token: String,
            x: f64,
            y: f64,
        },
        Prepare {
            operation: String,
        },
        Release {
            operation: String,
            session: Option<String>,
            version: Option<String>,
        },
    }
}
