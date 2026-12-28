//! FileWorkspace has a private root registry. It never writes to the public API
//! root registry, nor are its roots accepted as external document capabilities.
mod operations;
mod results;
pub use operations::*;
pub use results::*;

use cerudew_core::file_workspace::{
    managed_file, Entry, FileKind, FileQuery, FileTree, Node, Sort,
};
use std::{
    borrow::Cow,
    collections::{BTreeSet, HashMap, HashSet},
    path::{Path, PathBuf},
};

#[derive(Clone, Debug)]
pub struct Folder {
    pub id: String,
    pub label: String,
    pub path: PathBuf,
}

pub trait WorkspaceFiles {
    fn list(&self, folder: &Path) -> Result<Vec<Entry>, String>;
    fn resolve(&self, root: &Path, relative: &str, new_file: bool) -> Result<PathBuf, String>;
    fn read_body(
        &self,
        path: &Path,
        kind: FileKind,
        query: &FileQuery,
        visit: &mut dyn FnMut(Option<u32>, &str) -> bool,
    ) -> Result<(), String>;
}

#[derive(Clone, Default)]
pub struct Folders(pub Vec<Folder>);

impl Folders {
    fn with_temporary(&self, folder: Option<&Folder>, index: Option<usize>) -> Cow<'_, Self> {
        let Some(folder) = folder else {
            return Cow::Borrowed(self);
        };
        let mut roots = self.clone();
        let end = roots.0.len();
        roots
            .0
            .insert(index.unwrap_or(end).min(end), folder.clone());
        Cow::Owned(roots)
    }
    pub fn root(&self, id: &str) -> Result<&Folder, String> {
        self.0
            .iter()
            .find(|r| r.id == id)
            .ok_or_else(|| "unknown_root".into())
    }
    pub fn path(
        &self,
        files: &impl WorkspaceFiles,
        node: &Node,
        new_file: bool,
    ) -> Result<PathBuf, String> {
        if !node.is_valid() {
            return Err("invalid_path".into());
        }
        files.resolve(
            &self.root(&node.root_id)?.path,
            &node.relative_path,
            new_file,
        )
    }
    pub fn node(&self, path: &Path) -> Option<Node> {
        self.nodes(path).min_by_key(|n| n.relative_path.len())
    }

    /// A registered subfolder can appear both as a root and inside its parent.
    /// File reads need one projection. Changes must invalidate every projection.
    pub fn nodes<'a>(&'a self, path: &'a Path) -> impl Iterator<Item = Node> + 'a {
        self.0.iter().filter_map(move |r| {
            let suffix = path.strip_prefix(&r.path).ok()?;
            let node = Node {
                root_id: r.id.clone(),
                relative_path: suffix.to_str()?.replace('\\', "/"),
            };
            node.is_valid().then_some(node)
        })
    }
    pub fn register(&mut self, folder: Folder) -> Node {
        if let Some(existing) = self.0.iter().find(|r| r.path == folder.path) {
            return Node::root(&existing.id);
        }
        let node = Node::root(&folder.id);
        self.0.push(folder);
        node
    }
    pub fn order(&mut self, id: &str, down: bool) {
        if let Some(pos) = self.0.iter().position(|r| r.id == id) {
            let target = if down {
                (pos + 1).min(self.0.len() - 1)
            } else {
                pos.saturating_sub(1)
            };
            self.0.swap(pos, target);
        }
    }
    /// Both endpoints are stable IDs. A stale drop cannot move whatever now
    /// happens to occupy the old row index in a shared, multi-window tree.
    pub fn move_root(&mut self, id: &str, target: &str, after: bool) -> Result<(), String> {
        let index = |key: &str| {
            self.0
                .iter()
                .position(|r| r.id == key)
                .ok_or("unknown_root")
        };
        let from = index(id)?;
        let to = index(target)?;
        if from != to {
            let item = self.0.remove(from);
            self.0
                .insert(to - usize::from(from < to) + usize::from(after), item);
        }
        Ok(())
    }
    pub fn is_root_or_ancestor(&self, path: &Path) -> bool {
        self.0.iter().any(|r| r.path.starts_with(path))
    }

    /// Keep the first visible projection of each top-level source. Multiple
    /// projections of the same file must never result in a second delete.
    pub fn sources(
        &self,
        files: &impl WorkspaceFiles,
        nodes: Vec<Node>,
    ) -> Result<Vec<(Node, PathBuf)>, String> {
        let mut seen = HashSet::new();
        let mut paths = Vec::with_capacity(nodes.len());
        for node in nodes {
            let path = self.path(files, &node, false)?;
            if seen.insert(path.clone()) {
                paths.push((node, path));
            }
        }
        paths.retain(|(_, path)| !path.ancestors().skip(1).any(|p| seen.contains(p)));
        Ok(paths)
    }

    /// Never infer a successful traversal from a truncated directory listing.
    /// Unreadable folders are reported even when other roots are available.
    pub fn walk(
        &self,
        files: &impl WorkspaceFiles,
        scope: Option<&Node>,
        mut visit: impl FnMut(&Node, &Path, &Entry) -> bool,
    ) -> Vec<String> {
        let mut errors = vec![];
        let mut visited = BTreeSet::new();
        let mut folders: Vec<_> = if let Some(node) = scope {
            vec![node.clone()]
        } else {
            self.0.iter().map(|r| Node::root(&r.id)).rev().collect()
        };
        while let Some(folder) = folders.pop() {
            let path = match self.path(files, &folder, false) {
                Ok(path) => path,
                Err(e) => {
                    errors.push(format!("{}: {e}", folder.relative_path));
                    continue;
                }
            };
            if !visited.insert(path.clone()) {
                continue;
            }
            let mut entries = match files.list(&path) {
                Ok(entries) => entries,
                Err(e) => {
                    errors.push(format!("{}: {e}", path.display()));
                    continue;
                }
            };
            entries.sort_unstable_by(|a, b| a.name.cmp(&b.name));
            let mut children = vec![];
            for entry in entries {
                let Some(node) = folder.child(&entry.name) else {
                    continue;
                };
                if entry.kind == FileKind::Directory
                    && matches!(entry.name.as_str(), ".git" | ".obsidian" | ".svn" | ".hg")
                {
                    continue;
                }
                if !visit(&node, &path.join(&entry.name), &entry) {
                    return errors;
                }
                if entry.kind == FileKind::Directory {
                    children.push(node);
                }
            }
            folders.extend(children.into_iter().rev());
        }
        errors
    }
}

