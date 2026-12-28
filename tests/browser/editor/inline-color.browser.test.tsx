import { redo, undo, undoDepth } from "@codemirror/commands";
import { EditorState, StateEffect, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../../src/App.css";
import { APP_THEME_OPTIONS, type AppThemeId } from "../../../src/domain/theme";
import { DesktopMarkdownInput, type MarkdownEditorHandle } from "../../../src/ui/components/DesktopMarkdownInput";

let dispose = () => {};
afterEach(() => { dispose(); vi.restoreAllMocks(); });

function mount(content: string, mobile = false) {
  const host = document.body.appendChild(document.createElement("div"));
  host.style.cssText = "width:min(900px,100%);height:90vh;background:var(--surface)";
  const root = createRoot(host);
  let handle: MarkdownEditorHandle | null = null;
  const originalTheme = document.documentElement.dataset.appTheme;
  const render = (id: AppThemeId = "vscode-dark", key = "color", source = content) => {
    document.documentElement.dataset.appTheme = id;
    flushSync(() => root.render(
      <DesktopMarkdownInput document={{ key, content: source }} appThemeId={id}
        editFontId="monospace" lineWrappingEnabled showLineNumbers multiCursorModifier="alt"
        mobile={mobile} onTransaction={() => {}} onEditorHandleChange={value => { handle = value; }} />,
    ));
  };
  dispose = () => {
    flushSync(() => root.unmount());
    host.remove();
    if (originalTheme) document.documentElement.dataset.appTheme = originalTheme;
    else delete document.documentElement.dataset.appTheme;
  };
  render();
  const view = EditorView.findFromDOM(host.querySelector(".cm-content")!)!;
  const swatches = () => Array.from(host.querySelectorAll<HTMLButtonElement>(".cm-cerudew-swatch"));
  return { view, render, swatches, handle: () => handle!, source: () => view.state.doc.toString() };
}

const picker = () => document.querySelector<HTMLElement>(".cerudew-color-picker");
const code = () => picker()!.querySelector<HTMLInputElement>(":scope > input")!;
const plane = () => picker()!.querySelector<HTMLElement>(".cerudew-color-picker__plane")!;
const channels = () => picker()!.querySelectorAll<HTMLInputElement>(".cerudew-color-picker__channels input");
function control(input: HTMLInputElement | HTMLSelectElement, value: string) {
  const select = input instanceof HTMLSelectElement;
  const prototype = select ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  flushSync(() => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event(select ? "change" : "input", { bubbles: true }));
  });
}

test("a swatch edits one UTF-16 range and isolates one undo step, including a pause and invalid drafts", async () => {
  const original = '🖌️ #bad\n\n<!-- c color:"#ABC" /* keep #def */ -->\nSample';
  const { view, source, swatches } = mount(original);
  view.dispatch({ changes: { from: 0, insert: "A" }, userEvent: "input.type" });
  expect(swatches()).toHaveLength(2);
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  await userEvent.click(swatches()[1]);
  expect(code().value).toBe("#ABC");
  expect(source()).toBe("A" + original);
  expect(undoDepth(view.state)).toBe(1);
  await userEvent.fill(channels()[0], "255");
  expect(source()).toBe("A" + original.replace("#ABC", "#FBC"));
  clock.mockReturnValue(now + 60000);
  await userEvent.fill(code(), "oklch(70% .2 250 / 80%)");
  const edited = "A" + original.replace("#ABC", "oklch(70% .2 250 / 80%)");
  expect(source()).toBe(edited);
  expect(picker()!.querySelector("select")!.value).toBe("oklch");
  await userEvent.fill(code(), "rgb(1,");
  expect(code().getAttribute("aria-invalid")).toBe("true");
  expect(source()).toBe(edited);
  await userEvent.keyboard("{Escape}");
  expect(picker()).toBeNull();
  expect(undoDepth(view.state)).toBe(2);
  view.dispatch({ changes: { from: 0, insert: "B" }, userEvent: "input.type" });
  expect(undo(view)).toBe(true);
  expect(source()).toBe(edited);
  expect(undo(view)).toBe(true);
  expect(source()).toBe("A" + original);
  expect(redo(view)).toBe(true);
  expect(source()).toBe(edited);
});

