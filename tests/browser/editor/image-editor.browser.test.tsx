import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { beforeAll, afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../../src/App.css";
import ImageEditor from "../../../src/ui/components/image/ImageEditor";
import { previewTarget } from "../../../src/ui/components/image/useImageHost";
import { imageFixture } from "./image-fixture";
import { imageGateway } from "../../../src/adapters/tauri/imageEditor";
import { initializeCerudewWeb } from "../../../src/wasm/cerudewWeb";
import type { ImageMode, ImagePatch } from "../../../src/contracts/generated";
import type { ShortcutOverrides } from "../../../src/domain/shortcuts";
import { ShortcutProvider } from "../../../src/ui/shortcuts";

beforeAll(initializeCerudewWeb);

const selector = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const button = (name: string) => selector<HTMLButtonElement>(`.image-editor button[aria-label="${name}"]`);
const wait = (fn: () => void) => vi.waitFor(fn, { timeout: 3000 });
const original = [innerWidth, innerHeight] as const;
let unmount = () => {};
afterEach(async () => {
  unmount();
  vi.restoreAllMocks();
  await page.viewport(...original);
});

function mount(text: boolean | ImagePatch = false, initialMode: ImageMode = "draw", overrides?: ShortcutOverrides, escapeHoldMs = 200, closeAfterSave = true) {
  const initial = typeof text === "boolean" ? imageFixture(text) : text;
  let latest = initial;
  // Only the gateway is stubbed for DOM tests. The Tauri suite uses native
  // files, protocol, rendering, IPC, history and two application processes.
  vi.spyOn(imageGateway, "url").mockReturnValue("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='8' height='6'/>");
  const apply = vi.spyOn(imageGateway, "apply").mockImplementation(async (_, intent) => {
    if (intent.kind === "select") {
      latest = { ...latest, selection: intent.id === null ? null : initial.selection };
      return latest;
    }
    if (intent.kind === "copy") return latest = { ...latest, canPaste: true };
    const selection = intent.kind === "change" ? { id: intent.id, text: intent.text, style: intent.style, preview: [] } : latest.selection;
    latest = { ...latest, revision: latest.revision + 1, dirty: true, canUndo: true, selection };
    return latest;
  });
  const stroke = vi.spyOn(imageGateway, "stroke").mockResolvedValue(initial);
  const save = vi.spyOn(imageGateway, "save").mockImplementation(async () => ({
    patch: { ...latest, dirty: false }, name: initial.name, converted: false, change: null, node: null,
  }));
  const closed = vi.fn();
  const onDrawingChange = vi.fn();
  const afterSave = vi.fn(async () => {});
  const close = vi.spyOn(imageGateway, "close").mockResolvedValue(undefined);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const requestClose = { current: null as (() => Promise<boolean>) | null };
  unmount = () => { flushSync(() => root.unmount()); host.remove(); };
  flushSync(() => root.render(<ShortcutProvider overrides={overrides}>
    <ImageEditor initial={initial} initialMode={initialMode} escapeHoldMs={escapeHoldMs} requestClose={requestClose}
    afterSave={afterSave} closed={closed} closeAfterSave={closeAfterSave} onDrawingChange={onDrawingChange} /></ShortcutProvider>));
  return { apply, stroke, save, closed, close, requestClose, afterSave, onDrawingChange };
}

test("first preview line uses a one-based source position and the clicked occurrence", () => {
  const node = document.createElement("div");
  node.innerHTML = '<img data-source-line-start="0" src="asset://localhost/first.png"><img data-source-line-start="0" src="asset://localhost/second.png">';
  const images = node.querySelectorAll("img");
  expect(previewTarget(node, images[1])).toEqual({ kind: "preview", line: 1, ordinal: 1 });
  images[1].src = "https://example.invalid/image.png";
  expect(previewTarget(node, images[1])).toBeNull();
});

test("typing is one transaction followed by Save at its acknowledged revision", async () => {
  const { apply, save, closed } = mount(true);
  await userEvent.keyboard("{F2}");
  const caption = selector<HTMLTextAreaElement>(".ie-frame .ie-inline");
  await userEvent.fill(caption, "修正した文字");
  expect(apply).not.toHaveBeenCalled();
  expect(caption.value).toBe("修正した文字");
  expect(selector(".ie-inspector textarea")).toBeNull();
  await userEvent.keyboard("{Control>}s{/Control}");
  await wait(() => expect(save).toHaveBeenCalledOnce());
  expect(apply.mock.calls[0][1]).toMatchObject({ kind: "change", id: 5, text: "修正した文字" });
  expect(save.mock.calls[0][0]).toEqual({ token: "test", revision: 1 });
  expect(selector(".image-editor").dataset.dirty).toBe("false");
  await wait(() => expect(closed).toHaveBeenCalledOnce());
});

test("drawing uses a single stroke and never invokes the per-object JSON path for samples", async () => {
  const { stroke, apply } = mount();
  await userEvent.click(button("描画"));
  await userEvent.click(button("ペン"));
  await wait(() => expect(selector(".ie-frame").offsetWidth).toBe(800));
  await userEvent.click(selector(".ie-frame"));
  await wait(() => expect(stroke).toHaveBeenCalledOnce());
  expect(stroke.mock.calls[0][1]).toBe("pen");
  expect(stroke.mock.calls[0][3]).toHaveLength(1);
  expect(apply).not.toHaveBeenCalled();
});

test("saving by click commits the focused caption and comparison cannot change hidden objects", async () => {
  const { apply, save, closed } = mount(true, "draw", undefined, 200, false);
  await userEvent.keyboard("{F2}");
  const caption = selector<HTMLTextAreaElement>(".ie-frame .ie-inline");
  await userEvent.fill(caption, "保存ボタンを直接クリック");
  expect(button("保存").disabled).toBe(false);
  await userEvent.click(button("保存"));
  await wait(() => expect(save).toHaveBeenCalledOnce());
  expect(save.mock.calls[0][0].revision).toBe(1);
  expect(closed).not.toHaveBeenCalled();
  await userEvent.click(button("元の画像と比較"));
  expect(button("保存オプション").disabled).toBe(true);
  await userEvent.keyboard("{Delete}");
  expect(apply).toHaveBeenCalledOnce();
  await userEvent.keyboard("{Escape}");
  expect(button("保存オプション").disabled).toBe(false);
});

test("crop presets keep eight handles and the layout adapts to a narrow editor", async () => {
  const { apply } = mount();
  await userEvent.click(button("切り取り"));
  await wait(() => expect(document.querySelectorAll(".ie-handle")).toHaveLength(8));
  await userEvent.click(selector(".ie-ratios button:nth-child(3)"));
  expect(apply.mock.calls[0][1]).toMatchObject({ kind: "settings", settings: {
    geometry: { crop: { x: 0.125, y: 0, w: 0.75, h: 1 } },
  } });
  const box = (s: string) => selector(s).getBoundingClientRect();
  expect(box(".ie-inspector").left).toBeGreaterThanOrEqual(box(".ie-stage").right - 1);
  await page.viewport(375, 740);
  await wait(() => expect(box(".ie-inspector").top).toBeGreaterThanOrEqual(box(".ie-stage").bottom));
  expect(box(".ie-stage").height).toBeGreaterThan(200);
  expect(box(".ie-header").width).toBeLessThanOrEqual(375);
  expect(box(".ie-save").right).toBeLessThanOrEqual(375);
});

test("the native exit guard honors Cancel and Discard without losing the active image", async () => {
  const { requestClose, close, closed, save } = mount(true);
  await wait(() => expect(button("複製")).toBeTruthy());
  await userEvent.click(button("複製"));
  await wait(() => expect(selector(".image-editor").dataset.dirty).toBe("true"));
  const first = requestClose.current!();
  await wait(() => expect(selector(".ie-confirm[open]")).toBeTruthy());
  await userEvent.click(selector(".ie-confirm button"));
  expect(await first).toBe(false);
  expect(close).not.toHaveBeenCalled();
  const next = requestClose.current!();
  await wait(() => expect(selector(".ie-confirm[open]")).toBeTruthy());
  await userEvent.click(selector(".ie-confirm button:nth-child(2)"));
  expect(await next).toBe(true);
  expect(close).toHaveBeenCalledWith("test", true);
  expect(save).not.toHaveBeenCalled();
  expect(closed).toHaveBeenCalledOnce();
});

test("the top tool strip shows its effective keys and keeps drawing with the chosen arrow style", async () => {
  const { apply } = mount();
  const buttons = [...document.querySelectorAll<HTMLElement>(".ie-header .ie-nav button")];
  expect(buttons.map(el => el.dataset.panel)).toEqual(["draw", "crop", "size", "tone", "background"]);
  expect(buttons.map(el => el.textContent)).toEqual(["1", "2", "3", "4", "5"]);
  await userEvent.keyboard("2");
  expect(selector(".image-editor").dataset.panel).toBe("crop");
  await userEvent.keyboard("{Escape}");
  expect(selector(".image-editor").dataset.panel).toBe("crop");
  await userEvent.keyboard("1");
  await userEvent.click(button("矢印"));
  await userEvent.fill(selector('input[aria-label="線の太さ"]'), "12");
  await userEvent.fill(selector('input[aria-label="矢じりの大きさ"]'), "9");
  for (let i = 0; i < 2; i++) await userEvent.click(button("中央に追加"));
  await wait(() => expect(apply).toHaveBeenCalledTimes(2));
  for (const [, intent] of apply.mock.calls) {
    expect(intent).toMatchObject({ kind: "insert", tool: "arrow", style: { thickness: 12, headScale: 9 } });
  }
  await userEvent.keyboard("{Escape}");
  expect(selector(".ie-viewport").dataset.tool).toBe("select");
  await userEvent.keyboard("{Escape}");
  expect(selector(".image-editor").matches(":modal")).toBe(true);
});

test("Escape commits text, then holding Escape and cancelling keeps the editor interactive", async () => {
  const { apply, close } = mount(true);
  await userEvent.keyboard("{F2}");
  await userEvent.fill(selector(".ie-inline"), "文字123");
  await userEvent.keyboard("{Escape}");
  await wait(() => expect(apply.mock.calls[0]?.[1]).toMatchObject({ kind: "change", text: "文字123" }));
  await userEvent.keyboard("{Escape>}");
  await wait(() => expect(selector(".ie-confirm:modal")).toBeTruthy());
  const dispatchRepeat = () => document.activeElement?.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", repeat: true, bubbles: true, cancelable: true }));
  dispatchRepeat();
  expect(selector(".ie-confirm:modal")).toBeTruthy();
  await userEvent.keyboard("{/Escape}{Escape}");
  dispatchRepeat();
  expect(selector(".ie-confirm:modal")).toBeNull();
  expect(selector(".image-editor:modal")).toBeTruthy();
  expect(close).not.toHaveBeenCalled();
  await userEvent.click(button("背景"));
  expect(selector(".image-editor").dataset.panel).toBe("background");
});

test("startup mode, remapped badges and configurable Escape hold take effect for a new session", async () => {
  const { closed } = mount(false, "tone", { "image.size": ["F7"] }, 60);
  const editor = selector(".image-editor");
  expect(editor.dataset.panel).toBe("tone");
  const size = button("サイズ変更");
  expect(size.textContent).toBe("F7");
  expect(size.title).toContain("F7");
  await userEvent.keyboard("3");
  expect(editor.dataset.panel).toBe("tone");
  await userEvent.keyboard("{F7}");
  expect(editor.dataset.panel).toBe("size");
  await userEvent.keyboard("{Escape>}");
  await wait(() => expect(closed).toHaveBeenCalledOnce());
  await userEvent.keyboard("{/Escape}");
});

test("a text box only exposes corners and numeric width scales both axes about its origin", async () => {
  const { apply } = mount(true);
  await wait(() => expect(document.querySelectorAll(".ie-handle")).toHaveLength(4));
  expect(getComputedStyle(selector(".ie-viewport")).outlineStyle).toBe("none");
  await userEvent.click(button("位置とサイズ"));
  const input = selector<HTMLInputElement>('input[aria-label="幅"]');
  expect(input.value).toBe("90");
  await userEvent.fill(input, "180");
  await userEvent.keyboard("{Enter}");
  await wait(() => expect(apply.mock.calls[0]?.[1]).toMatchObject({
    kind: "transform", id: 5, matrix: [2, 0, 0, 2, -120, -180],
  }));
});

test("leaving the position popup commits the last numeric edit before unmount", async () => {
  const { apply } = mount(true);
  await wait(() => expect(button("位置とサイズ")).toBeTruthy());
  await userEvent.click(button("位置とサイズ"));
  await userEvent.fill(selector('input[aria-label="幅"]'), "135");
  await userEvent.click(selector(".ie-title"));
  expect(selector(".ie-property-popup")).toBeNull();
  await wait(() => expect(apply).toHaveBeenCalledOnce());
  expect(apply.mock.calls[0][1]).toMatchObject({ kind: "transform", id: 5, matrix: [1.5, 0, 0, 1.5, -60, -90] });
});

test("a palette and the shared style never import marker settings or duplicate controls in the inspector", async () => {
  const { onDrawingChange } = mount();
  await userEvent.click(button("矢印"));
  const field = (name: string) => selector<HTMLInputElement>(`.ie-bar input[aria-label="${name}"]`);
  await wait(() => expect(field("線の太さ")).toBeTruthy());
  expect(document.querySelectorAll(".ie-inspector :is(input, select, textarea)")).toHaveLength(0);
  expect(document.querySelectorAll(".ie-tool-group")).toHaveLength(5);
  await userEvent.fill(field("線の太さ"), "12");
  await userEvent.click(button("線の色"));
  expect(document.querySelectorAll(".ie-swatches button")).toHaveLength(28);
  await userEvent.click(button("#a855f7"));
  expect(onDrawingChange).toHaveBeenLastCalledWith(expect.objectContaining({
    stroke: 0xa855f7, recent: [0xa855f7], thickness: 12,
  }));
  await userEvent.click(button("マーカー"));
  expect(field("線の太さ").value).not.toBe("12");
  expect(field("不透明度").value).toBe("42");
  await userEvent.fill(field("線の太さ"), "21");
  await userEvent.click(button("ペン"));
  expect(field("線の太さ").value).toBe("12");
  expect(field("不透明度").value).toBe("100");
  await userEvent.click(button("線の色"));
  expect(selector(".ie-swatches button").title).toBe("#a855f7");
  await userEvent.keyboard("{Escape}");
  expect(selector(".ie-property-popup")).toBeNull();
  expect(selector(".image-editor").dataset.tool).toBe("pen");
  await userEvent.click(button("マーカー"));
  expect(field("線の太さ").value).toBe("21");
});

test("inline editing keeps the caret for color changes and routes native text keys and IME locally", async () => {
  const { apply } = mount(true);
  await userEvent.keyboard("{F2}");
  await wait(() => expect(selector(".ie-inline")).toBeTruthy());
  const field = selector<HTMLTextAreaElement>(".ie-inline");
  await userEvent.fill(field, "編集中");
  field.setSelectionRange(1, 1);
  const native = (key: string, init: KeyboardEventInit = {}) =>
    field.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true, cancelable: true, ...init }));
  for (const key of ["x", "c", "v"]) expect(native(key)).toBe(true);
  native("Enter", { isComposing: true });
  native("Escape", { ctrlKey: false, isComposing: true });
  expect(apply).not.toHaveBeenCalled();
  await userEvent.click(button("文字色"));
  await userEvent.click(button("#1d4ed8"));
  expect(selector(".ie-inline")).toBe(field);
  expect(document.activeElement).toBe(field);
  expect(field.selectionStart).toBe(1);
  await userEvent.keyboard("{Control>}{Enter}{/Control}");
  await wait(() => expect(apply).toHaveBeenCalledOnce());
  expect(apply.mock.calls[0][1]).toMatchObject({ kind: "change", text: "編集中", style: { stroke: 0x1d4ed8 } });
});

