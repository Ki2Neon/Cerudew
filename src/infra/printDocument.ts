import { t } from "../i18n";
import codeStyles from "../features/code/code.css?inline";
import paperTextStyles from "../paperText.css?inline";
import { fitPreviewTables } from "../adapters/browser/browserTableLayout";
import { syncA4PageLayout } from "../adapters/browser/browserPageLayout";
import {
  A4_MARGIN_BOTTOM_MM,
  A4_MARGIN_LEFT_MM,
  A4_MARGIN_RIGHT_MM,
  A4_MARGIN_TOP_MM,
  A4_PAGE_HEIGHT_MM,
  A4_PAGE_WIDTH_MM,
  type PreviewDisplayMode,
  type PreviewTextStyle,
  type RenderedPreviewPage,
} from "../domain/preview";

type StandardPrintMarkdownDocumentOptions = {
  readonly displayMode: Extract<PreviewDisplayMode, "standard">;
  readonly title: string;
  readonly html: string;
  readonly textStyle?: PreviewTextStyle;
};

type A4PrintMarkdownDocumentOptions = {
  readonly displayMode: Extract<PreviewDisplayMode, "a4">;
  readonly title: string;
  readonly pages: readonly RenderedPreviewPage[];
  readonly snapshotTime?: Date;
};

export type PrepareA4PrintPreview = (pages: readonly RenderedPreviewPage[], snapshotTime?: Date) => {
  readonly root: HTMLElement;
  readonly dispose: () => void;
};

type A4PrintPreviewPage = {
  readonly frameStyle: string;
  readonly html: string;
  readonly pageChromeHtml: string;
  readonly pageName: string;
  readonly pageHeight: string;
  readonly pageWidth: string;
};

type PrintMarkdownDocumentOptions =
  | StandardPrintMarkdownDocumentOptions
  | A4PrintMarkdownDocumentOptions;
type PrintMarkdownDocumentRuntimeOptions = {
  readonly prepareA4Preview?: PrepareA4PrintPreview;
  readonly preparePrintWindow?: (printWindow: Window) => Promise<(() => void) | void> | (() => void) | void;
  /** Platform printer owns the dialog lifetime and resolves after dismissal. */
  readonly printWindow?: (printWindow: Window) => Promise<void>;
};

const PRINT_DOCUMENT_LOAD_TIMEOUT_MS = 3000;
const CERUDEW_PRINT_ROOT_ID = "cerudew-print-root";
const PRINT_DOCUMENT_ROOT_ATTRIBUTE_NAMES = ["lang", "data-app-theme", "data-preview-colors"] as const;

