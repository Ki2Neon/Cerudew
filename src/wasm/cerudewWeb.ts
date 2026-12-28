import { type PageChromeConfig, type PageNumberConfig, type PreviewDisplayMode } from "../domain/preview";
import type { ImageMode, ImageToolIntent, ImageToolView } from "../contracts/generated";
import type { MarkdownSyntaxPayload, UpdateCheckPayload } from "../contracts/generated";
import type { WorkspacePreferenceActionPayload, WorkspacePreferencesPayload } from "../contracts/generated";
import type { WorkspacePreferences } from "../domain/editorPreferences";
import {
  type EditorDocumentSnapshotPayload,
  type EditorMutationAckPayload,
  type EditorMutationBatchPayload,
  type FormatMarkdownTablesPayload as GeneratedFormatMarkdownTablesPayload,
  type FinalizeGeneratedSvgRequestPayload,
  type FinalizeGeneratedSvgResultPayload,
  type RenderedPreviewPayload,
  type SessionPreviewPayload,
  type SourceRangePayload as GeneratedSourceRangePayload,
  type TableDiagnosticKindPayload,
  type TableDiagnosticPayload as GeneratedTableDiagnosticPayload,
} from "../contracts/generated";
import { type RecentFile } from "../domain/recentFiles";
import { bindCerudewRatioWarnings, bindCerudewValueValidator } from "../features/cerudew-completion/schema/cerudewValueValidator";
import { bindCerudewParser } from "../domain/cerudewScopeSyntax";
import { bindFuzzyScores } from "../domain/fuzzySearch";
import type { ColorIntent, ColorRange, ColorView } from "../domain/editorColor";

type CerudewWebModule = typeof import("./pkg/cerudew_web");

let loadedModule: CerudewWebModule | null = null;
let pendingModule: Promise<CerudewWebModule> | null = null;

/** CodeMirror may mount while the shared WASM module is still initializing. */
export function codeBlocksJsonWithWasmSync(markdown: string): string | undefined {
  return loadedModule?.code_blocks_json(markdown);
}

export function codeLanguageDefaultsJsonWithWasmSync(languageId: string): string | undefined {
  return loadedModule?.code_language_defaults_json(languageId);
}

// Keep one immutable source index per active editor. A caret move sends only ranges.
let formatIndex: {
  source: string;
  syntax?: MarkdownSyntaxPayload;
  index: InstanceType<CerudewWebModule["WebCerudewFormat"]>;
  colors?: readonly ColorRange[];
} | null = null;

function getFormatEntry(source: string, syntax?: MarkdownSyntaxPayload) {
  if (formatIndex?.source !== source
    || formatIndex.syntax?.underscoreUnderline !== syntax?.underscoreUnderline
    || formatIndex.syntax?.doubleUnderscoreUnderline !== syntax?.doubleUnderscoreUnderline) {
    const { WebCerudewFormat } = loadCerudewWebModuleSync();
    const index = syntax
      ? WebCerudewFormat.with_syntax(source, syntax.underscoreUnderline, syntax.doubleUnderscoreUnderline)
      : new WebCerudewFormat(source);
    formatIndex?.index.free();
    formatIndex = { source, syntax, index };
  }
  return formatIndex;
}

function getFormatIndex(source: string, syntax?: MarkdownSyntaxPayload) {
  return getFormatEntry(source, syntax).index;
}

export function cerudewFormatWithWasmSync(source: string, request: string, syntax?: MarkdownSyntaxPayload): string {
  return getFormatIndex(source, syntax).query(request);
}

export function legacyItalicCountWithWasmSync(source: string, syntax?: MarkdownSyntaxPayload): number {
  return getFormatIndex(source, syntax).legacy_italic_count();
}

export function emphasisSpansWithWasmSync(source: string, syntax?: MarkdownSyntaxPayload) {
  return parseJsonPayload<readonly [number, number, "italic" | "bold" | "underline"][]>(
    getFormatIndex(source, syntax).emphasis_spans_json(),
  );
}

