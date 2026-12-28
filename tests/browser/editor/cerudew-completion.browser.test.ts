import {
  CompletionContext, autocompletion, completionStatus, currentCompletions, selectedCompletion, setSelectedCompletion,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { StateEffect } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { page, userEvent } from "vitest/browser";
import { cerudewInputExtension } from "../../../src/adapters/editor/codeMirrorCerudewInput";
import { getUiLanguage, setUiLanguage } from "../../../src/i18n";
import { afterEach, expect, test, vi } from "vitest";
import { createCodeMirrorCerudewCompletionSource, type CodeMirrorCerudewCompletionSourceOptions } from "../../../src/features/cerudew-completion/adapter/codeMirrorCerudewCompletionSource";
import { createCodeMirrorCerudewCompletionExtension } from "../../../src/features/cerudew-completion/adapter/codeMirrorCerudewCompletionExtension";
import { createCodeMirrorCerudewValidationExtension } from "../../../src/features/cerudew-completion/adapter/codeMirrorCerudewValidationExtension";
import { createCodeMirrorCerudewScopeDisplayExtension } from "../../../src/features/cerudew-scope-display/adapter/codeMirrorCerudewScopeDisplayExtension";
import { validateCerudewDocument } from "../../../src/features/cerudew-completion/core/validateCerudewDirective";
import { gridEdit, gridState } from "../../../src/features/table-assist/adapter/grid/state";

let view: EditorView;
afterEach(() => { view?.destroy(); });

function mount(source: string) {
  const completion = createCodeMirrorCerudewCompletionSource();
  const cursor = source.indexOf("¦");
  view = new EditorView({
    parent: document.body,
    doc: source.replace("¦", ""),
    selection: { anchor: cursor },
    extensions: [
      autocompletion({ override: [completion] }),
      createCodeMirrorCerudewValidationExtension(),
      createCodeMirrorCerudewScopeDisplayExtension(),
    ],
  });
  return completion(new CompletionContext(view.state, cursor, true, view));
}

test("scope snippet inserts a standalone end marker and displays a single scope rail", async () => {
  const result = await mount("<!--c sc¦ -->\nOutside");
  const item = result?.options.find(option => option.label === "scope row");
  if (!result || !item || typeof item.apply !== "function") throw new Error("Missing scope completion");
  item.apply(view, item, result.from, result.to ?? view.state.selection.main.head);
  const markdown = view.state.doc.toString();
  expect(markdown).toBe("<!--c { layout:row -->\n\n<!-- cerudew } -->\nOutside");
  expect(validateCerudewDocument(markdown)).toEqual([]);
  await vi.waitFor(() => expect(view.dom.querySelectorAll(".cerudew-scope-bar")).toHaveLength(1));
  expect(view.dom.querySelectorAll(".cm-cerudewValidationWarning")).toHaveLength(0);
});

test("Chinese and Korean completion and warning text follow language changes without rewriting the document", async () => {
  const language = getUiLanguage();
  try {
    setUiLanguage("zh");
    const result = await mount("<!-- c { page_direction:sideways -->\n<!-- c 字号¦ -->\nText\n<!-- c } -->");
    const item = result?.options.find(option => option.label === "font_size");
    if (!result || !item || typeof item.apply !== "function") throw new Error("Missing font_size completion");
    expect(item.detail).toBe("字号 · font_size");
    expect(item.section).toBeUndefined();
    const unfiltered = await createCodeMirrorCerudewCompletionSource()(new CompletionContext(view.state, result.from, true, view));
    expect(unfiltered?.options.find(option => option.label === "font_size")?.section).toMatchObject({ name: "文字" });
    const warning = () => view.dom.querySelector<HTMLElement>(".cm-cerudewValidationWarning");
    const range = () => view.dom.querySelector<HTMLElement>(".cerudew-scope-bar");
    await vi.waitFor(() => {
      expect(warning()?.title).toContain("可用值: vertical, horizontal");
      expect(warning()?.getAttribute("aria-label")).toBe(warning()?.title);
      expect(range()?.title).toBe("范围");
    });
    item.apply(view, item, result.from, result.to ?? view.state.selection.main.head);
    const before = view.state.doc.toString();
    expect(before).toContain("<!-- c font_size: -->");
    setUiLanguage("ko");
    view.dispatch({ selection: { anchor: result.from + 3 } });
    await vi.waitFor(() => {
      expect(warning()?.title).toContain("허용되는 값: vertical, horizontal");
      expect(range()?.title).toBe("범위");
    });
    const updated = await createCodeMirrorCerudewCompletionSource()(new CompletionContext(view.state, result.from + 3, true, view));
    expect(updated?.options.find(option => option.label === "font_size")?.detail).toBe("글자 크기 · font_size");
    expect(view.state.doc.toString()).toBe(before);
  } finally {
    setUiLanguage(language);
  }
});

test("aliases complete to canonical names without consuming an existing value", async () => {
  const result = await mount("<!--c bg¦:#fff -->\n![A](a.png)");
  const item = result?.options.find(option => option.label === "block_background");
  if (!result || !item || typeof item.apply !== "function") throw new Error("Missing background completion");
  item.apply(view, item, result.from, result.to ?? view.state.selection.main.head);
  expect(view.state.doc.toString()).toBe("<!--c block_background:#fff -->\n![A](a.png)");
});

test("ruby completion leaves the caret inside the quotes and preserves the selected reading target", async () => {
  const result = await mount("<!-- c { ru¦ -->基板<!-- } -->");
  const item = result?.options.find(option => option.label === "ruby");
  if (!result || !item || typeof item.apply !== "function") throw new Error("Missing ruby completion");
  item.apply(view, item, result.from, result.to ?? view.state.selection.main.head);
  view.dispatch(view.state.replaceSelection("きばん"));
  expect(view.state.doc.toString()).toBe('<!-- c { ruby:"きばん" -->基板<!-- } -->');
});

test("diagnostics mark only invalid numeric input, preserving quoted colons and UTF-16 offsets", async () => {
  await mount('<!-- c toc_title:"📜 code:foo" opacity:2.1¦ -->\nText');
  await vi.waitFor(() => {
    const warnings = view.dom.querySelectorAll(".cm-cerudewValidationWarning");
    expect(warnings).toHaveLength(1);
    expect(warnings[0].textContent).toBe("2.1");
  });
  const offset = view.state.doc.toString().indexOf("2.1");
  view.dispatch({ changes: { from: offset, to: offset + 3, insert: "0.1" } });
  await vi.waitFor(() => expect(view.dom.querySelector(".cm-cerudewValidationWarning")).toBeNull());
});

test("ratio count warning is attached to the nested field and clears after editing the table", async () => {
  await mount("📄\n<!-- c ratio:1,2,3¦ -->\n| A | B |\n| --- | --- |\n| x | y |");
  const warning = () => view.dom.querySelector(".cm-cerudewValidationWarning");
  await vi.waitFor(() => expect(warning()?.textContent).toBe("ratio:1,2,3"));
  const start = view.state.doc.toString().indexOf("| A");
  view.dispatch({ changes: {
    from: start, to: view.state.doc.length, insert: "| A | B | C |\n| --- | --- | --- |\n| x | y | z |",
  } });
  await vi.waitFor(() => expect(warning()).toBeNull());
});

function interactive(input: string, options: CodeMirrorCerudewCompletionSourceOptions & { completionAcceptKey?: "tab" | "enter" } = {}) {
  const at = input.indexOf("¦");
  const source = input.replace("¦", "");
  view = new EditorView({
    parent: document.body,
    doc: source,
    extensions: [
      createCodeMirrorCerudewCompletionExtension({
        markdownFallback: context => ({ from: context.pos, options: [{ label: "Markdown snippet" }] }),
        ...options,
      }),
      cerudewInputExtension(),
      history(),
      keymap.of([...defaultKeymap, ...historyKeymap]),
    ],
  });
  view.focus();
  return { at, source };
}

const wait = (ms = 320) => new Promise(resolve => window.setTimeout(resolve, ms));
const labels = () => currentCompletions(view.state).map(item => item.label);
const waitForOption = (label: string) =>
  vi.waitFor(() => expect(labels()).toContain(label), { timeout: 3000, interval: 20 });
const moveTo = (anchor: number) => view.dispatch({ selection: { anchor } });
const manual = () => userEvent.keyboard("{Control>}{Space}{/Control}");

function sourceTable(content: string, completionAcceptKey: "enter" | "tab" = "enter") {
  const { at, source } = interactive(content, { completionAcceptKey });
  view.dispatch({ effects: StateEffect.appendConfig.of(gridState), selection: { anchor: at } });
  return source;
}

const tableHead = "本文📋\n\n| 数 | 合計 |\n| - | - |\n| 3 | ";

test("source '=' lists functions and accepts a generated pair at the cursor", async () => {
  sourceTable(tableHead + "<!-- c ¦ --> |");
  await userEvent.keyboard("=");
  await waitForOption("SUM");
  expect(labels()).toContain("QUERY");
  expect(labels()).not.toContain("table_calc");
  const sum = currentCompletions(view.state).find(option => option.label === "SUM");
  expect(sum).toMatchObject({ type: "function", info: "=SUM(A2:A4)" });
  expect(sum?.detail).toContain("number");
  await userEvent.keyboard("su");
  await vi.waitFor(() => expect(labels().length > 0 && labels().every(name => name.startsWith("SU"))).toBe(true));
  view.dispatch({ effects: setSelectedCompletion(labels().indexOf("SUM")) });
  await userEvent.keyboard("{Enter}");
  expect(view.state.doc.toString()).toBe(tableHead + "<!-- c =SUM() --> |");
  expect(view.state.selection.main.head).toBe(view.state.doc.toString().indexOf("SUM(") + 4);
  await userEvent.keyboard("A2)");
  expect(view.state.doc.toString()).toBe(tableHead + "<!-- c =SUM(A2) --> |");
});

test("source completion rewrites only a nested function name across automatic recalculation", async () => {
  const source = sourceTable(tableHead + "0<!-- cerudew =IF(A2,s¦xx(A2),0) --> |", "tab");
  await userEvent.keyboard("u");
  await waitForOption("SUM");
  const from = source.indexOf("0<!--");
  view.dispatch({
    changes: { from, to: from + 1, insert: "#NAME?" },
    userEvent: "input.grid", annotations: gridEdit.of({ owner: 1, automatic: true }),
  });
  await waitForOption("SUM");
  view.dispatch({ effects: setSelectedCompletion(labels().indexOf("SUM")) });
  await userEvent.keyboard("{Tab}");
  expect(view.state.doc.toString()).toBe(source.replace("0<!--", "#NAME?<!--").replace("sxx", "SUM"));
});

test("deletion resumes formula completion and Escape survives an automatic patch", async () => {
  sourceTable(tableHead + "0<!-- c =sux¦ --> |");
  await userEvent.keyboard("{Backspace}");
  await waitForOption("SUM");
  await userEvent.keyboard("{Escape}");
  const from = view.state.doc.toString().indexOf("0<!--");
  view.dispatch({
    changes: { from, to: from + 1, insert: "10" },
    userEvent: "input.grid", annotations: gridEdit.of({ owner: 1, automatic: true }),
  });
  await wait();
  expect(completionStatus(view.state)).toBeNull();
  await manual();
  await waitForOption("SUM");
});

test("the editable table directive suggests both parameter names and calculation modes", async () => {
  sourceTable("<!-- c ¦ -->\n| A | B |\n| - | - |\n| 1 | 2 |");
  await userEvent.keyboard("table_");
  await waitForOption("table_name");
  expect(labels()).toContain("table_calc");
  view.dispatch({ effects: setSelectedCompletion(labels().indexOf("table_calc")) });
  await userEvent.keyboard("{Enter}");
  await waitForOption("excel");
  expect(labels()).toContain("google");
  view.dispatch({ effects: setSelectedCompletion(labels().indexOf("google")) });
  await userEvent.keyboard("{Enter}");
  expect(view.state.doc.line(1).text).toContain("table_calc:google");
});

test("changing an existing table_calc value automatically completes the entire value", async () => {
  const source = sourceTable("<!-- c table_calc:¦excel -->\n| A | B |\n| - | - |\n| 1 | 2 |");
  await userEvent.keyboard("g");
  await waitForOption("google");
  view.dispatch({ effects: setSelectedCompletion(labels().indexOf("google")) });
  await userEvent.keyboard("{Enter}");
  expect(view.state.doc.toString()).toBe(source.replace("excel", "google"));
});

test.each([
  tableHead + "¦ |",
  tableHead + "<!-- c =\"¦\" --> |",
  "本文<!-- c ¦ -->",
  "~~~md\n" + tableHead + "<!-- c ¦ --> |\n~~~",
])("function suggestions are restricted to table formulas in %s", async content => {
  sourceTable(content);
  await userEvent.keyboard("=su");
  await wait();
  expect(currentCompletions(view.state).some(option => option.type === "function")).toBe(false);
});

// Advance both the intent debounce and the native CodeMirror completion query.
async function expectQuiet(action: () => void | Promise<void>) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await action();
    await vi.advanceTimersByTimeAsync(500);
    expect(completionStatus(view.state)).toBeNull();
    expect(labels()).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
}