// Normal print output is derived from the active preview stylesheet.
// This fallback is only for environments where CSSOM stylesheet access is blocked.
const PRINT_DOCUMENT_FALLBACK_STYLE = `
  * {
    box-sizing: border-box;
  }

  html,
  body {
    margin: 0;
    padding: 0;
    background: #ffffff;
  }

  body {
    color: #111111;
    font-family: "Aptos", "Segoe UI Variable", "Segoe UI", sans-serif;
    line-height: 1.5;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

  .markdown-body {
    --markdown-body-font-size: var(--cerudew-font-size, 1rem);
    max-width: none;
    font-family: var(--cerudew-font-family, inherit);
    font-size: var(--markdown-body-font-size);
    color: #111111;
  }

  .markdown-body .cerudew-block {
    display: flow-root;
    min-width: 0;
    box-sizing: border-box;
    margin-bottom: 16px;
  }

  .markdown-body .cerudew-block > :first-child {
    margin-top: 0;
  }

  .markdown-body .cerudew-block > :last-child {
    margin-bottom: 0;
  }

  .markdown-body li.cerudew-li-continuation {
    list-style-type: none;
  }

  .markdown-body li.cerudew-li-continuation > :is(ul, ol):first-child {
    margin-top: 0;
  }

  .markdown-body > :first-child {
    margin-top: 0;
  }

  .markdown-body h1,
  .markdown-body h2,
  .markdown-body h3,
  .markdown-body h4,
  .markdown-body h5,
  .markdown-body h6 {
    color: #111111;
    font-family: var(--cerudew-heading-font-family, inherit);
    line-height: 1.2;
  }

  .markdown-body h1 {
    font-size: 1.8em;
  }

  .markdown-body h2 {
    margin-top: 1.2963em;
    font-size: 1.35em;
  }

  .markdown-body p,
  .markdown-body ul,
  .markdown-body ol,
  .markdown-body dl,
  .markdown-body blockquote,
  .markdown-body .cerudew-toc,
  .markdown-body .cerudew-callout,
  .markdown-body .cerudew-mermaid-block,
  .markdown-body pre,
  .markdown-body table {
    margin: 1em 0;
  }

  .markdown-body a {
    color: inherit;
  }

  .markdown-body img,
  .markdown-body video,
  .markdown-body .cerudew-model-viewer,
  .markdown-body .cerudew-model-error {
    max-width: 100%;
    box-sizing: content-box;
  }

  .markdown-body .cerudew-model-viewer {
    position: relative;
    display: inline-block;
    width: 220px;
    height: 360px;
    overflow: hidden;
    border: 0.75pt solid #d7d7d7;
    border-radius: 4pt;
    background: #ffffff;
  }

  .markdown-body .cerudew-model-canvas,
  .markdown-body .cerudew-model-canvas > canvas {
    display: block;
    width: 100%;
    height: 100%;
  }

  .markdown-body .cerudew-model-status,
  .markdown-body .cerudew-model-error {
    display: block;
    padding: 0.75em 0.9em;
    border: 0.75pt solid #d7d7d7;
    border-radius: 4pt;
    background: #fff5f5;
    color: #991b1b;
    white-space: pre-wrap;
  }

  .markdown-body video[poster] {
    display: inline-block;
    overflow: hidden;
    background-color: #000;
    object-fit: contain;
    object-position: center center;
  }

  .markdown-body .cerudew-video-frame {
    position: relative;
    display: inline-block;
    max-width: 100%;
    overflow: hidden;
    background-color: #000;
    line-height: 0;
    vertical-align: baseline;
    box-sizing: content-box;
  }

  .markdown-body .cerudew-video-frame > video {
    display: block;
    max-width: 100%;
  }

  .markdown-body .cerudew-video-frame > .cerudew-video-poster-image {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    background-color: #000;
    object-fit: contain;
    object-position: center center;
    pointer-events: none;
    user-select: none;
    box-sizing: border-box;
  }

  .markdown-body .cerudew-video-frame[data-cerudew-video-load-state="failed"] > .cerudew-video-poster-image {
    display: none;
  }

  .markdown-body .cerudew-mermaid-block {
    max-width: 100%;
    overflow-x: auto;
    overflow-y: visible;
    padding: 0.75em;
    border: 0.75pt solid #d7d7d7;
    border-radius: 4pt;
    background: var(--cerudew-mermaid-surface-bg, #ffffff);
    isolation: isolate;
    break-inside: avoid;
    page-break-inside: avoid;
  }

  .markdown-body .cerudew-mermaid-block--image-params:not(.cerudew-mermaid-error) {
    overflow: visible;
    padding: 0;
    border-width: 0;
    border-radius: 0;
    background: transparent;
  }

  .markdown-body .cerudew-mermaid-rendered {
    display: flex;
    justify-content: center;
    align-items: flex-start;
    max-width: 100%;
    overflow: visible;
  }

  .markdown-body .cerudew-mermaid-rendered svg {
    display: block;
    flex: 0 1 auto;
    max-width: 100%;
    min-width: 0;
    min-height: 0;
    height: auto;
    background: var(--cerudew-mermaid-svg-bg, transparent);
  }

  .markdown-body .cerudew-mermaid-block--gantt .cerudew-mermaid-rendered svg {
    background: var(--cerudew-mermaid-svg-bg, #ffffff);
  }

  .markdown-body .cerudew-mermaid-block--gantt .cerudew-mermaid-rendered svg text {
    font-size: var(--cerudew-mermaid-font-size);
  }

  .markdown-body .cerudew-mermaid-block--gantt .cerudew-mermaid-rendered svg .taskText,
  .markdown-body .cerudew-mermaid-block--gantt .cerudew-mermaid-rendered svg .taskTextOutsideRight,
  .markdown-body .cerudew-mermaid-block--gantt .cerudew-mermaid-rendered svg .taskTextOutsideLeft {
    dominant-baseline: middle;
  }

  .markdown-body .cerudew-mermaid-block--gantt .cerudew-mermaid-rendered svg :is(
    text.taskText,
    text.taskText0,
    text.taskText1,
    text.taskText2,
    text.taskText3,
    text.activeText0,
    text.activeText1,
    text.activeText2,
    text.activeText3,
    text.activeCritText0,
    text.activeCritText1,
    text.activeCritText2,
    text.activeCritText3,
    text.critText0,
    text.critText1,
    text.critText2,
    text.critText3,
    text.doneText0,
    text.doneText1,
    text.doneText2,
    text.doneText3,
    text.doneCritText0,
    text.doneCritText1,
    text.doneCritText2,
    text.doneCritText3
  ):not(#cerudew-mermaid-gantt-bar-text-color-override) {
    fill: #111111 !important;
    color: #111111 !important;
  }

  .markdown-body .cerudew-mermaid-block--gantt .cerudew-mermaid-rendered svg :is(
    text.taskText,
    text.taskText0,
    text.taskText1,
    text.taskText2,
    text.taskText3,
    text.activeText0,
    text.activeText1,
    text.activeText2,
    text.activeText3,
    text.activeCritText0,
    text.activeCritText1,
    text.activeCritText2,
    text.activeCritText3,
    text.critText0,
    text.critText1,
    text.critText2,
    text.critText3,
    text.doneText0,
    text.doneText1,
    text.doneText2,
    text.doneText3,
    text.doneCritText0,
    text.doneCritText1,
    text.doneCritText2,
    text.doneCritText3
  ) > tspan:not(#cerudew-mermaid-gantt-bar-text-color-override) {
    fill: #111111 !important;
    color: #111111 !important;
  }

  .markdown-body .cerudew-mermaid-block--gantt .cerudew-mermaid-rendered svg :is(rect, path):is(
    .task,
    .task0,
    .task1,
    .task2,
    .task3,
    .active0,
    .active1,
    .active2,
    .active3,
    .activeCrit0,
    .activeCrit1,
    .activeCrit2,
    .activeCrit3,
    .crit0,
    .crit1,
    .crit2,
    .crit3,
    .done0,
    .done1,
    .done2,
    .done3,
    .doneCrit0,
    .doneCrit1,
    .doneCrit2,
    .doneCrit3
  ):not(#cerudew-mermaid-gantt-bar-border-color-override) {
    stroke: #111111 !important;
  }

  .markdown-body .cerudew-mermaid-block--gantt .cerudew-mermaid-rendered svg .grid .tick line,
  .markdown-body .cerudew-mermaid-block--gantt .cerudew-mermaid-rendered svg .grid path {
    opacity: 1;
  }

  .markdown-body .cerudew-mermaid-error {
    border-color: #dc2626;
    background: #fff5f5;
  }

  .markdown-body .cerudew-mermaid-error-title {
    margin-bottom: 0.45em;
    color: #991b1b;
    font-weight: 700;
  }

  .markdown-body .cerudew-mermaid-error-message {
    margin: 0 0 0.75em;
    white-space: pre-wrap;
  }

  .markdown-body .cerudew-mermaid-source {
    margin-top: 0.75em;
  }

  .markdown-body .cerudew-mermaid-source pre {
    margin-top: 0.5em;
    margin-bottom: 0;
  }

  .markdown-body .cerudew-persistent-generated-svg-block {
    max-width: 100%;
    break-inside: avoid;
    page-break-inside: avoid;
  }

  .markdown-body .cerudew-persistent-generated-svg-rendered {
    display: grid;
    gap: 0.75em;
    justify-items: center;
    max-width: 100%;
  }

  .markdown-body .cerudew-persistent-generated-svg-diagram,
  .markdown-body .cerudew-persistent-generated-svg-diagram > svg {
    display: block;
    max-width: 100%;
    height: auto;
  }

  .markdown-body .cerudew-generated-svg-error-message {
    color: #991b1b;
    white-space: pre-wrap;
  }

  .markdown-body dt {
    margin-top: 0.85em;
    font-weight: 700;
    line-height: 1.45;
  }

  .markdown-body dt:first-child {
    margin-top: 0;
  }

  .markdown-body dd {
    margin: 0.25em 0 0 1.5em;
  }

  .markdown-body dd + dt {
    margin-top: 1em;
  }

  .markdown-body dd + dd {
    margin-top: 0.35em;
  }

  .markdown-body dd > :first-child {
    margin-top: 0;
  }

  .markdown-body dd > :last-child {
    margin-bottom: 0;
  }

  .markdown-body .cerudew-toc {
    max-width: 100%;
    padding: 0;
    color: #111111;
    line-height: 1.38;
    box-sizing: border-box;
  }

  .markdown-body .cerudew-toc__title {
    margin-bottom: 0.45em;
    font-weight: 750;
    line-height: 1.3;
  }

  .markdown-body .cerudew-toc__list {
    margin: 0;
    padding-left: 0;
    list-style: none;
  }

  .markdown-body .cerudew-toc__list--nested {
    margin-top: 0;
    padding-left: 0;
  }

  .markdown-body .cerudew-toc__item {
    margin: 0;
  }

  .markdown-body .cerudew-toc__header,
  .markdown-body .cerudew-toc__row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(2.6em, 4.6em);
    gap: 2.4em;
    align-items: baseline;
    padding: 0.1em 0.35em;
  }

  .markdown-body .cerudew-toc__header {
    margin-bottom: 0.2em;
    border-top: 1px solid #dddddd;
    border-bottom: 1px solid #d2d2d2;
    background: rgb(0 0 0 / 4%);
    color: #555555;
    font-size: 0.9em;
    font-weight: 700;
    line-height: 1.35;
  }

  .markdown-body .cerudew-toc__row {
    min-height: 1.55em;
  }

  .markdown-body .cerudew-toc__row--odd {
    background: rgb(0 0 0 / 3.5%);
  }

  .markdown-body .cerudew-toc__row--even {
    background: rgb(0 0 0 / 1.4%);
  }

  .markdown-body .cerudew-toc__link,
  .markdown-body .cerudew-toc__text {
    min-width: 0;
    color: inherit;
    padding-left: var(--cerudew-toc-row-indent, 0);
    box-sizing: border-box;
    overflow-wrap: anywhere;
  }

  .markdown-body .cerudew-toc__label {
    display: grid;
    grid-template-columns: var(--cerudew-toc-number-width, 0) minmax(0, 1fr);
    column-gap: var(--cerudew-toc-number-gap, 0);
    align-items: baseline;
  }

  .markdown-body .cerudew-toc__label > .cerudew-heading-number {
    grid-column: 1;
    margin-right: 0;
  }

  .markdown-body .cerudew-toc__heading {
    grid-column: 2;
    min-width: 0;
  }

  .markdown-body [data-cerudew-toc-order]::before {
    content: attr(data-cerudew-toc-order) ". ";
    font-variant-numeric: tabular-nums;
  }

  .markdown-body .cerudew-toc__header-page,
  .markdown-body .cerudew-toc__page {
    justify-self: stretch;
    text-align: left;
    white-space: nowrap;
  }

  .markdown-body .cerudew-toc__page {
    color: #555555;
    font-variant-numeric: tabular-nums;
  }

  .markdown-body .markdown-task-checkbox {
    display: block;
    width: 1.14em;
    height: 1.14em;
    margin: 0;
    border: 0.16em solid #111111;
    background: #ffffff;
    border-radius: 0;
    box-shadow: none;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

  .markdown-body .markdown-task-checkbox svg {
    display: block;
    width: 100%;
    height: 100%;
    overflow: visible;
  }

  .markdown-body .markdown-task-checkbox path {
    fill: none;
    stroke: #ffffff;
    stroke-width: 3.6;
    stroke-linecap: round;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }

  .markdown-body .markdown-task-checkbox[data-checked="true"] {
    background: #111111;
  }

  .markdown-body .markdown-task-checkbox[data-checked="false"] svg {
    visibility: hidden;
  }

  .markdown-body ul:has(> li.cerudew-task-continuation),
  .markdown-body ul:has(> li > .markdown-task-checkbox),
  .markdown-body ul:has(> li > p:first-child > .markdown-task-checkbox) {
    padding-left: 0;
  }

  .markdown-body li.cerudew-task-continuation,
  .markdown-body li:has(> .markdown-task-checkbox),
  .markdown-body li:has(> p:first-child > .markdown-task-checkbox) {
    position: relative;
    padding-left: 2.14em;
    min-height: 1.5em;
  }

  .markdown-body ul > li:has(> .markdown-task-checkbox),
  .markdown-body ul > li:has(> p:first-child > .markdown-task-checkbox) {
    list-style: none;
  }

  .markdown-body li:has(> p:first-child > .markdown-task-checkbox) > p:first-child {
    margin-top: 0;
  }

  .markdown-body li > .markdown-task-checkbox,
  .markdown-body li > p:first-child > .markdown-task-checkbox {
    position: absolute;
    left: 0;
    top: 0.14em;
  }

  .markdown-body blockquote {
    margin-left: 0;
    padding-left: 9pt;
    border-left: 1.5pt solid #d7d7d7;
    color: #555555;
  }

  .markdown-body .cerudew-callout {
    --cerudew-callout-bg: #f4f8ff;
    --cerudew-callout-border-color: #2f5fb3;
    --cerudew-callout-title-color: #1f4f9a;
    --cerudew-callout-text-color: #111111;
    --cerudew-callout-icon-color: var(--cerudew-callout-title-color);
    max-width: 100%;
    padding: 0.85em 1em 0.95em;
    border: 0.75pt solid #b9c9e8;
    border-left: 3.5pt solid var(--cerudew-callout-border-color);
    border-radius: 5pt;
    background: var(--cerudew-callout-bg);
    color: var(--cerudew-callout-text-color);
    overflow-wrap: anywhere;
    break-inside: auto;
    page-break-inside: auto;
  }

  .markdown-body .cerudew-callout--tip {
    --cerudew-callout-bg: #f1fbf8;
    --cerudew-callout-border-color: #0f766e;
    --cerudew-callout-title-color: #0f766e;
  }

  .markdown-body .cerudew-callout--important {
    --cerudew-callout-bg: #f7f3ff;
    --cerudew-callout-border-color: #6d28d9;
    --cerudew-callout-title-color: #5b21b6;
  }

  .markdown-body .cerudew-callout--warning {
    --cerudew-callout-bg: #fff8eb;
    --cerudew-callout-border-color: #b45309;
    --cerudew-callout-title-color: #92400e;
  }

  .markdown-body .cerudew-callout--caution {
    --cerudew-callout-bg: #fff4f4;
    --cerudew-callout-border-color: #b91c1c;
    --cerudew-callout-title-color: #991b1b;
  }

  .markdown-body .cerudew-callout__title {
    display: flex;
    align-items: center;
    gap: 0.55em;
    color: var(--cerudew-callout-title-color);
    font-weight: 750;
    line-height: 1.3;
    break-after: avoid;
    page-break-after: avoid;
  }

  .markdown-body .cerudew-callout__icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
    width: 1.18em;
    height: 1.18em;
    border: 0.12em solid var(--cerudew-callout-icon-color);
    border-radius: 999px;
    color: var(--cerudew-callout-icon-color);
    font-size: 0.92em;
    font-weight: 800;
    line-height: 1;
  }

  .markdown-body .cerudew-callout__icon::before {
    content: "i";
  }

  .markdown-body .cerudew-callout--tip .cerudew-callout__icon::before {
    content: "T";
  }

  .markdown-body .cerudew-callout--important .cerudew-callout__icon,
  .markdown-body .cerudew-callout--warning .cerudew-callout__icon,
  .markdown-body .cerudew-callout--caution .cerudew-callout__icon {
    border-radius: 2pt;
  }

  .markdown-body .cerudew-callout--important .cerudew-callout__icon::before,
  .markdown-body .cerudew-callout--warning .cerudew-callout__icon::before,
  .markdown-body .cerudew-callout--caution .cerudew-callout__icon::before {
    content: "!";
  }

  .markdown-body .cerudew-callout__body {
    min-width: 0;
    margin-top: 0.55em;
  }

  .markdown-body .cerudew-callout__body > :first-child {
    margin-top: 0;
  }

  .markdown-body .cerudew-callout__body > :last-child {
    margin-bottom: 0;
  }

  .markdown-body .cerudew-callout__body :is(pre, table) {
    max-width: 100%;
  }

  .markdown-body .cerudew-page-valign {
    box-sizing: border-box;
    max-width: 100%;
  }

  .markdown-body code {
    padding: 0.08em 0.3em;
    font-family: "Iosevka Term", "Cascadia Code", Consolas, monospace;
    font-size: 0.92em;
    background: #f3f3f3;
    color: #111111;
    border-radius: 2pt;
  }

  .markdown-body pre {
    font-family: "Iosevka Term", "Cascadia Code", Consolas, monospace;
    font-size: 0.85em;
    width: 100%;
    max-width: 100%;
    min-width: 0;
    overflow: visible;
    padding: 9pt;
    border: 0.75pt solid #d0d0d0;
    border-left: 3pt solid #8a8a8a;
    background: #f5f5f5;
    color: #111111;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    word-break: break-word;
  }

  .markdown-body pre code {
    display: block;
    font-family: inherit;
    font-size: inherit;
    width: auto;
    min-width: 0;
    padding: 0;
    background: transparent;
    color: inherit;
    white-space: inherit;
    overflow-wrap: inherit;
    word-break: inherit;
  }

  .markdown-body table {
    --cerudew-table-cell-padding-x: 0.75em;
    --cerudew-table-cell-padding-y: 0.4875em;
    --preview-table-cell-padding-top: var(--cerudew-table-cell-padding-top, var(--cerudew-table-cell-padding-y));
    --preview-table-cell-padding-right: var(--cerudew-table-cell-padding-right, var(--cerudew-table-cell-padding-x));
    --preview-table-cell-padding-bottom: var(--cerudew-table-cell-padding-bottom, var(--cerudew-table-cell-padding-y));
    --preview-table-cell-padding-left: var(--cerudew-table-cell-padding-left, var(--cerudew-table-cell-padding-x));
    width: 100%;
    border-collapse: collapse;
    font-size: inherit;
    text-align: left;
  }

  .markdown-body table[data-cerudew-table-scaled] {
    font-size: var(--preview-table-font-size) !important;
  }

  .markdown-body th,
  .markdown-body td {
    padding: var(--preview-table-cell-padding-top) var(--preview-table-cell-padding-right)
      var(--preview-table-cell-padding-bottom) var(--preview-table-cell-padding-left);
    border: 0.75pt solid #d7d7d7;
    text-align: inherit;
  }

  .markdown-body th {
    background: #f5f5f5;
  }

  .markdown-body table[style*="font-weight:"] th {
    font-weight: inherit;
  }

  .markdown-body table[style*="background:"] :is(th, tr) {
    background: transparent;
  }

  ${codeStyles}
  ${paperTextStyles}
`;