export type EditTableLayout = readonly [
  columns: readonly (readonly [width: number, alignment: "default" | "left" | "center" | "right"])[],
  rows: readonly (readonly [
    lineStart: number, firstBoundary: number, pipes: readonly number[], tabs: readonly [position: number, width: number][],
  ])[],
];

export function editTablesWithWasmSync(source: string, syntax?: MarkdownSyntaxPayload) {
  return parseJsonPayload<readonly EditTableLayout[]>(getFormatIndex(source, syntax).edit_tables_json());
}

/** Underscore preferences do not affect color ranges. Reuse the index
 * prepared by the transaction extender, including its selected syntax. */
export function editColorsWithWasmSync(source: string): readonly ColorRange[] {
  if (!loadedModule) return [];
  const entry = formatIndex?.source === source ? formatIndex : getFormatEntry(source);
  return entry.colors ??= parseJsonPayload<readonly ColorRange[]>(entry.index.edit_colors_json());
}

export function openColorEdit(source: string) {
  const handle = loadedModule?.WebColorEdit.open(source);
  if (!handle) return null;
  return {
    initial: parseJsonPayload<ColorView>(handle.view_json()),
    apply(input: ColorIntent) {
      const next = handle.apply_json(JSON.stringify(input));
      return next === undefined ? null : parseJsonPayload<ColorView>(next);
    },
    dispose: () => handle.free(),
  };
}

export function editTablePaddingWithWasmSync(columns: number, distances: Float64Array) {
  loadCerudewWebModuleSync().edit_table_padding(columns, distances);
}

export function fixedAsciiAdvancesWithWasmSync(advances: Uint32Array) {
  return loadCerudewWebModuleSync().fixed_ascii_advances(advances);
}

export function editWidthSampleWithWasmSync() {
  return loadCerudewWebModuleSync().edit_width_sample();
}

export type RenderedMarkdownPreviewPayload = Readonly<RenderedPreviewPayload>;

export type TableFormatOptionsPayload = {
  readonly inferNumericAlignment?: boolean;
  readonly minSeparatorWidth?: number;
  readonly tabWidth?: number;
  readonly preserveLineEnding?: boolean;
};

export type TableFormatLineRangePayload = {
  readonly startLine: number;
  readonly endLine: number;
};

export type TableDiagnosticKind = TableDiagnosticKindPayload;
export type SourceRangePayload = Readonly<GeneratedSourceRangePayload>;
export type TableDiagnosticPayload = Readonly<GeneratedTableDiagnosticPayload>;
export type FormatMarkdownTablesPayload = Readonly<GeneratedFormatMarkdownTablesPayload>;

export function parseJsonPayload<T>(json: string): T {
  return JSON.parse(json) as T;
}

export type WebEditorDocumentHandle = InstanceType<CerudewWebModule["WebEditorDocument"]>;

export function syncMarkdownTablesWithWasmSync(
  markdown: string, ranges: readonly TableFormatLineRangePayload[], typingAtEnd: boolean,
): string {
  return loadCerudewWebModuleSync().sync_markdown_tables_json(markdown, JSON.stringify(ranges), typingAtEnd);
}

export function syncMarkdownListsWithWasmSync(markdown: string): string {
  return loadCerudewWebModuleSync().sync_markdown_lists_json(markdown);
}

export async function createWebEditorDocument(input: {
  readonly previewMirror?: boolean;
  readonly content: string;
  readonly revision: number;
  readonly isDirty: boolean;
}): Promise<WebEditorDocumentHandle> {
  await initializeCerudewWeb();
  return new (loadCerudewWebModuleSync().WebEditorDocument)(JSON.stringify(input));
}

export function applyWebEditorMutationBatch(
  document: WebEditorDocumentHandle,
  batch: EditorMutationBatchPayload,
): EditorMutationAckPayload {
  return parseJsonPayload<EditorMutationAckPayload>(
    document.apply_mutation_batch_json(JSON.stringify(batch)),
  );
}

