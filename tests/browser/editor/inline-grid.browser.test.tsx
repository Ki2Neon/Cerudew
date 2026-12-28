import { EditorView } from "@codemirror/view";
import { currentCompletions, selectedCompletion, setSelectedCompletion } from "@codemirror/autocomplete";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../../src/App.css";
import { activeGrid, composingGrid, gridCommand, gridHistory, gridHistoryState, settleGrid } from "../../../src/features/table-assist/adapter/grid/controller";
import { markdownTableCommands } from "../../../src/features/table-assist/adapter/codeMirrorMarkdownTableEditExtension";
import { gridState } from "../../../src/features/table-assist/adapter/grid/state";
import { ShortcutProvider } from "../../../src/ui/shortcuts";
import { DesktopMarkdownInput } from "../../../src/ui/components/DesktopMarkdownInput";

const sample = "計画\n\n| 項目 | 担当 | 状態 |\n| --- | --- | --- |\n| CAN通信 | FW | 10 |\n| USB-PD | HW | 20 |\n| 単体テスト | FW | 30 |\n\n本文\n\n| 合計 | 予算 |\n| - | - |\n| 0 | 100 |\n\n末尾";
let dispose = () => {};
afterEach(() => dispose());
const get = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const block = (id: number) => '.kg-block[data-grid="' + id + '"]';
const cell = (id: number, address: string) => get(block(id) + ' [aria-label="' + address + '"]');
const area = () => get<HTMLTextAreaElement>(".kg-input");
const key = (value: string) => userEvent.keyboard(value);
const press = (el: HTMLElement, type = "pointerdown", opts: PointerEventInit = {}) => {
  el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, buttons: 1, ...opts }));
};
const click = (el: HTMLElement, opts: PointerEventInit = {}) => {
  press(el, "pointerdown", opts);
  press(el, "pointerup", opts);
};
const clickCell = (id: number, address: string) => click(cell(id, address));
const frames = async () => { for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame); };

async function mount(content = sample, enabled = true, defaultTableCalc: "excel" | "google" = "excel") {
  const host = document.createElement("div");
  host.className = "edit-section__editor";
  host.style.cssText = "height:550px;width:780px";
  document.body.append(host);
  const root = createRoot(host);
  dispose = () => { flushSync(() => root.unmount()); host.remove(); };
  flushSync(() => root.render(<ShortcutProvider><DesktopMarkdownInput document={{ key: "test", content }} appThemeId="vscode-dark"
    editFontId="Consolas" inlineTables={enabled} defaultTableCalc={defaultTableCalc} lineWrappingEnabled showLineNumbers multiCursorModifier="alt" onTransaction={() => {}} /></ShortcutProvider>));
  const view = EditorView.findFromDOM(host.querySelector(".cm-content")!)!;
  const text = () => view.state.doc.toString();
  await frames();
  return { view, text };
}

test("inline grid matches the example, source toggles independently without history", async () => {
  const { view, text } = await mount();
  expect(document.querySelectorAll(".kg-table")).toHaveLength(2);
  expect(cell(1, "A1").textContent).toBe("項目");
  expect(cell(1, "A2").textContent).toBe("CAN通信");
  expect(cell(1, "A2").getBoundingClientRect().height).toBe(24);
  expect(get(".kg-index").getBoundingClientRect().height).toBe(19);
  expect(getComputedStyle(cell(1, "A2")).fontSize).toBe("13px");
  expect(getComputedStyle(get(block(1) + " .kg-toggle")).visibility).toBe("visible");
  clickCell(1, "A2");
  expect(activeGrid(view)).toBe(true);
  click(get(block(1) + " .kg-toggle"));
  expect(view.state.field(gridState).entries.map(e => e.inline)).toEqual([false, true]);
  expect(get(".kg-source-toggle")).toBeTruthy();
  expect(text()).toBe(sample);
  click(get(".kg-source-toggle"));
  expect(text()).toBe(sample);
  expect(gridHistoryState(view)).toEqual({ canUndo: false, canRedo: false });
});

test("Backspace at the end of the document cannot delete the last inline table", async () => {
  const original = "本文\n\n<!-- c table_name:\"予定\" -->\n| A | B |\n| - | - |\n| 1 | 2 |";
  const { text, view } = await mount(original);
  await userEvent.click(cell(1, "A2"));
  await key("{Escape}");
  expect(activeGrid(view)).toBe(false);
  await key("{Backspace}");
  expect(text()).toBe(original);
  expect(cell(1, "A2").textContent).toBe("1");
});

const minimal = "| A | B |\n| --- | --- |\n| 1 | 2 |";

test("a source table without parameters gets a virtual toolbar and an undoable add button", async () => {
  const { view, text } = await mount(minimal, false);
  const add = get(".kg-parameters");
  const toggle = get(".kg-source-toggle");
  const first = get(".cm-edit-table");
  expect(toggle.getBoundingClientRect().left - add.getBoundingClientRect().right).toBeCloseTo(6, 0);
  expect(toggle.getBoundingClientRect().bottom).toBeLessThanOrEqual(first.getBoundingClientRect().top);
  expect(getComputedStyle(first).marginInlineStart).toBe("0px");
  expect(text()).toBe(minimal);
  expect(view.state.doc.lines).toBe(3);
  await userEvent.click(add);
  await vi.waitFor(() => expect(get(".kg-parameters")).toBeFalsy());
  const parameter = view.state.doc.line(1);
  expect(parameter.text).toContain('table_name:"表1"');
  expect(parameter.text).toContain("table_calc:excel");
  expect(view.state.doc.lines).toBe(4);
  expect(view.state.selection.main.head).toBe(parameter.to);
  expect(view.state.field(gridState).entries[0].data.parameterEnd).toBe(parameter.to);
  expect(get(".kg-source-toggle").closest(".cm-line")?.textContent).toContain('table_name:"表1"');
  expect(gridHistory(view, "undo")).toBe(true);
  expect(text()).toBe(minimal);
  expect(get(".kg-parameters")).toBeTruthy();
  expect(gridHistory(view, "redo")).toBe(true);
  expect(get(".kg-parameters")).toBeFalsy();
  expect(view.state.doc.line(1).text).toBe(parameter.text);
});

test("a mixed table directive stays editable with its source toggle after prose changes", async () => {
  const directive = '<!-- c ratio:1:2 table_name:"予定" table_calc:google -->';
  const original = "本文\n\n" + directive + "\n" + minimal;
  const { view, text } = await mount(original, false);
  expect(get(".kg-parameters")).toBeFalsy();
  view.dispatch({ changes: { from: 1, insert: "📅" }, userEvent: "input.type" });
  expect(view.state.field(gridState).entries[0].data.parameterEnd).toBe(view.state.doc.line(3).to);
  const toggle = get(".kg-source-toggle");
  expect(toggle.closest(".cm-line")?.textContent).toContain(directive);
  expect(toggle.getBoundingClientRect().left).toBeGreaterThanOrEqual(view.coordsAtPos(view.state.doc.line(3).to, -1)!.left);
  click(toggle);
  expect(get(".kg-name").textContent).toBe("予定");
  expect(get(".kg-dialect").textContent).toBe("Google");
  expect(text()).toBe(original.replace("本文", "本📅文"));
});

test("inline table rename preserves selection, updates references and replays as one grid edit", async () => {
  // Replay realigns the referring table when it rewrites its formula.
  // Start with aligned source so full-document equality also checks that width.
  const src = '<!-- c table_name:"Items" table_calc:excel -->\n' + minimal +
    '\n\n<!-- c table_name:"Report" table_calc:excel -->\n| A                     |\n| --------------------- |\n| 1<!-- c =Items!A2 --> |';
  const { view, text } = await mount(src);
  clickCell(1, "B2");
  await userEvent.click(get(".kg-name"));
  const field = get<HTMLInputElement>(".kg-bar .kg-name-input");
  expect(get(".kg-dialog")).toBeFalsy();
  expect(document.activeElement).toBe(field);
  expect(field.value.substring(field.selectionStart!, field.selectionEnd!)).toBe("Items");
  await key("Prices{Enter}");
  await vi.waitFor(() => expect(get(".kg-name").textContent).toBe("Prices"));
  const renamed = text();
  expect(renamed).toContain("=Prices!A2");
  expect(get(".kg-name-input")).toBeFalsy();
  expect(document.activeElement).toBe(get(".kg-table"));
  expect(cell(1, "B2").classList.contains("kg-current")).toBe(true);
  expect(gridHistory(view, "undo")).toBe(true);
  expect(text()).toBe(src);
  expect(gridHistory(view, "redo")).toBe(true);
  expect(text()).toBe(renamed);
});

