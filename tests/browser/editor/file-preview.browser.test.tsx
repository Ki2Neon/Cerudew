import { useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import "../../../src/App.css";
import "../../../src/ui/components/workspace/workspace.css";
import { FilePreviewPane } from "../../../src/ui/components/workspace/FilePreviewPane";
import { workspaceGateway, type WorkspaceGateway } from "../../../src/adapters/tauri/tauriFileWorkspace";
import type { WorkspacePreview, WorkspaceRow } from "../../../src/contracts/generated";

const wait = (check: () => void) => vi.waitFor(check, { timeout: 5000, interval: 20 });
let dispose = () => {};
afterEach(() => dispose());

function mount(
  kind: WorkspacePreview["kind"],
  name: string,
  content: string | null = null,
  options: { line?: number; limited?: boolean } = {},
) {
  const host = document.body.appendChild(document.createElement("div"));
  host.className = "fw-host";
  host.style.cssText = "height:208px;width:280px";
  const get = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector)!;
  const row: WorkspaceRow = {
    node: { rootId: "root", relativePath: name },
    folder: { rootId: "root", relativePath: "" },
    expanded: false, depth: 1, selected: true, kind, name, modified: 1731381916553, size: 130000, error: null,
  };
  const preview = vi.fn<WorkspaceGateway["preview"]>(async (_, generation, _page, _width, explicit) => ({
    generation, kind, name, content: options.limited && !explicit ? null : content,
    path: "/crates/cerudew-core/assets/dummy/" + name,
    limited: Boolean(options.limited && !explicit), pages: kind === "pdf" ? 2 : null,
    modified: row.modified, size: row.size ?? 0,
  }));
  const gateway = { ...workspaceGateway, preview };
  function Pane({ refresh = 0 }: { refresh?: number }) {
    const [large, setLarge] = useState(false);
    return <FilePreviewPane row={row} gateway={gateway} large={large} setLarge={setLarge}
      initialPage={1} line={options.line ?? null} refresh={refresh} open={() => {}} />;
  }
  const root = createRoot(host);
  flushSync(() => root.render(<Pane />));
  dispose = () => {
    flushSync(() => root.unmount());
    host.remove();
  };
  return { get, host, preview, refresh: () => flushSync(() => root.render(<Pane refresh={1} />)) };
}

function wheel(element: HTMLElement, deltaY = -200, ctrlKey = true) {
  const rect = element.getBoundingClientRect();
  return element.dispatchEvent(new WheelEvent("wheel", {
    cancelable: true, bubbles: true, ctrlKey, deltaY,
    clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2,
  }));
}

function expectFitted(surface: HTMLElement, target: HTMLElement) {
  const frame = surface.getBoundingClientRect();
  const rect = target.getBoundingClientRect();
  expect(rect.width).toBeGreaterThan(0);
  expect(rect.height).toBeGreaterThan(0);
  expect(rect.top).toBeGreaterThanOrEqual(frame.top - 1);
  expect(rect.left).toBeGreaterThanOrEqual(frame.left - 1);
  expect(rect.right).toBeLessThanOrEqual(frame.right + 1);
  expect(rect.bottom).toBeLessThanOrEqual(frame.bottom + 1);
}

test("images fit without metadata, preserve their ratio and zoom in the pane and lightbox", async () => {
  const { get, host } = mount("image", "coast.svg");
  await wait(() => expect(get<HTMLImageElement>(".fw-pixels img")?.naturalWidth).toBe(1000));
  const image = get<HTMLImageElement>(".fw-pixels img");
  expect(host.textContent?.trim()).toBe("");
  expect(get("dialog:modal")).toBeNull();
  expect(getComputedStyle(get(".fw-pixels")).scrollbarWidth).toBe("none");
  expectFitted(get(".fw-content"), image);
  expect(image.clientWidth / image.clientHeight).toBeCloseTo(1000 / 210, 1);
  // Reproduce the interval between first intrinsic layout and the load event.
  const style = image.getAttribute("style");
  image.removeAttribute("style");
  expectFitted(get(".fw-content"), image);
  expect(image.clientWidth / image.clientHeight).toBeCloseTo(1000 / 210, 1);
  if (style) image.setAttribute("style", style);
  const width = image.clientWidth;
  expect(wheel(image, -100, false)).toBe(true);
  expect(wheel(image)).toBe(false);
  await wait(() => expect(image.clientWidth).toBeGreaterThan(width));
  const stage = get(".fw-pixels");
  const start = stage.scrollLeft;
  await userEvent.dragAndDrop(stage, stage, {
    sourcePosition: { x: 140, y: 100 }, targetPosition: { x: 110, y: 100 },
  });
  expect(stage.scrollLeft).toBeGreaterThan(start);
  expect(get("dialog:modal")).toBeNull();
  expect(wheel(image, 200)).toBe(false);
  await wait(() => expect(image.clientWidth).toBe(width));
  await userEvent.click(image);
  await wait(() => expect(get(".fw-lightbox:modal img")).toBe(image));
  expectFitted(get(".fw-content"), image);
  const expanded = image.clientWidth;
  expect(expanded).toBeGreaterThan(width);
  const close = get(".fw-preview-title button");
  host.style.setProperty("--danger", "rgb(215, 25, 20)");
  expect(getComputedStyle(close).color).toBe("rgb(215, 25, 20)");
  expect(wheel(image)).toBe(false);
  await wait(() => expect(image.clientWidth).toBeGreaterThan(expanded));
  await userEvent.keyboard("{Escape}");
  await wait(() => expect(get("dialog:modal")).toBeNull());
  expect(image.clientWidth).toBe(width);
});