export function renderWebSessionPreview(
  document: WebEditorDocumentHandle,
  request: {
    readonly syntax?: MarkdownSyntaxPayload;
    readonly revision: number;
    readonly baseRevision: number | null;
    readonly filePath: string | null;
  },
): SessionPreviewPayload {
  return parseJsonPayload<SessionPreviewPayload>(
    document.render_session_preview_json(JSON.stringify(request)),
  );
}

export function snapshotWebEditorDocument(
  document: WebEditorDocumentHandle,
): EditorDocumentSnapshotPayload {
  return parseJsonPayload<EditorDocumentSnapshotPayload>(document.snapshot_json());
}

export function markWebEditorDocumentSaved(document: WebEditorDocumentHandle): void {
  document.mark_saved();
}

export function createHelpIndex(json: string) {
  const { WebHelpIndex } = loadCerudewWebModuleSync();
  return new WebHelpIndex(json);
}

export function checkWebRelease(body: string): UpdateCheckPayload {
  return parseJsonPayload<UpdateCheckPayload>(loadCerudewWebModuleSync().check_web_release_json(body));
}

export async function createTemplateLibrary() {
  await initializeCerudewWeb();
  return new (loadCerudewWebModuleSync().WebTemplates)();
}

/** One synchronous Rust toolbox per open image. Styles do not enter undo history until used. */
export function createImageToolsWithWasmSync(initial: ImageMode, holdMs: number) {
  const { WebImageTools } = loadCerudewWebModuleSync();
  const tools = new WebImageTools(JSON.stringify(initial), holdMs);
  return (intent: ImageToolIntent) => parseJsonPayload<ImageToolView>(tools.dispatch(JSON.stringify(intent)));
}

export function loadCerudewWebModuleSync(): CerudewWebModule {
  if (loadedModule === null) {
    throw new Error("cerudew wasm module is not initialized");
  }

  return loadedModule;
}

export function parseCustomGrammarWithWasmSync(text: string): string {
  return loadCerudewWebModuleSync().parse_custom_grammar_json(text);
}

export function normalizeCodePreferencesWithWasmSync(text: string): string {
  return loadCerudewWebModuleSync().normalize_code_preferences_json(text);
}

export function isCerudewWebInitialized(): boolean {
  return loadedModule !== null;
}

export async function initializeCerudewWeb(): Promise<void> {
  if (loadedModule !== null) {
    return;
  }

  if (pendingModule === null) {
    pendingModule = import("./pkg/cerudew_web").then(async (module) => {
      await module.default();
      bindFuzzyScores(module.fuzzy_scores);
      bindCerudewValueValidator(module.is_valid_cerudew_value);
      // These document queries do not depend on underline preferences.
      // Reuse the active editor index, including its selected syntax.
      const queryDocument = (source: string, request: string) =>
        getFormatIndex(source, formatIndex?.source === source ? formatIndex.syntax : undefined).query(request);
      bindCerudewRatioWarnings(queryDocument);
      bindCerudewParser(module.cerudew_parse_directive_json, queryDocument);
      loadedModule = module;
      return module;
    });
  }

  try {
    await pendingModule;
  } catch (error) {
    pendingModule = null;
    throw error;
  }
}

export async function renderMarkdownPreviewWithWasm(
  content: string,
  filePath?: string | null,
  displayMode: PreviewDisplayMode = "standard",
  syntax?: MarkdownSyntaxPayload,
): Promise<RenderedMarkdownPreviewPayload> {
  await initializeCerudewWeb();
  return parseJsonPayload<RenderedMarkdownPreviewPayload>(
    loadCerudewWebModuleSync().render_markdown_preview_json(
      content, filePath ?? null, displayMode, syntax?.underscoreUnderline, syntax?.doubleUnderscoreUnderline,
      syntax?.dummyLanguage,
    ),
  );
}