test("the bar follows soft wraps in a narrow caption at the top of the image", async () => {
  await page.viewport(1280, 850);
  const fixture = imageFixture(true);
  fixture.items[0].matrix[5] = 10;
  mount(fixture);
  await wait(() => expect(selector(".ie-box")).toBeTruthy());
  await userEvent.keyboard("{F2}");
  await wait(() => expect(selector(".ie-inline")).toBeTruthy());
  const field = selector<HTMLTextAreaElement>(".ie-inline");
  const bar = selector(".ie-bar");
  const top = bar.getBoundingClientRect().top;
  expect(top).toBeGreaterThan(field.getBoundingClientRect().bottom);
  await userEvent.fill(field, "画像の上端で折り返しても本文に設定が重ならない");
  expect(field.value).not.toContain("\n");
  await wait(() => expect(bar.getBoundingClientRect().top).toBeGreaterThan(field.getBoundingClientRect().bottom));
  await userEvent.fill(field, "短文");
  await wait(() => expect(bar.getBoundingClientRect().top).toBeCloseTo(top, 0));
});

test("double-clicking a caption edits it in place and emptying it preserves the original", async () => {
  const { apply } = mount(true);
  await wait(() => expect(selector(".ie-box")).toBeTruthy());
  await userEvent.dblClick(selector(".ie-box"));
  await wait(() => expect(selector<HTMLTextAreaElement>(".ie-inline")?.value).toBe("初期"));
  expect(selector("[data-mark]")).toBeNull();
  await userEvent.fill(selector(".ie-inline"), "");
  await userEvent.keyboard("{Control>}{Enter}{/Control}");
  await wait(() => expect(selector('[data-mark="5"]')).toBeTruthy());
  expect(selector(".ie-inline")).toBeNull();
  expect(apply.mock.calls.every(([, intent]) => intent.kind === "select")).toBe(true);
  expect(selector(".image-editor").dataset.dirty).toBe("false");
});