test("a watcher refresh bypasses cached images even with an unchanged size and timestamp", async () => {
  const { get, host, preview, refresh } = mount("image", "coast.svg");
  await wait(() => expect(get<HTMLImageElement>(".fw-pixels img")?.naturalWidth).toBe(1000));
  const before = get<HTMLImageElement>(".fw-pixels img").src;
  host.style.width = "480px";
  host.style.height = "95px";
  expectFitted(get(".fw-content"), get(".fw-pixels img"));
  refresh();
  await wait(() => {
    const image = get<HTMLImageElement>(".fw-pixels img");
    expect(image?.naturalWidth).toBe(1000);
    expect(image.src).not.toBe(before);
  });
  expect(preview).toHaveBeenCalledTimes(2);
  const content = get(".fw-content");
  content.focus();
  await userEvent.keyboard("{Enter}");
  await wait(() => expect(get("dialog:modal")).toBeTruthy());
  await userEvent.keyboard("{Escape}");
  await wait(() => expect(get("dialog:modal")).toBeNull());
});

test("video starts muted and paused, playback, seeking and mute stay independent from enlargement", async () => {
  const { get, preview } = mount("video", "sea.webm");
  await wait(() => expect(get<HTMLVideoElement>(".fw-content video")?.videoWidth).toBeGreaterThan(0));
  const video = get<HTMLVideoElement>(".fw-content video");
  expect(video.muted).toBe(true);
  expect(video.paused).toBe(true);
  expect(video.controls).toBe(false);
  expectFitted(get(".fw-pixels"), video);
  const play = get(".fw-video-tools button:first-child");
  const seek = get<HTMLInputElement>(".fw-video-tools input[type=range]");
  const mute = get(".fw-video-tools button:last-child");
  expect(play.getBoundingClientRect().top).toBeGreaterThanOrEqual(video.getBoundingClientRect().bottom - 1);
  await userEvent.click(play);
  await wait(() => expect(video.currentTime).toBeGreaterThan(0));
  await userEvent.click(play);
  await wait(() => expect(video.paused).toBe(true));
  await userEvent.click(mute);
  await wait(() => expect(video.muted).toBe(false));
  expect(get(".fw-lightbox")).toBeNull();
  await userEvent.click(seek);
  await wait(() => expect(video.currentTime).toBeCloseTo(video.duration / 2, 0));
  const position = video.currentTime;
  await userEvent.click(video);
  await wait(() => expect(get(".fw-lightbox video")).toBe(video));
  expect(video.muted).toBe(false);
  expect(video.paused).toBe(true);
  expect(video.currentTime).toBe(position);
  const height = video.clientHeight;
  expect(wheel(video)).toBe(false);
  await wait(() => expect(video.clientHeight).toBeGreaterThan(height));
  await userEvent.click(play);
  await wait(() => expect(video.paused).toBe(false));
  await userEvent.click(get(".fw-preview-title button"));
  await wait(() => expect(get("dialog:modal")).toBeNull());
  expect(video.paused).toBe(false);
  expect(video.currentTime).toBeGreaterThanOrEqual(position);
  expect(preview).toHaveBeenCalledOnce();
});

test("only the expanded PDF offers page navigation and requests its full resolution", async () => {
  const page = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="595" height="842"/>');
  const { get, preview } = mount("pdf", "portrait.pdf", page);
  await wait(() => expect(get<HTMLImageElement>(".fw-content img")?.naturalHeight).toBe(842));
  expect(get(".fw-preview-tools")).toBeNull();
  expectFitted(get(".fw-content"), get(".fw-content img"));
  await userEvent.click(get(".fw-content img"));
  await wait(() => expect(get(".fw-preview-tools span")?.textContent).toBe("1 / 2"));
  await wait(() => expect(preview).toHaveBeenLastCalledWith(expect.any(Object), expect.any(Number), 1, 1600, false));
  const original = preview.getMockImplementation()!;
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  preview.mockImplementationOnce(async (...args) => {
    const data = await original(...args);
    await pending;
    return { ...data, content: page.replace("842", "720") };
  });
  await userEvent.click(get(".fw-preview-tools button:last-child"));
  await wait(() => expect(preview).toHaveBeenLastCalledWith(expect.any(Object), expect.any(Number), 2, 1600, false));
  expect(get(".fw-preview-tools span").textContent).toBe("2 / 2");
  expect(get(".fw-content img")).toBeNull();
  expect(get('.fw-content [role="status"]')).toBeTruthy();
  finish();
  await wait(() => expect(get<HTMLImageElement>(".fw-content img")?.naturalHeight).toBe(720));
  await userEvent.keyboard("{Escape}");
  await wait(() => expect(get(".fw-preview-tools")).toBeNull());
});