test.each(["{{", "{{}}", "{{pa"])("typing %s suggests variables and replaces the complete pair", async input => {
  const { at } = interactive("本文😀¦");
  moveTo(at);
  view.dispatch({ ...view.state.replaceSelection(input), userEvent: "input.type" });
  await waitForOption("{{page}}");
  expect(currentCompletions(view.state)[0]).toMatchObject({ type: "variable", info: "3" });
  if (input !== "{{pa") {
    expect(labels()).toContain("{{time}}");
    expect(labels()).toContain("{{abs_total}}");
  }
  await userEvent.keyboard("{Enter}");
  expect(view.state.doc.toString()).toBe("本文😀{{page}}");
});

test("typing two braces one key at a time opens variable completion", async () => {
  const { at } = interactive("本文¦");
  moveTo(at);
  await userEvent.keyboard("{{{{");
  await waitForOption("{{page}}");
  await userEvent.keyboard("ti");
  await waitForOption("{{time}}");
  await userEvent.keyboard("{Enter}");
  expect(view.state.doc.toString()).toBe("本文{{time}}");
});

test("variable completion consumes existing braces and respects Markdown literals", async () => {
  const result = await mount("<!-- c { page_role:footer -->\n{{da¦}}\n<!-- c } -->");
  expect(result?.options.map(x => x.label)).toEqual(["{{day}}", "{{date}}", "{{datetime}}"]);
  expect(view.state.sliceDoc(result!.from, result!.to)).toBe("{{da}}");
  view.destroy();
  const abbreviated = await mount("{{AbTt¦}}");
  expect(abbreviated?.options.map(x => x.label)).toEqual(["{{abs_total}}"]);
  for (const input of ["`{{¦}}`", "$a{{¦}}$", "~~~\n{{¦}}\n~~~", "\\{{¦}}", "[link](path/{{¦}})", "<!-- c toc_title:\"{{¦}}\" -->"]) {
    view.destroy();
    const other = await mount(input);
    expect(other?.options.some(x => x.type === "variable") ?? false, input).toBe(false);
  }
});

