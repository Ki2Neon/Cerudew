//! A session-local undo stack per table, independent of the document history.
//! Calculated values and externally repaired references are derived state.
//! Structural edits rebase the other stacks without consuming their steps.
use super::{apply, references, rewrite, Sheet, Transform, Workbook};
use std::collections::HashMap;

#[derive(Default)]
pub struct GridHistory {
    stacks: HashMap<u32, Stack>,
    serial: u64,
}
#[derive(Default)]
struct Stack {
    undo: Vec<Step>,
    redo: Vec<Step>,
}
struct Step {
    serial: u64,
    before: String,
    after: String,
    effects: Vec<Movement>,
}
/// Distinguish two distinct lost references even when both display #REF!.
/// Snapshot 0 is the current document. Other slots identify either end of a step.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
struct Slot {
    table: u32,
    snapshot: u64,
    row: usize,
    col: usize,
}

#[derive(Default)]
struct Movement {
    from: String,
    to: String,
    forward: Transform,
    backward: Transform,
    lost: HashMap<Slot, (String, String)>,
}

/// A saved input moved after a local edit. Capture only unambiguous token
/// replacements, so older formulas can keep their own arguments and literals.
#[derive(Default)]
struct Remaps {
    references: HashMap<String, Option<String>>,
    paths: HashMap<String, Option<String>>,
}
impl Remaps {
    fn note(map: &mut HashMap<String, Option<String>>, from: String, to: String) {
        map.entry(from)
            .and_modify(|old| {
                if old.as_ref() != Some(&to) {
                    *old = None;
                }
            })
            .or_insert(Some(to));
    }
    fn observe(&mut self, from: &str, to: &str) {
        let links = |s: &str| {
            references(s)
                .into_iter()
                .map(|(_, r)| r)
                .filter(|r| r.file.is_some())
                .collect::<Vec<_>>()
        };
        let (before, after) = (links(from), links(to));
        // A #REF! carries no coordinates. Restore it only by exact match.
        if before.len() != after.len() {
            return;
        }
        for (old, new) in before.into_iter().zip(after) {
            Self::note(&mut self.references, old.label(), new.label());
            if let (Some(a), Some(b)) = (old.file, new.file) {
                if a != b {
                    Self::note(&mut self.paths, a, b);
                }
            }
        }
    }
    fn apply(&self, formula: &str) -> String {
        rewrite(formula, |mut r| {
            let file = r.file.as_ref()?;
            if let Some(replacement) = self.references.get(&r.label()) {
                return replacement.clone();
            }
            r.file = Some(self.paths.get(file)?.clone()?);
            Some(r.label())
        })
    }
}