test("plane drag, hue, alpha and wide gamut conversions stay in sync in a table", async () => {
  const original = "| A | B |\n|---|---|\n| 😀 #222 | color(display-p3 1 .1 0) |";
  const { source, swatches, view } = mount(original);
  await userEvent.click(swatches()[1]);
  expect(source()).toBe(original);
  expect(picker()!.querySelector('[role="status"]')).not.toBeNull();
  expect(picker()!.querySelector("select")!.value).toBe("display-p3");
  control(channels()[1], ".25");
  expect(source()).toBe(original.replace(".1", ".25"));
  control(picker()!.querySelector("select")!, "hex");
  expect(code().value).toMatch(/^#[0-9a-f]{6}$/iu);
  expect(picker()!.querySelector('[role="status"]')).not.toBeNull();
  control(picker()!.querySelector("select")!, "hsl");
  const before = source();
  await userEvent.dragAndDrop(plane(), plane(), {
    sourcePosition: { x: 16, y: 18 }, targetPosition: { x: 200, y: 75 },
  });
  expect(source()).not.toBe(before);
  const bounds = plane().getBoundingClientRect();
  const dot = plane().firstElementChild!.getBoundingClientRect();
  expect(Math.abs(dot.left + dot.width / 2 - bounds.left - 200)).toBeLessThan(2);
  expect(Math.abs(dot.top + dot.height / 2 - bounds.top - 75)).toBeLessThan(2);
  const [hue, alpha] = picker()!.querySelectorAll<HTMLInputElement>('input[type="range"]');
  control(hue, "220");
  control(alpha, "50");
  expect(code().value).toMatch(/^hsl\(220(?:deg)? .* \/ 0\.5\)$/u);
  const edited = original.replace("color(display-p3 1 .1 0)", code().value);
  expect(source()).toBe(edited);
  await userEvent.click(swatches()[0]);
  expect(code().value).toBe("#222");
  await userEvent.fill(code(), "#123456");
  await userEvent.keyboard("{Enter}");
  expect(picker()).toBeNull();
  expect(source()).toBe(edited.replace("#222", "#123456"));
  undo(view);
  expect(source()).toBe(edited);
  undo(view);
  expect(source()).toBe(original);
});

test("mapped swatches in a large manuscript remain editable before and after deferred indexing", async () => {
  const content = "👩‍💻 #abc #def\n" + "large manuscript\n".repeat(8000);
  const { view, swatches, source } = mount(content);
  await userEvent.click(swatches()[0]);
  for (const value of ["rgb(5, 6, 8)", "#abc0", "#0f62fe"]) {
    control(code(), value);
    expect(swatches()).toHaveLength(2);
    expect(swatches()[0].title).toBe(value);
  }
  await userEvent.click(swatches()[1]);
  expect(code().value).toBe("#def");
  control(code(), "#123");
  await userEvent.click(view.contentDOM, { position: { x: 2, y: 4 } });
  expect(picker()).toBeNull();
  expect(source()).toBe(content.replace("#abc #def", "#0f62fe #123"));
  await vi.waitFor(() => expect(swatches().map(button => button.title)).toEqual(["#0f62fe", "#123"]));
  undo(view);
  undo(view);
  expect(source()).toBe(content);
});

test("IME, external updates, read-only mode, and document changes never edit stale text", async () => {
  const { view, swatches, handle, render, source } = mount("#abc");
  view.contentDOM.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
  swatches()[0].click();
  expect(picker()).toBeNull();
  view.contentDOM.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  await userEvent.click(swatches()[0]);
  expect(picker()).not.toBeNull();
  flushSync(() => handle().setExternalReloadLocked(true));
  expect(picker()).toBeNull();
  await userEvent.click(swatches()[0]);
  expect(picker()).toBeNull();
  handle().setExternalReloadLocked(false);
  await userEvent.click(swatches()[0]);
  flushSync(() => view.dispatch({ changes: { from: 0, insert: "text " }, annotations: Transaction.remote.of(true) }));
  expect(picker()).toBeNull();
  expect(source()).toBe("text #abc");
  await userEvent.click(swatches()[0]);
  flushSync(() => view.dispatch({ effects: StateEffect.appendConfig.of(EditorState.readOnly.of(true)) }));
  expect(picker()).toBeNull();
  await userEvent.click(swatches()[0]);
  expect(picker()).toBeNull();
  render("vscode-dark", "next", "#fed");
  await userEvent.click(swatches()[0]);
  expect(code().value).toBe("#fed");
  render("vscode-dark", "last", "#bbb");
  expect(picker()).toBeNull();
  expect(swatches()[0].title).toBe("#bbb");
});

test("mobile controls stay inside a narrow viewport across all themes", async ({ onTestFinished }) => {
  const { innerWidth, innerHeight } = window;
  onTestFinished(() => page.viewport(innerWidth, innerHeight));
  await page.viewport(320, 480);
  const { render, swatches } = mount("色の見本 #aabbcc88", true);
  for (const { id } of APP_THEME_OPTIONS) {
    render(id);
    await userEvent.click(swatches()[0]);
    const panel = picker()!;
    const rect = panel.getBoundingClientRect();
    expect(panel.dataset.mobile).toBe("true");
    expect(rect.left).toBeGreaterThanOrEqual(0);
    expect(rect.right).toBeLessThanOrEqual(window.innerWidth);
    expect(rect.bottom).toBeLessThanOrEqual(window.innerHeight);
    expect(rect.top).toBeGreaterThanOrEqual(0);
    expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);
    expect(code().value).toBe("#aabbcc88");
    await userEvent.keyboard("{Escape}");
  }
});

