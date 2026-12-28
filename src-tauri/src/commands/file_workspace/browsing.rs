use super::*;
use cerudew_application::file_workspace::{search, SearchResults};
use cerudew_core::file_workspace::{insertion, FileQuery, SearchMode};
use std::{fs, io::Read};

const SEARCH_VIEWPORT: usize = 80;

pub(super) struct SearchTask {
    generation: u64,
    cancelled: AtomicBool,
    state: Mutex<SearchState>,
}
#[derive(Default)]
struct SearchState {
    results: SearchResults,
    start: usize,
    finished: Option<usize>,
}

impl SearchTask {
    pub(super) fn cancel(&self) {
        self.cancelled.store(true, Ordering::Relaxed);
    }
    fn patch(&self, start: Option<usize>) -> FileWorkspacePatch {
        let mut state = lock(&self.state);
        let total = state.results.total();
        if let Some(start) = start {
            state.start = start.min(total.saturating_sub(1));
        }
        let rows = state
            .results
            .page(state.start, SEARCH_VIEWPORT)
            .map(|(file, hit)| WorkspaceMatch {
                node: (&file.node).into(),
                name: file.name.clone(),
                kind: file.kind.into(),
                root_label: file.root_label.clone(),
                occurrences: file.occurrences,
                line: hit.line,
                page: hit.page,
                excerpt: hit.excerpt.clone(),
            })
            .collect();
        FileWorkspacePatch::Search {
            generation: self.generation,
            start: state.start,
            total,
            rows,
            done: state.finished.is_some(),
            skipped: state.finished.unwrap_or(0),
        }
    }
}

#[tauri::command]
pub fn file_workspace_search_range(window: Window, generation: u64, start: usize) -> Bridge<()> {
    guard(&window)?;
    let runtime = window.state::<Runtime>();
    let task = lock(&runtime.queries).get(window.label()).cloned();
    if let Some(task) = task.filter(|q| q.generation == generation) {
        send(window.app_handle(), window.label(), task.patch(Some(start)));
    }
    Ok(())
}

#[tauri::command]
pub async fn file_workspace_search(
    window: Window,
    generation: u64,
    query: String,
    mode: FileSearchMode,
    scope: Option<FileNode>,
) -> Bridge<()> {
    guard(&window)?;
    let app = window.app_handle().clone();
    let label = window.label().to_owned();
    let runtime = window.state::<Runtime>();
    let task = Arc::new(SearchTask {
        generation,
        cancelled: AtomicBool::new(false),
        state: Mutex::default(),
    });
    {
        let mut active = lock(&runtime.queries);
        if active
            .get(&label)
            .is_some_and(|q| q.generation > generation)
        {
            return Ok(());
        }
        if let Some(old) = active.insert(label.clone(), task.clone()) {
            old.cancel();
        }
    }
    if query.trim().is_empty() {
        return Ok(());
    }
    let local = files(&app).map_err(failed)?;
    let (roots, show_managed_files) = {
        let state = runtime.begin(&app, &label, &local).map_err(failed)?;
        (
            state.workspace.roots_for(&label).into_owned(),
            state
                .workspace
                .windows
                .get(&label)
                .is_some_and(|v| v.show_managed_files),
        )
    };
    let scope = scope.map(Node::from);
    let mut query = FileQuery::new(
        query.trim(),
        match mode {
            FileSearchMode::All => SearchMode::All,
            FileSearchMode::Name => SearchMode::Name,
            FileSearchMode::Body => SearchMode::Body,
        },
    );
    query.show_managed_files = show_managed_files;
    tauri::async_runtime::spawn_blocking(move || {
        let mut last = Instant::now();
        let cancelled = || task.cancelled.load(Ordering::Relaxed);
        let skipped = search(&roots, &local, scope.as_ref(), &query, cancelled, |m| {
            if cancelled() {
                return;
            }
            let first = {
                let mut state = lock(&task.state);
                let first = state.results.total() == 0;
                state.results.append(&roots, m);
                first
            };
            if first || last.elapsed() >= Duration::from_millis(60) {
                send(&app, &label, task.patch(None));
                last = Instant::now();
            }
        });
        if !cancelled() {
            lock(&task.state).finished = Some(skipped);
            send(&app, &label, task.patch(None));
        }
    });
    Ok(())
}

