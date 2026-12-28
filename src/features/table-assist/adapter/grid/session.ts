import { Transaction, type EditorState } from "@codemirror/state";
import type { EditorView, ViewUpdate } from "@codemirror/view";
import type { GridAction, GridFile, GridResult, GridTransform } from "../../../../contracts/generated";
import { isCerudewWebInitialized } from "../../../../wasm/cerudewWeb";
import { calculate, gridModule } from "./api";
import { label, warning } from "./labels";
import type { Panels } from "./panels";
import { gridEdit, gridState, tableSource, type GridMutation, type TableEntry } from "./state";

type History = InstanceType<ReturnType<typeof gridModule>["WebGridHistory"]>;
const lookup = (state: EditorState, id: number) => state.field(gridState).entries.find(e => e.id === id);

/** The editor holds a speculative copy. All transformations and undo decisions
 * come from Rust. A history transition is acknowledged only after dispatch. */
export class GridSession {
  private history?: History;
  private previous?: { id: number; stamp: number; end: number };
  private queued = new Map<number, string>();
  private timer?: number;
  private pending = new Set<Promise<boolean>>();
  private destroyed = false;
  files: GridFile[] = [];
  transforms: GridTransform[] = [];

  constructor(readonly view: EditorView, private panels: Panels) {}