pub struct Match<'a> {
    pub node: &'a Node,
    pub entry: &'a Entry,
    pub line: Option<usize>,
    pub page: Option<u32>,
    pub excerpt: String,
}

pub fn search(
    folders: &Folders,
    files: &impl WorkspaceFiles,
    scope: Option<&Node>,
    query: &FileQuery,
    cancelled: impl Fn() -> bool,
    mut emit: impl FnMut(Match<'_>),
) -> usize {
    let mut skipped = 0;
    let errors = folders.walk(files, scope, |node, path, entry| {
        if cancelled() {
            return false;
        }
        let managed = managed_file(&entry.name, entry.kind);
        if managed && !query.show_managed_files {
            return true;
        }
        if query.matches_name(&entry.name) {
            emit(Match {
                node,
                entry,
                line: None,
                page: None,
                excerpt: String::new(),
            });
        }
        if managed
            || !query.search_body()
            || entry.size == Some(0)
            || !matches!(
                entry.kind,
                FileKind::Markdown | FileKind::Text | FileKind::Pdf | FileKind::Other
            )
        {
            return !cancelled();
        }
        let mut line_number = 0;
        if files
            .read_body(path, entry.kind, query, &mut |page, text| {
                if cancelled() {
                    return false;
                }
                for line in text.lines() {
                    line_number += 1;
                    if line_number % 256 == 0 && cancelled() {
                        return false;
                    }
                    if let Some(excerpt) = query.excerpt(line) {
                        emit(Match {
                            node,
                            entry,
                            line: page.is_none().then_some(line_number),
                            page,
                            excerpt,
                        });
                        if page.is_some() {
                            break;
                        }
                    }
                }
                true
            })
            .is_err()
        {
            skipped += 1;
        }
        !cancelled()
    });
    skipped + errors.len()
}

pub struct WorkspaceView {
    pub tree: FileTree,
    /// A document outside the shared registry grants a view of its parent
    /// only to the owning editor. Never serialize this as a registered root.
    pub temporary: Option<Folder>,
    /// Position within this editor only. None keeps the temporary root last.
    temporary_index: Option<usize>,
    pub width: u32,
    pub preview_height: u32,
    pub preview_visible: bool,
    pub show_managed_files: bool,
    pub visible: bool,
    pub stale: bool,
}

impl Default for WorkspaceView {
    fn default() -> Self {
        Self {
            tree: FileTree::default(),
            temporary: None,
            temporary_index: None,
            width: 280,
            preview_height: 215,
            preview_visible: true,
            show_managed_files: false,
            visible: false,
            stale: true,
        }
    }
}

pub enum RootOrder<'a> {
    Up,
    Down,
    Before(&'a str),
    After(&'a str),
}

pub enum Navigation {
    Read,
    Select(Node, bool, bool),
    Reveal(Node),
    FollowDocument {
        path: Option<PathBuf>,
        temporary_id: String,
        show: bool,
    },
    Level(String, bool),
    CollapseAll,
    Up,
    Toggle(Node),
    Sort(Sort),
    SortDirection(bool),
    Preview(bool),
    ManagedFiles(bool),
    Layout(u32, u32, bool),
}

#[derive(Default)]
pub struct FileWorkspace {
    pub roots: Folders,
    pub windows: HashMap<String, WorkspaceView>,
    pub revision: u64,
}

impl FileWorkspace {
    /// Resolve all UI requests (including searches and file operations) in the
    /// requester's view. A root ID from a different window is not a capability.
    pub fn roots_for(&self, label: &str) -> Cow<'_, Folders> {
        let view = self.windows.get(label);
        self.roots.with_temporary(
            view.and_then(|v| v.temporary.as_ref()),
            view.and_then(|v| v.temporary_index),
        )
    }
    /// Reorder the displayed roots in one operation. Only the relative order
    /// of registered folders is shared and written to workspace preferences.
    pub fn reorder_root(
        &mut self,
        label: &str,
        id: &str,
        order: RootOrder<'_>,
    ) -> Result<(), String> {
        let mut roots = self.roots_for(label).into_owned();
        match order {
            RootOrder::Up | RootOrder::Down => {
                roots.root(id)?;
                roots.order(id, matches!(order, RootOrder::Down));
            }
            RootOrder::Before(target) => roots.move_root(id, target, false)?,
            RootOrder::After(target) => roots.move_root(id, target, true)?,
        }
        let view = self.windows.get_mut(label).ok_or("invalid_window")?;
        if let Some(temp) = &view.temporary {
            let index = roots
                .0
                .iter()
                .position(|r| r.id == temp.id)
                .ok_or("unknown_root")?;
            roots.0.remove(index);
            view.temporary_index = (index < roots.0.len()).then_some(index);
        }
        self.roots = roots;
        Ok(())
    }
    /// A rename proposal contains two full paths. Never offer it outside the
    /// editor that can still project both endpoints in its current tree.
    pub fn can_observe_rename(&self, label: &str, from: &Path, to: &Path) -> bool {
        if !self.windows.contains_key(label) {
            return false;
        }
        let roots = self.roots_for(label);
        roots.node(from).is_some() && roots.node(to).is_some()
    }
    /// Only for routing filesystem notifications to every projection.
    pub fn watched_roots(&self) -> Folders {
        let mut roots = self.roots.clone();
        roots
            .0
            .extend(self.windows.values().filter_map(|v| v.temporary.clone()));
        roots
    }
    pub fn register(&mut self, folder: Folder) -> Node {
        let node = self.roots.register(folder);
        for view in self.windows.values_mut() {
            if let Some((old, new)) = view.temporary.as_ref().and_then(|temp| {
                self.roots
                    .node(&temp.path)
                    .map(|n| (Node::root(&temp.id), n))
            }) {
                view.tree.relocate(&HashMap::from([(old, new)]));
                view.temporary = None;
                view.temporary_index = None;
            }
            view.stale = true;
        }
        node
    }
    pub fn remove_root(&mut self, label: &str, id: &str) -> Result<(), String> {
        if let Some(view) = self
            .windows
            .get_mut(label)
            .filter(|v| v.temporary.as_ref().is_some_and(|r| r.id == id))
        {
            view.temporary = None;
            view.temporary_index = None;
            view.stale = true;
        } else {
            self.roots.root(id)?;
            self.roots.0.retain(|r| r.id != id);
            for view in self.windows.values_mut() {
                view.stale = true;
            }
        }
        Ok(())
    }
    pub fn roots_changed(&mut self) {
        self.revision += 1;
        for view in self.windows.values_mut() {
            view.stale = true;
        }
    }
    pub fn invalidate(&mut self, parents: &[Node]) {
        self.revision += 1;
        for view in self.windows.values_mut() {
            if parents.is_empty() {
                view.tree.invalidate(None);
                view.stale = true;
            }
            for p in parents {
                view.stale |= view.tree.invalidate(Some(p));
            }
        }
    }

    pub fn apply_changes(&mut self, plan: &ChangePlan, removed: &[PathBuf]) {
        let roots = self.watched_roots();
        let mut moves = HashMap::new();
        for (from, to) in &plan.moves {
            for old in roots.nodes(from) {
                let new = roots
                    .nodes(to)
                    .find(|n| n.root_id == old.root_id)
                    .or_else(|| self.roots.node(to));
                if let Some(new) = new {
                    moves.insert(old, new);
                }
            }
        }
        let replaced: HashSet<_> = plan
            .transfers
            .iter()
            .filter(|t| t.replace)
            .flat_map(|t| roots.nodes(&t.to))
            .collect();
        if !moves.is_empty() || !replaced.is_empty() {
            for view in self.windows.values_mut() {
                if !moves.is_empty() {
                    view.tree.relocate(&moves);
                }
                if !replaced.is_empty() {
                    view.tree.invalidate_subtrees(&replaced);
                }
                view.stale = true;
            }
        }
        let mut parents = BTreeSet::new();
        for path in plan.changed_paths(removed) {
            for node in roots.nodes(path) {
                parents.extend(node.parent());
            }
        }
        if !parents.is_empty() {
            self.invalidate(&parents.into_iter().collect::<Vec<_>>());
        }
    }

    pub fn dispatch(
        &mut self,
        label: &str,
        intent: Navigation,
        files: &impl WorkspaceFiles,
    ) -> Result<(), String> {
        use Navigation::*;
        let view = self.windows.entry(label.into()).or_default();
        let tree = &mut view.tree;
        if !matches!(intent, Read) {
            self.revision += 1;
        }
        match intent {
            Read => (),
            Layout(width, height, visible) => {
                view.width = width.clamp(200, 720);
                view.preview_height = height.clamp(90, 1600);
                view.visible = visible;
            }
            Preview(visible) => view.preview_visible = visible,
            ManagedFiles(visible) => {
                if visible != view.show_managed_files {
                    view.show_managed_files = visible;
                    tree.invalidate(None);
                    view.stale = true;
                }
            }
            Sort(order) => {
                tree.set_sort(order, tree.descending);
                view.stale = true;
            }
            SortDirection(descending) => {
                tree.set_sort(tree.sort, descending);
                view.stale = true;
            }
            Level(id, expand) => {
                self.roots
                    .with_temporary(view.temporary.as_ref(), view.temporary_index)
                    .root(&id)?;
                tree.level(&id, expand);
                view.stale = true;
            }
            CollapseAll => {
                tree.collapse_all();
                view.stale = true;
            }
            Select(n, toggle, range) => {
                if !tree.visible(&n) {
                    return Err("stale_selection".into());
                }
                tree.select(n, toggle, range);
            }
            Toggle(n) => {
                if !tree.visible(&n) {
                    return Err("stale_selection".into());
                }
                tree.toggle(n);
                view.stale = true;
            }
            Reveal(n) => {
                self.roots
                    .with_temporary(view.temporary.as_ref(), view.temporary_index)
                    .path(files, &n, false)?;
                tree.reveal(&n);
                tree.select(n, false, false);
                view.stale = true;
            }
            FollowDocument {
                path,
                temporary_id,
                show,
            } => {
                if let Some(path) = path {
                    let (node, temporary) = if let Some(node) = self.roots.node(&path) {
                        (node, None)
                    } else {
                        let parent = path.parent().ok_or("invalid_path")?;
                        let folder = view
                            .temporary
                            .as_ref()
                            .filter(|r| r.path == parent)
                            .cloned()
                            .unwrap_or_else(|| Folder {
                                id: temporary_id,
                                label: parent
                                    .file_name()
                                    .unwrap_or(parent.as_os_str())
                                    .to_string_lossy()
                                    .into_owned(),
                                path: parent.to_owned(),
                            });
                        let name = path
                            .file_name()
                            .and_then(|n| n.to_str())
                            .ok_or("invalid_name")?;
                        (
                            Node::root(&folder.id).child(name).ok_or("invalid_name")?,
                            Some(folder),
                        )
                    };
                    self.roots
                        .with_temporary(temporary.as_ref(), None)
                        .path(files, &node, false)?;
                    if view.temporary.as_ref().map(|r| &r.id) != temporary.as_ref().map(|r| &r.id) {
                        view.temporary_index = None;
                    }
                    view.temporary = temporary;
                    // Opening a freshly created file can precede the notification.
                    if !tree.visible(&node) {
                        let mut current = node.parent();
                        while let Some(parent) = current {
                            tree.invalidate(Some(&parent));
                            current = parent.parent();
                        }
                    }
                    tree.reveal(&node);
                    tree.select(node, false, false);
                    view.visible |= show;
                } else {
                    view.temporary = None;
                    view.temporary_index = None;
                }
                view.stale = true;
            }
            Up => {
                if let Some(n) = tree.focus.as_ref().and_then(Node::parent) {
                    tree.select(n, false, false);
                }
            }
        }
        if view.stale {
            let folders = self
                .roots
                .with_temporary(view.temporary.as_ref(), view.temporary_index);
            let roots = folders
                .0
                .iter()
                .map(|r| (r.id.clone(), r.label.clone()))
                .collect::<Vec<_>>();
            tree.refresh(&roots, |n| {
                let mut entries = files.list(&folders.path(files, n, false)?)?;
                if !view.show_managed_files {
                    entries.retain(|e| !managed_file(&e.name, e.kind));
                }
                Ok(entries)
            });
            view.stale = false;
        }
        Ok(())
    }

    pub fn targets(&self, label: &str, node: Node) -> Vec<Node> {
        if let Some(view) = self.windows.get(label) {
            if view.tree.selected.contains(&node) && !node.is_root() {
                return view.tree.sources();
            }
        }
        vec![node]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drag_is_one_move_by_identity_even_when_all_rows_between_are_expanded() {
        let mut roots = Folders::default();
        for id in ["A", "B", "C", "D"] {
            roots.register(Folder {
                id: id.into(),
                label: id.into(),
                path: id.into(),
            });
        }
        let order = |f: &Folders| f.0.iter().map(|r| r.id.as_str()).collect::<String>();
        roots.move_root("A", "C", true).unwrap();
        assert_eq!(order(&roots), "BCAD");
        roots.move_root("D", "B", false).unwrap();
        assert_eq!(order(&roots), "DBCA");
        roots.move_root("B", "A", false).unwrap();
        assert_eq!(order(&roots), "DCBA");
        roots.move_root("A", "D", true).unwrap();
        assert_eq!(order(&roots), "DACB");
        roots.move_root("D", "D", true).unwrap();
        assert_eq!(
            roots.move_root("D", "stale", false),
            Err("unknown_root".into())
        );
        assert_eq!(order(&roots), "DACB");
    }

    #[test]
    fn a_private_root_can_move_without_entering_the_shared_order() {
        let folder = |id: &str| Folder {
            id: id.into(),
            label: id.into(),
            path: id.into(),
        };
        let mut ws = FileWorkspace::default();
        ws.register(folder("A"));
        ws.register(folder("B"));
        ws.windows.entry("one".into()).or_default().temporary = Some(folder("X"));
        ws.windows.entry("two".into()).or_default().temporary = Some(folder("Y"));
        let order = |ws: &FileWorkspace, window| {
            ws.roots_for(window)
                .0
                .iter()
                .map(|f| f.id.as_str())
                .collect::<String>()
        };
        ws.reorder_root("one", "X", RootOrder::Before("B")).unwrap();
        assert_eq!(order(&ws, "one"), "AXB");
        assert_eq!(order(&ws, "two"), "ABY");
        ws.reorder_root("one", "B", RootOrder::Before("X")).unwrap();
        assert_eq!(order(&ws, "one"), "ABX");
        ws.reorder_root("two", "Y", RootOrder::Up).unwrap();
        assert_eq!(order(&ws, "two"), "AYB");
        ws.reorder_root("one", "A", RootOrder::After("B")).unwrap();
        assert_eq!(order(&ws, "one"), "BAX");
        assert_eq!(order(&ws, "two"), "BYA");
        assert_eq!(order(&ws, "other"), "BA");
        assert!(ws.reorder_root("two", "X", RootOrder::Down).is_err());
        assert_eq!(ws.roots.0.len(), 2);
    }
}
