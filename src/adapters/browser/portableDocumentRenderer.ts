import { snapshotContinuous } from "./browserA4Pagination";
import { normalizePreviewHtml } from "./browserMarkdownPreviewRenderer";
import type { RenderedPreviewPage } from "../../domain/preview";
import { t } from "../../i18n";
import { highlightCodeHtml } from "../../features/code/highlight";
import type {
  PortableExportReference,
  PreviewTextStylePayload,
  RenderedPreviewPayload,
} from "../../contracts/generated";
import { invokeTauriCommand } from "../../infra/tauriCommand";
import { withDarkDotForeground } from "./browserDotSource";
import { renderMermaidBlocks } from "./browserMermaidRenderer";
import { renderGeneratedSvgPreviewHtml } from "./browserPlantUmlRenderer";

type PortableBody = {
  html: string;
  resources: PortableExportReference[];
};

type ResourceKind = "image" | "video" | "attachment" | "model" | "diagram";

function locationOf(element: Element): string | null {
  const line = element.closest("[data-source-line-start]")?.getAttribute("data-source-line-start");
  return line ? t("{line}行").replace("{line}", String(Number(line) + 1)) : null;
}

function conversionParameters(model: Element): string | null {
  const pairs: string[] = [];
  for (const name of ["convert", "convert-scale", "convert-center", "convert-force", "convert-up"]) {
    const value = model.getAttribute(`data-cerudew-model-${name}`);
    if (value) pairs.push(`3d_${name.replace(/-/gu, "_")}:${value}`);
  }
  return pairs.join(" ") || null;
}

/** The browser supplies DOM locations and references. Rust resolves and deduplicates the bytes. */
class PortableResources {
  readonly references: PortableExportReference[] = [];

  add(element: Element, kind: ResourceKind, source: string, issue: string | null = null): string {
    const id = `r${this.references.length}`;
    this.references.push({
      id, kind, source, issue,
      location: locationOf(element),
      modelParams: kind === "model" ? conversionParameters(element) : null,
    });
    return id;
  }

  move(element: Element, attribute: string, marker: string, kind: ResourceKind): void {
    const source = element.getAttribute(attribute);
    if (!source || source.startsWith("#")) return;
    const id = this.add(element, kind, source);
    element.removeAttribute(attribute);
    element.setAttribute(`data-cerudew-asset-${marker}`, id);
  }

  captureMedia(root: DocumentFragment): void {
    for (const element of root.querySelectorAll("img,video,.cerudew-model-viewer,a[data-cerudew-attachment-source]")) {
      switch (element.localName) {
        case "img":
          this.move(element, "src", "src", "image");
          break;
        case "video":
          this.move(element, "src", "src", "video");
          this.move(element, "poster", "poster", "image");
          element.removeAttribute("data-cerudew-video-source");
          break;
        case "a":
          this.move(element, "data-cerudew-attachment-source", "download", "attachment");
          break;
        default:
          this.move(element, "data-cerudew-model-source", "model", "model");
          this.move(element, "data-cerudew-model-poster", "model-poster", "image");
          element.removeAttribute("data-cerudew-model-display-src");
      }
    }
  }