  get layout() { return this.view.state.field(gridState); }
  get entries() { return this.layout.entries; }
  entry(id: number) { return lookup(this.view.state, id); }
  index(id: number) { return this.entries.findIndex(e => e.id === id); }
  available(id: number, redo: boolean) { return this.history?.available(id, redo) ?? false; }
  destroy() {
    this.destroyed = true;
    clearTimeout(this.timer);
    this.history?.free();
    this.history = undefined;
  }
  update(update: ViewUpdate) {
    for (const tr of update.transactions) {
      if (!tr.docChanged) continue;
      const edit = tr.annotation(gridEdit);
      if (this.history && (tr.annotation(Transaction.remote) || edit?.external)) {
        for (const prev of tr.startState.field(gridState).entries) {
          const next = lookup(tr.state, prev.id);
          if (!next || prev.data === next.data) continue;
          if (!prev.data.named && next.data.named) this.history.assigned_name(prev.id, next.data.name);
          this.history.external(prev.id, tableSource(tr.startState, prev), tableSource(tr.state, next));
        }
      }
      if (!edit || edit.playback) {
        this.previous = undefined;
        continue;
      }
      if (edit.automatic) {
        // A result or a metadata insertion can move ongoing typing without
        // breaking its undo group. Map the prior caret just like CodeMirror.
        if (this.previous) this.previous.end = tr.changes.mapPos(this.previous.end);
        continue;
      }
      if (!isCerudewWebInitialized()) continue;
      const a = lookup(tr.startState, edit.owner);
      const b = lookup(tr.state, edit.owner);
      if (!a || !b) continue;
      const before = tableSource(tr.startState, a);
      const after = tableSource(tr.state, b);
      const previous = this.previous;
      const stamp = tr.annotation(Transaction.time) ?? Date.now();
      const typing = tr.isUserEvent("input.type") || tr.isUserEvent("delete");
      const join = !!(typing && previous?.id === a.id && previous.end === tr.startState.selection.main.head && stamp - previous.stamp < 600);
      this.previous = typing ? { id: a.id, stamp, end: tr.newSelection.main.head } : undefined;
      this.history ??= new (gridModule().WebGridHistory)();
      this.history.record(a.id, before, after, join);
      if (!tr.isUserEvent("input.grid")) {
        if (!this.queued.has(b.id)) this.queued.set(b.id, before);
      }
    }
    if (this.queued.size && (update.docChanged || update.selectionSet)) this.schedule();
  }
  private schedule() {
    // Do not restart the interval on each keystroke. Continuous input must
    // still publish intermediate results, including formula errors.
    if (this.timer !== undefined) return;
    this.timer = window.setTimeout(() => this.flush(true), 100);
  }
  flush(automatic = false) {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.destroyed || !this.queued.size) return;
    if (this.view.composing) { this.schedule(); return; }
    const queue = this.queued;
    this.queued = new Map();
    for (const [id, before] of queue) {
      const table = this.index(id);
      if (table < 0) continue;
      const { historyFrom, from } = this.entries[table].data;
      const head = this.view.state.selection.main.head;
      // Keep an unfinished table_name: or table_calc: editable. In particular
      // never insert a default into the parameter currently being completed.
      if (automatic && historyFrom <= head && head < from) {
        this.queued.set(id, before);
        continue;
      }
      const task = this.run(id, { kind: "source", table, before, mode: null }, true);
      this.pending.add(task);
      const done = () => { this.pending.delete(task); };
      void task.then(done, done);
    }
  }
  async settle() {
    this.flush();
    const accepted = await Promise.all(this.pending);
    return !this.destroyed && !this.queued.size && accepted.every(Boolean);
  }
  private dispatch(result: GridResult, mutation: GridMutation, selection?: number) {
    if (this.destroyed || this.view.state.readOnly) return false;
    const { patches, warnings, transforms } = result;
    if (!mutation.playback) {
      for (const tr of transforms) tr.operation ??= crypto.randomUUID();
    }
    if (warnings.length) this.panels.toast([...new Set(warnings.map(warning))].join("\n"));
    const start = this.view.state;
    if (patches.length) {
      this.view.dispatch({
        changes: patches,
        ...(selection === undefined ? {} : { selection: { anchor: selection } }),
        userEvent: "input.grid",
        annotations: [gridEdit.of(mutation), Transaction.addToHistory.of(false)],
      });
      if (this.view.state.doc === start.doc) return false;
    }
    if (!mutation.playback && this.history && (patches.length || transforms.length)) {
      const ids = start.field(gridState).entries.map(e => e.id);
      for (const e of this.entries) {
        const prev = lookup(start, e.id);
        if (prev && !prev.data.named && e.data.named && e.id !== mutation.owner) {
          this.history.assigned_name(e.id, e.data.name);
        }
      }
      const current = this.entry(mutation.owner);
      if (mutation.automatic && current) this.history.amend(current.id, tableSource(this.view.state, current));
      if (transforms.length) this.history.structural(mutation.owner, JSON.stringify(ids), start.doc.toString(), JSON.stringify(transforms));
    }
    this.transforms.push(...transforms);
    return true;
  }
  derived(patches: GridResult["patches"]) {
    return this.dispatch({ patches, warnings: [], transforms: [], affected: [] }, { owner: 0, automatic: true, external: true });
  }
  replay(entry: TableEntry, redo: boolean) {
    this.flush();
    const current = this.entry(entry.id);
    if (!current || !this.history) return;
    try {
      const result = JSON.parse(this.history.replay(entry.id, redo, this.view.state.doc.toString(),
        JSON.stringify(this.entries.map(e => e.id)), JSON.stringify(this.files))) as GridResult | null;
      if (!result) return;
      const accepted = this.dispatch(result, { owner: entry.id, playback: true });
      if (!accepted) return;
      this.history.accept(entry.id, redo);
      if (!entry.inline) this.view.focus();
    } catch (error) { this.panels.toast(warning(error)); }
  }
  async run(id: number, action: GridAction, automatic = false): Promise<boolean> {
    if (this.destroyed || this.view.state.readOnly || !isCerudewWebInitialized()) return false;
    if (!automatic) this.flush();
    const start = this.view.state.doc;
    let result: GridResult;
    try {
      result = calculate(start.toString(), action, this.files);
      if (action.kind === "mode" && result.affected.length) {
        if (!await this.panels.confirm(label("式の結果が変わるセル"), result.affected.join("\n"))) return false;
      }
    } catch (error) {
      if (String(error) === "confirm_overwrite" && (action.kind === "move" || action.kind === "fill")) {
        if (!await this.panels.confirm(label("上書きする？"))) return false;
        if (start === this.view.state.doc) return this.run(id, { ...action, force: true });
      } else {
        this.panels.toast(warning(error));
        return false;
      }
      this.panels.toast(warning("history_conflict"));
      return false;
    }
    if (start !== this.view.state.doc) { this.panels.toast(warning("history_conflict")); return false; }
    return this.dispatch(result, { owner: action.kind === "recalculate" ? 0 : id, automatic });
  }
}