test("empty text has no history entry and clicking outside commits a nonempty draft", async () => {
  const { apply } = mount();
  await userEvent.click(button("文字"));
  await wait(() => expect(button("中央に追加")).toBeTruthy());
  await userEvent.click(button("中央に追加"));
  expect(selector(".ie-inline")).toBeTruthy();
  await userEvent.keyboard("{Control>}{Enter}{/Control}");
  expect(selector(".ie-inline")).toBeNull();
  expect(apply).not.toHaveBeenCalled();
  await userEvent.click(button("中央に追加"));
  await userEvent.fill(selector(".ie-inline"), "入力した文字");
  await userEvent.click(selector(".ie-title"));
  await wait(() => expect(apply).toHaveBeenCalledOnce());
  expect(apply.mock.calls[0][1]).toMatchObject({ kind: "insert", text: "入力した文字" });
});

test("a failed or cancelled Save As and a successful export never close the editor", async () => {
  const { closed, save, afterSave } = mount(true);
  const choose = async (label: string) => {
    await userEvent.click(button("保存オプション"));
    await userEvent.click(button(label));
  };
  save.mockResolvedValueOnce(null);
  await choose("別名で保存");
  await wait(() => expect(save).toHaveBeenCalledOnce());
  expect(closed).not.toHaveBeenCalled();
  save.mockRejectedValueOnce(new Error("encode_error"));
  await choose("別名で保存");
  await wait(() => expect(selector(".ie-message [role=alert]")).toBeTruthy());
  expect(closed).not.toHaveBeenCalled();
  await choose("画像のみ書き出す");
  await wait(() => expect(afterSave).toHaveBeenCalledOnce());
  expect(closed).not.toHaveBeenCalled();
  afterSave.mockRejectedValueOnce(new Error("link_changed"));
  await choose("別名で保存");
  await wait(() => expect(afterSave).toHaveBeenCalledTimes(2));
  expect(closed).not.toHaveBeenCalled();
  await choose("別名で保存");
  await wait(() => expect(closed).toHaveBeenCalledOnce());
});