test("inline rename rejects invalid drafts, handles IME and native clipboard, and supports Escape and Save", async () => {
  const src = '<!-- c table_name:"Items" table_calc:excel -->\n' + minimal +
    '\n\n<!-- c table_name:"Report" table_calc:excel -->\n' + minimal;
  const { view, text } = await mount(src);
  clickCell(1, "A2");
  expect(gridCommand(view, "name")).toBe(true);
  const field = get<HTMLInputElement>(".kg-name-input");
  const data = new DataTransfer();
  data.setData("text/plain", "copy");
  for (const type of ["copy", "cut", "paste"]) {
    expect(field.dispatchEvent(new ClipboardEvent(type, { bubbles: true, cancelable: true, clipboardData: data }))).toBe(true);
  }
  field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
  field.value = "未確定";
  await key("{Enter}");
  expect(composingGrid(view)).toBe(true);
  expect(await settleGrid(view)).toBe(false);
  expect(text()).toBe(src);
  field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  await key("{Escape}");
  expect(get(".kg-name-input")).toBeFalsy();
  expect(gridHistoryState(view)?.canUndo).toBe(false);
  click(get(".kg-name"));
  const next = get<HTMLInputElement>(".kg-name-input");
  for (const invalid of ["", "x!", "report"]) {
    next.value = invalid;
    next.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await key("{Enter}");
    await vi.waitFor(() => expect(next.getAttribute("aria-invalid")).toBe("true"));
    expect(document.activeElement).toBe(next);
    expect(text()).toBe(src);
  }
  next.value = "単価";
  expect(await settleGrid(view)).toBe(true);
  expect(text()).toContain('table_name:"単価"');
  expect(get(".kg-name-input")).toBeFalsy();
  expect(gridHistory(view, "undo")).toBe(true);
  expect(text()).toBe(src);
});

test("blur confirms a name once and lets the next control keep focus", async () => {
  const { view, text } = await mount(minimal);
  click(get(".kg-name"));
  const field = get<HTMLInputElement>(".kg-name-input");
  field.value = "予定";
  const outside = document.createElement("button");
  document.body.append(outside);
  try {
    outside.focus();
    await vi.waitFor(() => expect(text()).toContain('table_name:"予定"'));
    expect(document.activeElement).toBe(outside);
    expect(get(".kg-name-input")).toBeFalsy();
  } finally { outside.remove(); }
  clickCell(1, "A1");
  expect(gridHistory(view, "undo")).toBe(true);
  expect(text()).toBe(minimal);
  expect(gridHistoryState(view)?.canUndo).toBe(false);
});

test("source typing keeps the caret in the edited cell and leaves other tables and history alone", async () => {
  const raw = "|A|B|\n|-|-|\n|x|y|";
  const original = raw + "\n\n" + raw + "\n\nbody";
  const { view, text } = await mount(original, false);
  const at = raw.indexOf("x") + 1;
  view.dispatch({ selection: { anchor: at } });
  view.focus();
  await key("ab");
  const meta = '<!-- c table_name:"表1" table_calc:excel -->\n';
  await vi.waitFor(() => expect(text().startsWith(meta)).toBe(true));
  const first = text();
  expect(first).toBe(meta + "| A   | B   |\n| --- | --- |\n| xab | y   |\n\n" + raw + "\n\nbody");
  await key(" cd");
  expect(text()).toBe(meta + "| A      | B   |\n| ------ | --- |\n| xab cd | y   |\n\n" + raw + "\n\nbody");
  expect(view.state.selection.main.head).toBe(text().indexOf("xab cd") + 6);
  await key("{Control>}z{/Control}");
  expect(text()).toBe(first);
  await key("{Control>}z{/Control}");
  expect(text()).toBe(original);
  await key("{Control>}yy{/Control}");
  expect(text()).toContain("xab cd");
});

test("a new formula keeps its suggestions while the first calculation adds table metadata", async () => {
  const { view, text } = await mount("| A | B |\n| --- | --- |\n| 12 | <!-- c  --> |", false);
  view.focus();
  view.dispatch({ selection: { anchor: text().indexOf("<!-- c ") + 7 } });
  await key("=");
  await vi.waitFor(() => {
    expect(text()).toContain('#ERROR!<!-- c = -->');
    expect(text()).toContain('table_name:"表1" table_calc:excel');
    expect(currentCompletions(view.state).some(c => c.label === "SUM")).toBe(true);
  });
  expect(view.state.selection.main.head).toBe(text().indexOf("<!-- c =") + 8);
  await key("su");
  await vi.waitFor(() => {
    expect(text()).toContain("#NAME?<!-- c =su -->");
    expect(currentCompletions(view.state).some(item => item.label === "SUM")).toBe(true);
  });
  const sum = currentCompletions(view.state).findIndex(item => item.label === "SUM");
  view.dispatch({ effects: setSelectedCompletion(sum) });
  await key("{Enter}");
  await vi.waitFor(() => expect(text()).toContain("#ERROR!<!-- c =SUM() -->"));
  expect(view.state.selection.main.head).toBe(text().indexOf("SUM(") + 4);
  await key("A2)");
  await vi.waitFor(() => expect(text()).toContain("12<!-- c =SUM(A2) -->"));
  expect(view.state.selection.main.head).toBe(text().indexOf("SUM(A2)") + 7);
});

test("live formula errors keep the caret and accept a replacement without losing the arguments", async () => {
  const src = "📋\n\n<!-- c table_calc:excel -->\n| A | B | C |\n|-|-|-|\n| 123456 | 123456<!-- c =SUM(A2) --> | 123457<!-- c =B2+1 --> |";
  const { view, text } = await mount(src, false);
  const cursor = () => view.state.selection.main.head;
  view.focus();
  view.dispatch({ selection: { anchor: text().indexOf("SUM(") + 3 } });
  await key("{Backspace}");
  await vi.waitFor(() => {
    expect(text()).toContain("#NAME?<!-- c =SU(A2) -->");
    expect(text()).toContain('table_name:"表1"');
    expect(cursor()).toBe(text().indexOf("=SU(") + 3);
    expect(currentCompletions(view.state).some(item => item.label === "SUM")).toBe(true);
  });
  const sum = currentCompletions(view.state).findIndex(item => item.label === "SUM");
  view.dispatch({ effects: setSelectedCompletion(sum) });
  expect(selectedCompletion(view.state)?.label).toBe("SUM");
  await key("{Enter}");
  await vi.waitFor(() => expect(text()).toContain("123456<!-- c =SUM(A2) -->"));
  expect(text()).toContain("123457<!-- c =B2+1 -->");
  expect(cursor()).toBe(text().indexOf("=SUM(") + 4);
  await key("{Escape}");
  const pos = text().indexOf("=SUM(") + 5;
  view.dispatch({ selection: { anchor: pos, head: pos + 2 } });
  await key("9");
  await vi.waitFor(() => expect(text()).toContain("9<!-- c =SUM(9) -->"));
  expect(cursor()).toBe(text().indexOf("SUM(9") + 5);
  await key("00000");
  await vi.waitFor(() => expect(text()).toContain("900000<!-- c =SUM(900000) -->"));
  expect(cursor()).toBe(text().indexOf("SUM(900000") + 10);
});

