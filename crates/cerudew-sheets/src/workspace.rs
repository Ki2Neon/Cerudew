//! Saved-file catalog. Callers own path authorization, locking, file I/O,
//! version checks and persistence. Only saved copies participate as inputs.
mod repairs;
use super::*;
use cerudew_core::file_workspace::relative_path;
use dependencies::{linked_paths, target_path, Graph};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::{Path, PathBuf},
};

struct Document {
    version: String,
    source: String,
}
#[derive(Default)]
pub struct Directory {
    graph: Graph,
    repairs: repairs::Repairs,
    docs: BTreeMap<PathBuf, Document>,
    pub warnings: BTreeSet<PathBuf>,
}

/// Validate coordinates before applying a serialized operation from an
/// editor or the recovery queue. Deletions may repeat, destinations may not.
pub fn validate_transforms(changes: &[GridTransform]) -> Result<(), String> {
    fn valid_axis(map: &[Option<usize>], limit: usize) -> bool {
        if map.len() > limit {
            return false;
        }
        let mut seen = std::collections::HashSet::new();
        map.iter()
            .flatten()
            .all(|&index| index < limit && seen.insert(index))
    }
    for change in changes {
        if !valid_name(&change.name)
            || change.renamed.as_deref().is_some_and(|s| !valid_name(s))
            || change
                .operation
                .as_ref()
                .is_some_and(|op| op.is_empty() || op.len() > 128)
            || !valid_axis(&change.rows, MAX_ROWS)
            || !valid_axis(&change.columns, MAX_COLS)
        {
            return Err("invalid_transform".into());
        }
        if let Some(([a, b, c, d], y, x)) = change.moved {
            if a > c
                || b > d
                || c >= MAX_ROWS
                || d >= MAX_COLS
                || y >= MAX_ROWS - (c - a)
                || x >= MAX_COLS - (d - b)
            {
                return Err("invalid_transform".into());
            }
        }
    }
    Ok(())
}