const PRINT_DOCUMENT_PREVIEW_DERIVED_OVERRIDE_STYLE = `
  html,
  body {
    height: auto !important;
    min-height: 0 !important;
    margin: 0;
    padding: 0;
    overflow: visible !important;
    background: var(--preview-surface, #ffffff);
    color: var(--preview-text, #111111);
    touch-action: auto;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

  body {
    font-family: var(--app-font-family, "Aptos", "Segoe UI Variable", "Segoe UI", sans-serif);
    line-height: 1.5;
  }

  .markdown-body {
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

`;

function getDocumentStyleSheetText(styleSheet: CSSStyleSheet): string {
  if (styleSheet.disabled) {
    return "";
  }

  try {
    return Array.from(styleSheet.cssRules)
      .map((rule) => rule.cssText)
      .join("\n");
  } catch {
    return "";
  }
}

function getPreviewSourceStyleText(): string {
  if (typeof document === "undefined") {
    return "";
  }

  return Array.from(document.styleSheets)
    .map((styleSheet) => getDocumentStyleSheetText(styleSheet))
    .filter((styleText) => styleText.trim().length > 0)
    .join("\n\n");
}

function createPreviewDerivedPrintDocumentStyle(): string {
  const previewSourceStyleText = getPreviewSourceStyleText();
  const sourceStyleText = previewSourceStyleText.trim().length > 0
    ? previewSourceStyleText
    : PRINT_DOCUMENT_FALLBACK_STYLE;

  return `${sourceStyleText}\n${PRINT_DOCUMENT_PREVIEW_DERIVED_OVERRIDE_STYLE}`;
}