test("a model retains its interactive canvas on enlargement and dragging does not open the dialog", async () => {
  const { get } = mount("model", "gears.glb", "<!-- c dummy_3d:true 3d_view:iso -->");
  const loaded = '.fw-content .cerudew-model-viewer[data-cerudew-model-state="ready"] canvas';
  await wait(() => expect(get(loaded)).toBeTruthy());
  const canvas = get(loaded);
  expectFitted(get(".fw-content"), canvas);
  expect(canvas.clientHeight).toBeGreaterThan(200);
  await userEvent.dragAndDrop(canvas, canvas, {
    sourcePosition: { x: 100, y: 100 }, targetPosition: { x: 130, y: 100 },
  });
  expect(get("dialog:modal")).toBeNull();
  await userEvent.click(canvas);
  await wait(() => {
    expect(get(".fw-lightbox canvas")).toBe(canvas);
    expect(canvas.clientHeight).toBeGreaterThan(400);
    expectFitted(get(".fw-content"), canvas);
  });
});

test("long Markdown fits the first paper sheet and exposes alternate formats only when enlarged", async () => {
  const { get } = mount("markdown", "long.md", "# Example\n\n" + "Long text\n\n".repeat(110));
  const page = ".fw-doc .preview-section__page-scale";
  await wait(() => expect(get(page + " h1")?.textContent).toBe("Example"));
  expect(get(".fw-preview-tools")).toBeNull();
  const body = get(".fw-doc .preview-section__body");
  await wait(() => {
    expectFitted(body, get(page));
    expect(body.scrollHeight).toBeGreaterThan(body.clientHeight);
  });
  expect(wheel(body, 80, false)).toBe(true);
  const height = get(page).clientHeight;
  expect(wheel(get(page))).toBe(false);
  await wait(() => expect(get(page).clientHeight).toBeGreaterThan(height));
  await userEvent.click(get(page));
  await wait(() => expect(get(".fw-lightbox .fw-preview-tools")).toBeTruthy());
  await userEvent.click(get(".fw-preview-tools button:nth-child(3)"));
  await wait(() => expect(get(".fw-source")?.textContent).toContain("# Example"));
  await userEvent.click(get(".fw-preview-tools button:first-child"));
  await wait(() => expect(get(".fw-doc .preview-section__standard-content h1")?.textContent).toBe("Example"));
});

test("a wide later sheet cannot push the first Markdown page out of the pane", async () => {
  const { get } = mount("markdown", "mixed.md", [
    "<!-- cerudew { page_width:90mm page_height:120mm page_margin:6mm -->",
    "First",
    "<!-- cerudew } -->",
    "<!-- cerudew { page_width:360mm page_height:120mm page_margin:6mm -->",
    "Wide",
    "<!-- cerudew } -->",
  ].join("\n"));
  const body = ".fw-doc .preview-section__body";
  const page = body + " .preview-section__page-scale";
  await wait(() => {
    expect(get(page + ":last-child")?.textContent).toContain("Wide");
    expect(get(page + ":first-child")?.textContent).toContain("First");
    expect(get(page + ":last-child").clientWidth).toBeGreaterThan(get(body).clientWidth);
    expectFitted(get(body), get(page));
  });
});

test("large text needs explicit loading, starts at a search line and allows ordinary scrolling", async () => {
  const { get, preview } = mount("text", "result.txt", "Search result\n".repeat(300), { limited: true, line: 110 });
  await wait(() => expect(get(".fw-content button")).toBeTruthy());
  await userEvent.click(get(".fw-content button"));
  await wait(() => expect(get(".fw-source-scroll")?.scrollTop).toBeGreaterThan(0));
  expect(get(".fw-lightbox")).toBeNull();
  expect(preview).toHaveBeenLastCalledWith(expect.any(Object), expect.any(Number), 1, 640, true);
  const scroll = get(".fw-source-scroll");
  const source = get(".fw-source");
  const height = source.getBoundingClientRect().height;
  expect(height / 300 * 50).toBeLessThanOrEqual(scroll.clientHeight);
  expect(wheel(scroll, 80, false)).toBe(true);
  expect(wheel(scroll)).toBe(false);
  await wait(() => expect(source.getBoundingClientRect().height).toBeGreaterThan(height));
});