#[tauri::command]
pub async fn file_workspace_preview(
    window: Window,
    node: FileNode,
    generation: u64,
    page: u32,
    width: u32,
    explicit: bool,
) -> Bridge<WorkspacePreview> {
    guard(&window)?;
    let runtime = window.state::<Runtime>();
    {
        let mut previews = lock(&runtime.previews);
        if previews
            .get(window.label())
            .is_some_and(|latest| *latest > generation)
        {
            return Err(failed("cancelled"));
        }
        previews.insert(window.label().to_owned(), generation);
    }
    tauri::async_runtime::spawn_blocking(move || {
        let local = files(window.app_handle())?;
        let runtime = window.state::<Runtime>();
        let node: Node = node.into();
        let roots = runtime
            .begin(window.app_handle(), window.label(), &local)?
            .workspace
            .roots_for(window.label())
            .into_owned();
        let path = roots.path(&local, &node, false)?;
        let is_current = || lock(&runtime.previews).get(window.label()) == Some(&generation);
        if !is_current() {
            return Err("cancelled".to_owned());
        }
        let info = preview(&local, &path, generation, page, width, explicit)?;
        if !is_current() {
            return Err("cancelled".to_owned());
        }
        Ok(info)
    })
    .await
    .map_err(|e| failed(e.to_string()))?
    .map_err(failed)
}

fn preview(
    local: &LocalFiles,
    path: &Path,
    generation: u64,
    page: u32,
    width: u32,
    explicit: bool,
) -> Result<WorkspacePreview, String> {
    let meta = fs::metadata(path).map_err(error)?;
    let kind = if meta.is_dir() {
        FileKind::Directory
    } else {
        FileKind::of(path)
    };
    let mut data = WorkspacePreview {
        generation,
        kind: kind.into(),
        path: path.to_string_lossy().into_owned(),
        name: path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        size: meta.len(),
        modified: workspace::modified(&meta),
        content: None,
        pages: None,
        limited: false,
    };
    match kind {
        FileKind::Pdf => {
            let (count, content) = local.pdf_preview(path, page, width)?;
            data.pages = Some(count);
            data.content = Some(content);
        }
        FileKind::Model => {
            data.content = insertion(&path.with_file_name("preview.md"), path);
        }
        FileKind::Text | FileKind::Markdown | FileKind::Other => {
            let cap = cerudew_core::LARGE_MARKDOWN_OPEN_WARNING_BYTES as u64;
            if !explicit && meta.len() >= cap {
                data.limited = kind != FileKind::Other;
                return Ok(data);
            }
            let mut bytes = Vec::new();
            let limit = if explicit { 16 * 1024 * 1024 } else { cap };
            fs::File::open(path)
                .map_err(error)?
                .take(limit)
                .read_to_end(&mut bytes)
                .map_err(error)?;
            data.limited = meta.len() > limit;
            // Do not turn a large UTF-8 document into a binary file because
            // the preview limit falls inside its last multibyte character.
            if data.limited {
                if let Err(err) = std::str::from_utf8(&bytes) {
                    if err.error_len().is_none() {
                        bytes.truncate(err.valid_up_to());
                    }
                }
            }
            if !bytes.contains(&0) {
                if let Ok(text) = String::from_utf8(bytes) {
                    data.content = Some(text);
                    if kind == FileKind::Other {
                        data.kind = WorkspaceKind::Text;
                    }
                }
            }
        }
        _ => (),
    }
    Ok(data)
}