async function clickAt(offset: number) {
  const rect = view.coordsAtPos(offset)!;
  const content = view.contentDOM.getBoundingClientRect();
  await userEvent.click(view.contentDOM, {
    position: { x: rect.left - content.left + 1, y: (rect.top + rect.bottom) / 2 - content.top },
  });
  expect(view.state.selection.main.head).toBe(offset);
}

test("clicking inside true is silent, explicit completion replaces the whole value, Ctrl+Z restores it", async () => {
  const { at, source } = interactive("<!-- cerudew underline:tr¦ue -->\n本文");
  await expectQuiet(() => clickAt(at));
  await manual();
  await waitForOption("false");
  expect(labels()).toEqual(["true", "false"]);
  await userEvent.keyboard("{ArrowDown}");
  expect(selectedCompletion(view.state)?.label).toBe("false");
  await userEvent.keyboard("{Enter}");
  expect(view.state.doc.toString()).toBe(source.replace("true", "false"));
  await userEvent.keyboard("{Control>}z{/Control}");
  expect(view.state.doc.toString()).toBe(source);
});

test.each([
  ["📄\n<!-- c ra¦ -->\n| A | B | C |\n| --- | --- | --- |", "1:1:1"],
  ["<!-- c width:80% ra¦ -->\n| A | B |\n| --- | --- |", "1:1"],
  ["<!-- c { layout:col ra¦ -->\n![](a)\n![](b)\n\nText\n<!-- } -->", "1:1"],
  ["<!-- c { layout:row ra¦ -->\nA\n\nB\n<!-- } -->", "1:1"],
])("confirming a new ratio key selects one default per track in %s", async (input, value) => {
  const { at, source } = interactive(input);
  moveTo(at);
  await manual();
  await waitForOption("ratio");
  view.dispatch({ effects: setSelectedCompletion(labels().indexOf("ratio")) });
  await userEvent.keyboard("{Enter}");
  expect(view.state.doc.toString()).toBe(input.replace("ra¦", "ratio:" + value));
  const { from, to } = view.state.selection.main;
  expect(view.state.sliceDoc(from, to)).toBe(value);
  await userEvent.keyboard("{Control>}z{/Control}");
  expect(view.state.doc.toString()).toBe(source);
});

