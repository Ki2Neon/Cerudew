use super::{FileKind, Node};
use std::collections::{BTreeSet, HashMap, HashSet};

#[derive(Clone, Debug)]
pub struct Entry {
    pub name: String,
    pub kind: FileKind,
    pub size: Option<u64>,
    pub modified: u64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Sort {
    #[default]
    Name,
    Modified,
    Size,
}

impl Sort {
    /// Folder grouping and the user-defined order of roots are independent of
    /// ascending/descending order. Names break ties deterministically.
    fn sort_entries(self, entries: &mut [Entry], descending: bool) {
        let key = |e: &Entry| {
            let value = match self {
                Sort::Name => 0,
                Sort::Modified => e.modified,
                Sort::Size => e.size.unwrap_or(0),
            };
            (value, e.name.to_lowercase(), e.name.clone())
        };
        if descending {
            entries
                .sort_by_cached_key(|e| (e.kind != FileKind::Directory, std::cmp::Reverse(key(e))));
        } else {
            entries.sort_by_cached_key(|e| (e.kind != FileKind::Directory, key(e)));
        }
    }
}

#[derive(Clone, Debug)]
pub struct TreeRow {
    pub node: Node,
    pub entry: Entry,
    pub depth: usize,
    pub expanded: bool,
    pub error: Option<String>,
}

/// One window's navigation state. Only expanded directories require a listing.
/// Rows are flattened once per structure change, never per scroll event.
#[derive(Default)]
pub struct FileTree {
    pub expanded: BTreeSet<Node>,
    pub selected: HashSet<Node>,
    /// A confirmation belongs to a specific selection, including offscreen rows.
    pub selection_revision: u64,
    pub focus: Option<Node>,
    pub sort: Sort,
    pub descending: bool,
    pub rows: Vec<TreeRow>,
    anchor: Option<Node>,
    directories: HashMap<Node, Result<Vec<Entry>, String>>,
    positions: HashMap<Node, usize>,
}

impl FileTree {
    pub fn position(&self, node: &Node) -> Option<usize> {
        self.positions.get(node).copied()
    }
    pub fn visible(&self, node: &Node) -> bool {
        self.positions.contains_key(node)
    }
    pub fn invalidate(&mut self, parent: Option<&Node>) -> bool {
        if let Some(parent) = parent {
            self.directories.remove(parent).is_some()
        } else {
            self.directories.clear();
            true
        }
    }
    pub fn toggle(&mut self, node: Node) {
        if !self.expanded.remove(&node) {
            self.expanded.insert(node);
        } else {
            self.focus_visible_ancestor();
        }
    }
    /// The frontier is measured once, before changing a single row. A branch
    /// can be deeper than its neighbour, even under the same root.
    pub fn level(&mut self, id: &str, expand: bool) {
        let directories = self
            .rows
            .iter()
            .filter(|r| r.node.root_id == id && r.entry.kind == FileKind::Directory);
        self.expanded.retain(|n| n.root_id != id);
        if expand {
            // Discard remembered expansion below a closed directory, otherwise
            // opening that directory could unfold an arbitrary number of levels.
            self.expanded.extend(directories.map(|r| r.node.clone()));
        } else {
            // Only parents with an already expanded child remain open.
            self.expanded.extend(
                directories
                    .filter(|r| r.expanded)
                    .filter_map(|r| r.node.parent()),
            );
            self.focus_visible_ancestor();
        }
    }
    pub fn collapse_all(&mut self) {
        self.expanded.clear();
        self.focus_visible_ancestor();
    }
    fn focus_visible_ancestor(&mut self) {
        let mut cursor = self.focus.as_ref().and_then(Node::parent);
        let mut ancestor = None;
        while let Some(node) = cursor {
            cursor = node.parent();
            if !self.expanded.contains(&node) {
                ancestor = Some(node);
            }
        }
        if let Some(node) = ancestor {
            self.select(node, false, false);
        }
    }
    pub fn invalidate_subtrees(&mut self, replaced: &HashSet<Node>) {
        self.directories.retain(|node, _| {
            let mut current = Some(node.clone());
            while let Some(n) = current {
                if replaced.contains(&n) {
                    return false;
                }
                current = n.parent();
            }
            true
        });
    }
    pub fn reveal(&mut self, node: &Node) {
        let mut cursor = node.parent();
        while let Some(parent) = cursor {
            cursor = parent.parent();
            self.expanded.insert(parent);
        }
    }
    pub fn set_sort(&mut self, sort: Sort, descending: bool) {
        if (sort, descending) == (self.sort, self.descending) {
            return;
        }
        self.sort = sort;
        self.descending = descending;
        for entries in self.directories.values_mut().flatten() {
            sort.sort_entries(entries, descending);
        }
    }