export async function normalizePlantUmlSourceWithWasm(source: string): Promise<string> {
  await initializeCerudewWeb();
  return loadCerudewWebModuleSync().normalize_plantuml_source(source);
}

export async function finalizeGeneratedSvgWithWasm(
  request: FinalizeGeneratedSvgRequestPayload,
): Promise<FinalizeGeneratedSvgResultPayload> {
  await initializeCerudewWeb();
  return parseJsonPayload<FinalizeGeneratedSvgResultPayload>(
    loadCerudewWebModuleSync().finalize_generated_svg_json(
      JSON.stringify(request),
    ),
  );
}

export function normalizeThemePreferencesJsonWithWasmSync(input: string | null): string {
  return loadCerudewWebModuleSync().normalize_theme_preferences_json(input);
}

export async function normalizeThemePreferencesWithWasm(input: string | null): Promise<string> {
  await initializeCerudewWeb();
  return normalizeThemePreferencesJsonWithWasmSync(input);
}

export function updateWorkspacePreferencesWithWasmSync(
  current: WorkspacePreferences,
  action: WorkspacePreferenceActionPayload,
): WorkspacePreferencesPayload {
  return parseJsonPayload<WorkspacePreferencesPayload>(
    loadCerudewWebModuleSync().update_workspace_preferences_json(JSON.stringify(current), JSON.stringify(action)),
  );
}

export function normalizeEditorPreferencesJsonWithWasmSync(input: string | null): string {
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/u.test(navigator.platform);
  return loadCerudewWebModuleSync().normalize_editor_preferences_json(input, mac);
}

export async function normalizeEditorPreferencesWithWasm(input: string | null): Promise<string> {
  await initializeCerudewWeb();
  return normalizeEditorPreferencesJsonWithWasmSync(input);
}

export function normalizeDesktopLayoutPreferencesJsonWithWasmSync(input: string | null): string {
  return loadCerudewWebModuleSync().normalize_desktop_layout_preferences_json(input);
}

export async function normalizeDesktopLayoutPreferencesWithWasm(input: string | null): Promise<string> {
  await initializeCerudewWeb();
  return normalizeDesktopLayoutPreferencesJsonWithWasmSync(input);
}

export function paperVariables(markdown: string, from: number): readonly string[] {
  return loadedModule ? parseJsonPayload<string[]>(loadedModule.paper_variables_json(markdown, from)) : [];
}

export function paperNumbers(configs: readonly PageNumberConfig[]) {
  return parseJsonPayload<[string, string, string, string][]>(loadCerudewWebModuleSync().paper_numbers_json(JSON.stringify(configs)));
}

type PaperFace = readonly [string | null, string | null, readonly number[], boolean];
const faces = new WeakMap<PageChromeConfig, readonly [PaperFace, PaperFace]>();

/** Index 0 is the left page, 1 the right page. Only send block metadata. */
export function paperFace(config: PageChromeConfig, absolute: number): PaperFace {
  let pair = faces.get(config);
  if (!pair) {
    const { spread, rightBinding, inside, outside, blocks } = config;
    const input = { spread, rightBinding, inside, outside, blocks: blocks.map(b => [b.role, b.side]) };
    pair = parseJsonPayload<[PaperFace, PaperFace]>(loadCerudewWebModuleSync().paper_faces_json(JSON.stringify(input)));
    faces.set(config, pair);
  }
  return pair[Number(config.spread && paperRightPage(absolute, config.rightBinding, config.cover))];
}

export function paperRightPage(index: number, rightBinding: boolean, cover: boolean) {
  return loadCerudewWebModuleSync().paper_right_page(index, rightBinding, cover);
}

export function paperClock(date: Date) {
  return parseJsonPayload<string[]>(loadCerudewWebModuleSync().paper_clock_json(
    date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds(),
  ));
}