test("typing the colon after ratio selects the default for immediate replacement", async () => {
  const { at, source } = interactive("<!-- c { layout:row ratio¦ -->\nA\n\nB\n<!-- } -->");
  moveTo(at);
  await userEvent.keyboard(":");
  expect(view.state.doc.toString()).toBe(source.replace("ratio", "ratio:1:1"));
  await userEvent.keyboard("80px:3");
  expect(view.state.doc.toString()).toBe(source.replace("ratio", "ratio:80px:3"));
});

test.each([
  "<!-- c ratio¦ 3:2 -->\n| A | B |\n| --- | --- |",
  "<!-- c /* ratio¦ */ -->\n| A | B |\n| --- | --- |",
  "<!-- c define:cols ratio¦ -->\n| A | B |\n| --- | --- |",
  "<!-- c ratio¦ -->\nText",
  "```md\n<!-- c ratio¦ -->\n| A | B |\n| --- | --- |\n```",
])("typing a colon leaves existing or unbound ratio text alone in %s", async input => {
  const { at } = interactive(input);
  moveTo(at);
  await userEvent.keyboard(":");
  expect(view.state.doc.toString()).toBe(input.replace("¦", ":"));
});

test("reopening ratio completion inside a physical length preserves the other tracks and comments", async () => {
  const { at, source } = interactive("<!-- c { layout:col ratio:1: /* keep */ 32p¦x:2 -->\nA\n\nB\n\nC\n<!-- c } -->");
  moveTo(at);
  await manual();
  await waitForOption("32pt");
  view.dispatch({ effects: setSelectedCompletion(labels().indexOf("32pt")) });
  await userEvent.keyboard("{Enter}");
  expect(view.state.doc.toString()).toBe(source.replace("32px", "32pt"));
  await userEvent.keyboard("{Control>}z{/Control}");
  expect(view.state.doc.toString()).toBe(source);
});

