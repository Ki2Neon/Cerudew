import { Annotation, EditorSelection, EditorState, Facet, StateEffect, StateField, Transaction, type Extension, type Range, type Text } from "@codemirror/state";
import { invertedEffects } from "@codemirror/commands";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import type { GridTable } from "../../../../contracts/generated";
import type { TableCalc } from "../../../../domain/editorPreferences";
import { projection } from "./api";
import { SourceWidget, TableWidget, type TableViewport } from "./widget";

export type GridConfig = { enabled: boolean; path: string | null; session?: string | null; language: string; defaultTableCalc?: TableCalc };
export const gridConfig = Facet.define<GridConfig, GridConfig>({
  combine: values => values[0] ?? { enabled: false, path: null, language: "" },
});
export type TableEntry = {
  id: number; data: GridTable; inline: boolean; viewport: TableViewport;
  /** Cells use UTF-16 offsets from the last projection. Map a whole table
   * after a prose edit without walking or allocating its rows again. */
  shift: number;
};
type Layout = {
  entries: TableEntry[]; decorations: DecorationSet; atomic: DecorationSet;
  links: string[]; mode: string | null; serial: number;
};
export type GridMutation = { owner: number; automatic?: boolean; playback?: boolean; external?: boolean };
export const gridEdit = Annotation.define<GridMutation>();
export const toggleTable = StateEffect.define<number>();
export const refreshGrid = StateEffect.define<null>();

// The body history owns creation and deletion. Carry only table identities
// through its inverse changes, leaving cell text and table history in Rust.
type TableHistoryAnchor = Pick<TableEntry, "id" | "inline" | "viewport"> & { at: number };
const restoreTable = StateEffect.define<TableHistoryAnchor>({
  map: (mark, change) => ({ ...mark, at: change.mapPos(mark.at, 1) }),
});
export const tableHistoryAnchors = invertedEffects.of(tr => {
  if (!tr.docChanged || tr.annotation(gridEdit) || tr.annotation(Transaction.remote)) return [];
  const anchors: StateEffect<TableHistoryAnchor>[] = [];
  for (const { id, data, inline, viewport } of tr.startState.field(gridState).entries) {
    if (!tr.changes.touchesRange(data.historyFrom, data.to)) continue;
    anchors.push(restoreTable.of({ id, at: data.from, inline, viewport }));
  }
  return anchors;
});

function decorate(values: Omit<Layout, "decorations" | "atomic">, length: number): Layout {
  const ranges: Range<Decoration>[] = [], atomic: Range<Decoration>[] = [];
  for (const { id, data, viewport, inline } of values.entries) {
    if (inline) {
      const mark = Decoration.replace({
        // Host a first/last table on an editable line. Without that line
        // Chromium cannot send input when a table fills the document.
        block: data.metaFrom > 0 && data.to < length, inclusive: true,
        widget: new TableWidget(id, data, viewport, data.to === length),
      }).range(data.metaFrom, data.to);
      ranges.push(mark);
      atomic.push(mark);
    } else {
      // Keep an existing directive editable. Only tables without a directive
      // need an extra visual line, which must never enter Markdown or history.
      const empty = data.parameterEnd === null;
      ranges.push(Decoration.widget({
        block: empty, side: empty ? -1 : 1, widget: new SourceWidget(id, empty),
      }).range(data.parameterEnd ?? data.from));
    }
  }
  return { ...values, decorations: Decoration.set(ranges, true), atomic: Decoration.set(atomic, true) };
}
function layout(doc: Text, config: GridConfig, previous?: Layout, tr?: Transaction) {
  const projected = projection(doc.toString());
  let serial = previous?.serial ?? 0;
  const used = new Set<number>();
  const positions = new Map<number, TableEntry>();
  const named = new Map<string, TableEntry>();
  const restored = new Map<number, TableHistoryAnchor>();
  for (const effect of tr?.effects ?? []) if (effect.is(restoreTable)) restored.set(effect.value.at, effect.value);
  for (const e of previous?.entries ?? []) {
    positions.set(tr ? tr.changes.mapPos(e.data.from, 1) : e.data.from, e);
    positions.set(tr ? tr.changes.mapPos(e.data.metaFrom, -1) : e.data.metaFrom, e);
    if (e.data.named) named.set(e.data.name, e);
  }
  const entries = projected.tables.map((data, i): TableEntry => {
    // A pasted block starts its own history, even at the old table's
    // exact start or when replacing a table with another of the same name.
    const pasted = tr?.isUserEvent("input.paste.table") &&
      tr.startState.selection.main.from <= data.from && data.to <= tr.newSelection.main.head;
    const candidate = (data.named ? named.get(data.name) : null) ?? positions.get(data.from) ??
      positions.get(data.metaFrom) ?? (previous?.entries.length === projected.tables.length ? previous.entries[i] : undefined);
    const old = candidate && !pasted && !used.has(candidate.id) ? candidate : undefined;
    const mark = restored.get(data.from);
    const identity = mark && !used.has(mark.id) ? mark : old;
    const id = identity?.id ?? ++serial;
    used.add(id);
    const changedDefault = tr && tr.startState.facet(gridConfig).enabled !== config.enabled;
    const typing = tr?.isUserEvent("input.type") && tr.newSelection.main.head >= data.from && tr.newSelection.main.head <= data.to;
    const inline = identity && !changedDefault ? identity.inline : config.enabled && !typing;
    const same = old && tr && !tr.reconfigured && old.data.from === data.from && old.data.metaFrom === data.metaFrom &&
      old.data.to === data.to && old.data.parameterEnd === data.parameterEnd && old.data.historyFrom === data.historyFrom &&
      old.data.mode === data.mode && old.data.name === data.name && old.data.named === data.named &&
      !tr.changes.touchesRange(data.metaFrom, data.to);
    return { id, data: same ? old.data : data, inline, shift: same ? old.shift : 0,
      viewport: identity?.viewport ?? { widths: new Map(), top: 0, left: 0 } };
  });
  return decorate({ entries, serial, links: projected.links, mode: projected.mode }, doc.length);
}

