//! Reversing coordinates alone cannot reconstruct a deleted reference or
//! the original edge of a shortened range. Retain prior formula text only
//! while the editor session can undo, never in Markdown or in the text value.
use super::*;
use std::collections::VecDeque;

type Position = (String, usize, usize);

struct Repair {
    operation: String,
    source: PathBuf,
    consumer: PathBuf,
    undo: bool,
    working: bool,
    cells: BTreeMap<Position, (String, String)>,
    bytes: usize,
}

#[derive(Default)]
pub(super) struct Repairs {
    entries: VecDeque<Repair>,
    bytes: usize,
}

impl Repairs {
    pub fn remove(&mut self, file: &Path) {
        self.entries
            .retain(|e| e.source != file && e.consumer != file);
        self.bytes = self.entries.iter().map(|e| e.bytes).sum();
    }

    /// A #REF! cell ceases to be an edge of the file graph. Only the
    /// corresponding inverse operation may visit that former consumer.
    pub fn consumers(&self, updates: &[GridUpdate]) -> BTreeMap<PathBuf, BTreeSet<PathBuf>> {
        let mut found = BTreeMap::<PathBuf, BTreeSet<PathBuf>>::new();
        for u in updates {
            for tr in &u.changes {
                let Some(token) = &tr.operation else { continue };
                for record in &self.entries {
                    if record.operation == *token
                        && record.undo != tr.undo
                        && record.source == Path::new(&u.path)
                    {
                        found
                            .entry(record.consumer.clone())
                            .or_default()
                            .insert(record.source.clone());
                    }
                }
            }
        }
        found
    }

    pub fn apply(
        &mut self,
        consumer: &Path,
        source: &Path,
        tr: &GridTransform,
        book: &mut Workbook,
        working: bool,
    ) {
        let change = transform_core(tr);
        let token = tr
            .operation
            .as_deref()
            .filter(|s| !s.is_empty() && s.len() <= 128);
        let old = token.and_then(|op| {
            self.entries.iter().rev().find(|e| {
                e.operation == op
                    && e.source == source
                    && e.consumer == consumer
                    && e.undo != tr.undo
                    && e.working == working
            })
        });
        let saved = token.and_then(|op| {
            self.entries.iter().rev().find(|e| {
                e.operation == op
                    && e.source == source
                    && e.consumer == consumer
                    && e.undo != tr.undo
                    && !e.working
            })
        });
        let mut cells = BTreeMap::new();
        let mut bytes = 0;
        for table in &mut book.tables {
            for (y, row) in table.rows.iter_mut().enumerate() {
                for (x, cell) in row.iter_mut().enumerate() {
                    let Some(formula) = cell.formula.as_mut() else {
                        continue;
                    };
                    let pos = (table.name.clone(), y, x);
                    let next = old
                        .and_then(|e| e.cells.get(&pos))
                        .or_else(|| saved.and_then(|e| e.cells.get(&pos)))
                        .filter(|(_, after)| after == formula)
                        .map(|(before, _)| before.clone())
                        .unwrap_or_else(|| {
                            rewrite(formula, |r| {
                                let name = r.sheet.as_deref()?;
                                let path = target_path(consumer, r.file.as_deref()?)?;
                                (source == path && name.to_lowercase() == tr.name.to_lowercase())
                                    .then(|| change.apply(r))
                            })
                        });
                    if *formula == next {
                        continue;
                    }
                    if token.is_some() {
                        bytes += formula.len() + next.len() + table.name.len() + 128;
                        cells.insert(pos, (formula.clone(), next.clone()));
                    }
                    *formula = next;
                }
            }
        }
        if let Some(operation) = token.filter(|_| !cells.is_empty()) {
            self.bytes += bytes;
            self.entries.push_back(Repair {
                operation: operation.into(),
                source: source.into(),
                consumer: consumer.into(),
                undo: tr.undo,
                working,
                cells,
                bytes,
            });
            while self.entries.len() > 1024 || self.bytes > 16 * 1024 * 1024 {
                if let Some(old) = self.entries.pop_front() {
                    self.bytes -= old.bytes;
                }
            }
        }
    }
}
