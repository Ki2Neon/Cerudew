import { EditorSelection, type SelectionRange } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { GridTable } from "../../../../contracts/generated";
import type { Point } from "./api";
import { clamp, gridBlock } from "./selection";
import { tableExitPosition, type TableEntry } from "./state";
import { cellSelector } from "./widget";

export const arrowSteps: Record<string, Point> = {
  ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1],
};

/** Visit each merge owner exactly once, in row order. */
function ownerFrom(t: GridTable, start: number, dx: number): Point | null {
  const width = t.columns.length, height = t.rows.length;
  for (let at = start; at >= 0 && at < width * height; at += dx) {
    const row = Math.floor(at / width), col = at % width;
    if (!t.rows[row][col].owner) return [row, col];
  }
  return null;
}

/** Tab wraps within the terminal row, as in the source table commands. */
export function nextCell(t: GridTable, [r, c]: Point, [dy, dx]: Point, arrow: boolean, column = c): Point | null {
  const width = t.columns.length, height = t.rows.length;
  if (dy) {
    const row = r + (dy < 0 ? -1 : t.rows[r][c].height);
    return arrow && (row < 0 || row >= height) ? null : clamp(t, [row, column]);
  }
  const cell = ownerFrom(t, r * width + c + dx, dx);
  if (cell || arrow) return cell;
  return clamp(t, dx > 0 ? [height - 1, 0] : [0, width - 1]);
}

/** Only intercept the last/first visual line of the adjacent paragraph. */
export function adjacentGrid(view: EditorView, entries: TableEntry[], [dy, dx]: Point) {
  const { state } = view;
  const { main, ranges } = state.selection;
  if (!main.empty || ranges.length !== 1) return;
  const line = state.doc.lineAt(main.head);
  const forward = dy + dx > 0;
  const edge = forward ? line.to : line.from;
  const entry = entries.find(e => e.inline &&
    (forward ? e.data.metaFrom === edge + 1 || e.data.metaFrom === 0 && main.head === 0
      : e.data.to === edge - 1 || e.data.to === state.doc.length && main.head === state.doc.length));
  if (!entry) return;
  const side = (main.assoc || dy) < 0 ? -1 : 1;
  const virtual = forward ? !entry.data.metaFrom : entry.data.to === state.doc.length;
  if (!virtual && main.head !== edge) {
    if (dx) return;
    const here = view.coordsAtPos(main.head, side);
    const boundary = view.coordsAtPos(edge, forward ? -1 : 1);
    if (!here || !boundary || here.bottom <= boundary.top || here.top >= boundary.bottom) return;
  }
  const goal = dy && !virtual ? main.goalColumn ??
    (view.coordsAtPos(main.head, side)?.left ?? 0) - view.contentDOM.getBoundingClientRect().left : undefined;
  return { entry, goal };
}

export function enterCell(view: EditorView, entry: TableEntry, [dy, dx]: Point, goal?: number): Point {
  const t = entry.data;
  if (dx < 0) return ownerFrom(t, t.rows.length * t.columns.length - 1, -1) ?? [0, 0];
  const row = dy + dx > 0 ? 0 : t.rows.length - 1;
  let col = 0;
  if (goal !== undefined) {
    const x = view.contentDOM.getBoundingClientRect().left + goal;
    let distance = Infinity;
    const headers = gridBlock(view, entry.id)?.querySelectorAll<HTMLElement>('th[data-row="-1"]');
    for (const header of headers ?? []) {
      const index = Number(header.dataset.col);
      if (index < 0) continue;
      const box = header.getBoundingClientRect();
      const gap = Math.max(box.left - x, x - box.right, 0);
      if (gap < distance) { col = index; distance = gap; }
    }
  }
  // Preserve the target column before Selection.constrain resolves a merge.
  return [row, col];
}

export function cellGoal(view: EditorView, id: number, point: Point) {
  const cell = gridBlock(view, id)?.querySelector(cellSelector(...point));
  const bounds = cell?.getBoundingClientRect();
  return bounds && (bounds.left + bounds.right) / 2 - view.contentDOM.getBoundingClientRect().left;
}

export function bodyCursor(view: EditorView, entry: TableEntry, forward: boolean, goal?: number): SelectionRange {
  const pos = tableExitPosition(view.state, entry, forward);
  const side = forward ? 1 : -1;
  if (goal === undefined || pos === entry.data.metaFrom || pos === entry.data.to) return EditorSelection.cursor(pos);
  const bounds = view.coordsAtPos(pos, side);
  const line = view.state.doc.lineAt(pos);
  if (!bounds) return EditorSelection.cursor(pos, side, undefined, goal);
  const x = view.contentDOM.getBoundingClientRect().left + goal;
  const next = view.posAtCoords({ x, y: (bounds.top + bounds.bottom) / 2 }, false);
  return EditorSelection.cursor(Math.min(line.to, Math.max(line.from, next)), side, undefined, goal);
}