test("revisiting and editing a parameter stays quiet until a manual request", async () => {
  const { at } = interactive("<!-- c ¦ -->\n本文");
  moveTo(at);
  await userEvent.keyboard("underline:tr");
  await waitForOption("true");
  await expectQuiet(() => moveTo(at + 3));
  await expectQuiet(() => moveTo(at + 12));
  await expectQuiet(() => userEvent.keyboard("u"));
  await expectQuiet(() => userEvent.keyboard("{Backspace}"));
  await expectQuiet(() => userEvent.keyboard("{ArrowLeft}"));
  await manual();
  await waitForOption("false");
  await userEvent.keyboard("{Escape}");
  await expectQuiet(() => clickAt(at + 11));
  await expectQuiet(() => userEvent.keyboard("{Delete}"));
  await userEvent.keyboard("rue stri");
  await waitForOption("strike");
});

test("the description never covers the completion list when the editor shrinks", async () => {
  const { innerWidth, innerHeight } = window;
  const { at } = interactive("<!-- c font_¦ -->\n本文");
  view.dom.style.height = "90vh";
  moveTo(at);
  await manual();
  await waitForOption("font_size");
  const check = async (visible: boolean) => vi.waitFor(() => {
    const list = view.dom.querySelector<HTMLElement>(".cm-tooltip-autocomplete > ul")!;
    const info = view.dom.querySelector<HTMLElement>(".cm-completionInfo")!;
    const a = list.getBoundingClientRect();
    const editor = view.dom.getBoundingClientRect();
    expect(a.width).toBeGreaterThan(0);
    expect(a.left).toBeGreaterThanOrEqual(editor.left - 1);
    expect(a.right).toBeLessThanOrEqual(Math.min(editor.right + 1, window.innerWidth));
    if (getComputedStyle(info).visibility === "hidden" || getComputedStyle(info).display === "none") {
      expect(visible).toBe(false);
      return;
    }
    const b = info.getBoundingClientRect();
    expect(b.left).toBeGreaterThanOrEqual(editor.left - 1);
    expect(b.right).toBeLessThanOrEqual(editor.right + 1);
    expect(b.top).toBeGreaterThanOrEqual(0);
    expect(b.bottom).toBeLessThanOrEqual(window.innerHeight);
    expect(b.right <= a.left || b.left >= a.right || b.bottom <= a.top || b.top >= a.bottom).toBe(true);
  });
  try {
    await check(true);
    view.dom.style.width = "212px";
    view.dom.style.marginLeft = "120px";
    await userEvent.keyboard("{ArrowDown}");
    await check(true);
    view.dom.style.removeProperty("width");
    view.dom.style.removeProperty("margin-left");
    await page.viewport(320, 480);
    await userEvent.keyboard("{ArrowDown}");
    await check(true);
    await page.viewport(230, 160);
    await check(false);
  } finally {
    await page.viewport(innerWidth, innerHeight);
  }
});

