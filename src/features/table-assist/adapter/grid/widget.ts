import { EditorView, WidgetType } from "@codemirror/view";
import type { GridCell, GridTable } from "../../../../contracts/generated";
import { tableMenuIcon } from "../tableMenuIcons";
import { dialectLabel, label } from "./labels";
import "./grid.css";

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "") {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  if (text) element.textContent = text;
  return element;
}
export function button(action: string, text: string, tooltip = text) {
  const b = el("button", "kg-btn kg-" + action, text);
  b.type = "button";
  b.dataset.action = action;
  b.title = tooltip;
  b.setAttribute("aria-label", tooltip);
  return b;
}
export function cellSelector(row: number, col: number) {
  return '[data-row="' + row + '"][data-col="' + col + '"]';
}
function cellContent(td: HTMLTableCellElement, cell: GridCell) {
  if (!cell.spans.length) td.textContent = cell.text;
  else for (const [mask, value] of cell.spans) {
    const span = el("span", "", value);
    if (mask & 1) span.style.fontWeight = "bold";
    if (mask & 2) span.style.fontStyle = "italic";
    if (mask & 4) span.style.textDecoration = "line-through";
    if (mask & 8) span.className = "kg-code";
    if (mask & 16) span.className = "kg-link";
    if (mask & 32) span.style.textDecoration = "underline";
    td.append(span);
  }
  td.title = cell.formula ? cell.input : cell.text;
  if (cell.formula) td.dataset.formula = "";
  if (cell.stale) { td.title = label("前回値を表示中") + " · " + td.title; td.append(" ⚠"); }
  if (cell.spill) td.dataset.spill = cell.spill;
  if (cell.formula && cell.text.startsWith("#")) td.classList.add("kg-error");
}
function header(tr: HTMLTableRowElement, row: number, col: number, text: string) {
  const cell = el("th", "kg-index", text);
  cell.scope = row === -1 ? "col" : "row";
  cell.dataset.row = String(row);
  cell.dataset.col = String(col);
  tr.append(cell);
  return cell;
}
function renderRow(parent: HTMLTableSectionElement, t: GridTable, r: number) {
  const tr = parent.insertRow();
  header(tr, r, -1, String(r + 1));
  for (let c = 0; c < t.columns.length; c++) {
    const cell = t.rows[r][c];
    if (cell.owner) continue;
    const td = el(r ? "td" : "th", "kg-cell");
    td.dataset.row = String(r);
    td.dataset.col = String(c);
    td.setAttribute("role", "gridcell");
    td.setAttribute("aria-label", t.columns[c] + (r + 1));
    td.rowSpan = cell.height;
    td.colSpan = cell.width;
    td.style.textAlign = t.alignments[c];
    cellContent(td, cell);
    tr.append(td);
  }
}
function spacer(body: HTMLTableSectionElement, cols: number, count: number, pitch: number) {
  if (count <= 0) return;
  const td = body.insertRow().insertCell();
  td.colSpan = cols + 1;
  td.className = "kg-spacer";
  td.style.height = count * pitch + "px";
}

