import type { GridFunction } from "../../../../contracts/generated";
import type { Point } from "./api";
import { functions, gridModule } from "./api";
import { label } from "./labels";
import { position } from "./panels";
import { button, el } from "./widget";

type Callbacks = {
  commit: (step?: Point) => void;
  cancel: () => void;
  changed: () => void;
  pick: () => void;
  reveal: () => void;
};

export class CellInput {
  readonly frame = el("div", "kg-portal kg-editor");
  readonly area = el("textarea", "kg-input");
  readonly hints = el("div", "kg-portal kg-hints");
  private readonly measure = el("canvas").getContext("2d");
  private choices: GridFunction[] = [];
  private chosen = 0;
  private prefix = "";
  private replacement?: Point;
  private composing = false;
  private lastRect?: DOMRect;
  private pinned = false;
  busy = false;

  constructor(readonly id: number, readonly coord: Point, address: string, value: string, readonly existing: boolean, private events: Callbacks) {
    const { area, frame, hints } = this;
    const back = button("return", address, label("元のセルに戻る"));
    const commit = button("commit", "✓", label("入力を確定"));
    const cancel = button("cancel", "×", label("キャンセル"));
    const pick = button("reference", "▦", label("別表を参照"));
    const fx = button("fx", "ƒx", label("関数を挿入"));
    back.onclick = () => events.reveal();
    commit.onclick = () => events.commit();
    cancel.onclick = () => events.cancel();
    pick.onclick = () => events.pick();
    fx.onclick = () => {
      if (!area.value.startsWith("=")) {
        area.value = "=" + area.value;
        area.setSelectionRange(area.value.length, area.value.length);
      }
      this.changed(true);
      this.focus();
    };
    frame.onpointerdown = e => { if (e.target !== area) e.preventDefault(); };
    hints.onpointerdown = e => e.preventDefault();
    hints.setAttribute("role", "listbox");
    area.setAttribute("aria-label", address);
    area.spellcheck = false;
    area.autocomplete = "off";
    area.rows = 1;
    area.value = value;
    area.onkeydown = e => this.key(e);
    area.oninput = () => { this.replacement = undefined; this.changed(); };
    area.onclick = () => { this.replacement = undefined; this.suggest(); };
    area.addEventListener("compositionstart", () => { this.composing = true; hints.hidden = true; });
    area.addEventListener("compositionend", () => { this.composing = false; this.changed(); });
    frame.append(back, area, fx, pick, commit, cancel);
    document.body.append(frame, hints);
    hints.hidden = true;
    this.focus();
    area.setSelectionRange(value.length, value.length);
    this.suggest();
  }
  get value() { return this.area.value; }
  get inComposition() { return this.composing; }
  get formula() { return this.value.startsWith("="); }
  get canPick() {
    if (!this.formula || this.composing || this.busy) return false;
    const { selectionStart: start, selectionEnd: end } = this.area;
    if (start !== end) return true;
    const before = this.value.slice(0, start).trimEnd();
    return /[=(,+\-*/^&:<>;]$/.test(before) && (before.split('"').length % 2) === 1;
  }
  focus() { this.area.focus({ preventScroll: true }); }
  remove() { this.frame.remove(); this.hints.remove(); }
  private key(e: KeyboardEvent) {
    if (e.isComposing || this.composing || e.keyCode === 229) return;
    if (e.key === "Escape") {
      this.events.cancel();
    } else if (e.key === "F4" && this.formula && !e.altKey) {
      const [text, pos] = JSON.parse(gridModule().grid_cycle(this.value, this.area.selectionEnd)) as [string, number];
      this.area.value = text;
      this.area.setSelectionRange(pos, pos);
      this.changed();
    } else if (this.choices.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      this.chosen = (this.chosen + this.choices.length + (e.key === "ArrowDown" ? 1 : -1)) % this.choices.length;
      this.showChoice();
    } else if (this.choices.length && (e.key === "Tab" || e.key === "Enter" && this.chosen > 0)) {
      this.complete(this.choices[this.chosen]);
    } else if (e.key === "Enter" || e.key === "Tab") {
      const by = e.shiftKey ? -1 : 1;
      this.events.commit(e.key === "Enter" ? [by, 0] : [0, by]);
    } else {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") queueMicrotask(() => this.suggest());
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }
  /** Keep the caret in the original textarea during drag, scroll and IME. */
  setReference(text: string, begin: boolean, add: boolean) {
    const { area } = this;
    if (!this.formula) { area.value = "="; area.setSelectionRange(1, 1); }
    if (begin || !this.replacement) {
      if (add && !this.canPick) area.setRangeText(",", area.selectionEnd, area.selectionEnd, "end");
      this.replacement = [area.selectionStart, area.selectionEnd];
    }
    const [start, end] = this.replacement;
    area.setRangeText(text, start, end, "end");
    this.replacement = [start, start + text.length];
    this.changed();
  }
  private changed(all = false) {
    if (!this.composing) this.suggest(all);
    this.events.changed();
  }
  private complete(fn: GridFunction) {
    const end = this.area.selectionStart;
    const rest = this.value.slice(end);
    this.area.setRangeText(fn.name + (rest.startsWith("(") ? "" : "("), end - this.prefix.length, end, "end");
    this.focus();
    this.changed();
  }
  private suggest(all = false) {
    this.hints.replaceChildren();
    this.hints.hidden = true;
    this.choices = [];
    this.chosen = 0;
    if (!this.formula || this.composing || !this.frame.isConnected) return;
    const left = this.value.slice(0, this.area.selectionStart);
    this.prefix = left.match(/[A-Za-z_][\w.]*$/)?.[0] ?? "";
    if (left.split('"').length % 2 !== 1) return;
    if (this.prefix || all) {
      const start = this.prefix.toUpperCase();
      this.choices = functions().filter(fn => fn.name.startsWith(start)).slice(0, all ? undefined : 8);
      for (const fn of this.choices) {
        const b = button("choose", fn.name + "(" + fn.args + ")", fn.example);
        b.setAttribute("role", "option");
        b.onclick = () => this.complete(fn);
        this.hints.append(b);
      }
      this.showChoice();
    }
    if (!this.choices.length) {
      const call = left.replace(/"([^"]|"")*"/g, "").match(/([A-Za-z_][\w.]*)\([^()]*$/);
      const fn = call && functions().find(f => f.name === call[1].toUpperCase());
      if (fn) {
        this.hints.append(el("strong", "", fn.name + "(" + fn.args + ")"), el("small", "", fn.example));
      }
    }
    this.hints.hidden = !this.hints.childElementCount;
    this.placeHints();
  }
  private showChoice() {
    const info = this.hints.querySelector("small") ?? el("small");
    if (!this.choices.length) return;
    info.textContent = this.choices[this.chosen].example;
    this.hints.prepend(info);
    this.hints.querySelectorAll("button").forEach((b, i) => {
      b.setAttribute("aria-selected", String(i === this.chosen));
      if (i === this.chosen) b.scrollIntoView({ block: "nearest" });
    });
  }
  private placeHints() {
    if (this.hints.hidden) return;
    const { left, top, bottom } = this.frame.getBoundingClientRect();
    position(this.hints, left, bottom + 2, top - 2);
  }
  place(viewport: DOMRect, cell: HTMLElement | null, before: boolean) {
    const { frame, area } = this;
    const rect = cell?.getBoundingClientRect();
    const clip = cell?.closest(".kg-scroll")?.getBoundingClientRect();
    if (rect) this.lastRect = rect;
    const bounds = rect ?? this.lastRect;
    const above = rect ? rect.bottom <= Math.max(viewport.top, (clip?.top ?? 0) + 19) : before;
    this.pinned = !rect || above || rect.top >= Math.min(viewport.bottom, clip?.bottom ?? innerHeight)
      || rect.right <= Math.max(viewport.left, clip?.left ?? 0) || rect.left >= Math.min(viewport.right, clip?.right ?? innerWidth);
    frame.classList.toggle("kg-pinned", this.pinned);
    const left = Math.max(0, viewport.left + 3);
    const right = Math.min(innerWidth - 3, viewport.right - 6);
    const reserve = [...frame.querySelectorAll("button")].reduce((n, b) => n + b.offsetWidth, 0);
    if (this.measure) this.measure.font = getComputedStyle(area).font;
    const text = this.measure?.measureText(area.value.slice(0, 8192)).width ?? area.value.length * 8;
    area.style.width = Math.max(44, Math.min(right - left - reserve, Math.max(bounds?.width ?? 46, Math.ceil(text) + 18))) + "px";
    area.style.height = "24px";
    if (area.scrollHeight > 22) area.style.height = area.scrollHeight + 2 + "px";
    const x = this.pinned ? left : Math.max(left, Math.min(rect!.left, right - frame.offsetWidth));
    const top = Math.max(0, viewport.top + 1);
    const bottom = Math.min(innerHeight, viewport.bottom) - frame.offsetHeight - 2;
    const y = this.pinned ? above ? top : bottom : Math.min(bottom, Math.max(top, rect!.top));
    frame.style.left = x + "px";
    frame.style.top = y + "px";
    this.placeHints();
  }
}