function createStandardPrintDocumentStyle(): string {
  return `
  @page {
    margin: 12mm;
  }

  ${createPreviewDerivedPrintDocumentStyle()}
`;
}

function createA4PrintDocumentBaseStyle(): string {
  return `
  @page {
    margin: 0;
  }

  ${createPreviewDerivedPrintDocumentStyle()}

  #${CERUDEW_PRINT_ROOT_ID} {
    display: block;
    position: static;
    width: auto;
    height: auto;
    min-height: 0;
    overflow: visible;
    background: var(--preview-surface, #ffffff);
  }

  #${CERUDEW_PRINT_ROOT_ID} * {
    box-sizing: border-box;
  }

  #${CERUDEW_PRINT_ROOT_ID} .preview-section__page-frame {
    display: block;
    position: relative;
    width: var(--cerudew-page-width, ${A4_PAGE_WIDTH_MM}mm);
    height: var(--cerudew-page-height, ${A4_PAGE_HEIGHT_MM}mm);
    margin: 0;
    padding:
      var(--cerudew-page-margin-top, ${A4_MARGIN_TOP_MM}mm)
      var(--cerudew-page-margin-right, ${A4_MARGIN_RIGHT_MM}mm)
      var(--cerudew-page-margin-bottom, ${A4_MARGIN_BOTTOM_MM}mm)
      var(--cerudew-page-margin-left, ${A4_MARGIN_LEFT_MM}mm);
    box-sizing: border-box;
    overflow: hidden;
    background: var(--preview-surface, #ffffff);
    border: 0;
    box-shadow: none;
    transform: none;
    zoom: 1;
    break-after: page;
    break-inside: avoid-page;
    page-break-after: always;
    page-break-inside: avoid;
  }

  #${CERUDEW_PRINT_ROOT_ID} .preview-section__page-frame:last-child {
    break-after: auto;
    page-break-after: auto;
  }

  #${CERUDEW_PRINT_ROOT_ID} .markdown-body--a4 {
    min-height: 100%;
    padding: 0;
    font-size: var(--cerudew-font-size, 10.5pt);
    overflow: hidden;
    orphans: 3;
    widows: 3;
  }

  #${CERUDEW_PRINT_ROOT_ID} .markdown-body--a4 h1,
  #${CERUDEW_PRINT_ROOT_ID} .markdown-body--a4 h2,
  #${CERUDEW_PRINT_ROOT_ID} .markdown-body--a4 h3,
  #${CERUDEW_PRINT_ROOT_ID} .markdown-body--a4 h4,
  #${CERUDEW_PRINT_ROOT_ID} .markdown-body--a4 h5,
  #${CERUDEW_PRINT_ROOT_ID} .markdown-body--a4 h6 {
    page-break-after: avoid;
  }

  #${CERUDEW_PRINT_ROOT_ID} .markdown-body--a4 blockquote,
  #${CERUDEW_PRINT_ROOT_ID} .markdown-body--a4 .cerudew-callout__title,
  #${CERUDEW_PRINT_ROOT_ID} .markdown-body--a4 figure,
  #${CERUDEW_PRINT_ROOT_ID} .markdown-body--a4 pre,
  #${CERUDEW_PRINT_ROOT_ID} .markdown-body--a4 tr {
    page-break-inside: avoid;
  }

  #${CERUDEW_PRINT_ROOT_ID} .markdown-body--a4 table {
    page-break-inside: auto;
  }

  #${CERUDEW_PRINT_ROOT_ID} .markdown-body--a4 thead {
    page-break-inside: avoid;
  }

  @media print {
    html,
    body,
    #${CERUDEW_PRINT_ROOT_ID} {
      height: auto !important;
      max-height: none !important;
      overflow: visible !important;
    }
  }
`;
}

