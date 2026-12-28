//! Interpret the Markdown < and ^ markers once, in row order. Match the
//! preview's rule that a non-rectangular group invalidates the merge layout.
//! A move must not silently attach a marker to a different value.
use super::{Rect, Sheet};
use std::collections::BTreeMap;

#[derive(Default)]
pub struct Merges {
    width: usize,
    owners: Vec<usize>,
    pub regions: Vec<Rect>,
}
impl Merges {
    pub fn owner(&self, r: usize, c: usize) -> (usize, usize) {
        if self.owners.is_empty() {
            return (r, c);
        }
        let i = self.owners[r * self.width + c];
        (i / self.width, i % self.width)
    }

    /// A structural change may translate a complete region. Reordering
    /// or removing a single member of a merge requires a split first.
    pub(super) fn validate_axis(&self, rows: bool, map: &[Option<usize>]) -> Result<(), String> {
        for &[a, b, c, d] in &self.regions {
            let (first, last) = if rows { (a, c) } else { (b, d) };
            if first == last {
                continue;
            }
            let Some(start) = map[first] else {
                return Err("partial_merge".into());
            };
            if !(first..=last).all(|i| map[i] == Some(start + i - first)) {
                return Err("partial_merge".into());
            }
        }
        Ok(())
    }

    pub(super) fn check(&self, [a, b, c, d]: Rect, allow_whole: bool) -> Result<(), String> {
        for &[top, left, bottom, right] in &self.regions {
            if bottom < a || right < b || top > c || left > d {
                continue;
            }
            if allow_whole && top >= a && left >= b && bottom <= c && right <= d {
                continue;
            }
            return Err("partial_merge".into());
        }
        Ok(())
    }
}
impl Sheet {
    pub fn merges(&self) -> Merges {
        let width = self.columns();
        if !self
            .rows
            .iter()
            .skip(1)
            .flatten()
            .any(|c| matches!(c.markdown.as_str(), "<" | "^"))
        {
            return Merges::default();
        }
        let mut owners: Vec<_> = (0..self.rows.len() * width).collect();
        let mut groups = BTreeMap::new();
        for (r, row) in self.rows.iter().enumerate().skip(1) {
            for (c, cell) in row.iter().enumerate() {
                let i = r * width + c;
                let parent = match cell.markdown.as_str() {
                    "<" if c > 0 => owners[i - 1],
                    "^" if r > 1 => owners[i - width],
                    _ => continue,
                };
                owners[i] = parent;
                let (rect, count) = groups
                    .entry(parent)
                    .or_insert(([parent / width, parent % width, r, c], 1usize));
                rect[2] = r;
                rect[3] = rect[3].max(c);
                *count += 1;
            }
        }
        let mut regions = Vec::with_capacity(groups.len());
        for (rect @ [top, left, bottom, right], count) in groups.into_values() {
            if count != (bottom - top + 1) * (right - left + 1) {
                return Merges::default();
            }
            regions.push(rect);
        }
        Merges {
            width,
            owners,
            regions,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::Workbook;

    #[test]
    fn moves_whole_regions_and_rejects_partial_moves() {
        let mut t =
            Workbook::parse("| A | B | C |\n|---|---|---|\n| 親 | < | 1 |\n| ^ | < | 2 |\n| | | |")
                .tables
                .remove(0);
        assert_eq!(t.merges().regions, [[1, 0, 2, 1]]);
        assert_eq!(t.reorder(false, 0, 1, "move").unwrap_err(), "partial_merge");
        assert_eq!(
            t.reorder(true, 2, 0, "before").unwrap_err(),
            "partial_merge"
        );
        assert_eq!(
            t.move_cells([1, 0, 1, 0], 3, 0, true).unwrap_err(),
            "partial_merge"
        );
        t.reorder(false, 2, 0, "move").unwrap();
        assert_eq!(t.merges().regions, [[1, 1, 2, 2]]);
        t.merge([2, 2, 2, 2], true).unwrap();
        assert!(t.merges().regions.is_empty());
        assert_eq!(t.rows[1][1].markdown, "親");
    }

    #[test]
    fn malformed_merges_keep_all_values_visible() {
        let t = Workbook::parse("| A | B |\n|---|---|\n| x | < |\n| ^ | 3 |")
            .tables
            .remove(0);
        assert!(t.merges().regions.is_empty());
        assert_eq!(t.merges().owner(1, 1), (1, 1));
    }
}
