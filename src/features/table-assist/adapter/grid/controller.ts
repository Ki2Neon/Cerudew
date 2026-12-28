import { EditorSelection, type Extension, Prec, Transaction } from "@codemirror/state";
import { completionStatus } from "@codemirror/autocomplete";
import { isolateHistory } from "@codemirror/commands";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { initializeCerudewWeb, isCerudewWebInitialized } from "../../../../wasm/cerudewWeb";
import type { GridAction } from "../../../../contracts/generated";
import { contains, rectangle, reference, references, type Point, type Rect } from "./api";
import { clipboardToken, connectGridClipboard, copyGrid, insertGridCopy, pasteGrid, readGridPaste, resolveGridCopy, writeGrid } from "./clipboard";
import { CellInput } from "./input";
import { label, warning } from "./labels";
import { actionFor, decimalPlaces, formatItems, menuItems } from "./menu";
import { NameInput } from "./nameInput";
import { tableShortcutLabel } from "../tableMenu";
import { Panels } from "./panels";
import { GridLinks } from "./links";
import { gridLineNumbers, measureGridLines } from "./lineNumbers";
import { adjacentGrid, arrowSteps, bodyCursor, cellGoal, enterCell, nextCell } from "./navigation";
import { pickRange } from "./picker";
import { clamp, gridBlock, headerRange, hit, Selection } from "./selection";
import { GridSession } from "./session";
import { gridBoundaryFilter, gridConfig, gridEdit, gridHistoryFilter, gridState, refreshGrid, tableHistoryAnchors, tableExitPosition, tableInSource, toggleTable, type GridConfig, type TableEntry } from "./state";
import { cellSelector } from "./widget";

type Drag = {
  id: number;
  mode: "select" | "pick" | "row" | "column" | "resize" | "move" | "fill";
  start: Point; end: Point; x: number; y: number; width: number; rect: Rect;
};
function consume(event: Event) {
  event.preventDefault();
  event.stopPropagation();
}
class InlineTables {
  readonly panels: Panels;
  readonly session: GridSession;
  readonly selection = new Selection();
  private readonly listeners = new AbortController();
  private readonly resize: ResizeObserver;
  private paintFrame = 0;
  private drag?: Drag;
  private input?: CellInput;
  private nameInput?: NameInput;
  private links?: GridLinks;
  private switching = false;
  private goal?: { x?: number; column: number };
  private committing?: Promise<boolean>;
  private restoring = false;
  get active() { return this.session.entry(this.selection.id); }
  get owner() { return this.active ?? tableInSource(this.view.state); }
  get destroyed() { return this.listeners.signal.aborted; }