test("Escape ownership survives focus leaving the canvas and resets on window blur", async () => {
  const { closed } = mount(false, "draw", undefined, 500);
  const key = (type: string) => document.body.dispatchEvent(
    new KeyboardEvent(type, { key: "Escape", bubbles: true, cancelable: true }));
  expect(key("keydown")).toBe(false);
  const ring = document.querySelector<SVGCircleElement>(".ie-close-ring circle")!;
  await wait(() => expect(Number(ring.style.strokeDashoffset)).toBeLessThan(0.95));
  window.dispatchEvent(new Event("blur"));
  expect(ring.dataset.holding).toBeUndefined();
  expect(closed).not.toHaveBeenCalled();
  key("keyup");
  key("keydown");
  await wait(() => expect(closed).toHaveBeenCalledOnce());
  key("keyup");
  expect(closed).toHaveBeenCalledOnce();
});

test("at phone width the floating bar and swatches stay inside the editor", async () => {
  await page.viewport(375, 740);
  mount();
  await userEvent.click(button("文字"));
  await wait(() => expect(selector(".ie-bar")).toBeTruthy());
  const rect = (s: string) => selector(s).getBoundingClientRect();
  expect(rect(".ie-bar").right).toBeLessThanOrEqual(rect(".ie-viewport").right);
  expect(rect(".ie-bar").bottom).toBeLessThanOrEqual(rect(".ie-viewport").bottom);
  await userEvent.click(button("文字色"));
  expect(rect(".ie-property-popup").left).toBeGreaterThanOrEqual(0);
  expect(rect(".ie-property-popup").right).toBeLessThanOrEqual(375);
  await userEvent.click(button("#171717"));
});

test("a newly drawn text uses the type size changed on a selected object", async () => {
  const { apply } = mount(true);
  await wait(() => expect(selector(".ie-bar")).toBeTruthy());
  await userEvent.fill(selector('input[aria-label="文字サイズ"]'), "36");
  await userEvent.click(button("文字"));
  await userEvent.click(button("中央に追加"));
  expect(selector(".ie-viewport").dataset.tool).toBe("text");
  const inline = selector<HTMLTextAreaElement>(".ie-inline");
  expect(inline.value).toBe("");
  await userEvent.fill(inline, "一行");
  await userEvent.keyboard("{Enter}abc{Control>}{Enter}{/Control}");
  await wait(() => expect(apply.mock.calls[apply.mock.calls.length - 1]?.[1]).toMatchObject({
    kind: "insert", tool: "text", style: { fontSize: 36 }, text: "一行\nabc",
  }));
});