// Only skip the Markdown projection inside existing prose. Block starts,
// fences, empty lines, pipe rows and directives can change table ownership.
function mapProse(prev: Layout, tr: Transaction): Layout | undefined {
  if (tr.reconfigured || tr.annotation(gridEdit) || tr.annotation(Transaction.remote)) return;
  let safe = true;
  tr.changes.iterChangedRanges((a, b, c, d) => {
    if (!safe) return;
    const before = tr.startState.doc.lineAt(a), after = tr.newDoc.lineAt(c);
    safe = b <= before.to && d <= after.to &&
      [before.text, after.text].every(s => /^[\p{L}\p{N}]/u.test(s) && !s.includes("|") && !s.includes("<")) &&
      !prev.entries.some(e => e.data.metaFrom <= b && a <= e.data.to);
  });
  if (!safe) return;
  let shifted = false;
  const entries = prev.entries.map(e => {
    const { from, metaFrom, to, parameterEnd } = e.data;
    const delta = tr.changes.mapPos(from) - from;
    if (!delta) return e;
    shifted = true;
    return { ...e, shift: e.shift + delta, data: { ...e.data,
      parameterEnd: parameterEnd === null ? null : parameterEnd + delta,
      from: from + delta, metaFrom: metaFrom + delta, historyFrom: e.data.historyFrom + delta, to: to + delta } };
  });
  return shifted ? decorate({ ...prev, entries }, tr.newDoc.length) : prev;
}

export const gridState = StateField.define<Layout>({
  create: state => layout(state.doc, state.facet(gridConfig)),
  update(prev, tr) {
    const config = tr.state.facet(gridConfig);
    const prevConfig = tr.startState.facet(gridConfig);
    let next = prev;
    if (tr.docChanged || tr.effects.some(e => e.is(refreshGrid)) ||
      config.enabled !== prevConfig.enabled || config.language !== prevConfig.language) {
      next = (tr.docChanged && !tr.effects.some(e => e.is(refreshGrid)) ? mapProse(prev, tr) : undefined) ?? layout(tr.newDoc, config, prev, tr);
    }
    for (const effect of tr.effects) if (effect.is(toggleTable)) {
      next = decorate({ ...next, entries: next.entries.map(e => e.id === effect.value ? { ...e, inline: !e.inline } : e) }, tr.newDoc.length);
    }
    return next;
  },
  provide: field => [
    EditorView.decorations.from(field, state => state.decorations),
    EditorView.atomicRanges.of(view => view.state.field(field).atomic),
  ],
});