test("IME commit during a revisit stays quiet until a manual request", async () => {
  const { at } = interactive("<!-- cerudew underline:tr¦ -->\n本文");
  moveTo(at);
  await expectQuiet(() => {
    view.contentDOM.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    view.dispatch({ ...view.state.replaceSelection("u"), userEvent: "input.type.compose.start" });
    view.contentDOM.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "u" }));
  });
  await manual();
  await waitForOption("false");
});

test("explicit Tab mode commits after arrow selection", async () => {
  const { at, source } = interactive("<!-- c underline:true¦ -->\n本文", { completionAcceptKey: "tab" });
  moveTo(at);
  await manual();
  await waitForOption("false");
  await userEvent.keyboard("{Enter}");
  expect(view.state.doc.toString()).toBe(source.replace("true ", "true\n"));
  moveTo(at - 1);
  await manual();
  await waitForOption("false");
  await userEvent.keyboard("{ArrowDown}{Tab}");
  expect(view.state.doc.toString()).toBe(source.replace("true ", "false\n"));
});

test("typed Cerudew abbreviations keep the highest score selected across categories", async () => {
  const { at } = interactive("<!-- c ¦ -->\n本文");
  moveTo(at);
  await userEvent.keyboard("pama");
  await vi.waitFor(() => expect(selectedCompletion(view.state)?.label).toBe("page_margin"));
  expect(labels()).toContain("page_margin_top");
  await userEvent.keyboard("{Enter}");
  expect(view.state.doc.toString()).toBe("<!-- c page_margin: -->\n本文");
});