function createA4PrintDocumentStyle(pages: readonly A4PrintPreviewPage[]): string {
  const namedPageRules = pages
    .map((page) => `
      @page ${page.pageName} {
        size: ${page.pageWidth} ${page.pageHeight};
        margin: 0;
      }

      #${CERUDEW_PRINT_ROOT_ID} .cerudew-print-page[data-cerudew-print-page="${page.pageName}"] {
        page: ${page.pageName};
      }
    `)
    .join("");

  return `${createA4PrintDocumentBaseStyle()}\n${namedPageRules}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&#39;");
}

function createOptionalHtmlAttribute(name: string, value: string | null): string {
  const normalizedValue = value?.trim() ?? "";

  return normalizedValue.length > 0 ? ` ${name}="${escapeHtml(normalizedValue)}"` : "";
}

function createCurrentDocumentRootAttributes(): string {
  const root = document.documentElement;
  const copiedAttributes = PRINT_DOCUMENT_ROOT_ATTRIBUTE_NAMES
    .map((attributeName) => createOptionalHtmlAttribute(attributeName, root.getAttribute(attributeName)))
    .join("");

  return `${copiedAttributes}${createOptionalHtmlAttribute("style", root.getAttribute("style"))}`;
}

function createOptionalStyleAttribute(style: string): string {
  return createOptionalHtmlAttribute("style", style);
}

function getElementCustomPropertyStyle(element: HTMLElement): string {
  const declarations: string[] = [];

  for (let index = 0; index < element.style.length; index += 1) {
    const propertyName = element.style.item(index);

    if (!propertyName.startsWith("--")) {
      continue;
    }

    const propertyValue = element.style.getPropertyValue(propertyName).trim();

    if (propertyValue.length === 0) {
      continue;
    }

    declarations.push(`${propertyName}: ${propertyValue};`);
  }

  return declarations.join(" ");
}

function isVisiblePreviewElement(element: HTMLElement): boolean {
  if (!element.isConnected || element.getClientRects().length === 0) {
    return false;
  }

  const style = window.getComputedStyle(element);

  return style.display !== "none" && style.visibility !== "hidden";
}

function getDisplayedPreviewA4PageFrameElements(root: ParentNode): readonly HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(".preview-section__page-frame"))
    .filter((pageFrame) => !pageFrame.classList.contains("cerudew-print-page"))
    .filter((pageFrame) => pageFrame.closest(`#${CERUDEW_PRINT_ROOT_ID}`) === null)
    .filter(isVisiblePreviewElement);
}