test("source recalculation maps an active selection and the selected completion across value and raw changes", async () => {
  const src = '<!-- c table_name:"Data" table_calc:excel -->\n| A | B |\n|-|-|\n|1|1<!-- cerudew =SUM(A2) -->|';
  const { view, text } = await mount(src, false);
  view.focus();
  const start = text().indexOf("SUM");
  view.dispatch({ changes: { from: start, to: start + 3, insert: "SIN" },
    selection: { anchor: start + 6, head: start + 4 }, userEvent: "input.type" });
  await vi.waitFor(() => expect(text()).toContain("<!-- cerudew =SIN(A2) --><!-- c @raw:"));
  const { anchor, head } = view.state.selection.main;
  expect(anchor).toBe(text().indexOf("SIN(A2") + 6);
  expect(head).toBe(anchor - 2);
  expect(view.state.sliceDoc(head, anchor)).toBe("A2");
  const offset = text().indexOf("SIN");
  view.dispatch({ changes: { from: offset, to: offset + 3, insert: "SU" },
    selection: { anchor: offset + 2 }, userEvent: "input.type" });
  await vi.waitFor(() => expect(currentCompletions(view.state).some(c => c.label === "SUMIF")).toBe(true));
  const chosen = currentCompletions(view.state).findIndex(c => c.label === "SUMIF");
  view.dispatch({ effects: setSelectedCompletion(chosen) });
  await vi.waitFor(() => expect(text()).toContain("#NAME?<!-- cerudew =SU(A2) -->"));
  expect(selectedCompletion(view.state)?.label).toBe("SUMIF");
  expect(view.state.selection.main.head).toBe(text().indexOf("=SU(") + 3);
});

test("automatic calculation that grows another column keeps the source cursor attached to its cell", async () => {
  const original = "|A|B|\n|-|-|\n|1|2<!-- c =A2*2 -->|";
  const { view, text } = await mount(original, false);
  view.focus();
  view.dispatch({ selection: { anchor: text().indexOf("1") + 1 } });
  await key("000");
  await vi.waitFor(() => expect(text()).toContain("2000<!-- c =A2*2 -->"));
  expect(view.state.selection.main.head).toBe(text().indexOf("1000") + 4);
  await key("{Control>}z{/Control}");
  expect(text()).toBe(original);
});

test("copying a merged table from the corner survives switching documents, pasting and undo", async () => {
  const source = '<!-- c table_name:"List" ratio:2:1 -->\n| A | B |\n|-|-|\n|x|<|\n|^|<|';
  await mount(source);
  click(get('th[data-row="-1"][data-col="-1"]'));
  const clipboardData = new DataTransfer();
  document.activeElement!.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, clipboardData }));
  expect(clipboardData.getData("text/plain")).toBe("A\tB\nx\t\n\t");
  dispose();
  const { view, text } = await mount("before replace after");
  view.focus();
  view.dispatch({ selection: { anchor: 6, head: 15 } });
  view.contentDOM.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }));
  await frames();
  expect(text()).toMatch(/^before\n\n<!-- c table_name:"List" ratio:2:1 -->/);
  expect(text().endsWith("\n\nafter")).toBe(true);
  expect(get<HTMLTableCellElement>('.kg-cell[aria-label="A2"]').colSpan).toBe(2);
  expect(get<HTMLTableCellElement>('.kg-cell[aria-label="A2"]').rowSpan).toBe(2);
  await key("{Control>}z{/Control}");
  expect(text()).toBe("before replace after");
});

test("pasting before the first table leaves its cell history with the original", async () => {
  const { view } = await mount(minimal);
  clickCell(1, "A2");
  await key("91{Enter}{Control>}a{/Control}");
  const clipboardData = new DataTransfer();
  document.activeElement!.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, clipboardData }));
  await key("{Shift>}{Escape}{/Shift}");
  expect(view.state.selection.main.head).toBe(0);
  view.contentDOM.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }));
  await frames();
  const ids = () => view.state.field(gridState).entries.map(e => e.id);
  expect(ids()).toEqual([2, 1]);
  await key("{Control>}z{/Control}");
  expect(ids()).toEqual([1]);
  await key("{Control>}y{/Control}");
  expect(ids()).toEqual([2, 1]);
  clickCell(2, "A2");
  expect(gridHistoryState(view)?.canUndo).toBe(false);
  clickCell(1, "A2");
  await key("{Control>}z{/Control}");
  expect(cell(1, "A2").textContent).toBe("1");
  expect(cell(2, "A2").textContent).toBe("91");
});

test("vertical arrows respect wrapped paragraphs, and horizontal arrows skip merged cells", async () => {
  const before = "abcdefghij".repeat(28);
  const source = before + "\n| A | B |\n|-|-|\n|x|<|\n|^|<|\n|z|w|\nend";
  const { view, text } = await mount(source);
  view.focus();
  view.dispatch({ selection: { anchor: 2 } });
  await key("{ArrowDown}");
  expect(activeGrid(view)).toBe(false);
  expect(view.state.selection.main.head).toBeGreaterThan(2);
  view.dispatch({ selection: { anchor: before.length } });
  await key("{ArrowRight}{ArrowRight}{ArrowRight}");
  expect(get(".kg-current").getAttribute("aria-label")).toBe("A2");
  await key("{ArrowRight}");
  expect(get(".kg-current").getAttribute("aria-label")).toBe("A4");
  await key("{ArrowLeft}");
  expect(get(".kg-current").getAttribute("aria-label")).toBe("A2");
  expect(text()).toBe(source);
});

test("arrows keep the original column through merges and enter the last visible cell in reverse", async () => {
  const { view } = await mount("before\n|A|B|\n|-|-|\n|x|<|\n|z|w|\n|u|^|\nafter");
  const current = () => get(".kg-current").getAttribute("aria-label");
  clickCell(1, "B1");
  await key("{ArrowDown}");
  expect(current()).toBe("A2");
  await key("{ArrowDown}");
  expect(current()).toBe("B3");
  await key("{ArrowUp}{ArrowUp}");
  expect(current()).toBe("B1");
  clickCell(1, "A4");
  await key("{ArrowRight}");
  expect(activeGrid(view)).toBe(false);
  await key("{ArrowLeft}");
  expect(current()).toBe("A4");
});

test("typing below an unbounded inline table does not format it or add a column", async () => {
  const raw = "A|B\n-|-\nx|y";
  const { view, text } = await mount(raw);
  clickCell(1, "B2");
  await key("{ArrowRight}body");
  expect(text()).toBe(raw + "\nbody");
  expect(activeGrid(view)).toBe(false);
  await key("{Control>}z{/Control}");
  expect(text()).toBe(raw);
});

function checkNumbers(id: number, numbers: number[]) {
  const labels = [...document.querySelectorAll<HTMLElement>('.kg-line-numbers[data-table-id="' + id + '"] > span')];
  expect(labels.map(n => Number(n.textContent))).toEqual(numbers);
  const midpoint = (node: HTMLElement) => {
    const { top, bottom } = node.getBoundingClientRect();
    return (top + bottom) / 2;
  };
  labels.forEach((label, r) => {
    const header = get(block(id) + ' th[scope="row"][data-row="' + r + '"]');
    expect(header.textContent).toBe(String(r + 1));
    expect(Math.abs(midpoint(label) - midpoint(header))).toBeLessThan(1);
  });
}