test("Enter accepts the first suggestion by default", async () => {
  const { at } = interactive("<!-- c underline:tr¦ -->");
  moveTo(at);
  await manual();
  await waitForOption("true");
  await userEvent.keyboard("{Enter}");
  expect(view.state.doc.toString()).toContain("underline:true");
});

test("Backspace restarts filtering during continuous input after an invalid value", async () => {
  const { at } = interactive("<!-- c ¦ -->\n本文");
  moveTo(at);
  await userEvent.keyboard("underline:x");
  await waitForOption("false");
  await userEvent.keyboard("{Backspace}");
  await waitForOption("false");
  await userEvent.keyboard("tr");
  await waitForOption("true");
  expect(labels()).toEqual(["true"]);
  await userEvent.keyboard("x");
  await waitForOption("false");
  await userEvent.keyboard("{Backspace}");
  await waitForOption("true");
  expect(labels()).toEqual(["true"]);
  await userEvent.keyboard("{Enter}");
  expect(view.state.doc.toString()).toBe("<!-- c underline:true -->\n本文");
});

test("Backspace restarts the key list after an unmatched prefix", async () => {
  const { at } = interactive("<!-- c ¦ -->\n本文");
  moveTo(at);
  await userEvent.keyboard("undex");
  await vi.waitFor(() => expect(completionStatus(view.state)).toBeNull());
  await userEvent.keyboard("{Backspace}");
  await waitForOption("underline");
});

test("a repeated click does not reopen the list or change its filter", async () => {
  const { at } = interactive("<!-- c ¦ -->\n本文");
  moveTo(at);
  await userEvent.keyboard("underline:tr");
  await waitForOption("true");
  expect(labels()).toEqual(["true"]);
  await userEvent.keyboard("{Escape}");
  await expectQuiet(() => clickAt(at + 12));
  await manual();
  await waitForOption("false");
});

test("blurring the editor while reading a path does not open a stale popup", async () => {
  let resolve!: () => void;
  const pending = new Promise<void>(done => { resolve = done; });
  let called = false;
  const { at } = interactive("<!-- c video_poster:a¦ -->\n![movie](movie.mp4)", {
    markdownFilePath: "/test/document.md",
    pathCompletionProvider: async () => {
      called = true;
      await pending;
      return [{ label: "a.png", insertText: "a.png", relativePath: "a.png", entryKind: "file" }];
    },
  });
  moveTo(at);
  await manual();
  await vi.waitFor(() => expect(called).toBe(true));
  view.contentDOM.blur();
  resolve();
  await wait(160);
  expect(completionStatus(view.state)).toBeNull();
});

test("selecting an existing key at column zero preserves its colon and value", async () => {
  const { at, source } = interactive("<!-- cerudew {\n¦underline:true\n-->\n本文\n<!-- cerudew } -->");
  moveTo(at);
  await manual();
  await waitForOption("strike");
  view.dispatch({ effects: setSelectedCompletion(labels().indexOf("strike")) });
  await userEvent.keyboard("{Enter}");
  expect(view.state.doc.toString()).toBe(source.replace("underline", "strike"));
});