    pub fn refresh(
        &mut self,
        roots: &[(String, String)],
        mut list: impl FnMut(&Node) -> Result<Vec<Entry>, String>,
    ) {
        self.rows.clear();
        self.positions.clear();
        let mut stack: Vec<_> = roots
            .iter()
            .rev()
            .map(|(id, name)| {
                (
                    Node::root(id),
                    Entry {
                        name: name.clone(),
                        kind: FileKind::Directory,
                        size: None,
                        modified: 0,
                    },
                    0,
                )
            })
            .collect();
        let sort = self.sort;
        while let Some((node, entry, depth)) = stack.pop() {
            let expanded = entry.kind == FileKind::Directory && self.expanded.contains(&node);
            let mut error = None;
            if expanded {
                let children = self.directories.entry(node.clone()).or_insert_with(|| {
                    let mut entries = list(&node)?;
                    sort.sort_entries(&mut entries, self.descending);
                    Ok(entries)
                });
                match children {
                    Ok(entries) => stack.extend(
                        entries
                            .iter()
                            .rev()
                            .filter_map(|e| Some((node.child(&e.name)?, e.clone(), depth + 1))),
                    ),
                    Err(e) => error = Some(e.clone()),
                }
            }
            self.positions.insert(node.clone(), self.rows.len());
            self.rows.push(TreeRow {
                node,
                entry,
                depth,
                expanded,
                error,
            });
        }
        self.directories
            .retain(|node, _| self.expanded.contains(node) && self.positions.contains_key(node));
        let registered = |node: &Node| roots.iter().any(|(id, _)| id == &node.root_id);
        self.expanded.retain(registered);
        let size = self.selected.len();
        self.selected
            .retain(|node| self.positions.contains_key(node));
        if size != self.selected.len() {
            self.selection_revision += 1;
        }
        if self
            .focus
            .as_ref()
            .is_some_and(|n| !self.positions.contains_key(n))
        {
            self.focus = None;
            self.anchor = None;
        }
    }