test("gutter positions follow source rows at both edges and in the middle, excluding directives and separators", async () => {
  const content = minimal + '\n\n📄本文\n<!-- c table_name:"日付" -->\n|X|Y|\n|-|-|\n|1|<|\n|^|<|\n\n' + minimal;
  const { view, text } = await mount(content);
  await vi.waitFor(() => {
    checkNumbers(1, [1, 3]);
    checkNumbers(2, [7, 9, 10]);
    checkNumbers(3, [12, 14]);
  });
  view.dispatch({ changes: { from: content.indexOf("📄"), insert: "行\n" }, userEvent: "input.type" });
  await vi.waitFor(() => checkNumbers(2, [8, 10, 11]));
  click(get(block(2) + " .kg-toggle"));
  await frames();
  expect(document.querySelector('.kg-line-numbers[data-table-id="2"]')).toBeNull();
  const pipes = [...view.contentDOM.querySelectorAll(".cm-edit-table .cm-edit-pipe")];
  expect(pipes).toHaveLength(12);
  const x = (pipe: Element) => {
    const range = new Range();
    range.selectNodeContents(pipe);
    return range.getBoundingClientRect().left;
  };
  const toggle = get(".kg-source-toggle").getBoundingClientRect();
  expect(toggle.left).toBeGreaterThanOrEqual(view.contentDOM.getBoundingClientRect().left);
  expect(toggle.bottom).toBeLessThanOrEqual(pipes[0].getBoundingClientRect().top);
  expect(getComputedStyle(get(".cm-edit-table")).marginInlineStart).toBe("0px");
  for (let i = 3; i < pipes.length; i++) expect(Math.abs(x(pipes[i]) - x(pipes[i % 3]))).toBeLessThan(1);
  expect(text()).toBe(content.replace("📄", "行\n📄"));
});

test("the gutter follows scrolling and virtualized rows", async () => {
  const { view } = await mount("before\n|A|B|\n|-|-|\n" + Array.from({ length: 400 }, (_, i) => "|a|" + i + "|").join("\n") + "\nafter");
  const scroll = get(".kg-scroll");
  scroll.scrollTop = 4700;
  await vi.waitFor(() => {
    const labels = [...view.dom.querySelectorAll<HTMLElement>(".kg-line-numbers > span")];
    expect(labels.length).toBeGreaterThan(5);
    expect(Number(labels[0].textContent)).toBeGreaterThan(190);
    for (const label of labels) {
      const row = Number(label.textContent) - 3;
      const a = label.getBoundingClientRect();
      const b = get('th[data-col="-1"][data-row="' + row + '"]').getBoundingClientRect();
      expect(Math.abs(a.top + a.height / 2 - b.top - b.height / 2)).toBeLessThan(1);
    }
  });
});

test("arrows preserve the text column, wrap between rows and leave only at the outside edges", async () => {
  const paragraph = "abcdefghijklmnopqrstuvwxyz0123456789";
  const { view, text } = await mount(paragraph + "\n" + minimal + "\n" + paragraph);
  const target = cell(1, "B1").getBoundingClientRect();
  const x = target.left + target.width / 2;
  const coords = view.coordsAtPos(0)!;
  const at = view.posAtCoords({ x, y: (coords.bottom + coords.top) / 2 })!;
  const current = () => get(".kg-current").getAttribute("aria-label");
  view.focus();
  view.dispatch({ selection: { anchor: at } });
  await key("{ArrowDown}");
  expect(current()).toBe("B1");
  await key("{ArrowDown}{ArrowDown}");
  expect(activeGrid(view)).toBe(false);
  expect(view.state.selection.main.head).toBe(text().lastIndexOf(paragraph) + at);
  await key("{ArrowUp}");
  expect(current()).toBe("B2");
  await key("{ArrowUp}{ArrowUp}");
  expect(view.state.selection.main.head).toBe(at);
  await key("{ArrowDown}{ArrowRight}");
  expect(current()).toBe("A2");
  await key("{ArrowLeft}");
  expect(current()).toBe("B1");
  await key("{Tab}");
  expect(current()).toBe("A2");
  await key("{Shift>}{Tab}{/Shift}");
  expect(current()).toBe("B1");
  await key("{ArrowLeft}{ArrowLeft}");
  expect(view.state.selection.main.head).toBe(paragraph.length);
  expect(text()).toBe(paragraph + "\n" + minimal + "\n" + paragraph);
});

test("full table clipboard splits prose, renames only self references, and undoes with the body", async () => {
  const source = '<!-- c table_name:"明細" table_calc:google table_number_format:"A=group2" -->\n|商品|金額|\n|-|-:|\n|2|4<!-- c =明細!A2*2 -->|\n\n前後';
  const { view, text } = await mount(source);
  const baseline = text();
  clickCell(1, "A2");
  await key("{Control>}a{/Control}");
  const data = new DataTransfer();
  document.activeElement!.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, clipboardData: data }));
  expect(data.getData("text/plain")).toBe("商品\t金額\n2.00\t4");
  expect(data.getData("application/x-cerudew-grid")).toMatch(/^[a-f0-9-]{36}$/u);
  await key("{Escape}");
  view.dispatch({ selection: { anchor: text().lastIndexOf("後") } });
  const paste = () => view.contentDOM.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
  paste();
  await frames();
  expect(text().startsWith(baseline.slice(0, -1) + "\n\n")).toBe(true);
  expect(text().endsWith("\n\n後")).toBe(true);
  expect(text()).toContain('table_name:"明細_2" table_calc:google table_number_format:"A=group2"');
  expect(text()).toContain("4<!-- c =明細_2!A2*2 -->");
  expect(cell(2, "B2").textContent).toBe("4");
  const result = text();
  await key("{Control>}z{/Control}");
  expect(text()).toBe(baseline);
  await key("{Control>}y{/Control}");
  expect(text()).toBe(result);
  view.dispatch({ selection: { anchor: text().length } });
  data.setData("application/x-cerudew-grid", "invalid");
  paste();
  await frames();
  expect(text()).toBe(result + "商品\t金額\n2.00\t4");
});

test.each([true, false])("exiting a table at a document edge creates a line only when typing (start %s)", async start => {
  const { text, view } = await mount(minimal);
  await userEvent.click(cell(1, "B2"));
  await key(start ? "{Shift>}{Escape}{/Shift}" : "{Escape}");
  await frames();
  const location = view.state.selection.main.head;
  expect(location).toBe(start ? 0 : minimal.length);
  const caret = view.coordsAtPos(location)!;
  const drawn = get(".cm-cursor").getBoundingClientRect();
  const table = get(".kg-table").getBoundingClientRect();
  expect(caret.left).toBeCloseTo(table.left, 0);
  expect(Math.abs(drawn.left - table.left)).toBeLessThan(2);
  expect(drawn.height).toBeLessThan(table.height);
  if (start) expect(caret.bottom).toBeLessThanOrEqual(table.top);
  else expect(caret.top).toBeGreaterThanOrEqual(table.bottom);
  await key(start ? "{Delete}" : "{Backspace}");
  expect(text()).toBe(minimal);
  await key("memo");
  expect(text()).toBe(start ? "memo\n" + minimal : minimal + "\nmemo");
  expect(cell(1, "A2").textContent).toBe("1");
  await key("{Control>}z{/Control}");
  expect(text()).toBe(minimal);
});

test.each([true, false])("the only open side of a table accepts text and pasted lines (start %s)", async start => {
  const original = start ? minimal + "\nnext" : "preface\n" + minimal;
  const { view, text } = await mount(original);
  await userEvent.click(cell(1, "B2"));
  await key(start ? "{Shift>}{Escape}{/Shift}" : "{Escape}");
  await frames();
  const table = get(".kg-table").getBoundingClientRect();
  const cursor = get(".cm-cursor").getBoundingClientRect();
  expect(Math.abs(cursor.left - table.left)).toBeLessThan(2);
  if (start) expect(cursor.bottom).toBeLessThanOrEqual(table.top);
  else expect(cursor.top).toBeGreaterThanOrEqual(table.bottom);
  await key(start ? "{Control>}{Delete}{/Control}" : "{Control>}{Backspace}{/Control}");
  expect(text()).toBe(original);
  await key("先");
  expect(text()).toBe(start ? "先\n" + original : original + "\n先");
  await key("{Control>}z{/Control}");
  expect(text()).toBe(original);
  await userEvent.click(cell(1, "A1"));
  await key(start ? "{Shift>}{Escape}{/Shift}" : "{Escape}");
  const lines = start ? "one\ntwo\n" : "\none\ntwo";
  view.dispatch({ ...view.state.replaceSelection(lines), userEvent: "input.paste" });
  expect(text()).toBe(start ? lines + original : original + lines);
  expect(view.state.selection.main.head).toBe(start ? lines.length - 1 : text().length);
  await key("{Control>}z{/Control}");
  expect(text()).toBe(original);
});