function getPageFrameCssLength(pageFrame: HTMLElement, propertyName: string, fallback: string): string {
  const inlineValue = pageFrame.style.getPropertyValue(propertyName).trim();

  if (inlineValue.length > 0) {
    return inlineValue;
  }

  const computedValue = window.getComputedStyle(pageFrame).getPropertyValue(propertyName).trim();

  return computedValue.length > 0 ? computedValue : fallback;
}

function getDirectPageChromeHtml(pageFrame: HTMLElement): string {
  return Array.from(pageFrame.children)
    .filter((child): child is HTMLElement => (
      child instanceof HTMLElement
      && (child.classList.contains("cerudew-page-header") || child.classList.contains("cerudew-page-footer"))
    ))
    .map((child) => child.outerHTML)
    .join("");
}

function getDisplayedPreviewA4Pages(root: ParentNode): readonly A4PrintPreviewPage[] {
  return getDisplayedPreviewA4PageFrameElements(root)
    .map((pageFrame, index) => ({
      frameStyle: pageFrame.getAttribute("style") ?? "",
      html: pageFrame.querySelector<HTMLElement>(".markdown-body--a4")?.innerHTML ?? pageFrame.innerHTML,
      pageChromeHtml: getDirectPageChromeHtml(pageFrame),
      pageName: `cerudew-print-page-${index + 1}`,
      pageHeight: getPageFrameCssLength(pageFrame, "--cerudew-page-height", `${A4_PAGE_HEIGHT_MM}mm`),
      pageWidth: getPageFrameCssLength(pageFrame, "--cerudew-page-width", `${A4_PAGE_WIDTH_MM}mm`),
    }));
}

function getStandardPrintTextStyle(textStyle: PreviewTextStyle | undefined): string {
  if (textStyle !== undefined) {
    const style = document.createElement("article").style;
    style.setProperty("--cerudew-font-family", textStyle.fontFamily);
    style.setProperty("--cerudew-heading-font-family", textStyle.headingFontFamily);
    return style.cssText;
  }

  const previewContent = document.querySelector<HTMLElement>(".preview-section__standard-content.markdown-body");

  if (
    previewContent === null
    || previewContent.closest(`#${CERUDEW_PRINT_ROOT_ID}`) !== null
    || !isVisiblePreviewElement(previewContent)
  ) {
    return "";
  }

  return getElementCustomPropertyStyle(previewContent);
}

function generatedSvgBlockKey(block: Element): string | null {
  const engine = block.getAttribute("data-cerudew-generated-svg-engine");
  const index = block.getAttribute("data-cerudew-generated-svg-index");
  return engine === null || index === null ? null : `${engine}:${index}`;
}

