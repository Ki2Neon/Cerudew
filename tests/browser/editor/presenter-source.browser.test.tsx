import { EditorView } from "@codemirror/view";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { EditorSessionController } from "../../../src/application/editorSession/editorSessionController";
import type { PresenterSourceEvent } from "../../../src/domain/presenter";
import type { PreviewDisplayMode } from "../../../src/domain/preview";
import { DesktopMarkdownInput } from "../../../src/ui/components/DesktopMarkdownInput";
import { useMarkdownEditor } from "../../../src/ui/hooks/useMarkdownEditor";

let sandbox: FileSystemDirectoryHandle;
let dispose = () => {};

beforeEach(async () => {
  const storage = await navigator.storage.getDirectory();
  sandbox = await storage.getDirectoryHandle("presenter-" + crypto.randomUUID(), { create: true });
  vi.spyOn(navigator.storage, "getDirectory").mockResolvedValue(sandbox);
});

afterEach(async () => {
  dispose();
  vi.restoreAllMocks();
  const storage = await navigator.storage.getDirectory();
  // Unmount can leave a final editor-state write in flight. Chromium
  // refuses to remove an OPFS directory while a writable stream is open.
  const name = sandbox.name;
  await vi.waitUntil(async () => {
    try {
      await storage.removeEntry(name, { recursive: true });
      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === "NoModificationAllowedError") return false;
      throw error;
    }
  }, { timeout: 3000 });
});

const wait = (check: () => void) => vi.waitFor(check, { timeout: 15_000 });

async function mount() {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  dispose = () => { flushSync(() => root.unmount()); host.remove(); };
  let editor!: ReturnType<typeof useMarkdownEditor>;
  function Host({ mode }: { mode: PreviewDisplayMode }) {
    editor = useMarkdownEditor("blank", { initialDocumentMode: "new-untitled", previewDisplayMode: mode });
    return editor.isReady ? <DesktopMarkdownInput
      appThemeId="vscode-dark" document={editor.document} editFontId="Iosevka Term"
      lineWrappingEnabled multiCursorModifier="alt" showLineNumbers
      onEditorHandleChange={editor.handleEditorHandleChange} onTransaction={editor.handleEditorTransaction}
    /> : null;
  }
  const setMode = (mode: PreviewDisplayMode) => flushSync(() => root.render(<Host mode={mode} />));
  setMode("standard");
  await wait(() => expect(host.querySelector(".cm-content")).not.toBeNull());
  const view = EditorView.findFromDOM(host.querySelector(".cm-content")!)!;
  const source = editor.presenterSource!;
  const events: PresenterSourceEvent[] = [];
  const unsubscribe = source.subscribe(event => events.push(event));
  const papers = () => events.filter(event => event.type === "paper");
  return { view, editor: () => editor, source, events, papers, unsubscribe, setMode };
}

test("color edits render during a drag and coalesce pending frames into the latest source revision", async () => {
  const { view, editor, unsubscribe, setMode } = await mount();
  unsubscribe();
  const source = "<!-- c color:#036 -->\nLive color";
  view.dispatch({ changes: { from: 0, insert: source } });
  await wait(() => expect(editor().previewHtml).toContain("color:#036;"));
  await userEvent.click(view.dom.querySelector(".cm-cerudew-swatch")!);
  const panel = document.querySelector(".cerudew-color-picker")!;
  const plane = panel.querySelector(".cerudew-color-picker__plane")!;
  await userEvent.dragAndDrop(plane, plane, {
    sourcePosition: { x: 15, y: 5 }, targetPosition: { x: 82, y: 65 },
  });
  const code = panel.querySelector<HTMLInputElement>(":scope > input")!;
  expect(code.value).not.toBe("#036");
  expect(view.state.doc.toString()).toBe(source.replace("#036", code.value));
  await wait(() => expect(editor().previewHtml).toContain("color:" + code.value + ";"));

  // Hold one real render after the worker returns. Several further revisions
  // must cause just one follow-up render and must not reopen a stale preview.
  const render = EditorSessionController.prototype.renderPreview;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const calls = vi.spyOn(EditorSessionController.prototype, "renderPreview").mockImplementationOnce(
    async function(this: EditorSessionController, ...args) {
      const result = await render.apply(this, args);
      await held;
      return result;
    },
  );
  await userEvent.fill(code, "#102030");
  await wait(() => expect(calls).toHaveBeenCalledTimes(1));
  await userEvent.fill(code, "#123abc");
  await userEvent.fill(code, "hsl(120 70% 50%)");
  await userEvent.fill(code, "oklch(70% .1 280 / .6)");
  expect(calls).toHaveBeenCalledTimes(1);
  release();
  await wait(() => expect(editor().previewHtml).toContain("color:oklch(70% .1 280 / .6);"));
  expect(calls).toHaveBeenCalledTimes(2);
  setMode("a4");
  await userEvent.fill(code, "color(display-p3 1 .3 0)");
  await wait(() => expect(editor().previewPages[0]?.html).toContain("color:color(display-p3 1 .3 0);"));
  expect(panel.isConnected).toBe(true);
  await userEvent.keyboard("{Escape}");
  await userEvent.keyboard("{Control>}z{/Control}");
  await wait(() => expect(editor().previewPages[0]?.html).toContain("color:#036;"));
  expect(view.state.doc.toString()).toBe(source);
});