  constructor(readonly view: EditorView) {
    connectGridClipboard();
    this.panels = new Panels(view.dom);
    this.session = new GridSession(view, this.panels);
    const { signal } = this.listeners;
    const opts = { capture: true, signal };
    document.addEventListener("pointerdown", this.down, opts);
    document.addEventListener("pointermove", this.move, opts);
    document.addEventListener("pointerup", this.up, opts);
    document.addEventListener("pointercancel", this.cancelDrag, opts);
    document.addEventListener("keydown", this.key, opts);
    view.dom.addEventListener("contextmenu", this.context, opts);
    view.dom.addEventListener("click", this.clickControl, opts);
    view.dom.addEventListener("dblclick", this.doubleClick, opts);
    view.dom.addEventListener("copy", this.copy, opts);
    view.dom.addEventListener("cut", this.copy, opts);
    view.dom.addEventListener("paste", this.paste, opts);
    view.dom.addEventListener("cerudew-grid-draw", this.schedule, opts);
    view.dom.addEventListener("focusin", this.focusIn, opts);
    window.addEventListener("scroll", this.schedule, { ...opts, passive: true });
    window.addEventListener("resize", this.schedule, { signal });
    this.resize = new ResizeObserver(this.schedule);
    this.resize.observe(view.scrollDOM);
    this.schedule();
    void this.ready();
  }
  private async ready() {
    if (!isCerudewWebInitialized()) {
      await initializeCerudewWeb();
      if (this.destroyed) return;
      this.view.dispatch({ effects: refreshGrid.of(null) });
    } else await Promise.resolve();
    if (this.destroyed) return;
    this.connect();
    if (this.session.entries.some(e => e.data.rows.some(row => row.some(c => c.formula))) && !this.session.layout.links.length) {
      await this.session.run(0, { kind: "recalculate", volatile: false }, true);
    }
  }
  private connect() {
    this.links?.destroy();
    this.links = new GridLinks(this.session, this.panels, (path, name, rect, add) => {
      const input = this.input;
      if (!input || input.busy || input.inComposition || !(input.canPick || add && input.formula)) return;
      input.setReference(reference(path, name, rect), true, add);
      input.focus();
    });
    this.links.schedule();
  }
  update(update: ViewUpdate) {
    this.session.update(update);
    const before = update.startState.facet(gridConfig), after = update.state.facet(gridConfig);
    if (before.session !== after.session || before.path !== after.path) {
      queueMicrotask(() => { if (!this.destroyed) this.connect(); });
    } else if (update.docChanged && (update.transactions.some(t => t.annotation(Transaction.remote)) ||
        update.startState.field(gridState).links.join("\n") !== this.session.layout.links.join("\n"))) this.links?.schedule();
    if (update.docChanged || update.viewportChanged || update.geometryChanged || update.transactions.some(t => t.reconfigured || t.effects.some(e => e.is(toggleTable)))) {
      if (this.nameInput && !this.session.entry(this.nameInput.id)?.inline) {
        this.nameInput.remove();
        this.nameInput = undefined;
      }
      if (this.selection.id && !this.active?.inline) {
        this.selection.id = 0;
        this.input?.remove();
        this.input = undefined;
      } else if (this.active) this.selection.constrain(this.active.data);
      this.schedule();
    }
    if (update.selectionSet && !this.switching && !this.input && this.active &&
        update.transactions.some(t => !t.annotation(gridEdit) && !t.annotation(Transaction.remote))) {
      this.selection.id = 0;
      this.schedule();
    }
  }
  destroy() {
    this.listeners.abort();
    this.nameInput?.remove();
    this.resize.disconnect();
    this.links?.destroy();
    this.panels.destroy();
    this.session.destroy();
    this.input?.remove();
    cancelAnimationFrame(this.paintFrame);
  }
  private schedule = () => {
    if (this.paintFrame || this.destroyed) return;
    this.paintFrame = requestAnimationFrame(() => {
      this.paintFrame = 0;
      if (this.destroyed) return;
      const width = this.view.scrollDOM.clientWidth - (this.view.dom.querySelector(".cm-gutters")?.clientWidth ?? 0) - 20;
      if (width > 0) this.view.dom.style.setProperty("--kg-available", width + "px");
      if (this.session.entries.length) measureGridLines(this.view);
      this.paint();
    });
  };
  private paint = () => {
    if (this.destroyed) return;
    if (this.nameInput && !this.nameInput.field.isConnected) {
      const button = gridBlock(this.view, this.nameInput.id)?.querySelector<HTMLButtonElement>(".kg-name");
      if (button) this.nameInput.attach(button);
    }
    const input = this.input;
    const entry = this.active;
    this.links?.paint();
    this.links?.requestPick(!!input?.formula && !input.inComposition && !input.busy, !input?.canPick);
    const refs = input?.formula && entry ? references(input.value, entry.data.rows.length, entry.data.columns.length) : [];
    this.selection.paint(this.view, this.session.entries, refs, !!input);
    if (input && entry) {
      const cell = gridBlock(this.view, input.id)?.querySelector<HTMLElement>(cellSelector(...input.coord));
      input.place(this.view.scrollDOM.getBoundingClientRect(), cell ?? null, this.view.viewport.from > entry.data.from);
    }
  };
  private focusIn = (event: FocusEvent) => {
    if (this.switching || this.restoring || this.input) return;
    if (event.target === this.view.contentDOM) {
      if (this.selection.id) { this.selection.id = 0; this.schedule(); }
      return;
    }
    const zone = hit(this.view, event.target);
    if (zone && zone.target.matches(".kg-table") && this.selection.id !== zone.id) {
      this.selection.set(zone.id, [0, 0]);
      this.schedule();
    }
  };
  private select(reveal = false, focus = true) {
    const entry = this.active;
    if (!entry?.inline || this.destroyed) return;
    this.selection.constrain(entry.data);
    const [row, col] = this.selection.anchor;
    const pos = entry.shift + entry.data.rows[row][col].from;
    this.switching = true;
    try {
      if (this.view.state.selection.main.head !== pos || !this.view.state.selection.main.empty) {
        this.view.dispatch({ selection: { anchor: pos }, userEvent: "select.grid" });
      }
      if (focus && !this.input) gridBlock(this.view, entry.id)?.querySelector<HTMLElement>("table")?.focus({ preventScroll: true });
      if (reveal) this.selection.reveal(this.view);
      this.paint();
    } finally { this.switching = false; }
  }
  private exit(atEnd = true, goal?: number) {
    const entry = this.active;
    if (!entry) return;
    this.selection.id = 0;
    this.goal = undefined;
    const cursor = bodyCursor(this.view, entry, atEnd, goal);
    this.view.dispatch({ selection: EditorSelection.create([cursor]), scrollIntoView: true });
    this.view.focus();
    this.paint();
  }
  private toggle(entry: TableEntry) {
    const head = this.view.state.selection.main.head - entry.shift;
    const t = entry.data;
    let coord: Point = this.selection.id === entry.id ? this.selection.anchor : [0, 0];
    if (!entry.inline) {
      for (let r = 0; r < t.rows.length; r++) for (let c = 0; c < t.columns.length; c++) {
        if (head >= t.rows[r][c].from && head <= t.rows[r][c].to) coord = [r, c];
      }
    }
    // The formula result and its metadata can both change offsets on flush.
    // Preserve the logical cell, then project it into the updated document.
    this.session.flush();
    const current = this.session.entry(entry.id);
    if (!current) return;
    coord = clamp(current.data, coord);
    const anchor = current.shift + current.data.rows[coord[0]][coord[1]].from;
    this.switching = true;
    this.selection.id = 0;
    try {
      this.view.dispatch({ effects: toggleTable.of(entry.id), selection: { anchor }, userEvent: "select.grid", scrollIntoView: true });
      if (entry.inline) this.view.focus();
      else { this.selection.set(entry.id, coord); this.select(); }
    } finally { this.switching = false; }
    this.schedule();
  }
  private async addParameters(id: number) {
    if (this.view.state.readOnly) return;
    this.session.flush();
    const entry = this.session.entry(id);
    if (!entry || entry.inline) return;
    if (entry.data.parameterEnd === null &&
        !await this.session.run(id, { kind: "parameters", table: this.session.index(id) })) return;
    const current = this.session.entry(id);
    if (this.destroyed || !current || current.inline || current.data.parameterEnd === null) return;
    this.view.dispatch({ selection: { anchor: current.data.parameterEnd }, scrollIntoView: true });
    this.view.focus();
  }
  private editName(id: number) {
    if (this.view.state.readOnly || this.nameInput) return;
    this.session.flush();
    const entry = this.session.entry(id);
    const button = gridBlock(this.view, id)?.querySelector<HTMLButtonElement>(".kg-name");
    if (!entry?.inline || !button) return;
    const input: NameInput = this.nameInput = new NameInput(id, entry.data.name, button, async name => {
      if (this.destroyed || this.nameInput !== input || this.session.entry(id)?.data.name !== entry.data.name) {
        if (!this.destroyed) this.panels.toast(warning("history_conflict"));
        return false;
      }
      return this.session.run(id, { kind: "rename", table: this.session.index(id), name });
    }, focus => {
      if (this.nameInput !== input) return;
      this.nameInput = undefined;
      input.remove();
      if (focus && !this.destroyed && this.session.entry(id)?.inline) {
        if (this.selection.id !== id) this.selection.set(id, [0, 0]);
        this.select();
      }
    });
  }
  private start(value?: string) {
    const entry = this.active;
    if (!entry || this.input || this.nameInput || this.view.state.readOnly) return;
    const [r, c] = this.selection.anchor;
    const cell = entry.data.rows[r][c];
    if (cell.spill) { this.panels.toast(warning("spill_child") + " " + cell.spill); return; }
    const address = entry.data.name + "!" + entry.data.columns[c] + (r + 1);
    const input = this.input = new CellInput(entry.id, [r, c], address, value ?? cell.input, value === undefined, {
      commit: step => void this.commit(step),
      cancel: () => { if (!input.busy) this.cancelInput(); },
      pick: () => void this.picker(),
      changed: this.paint,
      reveal: () => {
        const current = this.session.entry(input.id);
        const cell = current?.data.rows[r]?.[c];
        if (cell && current) this.view.dispatch({ effects: EditorView.scrollIntoView(current.shift + cell.from, { y: "center" }) });
        this.selection.reveal(this.view);
        input.focus();
        this.schedule();
      },
    });
    this.paint();
    return input;
  }
  private cancelInput(focus = true) {
    this.input?.remove();
    this.input = undefined;
    this.select(false, focus);
  }
  get composing() { return !!(this.input?.inComposition || this.nameInput?.composing); }
  async settle() {
    if (this.composing) return false;
    if (this.nameInput && !await this.nameInput.commit(true)) return false;
    if (this.input && !await this.commit()) return false;
    if (!await this.session.settle()) return false;
    await this.links?.settle();
    return !this.destroyed && !this.input && !this.nameInput && !this.view.composing;
  }
  private commit(step?: Point, leave = false) {
    if (this.committing) return this.committing;
    const task = this.finishInput(step, leave);
    this.committing = task;
    const done = () => { this.committing = undefined; };
    void task.then(done, done);
    return task;
  }
  private async finishInput(step?: Point, leave = false) {
    const input = this.input;
    if (!input || input.busy || this.destroyed) return false;
    const [row, col] = input.coord;
    const table = this.session.index(input.id);
    const original = this.session.entries[table]?.data.rows[row]?.[col];
    if (!original) return false;
    input.busy = true;
    const unchanged = original.input === input.value && (input.existing || original.formula === input.formula);
    const ok = unchanged || await this.session.run(input.id, {
      kind: "input", at: { table, row, col }, value: input.value, formula: input.formula, mode: null,
    });
    if (this.destroyed || this.input !== input) return false;
    input.busy = false;
    if (!ok) { input.focus(); return false; }
    input.remove();
    this.input = undefined;
    if (leave) { this.selection.id = 0; this.schedule(); }
    else if (step) this.navigate(step, false, false);
    else this.select();
    return true;
  }
  private async picker() {
    const input = this.input;
    if (!input) return;
    // A native modal can return focus with the selection collapsed at 0.
    // Restore both endpoints so the picked range replaces exactly the token
    // selected when the picker opened, even in the middle of a formula.
    const { selectionStart, selectionEnd } = input.area;
    try {
      const picked = await pickRange(this.panels, this.session, this.links);
      if (this.input !== input) return;
      input.focus();
      input.area.setSelectionRange(selectionStart, selectionEnd);
      if (picked) {
        const same = !picked.file && this.session.index(input.id) === picked.table;
        input.setReference(reference(picked.file, same ? undefined : picked.name, picked.rect), true, false);
      }
    } catch (err) { this.panels.toast(warning(err)); }
    input.focus();
  }
  private pick(id: number, rect: Rect, begin: boolean, add = false) {
    const entry = this.session.entry(id);
    if (!entry || !this.input) return;
    const other = this.input.id !== entry.id;
    this.input.setReference(reference(undefined, other ? entry.data.name : undefined, rect), begin, add);
  }
  private inTableMargin(event: MouseEvent) {
    const target = event.target;
    if (!(target instanceof HTMLElement) || !this.view.scrollDOM.contains(target)) return false;
    if (target.matches(".cm-line") && !target.querySelector(".kg-block")) return false;
    if (target !== this.view.contentDOM && target !== this.view.scrollDOM && !target.matches(".cm-line, .kg-block, .kg-scroll")) return false;
    if (target === this.view.scrollDOM || target.matches(".kg-scroll")) {
      const rect = target.getBoundingClientRect();
      if (event.clientX >= rect.left + target.clientWidth || event.clientY >= rect.top + target.clientHeight) return false;
    }
    for (const block of this.view.contentDOM.querySelectorAll<HTMLElement>(".kg-block")) {
      const box = block.getBoundingClientRect();
      if (event.clientY < box.top || event.clientY >= box.bottom) continue;
      const edge = target.matches(".kg-scroll") ? block.querySelector("table")?.getBoundingClientRect().right : box.right;
      if (edge !== undefined && event.clientX >= edge) return true;
    }
    return false;
  }
  private down = (event: PointerEvent) => {
    this.goal = undefined;
    const target = event.target;
    if (!(target instanceof HTMLElement) || this.panels.modal) return;
    if (this.panels.panel?.contains(target) || this.input?.frame.contains(target) || this.input?.hints.contains(target)) return;
    this.panels.close();
    if (this.inTableMargin(event)) { consume(event); return; }
    const zone = hit(this.view, target);
    if (!zone) {
      if (this.input && !target.closest(".cm-scroller")?.isSameNode(target)) void this.commit(undefined, true);
      else if (this.active && target.closest(".cm-content") && !this.input) {
        this.selection.id = 0;
        this.schedule();
      }
      return;
    }
    if (event.button !== 0) return;
    const { id, cell, coord } = zone;
    const entry = this.session.entry(id);
    if (!entry) return;
    const control = target.closest<HTMLElement>("[data-action]")?.dataset.action;
    if (!cell && !control) return;
    consume(event);
    const add = event.ctrlKey || event.metaKey;
    if (this.input || this.nameInput) {
      if (this.input && coord && (this.input.canPick || add && this.input.formula)) {
        const rect = headerRange(entry.data, coord);
        this.drag = { id, mode: "pick", start: [rect[0], rect[1]], end: [rect[2], rect[3]], x: event.clientX, y: event.clientY, width: 0, rect };
        this.pick(id, rect, true, add);
        return;
      }
      void (this.nameInput?.commit(false) ?? this.commit()).then(accepted => {
        if (!accepted) return;
        const next = this.session.entry(id);
        if (next) this.activate(next, event, control, coord);
      });
    } else this.activate(entry, event, control, coord);
  };
  private clickControl = (event: MouseEvent) => {
    // Pointer activation already happens on down to keep the editor focus.
    if (event.detail || this.panels.modal) return;
    const zone = hit(this.view, event.target);
    const control = zone?.target.closest<HTMLElement>("[data-action]")?.dataset.action;
    if (!zone || !control) return;
    consume(event);
    const activate = () => {
      const entry = this.session.entry(zone.id);
      if (entry) this.activate(entry, event, control, null);
    };
    if (this.nameInput || this.input) {
      void (this.nameInput?.commit(false) ?? this.commit()).then(accepted => { if (accepted) activate(); });
    } else activate();
  };
  private activate(entry: TableEntry, event: MouseEvent, control: string | undefined, coord: Point | null) {
    const { id, data: t } = entry;
    if (control === "toggle") { this.toggle(entry); return; }
    if (control === "parameters") { void this.addParameters(id); return; }
    const add = event.ctrlKey || event.metaKey;
    if (control) {
      if (id !== this.selection.id) this.selection.set(id, [0, 0]);
      this.select();
      const button = event.type === "click" && event.target instanceof Element
        ? event.target.closest("[data-action]")?.getBoundingClientRect() : undefined;
      void this.command(control, button?.left ?? event.clientX, button?.bottom ?? event.clientY);
      return;
    }
    if (!coord) return;
    const [r, c] = coord;
    const target = event.target as HTMLElement;
    const prior = this.selection.range;
    const mode: Drag["mode"] = target.dataset.resize !== undefined ? "resize" :
      target.closest(".kg-handle") ? "fill" : target.closest(".kg-edge") ? "move" :
        r < 0 ? "column" : c < 0 ? "row" : "select";
    const width = target.closest("th")?.getBoundingClientRect().width ?? 0;
    const point = clamp(t, coord);
    this.drag = { id, mode, start: point, end: point, width, x: event.clientX, y: event.clientY, rect: prior };
    if (mode === "resize") return;
    if (mode === "row" || mode === "column") {
      this.selection.setRange(id, headerRange(t, coord), add);
      this.selection.columns = mode === "column";
      if (r < 0 && c < 0) this.drag = undefined;
    } else if (mode === "select") this.selection.set(id, point, event.shiftKey, add);
    this.select();
  }
  private cancelDrag = () => {
    this.drag = undefined;
    this.selection.preview = undefined;
    this.schedule();
  };
  private move = (event: PointerEvent) => {
    const drag = this.drag;
    if (!drag) return;
    const entry = this.session.entry(drag.id);
    if (!entry) return;
    const block = gridBlock(this.view, drag.id);
    const { start, id, mode, rect } = drag;
    if (mode === "resize") {
      const col = block?.querySelector<HTMLTableColElement>('col[data-index="' + start[1] + '"]');
      const width = Math.min(1600, Math.max(36, Math.round(drag.width + event.clientX - drag.x)));
      const table = col?.closest("table");
      if (col && table) {
        table.style.width = (parseFloat(table.style.width) + width - parseFloat(col.style.width)) + "px";
        col.style.width = width + "px";
      }
      entry.viewport.widths.set(start[1], width);
      return;
    }
    const box = block?.querySelector<HTMLElement>(".kg-scroll");
    if (box) {
      const bounds = box.getBoundingClientRect();
      if (event.clientY >= bounds.bottom - 4) box.scrollTop += 16;
      if (event.clientY <= bounds.top + 4) box.scrollTop -= 16;
      if (event.clientX >= bounds.right - 4) box.scrollLeft += 16;
      if (event.clientX <= bounds.left + 4) box.scrollLeft -= 16;
    }
    const zone = hit(this.view, event.target) ?? hit(this.view, document.elementFromPoint(event.clientX, event.clientY));
    if (!zone?.coord || zone.id !== id) return;
    const end = clamp(entry.data, zone.coord);
    if (end[0] === drag.end[0] && end[1] === drag.end[1]) return;
    drag.end = end;
    if (mode === "pick") this.pick(id, rectangle(start, end), false);
    else if (mode === "select") this.selection.set(id, end, true);
    else if (mode === "column") this.selection.preview = headerRange(entry.data, [-1, end[1]]);
    else if (mode === "row") this.selection.preview = headerRange(entry.data, [end[0], -1]);
    else if (mode === "move") {
      const y = Math.max(0, rect[0] + end[0] - start[0]), x = Math.max(0, rect[1] + end[1] - start[1]);
      this.selection.preview = [y, x, y + rect[2] - rect[0], x + rect[3] - rect[1]];
    } else if (mode === "fill") {
      this.selection.preview = [Math.min(rect[0], end[0]), Math.min(rect[1], end[1]), Math.max(rect[2], end[0]), Math.max(rect[3], end[1])];
    }
    this.schedule();
  };
  private up = (event: PointerEvent) => {
    const preview = this.selection.preview;
    const drag = this.drag;
    if (!drag) return;
    this.cancelDrag();
    const { mode, id, start, end, rect } = drag;
    if (mode === "pick") { this.input?.focus(); return; }
    if (mode === "select" && this.active) this.links?.offer(this.active, this.selection.range, event.ctrlKey || event.metaKey);
    if (!preview) return;
    const table = this.session.index(id);
    if (mode === "fill") void this.apply({ kind: "fill", table, rect, to: preview, force: false }, preview);
    if (mode === "move") void this.apply({ kind: "move", table, rect, to: [preview[0], preview[1]], force: false }, preview);
    if (mode === "row" || mode === "column") {
      const rows = mode === "row", i = rows ? 0 : 1;
      if (start[i] !== end[i]) void this.apply({ kind: "axis", table, rows, op: "move", from: start[i], to: end[i] }, preview);
    }
  };
  private doubleClick = (event: MouseEvent) => {
    const zone = hit(this.view, event.target);
    if (!zone?.coord || this.input || this.nameInput || zone.coord.some(n => n < 0)) return;
    consume(event);
    this.selection.set(zone.id, zone.coord);
    this.start();
  };
  private context = (event: MouseEvent) => {
    if (this.inTableMargin(event)) { consume(event); return; }
    const zone = hit(this.view, event.target);
    if (!zone?.coord || this.input || this.nameInput) return;
    const entry = this.session.entry(zone.id);
    if (!entry) return;
    consume(event);
    if (zone.id !== this.selection.id || !this.selection.ranges.some(rect => contains(rect, ...zone.coord!))) {
      this.selection.setRange(zone.id, headerRange(entry.data, zone.coord));
      this.selection.columns = zone.coord[0] < 0;
      this.select();
    }
    void this.command("menu", event.clientX, event.clientY);
  };
  private enter(entry: TableEntry, step: Point, goal?: number) {
    const point = enterCell(this.view, entry, step, goal);
    this.goal = step[0] ? { x: goal, column: point[1] } : undefined;
    this.selection.set(entry.id, point);
    this.select(true);
  }
  private navigate([dy, dx]: Point, extend: boolean, edge: boolean, arrow = false) {
    const entry = this.active;
    if (!entry) return;
    const t = entry.data;
    if (!arrow || dx || extend || edge) this.goal = undefined;
    else this.goal ??= { x: cellGoal(this.view, entry.id, this.selection.head), column: this.selection.head[1] };
    if (!edge && !extend) {
      const next = nextCell(t, this.selection.head, [dy, dx], arrow, this.goal?.column);
      if (next) {
        this.selection.set(entry.id, next);
        this.select(true);
        return;
      }
      const forward = dy + dx > 0;
      const goal = dy ? this.goal?.x ?? cellGoal(this.view, entry.id, this.selection.head) : undefined;
      const pos = tableExitPosition(this.view.state, entry, forward);
      const neighbor = this.session.entries.find(e => e !== entry && e.inline &&
        (forward ? e.data.metaFrom === pos : e.data.to === pos));
      if (neighbor) this.enter(neighbor, [dy, dx], goal);
      else this.exit(forward, goal);
      return;
    }
    const [r, c] = this.selection.head;
    const cell = t.rows[r][c];
    let row = r + dy * (dy > 0 ? cell.height : 1), col = c + dx * (dx > 0 ? cell.width : 1);
    if (edge && dy) row = dy > 0 ? t.rows.length - 1 : 0;
    if (edge && dx) col = dx > 0 ? t.columns.length - 1 : 0;
    this.selection.set(this.selection.id, clamp(t, [row, col]), extend);
    this.select(true);
  }
  private key = (event: KeyboardEvent) => {
    if (event.defaultPrevented || this.panels.modal || this.input || this.view.composing) return;
    const target = event.target;
    if (!(target instanceof HTMLElement) || !this.view.dom.contains(target)) return;
    const { key, shiftKey: shift } = event;
    const mod = event.ctrlKey || event.metaKey;
    if (mod && !event.altKey && ["z", "y"].includes(key.toLowerCase()) && this.owner &&
        (target.closest(".kg-table") || target === this.view.contentDOM)) {
      consume(event);
      this.replay(key.toLowerCase() === "y" || shift);
      return;
    }
    const entry = this.active;
    if (!entry || !target.closest(".kg-table")) {
      if (target === this.view.contentDOM && !event.altKey && !mod && !shift && !event.isComposing &&
          event.keyCode !== 229 && key in arrowSteps && !completionStatus(this.view.state)) {
        const next = adjacentGrid(this.view, this.session.entries, arrowSteps[key]);
        if (next) {
          consume(event);
          this.enter(next.entry, arrowSteps[key], next.goal);
        }
      }
      return;
    }
    if (event.isComposing || event.keyCode === 229 || key === "Process" || key === "Dead") {
      this.start("");
      return;
    }
    if (event.altKey) return;
    if (key in arrowSteps) this.navigate(arrowSteps[key], shift, mod, true);
    else if (key === "Tab") this.navigate([0, shift ? -1 : 1], false, false);
    else if (key === "Enter") this.navigate([shift ? -1 : 1, 0], false, false);
    else if (key === "Home" || key === "End") {
      const n = key === "End" ? 1 : -1;
      this.navigate([mod ? n : 0, n], shift, true);
    } else if (key === "ContextMenu" || (key === "F10" && shift)) {
      const block = gridBlock(this.view, entry.id);
      const rect = (block?.querySelector(".kg-current") ?? block)?.getBoundingClientRect();
      if (rect) void this.command("menu", rect.left, rect.bottom);
    } else if (key === "F2") this.start();
    else if (key === "F9") void this.command("recalc");
    else if (key === "Escape") this.exit(!shift);
    else if (key === "Delete" || key === "Backspace") void this.command("table.clear");
    else if (mod && key.toLowerCase() === "a") {
      this.selection.setRange(entry.id, headerRange(entry.data, [-1, -1]));
      this.select();
    } else if (mod && shift && key.toLowerCase() === "v") void this.command("formula");
    else if (!mod && key.length === 1) this.start(key);
    else return;
    consume(event);
  };
  private copy = (event: ClipboardEvent) => {
    const entry = this.active;
    if (!event.clipboardData || !entry || this.input || this.nameInput) return;
    consume(event);
    copyGrid(event.clipboardData, this.view.state.doc.toString(), this.session.index(entry.id), this.selection.ranges);
    if (event.type === "cut") void this.command("table.clear");
  };
  private paste = (event: ClipboardEvent) => {
    const data = event.clipboardData;
    const { state } = this.view;
    if (!data || this.input || this.nameInput || state.readOnly || this.view.composing || !data.types.includes("text/plain")) return;
    const entry = this.active;
    const token = clipboardToken(data);
    if (!entry && (!token || event.target !== this.view.contentDOM ||
        state.selection.ranges.length !== 1 || tableInSource(state))) return;
    consume(event);
    const plain = data.getData("text/plain");
    const anchor = this.selection.anchor;
    const config = state.facet(gridConfig);
    void resolveGridCopy(token, plain).then(copy => {
      const current = this.view.state;
      if (this.destroyed || this.input || this.nameInput || current.readOnly || current.doc !== state.doc ||
          !current.selection.eq(state.selection) || current.facet(gridConfig) !== config || this.active !== entry) return;
      if (entry) {
        if (anchor.every((n, i) => n === this.selection.anchor[i])) {
          void this.apply(pasteGrid(plain, this.session.index(entry.id), anchor, false, copy));
        }
        return;
      }
      const { from, to } = current.selection.main;
      const patch = copy?.table && insertGridCopy(current.doc.toString(), from, to, copy);
      const replacement = patch ? { changes: patch, selection: { anchor: from + patch.insert.length } }
        : current.replaceSelection(plain);
      this.view.dispatch({ ...replacement, userEvent: patch ? "input.paste.table" : "input.paste", scrollIntoView: true,
        annotations: isolateHistory.of("full") });
    });
  };
  private async apply(action: GridAction, range?: Rect) {
    const id = this.selection.id;
    if (await this.session.run(id, action, action.kind === "recalculate") && this.selection.id === id) {
      if (range) this.selection.setRange(id, range);
      this.select();
    } else if (this.active && !this.input) this.select();
  }
  replay(redo: boolean) {
    const entry = this.owner;
    if (!entry || this.input || this.nameInput) return false;
    this.restoring = true;
    try {
      this.session.replay(entry, redo);
      if (entry.inline) this.select();
    } finally { this.restoring = false; }
    return true;
  }
  async command(id: string, x = 0, y = 0) {
    const entry = this.active;
    if (!entry || this.input || this.nameInput) return;
    const table = this.session.index(entry.id);
    const anchor = this.selection.anchor;
    const action = actionFor(id, table, this.selection);
    if (action) {
      if (action.kind === "axis" && action.op === "move") {
        const [r, c] = anchor;
        const [row, col] = action.rows ? [action.to, c] : [r, action.to];
        await this.apply(action, [row, col, row, col]);
      } else await this.apply(action);
      return;
    }
    const choose = (action: string) => void this.command(action, x, y);
    try {
      switch (id) {
        case "pending": await this.links?.retry(); break;
        case "menu":
          this.panels.menu(x, y, menuItems(entry.data, this.selection, this.session.available(entry.id, false), this.session.available(entry.id, true)),
            this.view.state.facet(tableShortcutLabel), choose, () => this.select());
          return;
        case "edit.undo": case "edit.redo": this.replay(id === "edit.redo"); return;
        case "toggle": this.toggle(entry); return;
        case "copy": case "values":
          await writeGrid(this.view.state.doc.toString(), table, this.selection.ranges, id === "values"); break;
        case "paste": case "formula": {
          const { text, copy } = await readGridPaste(id === "formula");
          if (text && this.active === entry && anchor.every((n, i) => n === this.selection.anchor[i])) {
            await this.apply(pasteGrid(text, table, anchor, id === "formula", copy));
          }
          break;
        }
        case "name": this.editName(entry.id); return;
        case "dialect": {
          const mode = entry.data.mode === "google" ? "excel" : "google";
          await this.apply({ kind: "mode", mode, table });
          break;
        }
        case "fx": this.start("=")?.frame.querySelector<HTMLButtonElement>(".kg-fx")?.click(); return;
        case "pick": this.start("="); await this.picker(); return;
        case "recalc": await this.apply({ kind: "recalculate", volatile: true }); break;
        case "format":
          this.panels.menu(x, y, formatItems(), this.view.state.facet(tableShortcutLabel), choose, () => this.select());
          return;
        default:
          if (id.startsWith("format-")) {
            let format = id.slice(7);
            if (decimalPlaces(format)) {
              const places = await this.panels.choose(label("小数桁"), [["places", label("変更を適用")]], "0 – 12", format === "yen" ? "0" : "2");
              if (places === null || entry !== this.active) break;
              if (!/^(?:[0-9]|1[012])$/.test(places)) { this.panels.toast(label("小数桁") + " 0 – 12"); break; }
              format += places;
            }
            await this.apply({ kind: "format", table, rects: this.selection.ranges, format, columns: this.selection.columns });
          } else {
            const steps: Record<string, Point> = {
              "table.next": [0, 1], "table.previous": [0, -1], "table.down": [1, 0],
              "table.edgeLeft": [0, -1], "table.edgeRight": [0, 1], "table.edgeUp": [-1, 0], "table.edgeDown": [1, 0],
            };
            if (steps[id]) this.navigate(steps[id], false, id.startsWith("table.edge"));
          }
      }
    } catch (error) { this.panels.toast(warning(error)); }
    if (this.active && !this.input) this.select();
  }
}

