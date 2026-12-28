use super::*;

/// Restore the owner's exact source and adjust only reference spans in peers.
/// Re-evaluate after applying the history snapshot so cached values never
/// overwrite a newer result from an independent edit.
pub fn replay(
    history: &mut history::GridHistory,
    id: u32,
    redo: bool,
    source: &str,
    ids: &[u32],
    files: &[GridFile],
) -> Result<Option<GridResult>, String> {
    let before = Workbook::parse(source);
    if ids.len() != before.tables.len() {
        return Err("history_conflict".into());
    }
    let index = ids.iter().position(|n| *n == id).ok_or("missing_table")?;
    let sheet = &before.tables[index];
    let range = sheet.history_start..sheet.range.end;
    let Some(replacement) = history
        .peek(id, redo, &source[range.clone()])?
        .map(String::from)
    else {
        return Ok(None);
    };
    let mut book = before.clone();
    let changes = history.related(id, redo, ids, &mut book);
    let mut edits = book.aligned_patches(source, &before);
    edits.push(Patch {
        range,
        text: replacement,
    });
    edits.sort_by_key(|p| p.range.start);
    let restored = apply(source, &edits);
    let start = Workbook::parse(&restored);
    if start.tables.len() != ids.len() {
        return Err("history_conflict".into());
    }
    let mut recalculated = start.clone();
    // Replaying an unrelated edit must not rewind F9 or the last available
    // value of a missing input. Preserve cached data only for the very same
    // formula. The engine will recompute ordinary outputs with live inputs.
    if changes.is_empty() {
        for (live_row, row) in sheet.rows.iter().zip(&mut recalculated.tables[index].rows) {
            for (live, next) in live_row.iter().zip(row) {
                if live.formula.is_some() && live.formula == next.formula {
                    next.volatile.clone_from(&live.volatile);
                    if live.stale {
                        next.markdown.clone_from(&live.markdown);
                        next.raw.clone_from(&live.raw);
                    }
                }
            }
        }
    }
    let mut warnings = vec![];
    calc::evaluate(&mut recalculated, files, false, &[], &mut warnings)?;
    let resolved = apply(&restored, &recalculated.aligned_patches(&restored, &start));
    let after = Workbook::parse(&resolved);
    if after.tables.len() != ids.len() {
        return Err("history_conflict".into());
    }
    let mut patches = vec![];
    for (old, new) in before.tables.iter().zip(after.tables) {
        let range = old.history_start..old.range.end;
        let text = &resolved[new.history_start..new.range.end];
        if source[range.clone()] != *text {
            patches.push(Patch {
                range,
                text: text.into(),
            });
        }
    }
    Ok(Some(GridResult {
        patches: utf16_changes(source, &patches)
            .into_iter()
            .map(|p| GridPatch {
                from: p.from,
                to: p.to,
                insert: p.insert,
            })
            .collect(),
        transforms: changes
            .into_iter()
            .map(|(name, change)| transform_payload(&name, &change))
            .collect(),
        affected: vec![],
        warnings,
    }))
}