    pub fn select(&mut self, node: Node, toggle: bool, range: bool) {
        self.selection_revision += 1;
        if !toggle {
            self.selected.clear();
        }
        if let Some((i, j)) = self
            .anchor
            .as_ref()
            .and_then(|a| self.position(a))
            .zip(self.position(&node))
            .filter(|_| range)
        {
            for row in &self.rows[i.min(j)..=i.max(j)] {
                if !row.node.is_root() {
                    self.selected.insert(row.node.clone());
                }
            }
        } else {
            if !toggle || !self.selected.remove(&node) {
                self.selected.insert(node.clone());
            }
            self.anchor = Some(node.clone());
        }
        self.focus = Some(node);
    }
    /// Apply all disjoint moves at once. A large selection is traversed once,
    /// and a destination that is itself an old path is never moved twice.
    pub fn relocate(&mut self, moves: &HashMap<Node, Node>) {
        fn moved(node: &Node, moves: &HashMap<Node, Node>) -> Option<Node> {
            let mut from = node.clone();
            loop {
                if let Some(to) = moves.get(&from) {
                    return Some(node.remap(&from, to));
                }
                from = from.parent()?;
            }
        }
        let remap = |n: Node| moved(&n, moves).unwrap_or(n);
        let mut selection_changed = false;
        self.selected = self
            .selected
            .drain()
            .map(|n| {
                if let Some(dest) = moved(&n, moves) {
                    selection_changed = true;
                    dest
                } else {
                    n
                }
            })
            .collect();
        if selection_changed {
            self.selection_revision += 1;
        }
        self.expanded = std::mem::take(&mut self.expanded)
            .into_iter()
            .map(remap)
            .collect();
        for n in self.focus.iter_mut().chain(self.anchor.iter_mut()) {
            if let Some(dest) = moved(n, moves) {
                *n = dest;
            }
        }
        if let Some(n) = self.focus.clone() {
            self.reveal(&n);
        }
        self.directories.retain(|n, _| moved(n, moves).is_none());
    }
    /// Reduce a selection of ancestors and their children to disjoint sources.
    pub fn sources(&self) -> Vec<Node> {
        let mut result = vec![];
        for row in &self.rows {
            let n = &row.node;
            if n.is_root() || !self.selected.contains(n) {
                continue;
            }
            let mut p = n.parent();
            while let Some(parent) = p.as_ref() {
                if !parent.is_root() && self.selected.contains(parent) {
                    break;
                }
                p = parent.parent();
            }
            if p.is_none() {
                result.push(n.clone());
            }
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn file(name: &str) -> Entry {
        Entry {
            name: name.into(),
            kind: FileKind::Markdown,
            size: Some(1),
            modified: 1,
        }
    }
    #[test]
    fn lazy_tree_range_and_relocation() {
        let roots = vec![("a".into(), "A".into())];
        let mut tree = FileTree::default();
        tree.refresh(&roots, |_| panic!("closed root"));
        let root = Node::root("a");
        tree.toggle(root.clone());
        tree.refresh(&roots, |_| Ok(vec![file("c"), file("a"), file("b")]));
        let a = root.child("a").unwrap();
        let c = root.child("c").unwrap();
        tree.select(a.clone(), false, false);
        tree.select(c.clone(), false, true);
        assert_eq!(tree.sources().len(), 3);
        tree.select(c.clone(), true, false);
        assert_eq!(tree.sources().len(), 2);
        tree.select(c.clone(), false, false);
        let d = root.child("d").unwrap();
        tree.relocate(&HashMap::from([(c, d.clone())]));
        assert_eq!(tree.focus.as_ref(), Some(&d));
        assert_eq!(tree.selected, HashSet::from([d]));
    }

    fn folder(name: &str) -> Entry {
        Entry {
            kind: FileKind::Directory,
            size: None,
            ..file(name)
        }
    }

    #[test]
    fn one_level_changes_each_visible_branch_only_once_in_the_requested_root() {
        let roots = vec![("a".into(), "A".into()), ("b".into(), "B".into())];
        let a = Node::root("a");
        let b = Node::root("b");
        let deep = a.child("deep").unwrap();
        let mid = deep.child("child").unwrap();
        let end = mid.child("child").unwrap();
        let shallow = a.child("shallow").unwrap();
        let hidden = shallow.child("child").unwrap();
        let list = |n: &Node| {
            Ok(if n.is_root() {
                vec![folder("deep"), folder("shallow")]
            } else {
                vec![folder("child"), file("note.md")]
            })
        };
        let mut tree = FileTree::default();
        tree.expanded.extend([
            a.clone(),
            deep.clone(),
            mid.clone(),
            end.clone(),
            shallow.clone(),
            b.clone(),
        ]);
        tree.refresh(&roots, list);
        tree.select(end.child("note.md").unwrap(), false, false);
        tree.level("a", false);
        tree.refresh(&roots, list);
        assert_eq!(
            tree.expanded,
            BTreeSet::from([a.clone(), deep.clone(), mid.clone(), b.clone()])
        );
        assert_eq!(tree.focus.as_ref(), Some(&end));
        // Expanding one step must not restore a hidden expanded grandchild.
        tree.expanded.insert(hidden.clone());
        tree.level("a", true);
        tree.refresh(&roots, list);
        assert_eq!(
            tree.expanded,
            BTreeSet::from([a.clone(), deep, mid, end, shallow, b.clone()])
        );
        assert!(tree.visible(&hidden));
        assert!(!tree.visible(&hidden.child("child").unwrap()));
        tree.collapse_all();
        tree.refresh(&roots, list);
        assert!(tree.expanded.is_empty());
        assert_eq!(tree.rows.len(), 2);
        assert_eq!(tree.focus.as_ref(), Some(&a));
    }

    #[test]
    fn direction_reorders_cached_siblings_without_mixing_roots_or_directories() {
        let roots = vec![("a".into(), "Second".into()), ("b".into(), "First".into())];
        let mut tree = FileTree::default();
        tree.toggle(Node::root("a"));
        tree.refresh(&roots, |_| {
            Ok(vec![
                Entry {
                    modified: 3,
                    size: Some(0),
                    ..file("abc")
                },
                Entry {
                    modified: 2,
                    size: Some(2),
                    ..file("Beta")
                },
                folder("docs"),
                folder("media"),
            ])
        });
        for (key, descending, expected) in [
            (Sort::Name, false, ["docs", "media", "abc", "Beta"]),
            (Sort::Name, true, ["media", "docs", "Beta", "abc"]),
            (Sort::Modified, true, ["media", "docs", "abc", "Beta"]),
            (Sort::Size, false, ["docs", "media", "abc", "Beta"]),
            (Sort::Size, true, ["media", "docs", "Beta", "abc"]),
        ] {
            tree.set_sort(key, descending);
            tree.refresh(&roots, |_| panic!("sorting must not read the directory"));
            assert_eq!(tree.rows[0].entry.name, "Second");
            assert_eq!(tree.rows[5].entry.name, "First");
            assert_eq!(
                tree.rows[1..5]
                    .iter()
                    .map(|row| row.entry.name.as_str())
                    .collect::<Vec<_>>(),
                expected
            );
        }
    }

    #[test]
    fn large_tree_window_does_not_enumerate_again() {
        let roots = vec![("root".into(), "Project".into())];
        let mut tree = FileTree::default();
        tree.toggle(Node::root("root"));
        for count in [10_000, 100_000] {
            let start = std::time::Instant::now();
            tree.invalidate(None);
            tree.refresh(&roots, |_| {
                Ok((0..count)
                    .rev()
                    .map(|i| file(&format!("note{i:06}.md")))
                    .collect())
            });
            assert_eq!(tree.rows.len(), count + 1);
            let node = tree.rows[count / 2].node.clone();
            tree.select(node.clone(), false, false);
            assert_eq!(tree.position(&node), Some(count / 2));
            eprintln!("rows={count} flatten={:?}", start.elapsed());
            tree.refresh(&roots, |_| panic!("unexpected re-read"));
        }
    }
}