const plugin = ViewPlugin.fromClass(InlineTables);
export function inlineTableExtension(config: GridConfig): Extension {
  // Transaction filters execute in reverse order. Materialize the virtual
  // paragraph before Markdown synchronization can see text next to a pipe.
  return [gridConfig.of(config), gridState, gridLineNumbers,
    Prec.lowest(gridBoundaryFilter), gridHistoryFilter, tableHistoryAnchors, plugin];
}
export function gridHistoryState(view: EditorView) {
  const grid = view.plugin(plugin), entry = grid?.owner;
  return grid && entry ? { canUndo: grid.session.available(entry.id, false), canRedo: grid.session.available(entry.id, true) } : undefined;
}
export function gridHistory(view: EditorView, action: "undo" | "redo") {
  return view.plugin(plugin)?.replay(action === "redo") ?? false;
}
export function composingGrid(view: EditorView) { return !!view.plugin(plugin)?.composing; }
export function settleGrid(view: EditorView) { return view.plugin(plugin)?.settle() ?? Promise.resolve(true); }
export function activeGrid(view: EditorView) { return !!view.plugin(plugin)?.active; }
export function gridCommand(view: EditorView, id: string) {
  const grid = view.plugin(plugin);
  if (!grid?.active) return false;
  void grid.command(id);
  return true;
}
