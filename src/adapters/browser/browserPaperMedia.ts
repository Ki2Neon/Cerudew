import type { RenderedPreviewPage } from "../../domain/preview";

/** Size probes must never activate a second interactive preview or autoplay.
 * Only normalized media from the preview adapter may enter the document. */
export function mountPaperMedia(root: HTMLElement, html: string) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const media = template.content.querySelectorAll("img,video");
  for (const item of media) {
    item.removeAttribute("id");
    if (item instanceof HTMLVideoElement) {
      item.autoplay = false;
      item.muted = true;
      item.controls = false;
      item.preload = "metadata";
      item.removeAttribute("poster");
    } else {
      item.removeAttribute("loading");
    }
    root.append(item);
  }
  return () => {
    root.replaceChildren();
    for (const item of media) {
      if (!(item instanceof HTMLVideoElement)) continue;
      item.removeAttribute("src");
      item.replaceChildren();
      item.load();
    }
  };
}

export function pendingPaperMedia(root: HTMLElement) {
  return Array.from(root.querySelectorAll("img")).some(image => !image.complete)
    || Array.from(root.querySelectorAll("video")).some(video => !video.readyState && !video.error);
}

/** The continuous surface has no visible paper bands. Keep their media out
 * of its DOM, while retaining load events indexed by the original source. */
export function createPaperMedia(pages: readonly RenderedPreviewPage[]) {
  const root = document.createElement("div");
  root.inert = true;
  root.setAttribute("aria-hidden", "true");
  root.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;visibility:hidden;overflow:hidden;pointer-events:none";
  const unmount: (() => void)[] = [];
  pages.forEach((page, index) => {
    const html = page.html + page.pageChromeConfig.blocks.map(block => block.html).join("");
    if (!/<(?:img|video)\b/iu.test(html)) return;
    const slot = document.createElement("div");
    slot.dataset.cerudewSourcePageIndex = String(index);
    root.append(slot);
    unmount.push(mountPaperMedia(slot, html));
  });
  if (unmount.length) document.body.append(root);
  return { root, dispose() {
    for (const cleanup of unmount) cleanup();
    root.remove();
  } };
}

/** Broken media must not indefinitely delay printing or saving. */
export function waitForPaperMedia(root: HTMLElement, signal?: AbortSignal) {
  if (signal?.aborted || !pendingPaperMedia(root)) return Promise.resolve();
  return new Promise<void>(resolve => {
    const events = ["load", "error", "loadedmetadata"];
    const done = () => {
      window.clearTimeout(timer);
      for (const event of events) root.removeEventListener(event, check, true);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const check = () => { if (!pendingPaperMedia(root)) done(); };
    const timer = window.setTimeout(done, 2000);
    for (const event of events) root.addEventListener(event, check, true);
    signal?.addEventListener("abort", done, { once: true });
  });
}
