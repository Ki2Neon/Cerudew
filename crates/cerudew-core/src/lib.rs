mod cerudew_param_schema;
mod cerudew_ratio;
mod cerudew_syntax;
pub mod code_blocks;
mod desktop_layout;
mod diagram;
mod dummy;
pub mod editor_color;
mod editor_document;
mod editor_draft;
mod editor_preferences;
mod editor_state;
pub mod file_workspace;
pub mod format_history;
pub mod fuzzy;
mod generated_svg;
pub mod help;
pub mod image_edit;
mod markdown_document;
mod markdown_document_error;
mod markdown_syntax;
mod math_render;
mod memo;
pub mod paper;
mod plantuml;
pub mod presentation;
pub mod presenter_dock;
mod preview_preferences;
mod recent_files;
pub mod release;
mod render_markdown_preview;
pub mod sheets;
pub mod shortcuts;
pub mod side_menu;
pub mod table_format;
mod theme;

pub use cerudew_param_schema::{
    cerudew_param_schema_json, is_valid_cerudew_value, CERUDEW_PARAM_SCHEMA_VERSION,
};
pub use cerudew_syntax::{parse_cerudew_directive, strip_directive_marker, DirectiveSyntax};
pub use desktop_layout::{
    DesktopLayoutPreferences, DEFAULT_DESKTOP_SPLIT_RATIO, MAX_DESKTOP_SPLIT_RATIO,
    MIN_DESKTOP_SPLIT_RATIO,
};
pub use diagram::{
    extract_diagrams, validate_diagram, DiagramBlock, DiagramDiagnostic, DiagramLanguage,
};
pub use editor_document::{
    normalize_editor_text, EditorDocument, EditorDocumentError, EditorDocumentPersistenceSnapshot,
    EditorMutationAck, EditorMutationBatch, EditorMutationImpact, EditorTextChange,
    EditorTransaction, LineEnding, NormalizedEditorText,
};
pub use editor_draft::StoredEdit;
pub use editor_draft::{ensure_markdown_file_name, resolve_document_file_stem, DEFAULT_FILE_NAME};
pub use editor_preferences::{
    fixed_ascii_advances, resolve_app_font_family, resolve_edit_font_family,
    sanitize_font_preference, AppFontId, EditFontId, EditorPreferences, MultiCursorModifier,
    StartupDocumentMode, StartupEditMode, DEFAULT_EDIT_FONT_SIZE_PX, DEFAULT_LINE_WRAPPING_ENABLED,
    DEFAULT_SIDEBAR_ICON_SIZE_PX, DEFAULT_SYSTEM_FONT_SIZE_PX, DEFAULT_TOOLBAR_ICON_SIZE_PX,
    MAX_EDIT_FONT_SIZE_PX, MAX_SYSTEM_FONT_SIZE_PX, MIN_EDIT_FONT_SIZE_PX, MIN_SYSTEM_FONT_SIZE_PX,
};
pub use editor_state::{
    create_blank_editor_state, create_initial_editor_state, create_localized_startup_editor_state,
    create_startup_editor_state, derive_editor_stats, reduce_editor_state, EditorState,
    EditorStateAction, EditorStats, DEFAULT_MARKDOWN,
};
pub use generated_svg::{
    finalize_generated_svg, GeneratedSvgError, GeneratedSvgPresentation, MAX_GENERATED_SVG_BYTES,
};
pub use markdown_document::{
    is_supported_markdown_path, MarkdownDocument, LARGE_MARKDOWN_OPEN_WARNING_BYTES,
};
pub use markdown_document_error::MarkdownDocumentError;
pub(crate) use markdown_syntax::underline_html_tag;
pub use markdown_syntax::MarkdownSyntax;
pub use memo::{
    memo_action, memo_heading, relocate_memo_content, LibraryFileCounts, MemoAction, MemoFileName,
};
pub use plantuml::{normalize_plantuml_source, PlantUmlSourceError, MAX_PLANTUML_SOURCE_BYTES};
pub use preview_preferences::{
    normalize_plantuml_https_hosts, PreviewDisplayMode, PreviewPreferences,
};
pub use recent_files::{
    RecentFile, RecentFiles, DEFAULT_RECENT_FILES, MAX_RECENT_FILES, MIN_RECENT_FILES,
};
pub use render_markdown_preview::cerudew_format::{
    BlockInsert, DirectiveBinding, FormatAction, FormatChange, FormatDetails, FormatDocument,
    FormatEdit, FormatInspection, FormatParam, FormatPreview, FormatPreviewRequest, FormatRange,
    FormatScope, MarkdownCommand, RatioSource, RatioTarget, RatioWarning, ScopeDelimiter,
};
pub use render_markdown_preview::cerudew_list::sync_markdown_lists;
pub use render_markdown_preview::{
    index_explicit_source_sections, presenter_comments, render_markdown_preview,
    render_markdown_preview_with_file_path,
    render_markdown_preview_with_file_path_and_model_assets,
    render_markdown_preview_with_file_path_and_model_assets_and_syntax,
    render_markdown_preview_with_model_resolver,
    render_markdown_preview_with_model_resolver_and_syntax, render_markdown_preview_with_syntax,
    render_portable_markdown_preview, render_portable_markdown_preview_with_syntax,
    CerudewModelAssetError, CerudewModelAssetResolution, CerudewModelConvertOptions,
    CerudewModelReference, CerudewModelUpAxis, CssLength, ExplicitSourceSection, PageChromeConfig,
    PageChromeRegionConfig, PageNumberConfig, PageNumberStyle, PageStyle, PreviewRenderCache,
    PreviewRenderChange, PreviewSectionPatch, PreviewTextStyle, RenderedMarkdownPreview,
    RenderedPage,
};
pub use table_format::{
    format_markdown_tables, format_markdown_tables_in_line_ranges, format_table_block,
    visual_width, FormatResult, SourceRange, TableDiagnostic, TableDiagnosticKind,
    TableFormatError, TableFormatLineRange, TableFormatOptions,
};
pub use theme::{AppThemeId, ThemePreferences};