fn inverse_map(map: &[Option<usize>], size: usize) -> Vec<Option<usize>> {
    if map.is_empty() {
        return vec![];
    }
    let mut back = vec![None; size];
    for (i, j) in map.iter().enumerate() {
        if let Some(slot) = j.and_then(|j| back.get_mut(j)) {
            *slot = Some(i);
        }
    }
    back
}
impl Movement {
    fn new(from: String, forward: Transform, after: &Sheet) -> Self {
        let to = forward.renamed.clone().unwrap_or_else(|| from.clone());
        let backward = Transform {
            operation: forward.operation.clone(),
            undo: true,
            rows: inverse_map(&forward.rows, after.rows.len()),
            columns: inverse_map(&forward.columns, after.columns()),
            renamed: forward.renamed.as_ref().map(|_| from.clone()),
            moved: forward
                .moved
                .map(|([a, b, c, d], y, x)| ([y, x, y + c - a, x + d - b], a, b)),
        };
        Self {
            from,
            to,
            forward,
            backward,
            lost: HashMap::new(),
        }
    }
    fn direction(&self, redo: bool) -> (&str, &Transform) {
        if redo {
            (&self.from, &self.forward)
        } else {
            (&self.to, &self.backward)
        }
    }
    fn map(&self, formula: &str, redo: bool) -> String {
        let (name, change) = self.direction(redo);
        rewrite(formula, |r| {
            (r.file.is_none()
                && r.sheet
                    .as_deref()
                    .is_some_and(|s| s.to_lowercase() == name.to_lowercase()))
            .then(|| change.apply(r))
        })
    }
    fn rewrite_sheet(&mut self, table: u32, snapshot: u64, sheet: &mut Sheet, redo: bool) {
        for (row, cells) in sheet.rows.iter_mut().enumerate() {
            for (col, cell) in cells.iter_mut().enumerate() {
                let Some(f) = &mut cell.formula else {
                    continue;
                };
                let slot = Slot {
                    table,
                    snapshot,
                    row,
                    col,
                };
                // Snapshots created after a deletion inherit the missing
                // formula of the live cell. Never replace an edited formula.
                let original = Slot {
                    snapshot: 0,
                    ..slot
                };
                if let Some((before, after)) =
                    self.lost.get(&slot).or_else(|| self.lost.get(&original))
                {
                    let (a, b) = if redo {
                        (before, after)
                    } else {
                        (after, before)
                    };
                    if f == a {
                        *f = b.clone();
                        continue;
                    }
                }
                let next = self.map(f, redo);
                if *f != next && self.map(&next, !redo) != *f {
                    self.lost.insert(
                        slot,
                        if redo {
                            (f.clone(), next.clone())
                        } else {
                            (next.clone(), f.clone())
                        },
                    );
                }
                *f = next;
            }
        }
    }
    fn rebase(&mut self, id: u32, snapshot: u64, source: &mut String, redo: bool) {
        if !source.contains('!') {
            return;
        }
        let before = Workbook::parse(source);
        let mut after = before.clone();
        if let Some(sheet) = after.tables.first_mut() {
            self.rewrite_sheet(id, snapshot, sheet, redo);
            let patches = after.patches(source, &before);
            if !patches.is_empty() {
                *source = apply(source, &patches);
            }
        }
    }
}
fn compatible(before: &str, now: &str) -> bool {
    if before == now {
        return true;
    }
    let a = Workbook::parse(before);
    let b = Workbook::parse(now);
    let (Some(a), Some(b)) = (a.tables.first(), b.tables.first()) else {
        return false;
    };
    // The source formatter can pad separator runs. Spreadsheet operations
    // use only their alignment flags. Automatic spills can grow the table
    // without creating an undo step, including empty former spill cells.
    let alignment = |s: &str| (s.starts_with(':'), s.ends_with(':'));
    if a.named != b.named
        || a.name != b.name
        || a.dialect != b.dialect
        || a.formats != b.formats
        || a.rows.len() > b.rows.len()
        || a.columns() > b.columns()
        || !a
            .separator
            .iter()
            .zip(&b.separator)
            .all(|(x, y)| alignment(x) == alignment(y))
        || b.separator[a.columns()..]
            .iter()
            .any(|v| alignment(v) != (false, false))
    {
        return false;
    }
    match (&a.ratio, &b.ratio) {
        (None, None) => (),
        (Some(x), Some(y)) if y.starts_with(x) && y[x.len()..].iter().all(|s| s == "1") => (),
        _ => return false,
    }
    let derived = |x: &super::Cell| x.spill.is_some() || x.empty();
    let has_formula = a.rows.iter().flatten().any(|cell| cell.formula.is_some());
    b.rows.iter().enumerate().all(|(row, cells)| {
        cells.iter().enumerate().all(|(col, y)| {
            let Some(x) = a.rows.get(row).and_then(|r| r.get(col)) else {
                return has_formula && derived(y);
            };
            x == y
                || (x.formula.is_some() && x.formula == y.formula)
                || (has_formula && derived(x) && derived(y))
        })
    })
}
impl GridHistory {
    pub fn record(&mut self, id: u32, before: String, after: String, join: bool) {
        if before == after {
            return;
        }
        let stack = self.stacks.entry(id).or_default();
        stack.redo.clear();
        if let Some(last) = stack
            .undo
            .last_mut()
            .filter(|s| join && s.after == before && s.effects.is_empty())
        {
            last.after = after;
            if last.before == last.after {
                stack.undo.pop();
            }
        } else {
            self.serial += 1;
            stack.undo.push(Step {
                serial: self.serial,
                before,
                after,
                effects: vec![],
            });
            let mut bytes = 0;
            let count = stack
                .undo
                .iter()
                .rev()
                .take(256)
                .take_while(|v| {
                    bytes += v.before.len() + v.after.len();
                    bytes <= 16 * 1024 * 1024
                })
                .count()
                .max(1);
            if count < stack.undo.len() {
                stack.undo.drain(..stack.undo.len() - count);
            }
        }
    }
    fn rebase_stacks(&mut self, owner: u32, effect: &mut Movement, redo: bool) {
        for (&id, stack) in &mut self.stacks {
            if id == owner {
                continue;
            }
            for step in stack.undo.iter_mut().chain(&mut stack.redo) {
                effect.rebase(id, step.serial * 2, &mut step.before, redo);
                effect.rebase(id, step.serial * 2 + 1, &mut step.after, redo);
            }
        }
    }
    /// Import only mechanical repairs from a workspace rebase. Never replace
    /// a local input, nor accept a user rewrite of the operators/literals
    /// surrounding a file reference. Cached values are evaluated at replay.
    pub fn external(&mut self, id: u32, before: &str, after: &str) {
        let Some(stack) = self.stacks.get_mut(&id) else {
            return;
        };
        if before == after || !(before.contains('[') || after.contains('[')) {
            return;
        }
        let a = Workbook::parse(before);
        let b = Workbook::parse(after);
        let (Some(a), Some(b)) = (a.tables.first(), b.tables.first()) else {
            return;
        };
        let mut changes = HashMap::new();
        let mut remaps = Remaps::default();
        let shape = |f: &str| rewrite(f, |r| r.file.is_some().then(|| "#REF!".to_owned()));
        for (y, (xrow, yrow)) in a.rows.iter().zip(&b.rows).enumerate() {
            for (x, (old, new)) in xrow.iter().zip(yrow).enumerate() {
                let (Some(from), Some(to)) = (&old.formula, &new.formula) else {
                    continue;
                };
                if from != to && shape(from) == shape(to) {
                    remaps.observe(from, to);
                    changes.insert((y, x), (from, to));
                }
            }
        }
        if changes.is_empty() {
            return;
        }
        for step in stack.undo.iter_mut().chain(&mut stack.redo) {
            for source in [&mut step.before, &mut step.after] {
                let before = Workbook::parse(source);
                let mut book = before.clone();
                let Some(sheet) = book.tables.first_mut() else {
                    continue;
                };
                for (y, row) in sheet.rows.iter_mut().enumerate() {
                    for (x, cell) in row.iter_mut().enumerate() {
                        let Some(f) = &mut cell.formula else {
                            continue;
                        };
                        if let Some((from, to)) = changes.get(&(y, x)) {
                            if f == *from {
                                f.clone_from(to);
                                continue;
                            }
                        }
                        if f.contains('[') {
                            *f = remaps.apply(f);
                        }
                    }
                }
                let patches = book.patches(source, &before);
                if !patches.is_empty() {
                    *source = apply(source, &patches);
                }
            }
        }
    }
    /// When a reference gives an unnamed peer its persistent name, preserve
    /// that name across older edits in the peer (also on its redo branch).
    pub fn assigned_name(&mut self, id: u32, name: &str) {
        if let Some(stack) = self.stacks.get_mut(&id) {
            for step in stack.undo.iter_mut().chain(&mut stack.redo) {
                for source in [&mut step.before, &mut step.after] {
                    let before = Workbook::parse(source);
                    if before.tables.first().is_some_and(|t| !t.named) {
                        let mut after = before.clone();
                        after.tables[0].named = true;
                        after.tables[0].name = name.to_owned();
                        *source = apply(source, &after.patches(source, &before));
                    }
                }
            }
        }
    }
    /// Source edits are followed by one derived normalization. Include it
    /// with the originating action, without affecting unrelated histories.
    pub fn amend(&mut self, id: u32, after: String) {
        if let Some(step) = self.stacks.get_mut(&id).and_then(|s| s.undo.last_mut()) {
            step.after = after;
        }
    }
    pub fn structural(
        &mut self,
        id: u32,
        ids: &[u32],
        before: &Workbook,
        changes: Vec<(String, Transform)>,
    ) {
        let Some(step) = self.stacks.get(&id).and_then(|s| s.undo.last()) else {
            return;
        };
        let after = Workbook::parse(&step.after);
        let Some(target) = after.tables.first() else {
            return;
        };
        for (name, tr) in changes {
            let mut effect = Movement::new(name, tr, target);
            for (&peer, sheet) in ids.iter().zip(&before.tables) {
                if peer != id {
                    effect.rewrite_sheet(peer, 0, &mut sheet.clone(), true);
                }
            }
            self.rebase_stacks(id, &mut effect, true);
            self.stacks
                .get_mut(&id)
                .unwrap()
                .undo
                .last_mut()
                .unwrap()
                .effects
                .push(effect);
        }
    }
    pub fn available(&self, id: u32, redo: bool) -> bool {
        self.step(id, redo).is_some()
    }
    fn step(&self, id: u32, redo: bool) -> Option<&Step> {
        let stack = self.stacks.get(&id)?;
        if redo {
            stack.redo.last()
        } else {
            stack.undo.last()
        }
    }
    /// Peek first. A rejected editor transaction must not consume a step.
    pub fn peek(&self, id: u32, redo: bool, current: &str) -> Result<Option<&str>, String> {
        let Some(step) = self.step(id, redo) else {
            return Ok(None);
        };
        let (from, to) = if redo {
            (&step.before, &step.after)
        } else {
            (&step.after, &step.before)
        };
        compatible(from, current)
            .then_some(Some(to.as_str()))
            .ok_or_else(|| "history_conflict".to_string())
    }
    /// Rebase only formulas addressing the edited sheet. A later change to
    /// another cell or another sheet's body must survive undo intact.
    pub fn related(
        &mut self,
        id: u32,
        redo: bool,
        ids: &[u32],
        current: &mut Workbook,
    ) -> Vec<(String, Transform)> {
        let Some(stack) = self.stacks.get_mut(&id) else {
            return vec![];
        };
        let Some(step) = (if redo {
            stack.redo.last_mut()
        } else {
            stack.undo.last_mut()
        }) else {
            return vec![];
        };
        let mut changes = vec![];
        for i in 0..step.effects.len() {
            let index = if redo { i } else { step.effects.len() - i - 1 };
            let effect = &mut step.effects[index];
            for (&peer, sheet) in ids.iter().zip(&mut current.tables) {
                if peer != id {
                    effect.rewrite_sheet(peer, 0, sheet, redo);
                }
            }
            let (name, tr) = effect.direction(redo);
            changes.push((name.to_string(), tr.clone()));
        }
        changes
    }
    pub fn accept(&mut self, id: u32, redo: bool) {
        let Some(s) = self.stacks.get_mut(&id) else {
            return;
        };
        let Some(mut step) = (if redo { s.redo.pop() } else { s.undo.pop() }) else {
            return;
        };
        if redo {
            for effect in &mut step.effects {
                self.rebase_stacks(id, effect, true);
            }
            self.stacks.get_mut(&id).unwrap().undo.push(step);
        } else {
            for effect in step.effects.iter_mut().rev() {
                self.rebase_stacks(id, effect, false);
            }
            self.stacks.get_mut(&id).unwrap().redo.push(step);
        }
    }
}
#[test]
fn separated_and_protected() {
    let mut h = GridHistory::default();
    h.record(1, "a".into(), "b".into(), false);
    h.record(2, "a".into(), "c".into(), false);
    assert_eq!(h.peek(1, false, "b").unwrap(), Some("a"));
    h.accept(1, false);
    h.record(2, "c".into(), "d".into(), false);
    assert!(h.available(1, true));
    assert!(h.peek(2, false, "z").is_err());
    assert_eq!(h.peek(2, false, "d").unwrap(), Some("c"));
}