pub fn infer(before: &str, after: &str) -> Result<Vec<GridTransform>, String> {
    let old = Workbook::parse(before);
    let new = Workbook::parse(after);
    let mut changes = vec![];
    for (i, t) in old.tables.iter().enumerate().filter(|(_, t)| t.named) {
        let n = new.sheet_index(&t.name).or_else(|| {
            let candidate = new.tables.get(i)?;
            // A bare rename is unambiguous only if the same sheet body
            // still occurs at the same location and both names are unique.
            (old.tables.len() == new.tables.len()
                && candidate.named
                && t.rows == candidate.rows
                && new.sheet_index(&candidate.name) == Some(i)
                && old.sheet_index(&candidate.name).is_none())
            .then_some(i)
        });
        let Some(n) = n else {
            continue;
        };
        let change = t.infer(&new.tables[n])?;
        if change != Transform::default() {
            changes.push(transform_payload(&t.name, &change));
        }
    }
    Ok(changes)
}
fn key(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

impl Directory {
    pub fn paths(&self) -> impl Iterator<Item = &PathBuf> {
        self.docs.keys()
    }
    pub fn version(&self, path: &Path) -> Option<&str> {
        self.docs.get(path).map(|d| d.version.as_str())
    }
    pub fn source(&self, path: &Path) -> Option<&str> {
        self.docs.get(path).map(|d| d.source.as_str())
    }
    pub fn list(&self, document: &Path) -> Vec<String> {
        self.docs
            .iter()
            .filter(|(p, d)| p.as_path() != document && !d.source.is_empty())
            .filter_map(|(p, _)| relative_path(document, p))
            .collect()
    }
    pub fn read(&self, document: &Path, raw: &str) -> Result<GridFile, String> {
        let target = target_path(document, raw).ok_or("invalid_path")?;
        let doc = self.docs.get(&target).ok_or("missing_file")?;
        Ok(project_file(
            raw.to_string(),
            doc.version.clone(),
            &doc.source,
        ))
    }
    pub fn remove(&mut self, path: &Path) -> Option<GridUpdate> {
        self.docs.remove(path)?;
        self.graph.remove(path);
        self.repairs.remove(path);
        self.warnings.remove(path);
        Some(GridUpdate {
            path: key(path),
            version: String::new(),
            changes: vec![],
        })
    }
    /// 'None' means an external edit. Explicit grid operations carry exact
    /// coordinates, which remain unambiguous even for identical rows.
    pub fn observe(
        &mut self,
        path: PathBuf,
        version: String,
        mut source: String,
        exact: Option<Vec<GridTransform>>,
    ) -> Option<GridUpdate> {
        if self.version(&path) == Some(&version) {
            return None;
        }
        let book = Workbook::parse(&source);
        if book.tables.is_empty() {
            source.clear();
        }
        self.warnings.remove(&path);
        let changes = match self.docs.get(&path) {
            Some(old) if old.source == source => vec![],
            Some(old) => match exact {
                Some(changes) if !changes.is_empty() => changes,
                _ => infer(&old.source, &source).unwrap_or_else(|_| {
                    self.warnings.insert(path.clone());
                    Vec::new()
                }),
            },
            None => exact.unwrap_or_default(),
        };
        self.graph
            .replace(&path, linked_paths(&path, &book).into_values());
        let update = GridUpdate {
            path: key(&path),
            version: version.clone(),
            changes,
        };
        self.docs.insert(path, Document { version, source });
        Some(update)
    }
    pub fn plan(&self, updates: &[GridUpdate]) -> Vec<GridJob> {
        self.plan_including(updates, &[])
    }
    pub fn plan_including(&self, updates: &[GridUpdate], pending: &[GridJob]) -> Vec<GridJob> {
        let by_path = updates
            .iter()
            .map(|u| (PathBuf::from(&u.path), u))
            .collect::<BTreeMap<_, _>>();
        let repairs = self.repairs.consumers(updates);
        let mut included = repairs.keys().cloned().collect::<BTreeSet<_>>();
        included.extend(pending.iter().map(|job| PathBuf::from(&job.path)));
        self.graph
            .affected_including(by_path.keys().cloned(), included)
            .into_iter()
            .map(|(path, cycle)| {
                let targets = self
                    .graph
                    .targets(&path)
                    .chain(repairs.get(&path).into_iter().flatten())
                    .collect::<BTreeSet<_>>();
                let mut inputs = targets
                    .into_iter()
                    .filter_map(|p| by_path.get(p).map(|u| (*u).clone()))
                    .collect::<Vec<_>>();
                if let Some(job) = pending.iter().find(|job| Path::new(&job.path) == path) {
                    if inputs.is_empty() {
                        inputs = job.inputs.clone();
                    }
                }
                GridJob {
                    path: key(&path),
                    inputs,
                    cycle,
                }
            })
            .collect()
    }
    pub fn prepare(&mut self, job: &GridJob, working: Option<&str>) -> Result<GridWrite, String> {
        self.prepare_scoped(job, working, |_| true)
    }
    pub fn prepare_scoped(
        &mut self,
        job: &GridJob,
        working: Option<&str>,
        allowed: impl Fn(&Path) -> bool,
    ) -> Result<GridWrite, String> {
        let path = Path::new(&job.path);
        let saved = self.docs.get(path).ok_or("missing_file")?;
        let source = working.unwrap_or(&saved.source);
        let before = Workbook::parse(source);
        let mut book = before.clone();
        let mut files = vec![];
        let mut deps = vec![];
        let mut warnings = vec![];
        for update in &job.inputs {
            validate_transforms(&update.changes)?;
        }
        for update in &job.inputs {
            let target = Path::new(&update.path);
            if !allowed(target) {
                continue;
            }
            if self.warnings.contains(target) {
                warnings.push("ambiguous_axis".into());
            }
            if !update.changes.is_empty()
                && self
                    .docs
                    .get(target)
                    .is_none_or(|d| d.version != update.version)
            {
                return Err("external_document_changed".into());
            }
            for tr in &update.changes {
                self.repairs
                    .apply(path, target, tr, &mut book, working.is_some());
            }
        }
        // Recovering the last link can reintroduce a dependency, deleting
        // one can remove it. Always project from the repaired text.
        let mut targets = BTreeSet::new();
        for (raw, target) in linked_paths(path, &book) {
            if !allowed(&target) {
                continue;
            }
            if let Some(doc) = self.docs.get(&target) {
                targets.insert(target);
                if !job.cycle {
                    files.push(project_file(raw, doc.version.clone(), &doc.source));
                }
            }
        }
        targets.extend(
            job.inputs
                .iter()
                .filter(|u| !u.changes.is_empty())
                .map(|u| PathBuf::from(&u.path))
                .filter(|p| allowed(p)),
        );
        for target in targets {
            if let Some(doc) = self.docs.get(&target) {
                deps.push((key(&target), doc.version.clone()));
            }
        }
        let structural = book
            .tables
            .iter()
            .zip(&before.tables)
            .any(|(a, b)| a.rows != b.rows);
        if job.cycle {
            warnings.push("file_cycle".into());
        }
        calc::evaluate(&mut book, &files, false, &[], &mut warnings)?;
        let content = apply(source, &book.patches(source, &before));
        Ok(GridWrite {
            version: saved.version.clone(),
            content,
            structural,
            dependencies: deps,
            warnings,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn update(dir: &mut Directory, path: &str, version: &str, text: &str) -> GridUpdate {
        dir.observe(path.into(), version.into(), text.into(), None)
            .unwrap()
    }
    fn table(name: &str, body: &str) -> String {
        format!("<!-- c table_name:\"{name}\" -->\r\n| A | B |\r\n| --- | --- |\r\n{body}")
    }
    #[test]
    fn saved_only_and_transitive() {
        let mut dir = Directory::default();
        let first = table("単価", "| 10 | 3 |");
        let second = table("集計", "| 20<!-- c ='[../a.md]単価'!A2*2 --> | 予定 |");
        let third = table("報告", "| 21<!-- c ='[sub/b.md]集計'!A2+1 --> | |");
        update(&mut dir, "a.md", "1", &first);
        update(&mut dir, "sub/b.md", "2", &second);
        update(&mut dir, "c.md", "3", &third);
        let up = update(&mut dir, "a.md", "4", &first.replace("10", "20"));
        let jobs = dir.plan(&[up]);
        assert_eq!(jobs.len(), 2);
        let write = dir.prepare(&jobs[0], None).unwrap();
        assert_eq!(write.content, second.replace("20", "40"));
        assert!(!write.structural);
        assert_eq!(
            dir.prepare(&jobs[0], Some(&second.replace("予定", "作業中")))
                .unwrap()
                .content,
            second.replace("20", "40").replace("予定", "作業中")
        );
        update(&mut dir, "sub/b.md", "5", &write.content);
        assert_eq!(
            dir.prepare(&jobs[1], None).unwrap().content,
            third.replace("21", "41")
        );
        assert!(dir
            .observe("sub/b.md".into(), "5".into(), write.content, None)
            .is_none());
    }
    #[test]
    fn remaps_dirty_and_saved_independently_and_retains_missing_values() {
        let mut dir = Directory::default();
        let data = table("単価", "| 10 | 3 |");
        let consumer = table("集計", "| 20<!-- c ='[a.md]単価'!A2*2 --> | 保存済み |");
        update(&mut dir, "a.md", "1", &data);
        update(&mut dir, "b.md", "2", &consumer);
        let up = update(
            &mut dir,
            "a.md",
            "3",
            &data.replace("| 10", "| 1 | 2 |\r\n| 10"),
        );
        let jobs = dir.plan(&[up]);
        let disk = dir.prepare(&jobs[0], None).unwrap();
        assert!(disk.structural);
        assert_eq!(disk.content, consumer.replace("A2", "A3"));
        let work = dir
            .prepare(&jobs[0], Some(&consumer.replace("保存済み", "未保存")))
            .unwrap();
        assert_eq!(work.content, disk.content.replace("保存済み", "未保存"));
        let missing = dir.remove(Path::new("a.md")).unwrap();
        let jobs = dir.plan(&[missing]);
        let pending = dir.prepare(&jobs[0], None).unwrap();
        assert!(pending.content.contains("@stale") && pending.content.contains("20<!--"));
    }
}

#[test]
fn serialized_coordinate_maps_are_bounded_and_unique() {
    let mut tr = transform_payload("売上", &Transform::default());
    tr.moved = Some(([0, 1, 2, 3], usize::MAX, 4));
    assert!(validate_transforms(&[tr.clone()]).is_err());
    tr.moved = None;
    tr.columns = vec![Some(1), Some(1)];
    assert!(validate_transforms(&[tr.clone()]).is_err());
    tr.columns = vec![None, None, Some(0)];
    assert!(validate_transforms(&[tr]).is_ok());
}
