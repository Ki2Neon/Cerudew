//! Directed file dependencies. The graph contains only documents loaded by
//! the host from an allowed root. Resolving a path never grants access to it.
use super::{references, Workbook};
use crate::file_workspace::{normalize_path, valid_component, FileKind};
use std::{
    collections::{BTreeMap, BTreeSet, VecDeque},
    path::{Path, PathBuf},
};

pub fn target_path(document: &Path, literal: &str) -> Option<PathBuf> {
    let name = literal.replace('\\', "/");
    if name.starts_with('/')
        || name
            .split('/')
            .any(|s| !matches!(s, "." | "..") && !valid_component(s))
    {
        return None;
    }
    let target = normalize_path(&document.parent()?.join(name))?;
    (FileKind::of(&target) == FileKind::Markdown).then_some(target)
}

pub fn linked_paths(document: &Path, book: &Workbook) -> BTreeMap<String, PathBuf> {
    book.tables
        .iter()
        .flat_map(|t| t.rows.iter().flatten())
        .filter_map(|cell| cell.formula.as_ref())
        .flat_map(|f| references(f))
        .filter_map(|(_, r)| {
            r.file
                .and_then(|s| target_path(document, &s).map(|path| (s, path)))
        })
        .collect()
}

/// One pass over reachable dependents, dependency before consumer. An edit
/// to A can reach D through B and C: D runs once, after both have settled.
#[derive(Default)]
pub struct Graph {
    reverse: BTreeMap<PathBuf, BTreeSet<PathBuf>>,
    forward: BTreeMap<PathBuf, BTreeSet<PathBuf>>,
}
impl Graph {
    pub fn remove(&mut self, file: &Path) {
        if let Some(edges) = self.forward.remove(file) {
            for from in edges {
                if let Some(set) = self.reverse.get_mut(&from) {
                    set.remove(file);
                    if set.is_empty() {
                        self.reverse.remove(&from);
                    }
                }
            }
        }
    }
    pub fn replace(&mut self, file: &Path, inputs: impl IntoIterator<Item = PathBuf>) {
        self.remove(file);
        let targets = inputs.into_iter().collect::<BTreeSet<_>>();
        for path in &targets {
            self.reverse
                .entry(path.clone())
                .or_default()
                .insert(file.to_owned());
        }
        if !targets.is_empty() {
            self.forward.insert(file.to_owned(), targets);
        }
    }
    pub fn targets(&self, path: &Path) -> impl Iterator<Item = &PathBuf> {
        self.forward.get(path).into_iter().flatten()
    }
    pub fn affected(&self, paths: impl IntoIterator<Item = PathBuf>) -> Vec<(PathBuf, bool)> {
        self.affected_including(paths, BTreeSet::new())
    }
    /// Include pending jobs and consumers whose only link was temporarily
    /// deleted. These roots must precede downstream readers on a retry.
    pub fn affected_including(
        &self,
        paths: impl IntoIterator<Item = PathBuf>,
        mut remaining: BTreeSet<PathBuf>,
    ) -> Vec<(PathBuf, bool)> {
        let mut changed = VecDeque::from_iter(paths);
        changed.extend(remaining.iter().cloned());
        while let Some(file) = changed.pop_front() {
            for next in self.reverse.get(&file).into_iter().flatten() {
                if remaining.insert(next.clone()) {
                    changed.push_back(next.clone());
                }
            }
        }
        let mut degree = remaining
            .iter()
            .map(|path| {
                (
                    path.clone(),
                    self.targets(path)
                        .filter(|p| remaining.contains(*p))
                        .count(),
                )
            })
            .collect::<BTreeMap<_, _>>();
        let mut ready = VecDeque::from_iter(
            degree
                .iter()
                .filter(|(_, n)| **n == 0)
                .map(|(p, _)| p.clone()),
        );
        let mut list = vec![];
        while let Some(file) = ready.pop_front() {
            remaining.remove(&file);
            for next in self.reverse.get(&file).into_iter().flatten() {
                if let Some(n) = degree.get_mut(next) {
                    *n -= 1;
                    if *n == 0 {
                        ready.push_back(next.clone());
                    }
                }
            }
            list.push((file, false));
        }
        // Leave cyclic components and their downstream consumers on cached
        // values. A cyclic write must not feed the next watcher batch.
        list.extend(remaining.into_iter().map(|p| (p, true)));
        list
    }
}
#[test]
fn ordering_and_cycle() {
    let mut graph = Graph::default();
    for (file, deps) in [("d", vec!["b", "c"]), ("b", vec!["a"]), ("c", vec!["a"])] {
        graph.replace(Path::new(file), deps.into_iter().map(PathBuf::from));
    }
    assert_eq!(
        graph.affected(["a".into()]),
        vec![
            ("b".into(), false),
            ("c".into(), false),
            ("d".into(), false)
        ]
    );
    graph.replace(Path::new("a"), ["b".into()]);
    assert!(graph.affected(["a".into()]).iter().all(|(_, cycle)| *cycle));
    assert!(target_path(Path::new("sub/a.md"), "../../bad.md").is_none());
    assert!(target_path(Path::new("a.md"), "c:/unregistered.md").is_none());
    assert!(target_path(Path::new("a.md"), "https://s/b.md").is_none());
}