#[test]
fn generated_spill_and_padding_are_not_new_undo_steps() {
    let snapshot = "| title | n |\n|-|--:|\n| 1<!-- c =SEQUENCE(B2) --> | 4 |";
    let generated = "| title | n |\n|--------|----:|\n| 1<!-- c =SEQUENCE(B2) --> | 4 |\n| 2<!-- c @spill:A2 --> | |";
    assert!(compatible(snapshot, generated));
    assert!(!compatible(
        snapshot,
        &generated.replace(" | |", " | 要保持 |")
    ));
    assert!(!compatible(snapshot, &generated.replace("----:", ":----")));
    assert!(!compatible(snapshot, &generated.replace("B2", "C2")));
}

#[test]
fn external_moves_preserve_earlier_operators_and_literals() {
    let mut history = GridHistory::default();
    let v1 = "| value |\n| --- |\n| 20<!-- c ='[元.md]単価'!B2*2 --> |";
    let v2 = v1.replace("*2", "*3");
    let v3 = v2.replace("!B2", "!B3");
    history.record(5, v1.into(), v2.clone(), false);
    history.external(5, &v2, &v3);
    let undo = history.peek(5, false, &v3).unwrap().unwrap().to_string();
    assert_eq!(undo, v1.replace("!B2", "!B3"));
    history.accept(5, false);
    let renamed = undo.replace("元.md", "単価表.md");
    history.external(5, &undo, &renamed);
    assert_eq!(
        history.peek(5, true, &renamed).unwrap().unwrap(),
        renamed.replace("*2", "*3")
    );
}
