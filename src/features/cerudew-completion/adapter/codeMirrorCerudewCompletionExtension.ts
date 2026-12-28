import {
  acceptCompletion, autocompletion, closeCompletion, completionKeymap, completionStatus,
  hasNextSnippetField, hasPrevSnippetField, pickedCompletion, startCompletion,
} from "@codemirror/autocomplete";
import { Prec, Transaction, type EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap, tooltips, ViewPlugin, type Rect, type ViewUpdate } from "@codemirror/view";
import { cerudewDirectiveAt } from "../../../domain/cerudewScopeSyntax";
import { codeContext } from "../../code/regions";
import { canReopenCode, completeCode } from "../../code/completion";
import { gridEdit } from "../../table-assist/adapter/grid/state";
import { detectCerudewCompletionContext } from "../core/detectCerudewCompletionContext";
import {
  completionMarkdown, sourceFormulaAt, variableInput, createCodeMirrorCerudewCompletionSource, type CodeMirrorCerudewCompletionSourceOptions,
} from "./codeMirrorCerudewCompletionSource";

const CARET_IDLE_MS = 200;
const EDIT_IDLE_MS = 100;
// CodeMirror 6 starts an explicit query 50 ms after startCompletion.
// Include that interval in the caret and backspace debounce budgets.
const EXPLICIT_QUERY_DELAY_MS = 50;

// The language field of a Markdown fence snippet accepts regular completions.
// Leave other snippet fields in charge of their own keyboard navigation.
function snippetBlocksCompletion(state: EditorState) {
  return (hasNextSnippetField(state) || hasPrevSnippetField(state))
    && codeContext(state, state.selection.main.head)?.part !== "info";
}

function insideCerudew(view: EditorView) {
  const { doc, selection } = view.state;
  return !codeContext(view.state, selection.main.head) && (sourceFormulaAt(view.state, selection.main.head) !== null
    || cerudewDirectiveAt(completionMarkdown(doc), selection.main.head) !== null);
}

/** Keep the candidate list in the editor column, including in split view. */
function tooltipSpace(view: EditorView): Rect {
  const pane = view.dom.getBoundingClientRect();
  const root = view.dom.ownerDocument.documentElement;
  return {
    left: Math.max(0, pane.left), right: Math.min(root.clientWidth, pane.right),
    top: 0, bottom: root.clientHeight,
  };
}

/** CodeMirror's narrow fallback anchors to one option and covers its neighbors.
 * Anchor to the entire list and give up the explanation first if space runs out. */
function positionInfo(view: EditorView, list: Rect, option: Rect, info: Rect, space: Rect) {
  const { scaleX, scaleY } = view;
  const pane = view.dom.getBoundingClientRect();
  const top = Math.max(space.top, pane.top);
  const bottom = Math.min(space.bottom, pane.bottom);
  const gap = 4;
  const right = space.right - list.right - gap;
  const left = list.left - space.left - gap;
  const minWidth = Math.min(180 * scaleX, info.right - info.left);
  const minHeight = view.defaultLineHeight * scaleY + 10;
  if (Math.max(right, left) >= minWidth && bottom - top >= minHeight) {
    const side = right >= minWidth ? "left" : "right";
    const width = Math.min(400, (side === "left" ? right : left) / scaleX);
    const y = Math.max(top, Math.min(option.top, bottom - (info.bottom - info.top)));
    return { style: `${side}:calc(100% + ${gap}px);top:${(y - list.top) / scaleY}px;max-width:${width}px;max-height:${(bottom - y) / scaleY}px` };
  }
  const below = bottom - list.bottom - gap;
  const above = list.top - top - gap;
  if (Math.max(below, above) < minHeight) return { style: "visibility:hidden" };
  const side = below >= minHeight ? "top" : "bottom";
  const height = (side === "top" ? below : above) / scaleY;
  return { style: `left:0;${side}:calc(100% + ${gap}px);max-width:100%;max-height:${height}px` };
}

