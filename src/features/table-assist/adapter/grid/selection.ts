import type { EditorView } from "@codemirror/view";
import type { GridTable, GridReference } from "../../../../contracts/generated";
import { contains, rectangle, reference, type Point, type Rect } from "./api";
import { label } from "./labels";
import type { TableEntry } from "./state";
import { cellSelector, el, restoreScroll } from "./widget";

const colors = ["#3978bd", "#cc6746", "#42945b", "#9263c9", "#b99323"];
export const gridBlock = (view: EditorView, id: number) => view.dom.querySelector<HTMLElement>('.kg-block[data-grid="' + id + '"]');
export function cellPoint(element: HTMLElement): Point {
  return [Number(element.dataset.row), Number(element.dataset.col)];
}
export function clamp(table: GridTable, [row, col]: Point): Point {
  const r = Math.max(0, Math.min(table.rows.length - 1, row));
  const c = Math.max(0, Math.min(table.columns.length - 1, col));
  return table.rows[r][c].owner ?? [r, c];
}
export function headerRange(t: GridTable, [r, c]: Point): Rect {
  return [Math.max(0, r), Math.max(0, c), r < 0 ? t.rows.length - 1 : r, c < 0 ? t.columns.length - 1 : c];
}
export function hit(view: EditorView, target: EventTarget | null) {
  if (!(target instanceof HTMLElement) || !view.dom.contains(target)) return;
  const block = target.closest<HTMLElement>("[data-grid]");
  if (!block) return;
  const cell = target.closest<HTMLElement>("[data-row][data-col]");
  return { id: Number(block.dataset.grid), block, target, cell, coord: cell ? cellPoint(cell) : null };
}

export class Selection {
  id = 0;
  anchor: Point = [0, 0];
  head: Point = [0, 0];
  others: Rect[] = [];
  preview?: Rect;
  columns = false;
  get range() { return rectangle(this.anchor, this.head); }
  get ranges() { return [...this.others, this.range]; }
  set(id: number, point: Point, extend = false, add = false) {
    if (id !== this.id) { this.id = id; extend = false; add = false; }
    if (add) this.others.push(this.range);
    else if (!extend) this.others = [];
    if (!extend) this.anchor = point;
    this.head = point;
    this.columns = false;
  }
  setRange(id: number, [a, b, c, d]: Rect, add = false) {
    this.set(id, [a, b], false, add);
    this.head = [c, d];
  }
  constrain(t: GridTable) {
    const limit = ([r, c]: Point): Point => [
      Math.min(r, t.rows.length - 1), Math.min(c, t.columns.length - 1),
    ];
    // A range endpoint may be covered by a merge. Collapsing the bottom
    // right corner to its owner would silently drop whole rows or columns.
    const single = this.anchor[0] === this.head[0] && this.anchor[1] === this.head[1];
    this.anchor = clamp(t, this.anchor);
    this.head = single ? this.anchor : limit(this.head);
    this.others = this.others.map(([a, b, c, d]) => rectangle(limit([a, b]), limit([c, d])));
  }
  reveal(view: EditorView) {
    const block = gridBlock(view, this.id);
    const box = block?.querySelector<HTMLElement>(".kg-scroll");
    if (!box) return;
    restoreScroll(box);
    const [r, c] = this.head;
    if (box.dataset.virtual !== undefined && !box.querySelector(cellSelector(r, c))) {
      box.scrollTop = Math.max(0, r * 24 - 48);
      box.dispatchEvent(new Event("scroll"));
    }
    const cell = box.querySelector<HTMLElement>(cellSelector(r, c));
    cell?.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (cell && r > 0 && cell.getBoundingClientRect().top < box.getBoundingClientRect().top + 19) box.scrollTop -= 19;
    if (cell && cell.getBoundingClientRect().left < box.getBoundingClientRect().left + 24) box.scrollLeft -= 24;
  }
  paint(view: EditorView, entries: TableEntry[], refs: GridReference[], editing: boolean) {
    const rects = this.ranges;
    const [a, b, c, d] = this.range;
    for (const block of view.dom.querySelectorAll<HTMLElement>(".kg-block")) {
      const id = Number(block.dataset.grid);
      const active = this.id === id;
      const entry = entries.find(e => e.id === id);
      const marked = refs.map((ref, i) => ({ ...ref, color: colors[i % colors.length] }))
        .filter(ref => !ref.file && (ref.table ? ref.table === entry?.data.name : active));
      if (!active && !marked.length && !block.matches(".kg-active, .kg-marked")) continue;
      block.classList.toggle("kg-active", active);
      block.classList.toggle("kg-marked", !!marked.length);
      const address = block.querySelector<HTMLElement>(".kg-address");
      if (address) address.textContent = active ? reference(undefined, undefined, this.range) : "";
      for (const handle of block.querySelectorAll(".kg-edge, .kg-handle")) handle.remove();
      for (const td of block.querySelectorAll<HTMLElement>("[data-row]")) {
        const [r, col] = cellPoint(td);
        const selected = active && rects.some(rect => r < 0 ? col >= rect[1] && col <= rect[3] :
          col < 0 ? r >= rect[0] && r <= rect[2] : contains(rect, r, col));
        if (selected) td.setAttribute("aria-selected", "true");
        else td.removeAttribute("aria-selected");
        if (col < 0 || r < 0) continue;
        td.classList.toggle("kg-current", active && r === this.anchor[0] && col === this.anchor[1]);
        const color = marked.find(ref => contains(ref.rect, r, col))?.color ??
          (active && this.preview && contains(this.preview, r, col) ? colors[2] : null);
        td.classList.toggle("kg-mark", !!color);
        if (color) td.style.setProperty("--kg-reference", color);
        if (!selected || editing || !contains(this.range, r, col)) continue;
        if (r === a) td.append(el("i", "kg-edge kg-n"));
        if (r === c) td.append(el("i", "kg-edge kg-s"));
        if (col === b) td.append(el("i", "kg-edge kg-w"));
        if (col === d) td.append(el("i", "kg-edge kg-e"));
        if (r === c && col === d) {
          const handle = el("i", "kg-handle");
          handle.title = label("連続入力");
          td.append(handle);
        }
      }
    }
  }
}