test("guard both breaks of adjacent tables, keeping explicit document deletion and cell clearing", async () => {
  const original = "preface\n" + minimal + "\n\n" + minimal + "\nnext";
  const { view, text } = await mount(original);
  for (const id of [1, 2]) {
    await userEvent.click(cell(id, "B2"));
    await key("{Escape}{Backspace}");
    expect(text()).toBe(original);
    await userEvent.click(cell(id, "B2"));
    await key("{Shift>}{Escape}{/Shift}{Delete}");
    expect(text()).toBe(original);
  }
  view.dispatch({ selection: { anchor: 0, head: original.indexOf(minimal, 10) } });
  await key("{Backspace}");
  expect(text()).toBe(minimal + "\nnext");
  await key("{Control>}z{/Control}");
  expect(text()).toBe(original);
  await userEvent.click(cell(1, "B2"));
  await key("{Backspace}");
  expect(cell(1, "B2").textContent).toBe("");
  expect(get(".kg-table")).toBeTruthy();
});

test.each([true, false])("an empty line created at the edge stays editable (above %s)", async above => {
  const { view, text } = await mount(minimal);
  await userEvent.click(cell(1, "A2"));
  await key(above ? "{Shift>}{Escape}{/Shift}{Enter}" : "{Escape}{Enter}");
  expect([text(), view.state.selection.main.head]).toEqual(above ? ["\n" + minimal, 0] : [minimal + "\n", minimal.length + 1]);
  await key("memo");
  expect(text()).toBe(above ? "memo\n" + minimal : minimal + "\nmemo");
  expect(cell(1, "A2").textContent).toBe("1");
});

test.each([true, false])("moving onto an inline table boundary never joins the pipe row (above %s)", async above => {
  const { view, text } = await mount("before\n" + minimal + "\nafter");
  view.focus();
  view.dispatch({ selection: { anchor: above ? 6 : text().indexOf("after") } });
  await key(above ? "{ArrowRight}" : "{ArrowLeft}");
  await frames();
  const table = get(".kg-table").getBoundingClientRect();
  const cursor = get(".cm-cursor").getBoundingClientRect();
  expect(cursor.left).toBeLessThan(table.right);
  expect(cursor.height).toBeLessThan(table.height);
  expect(activeGrid(view)).toBe(true);
  expect(get(".kg-current").getAttribute("aria-label")).toBe(above ? "A1" : "B2");
  await key(above ? "{ArrowLeft}z" : "{ArrowRight}z");
  expect(text()).toBe("before" + (above ? "z" : "") + "\n" + minimal + "\n" + (above ? "" : "z") + "after");
  expect(text()).toContain("\n" + minimal + "\n");
  expect(cell(1, "A2").textContent).toBe("1");
});

test.each([sample, minimal])("the space to the right preserves text focus and grid selection (%#)", async original => {
  const { view, text } = await mount(original);
  const rect = get(block(1)).getBoundingClientRect();
  const content = view.contentDOM.getBoundingClientRect();
  const margin = () => userEvent.click(view.contentDOM,
    { position: { x: rect.right - content.left + 35, y: rect.top - content.top + rect.height / 2 } });
  view.focus();
  const anchor = original === minimal ? 0 : 1;
  view.dispatch({ selection: { anchor } });
  await margin();
  expect(view.state.selection.main.head).toBe(anchor);
  expect(view.hasFocus).toBe(true);
  await userEvent.click(cell(1, "B2"));
  await margin();
  expect(document.activeElement).toBe(get(".kg-table"));
  expect(cell(1, "B2").classList.contains("kg-current")).toBe(true);
  expect(text()).toBe(original);
});

test("inserted tables take the preference independently of document mode and undo in one step", async () => {
  const original = "<!-- c calc:excel -->\n\n" + minimal + "\n\n";
  const { view, text } = await mount(original, true, "google");
  expect(get(".kg-dialect").textContent).toBe("Excel");
  view.dispatch({ selection: { anchor: original.length } });
  markdownTableCommands["table.insert"](view);
  await key("{ArrowDown}{ArrowRight}{Enter}");
  expect(text()).toContain("table_calc:google");
  expect(get(block(2) + " .kg-dialect").textContent).toBe("Google");
  expect(get(block(1) + " .kg-dialect").textContent).toBe("Excel");
  await key("{Control>}z{/Control}");
  expect(text()).toBe(original);
});

test.each([true, false])("Backspace just after inserting a table leaves the table and mode intact (header only %s)", async headerOnly => {
  const { view, text } = await mount("", true, "google");
  view.focus();
  markdownTableCommands["table.insert"](view);
  await key(headerOnly ? "{Enter}" : "{ArrowDown}{ArrowRight}{Enter}");
  await frames();
  expect(get(".kg-table")).toBeTruthy();
  expect(view.state.selection.main.empty).toBe(true);
  expect(view.state.selection.main.head).toBe(text().length);
  const before = text();
  await key("{Backspace}");
  expect(text()).toBe(before);
  expect(get(".kg-table")).toBeTruthy();
  await key("memo");
  expect(text()).toBe(before + "\nmemo");
  await key("{Control>}z{/Control}");
  expect(text()).toBe(before);
  await key("{Control>}z{/Control}");
  expect(text()).toBe("");
});

test("a partial source selection cannot expand to a full inline table deletion", async () => {
  const { view, text } = await mount(minimal);
  view.focus();
  const anchor = minimal.indexOf("A");
  view.dispatch({ selection: { anchor, head: anchor + 1 } });
  await key("{Backspace}");
  expect(text()).toBe(minimal);
  view.dispatch({ selection: { anchor: 0, head: minimal.length } });
  await key("{Delete}");
  expect(text()).toBe("");
  await key("{Control>}z{/Control}");
  expect(text()).toBe(minimal);
});

test("source mode still accepts ordinary Backspace and Delete inside a table", async () => {
  const { view, text } = await mount(minimal, false);
  const header = '<!-- c table_name:"表1" table_calc:excel -->\n| A   | B   |\n| --- | --- |\n';
  view.focus();
  view.dispatch({ selection: { anchor: minimal.indexOf("1") + 1 } });
  await key("{Backspace}");
  await vi.waitFor(() => expect(text()).toBe(header + "|     | 2   |"));
  view.dispatch({ selection: { anchor: text().indexOf("2") } });
  await key("{Delete}");
  expect(text()).toBe(header + "|     |     |");
});

const action = (id: string) => get<HTMLButtonElement>(`.cerudew-table-menu [data-action="${id}"]`);
function contextMenu(el: HTMLElement, x = 280, y = 64) {
  el.dispatchEvent(new MouseEvent("contextmenu", { button: 2, clientX: x, clientY: y, bubbles: true, cancelable: true }));
  return get(".cerudew-table-menu");
}

test("the grid menu pairs actions, skips disabled items and restores focus to the selected cell", async () => {
  const { text } = await mount();
  const menu = contextMenu(cell(1, "A2"));
  expect(get(".cm-markdownTableContextMenu")).toBeFalsy();
  for (const b of menu.querySelectorAll("button")) {
    expect(b.querySelector("svg path")?.getAttribute("d")).toBeTruthy();
    expect(b.getAttribute("aria-label")).toBeTruthy();
    expect(b.title).toBeTruthy();
  }
  expect(action("table.addRowAbove").offsetTop).toBe(action("table.addRowBelow").offsetTop);
  expect(action("table.moveColumnRight").offsetLeft).toBe(action("table.moveRowDown").offsetLeft);
  expect(action("table.moveRowUp").disabled).toBe(true);
  expect(action("table.moveColumnLeft").disabled).toBe(true);
  expect(action("table.split").disabled).toBe(true);
  expect(action("table.addRowAbove").textContent).toBe("");
  expect(action("copy").textContent).toBeTruthy();
  for (const id of ["table.deleteRow", "table.deleteColumn", "table.clear", "table.split"]) {
    expect(action(id).classList.contains("is-danger")).toBe(true);
  }
  expect(action("table.addRowAbove").title).toContain("Ctrl+Shift+Enter");
  const hint = get(".cerudew-table-menu__hint");
  expect(hint.textContent).toBeTruthy();
  await userEvent.hover(action("table.clear"));
  expect(hint.textContent).toBe(action("table.clear").title);
  action("table.addRowBelow").focus();
  await key("{ArrowRight}");
  expect(document.activeElement).toBe(action("table.moveRowDown"));
  expect(hint.textContent).toBe(action("table.moveRowDown").title);
  await key("{ArrowDown}");
  expect(document.activeElement).toBe(action("table.moveColumnRight"));
  await key("{ArrowUp}{Enter}");
  expect(cell(1, "A3").textContent).toBe("CAN通信");
  expect(cell(1, "A3").classList.contains("kg-current")).toBe(true);
  await key("{Control>}z{/Control}");
  expect(text()).toBe(sample);
  await userEvent.click(get(".kg-menu"));
  await key("{Escape}");
  expect(get(".cerudew-table-menu")).toBeFalsy();
  expect(document.activeElement).toBe(get(".kg-table"));
  await key("{Shift>}{F10}{/Shift}");
  expect(document.activeElement).toBe(action("edit.redo"));
  await key("{Escape}");
  expect(document.activeElement).toBe(get(".kg-table"));
});