const completionTheme = EditorView.theme({
  "&": { containerType: "inline-size" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": {
    minWidth: "min(250px, 95vw, 100cqi - 4px)",
    maxWidth: "min(700px, 95vw, 100cqi - 4px)",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": { overflow: "hidden", textOverflow: "ellipsis" },
  ".cm-tooltip.cm-completionInfo": { overflowWrap: "anywhere", overflowY: "auto" },
});

/** Inspect the pre-edit cursor only when beginning a typing session. A new
 * key in the gap following an existing value is independent of that value. */
function startsFreshInput(state: EditorState): boolean {
  const { main } = state.selection;
  if (!main.empty) return false;
  const context = detectCerudewCompletionContext({ markdown: completionMarkdown(state.doc), cursorOffset: main.head });
  return !context.active || (context.mode === "directive-start" && context.replaceRange.start === context.replaceRange.end);
}

/** Existing calculation values and formula names are editable in place.
 * Keep the normal opt-in rule for revisiting other parameters. */
function editingCalculation(state: EditorState): boolean {
  const { main } = state.selection;
  if (!main.empty) return false;
  if (sourceFormulaAt(state, main.head)) return true;
  const context = detectCerudewCompletionContext({ markdown: completionMarkdown(state.doc), cursorOffset: main.head });
  return context.mode === "parameter-value" && context.currentParamName === "table_calc";
}

/** Typing and explicit requests own a session until the caret moves or focus
 * leaves the editor. Native CodeMirror typing, deletion and IME share this gate. */
class CerudewCompletionIntent {
  private timer: number | null = null;
  private composing = false;
  private dismissed = false;
  private destroyed = false;
  typing = false;

  automatic = false;
  cerudewInput = false;

  constructor(private readonly view: EditorView) {}

  get blocked() {
    const { selection, readOnly } = this.view.state;
    return this.destroyed || this.dismissed || this.composing || this.view.composing || readOnly
      || selection.ranges.length !== 1 || !selection.main.empty;
  }

  private cancel() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(typing: boolean) {
    this.cancel();
    this.dismissed = false;

    this.typing = typing;
    this.automatic = true;
    if (this.blocked) return;
    this.timer = window.setTimeout(() => {
      this.timer = null;
      const { view } = this;
      if (this.blocked || !view.hasFocus || completionStatus(view.state) !== null
          || snippetBlocksCompletion(view.state)
          || (!(this.cerudewInput && typing && (insideCerudew(view) || variableInput(view.state.doc, view.state.selection.main.head)))
            && !canReopenCode(view.state, view.state.selection.main.head, typing))) return;
      startCompletion(view);
    }, (typing ? EDIT_IDLE_MS : CARET_IDLE_MS) - EXPLICIT_QUERY_DELAY_MS);
  }

  update(update: ViewUpdate) {
    if (!update.view.hasFocus) {
      this.cancel();
      this.cerudewInput = false;

      return;
    }
    if (update.docChanged) {
      // Recalculation changes cached values, not the user's typing session.
      // CodeMirror maps untouched lists itself. Restore one only if an
      // automatic patch reset a live query, never after an explicit Escape.
      if (update.transactions.every(tr => !tr.docChanged ||
          (tr.isUserEvent("input.grid") && tr.annotation(gridEdit)?.automatic))) {
        if (completionStatus(update.startState) && !completionStatus(update.state)) {
          const { doc, selection } = update.state;
          queueMicrotask(() => {
            const { view } = this;
            if (!this.blocked && view.hasFocus && view.state.doc === doc && view.state.selection.eq(selection)
                && !completionStatus(view.state)) startCompletion(view);
          });
        }
        return;
      }
      this.cancel();

      this.dismissed = false;
      this.automatic = false;
      const local = update.transactions.filter(tr => !tr.annotation(Transaction.remote));
      const input = local.some(tr => tr.isUserEvent("input.type"));
      const deletion = local.some(tr => tr.isUserEvent("delete"));
      this.typing = input || deletion;
      this.cerudewInput = local.some(tr => tr.annotation(pickedCompletion))
        || (this.typing && (this.cerudewInput || (input && startsFreshInput(update.startState)) || editingCalculation(update.state)));
      // CodeMirror re-queries typing natively, but does not always re-query
      // delete/backspace when the previous token had no matching result.
      if (deletion) this.schedule(true);
    } else if (update.selectionSet && !update.state.selection.eq(update.startState.selection)) {
      this.move();
    }
  }

  private move() {
    this.cancel();
    this.cerudewInput = false;
    this.typing = this.automatic = this.dismissed = false;
    const { state } = this.view;
    if (canReopenCode(state, state.selection.main.head, false)) this.schedule(false);
  }

  click() {
    // A second click at exactly the same position has no selection change.
    if (this.composing || this.view.composing) return;
    this.move();
    if (insideCerudew(this.view)) closeCompletion(this.view);
  }

  request() {
    this.cancel();
    this.dismissed = false;

    this.typing = false;
    this.automatic = false;
    if (this.blocked) return false;
    this.cerudewInput = true;
    return startCompletion(this.view);
  }

  dismiss() {
    const waiting = this.timer !== null;
    this.cancel();
    this.dismissed = true;

    return closeCompletion(this.view) || (waiting && insideCerudew(this.view));
  }

  startComposition() {
    this.composing = true;
    this.cancel();
    queueMicrotask(() => {
      if (!this.destroyed && this.composing) closeCompletion(this.view);
    });
  }

  endComposition() {
    this.composing = false;
    // Browsers differ in whether the final edit arrives before compositionend.
    queueMicrotask(() => {
      if (!this.destroyed) this.schedule(true);
    });
  }

  destroy() {
    this.destroyed = true;
    this.cancel();
  }
}

const intentPlugin = ViewPlugin.fromClass(CerudewCompletionIntent, {
  eventObservers: {
    click() { this.click(); },
    compositionstart() { this.startComposition(); },
    compositionend() { this.endComposition(); },
  },
});

export function requestCerudewCompletion(view: EditorView): boolean {
  return view.plugin(intentPlugin)?.request() ?? startCompletion(view);
}

type CompletionOptions = CodeMirrorCerudewCompletionSourceOptions & {
  managedShortcuts?: boolean;
  completionAcceptKey?: "tab" | "enter";
  onOtherKey?: (view: EditorView, key: "Tab" | "Enter") => boolean;
};

function completionKeys(options: CompletionOptions) {
  const accept = options.completionAcceptKey === "tab" ? "Tab" : "Enter";
  const other = accept === "Enter" ? "Tab" : "Enter";
  return Prec.highest(keymap.of([
    ...completionKeymap.filter(binding => binding.key !== "Enter"
      && (!options.managedShortcuts || binding.run !== startCompletion)).map(binding => {
      if (binding.run === startCompletion) return { ...binding, run: requestCerudewCompletion };
      if (binding.key === "Escape") return {
        ...binding, run: (view: EditorView) => view.plugin(intentPlugin)?.dismiss() ?? false,
      };
      return binding;
    }),
    { key: accept, run: view => !view.compositionStarted && acceptCompletion(view) },
    { key: other, run(view) {
      if (view.compositionStarted || !completionStatus(view.state)) return false;
      closeCompletion(view);
      return options.onOtherKey?.(view, other) ?? false;
    } },
  ]));
}

export function createCodeMirrorCerudewCompletionExtension(
  options: CompletionOptions = {},
): Extension {
  const source = createCodeMirrorCerudewCompletionSource(options);
  return [
    intentPlugin,
    tooltips({ tooltipSpace }),
    completionTheme,
    autocompletion({
      positionInfo,
      defaultKeymap: false,
      interactionDelay: 0,
      activateOnTyping: true,
      activateOnTypingDelay: EDIT_IDLE_MS,
      override: [async context => {
        const intent = context.view?.plugin(intentPlugin);
        const blocked = () => intent?.blocked || context.view?.hasFocus === false;
        if (blocked()) return null;
        const region = codeContext(context.state, context.pos);
        if (!region && intent && !intent.cerudewInput && !context.explicit && !variableInput(context.state.doc, context.pos)) return null;
        const explicit = context.explicit && !intent?.typing && (!region || !intent?.automatic);
        if (region && !explicit && snippetBlocksCompletion(context.state)) return null;
        const result = region ? await completeCode(context, region, explicit) : await source(context, explicit);
        // A font or path lookup can finish after focus left this editor.
        return blocked() ? null : result;
      }],
    }),
    completionKeys(options),
  ];
}
