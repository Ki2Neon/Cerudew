import { StateEffect, type Extension } from "@codemirror/state";
import { EditorView, GutterMarker, ViewPlugin, gutter, type ViewUpdate } from "@codemirror/view";
import { getUiLanguage } from "../../../i18n";
import {
  collectCerudewScopeDisplayLines,
  type CerudewScopeDisplayDocument,
  type CerudewScopeDisplayScope,
} from "../core/collectCerudewScopeDisplayLines";

const SCOPE_MAX_GUTTER_WIDTH_PX = 68;
const SCOPE_GUTTER_RIGHT_PADDING_PX = 3;
const SCOPE_RAIL_STEP_PX = 4;
const SCOPE_RAIL_START_X_PX = 3;
const SCOPE_RAIL_WIDTH_PX = 8;
const SCOPE_MAX_VISIBLE_DEPTH_INDEX = 15;
const SCOPE_BAR_EDGE_INSET_PX = 6;
const SCOPE_BAR_MIN_HEIGHT_PX = 2;
const refreshCerudewScopeDisplay = StateEffect.define<void>();
const unnamedScope = { ja: "範囲", en: "Scope", zh: "范围", ko: "범위", vi: "Phạm vi" };

type CerudewScopeBarMeasure = {
  readonly className: string;
  readonly displayName: string;
  readonly height: number;
  readonly id: number;
  readonly left: number;
  readonly top: number;
};

type CerudewScopeOverlayMeasure = {
  readonly bars: readonly CerudewScopeBarMeasure[];
  readonly contentHeight: number;
  readonly gutter: HTMLElement | null;
  readonly gutterWidth: number;
};

