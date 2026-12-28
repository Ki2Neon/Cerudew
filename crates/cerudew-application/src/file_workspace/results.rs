use super::{FileKind, Folders, Match, Node};

/// A traversal emits contiguous matches per file. Store the file identity once,
/// even if a large log matches on every line. Paging is O(visible rows).
#[derive(Default)]
pub struct SearchResults {
    files: Vec<MatchedFile>,
    hits: Vec<SearchHit>,
}
pub struct MatchedFile {
    pub node: Node,
    pub name: String,
    pub kind: FileKind,
    pub root_label: String,
    pub occurrences: usize,
}
pub struct SearchHit {
    file: usize,
    pub line: Option<usize>,
    pub page: Option<u32>,
    pub excerpt: String,
}
impl SearchResults {
    pub fn total(&self) -> usize {
        self.hits.len()
    }

    pub fn append(&mut self, roots: &Folders, item: Match<'_>) {
        if self.files.last().is_none_or(|f| f.node != *item.node) {
            self.files.push(MatchedFile {
                node: item.node.clone(),
                name: item.entry.name.clone(),
                kind: item.entry.kind,
                root_label: roots
                    .root(&item.node.root_id)
                    .map(|r| r.label.clone())
                    .unwrap_or_default(),
                occurrences: 0,
            });
        }
        let file = self.files.len() - 1;
        // A filename match already identifies the file. Fold it into the
        // first content match so the file is not counted twice.
        if self
            .hits
            .last()
            .is_some_and(|h| h.file == file && h.line.is_none() && h.page.is_none())
        {
            self.hits.pop();
            self.files[file].occurrences -= 1;
        }
        self.files[file].occurrences += 1;
        self.hits.push(SearchHit {
            file,
            line: item.line,
            page: item.page,
            excerpt: item.excerpt,
        });
    }
    pub fn page(
        &self,
        start: usize,
        count: usize,
    ) -> impl Iterator<Item = (&MatchedFile, &SearchHit)> {
        self.hits
            .iter()
            .skip(start)
            .take(count)
            .map(|hit| (&self.files[hit.file], hit))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::file_workspace::{Entry, Folder};
    #[test]
    fn grouped_matches_share_identity_and_do_not_duplicate_name_hits() {
        let roots = Folders(vec![Folder {
            id: "id".into(),
            label: "A".into(),
            path: "a".into(),
        }]);
        let node = Node::root("id").child("x.md").unwrap();
        let entry = Entry {
            name: "x.md".into(),
            kind: FileKind::Markdown,
            size: None,
            modified: 0,
        };
        let mut results = SearchResults::default();
        for line in [None, Some(2), Some(3)] {
            results.append(
                &roots,
                Match {
                    node: &node,
                    entry: &entry,
                    line,
                    page: None,
                    excerpt: "x".into(),
                },
            );
        }
        assert_eq!(results.total(), 2);
        let (file, hit) = results.page(1, 1).next().unwrap();
        assert_eq!(file.occurrences, 2);
        assert_eq!(file.root_label, "A");
        assert_eq!(hit.line, Some(3));
    }
}