// Only mounted widgets measure text. Keep content widths independent of print ratios.
export type TableViewport = { widths: Map<number, number>; top: number; left: number };
const pendingScroll = new WeakMap<HTMLElement, () => void>();
export function restoreScroll(box: HTMLElement) { pendingScroll.get(box)?.(); }
export class TableWidget extends WidgetType {
  constructor(readonly id: number, readonly data: GridTable, readonly viewport: TableViewport, readonly atEnd: boolean) { super(); }
  get atStart() { return this.data.metaFrom === 0; }
  eq(other: TableWidget) {
    return this.id === other.id && this.data.rows === other.data.rows && this.atStart === other.atStart && this.atEnd === other.atEnd;
  }
  get estimatedHeight() { return 48 + Math.min(this.data.rows.length, 22) * 24 + (this.atStart ? 20 : 0) + (this.atEnd ? 20 : 0); }
  // CodeMirror's default block caret runs down the widget's entire right
  // edge. Expose line-sized positions above/below the table instead.
  coordsAt(dom: HTMLElement, pos: number) {
    const { left, top, bottom } = dom.getBoundingClientRect();
    const height = parseFloat(getComputedStyle(dom).lineHeight);
    const y = pos === 0 ? top - (this.atStart ? 0 : height) : bottom - (this.atEnd ? height : 0);
    return { left, right: left, top: y, bottom: y + height };
  }
  toDOM(view: EditorView) {
    const t = this.data;
    const block = el("div", "kg-block");
    if (this.atStart) block.classList.add("kg-at-start");
    if (this.atEnd) block.classList.add("kg-at-end");
    block.contentEditable = "false";
    block.dataset.grid = String(this.id);
    const bar = el("div", "kg-bar");
    const mode = dialectLabel(t.mode);
    const dialect = button("dialect", mode.current, mode.tooltip);
    dialect.prepend(tableMenuIcon(view.dom.ownerDocument, "dialect"));
    bar.append(button("name", t.name, label("表名")), dialect,
      el("span", "kg-address"), button("menu", "⋯", label("表の操作")), button("toggle", "</>", label("ソース表示")));
    const canvas = document.createElement("canvas").getContext("2d");
    if (canvas) canvas.font = "13px system-ui, sans-serif";
    const scroll = el("div", "kg-scroll");
    const table = el("table", "kg-table");
    table.tabIndex = 0;
    table.setAttribute("role", "grid");
    table.setAttribute("aria-rowcount", String(t.rows.length));
    table.setAttribute("aria-colcount", String(t.columns.length));
    table.setAttribute("aria-label", t.name);
    const group = el("colgroup");
    const rowNumber = el("col");
    rowNumber.style.width = Math.max(24, String(t.rows.length).length * 7 + 9) + "px";
    group.append(rowNumber);
    let tableWidth = parseFloat(rowNumber.style.width) + 1;
    const head = el("thead");
    const numbers = head.insertRow();
    header(numbers, -1, -1, "").setAttribute("aria-label", label("表の操作"));
    for (let i = 0; i < t.columns.length; i++) {
      const th = header(numbers, -1, i, t.columns[i]);
      const resize = el("span", "kg-resize");
      resize.title = label("列幅を調整");
      resize.dataset.resize = String(i);
      th.append(resize);
      const col = el("col");
      col.dataset.index = String(i);
      let width = 46;
      for (let r = 0; r < Math.min(t.rows.length, 120); r++) {
        const text = t.rows[r][i].text.slice(0, 120);
        width = Math.max(width, Math.ceil(canvas?.measureText(text).width ?? text.length * 8) + 18);
      }
      const actual = this.viewport.widths.get(i) ?? Math.min(300, width);
      tableWidth += actual;
      col.style.width = actual + "px";
      group.append(col);
    }
    const body = el("tbody");
    // Chromium falls back to content sizing with width:max-content even
    // in fixed layout. Use the same explicit sum when a grip is dragged.
    table.style.width = tableWidth + "px";
    table.append(group, head, body);
    renderRow(head, t, 0);
    const virtual = t.rows.length > 160 && !t.rows.some(row => row.some(c => c.height > 1));
    let start = -1;
    const draw = () => {
      const first = virtual ? Math.max(1, Math.floor(scroll.scrollTop / 24) - 12) : 1;
      if (first === start) return;
      start = first;
      const end = virtual ? Math.min(first + 58, t.rows.length) : t.rows.length;
      body.replaceChildren();
      spacer(body, t.columns.length, first - 1, 24);
      for (let r = first; r < end; r++) renderRow(body, t, r);
      spacer(body, t.columns.length, t.rows.length - end, 24);
      block.dispatchEvent(new CustomEvent("cerudew-grid-draw", { bubbles: true }));
    };
    draw();
    if (virtual) scroll.dataset.virtual = "";
    scroll.append(table);
    block.append(bar, scroll);
    const viewport = this.viewport;
    scroll.addEventListener("scroll", () => {
      if (!scroll.isConnected) return;
      viewport.top = scroll.scrollTop;
      viewport.left = scroll.scrollLeft;
      if (virtual) draw();
    }, { passive: true });
    if (viewport.top || viewport.left) {
      // Keyboard navigation can request a cell before the next measure.
      // Restore synchronously in that case, before deciding it is offscreen.
      pendingScroll.set(scroll, () => {
        if (!scroll.isConnected) return;
        pendingScroll.delete(scroll);
        scroll.scrollTo(viewport.left, viewport.top);
        if (virtual) draw();
      });
      view.requestMeasure({ read: () => scroll, write: restoreScroll });
    }
    block.addEventListener("focusin", () => { if (view.dom.isConnected) block.classList.add("kg-focus"); });
    block.addEventListener("focusout", () => block.classList.remove("kg-focus"));
    return block;
  }
  ignoreEvent() { return true; }
}

export class SourceWidget extends WidgetType {
  constructor(readonly id: number, readonly empty: boolean) { super(); }
  eq(other: SourceWidget) { return this.id === other.id && this.empty === other.empty; }
  get estimatedHeight() { return this.empty ? 26 : -1; }
  toDOM(view: EditorView) {
    const bar = el(this.empty ? "div" : "span", "kg-source-bar");
    bar.contentEditable = "false";
    bar.dataset.grid = String(this.id);
    if (this.empty) {
      const add = button("parameters", "+", label("表のパラメータを追加"));
      add.disabled = view.state.readOnly;
      bar.append(add);
    }
    const toggle = button("toggle", "▦", label("テーブル表示"));
    toggle.classList.add("kg-source-toggle");
    bar.append(toggle);
    return bar;
  }
}