test("nested values including quoted values preserve their delimiters and neighbor properties", async () => {
  const { at, source } = interactive('<!-- cerudew {\n page(size:A4 direction:"hori¦zontal" margin:15mm)\n-->\n本文\n<!-- cerudew } -->');
  moveTo(at);
  await manual();
  await waitForOption("vertical");
  view.dispatch({ effects: setSelectedCompletion(labels().indexOf("vertical")) });
  await userEvent.keyboard("{Enter}");
  expect(view.state.doc.toString()).toBe(source.replace("horizontal", "vertical"));
});

test("group insertion places the caret inside the pair and continues to child options", async () => {
  const { at } = interactive("<!-- cerudew {\n pa¦\n-->\n本文\n<!-- cerudew } -->");
  moveTo(at);
  await manual();
  await waitForOption("page()");
  view.dispatch({ effects: setSelectedCompletion(labels().indexOf("page()")) });
  await userEvent.keyboard("{Enter}");
  await waitForOption("direction");
  const text = view.state.doc.toString();
  expect(text).toContain("page()");
  expect(view.state.selection.main.head).toBe(text.indexOf("page(") + 5);
  await userEvent.keyboard(")");
  expect(view.state.doc.toString()).toBe(text);
  expect(view.state.selection.main.head).toBe(text.indexOf("page(") + 6);
});

test("an individual padding component is replaced without moving adjacent values or comments", async () => {
  const { at, source } = interactive("<!-- c padding:2mm 1¦5mm 6mm /* fixed */ -->\n本文");
  moveTo(at);
  await manual();
  await waitForOption("20mm");
  view.dispatch({ effects: setSelectedCompletion(labels().indexOf("20mm")) });
  await userEvent.keyboard("{Enter}");
  expect(view.state.doc.toString()).toBe(source.replace("15mm", "20mm"));
});

test("manual completion inside inactive Cerudew expressions never leaks Markdown snippets", async () => {
  const { at, source } = interactive("<!-- cerudew {\n // under¦line:true\n bad:unknown\n-->\n本文\n<!-- cerudew } -->");
  for (const position of [at, source.indexOf("unknown") + 2]) {
    moveTo(position);
    await userEvent.keyboard("{Control>}{Space}{/Control}");
    await wait();
    expect(labels()).toEqual([]);
  }
  moveTo(source.indexOf("本文") + 1);
  await userEvent.keyboard("{Control>}{Space}{/Control}");
  await waitForOption("Markdown snippet");
});

test("IME composition cancels visible options and resumes only after commit", async () => {
  const { at } = interactive("<!-- cerudew underline:¦ -->\n本文");
  moveTo(at);
  await manual();
  await waitForOption("true");
  view.contentDOM.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
  view.dispatch({ ...view.state.replaceSelection("t"), userEvent: "input.type.compose.start" });
  await wait();
  expect(completionStatus(view.state)).toBeNull();
  view.contentDOM.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "t" }));
  await waitForOption("true");
});

test("a slow path result cannot replace suggestions for a newly edited prefix", async () => {
  const requests: string[] = [];
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  const { at } = interactive("<!-- cerudew video_poster:a¦ -->\n![movie](movie.mp4)", {
    markdownFilePath: "/test/document.md",
    pathCompletionProvider: async ({ input }) => {
      requests.push(input);
      if (requests.length === 1) await delayed;
      return [{ label: input + ".png", insertText: input + ".png", relativePath: input + ".png", entryKind: "file" }];
    },
  });
  moveTo(at);
  await manual();
  await vi.waitFor(() => expect(requests.length).toBe(1));
  await userEvent.keyboard("b");
  await waitForOption("ab.png");
  release();
  await wait(100);
  expect(labels()).toEqual(["ab.png"]);
});