  // The SVG finalizer has already normalized these to url(#id), url(data:...)
  // or url(https://...). Keep intra-diagram paint and clipping references intact.
  private captureCss(element: Element, css: string): string {
    return css.replace(/url\(([^)]+)\)/giu, (original, url: string) => {
      const source = url.trim().replace(/^["']|["']$/gu, "");
      if (source.startsWith("#")) return original;
      return `url(#cerudew-asset:${this.add(element, "image", source)})`;
    });
  }

  captureSvg(root: DocumentFragment): void {
    for (const element of root.querySelectorAll("svg, svg *")) {
      if (element.localName === "image") {
        this.move(element, "href", "href", "image");
        this.move(element, "xlink:href", "xlink-href", "image");
      }
      if (element.localName === "style") {
        element.textContent = this.captureCss(element, element.textContent ?? "");
      }
      for (const attribute of element.attributes) {
        if (/url\(/iu.test(attribute.value)) {
          attribute.value = this.captureCss(element, attribute.value);
        }
      }
    }
  }
}

async function renderDiagram(
  block: HTMLElement,
  scheme: "dark" | "light",
  httpsHosts: readonly string[],
  signal?: AbortSignal,
): Promise<HTMLElement> {
  signal?.throwIfAborted();
  const template = document.createElement("template");
  template.content.append(block.cloneNode(true));
  const engine = block.dataset.cerudewGeneratedSvgEngine;
  if (engine === "mermaid") {
    await renderMermaidBlocks(template.content, {
      surface: scheme === "light" ? "portable-light" : "portable-dark",
      theme: "base",
      revision: scheme === "light" ? 1 : 2,
      strict: true,
      httpsHosts,
      signal,
    });
  } else {
    const code = template.content.querySelector(".cerudew-generated-svg-source code");
    if (engine === "dot" && code && scheme === "dark") {
      code.textContent = withDarkDotForeground(code.textContent ?? "");
    }
    template.innerHTML = await renderGeneratedSvgPreviewHtml(template.innerHTML, {
      revision: 0,
      documentKey: "portable",
      plantumlRenderEpoch: 0,
      portableColorScheme: scheme,
      httpsHosts,
      strict: true,
      signal,
    });
  }
  const rendered = template.content.querySelector<HTMLElement>(".cerudew-generated-svg-block");
  if (!rendered?.querySelector(".cerudew-generated-svg-rendered svg")) {
    throw new Error(t("図の描画結果を取得できませんでした"));
  }
  rendered.querySelector(".cerudew-generated-svg-source")?.remove();
  rendered.dataset.cerudewColorScheme = scheme;
  if (rendered.id) rendered.id += `-${scheme}`;
  return rendered;
}

/**
 * Only parse renderer-owned markup, in an inert template. Resolving a desktop
 * path against the application's origin here could accidentally load a URL.
 */
export async function preparePortableBody(
  html: string,
  plantumlHttpsHosts: readonly string[],
  textStyle?: PreviewTextStylePayload,
  signal?: AbortSignal,
): Promise<PortableBody> {
  signal?.throwIfAborted();
  const template = document.createElement("template");
  template.innerHTML = await highlightCodeHtml(html, signal);
  signal?.throwIfAborted();
  const root = template.content;
  const resources = new PortableResources();
  resources.captureMedia(root);
  for (const block of root.querySelectorAll<HTMLElement>(".cerudew-generated-svg-block")) {
    try {
      const light = await renderDiagram(block, "light", plantumlHttpsHosts, signal);
      const dark = await renderDiagram(block, "dark", plantumlHttpsHosts, signal);
      block.replaceWith(light, dark);
    } catch (error) {
      signal?.throwIfAborted();
      const label = (t("図") + " " + (block.dataset.cerudewGeneratedSvgIndex ?? "")).trim();
      resources.add(block, "diagram", label, error instanceof Error ? error.message : String(error));
      const missing = document.createElement("p");
      missing.className = "cerudew-portable-missing";
      missing.textContent = label + t("（生成失敗）");
      block.replaceWith(missing);
    }
  }
  resources.captureSvg(root);
  if (textStyle?.fontFamily || textStyle?.headingFontFamily) {
    const body = document.createElement("div");
    body.style.setProperty("--cerudew-font-family", textStyle.fontFamily);
    body.style.setProperty("--cerudew-heading-font-family", textStyle.headingFontFamily);
    body.style.fontFamily = "var(--cerudew-font-family, var(--preview-font-family))";
    body.append(root);
    root.append(body);
  }
  return { html: template.innerHTML, resources: resources.references };
}

function diagramKey(block: HTMLElement) {
  const { sourceLineStart, cerudewGeneratedSvgEngine, cerudewGeneratedSvgIndex } = block.dataset;
  return [sourceLineStart, cerudewGeneratedSvgEngine, cerudewGeneratedSvgIndex].join("/");
}

/** Never mount portable path references. Rust resolves local destinations
 * for the measurement copy only. The export job owns external downloads. */
async function measurementHtml(
  html: string, diagrams: ReadonlyMap<string, HTMLElement>, hosts: readonly string[], signal?: AbortSignal,
) {
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const block of template.content.querySelectorAll<HTMLElement>(".cerudew-generated-svg-block")) {
    signal?.throwIfAborted();
    // Reuse the light export, which has the same dimensions as paper. A
    // diagram confined to a running block has no continuous counterpart.
    const prepared = diagrams.get(diagramKey(block));
    if (prepared) {
      block.replaceWith(prepared.cloneNode(true));
    } else if (!block.querySelector(".cerudew-generated-svg-rendered svg")) {
      try {
        block.replaceWith(await renderDiagram(block, "light", hosts, signal));
      } catch {
        signal?.throwIfAborted();
        block.textContent = t("図") + " " + (block.dataset.cerudewGeneratedSvgIndex ?? "") + t("（生成失敗）");
      }
    }
  }
  for (const node of template.content.querySelectorAll("[src], [poster], [srcset], image")) {
    node.removeAttribute("srcset");
    for (const name of ["src", "poster", "href", "xlink:href"]) {
      if (!/^(?:data:image\/|file:\/\/\/|cerudew-dummy:)/iu.test(node.getAttribute(name) ?? "")) node.removeAttribute(name);
    }
  }
  return normalizePreviewHtml(template.innerHTML, signal);
}

export async function snapshotPortableHtml(
  html: string, pages: readonly RenderedPreviewPage[] | null | undefined, date: Date, signal?: AbortSignal,
  hosts: readonly string[] = [],
) {
  if (!pages?.length) return snapshotContinuous(html, pages, date, signal);
  const diagrams = new Map<string, HTMLElement>();
  if (html.includes("cerudew-generated-svg-block")) {
    const template = document.createElement("template");
    template.innerHTML = html;
    for (const block of template.content.querySelectorAll<HTMLElement>('.cerudew-generated-svg-block[data-cerudew-color-scheme="light"]')) {
      diagrams.set(diagramKey(block), block);
    }
  }
  const blocks = new Map<string, Promise<string>>();
  const paper = await Promise.all(pages.map(async page => ({
    ...page,
    html: await measurementHtml(page.html, diagrams, hosts, signal),
    pageChromeConfig: {
      ...page.pageChromeConfig,
      blocks: await Promise.all(page.pageChromeConfig.blocks.map(async block => {
        const work = blocks.get(block.html) ?? measurementHtml(block.html, diagrams, hosts, signal);
        blocks.set(block.html, work);
        return { ...block, html: await work };
      })),
    },
  })));
  return snapshotContinuous(html, paper, date, signal);
}

export async function renderPortableDocument(input: {
  readonly filePath?: string | null;
  readonly syntax?: import("../../domain/markdownSyntax").MarkdownSyntax;
  readonly content?: string;
  readonly sessionId?: string | null;
  readonly revision?: number | null;
  readonly plantumlHttpsHosts: readonly string[];
}, signal?: AbortSignal, snapshotTime = new Date()): Promise<PortableBody> {
  signal?.throwIfAborted();
  const snapshot = input.sessionId && input.revision != null
    ? { sessionId: input.sessionId, revision: input.revision }
    : { content: input.content };
  const preview = await invokeTauriCommand<RenderedPreviewPayload>(
    "render_portable_markdown",
    { ...snapshot, filePath: input.filePath, syntax: input.syntax },
    "HTML用の本文を生成できませんでした。",
  );
  if (preview.mode !== "standard") throw new Error(t("HTML用の本文形式が不正です。"));
  const body = await preparePortableBody(preview.html, input.plantumlHttpsHosts, preview.defaultTextStyle, signal);
  const html = await snapshotPortableHtml(body.html, preview.paperPages, snapshotTime, signal, input.plantumlHttpsHosts);
  return { ...body, html };
}