export function normalizePreviewPreferencesJsonWithWasmSync(input: string | null): string {
  return loadCerudewWebModuleSync().normalize_preview_preferences_json(input);
}

export async function normalizePreviewPreferencesWithWasm(input: string | null): Promise<string> {
  await initializeCerudewWeb();
  return normalizePreviewPreferencesJsonWithWasmSync(input);
}

export function normalizeEditorDraftJsonWithWasmSync(input: string | null): string | null {
  return loadCerudewWebModuleSync().normalize_editor_draft_json(input) ?? null;
}

export async function normalizeEditorDraftWithWasm(input: string | null): Promise<string | null> {
  await initializeCerudewWeb();
  return normalizeEditorDraftJsonWithWasmSync(input);
}

export async function reduceFormatHistoryWithWasm(current: string | null, action: string): Promise<string> {
  await initializeCerudewWeb();
  return loadCerudewWebModuleSync().format_history_json(current, action);
}

export function normalizeRecentFilesJsonWithWasmSync(input: string | null): string {
  return loadCerudewWebModuleSync().normalize_recent_files_json(input);
}

export async function normalizeRecentFilesWithWasm(input: string | null): Promise<string> {
  await initializeCerudewWeb();
  return normalizeRecentFilesJsonWithWasmSync(input);
}

export function recordRecentFileJsonWithWasmSync(
  currentInput: string | null,
  recentFile: RecentFile,
): string {
  return loadCerudewWebModuleSync().record_recent_file_json(currentInput, JSON.stringify(recentFile));
}

export async function recordRecentFileWithWasm(
  currentInput: string | null,
  recentFile: RecentFile,
): Promise<string> {
  await initializeCerudewWeb();
  return recordRecentFileJsonWithWasmSync(currentInput, recentFile);
}

export function createStartupEditorStateJsonWithWasmSync(
  startupEditMode: string | null,
  storedEditJson: string | null,
  language: string,
): string {
  return loadCerudewWebModuleSync().create_startup_editor_state_json(startupEditMode, storedEditJson, language);
}

export function reduceEditorStateJsonWithWasmSync(
  currentStateJson: string,
  actionJson: string,
): string {
  return loadCerudewWebModuleSync().reduce_editor_state_json(currentStateJson, actionJson);
}

export function getLargeMarkdownOpenWarningBytes(): number {
  return loadCerudewWebModuleSync().large_markdown_open_warning_bytes();
}

export function normalizeMarkdownFileNameWithWasmSync(fileName: string): string {
  return loadCerudewWebModuleSync().normalize_markdown_file_name_json(fileName);
}

export function resolveDocumentFileStemWithWasmSync(fileName: string): string {
  return loadCerudewWebModuleSync().resolve_document_file_stem_json(fileName);
}

export function resolveAppFontFamilyWithWasmSync(appFontId: string): string {
  return loadCerudewWebModuleSync().resolve_app_font_family_json(appFontId);
}

export function resolveEditFontFamilyWithWasmSync(editFontId: string): string {
  return loadCerudewWebModuleSync().resolve_edit_font_family_json(editFontId);
}

export function deriveEditorStatsJsonWithWasmSync(content: string): string {
  return loadCerudewWebModuleSync().derive_editor_stats_json(content);
}

export function formatMarkdownTablesJsonWithWasmSync(
  content: string,
  options: TableFormatOptionsPayload | null,
): string {
  return loadCerudewWebModuleSync().format_markdown_tables_json(
    content,
    options === null ? null : JSON.stringify(options),
  );
}

export function formatMarkdownTablesInLineRangesJsonWithWasmSync(
  content: string,
  lineRanges: readonly TableFormatLineRangePayload[],
  options: TableFormatOptionsPayload | null,
): string {
  return loadCerudewWebModuleSync().format_markdown_tables_in_line_ranges_json(
    content,
    JSON.stringify(lineRanges),
    options === null ? null : JSON.stringify(options),
  );
}