test("the dialect button and menu toggle only the target, with no dialog for identical results", async () => {
  const { text } = await mount(sample, true, "google");
  expect(text()).toBe(sample);
  expect(get(".kg-dialect").textContent).toBe("Excel");
  await userEvent.click(get(".kg-dialect"));
  expect(get(".kg-dialog")).toBeFalsy();
  expect(get(".kg-dialect").textContent).toBe("Google");
  expect(get(block(2) + " .kg-dialect").textContent).toBe("Excel");
  expect(text()).toContain("table_calc:google");
  contextMenu(cell(1, "A2"));
  expect(action("dialect").textContent).toBe("Google");
  await userEvent.click(action("dialect"));
  expect(get(".kg-dialect").textContent).toBe("Excel");
  expect(text()).toContain("table_calc:excel");
  expect(get(".kg-dialog")).toBeFalsy();
  await key("{Control>}z{/Control}");
  expect(get(".kg-dialect").textContent).toBe("Google");
  await key("{Control>}z{/Control}");
  expect(text()).toBe(sample);
});

test("the light menu and format grid fit at a narrow viewport edge", async () => {
  const before = document.documentElement.dataset.appTheme;
  const [w, h] = [innerWidth, innerHeight];
  try {
    document.documentElement.dataset.appTheme = "vscode-light";
    await page.viewport(320, 440);
    await mount();
    const menu = contextMenu(cell(1, "B3"), innerWidth - 1, innerHeight - 1);
    const box = menu.getBoundingClientRect();
    expect(box.right).toBeLessThanOrEqual(innerWidth);
    expect(box.bottom).toBeLessThanOrEqual(innerHeight);
    expect(menu.scrollWidth).toBe(menu.clientWidth);
    expect(getComputedStyle(action("table.clear")).color).not.toBe(getComputedStyle(action("format")).color);
    await userEvent.click(action("format"));
    expect(document.querySelectorAll(".kg-panel button svg")).toHaveLength(11);
    expect(action("format-date").offsetTop).toBe(action("format-time").offsetTop);
    expect(action("format-yen").offsetTop).toBe(action("format-euro").offsetTop);
    expect(get(".kg-panel").getBoundingClientRect().bottom).toBeLessThanOrEqual(innerHeight);
    await userEvent.click(action("format-yen"));
    expect(get(".kg-dialog input")).toBeTruthy();
    await key("{Escape}");
  } finally {
    if (before) document.documentElement.dataset.appTheme = before;
    else delete document.documentElement.dataset.appTheme;
    await page.viewport(w, h);
  }
});

test("first formula, range across tables, F4, recalc and independent undo", async () => {
  const { text, view } = await mount();
  clickCell(2, "A2");
  await key("=SUM(");
  expect(area().value).toBe("=SUM(");
  press(cell(1, "C2"));
  press(cell(1, "C4"), "pointermove");
  press(cell(1, "C4"), "pointerup");
  expect(area().value).toContain("C2:C4");
  await key("{F4}){Enter}");
  expect(get(".kg-dialog")).toBeFalsy();
  await vi.waitFor(() => expect(cell(2, "A2").textContent).toBe("60"));
  expect(text()).toContain("calc:excel");
  expect(text()).toContain("table_name:");
  expect(text()).toContain("$C$2:$C$4");
  clickCell(1, "C2");
  await key("40{Enter}");
  expect(cell(2, "A2").textContent).toBe("90");
  await key("{Control>}z{/Control}");
  expect(cell(2, "A2").textContent).toBe("60");
  clickCell(2, "B2");
  await key("150{Enter}");
  clickCell(1, "C2");
  expect(gridHistoryState(view)?.canRedo).toBe(true);
  await key("{Control>}y{/Control}");
  expect(cell(2, "A2").textContent).toBe("90");
  expect(cell(2, "B2").textContent).toBe("150");
});

test("source typing and cell edits share one history while the body stays independent", async () => {
  const { text, view } = await mount();
  view.dispatch({ changes: { from: 0, insert: "先頭" }, selection: { anchor: 1 }, userEvent: "input.type" });
  clickCell(1, "C2");
  await key("30{Enter}");
  click(get(block(1) + " .kg-toggle"));
  const at = text().indexOf("30");
  view.dispatch({ changes: { from: at, to: at + 2, insert: "32" }, selection: { anchor: at + 2 }, userEvent: "input.type" });
  expect(gridHistory(view, "undo")).toBe(true);
  expect(text()).toContain("FW   | 30   |");
  click(get(".kg-source-toggle"));
  await key("{Control>}z{/Control}");
  expect(cell(1, "C2").textContent).toBe("10");
  await key("{Control>}z{/Control}");
  expect(text()).toBe("先頭" + sample);
  expect(gridHistoryState(view)).toEqual({ canUndo: false, canRedo: true });
});

test("Ctrl selection, drag fill and context actions", async () => {
  const { view } = await mount();
  clickCell(1, "C2");
  click(cell(1, "C4"), { ctrlKey: true });
  expect(document.querySelectorAll('.kg-cell[aria-selected=true]')).toHaveLength(2);
  await key("{Delete}");
  expect(cell(1, "C2").textContent).toBe("");
  expect(cell(1, "C3").textContent).toBe("20");
  expect(cell(1, "C4").textContent).toBe("");
  gridHistory(view, "undo");
  press(cell(1, "C2"));
  press(cell(1, "C3"), "pointermove");
  press(cell(1, "C3"), "pointerup");
  await frames();
  press(get(".kg-handle"));
  press(cell(1, "C4"), "pointermove");
  press(cell(1, "C4"), "pointerup");
  get<HTMLButtonElement>(".kg-dialog .kg-apply").click();
  await frames();
  expect(cell(1, "C4").textContent).toBe("30");
  expect(gridCommand(view, "table.addRowBelow")).toBe(true);
  await frames();
  expect(cell(1, "A3").textContent).toBe("");
});

test("a deleted reference recovers on undo, preserving later edits and both redo stacks", async () => {
  const src = '<!-- c calc:excel -->\n\n<!-- c table_name:"明細" -->\n' + sample.slice(sample.indexOf("|")).replace("| 0 | 100 |", "| 10<!-- c =明細!C2 --> | 100 |");
  const { view, text } = await mount(src);
  clickCell(2, "B2");
  await key("150{Enter}");
  clickCell(1, "C2");
  gridCommand(view, "table.deleteRow");
  await frames();
  expect(cell(1, "A2").textContent).toBe("USB-PD");
  expect(text()).toContain("#REF!");
  clickCell(2, "B2");
  await key("200{Enter}");
  clickCell(1, "C2");
  await key("{Control>}z{/Control}");
  expect(text()).toContain("=明細!C2");
  expect(cell(2, "A2").textContent).toBe("10");
  expect(cell(2, "B2").textContent).toBe("200");
  clickCell(2, "B2");
  await key("{Control>}z{/Control}");
  expect(cell(2, "B2").textContent).toBe("150");
  expect(cell(2, "A2").textContent).toBe("10");
  clickCell(1, "C2");
  await key("{Control>}y{/Control}");
  expect(text()).toContain("#REF!");
  clickCell(2, "B2");
  await key("{Control>}y{/Control}");
  expect(cell(2, "B2").textContent).toBe("200");
  expect(text()).toContain("#REF!");
});