test("paper shares the editor revision and tracks multi-range edits without mounting a visible preview", async () => {
  const { view, editor, source, events, papers, unsubscribe, setMode } = await mount();
  const postMessage = vi.spyOn(Worker.prototype, "postMessage");
  view.dispatch({ changes: { from: 0, insert: "A\nB\nC" } });
  await wait(() => expect(papers()).toHaveLength(1));
  const rawRequests = postMessage.mock.calls.filter(([message]) => message.type === "render" && message.sessionId === source.sessionId);
  expect(rawRequests).toHaveLength(1);
  expect(editor().previewHtml).toContain("A");
  expect(editor().previewPages).toEqual([]);
  events.length = 0;
  view.dispatch({ changes: [{ from: 0, insert: "intro\n" }, { from: 4, insert: "body\n\n" }] });
  const snapshot = await editor().prepareTemplate("capture", false);
  await wait(() => expect(papers()).toHaveLength(1));
  expect(editor().presenterSource).toBe(source);
  expect(events).toEqual([
    { type: "shift", revision: snapshot!.revision, changes: [
      { start: 3, end: 3, inserted: 2 }, { start: 1, end: 1, inserted: 1 },
    ] },
    { type: "paper", revision: snapshot!.revision, content: view.state.doc.toString(), pages: expect.any(Array) },
  ]);
  expect(papers()[0].pages[0].html).toContain("intro");

  setMode("a4");
  await wait(() => expect(papers()).toHaveLength(2));
  await wait(() => expect(editor().previewPages).toBe(papers()[1].pages));
  unsubscribe();
  events.length = 0;
  view.dispatch({ changes: { from: 0, insert: "local\n" } });
  await wait(() => expect(editor().previewPages[0].html).toContain("local"));
  expect(events).toEqual([]);
});

test("diagram hydration never publishes intermediate HTML or diagnostics as paper", async () => {
  const { view, events, papers, editor, setMode } = await mount();
  setMode("a4");
  const replace = (insert: string) => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert } });
  replace("~~~mermaid\nflowchart LR\nA-->B\n~~~");
  await wait(() => expect(papers()).toHaveLength(1));
  expect(papers()[0].pages[0].html).toContain('data-cerudew-mermaid-state="rendered"');
  replace("~~~mermaid\ninvalid diagram\n~~~");
  await wait(() => expect(events.some(event => event.type === "error")).toBe(true));
  await wait(() => expect(editor().previewPages[0].html).toContain('data-cerudew-mermaid-state="error"'));
  expect(papers()).toHaveLength(1);
  replace("Recovered");
  await wait(() => expect(papers()).toHaveLength(2));
  expect(papers()[1].pages[0].html).toContain("Recovered");
});

test("resubscribing catches edits made in standard mode and switching documents detaches the feed", async () => {
  const { view, editor, source, events, papers, unsubscribe } = await mount();
  view.dispatch({ changes: { from: 0, insert: "old paper" } });
  await wait(() => expect(papers()).toHaveLength(1));
  unsubscribe();
  events.length = 0;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "new paper" } });
  await wait(() => expect(editor().previewHtml).toContain("new paper"));
  expect(events).toEqual([]);
  const stop = source.subscribe(event => events.push(event));
  await wait(() => expect(papers()[0]?.pages[0].html).toContain("new paper"));
  const snapshot = await editor().prepareTemplate("new", false);
  events.length = 0;
  await editor().applyTemplate(snapshot!, false, { content: "private", filePath: null, fileName: "other.md" });
  await wait(() => expect(editor().previewHtml).toContain("private"));
  expect(editor().presenterSource?.sessionId).not.toBe(source.sessionId);
  expect(events).toEqual([]);
  stop();
});
