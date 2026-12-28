import type { RenderedPreviewPage } from "../../domain/preview";
import { scopeFragmentIds } from "./browserPaperFields";
import { normalizePreviewHtml } from "./browserMarkdownPreviewRenderer";
import { renderMermaidPreviewHtml, resolveMermaidPreviewTheme } from "./browserMermaidRenderer";

const coast = new URL("../../../crates/cerudew-core/assets/dummy/coast.svg?no-inline", import.meta.url).href;

/** Only mount the rendered block containing the main selection. Keep enclosing
 * style scopes and grid siblings so ratios, numbering and inheritance survive. */
function focusBlock(root: DocumentFragment, line: number) {
  let target: HTMLElement | undefined;
  let best = Infinity;
  for (const node of root.querySelectorAll<HTMLElement>("[data-source-line-start]")) {
    const start = Number(node.dataset.sourceLineStart);
    const end = Number(node.dataset.sourceLineEnd ?? start);
    const distance = Math.max(start - line, line - end, 0);
    if (distance < best || (distance === best && target?.contains(node))) {
      target = node;
      best = distance;
    }
  }
  if (!target) return;
  target.dataset.formatTarget = "";
  let block = target;
  while (block.parentElement) block = block.parentElement;
  root.replaceChildren(block);
}

/** Use the renderer's camera metadata on a static six-face orientation
 * diagram. Never mount WebGL or start a turntable in a formatting form. */
function mediaStill(el: HTMLElement) {
  const still = document.createElement("span");
  still.style.cssText = el.style.cssText;
  still.className = "cerudew-preview-still";
  if (el.matches("video, audio")) {
    still.dataset.media = "video";
    still.style.backgroundImage = 'linear-gradient(#10284433,#10284455), url("' + coast + '")';
    still.textContent = "▶";
    return still;
  }
  still.dataset.media = "model";
  const data = el.dataset;
  const cube = document.createElement("span");
  cube.dataset.view = data.cerudewModelView ?? "iso";
  const yaw = Number(data.cerudewModelCameraYaw);
  const pitch = Number(data.cerudewModelCameraPitch);
  if (Number.isFinite(yaw)) cube.style.setProperty("--yaw", -yaw + "deg");
  if (Number.isFinite(pitch)) cube.style.setProperty("--pitch", -pitch + "deg");
  const zoom = Number(data.cerudewModelCameraZoom);
  if (zoom > 0) cube.style.scale = String(Math.min(zoom, 2));
  if (data.cerudewModelProjection !== "orthographic") still.style.perspective = "180px";
  if (data.cerudewModelBg) still.style.backgroundColor = data.cerudewModelBg;
  for (const face of ["F", "B", "L", "R", "T", "D"]) {
    const side = document.createElement("span");
    side.textContent = face;
    cube.append(side);
  }
  still.append(cube);
  return still;
}

async function prepare(html: string, prefix: string, signal: AbortSignal, line?: number) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const root = template.content;
  if (line !== undefined) focusBlock(root, line);
  // Never initialize a player/model, navigate links, or fetch remote media
  // just because the user changed a formatting field.
  for (const el of root.querySelectorAll<HTMLElement>("video, audio, .cerudew-model-viewer")) {
    el.replaceWith(mediaStill(el));
  }
  for (const img of root.querySelectorAll("img")) {
    const src = img.getAttribute("src") ?? "";
    img.removeAttribute("srcset");
    if (!/^(?:cerudew-dummy:|file:|blob:|data:image\/|assets-)/iu.test(src)) {
      img.dataset.substitute = "true";
      img.src = coast;
    }
  }
  for (const el of root.querySelectorAll("[href], [id]")) {
    el.removeAttribute("href");
    el.removeAttribute("id");
  }
  const normalized = await normalizePreviewHtml(template.innerHTML, signal);
  if (!normalized.includes("cerudew-mermaid-block")) return normalized;
  template.innerHTML = await renderMermaidPreviewHtml(normalized, {
    surface: "standard", theme: resolveMermaidPreviewTheme(), signal,
  });
  scopeFragmentIds(template.content, prefix);
  return template.innerHTML;
}

export async function prepareFormatPreview(page: RenderedPreviewPage, line: number | undefined, prefix: string, signal: AbortSignal) {
  const html = await prepare(page.html, prefix, signal, line);
  const blocks = await Promise.all(page.pageChromeConfig.blocks.map(async (block, index) => ({
    ...block, html: await prepare(block.html, prefix + index + "-", signal),
  })));
  return { ...page, html, pageChromeConfig: { ...page.pageChromeConfig, blocks } };
}