test("F2 keeps one editor during composition and scroll, Escape cancels without a step", async () => {
  const { view, text } = await mount(sample + "\n\n" + "行\n\n".repeat(300));
  clickCell(1, "A2");
  await key("{F2}");
  const editor = area();
  expect(editor.value).toBe("CAN通信");
  editor.setSelectionRange(3, 3);
  editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
  editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true }));
  view.scrollDOM.scrollTop = view.scrollDOM.scrollHeight;
  await frames();
  expect(area()).toBe(editor);
  expect(editor.selectionStart).toBe(3);
  expect(get(".kg-editor").classList.contains("kg-pinned")).toBe(true);
  editor.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  view.scrollDOM.scrollTop = 0;
  await frames();
  expect(area()).toBe(editor);
  expect(get(".kg-editor").classList.contains("kg-pinned")).toBe(false);
  await key("{Escape}");
  expect(text().startsWith(sample)).toBe(true);
  expect(gridHistoryState(view)?.canUndo).toBe(false);
});

test("the system clipboard receives values, internal formulas rebase, external text stays literal", async () => {
  const { text } = await mount("<!-- c calc:excel -->\n\n" + sample);
  clickCell(1, "B2");
  await key("=C2+1{Enter}");
  clickCell(1, "B2");
  const data = new DataTransfer();
  document.activeElement!.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, clipboardData: data }));
  expect(data.getData("text/plain")).toBe("11");
  clickCell(1, "B3");
  document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData: data }));
  await frames();
  expect(text()).toContain("21<!-- c =C3+1 -->");
  const external = new DataTransfer();
  external.setData("text/plain", "=C3+1\t5<!-- c =2+3 -->");
  document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData: external }));
  await frames();
  expect(cell(1, "B3").textContent).toBe("=C3+1");
  expect(text()).not.toContain("<!-- c =2+3 -->");
});

test("menu paste keeps formulas only for a matching internal token and an explicit formula paste", async () => {
  const { view, text } = await mount(sample);
  clickCell(1, "B2");
  await key("=C2+1{Enter}");
  clickCell(1, "B2");
  const data = new DataTransfer();
  document.activeElement!.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, clipboardData: data }));
  const plain = data.getData("text/plain");
  const type = "application/x-cerudew-grid";
  const item = (token?: string) => new ClipboardItem({
    "text/plain": new Blob([plain], { type: "text/plain" }),
    ...(token ? { ["web " + type]: new Blob([token], { type }) } : {}),
  });
  const read = vi.spyOn(navigator.clipboard, "read").mockResolvedValueOnce([item()])
    .mockResolvedValueOnce([item(data.getData(type))]);
  const readText = vi.spyOn(navigator.clipboard, "readText").mockResolvedValue(plain);
  try {
    clickCell(1, "B3");
    gridCommand(view, "formula");
    await vi.waitFor(() => expect(cell(1, "B3").textContent).toBe("11"));
    expect(text()).not.toContain("=C3+1");
    gridCommand(view, "formula");
    await vi.waitFor(() => expect(text()).toContain("21<!-- c =C3+1 -->"));
    gridCommand(view, "paste");
    await vi.waitFor(() => expect(cell(1, "B3").textContent).toBe("11"));
    expect(text()).not.toContain("=C3+1");
  } finally {
    read.mockRestore();
    readText.mockRestore();
  }
});

test("native double click and focus route Undo, Redo and Escape to the right owner", async () => {
  const { view, text } = await mount();
  await userEvent.dblClick(cell(1, "B2"));
  expect(area().value).toBe("FW");
  await key("1{Enter}");
  expect(cell(1, "B2").textContent).toBe("FW1");
  await userEvent.click(cell(2, "A2"));
  await key("{Control>}z{/Control}");
  expect(cell(1, "B2").textContent).toBe("FW1");
  await userEvent.click(cell(1, "B2"));
  await key("{Control>}z{/Control}");
  expect(cell(1, "B2").textContent).toBe("FW");
  await key("{Control>}{Shift>}z{/Shift}{/Control}");
  expect(cell(1, "B2").textContent).toBe("FW1");
  await key("{Escape}body");
  expect(text()).toContain("30   |\nbody\n本文");
  expect(activeGrid(view)).toBe(false);
});

test("an unchanged literal starting with = survives F2 and Enter", async () => {
  const { text } = await mount(sample.replace("USB-PD", "=USB-PD"));
  await userEvent.click(cell(1, "A3"));
  await key("{F2}{Enter}");
  expect(get(".kg-dialog")).toBeFalsy();
  expect(area()).toBeFalsy();
  expect(text()).toBe(sample.replace("USB-PD", "=USB-PD"));
});

test("ordinary prose edits keep the virtual grid and preserve its mapping and scroll position", async () => {
  const content = "title\n\n| ID | value |\n| - | - |\n" + Array.from({length: 240}, (_, i) => "| row" + i + " | " + i + " |").join("\n") + "\n\nbody";
  const { view, text } = await mount(content);
  const scroller = get(".kg-scroll");
  scroller.scrollTop = 3200;
  await frames();
  expect(cell(1, "B140").textContent).toBe("138");
  view.dispatch({ changes: { from: 2, insert: "TEST" }, userEvent: "input.type" });
  await frames();
  expect(get(".kg-scroll") === scroller).toBe(true);
  await userEvent.click(cell(1, "B140"));
  await key("1234{Enter}");
  await frames();
  expect(cell(1, "B140").textContent).toBe("1234");
  expect(get(".kg-scroll").scrollTop).toBe(3200);
  expect(text()).toContain("row138 | 1234");
  await userEvent.click(get(".kg-toggle"));
  expect(view.state.doc.lineAt(view.state.selection.main.head).text).toContain("row139");
});

test("manual input column widths clip long lines without touching the Markdown", async () => {
  const src = sample.replace("CAN通信", "X".repeat(180));
  const { text } = await mount(src);
  const th = get('th[data-row="-1"][data-col="0"]');
  const w = th.getBoundingClientRect().width;
  expect(w).toBeLessThan(310);
  const grip = get('[data-resize="0"]');
  press(grip, "pointerdown", { clientX: 300 });
  press(grip, "pointermove", { clientX: 300 - w + 80 });
  press(grip, "pointerup");
  await frames();
  expect(cell(1, "A2").getBoundingClientRect().width).toBeCloseTo(80, 0);
  expect(text()).toEqual(src);
});

test("a source formula in an untagged table uses Excel without prompting and shares Undo", async () => {
  const { text, view } = await mount(sample, false);
  expect(get(".kg-table")).toBeFalsy();
  const pos = text().indexOf("FW | 10") + 2;
  view.dispatch({ changes: { from: pos - 2, to: pos, insert: "0<!-- c =C2*2 -->" },
    selection: { anchor: pos + 4 }, userEvent: "input.type" });
  expect(await settleGrid(view)).toBe(true);
  await vi.waitFor(() => expect(text()).toContain("20<!-- c =C2*2 -->"));
  expect(get(".kg-dialog")).toBeFalsy();
  expect(text()).toContain("calc:excel");
  click(get(".kg-source-toggle"));
  clickCell(1, "B2");
  await key("{Control>}z{/Control}");
  expect(cell(1, "B2").textContent).toBe("FW");
  expect(text()).toBe(sample);
  await key("{Control>}y{/Control}");
  expect(cell(1, "B2").textContent).toBe("20");
});

