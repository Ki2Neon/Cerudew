use cerudew_contract::sheets::*;
use cerudew_core::sheets::{self, history::GridHistory};
use cerudew_sheets as app;
use serde::{de::DeserializeOwned, Serialize};
use wasm_bindgen::prelude::*;

fn parse<T: DeserializeOwned>(s: &str) -> Result<T, String> {
    serde_json::from_str(s).map_err(|e| e.to_string())
}
fn json(data: impl Serialize) -> Result<String, String> {
    serde_json::to_string(&data).map_err(|e| e.to_string())
}
#[wasm_bindgen]
pub fn grid_view(source: &str) -> Result<String, String> {
    json(app::view(source))
}
/// Changes to distinct tables must not collapse the undo mapping of the
/// prose between them. Use this fast path only for a verified exact match.
#[wasm_bindgen]
pub fn grid_repairs(before: &str, after: &str) -> Result<String, String> {
    let old = sheets::Workbook::parse(before);
    let new = sheets::Workbook::parse(after);
    if old.tables.is_empty() || old.tables.len() != new.tables.len() {
        return Ok("null".into());
    }
    let patch = new.patches(before, &old);
    if sheets::apply(before, &patch) != after {
        return Ok("null".into());
    }
    json(app::grid_patches(before, &patch))
}
#[wasm_bindgen]
pub fn grid_command(source: &str, action: &str, files: &str) -> Result<String, String> {
    json(app::command(
        source,
        parse(action)?,
        &parse::<Vec<GridFile>>(files)?,
    )?)
}
#[wasm_bindgen]
pub fn grid_copy(source: &str, index: usize, rect: &str, raw: bool) -> Result<String, String> {
    app::copy(source, index, parse(rect)?, raw)
}
#[wasm_bindgen]
pub fn grid_clipboard(
    source: &str,
    index: usize,
    rects: &str,
    token: String,
) -> Result<String, String> {
    json(app::copy_selection(source, index, parse(rects)?, token)?)
}
#[wasm_bindgen]
pub fn grid_insert_table(
    source: &str,
    from: usize,
    to: usize,
    table: &str,
    mode: &str,
) -> Result<String, String> {
    json(
        sheets::insert_table(source, from, to, table, mode).map(|insert| GridPatch {
            from,
            to,
            insert,
        }),
    )
}
#[wasm_bindgen]
pub fn grid_file(path: String, version: String, source: &str) -> Result<String, String> {
    json(app::project_file(path, version, source))
}
#[wasm_bindgen]
pub fn grid_ranges(formula: &str, rows: usize, columns: usize) -> Result<String, String> {
    json(app::ranges(formula, rows, columns))
}
#[wasm_bindgen]
pub fn grid_reference(
    file: Option<String>,
    name: Option<String>,
    rect: &str,
) -> Result<String, String> {
    Ok(app::range_label(
        file.as_deref(),
        name.as_deref(),
        parse(rect)?,
    ))
}
#[wasm_bindgen]
pub fn grid_cycle(formula: &str, position: usize) -> Result<String, String> {
    json(sheets::cycle_reference(formula, position))
}
#[wasm_bindgen]
pub fn grid_functions() -> Result<String, String> {
    json(app::catalog::functions())
}
/// The editor provides only the projected source cell under the cursor.
#[wasm_bindgen]
pub fn grid_formula_completion(cell: &str, position: usize) -> Result<String, String> {
    json(app::completion::formula(cell, position))
}
#[wasm_bindgen]
#[derive(Default)]
pub struct WebGridHistory(GridHistory);
#[wasm_bindgen]
impl WebGridHistory {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }
    pub fn record(&mut self, id: u32, before: String, after: String, join: bool) {
        self.0.record(id, before, after, join);
    }
    pub fn available(&self, id: u32, redo: bool) -> bool {
        self.0.available(id, redo)
    }
    pub fn external(&mut self, id: u32, before: &str, after: &str) {
        self.0.external(id, before, after);
    }
    pub fn assigned_name(&mut self, id: u32, name: &str) {
        self.0.assigned_name(id, name);
    }
    pub fn amend(&mut self, id: u32, after: String) {
        self.0.amend(id, after);
    }
    pub fn structural(
        &mut self,
        id: u32,
        ids: &str,
        source: &str,
        changes: &str,
    ) -> Result<(), String> {
        let changes = parse::<Vec<GridTransform>>(changes)?
            .into_iter()
            .map(|t| (t.name.clone(), app::transform_core(&t)))
            .collect();
        self.0.structural(
            id,
            &parse::<Vec<u32>>(ids)?,
            &sheets::Workbook::parse(source),
            changes,
        );
        Ok(())
    }
    pub fn replay(
        &mut self,
        id: u32,
        redo: bool,
        source: &str,
        ids: &str,
        files: &str,
    ) -> Result<String, String> {
        json(app::replay(
            &mut self.0,
            id,
            redo,
            source,
            &parse::<Vec<u32>>(ids)?,
            &parse::<Vec<GridFile>>(files)?,
        )?)
    }
    pub fn accept(&mut self, id: u32, redo: bool) {
        self.0.accept(id, redo)
    }
}

/// Browser handles never cross this boundary. Keys are relative to the
/// directory chosen by the user. Rust orders reads and proposes writes.
#[wasm_bindgen]
#[derive(Default)]
pub struct WebGridDirectory(app::workspace::Directory);
#[wasm_bindgen]
impl WebGridDirectory {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }
    pub fn observe(
        &mut self,
        path: &str,
        version: String,
        source: String,
        changes: &str,
    ) -> Result<String, String> {
        json(
            self.0
                .observe(path.into(), version, source, parse(changes)?),
        )
    }
    pub fn remove(&mut self, path: &str) -> Result<String, String> {
        json(self.0.remove(path.as_ref()))
    }
    pub fn list(&self, document: &str) -> Result<String, String> {
        json(self.0.list(document.as_ref()))
    }
    pub fn read(&self, document: &str, raw: &str) -> Result<String, String> {
        json(self.0.read(document.as_ref(), raw)?)
    }
    pub fn resolve(&self, document: &str, raw: &str) -> Option<String> {
        sheets::dependencies::target_path(document.as_ref(), raw)
            .and_then(|p| p.to_str().map(String::from))
    }
    pub fn relative(&self, document: &str, target: &str) -> Option<String> {
        cerudew_core::file_workspace::relative_path(document.as_ref(), target.as_ref())
    }
    pub fn plan(&self, updates: &str) -> Result<String, String> {
        json(self.0.plan(&parse::<Vec<GridUpdate>>(updates)?))
    }
    pub fn retry(&self, jobs: &str) -> Result<String, String> {
        json(self.0.plan_including(&[], &parse::<Vec<GridJob>>(jobs)?))
    }
    pub fn prepare(&mut self, job: &str, working: Option<String>) -> Result<String, String> {
        json(self.0.prepare(&parse(job)?, working.as_deref())?)
    }
    pub fn name(
        &self,
        document: &str,
        raw: &str,
        version: &str,
        table: usize,
        name: String,
    ) -> Result<String, String> {
        let path = self.resolve(document, raw).ok_or("invalid_path")?;
        if self.0.version(path.as_ref()) != Some(version) {
            return Err("external_document_changed".into());
        }
        let source = self.0.source(path.as_ref()).ok_or("missing_file")?;
        app::assign_name(source, table, name)
    }
}
