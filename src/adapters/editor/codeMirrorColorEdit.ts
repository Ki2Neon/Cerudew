import { closeCompletion } from "@codemirror/autocomplete";
import { isolateHistory } from "@codemirror/commands";
import { Annotation, EditorState, Facet, Transaction, type Text } from "@codemirror/state";
import { EditorView, WidgetType } from "@codemirror/view";
import type { ColorIntent, ColorRange, ColorView } from "../../domain/editorColor";
import { t } from "../../i18n";
import { editColorsWithWasmSync, openColorEdit } from "../../wasm/cerudewWeb";

export const colorEdit = Annotation.define<ColorRange>();
const editing = Facet.define<InlineColorEditing>();

type Active = {
  readonly view: EditorView;
  readonly handle: NonNullable<ReturnType<typeof openColorEdit>>;
  readonly from: number;
  readonly time: number;
  doc: Text;
  changed: boolean;
};

export class InlineColorEditing {
  private active: Active | null = null;
  private snapshot: { before: string; color: ColorView } | null = null;
  private listeners = new Set<() => void>();
  private locked = false;

  readonly getSnapshot = () => this.snapshot;
  readonly subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => { this.listeners.delete(notify); };
  };

  private publish(value: typeof this.snapshot) {
    this.snapshot = value;
    for (const notify of this.listeners) notify();
  }

  readonly extension = [
    editing.of(this),
    EditorState.transactionExtender.of(tr => {
      if (this.active?.changed && tr.docChanged && !tr.annotation(colorEdit)) {
        return { annotations: isolateHistory.of("before") };
      }
      return null;
    }),
    EditorView.updateListener.of(update => {
      if (!this.active || this.active.view !== update.view) return;
      if (update.state.readOnly || update.transactions.some(tr =>
        !tr.annotation(colorEdit) && (tr.docChanged || tr.selection || tr.annotation(Transaction.remote)))) {
        this.release();
      }
    }),
    EditorView.domEventObservers({ compositionstart: () => this.close() }),
  ];

  lock(locked: boolean) {
    this.locked = locked;
    if (locked) this.close();
  }

  open(view: EditorView, element: HTMLElement, source: string) {
    if (this.locked || view.state.readOnly || view.compositionStarted || !view.dom.contains(element)) return;
    const from = view.posAtDOM(element);
    // Decorations may still be mapped from a previous large-buffer revision.
    if (view.state.sliceDoc(from, from + source.length) !== source ||
        !editColorsWithWasmSync(view.state.doc.toString()).some(([a,b]) => a === from && b === from + source.length)) return;
    const handle = openColorEdit(source);
    if (!handle) return;
    this.close();
    closeCompletion(view);
    this.active = { view, handle, from, time: Date.now(), doc: view.state.doc, changed: false };
    this.publish({ before: handle.initial.css, color: handle.initial });
  }

  anchor() {
    const active = this.active;
    return active?.view.coordsAtPos(active.from, 1) ?? null;
  }

  apply(input: ColorIntent): boolean {
    const active = this.active;
    const snapshot = this.snapshot;
    if (!active || !snapshot) return false;
    const { view, from } = active;
    const to = from + snapshot.color.source.length;
    if (view.state.doc !== active.doc || this.locked || view.state.readOnly || view.compositionStarted
      || view.state.sliceDoc(from, to) !== snapshot.color.source) {
      this.close();
      return false;
    }
    const color = active.handle.apply(input);
    if (!color) return false;
    if (color.source !== snapshot.color.source) {
      // An open picker is one gesture. Give adjacent replacements its start
      // time, even after a pause, and isolate both edges from ordinary typing.
      view.dispatch({
        changes: { from, to, insert: color.source },
        userEvent: "input.type.color",
        annotations: [
          colorEdit.of([from, from + color.source.length, color.css]),
          Transaction.time.of(active.time),
          ...(!active.changed ? [isolateHistory.of("before")] : []),
        ],
      });
      if (this.active !== active || view.state.doc === active.doc) {
        this.close();
        return false;
      }
      active.doc = view.state.doc;
      active.changed = true;
    }
    this.publish({ before: snapshot.before, color });
    return true;
  }

  private release() {
    this.active?.handle.dispose();
    this.active = null;
    this.publish(null);
  }

  close(refocus = false) {
    const active = this.active;
    if (!active) return;
    this.release();
    if (active.changed) active.view.dispatch({ annotations: isolateHistory.of("after") });
    if (refocus) active.view.focus();
  }
}

export class ColorSwatch extends WidgetType {
  constructor(private readonly css: string, private readonly source: string) {
    super();
  }

  eq(other: ColorSwatch) {
    return this.css === other.css && this.source === other.source;
  }

  toDOM(view: EditorView) {
    const button = view.dom.ownerDocument.createElement("button");
    button.type = "button";
    button.className = "cm-cerudew-swatch";
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-label", t("色を選択") + " " + this.css);
    button.title = this.css;
    button.style.backgroundColor = this.css;
    button.style.setProperty("--swatch", this.css);
    button.addEventListener("mousedown", event => event.preventDefault());
    button.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      view.state.facet(editing)[0]?.open(view, button, this.source);
    });
    return button;
  }
}