function mergeGeneratedSvgIntoA4Pages(
  pages: readonly A4PrintPreviewPage[],
  renderedPages: readonly { readonly html: string }[],
): readonly A4PrintPreviewPage[] {
  const generatedBlocks = new Map<string, Element>();
  for (const renderedPage of renderedPages) {
    const source = document.createElement("template");
    source.innerHTML = renderedPage.html;
    for (const block of source.content.querySelectorAll(".cerudew-generated-svg-block")) {
      const key = generatedSvgBlockKey(block);
      if (key !== null) {
        generatedBlocks.set(key, block);
      }
    }
  }

  return pages.map((page) => {
    const target = document.createElement("template");
    target.innerHTML = page.html;
    for (const block of target.content.querySelectorAll(".cerudew-generated-svg-block")) {
      const key = generatedSvgBlockKey(block);
      const replacement = key === null ? undefined : generatedBlocks.get(key);
      if (replacement !== undefined) {
        block.replaceWith(replacement.cloneNode(true));
      }
    }
    return { ...page, html: target.innerHTML };
  });
}

function createA4PrintDocumentMarkup(options: A4PrintMarkdownDocumentOptions, pages: readonly A4PrintPreviewPage[]): string {
  const pageMarkup = pages
    .map((page) => `
      <div class="preview-section__page-frame cerudew-print-page" data-cerudew-print-page="${page.pageName}" style="${escapeHtml(page.frameStyle)}">
        ${page.pageChromeHtml}
        <main class="preview-section__page cerudew-page-body markdown-body markdown-body--a4 print-page">${page.html}</main>
      </div>
    `)
    .join("");

  return `<!doctype html>
<html ${createCurrentDocumentRootAttributes()}>
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(options.title)}</title>
    <style>${createA4PrintDocumentStyle(pages)}</style>
  </head>
  <body>
    <div id="${CERUDEW_PRINT_ROOT_ID}">
      ${pageMarkup}
    </div>
  </body>
</html>`;
}

function waitForA4PaginationReady(root: ParentNode): Promise<void> {
  const viewport = root.querySelector<HTMLElement>(".preview-section__body--a4");
  if (viewport?.dataset.paginationError) return Promise.reject(new Error(viewport.dataset.paginationError));
  if (viewport?.dataset.cerudewA4PaginationReady !== "false") return Promise.resolve();

  return new Promise((resolve, reject) => {
    const observer = new MutationObserver(() => {
      if (!viewport.isConnected) {
        finish(() => reject(new Error(t("A4プレビューが印刷準備中に閉じられました。"))));
      } else if (viewport.dataset.paginationError) {
        finish(() => reject(new Error(viewport.dataset.paginationError)));
      } else if (viewport.dataset.cerudewA4PaginationReady === "true") {
        finish(resolve);
      }
    });
    const timeoutId = window.setTimeout(() => {
      finish(() => reject(new Error(t("A4ページ分割の完了を待機中にタイムアウトしました。"))));
    }, 30_000);
    const finish = (callback: () => void) => {
      window.clearTimeout(timeoutId);
      observer.disconnect();
      callback();
    };
    observer.observe(viewport, { attributes: true, attributeFilter: ["data-cerudew-a4-pagination-ready", "data-pagination-error"] });
    if (viewport.dataset.cerudewA4PaginationReady === "true") finish(resolve);
  });
}

async function printA4MarkdownDocument(
  options: A4PrintMarkdownDocumentOptions,
  runtimeOptions: PrintMarkdownDocumentRuntimeOptions,
): Promise<void> {
  const preparedPreview = runtimeOptions.prepareA4Preview?.(options.pages, options.snapshotTime);
  const root = preparedPreview?.root ?? document;
  let pages: readonly A4PrintPreviewPage[];
  try {
    await waitForA4PaginationReady(root);
    const displayedPages = getDisplayedPreviewA4Pages(root);
    pages = preparedPreview === undefined
      ? mergeGeneratedSvgIntoA4Pages(displayedPages.filter((page) => page.html.trim().length > 0), options.pages)
      : displayedPages;
  } finally {
    preparedPreview?.dispose();
  }

  if (pages.length === 0) {
    return Promise.reject(new Error(t("表示中のA4プレビューページがありません。")));
  }

  return new Promise((resolve, reject) => {
    const iframe = document.createElement("iframe");
    iframe.setAttribute("aria-hidden", "true");
    iframe.tabIndex = -1;
    iframe.style.position = "fixed";
    iframe.style.left = "0";
    iframe.style.top = "0";
    iframe.style.width = "100vw";
    iframe.style.height = "100vh";
    iframe.style.border = "0";
    iframe.style.zIndex = "-1";
    iframe.style.opacity = "1";
    iframe.style.pointerEvents = "none";

    let isSettled = false;
    let loadTimeoutId: number | null = null;
    let printWindowCleanup: (() => void) | null = null;

    const cleanup = () => {
      if (loadTimeoutId !== null) {
        window.clearTimeout(loadTimeoutId);
      }

      printWindowCleanup?.();
      printWindowCleanup = null;
      iframe.onload = null;
      iframe.onerror = null;
      iframe.remove();
    };

    const finish = (callback: () => void) => {
      if (isSettled) {
        return;
      }

      isSettled = true;
      cleanup();
      callback();
    };

    iframe.onerror = () => {
      finish(() => reject(new Error(t("A4印刷画面の生成に失敗しました。"))));
    };

    iframe.onload = () => {
      const printWindow = iframe.contentWindow;

      if (printWindow === null) {
        finish(() => reject(new Error(t("A4印刷画面を開けませんでした。"))));
        return;
      }

      if (loadTimeoutId !== null) {
        window.clearTimeout(loadTimeoutId);
        loadTimeoutId = null;
      }

      const prepareAndPrint = async () => {
        try {
          printWindowCleanup = await runtimeOptions.preparePrintWindow?.(printWindow) ?? null;
          await printWindow.document.fonts?.ready;
          syncA4PageLayout(printWindow.document);
          if (runtimeOptions.printWindow !== undefined) {
            await runtimeOptions.printWindow(printWindow);
            finish(resolve);
            return;
          }
        } catch (error) {
          finish(() => reject(error instanceof Error ? error : new Error(t("A4印刷画面の準備に失敗しました。"))));
          return;
        }

        const finalizeSuccess = () => {
          printWindow.removeEventListener("afterprint", finalizeSuccess);
          finish(resolve);
        };

        printWindow.addEventListener("afterprint", finalizeSuccess, { once: true });

        try {
          printWindow.focus();
          printWindow.print();
        } catch (error) {
          printWindow.removeEventListener("afterprint", finalizeSuccess);
          finish(() => reject(error instanceof Error ? error : new Error(t("印刷に失敗しました。"))));
        }
      };

      void prepareAndPrint();
    };

    loadTimeoutId = window.setTimeout(() => {
      finish(() => reject(new Error(t("A4印刷画面の準備に時間がかかりすぎています。"))));
    }, PRINT_DOCUMENT_LOAD_TIMEOUT_MS);

    iframe.srcdoc = createA4PrintDocumentMarkup(options, pages);
    document.body.append(iframe);
  });
}