test("keyboard and outside-click edits work near the bottom edge in code examples", async () => {
  const content = [
    "The red and blue sky. [link](#abc) ![image](img/#fff.png)",
    "`rebeccapurple`",
    "~~~css",
    "#abc:hover { color: hwb(120 20% 30%); background:var(--bg, #bbb) }",
    "~~~",
    '<span style="color:#789">example</span>',
    ...Array<string>(15).fill("text"),
    "`#fff`",
  ].join("\n");
  const { swatches, view, source } = mount(content);
  expect(swatches().map(button => button.title)).toEqual(["rebeccapurple", "hwb(120 20% 30%)", "#789", "#fff"]);
  const button = swatches()[3];
  button.focus();
  await userEvent.keyboard("{Enter}");
  expect(code().value).toBe("#fff");
  const rect = picker()!.getBoundingClientRect();
  expect(rect.bottom).toBeLessThanOrEqual(button.getBoundingClientRect().top);
  plane().focus();
  await userEvent.keyboard("{ArrowRight}{ArrowDown}");
  const next = code().value;
  expect(next).not.toBe("#fff");
  await userEvent.click(view.contentDOM, { position: { x: 600, y: 8 } });
  expect(picker()).toBeNull();
  expect(source()).toBe(content.replace("`#fff`", "`" + next + "`"));
  undo(view);
  expect(source()).toBe(content);
});

test("editing a multiline directive preserves comments, other colors and validation", async () => {
  const original = "<!-- c color:rgb(1, // note\n 2, 3) shadow:0 2px 4px oklch(60% .1 120) -->\nBody";
  const { view, swatches, source } = mount(original);
  expect(swatches()).toHaveLength(2);
  await userEvent.click(swatches()[0]);
  control(channels()[0], "4");
  expect(source()).toBe(original.replace("rgb(1,", "rgb(4,"));
  control(picker()!.querySelector("select")!, "hex");
  expect(source()).toBe(original.replace("rgb(1, // note\n 2, 3)", "#040203 // note\n"));
  await userEvent.keyboard("{Escape}");
  expect(swatches()).toHaveLength(2);
  expect(view.dom.querySelector(".cm-cerudewValidationWarning")).toBeNull();
  undo(view);
  expect(source()).toBe(original);
});