const cerudewScopeDisplayPlugin = ViewPlugin.fromClass(class CerudewScopeDisplayPlugin {
  displayDocument: CerudewScopeDisplayDocument;
  gutterWidth: number;
  #timer: number | null = null;
  #revision = 0;
  #language = getUiLanguage();

  constructor(view: EditorView) {
    this.displayDocument = { lines: [], scopes: [] };
    this.gutterWidth = 0;
    this.#schedule(view, 0);
  }

  update(update: ViewUpdate): void {
    const language = getUiLanguage();
    if (language !== this.#language) {
      this.#language = language;
      this.#schedule(update.view, 0);
    } else if (update.docChanged) {
      this.#schedule(update.view, 250);
    }
  }

  destroy(): void {
    if (this.#timer !== null) {
      window.clearTimeout(this.#timer);
    }
  }

  #schedule(view: EditorView, delayMs: number): void {
    this.#revision += 1;
    const revision = this.#revision;
    if (this.#timer !== null) {
      window.clearTimeout(this.#timer);
    }
    this.#timer = window.setTimeout(() => {
      this.#timer = null;
      const displayDocument = collectCerudewScopeDisplayLines(view.state.doc.toString(), undefined, unnamedScope[this.#language]);
      if (revision !== this.#revision) {
        return;
      }
      this.displayDocument = displayDocument;
      this.gutterWidth = resolveDocumentGutterWidth(displayDocument.scopes);
      view.dispatch({ effects: refreshCerudewScopeDisplay.of(undefined) });
    }, delayMs);
  }
});

const cerudewScopeOverlayPlugin = ViewPlugin.fromClass(class CerudewScopeOverlayPlugin {
  readonly overlayElement: HTMLElement;
  readonly measureRequest = {
    key: this,
    read: (view: EditorView): CerudewScopeOverlayMeasure => measureCerudewScopeOverlay(view),
    write: (measure: CerudewScopeOverlayMeasure): void => {
      this.render(measure);
    },
  };

  constructor(view: EditorView) {
    this.overlayElement = document.createElement("div");
    this.overlayElement.className = "cerudew-scope-overlay";
    this.overlayElement.setAttribute("aria-hidden", "true");
    view.requestMeasure(this.measureRequest);
  }

  update(update: ViewUpdate): void {
    if (
      update.docChanged
      || update.geometryChanged
      || update.viewportChanged
      || update.transactions.some((transaction) => (
        transaction.effects.some((effect) => effect.is(refreshCerudewScopeDisplay))
      ))
    ) {
      update.view.requestMeasure(this.measureRequest);
    }
  }

  destroy(): void {
    this.overlayElement.remove();
  }

  render(measure: CerudewScopeOverlayMeasure): void {
    if (measure.gutter === null || measure.gutterWidth <= 0 || measure.bars.length === 0) {
      this.overlayElement.remove();
      this.overlayElement.replaceChildren();
      return;
    }

    if (this.overlayElement.parentElement !== measure.gutter) {
      measure.gutter.appendChild(this.overlayElement);
    }

    this.overlayElement.style.height = `${measure.contentHeight}px`;
    this.overlayElement.style.width = `${measure.gutterWidth}px`;
    this.overlayElement.replaceChildren(...measure.bars.map(createScopeBarElement));
  }
});

const cerudewScopeGutter = gutter({
  class: "cerudew-scope-gutter",
  initialSpacer(view) {
    const plugin = view.plugin(cerudewScopeDisplayPlugin);

    return new CerudewScopeGutterSpacer(plugin?.gutterWidth ?? 0);
  },
  updateSpacer(spacer, update) {
    const plugin = update.view.plugin(cerudewScopeDisplayPlugin);
    const gutterWidth = plugin?.gutterWidth ?? 0;

    if (spacer instanceof CerudewScopeGutterSpacer && spacer.matchesWidth(gutterWidth)) {
      return spacer;
    }

    return new CerudewScopeGutterSpacer(gutterWidth);
  },
});

const cerudewScopeDisplayTheme = EditorView.baseTheme({
  "&": {
    "--cerudew-scope-line-tone-0": "oklch(70% 0.22 245)",
    "--cerudew-scope-line-tone-1": "oklch(72% 0.23 38)",
    "--cerudew-scope-line-tone-2": "oklch(72% 0.20 205)",
    "--cerudew-scope-line-tone-3": "oklch(70% 0.23 355)",
    "--cerudew-scope-line-tone-4": "oklch(69% 0.21 275)",
    "--cerudew-scope-line-tone-5": "oklch(78% 0.20 78)",
    "--cerudew-scope-line-tone-6": "oklch(71% 0.19 185)",
    "--cerudew-scope-line-tone-7": "oklch(71% 0.23 22)",
    "--cerudew-scope-line-tone-8": "oklch(71% 0.21 225)",
    "--cerudew-scope-line-tone-9": "oklch(75% 0.22 55)",
    "--cerudew-scope-line-tone-10": "oklch(68% 0.20 260)",
    "--cerudew-scope-line-tone-11": "oklch(71% 0.22 340)",
    "--cerudew-scope-line-tone-12": "oklch(73% 0.18 195)",
    "--cerudew-scope-line-tone-13": "oklch(74% 0.23 32)",
    "--cerudew-scope-line-tone-14": "oklch(70% 0.20 235)",
    "--cerudew-scope-line-tone-15": "oklch(77% 0.19 88)",
  },
  ".cerudew-scope-gutter": {
    background: "transparent",
    borderRight: "0",
    minWidth: "0",
    overflow: "hidden",
    position: "relative",
    width: "auto",
  },
  ".cerudew-scope-gutter .cm-gutterElement": {
    minWidth: "0",
    overflow: "hidden",
    padding: "0",
    width: "auto",
  },
  ".cerudew-scope-overlay": {
    left: "0",
    overflow: "hidden",
    pointerEvents: "none",
    position: "absolute",
    top: "0",
    zIndex: "1",
  },
  ".cerudew-scope-bar": {
    backgroundColor: "currentColor",
    borderRadius: "2px",
    pointerEvents: "none",
    position: "absolute",
    width: `${SCOPE_RAIL_WIDTH_PX}px`,
  },
  ".cerudew-scope-gutter-spacer": {
    display: "block",
    height: "1px",
    overflow: "hidden",
  },
  ".cerudew-scope-bar-tone-0": {
    color: "var(--cerudew-scope-line-tone-0)",
  },
  ".cerudew-scope-bar-tone-1": {
    color: "var(--cerudew-scope-line-tone-1)",
  },
  ".cerudew-scope-bar-tone-2": {
    color: "var(--cerudew-scope-line-tone-2)",
  },
  ".cerudew-scope-bar-tone-3": {
    color: "var(--cerudew-scope-line-tone-3)",
  },
  ".cerudew-scope-bar-tone-4": {
    color: "var(--cerudew-scope-line-tone-4)",
  },
  ".cerudew-scope-bar-tone-5": {
    color: "var(--cerudew-scope-line-tone-5)",
  },
  ".cerudew-scope-bar-tone-6": {
    color: "var(--cerudew-scope-line-tone-6)",
  },
  ".cerudew-scope-bar-tone-7": {
    color: "var(--cerudew-scope-line-tone-7)",
  },
  ".cerudew-scope-bar-tone-8": {
    color: "var(--cerudew-scope-line-tone-8)",
  },
  ".cerudew-scope-bar-tone-9": {
    color: "var(--cerudew-scope-line-tone-9)",
  },
  ".cerudew-scope-bar-tone-10": {
    color: "var(--cerudew-scope-line-tone-10)",
  },
  ".cerudew-scope-bar-tone-11": {
    color: "var(--cerudew-scope-line-tone-11)",
  },
  ".cerudew-scope-bar-tone-12": {
    color: "var(--cerudew-scope-line-tone-12)",
  },
  ".cerudew-scope-bar-tone-13": {
    color: "var(--cerudew-scope-line-tone-13)",
  },
  ".cerudew-scope-bar-tone-14": {
    color: "var(--cerudew-scope-line-tone-14)",
  },
  ".cerudew-scope-bar-tone-15": {
    color: "var(--cerudew-scope-line-tone-15)",
  },
});

export function createCodeMirrorCerudewScopeDisplayExtension(): Extension {
  return [
    cerudewScopeDisplayPlugin,
    cerudewScopeGutter,
    cerudewScopeOverlayPlugin,
    cerudewScopeDisplayTheme,
  ];
}

class CerudewScopeGutterSpacer extends GutterMarker {
  readonly #gutterWidth: number;

  constructor(gutterWidth: number) {
    super();
    this.#gutterWidth = gutterWidth;
  }

  eq(other: GutterMarker): boolean {
    return other instanceof CerudewScopeGutterSpacer && other.#gutterWidth === this.#gutterWidth;
  }

  matchesWidth(gutterWidth: number): boolean {
    return this.#gutterWidth === gutterWidth;
  }

  toDOM(): HTMLElement {
    const spacer = document.createElement("div");

    spacer.className = "cerudew-scope-gutter-spacer";
    spacer.setAttribute("aria-hidden", "true");
    spacer.style.minWidth = `${this.#gutterWidth}px`;
    spacer.style.width = `${this.#gutterWidth}px`;

    return spacer;
  }
}

function measureCerudewScopeOverlay(view: EditorView): CerudewScopeOverlayMeasure {
  const displayPlugin = view.plugin(cerudewScopeDisplayPlugin);
  const gutterElement = view.scrollDOM.querySelector<HTMLElement>(".cerudew-scope-gutter");
  const gutterWidth = displayPlugin?.gutterWidth ?? 0;

  if (displayPlugin === null || gutterElement === null || gutterWidth <= 0) {
    return {
      bars: [],
      contentHeight: 0,
      gutter: gutterElement,
      gutterWidth,
    };
  }

  return {
    bars: displayPlugin.displayDocument.scopes
      .map((scope) => measureScopeBar(view, scope))
      .filter((bar): bar is CerudewScopeBarMeasure => bar !== null),
    contentHeight: view.contentHeight / view.scaleY,
    gutter: gutterElement,
    gutterWidth,
  };
}

function measureScopeBar(view: EditorView, scope: CerudewScopeDisplayScope): CerudewScopeBarMeasure | null {
  if (view.state.doc.lines === 0) {
    return null;
  }

  const startLineNumber = clampLineNumber(scope.startLineNumber, view.state.doc.lines);
  const endLineNumber = clampLineNumber(scope.endLineNumber, view.state.doc.lines);
  const startLine = view.state.doc.line(startLineNumber);
  const endLine = view.state.doc.line(endLineNumber);
  const startBlock = view.lineBlockAt(startLine.from);
  const endBlock = view.lineBlockAt(endLine.from);
  const top = (startBlock.top + view.documentPadding.top) / view.scaleY + SCOPE_BAR_EDGE_INSET_PX;
  const bottom = (endBlock.bottom + view.documentPadding.top) / view.scaleY - SCOPE_BAR_EDGE_INSET_PX;
  const visibleDepthIndex = Math.min(scope.depthIndex, SCOPE_MAX_VISIBLE_DEPTH_INDEX);

  return {
    className: `cerudew-scope-bar cerudew-scope-bar-${scope.paletteKey}`,
    displayName: scope.displayName,
    height: Math.max(SCOPE_BAR_MIN_HEIGHT_PX, bottom - top),
    id: scope.id,
    left: SCOPE_RAIL_START_X_PX + visibleDepthIndex * SCOPE_RAIL_STEP_PX,
    top,
  };
}

function createScopeBarElement(bar: CerudewScopeBarMeasure): HTMLElement {
  const element = document.createElement("span");

  element.className = bar.className;
  element.style.height = `${bar.height}px`;
  element.style.left = `${bar.left}px`;
  element.style.top = `${bar.top}px`;
  element.title = bar.displayName;

  return element;
}

function resolveDocumentGutterWidth(scopes: readonly CerudewScopeDisplayScope[]): number {
  let maximumVisibleDepthIndex = -1;

  for (const scope of scopes) {
    maximumVisibleDepthIndex = Math.max(
      maximumVisibleDepthIndex,
      Math.min(scope.depthIndex, SCOPE_MAX_VISIBLE_DEPTH_INDEX),
    );
  }

  if (maximumVisibleDepthIndex < 0) {
    return 0;
  }

  const rawWidth = SCOPE_RAIL_START_X_PX
    + maximumVisibleDepthIndex * SCOPE_RAIL_STEP_PX
    + SCOPE_RAIL_WIDTH_PX
    + SCOPE_GUTTER_RIGHT_PADDING_PX;

  return Math.min(SCOPE_MAX_GUTTER_WIDTH_PX, rawWidth);
}

function clampLineNumber(value: number, maximumLineNumber: number): number {
  return Math.min(maximumLineNumber, Math.max(1, value));
}