function createPrintDocumentMarkup(options: StandardPrintMarkdownDocumentOptions): string {
  const textStyle = getStandardPrintTextStyle(options.textStyle);
  const bodyMarkup = `<article class="preview-section__standard-content markdown-body"${createOptionalStyleAttribute(textStyle)}>${options.html}</article>`;

  return `<!doctype html>
<html ${createCurrentDocumentRootAttributes()}>
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(options.title)}</title>
    <style>${createStandardPrintDocumentStyle()}</style>
  </head>
  <body>
    ${bodyMarkup}
  </body>
</html>`;
}

let printDocumentInProgress = false;

export async function printMarkdownDocument(
  options: PrintMarkdownDocumentOptions,
  runtimeOptions: PrintMarkdownDocumentRuntimeOptions = {},
): Promise<void> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    throw new Error(t("この環境では印刷できません。"));
  }

  if (printDocumentInProgress) {
    throw new Error(t("印刷画面を閉じてから再度印刷してください。"));
  }

  printDocumentInProgress = true;
  try {
    if (options.displayMode === "a4") {
      await printA4MarkdownDocument(options, runtimeOptions);
    } else {
      await printStandardMarkdownDocument(options, runtimeOptions);
    }
  } finally {
    printDocumentInProgress = false;
  }
}

function printStandardMarkdownDocument(
  options: StandardPrintMarkdownDocumentOptions,
  runtimeOptions: PrintMarkdownDocumentRuntimeOptions,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const iframe = document.createElement("iframe");
    iframe.setAttribute("aria-hidden", "true");
    iframe.tabIndex = -1;
    iframe.style.position = "fixed";
    iframe.style.left = "0";
    iframe.style.top = "0";
    iframe.style.width = "100vw";
    iframe.style.height = "100vh";
    iframe.style.border = "0";
    iframe.style.zIndex = "-1";
    iframe.style.opacity = "1";
    iframe.style.pointerEvents = "none";

    let isSettled = false;
    let loadTimeoutId: number | null = null;
    let printWindowCleanup: (() => void) | null = null;

    const cleanup = () => {
      if (loadTimeoutId !== null) {
        window.clearTimeout(loadTimeoutId);
      }

      printWindowCleanup?.();
      printWindowCleanup = null;
      iframe.onload = null;
      iframe.onerror = null;
      iframe.remove();
    };

    const finish = (callback: () => void) => {
      if (isSettled) {
        return;
      }

      isSettled = true;
      cleanup();
      callback();
    };

    iframe.onerror = () => {
      finish(() => reject(new Error(t("印刷画面の生成に失敗しました。"))));
    };

    iframe.onload = () => {
      const printWindow = iframe.contentWindow;

      if (printWindow === null) {
        finish(() => reject(new Error(t("印刷画面を開けませんでした。"))));
        return;
      }

      if (loadTimeoutId !== null) {
        window.clearTimeout(loadTimeoutId);
        loadTimeoutId = null;
      }

      const prepareAndPrint = async () => {
        try {
          printWindowCleanup = await runtimeOptions.preparePrintWindow?.(printWindow) ?? null;
          await printWindow.document.fonts?.ready;
          const fitTables = () => fitPreviewTables(printWindow.document);
          fitTables();
          printWindow.addEventListener("beforeprint", fitTables, { once: true });
          if (runtimeOptions.printWindow !== undefined) {
            await runtimeOptions.printWindow(printWindow);
            finish(resolve);
            return;
          }
        } catch (error) {
          finish(() => reject(error instanceof Error ? error : new Error(t("印刷画面の準備に失敗しました。"))));
          return;
        }

        const finalizeSuccess = () => {
          printWindow.removeEventListener("afterprint", finalizeSuccess);
          finish(resolve);
        };

        printWindow.addEventListener("afterprint", finalizeSuccess, { once: true });

        try {
          printWindow.focus();
          printWindow.print();
        } catch (error) {
          printWindow.removeEventListener("afterprint", finalizeSuccess);
          finish(() => reject(error instanceof Error ? error : new Error(t("印刷に失敗しました。"))));
        }
      };

      void prepareAndPrint();
    };

    loadTimeoutId = window.setTimeout(() => {
      finish(() => reject(new Error(t("印刷画面の準備に時間がかかりすぎています。"))));
    }, PRINT_DOCUMENT_LOAD_TIMEOUT_MS);

    iframe.srcdoc = createPrintDocumentMarkup(options);
    document.body.append(iframe);
  });
}
