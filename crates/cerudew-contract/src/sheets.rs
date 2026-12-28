//! Editor coordinates are zero-based and half-open UTF-16 ranges. Grid
//! coordinates are zero-based, including headings. Rectangles are inclusive.
use serde::{Deserialize, Serialize};
macro_rules! payload {
    ($item:item) => {
        #[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
        #[cfg_attr(feature = "bindings", derive(ts_rs::TS))]
        #[cfg_attr(feature = "bindings", ts(export))]
        $item
    };
}
payload! {
    #[serde(rename_all = "camelCase")]
    pub struct GridPatch {
        pub from: usize,
        pub to: usize,
        pub insert: String,
    }
}
// Ephemeral clipboard contents. Only token and plain are public clipboard
// formats. The source and formula cells stay in this application session.
payload! {
    #[serde(rename_all = "camelCase")]
    pub struct GridClipboard {
        pub token: String,
        pub rects: Vec<[usize; 4]>,
        pub plain: String,
        pub raw: String,
        pub table: Option<String>,
        pub mode: String,
    }
}
payload! {
    #[serde(rename_all = "camelCase")]
    pub struct GridCell {
        pub input: String,
        pub text: String,
        pub spans: Vec<(u8, String)>,
        pub from: usize,
        pub to: usize,
        pub format: String,
        pub spill: Option<String>,
        pub formula: bool,
        pub stale: bool,
        pub owner: Option<(usize, usize)>,
        pub height: usize,
        pub width: usize,
    }
}
payload! {
    #[serde(rename_all = "camelCase")]
    pub struct GridTable {
        pub from: usize,
        pub to: usize,
        pub meta_from: usize,
        pub history_from: usize,
        // End of the closest editable table directive, excluding the line break.
        pub parameter_end: Option<usize>,
        pub name: String,
        pub named: bool,
        pub mode: Option<String>,
        pub columns: Vec<String>,
        pub alignments: Vec<String>,
        pub rows: Vec<Vec<GridCell>>,
    }
}
payload! {
    #[serde(rename_all = "camelCase")]
    pub struct GridView {
        pub tables: Vec<GridTable>,
        pub mode: Option<String>,
        pub links: Vec<String>,
    }
}
payload! {
    #[serde(rename_all = "camelCase")]
    pub struct GridAddress {
        pub table: usize,
        pub row: usize,
        pub col: usize,
    }
}
payload! {
    #[serde(rename_all = "camelCase")]
    pub struct GridReference {
        pub file: Option<String>,
        pub table: Option<String>,
        pub rect: [usize; 4],
    }
}
payload! {
    #[serde(rename_all = "camelCase")]
    pub struct GridLinkedTable {
        pub name: String,
        pub named: bool,
        pub rows: Vec<Vec<String>>,
        pub stale: bool,
    }
}
payload! {
    #[serde(rename_all = "camelCase")]
    pub struct GridFile {
        pub path: String,
        pub version: String,
        pub tables: Vec<GridLinkedTable>,
    }
}
payload! {
    #[serde(rename_all = "camelCase")]
    pub struct GridTransform {
        pub name: String,
        pub rows: Vec<Option<usize>>,
        pub columns: Vec<Option<usize>>,
        pub renamed: Option<String>,
        pub moved: Option<([usize; 4], usize, usize)>,
        pub operation: Option<String>,
        #[serde(default)]
        pub undo: bool,
    }
}
payload! {
    #[serde(tag = "kind", rename_all = "camelCase")]
    pub enum GridAction {
        Input {
            at: GridAddress,
            value: String,
            formula: bool,
            mode: Option<String>,
        },
        Format {
            table: usize,
            rects: Vec<[usize; 4]>,
            format: String,
            columns: bool,
        },
        Clear {
            table: usize,
            rects: Vec<[usize; 4]>,
        },
        Paste {
            at: GridAddress,
            text: String,
            // Original rectangles in clipboard row order. Absent for external text.
            source: Option<Vec<[usize; 4]>>,
            formula: bool,
            mode: Option<String>,
        },
        Axis {
            table: usize,
            rows: bool,
            op: String,
            from: usize,
            to: usize,
        },
        Align {
            table: usize,
            rect: [usize; 4],
            alignment: String,
        },
        Merge {
            table: usize,
            rect: [usize; 4],
            split: bool,
        },
        Parameters {
            table: usize,
        },
        Rename {
            table: usize,
            name: String,
        },
        Mode {
            table: usize,
            mode: String,
        },
        Move {
            table: usize,
            rect: [usize; 4],
            to: [usize; 2],
            force: bool,
        },
        Fill {
            table: usize,
            rect: [usize; 4],
            to: [usize; 4],
            force: bool,
        },
        Recalculate {
            volatile: bool,
        },
        Source {
            table: usize,
            before: String,
            mode: Option<String>,
        },
    }
}
payload! {
    #[serde(rename_all = "camelCase")]
    pub struct GridResult {
        pub patches: Vec<GridPatch>,
        pub affected: Vec<String>,
        pub warnings: Vec<String>,
        pub transforms: Vec<GridTransform>,
    }
}
payload! {
    #[serde(rename_all = "camelCase")]
    pub struct GridFunction {
        pub name: String,
        pub group: String,
        pub args: String,
        pub example: String,
        pub origin: String,
    }
}
payload! {
    #[serde(rename_all = "camelCase")]
    pub struct GridUpdate {
        pub path: String,
        pub changes: Vec<GridTransform>,
        pub version: String,
    }
}
payload! {
    #[serde(tag = "kind", rename_all = "camelCase")]
    pub enum GridWorkspaceIntent {
        List,
        Folder,
        Read {
            path: String,
        },
        Name {
            path: String,
            version: String,
            table: usize,
            name: String,
        },
        Saved {
            changes: Vec<GridTransform>,
            version: String,
        },
        Retry,
        Pending,
    }
}
payload! {
    #[derive(Default)]
    #[serde(rename_all = "camelCase")]
    pub struct GridWorkspaceView {
        pub paths: Vec<String>,
        pub file: Option<GridFile>,
        pub pending: Vec<String>,
    }
}

// Internal repair plan shared by the native host and the browser folder adapter.
// Relative paths in a browser plan are keys from its granted directory.
payload! {
    #[serde(rename_all = "camelCase")]
    pub struct GridJob {
        pub path: String,
        pub inputs: Vec<GridUpdate>,
        pub cycle: bool,
    }
}
payload! {
    #[serde(rename_all = "camelCase")]
    pub struct GridWrite {
        pub version: String,
        pub content: String,
        pub structural: bool,
        pub dependencies: Vec<(String, String)>,
        pub warnings: Vec<String>,
    }
}
payload! {
    /// Cell-relative UTF-16 replacement range. Candidates index the immutable
    /// grid_functions catalogue. An empty list still denotes a formula.
    #[serde(rename_all = "camelCase")]
    pub struct GridFormulaCompletion {
        pub from: usize,
        pub to: usize,
        pub has_arguments: bool,
        pub candidates: Vec<usize>,
    }
}