export function tableInSource(state: EditorState) {
  const { from, to } = state.selection.main;
  return state.field(gridState, false)?.entries.find(e => e.data.historyFrom <= from && to <= (e.inline ? e.data.metaFrom - 1 : e.data.to));
}
export function sourceOwner(tr: Transaction): TableEntry | undefined {
  if (!tr.docChanged || tr.annotation(gridEdit) || tr.annotation(Transaction.remote) ||
    tr.annotation(Transaction.addToHistory) === false || tr.isUserEvent("undo") || tr.isUserEvent("redo")) return;
  const tables = tr.startState.field(gridState, false)?.entries;
  if (!tables?.length) return;
  let found: TableEntry | undefined, mixed = false;
  tr.changes.iterChangedRanges((from, to) => {
    const t = tables.find(e => from >= e.data.historyFrom && to <= e.data.to &&
      !(e.inline && from === to && (from === e.data.metaFrom || from === e.data.to)) &&
      !(from <= e.data.from && to >= e.data.to && tr.newDoc.length < tr.startState.doc.length - (e.data.to - e.data.from) / 2));
    if (!t || (found && t !== found)) mixed = true;
    found = t;
  });
  // Invalidating the table or replacing it together with prose is a
  // document action. The document undo stack must be able to recover it.
  if (!mixed && found && tr.state.field(gridState).entries.some(e => e.id === found?.id)) return found;
}
export const gridHistoryFilter: Extension = EditorState.transactionExtender.of(tr => {
  const entry = sourceOwner(tr);
  return entry ? { annotations: [gridEdit.of({ owner: entry.id }), Transaction.addToHistory.of(false)] } : null;
});

function virtualEdge(state: EditorState, pos: number) {
  if (pos !== 0 && pos !== state.doc.length) return;
  const entries = state.field(gridState).entries;
  if (!pos && entries[0]?.inline && entries[0].data.metaFrom === 0) return "before";
  const last = entries[entries.length - 1];
  if (last?.inline && last.data.to === pos) return "after";
}

export function tableExitPosition(state: EditorState, entry: TableEntry, after: boolean) {
  return after ? Math.min(state.doc.length, entry.data.to + 1) : Math.max(0, entry.data.metaFrom - 1);
}

// Rust selects the first header for editing in source mode. In grid mode it
// would be an invisible selection inside an atomic CodeMirror replacement.
export function leaveInsertedGrid(view: EditorView): boolean {
  const { state } = view;
  const { from, to } = state.selection.main;
  const entry = state.field(gridState, false)?.entries.find(e => e.inline && e.data.from <= from && to <= e.data.to);
  if (!entry) return false;
  view.dispatch({ selection: { anchor: tableExitPosition(state, entry, true) }, scrollIntoView: true });
  return true;
}

// CodeMirror expands a single-character delete across an atomic replacement.
// Preserve the neighboring line breaks as well: joining prose to a pipe row
// would invalidate the table even if the replacement itself stayed intact.
export const gridBoundaryFilter = EditorState.transactionFilter.of(tr => {
  if (!tr.docChanged || tr.annotation(gridEdit) || tr.annotation(Transaction.remote)) return tr;
  const { ranges } = tr.startState.selection;
  const entries = tr.startState.field(gridState).entries;
  if (!entries.length) return tr;
  if (tr.isUserEvent("delete")) {
    let blocked = false;
    tr.changes.iterChangedRanges((from, to) => {
      if (blocked || from === to) return;
      const atCursor = ranges.some(r => r.empty && from <= r.head && r.head <= to);
      blocked = entries.some(({ inline, data }) => {
        if (!inline || from > data.to || to < data.metaFrom) return false;
        // A search or inserted placeholder may select part of the hidden
        // source. Only a selection covering the table can remove the block.
        return atCursor || (from <= data.from && to >= data.to &&
          !ranges.some(r => r.from <= data.from && r.to >= data.to));
      });
    });
    return blocked ? [] : tr;
  }
  // An edge with no neighboring line acts as a virtual empty paragraph.
  // Materialize it only on input, in the same document history step.
  if (!tr.isUserEvent("input") || !ranges.some(range => range.empty)) return tr;
  const breaks: { from: number; insert: string }[] = [];
  let selection = tr.newSelection;
  tr.changes.iterChanges((from, to, start, end, insert) => {
    if (from !== to || !insert.length || !ranges.some(r => r.empty && r.head === from)) return;
    const edge = virtualEdge(tr.startState, from);
    if (edge === "after" && insert.line(1).length) {
      breaks.push({ from: start, insert: "\n" });
    } else if (edge === "before") {
      if (insert.line(insert.lines).length) {
        breaks.push({ from: end, insert: "\n" });
      } else {
        // Enter or a paste ending in a newline already supplied the break.
        // Leave the cursor on that line, outside the replacement.
        const index = selection.ranges.findIndex(r => r.empty && r.head === end);
        if (index >= 0) selection = selection.replaceRange(EditorSelection.cursor(end - 1), index);
      }
    }
  });
  if (selection === tr.newSelection && !breaks.length) return tr;
  return [tr, { sequential: true, selection }, { sequential: true, changes: breaks }];
});

export function tableSource(state: EditorState, entry: TableEntry) {
  return state.sliceDoc(entry.data.historyFrom, entry.data.to);
}