test("column operations rebase printed ratios together with table Undo and Redo", async () => {
  const src = sample.replace("計画\n\n", "計画\n\n<!-- c ratio:1:3:5 align:center table_name:\"部品\" -->\n");
  const { text, view } = await mount(src);
  clickCell(1, "B2");
  expect(gridCommand(view, "table.addColumnLeft")).toBe(true);
  await frames();
  expect(text()).toContain("ratio:1:1:3:5");
  expect(cell(1, "C2").textContent).toBe("FW");
  await key("{Control>}z{/Control}");
  expect(text()).toBe(src);
  await key("{Control>}y{/Control}");
  expect(text()).toContain("ratio:1:1:3:5");
});

test("the range picker navigates another table without editing it", async () => {
  const { text } = await mount("<!-- c calc:excel -->\n\n" + sample);
  await userEvent.click(cell(2, "A2"));
  await key("=SUM(");
  await userEvent.click(get(".kg-editor .kg-reference"));
  const first = get('.kg-picker .kg-cell[data-row="1"][data-col="2"]');
  const last = get('.kg-picker .kg-cell[data-row="3"][data-col="2"]');
  press(first);
  press(last, "pointermove");
  press(last, "pointerup");
  expect(get(".kg-picker .kg-status").textContent).toContain("C2:C4");
  await userEvent.click(get(".kg-picker .kg-pick"));
  await vi.waitFor(() => expect(area().value).toBe("=SUM(表1!C2:C4"));
  await key("){Enter}");
  await vi.waitFor(() => expect(cell(2, "A2").textContent).toBe("60"));
  expect(text()).toContain("table_name:");
  expect(text()).toContain("CAN通信    | FW   | 10   |");
});

test("body Undo restores a removed table independently of inline edits", async () => {
  const { view, text } = await mount();
  clickCell(2, "B2");
  await key("701{Enter}");
  const end = text().indexOf("本文");
  view.dispatch({ changes: { from: 0, to: end, insert: "short\n\n" },
    selection: { anchor: 2 }, userEvent: "input.paste" });
  view.focus();
  expect(document.querySelectorAll(".kg-table").length).toBe(1);
  await key("{Control>}z{/Control}");
  await frames();
  expect(document.querySelectorAll(".kg-table").length).toBe(2);
  expect(text()).toContain("701");
  const second = view.state.field(gridState).entries[1].id;
  clickCell(second, "B2");
  await key("{Control>}z{/Control}");
  expect(text()).toBe(sample);
});

test("body undo reattaches the removed table's own history", async () => {
  const { view, text } = await mount();
  clickCell(1, "A3");
  await key("abc{Enter}");
  view.dispatch({ changes: { from: 0, to: text().indexOf("本文"), insert: "short\n\n" },
    selection: { anchor: 2 }, userEvent: "input.paste" });
  view.focus();
  await key("{Control>}z{/Control}");
  await frames();
  const first = view.state.field(gridState).entries[0].id;
  expect(cell(first, "A3").textContent).toBe("abc");
  clickCell(first, "A3");
  expect(gridHistoryState(view)?.canUndo).toBe(true);
  await key("{Control>}z{/Control}");
  expect(text()).toBe(sample);
});


test("light table matches the reference on hover and keyboard activation", async () => {
  const { text } = await mount();
  const table = get(block(1));
  table.style.colorScheme = "light";
  const header = getComputedStyle(cell(1,"A1"));
  const index = getComputedStyle(get(".kg-index"));
  const row = getComputedStyle(cell(1,"A2"));
  expect(index.backgroundColor).toBe("rgb(237, 237, 237)");
  expect(index.color).toBe("rgb(102, 102, 102)");
  expect(index.fontSize).toBe("11px");
  expect(header.backgroundColor).toBe("rgb(244, 244, 244)");
  expect(header.fontWeight).toBe("600");
  expect(row.borderTopColor).toBe("rgb(200, 200, 200)");
  expect(row.padding).toBe("2px 6px");
  expect(row.lineHeight).toBe("19px");
  await userEvent.hover(cell(1, "B2"));
  expect(row.backgroundColor).toBe("rgb(250, 250, 250)");
  await userEvent.click(cell(1, "A2"));
  await frames();
  expect(row.backgroundColor).toBe("rgb(240, 246, 255)");
  expect(row.outlineColor).toBe("rgb(57, 120, 189)");
  get(".kg-bar .kg-toggle").focus();
  await key("{Enter}");
  expect(get(".kg-source-toggle")).toBeTruthy();
  expect(text()).toBe(sample);
});

test("a dialect change previews cell differences, can be cancelled and is undoable", async () => {
  const { text } = await mount('<!-- c calc:google -->\n\n| A | B |\n|---|---|\n| 1 | <!-- c =FILTER(A2:A4,A2:A4&lt;3,A2:A4>1) --> |\n| 2 | |\n| 3 | |');
  await vi.waitFor(() => expect(cell(1, "B2").textContent).toBe("2"));
  const before = text();
  const choose = async () => {
    click(get(".kg-dialect"));
    await vi.waitFor(() => expect(get(".kg-dialog .kg-apply")).toBeTruthy());
    expect(get(".kg-dialog").textContent).toContain("B2");
    expect(text()).toBe(before);
  };
  await choose();
  get(".kg-dialog .kg-cancel").click();
  await frames();
  expect(text()).toBe(before);
  await choose();
  get(".kg-dialog .kg-apply").click();
  await vi.waitFor(() => expect(cell(1, "B2").textContent).toBe("1"));
  expect(text()).toContain("table_calc:excel");
  expect(cell(1, "B3").textContent).toBe("2");
  clickCell(1, "B2");
  await key("{Control>}z{/Control}");
  expect(text()).toBe(before);
});

test("on-demand volatile cells survive unrelated edits and F9 does not consume an Undo step", async () => {
  const { view, text } = await mount("<!-- c calc:excel -->\n\n| 乱数 | 日付 | 入力 |\n| - | - | - |\n| <!-- c =RAND() --> | <!-- c =TODAY() --> | a |");
  await vi.waitFor(() => expect(text()).toContain("@v:"));
  const value = () => cell(1, "A2").textContent;
  const first = value();
  expect(Number(first)).toBeGreaterThanOrEqual(0);
  expect(Number(first)).toBeLessThan(1);
  expect(cell(1, "B2").textContent).toMatch(/\d{4}/);
  clickCell(1, "C2");
  await key("b{Enter}");
  expect(value()).toBe(first);
  await key("{F9}");
  await vi.waitFor(() => expect(value()).not.toBe(first));
  const recalculated = value();
  await key("{Control>}z{/Control}");
  expect(cell(1, "C2").textContent).toBe("a");
  expect(value()).toBe(recalculated);
  expect(gridHistoryState(view)).toEqual({ canUndo: false, canRedo: true });
  await key("{Control>}y{/Control}");
  expect(cell(1, "C2").textContent).toBe("b");
  expect(value()).toBe(recalculated);
});

test("disjoint internal copies translate each original formula and preserve a trailing blank", async () => {
  const { text } = await mount("<!-- c calc:excel -->\n\n| A | B | C | D |\n|-|-|-|-|\n| 10 | 100 | <!-- c =A2+1 --> | |\n| 20 | 200 | | |\n| 30 | 300 | <!-- c =A4+1 --> | old |\n| 40 | 400 | | |");
  await vi.waitFor(() => expect(cell(1,"C4").textContent).toBe("31"));
  clickCell(1,"C2");
  click(cell(1,"C4"), { ctrlKey: true });
  click(cell(1,"C5"), { ctrlKey: true });
  const data = new DataTransfer();
  document.activeElement!.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, clipboardData: data }));
  expect(data.getData("text/plain")).toBe("11\n31\n");
  clickCell(1, "D2");
  document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData: data }));
  await frames();
  expect(text()).toContain("101<!-- c =B2+1 -->");
  expect(text()).toContain("201<!-- c =B3+1 -->");
  expect(cell(1,"D4").textContent).toBe("");
  await key("{Control>}z{/Control}");
  expect(cell(1,"D4").textContent).toBe("old");
  expect(cell(1,"D2").textContent).toBe("");
});
