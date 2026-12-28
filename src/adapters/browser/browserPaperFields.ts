import type { PageChromeRegionConfig, RenderedPreviewPage } from "../../domain/preview";
import { paperClock, paperNumbers, paperFace } from "../../wasm/cerudewWeb";
import { prepareVideoMeasurements } from "./browserPreviewVideo";
import { syncPaperBandLayout } from "./browserPageLayout";
import { fitPreviewTables } from "./browserTableLayout";

export type PaperFields = Readonly<Record<string, string>>;
export const pageFieldPattern = /data-cerudew-variable="(?:abs_)?(?:page|total)"/u;
const fieldSelector = "[data-cerudew-variable]";
export const clockSelector = "[data-cerudew-variable]:not([data-cerudew-variable=page],[data-cerudew-variable=total],[data-cerudew-variable^=abs_])";

export function requiresPaperProjection(page: RenderedPreviewPage): boolean {
  return page.pageChromeConfig.spread || page.pageChromeConfig.blocks.length > 0 || page.html.includes("data-cerudew-variable");
}

export function resolveClock(date: Date): PaperFields {
  const [dayString, time, datetime, year, month, day, hour, minute, second] = paperClock(date);
  return { date: dayString, time, datetime, year, month, day, hour, minute, second };
}

export function numberFields(pages: readonly RenderedPreviewPage[]): PaperFields[] {
  return paperNumbers(pages.map(p => p.pageNumberConfig)).map(([page, total, absPage, absTotal]) =>
    ({ page, total, abs_page: absPage, abs_total: absTotal }));
}

/** Change only the text node. Retain inline font, emphasis and field identity
 * across pagination, so the continuous view can project individual occurrences. */
export function fillFields(root: ParentNode, fields: PaperFields, byId?: ReadonlyMap<string, string>) {
  let stable = true;
  for (const node of root.querySelectorAll<HTMLElement>(fieldSelector)) {
    const value = byId?.get(node.dataset.cerudewField!) ?? fields[node.dataset.cerudewVariable!];
    if (value === undefined) continue;
    const text = node.firstChild?.nodeType === Node.TEXT_NODE ? node.firstChild : document.createTreeWalker(node, NodeFilter.SHOW_TEXT).nextNode();
    if (!text || text.nodeValue === value) continue;
    // The view uses tabular figures. If the shape changes (e.g. 9 -> 10,
    // or a Roman numeral), the old line breaks cannot be reused.
    const previous = text.nodeValue ?? "";
    if (value.length !== previous.length || value.replace(/\d/gu, "0") !== previous.replace(/\d/gu, "0")) stable = false;
    text.nodeValue = value;
  }
  return stable;
}

export function fieldValues(pages: readonly RenderedPreviewPage[], values: readonly PaperFields[]) {
  const result = new Map<string, string>();
  pages.forEach((p, i) => {
    if (!pageFieldPattern.test(p.html)) return;
    const template = document.createElement("template");
    template.innerHTML = p.html;
    for (const node of template.content.querySelectorAll<HTMLElement>(fieldSelector)) {
      const value = values[i]?.[node.dataset.cerudewVariable!];
      const id = node.dataset.cerudewField;
      if (id && value !== undefined && !result.has(id)) result.set(id, value);
    }
  });
  return result;
}

export function fillHtml(html: string, fields: PaperFields, byId?: ReadonlyMap<string, string>) {
  if (!html.includes("data-cerudew-variable")) return html;
  const template = document.createElement("template");
  template.innerHTML = html;
  fillFields(template.content, fields, byId);
  return template.innerHTML;
}

export function paperBandClass(role: PageChromeRegionConfig["role"]) {
  return "markdown-body cerudew-paper-band cerudew-page-" + role;
}

export function bandHtml(blocks: readonly PageChromeRegionConfig[], role: PageChromeRegionConfig["role"]) {
  const block = blocks.find(entry => entry.role === role);
  return block?.html ? '<div class="cerudew-paper-region">' + block.html + '</div>' : "";
}

/** Rust chooses the binding edge. CSS uses physical sides for text and
 * object-position, and start/end for grid and flex placement. */
export function paperAlignmentStyle(insideRight: boolean) {
  return {
    "--cerudew-inside": insideRight ? "right" : "left",
    "--cerudew-outside": insideRight ? "left" : "right",
    "--cerudew-inside-pos": insideRight ? "end" : "start",
    "--cerudew-outside-pos": insideRight ? "start" : "end",
  };
}

export type PaperPass = {
  offset: number;
  readonly numbers: readonly PaperFields[];
  readonly clock: PaperFields;
  readonly heights: Map<number, [number, number]>;
  readonly reserveMaximum: boolean;
};

/** A newly discovered continuation has no counter entry until the next
 * measurement pass. Use the preceding shape instead of a raw placeholder. */
export function sheetNumbers(pass: PaperPass, absolute: number): PaperFields | undefined {
  return pass.numbers[absolute] ?? pass.numbers[pass.numbers.length - 1];
}

/** Keep the measured body when a preceding edit changes only the value of
 * fixed-width digits. A new side, new track width or different numeral shape
 * requires a full measurement. Source identity includes all style and block HTML. */
export function reuseSheets(
  source: RenderedPreviewPage, previous: readonly RenderedPreviewPage[], pass: PaperPass,
): readonly RenderedPreviewPage[] | undefined {
  if (pass.reserveMaximum) return undefined;
  const config = source.pageChromeConfig;
  const result: RenderedPreviewPage[] = [];
  for (const [index, sheet] of previous.entries()) {
    const absolute = pass.offset + index;
    const [left, right, indices, insideRight] = paperFace(config, absolute);
    const old = sheet.pageChromeConfig.blocks;
    if (sheet.pageChromeConfig.insideRight !== insideRight
      || sheet.pageStyle.marginLeft !== (left ?? source.pageStyle.marginLeft)
      || sheet.pageStyle.marginRight !== (right ?? source.pageStyle.marginRight)
      || indices.length !== old.length
      || indices.some((i, n) => config.blocks[i].side !== old[n].side || config.blocks[i].role !== old[n].role)) return undefined;
    let stable = true;
    const fields = { ...pass.clock, ...sheetNumbers(pass, absolute) };
    const update = (html: string) => {
      if (!html.includes("data-cerudew-variable")) return html;
      const template = document.createElement("template");
      template.innerHTML = html;
      if (!fillFields(template.content, fields)) stable = false;
      return template.innerHTML;
    };
    const html = update(sheet.html);
    const blocks = sheet.pageChromeConfig.blocks.map(block => ({ ...block, html: update(block.html) }));
    if (!stable) return undefined;
    result.push({ ...sheet, html, pageChromeConfig: { ...sheet.pageChromeConfig, blocks } });
  }
  return result;
}

/** Resolve side-specific content before the first paint as well as during
 * measurement. Never mount both alternatives while pagination is pending. */
export function projectSheet(
  source: RenderedPreviewPage, index: number, fields: PaperFields, sheet: RenderedPreviewPage = source,
): RenderedPreviewPage {
  const config = source.pageChromeConfig;
  const [left, right, indices, insideRight] = paperFace(config, index);
  const pageStyle = {
    ...sheet.pageStyle,
    marginLeft: left ?? source.pageStyle.marginLeft,
    marginRight: right ?? source.pageStyle.marginRight,
  };
  const blocks = indices.map(i => {
    const block = config.blocks[i];
    return { ...block, html: fillHtml(block.html, fields) };
  });
  return { ...sheet, pageStyle, pageChromeConfig: { ...config, insideRight, blocks } };
}

/** Resolve both margins from the physical sheet's side, before measuring any
 * body content. The measuring frame is unscaled, even in two-page view. */
export function prepareSheet(
  frame: HTMLElement, source: RenderedPreviewPage, index: number, pass?: PaperPass, viewport?: HTMLElement | null,
) {
  const absolute = (pass?.offset ?? 0) + index;
  const fields = { ...pass?.clock, ...(pass && sheetNumbers(pass, absolute)) };
  const sheet = projectSheet(source, absolute, fields);
  const pageStyle = { ...sheet.pageStyle };
  for (const [key, value] of Object.entries(paperAlignmentStyle(!!sheet.pageChromeConfig.insideRight))) {
    frame.style.setProperty(key, value);
  }
  frame.style.setProperty("--cerudew-page-margin-left", pageStyle.marginLeft);
  frame.style.setProperty("--cerudew-page-margin-right", pageStyle.marginRight);
  frame.style.setProperty("--cerudew-page-margin-top", pageStyle.marginTop);
  frame.style.setProperty("--cerudew-page-margin-bottom", pageStyle.marginBottom);
  const measured: [number, number] = [0, 0];
  for (const role of ["header", "footer"] as const) {
    const html = bandHtml(sheet.pageChromeConfig.blocks, role);
    if (!html) continue;
    const band = document.createElement("div");
    band.className = paperBandClass(role);
    const template = document.createElement("template");
    template.innerHTML = html;
    prepareVideoMeasurements(template, viewport);
    band.append(template.content);
    frame.append(band);
    fitPreviewTables(band);
    syncPaperBandLayout(band, 1);
    const dimension = role === "header" ? 0 : 1;
    const height = Math.ceil(band.getBoundingClientRect().height);
    band.remove();
    const maximum = measured[dimension] = Math.max(height, pass?.heights.get(absolute)?.[dimension] ?? 0);
    const reserve = pass?.reserveMaximum ? maximum : height;
    const edge = role === "header" ? "marginTop" : "marginBottom";
    const requested = parseFloat(role === "header" ? getComputedStyle(frame).paddingTop : getComputedStyle(frame).paddingBottom);
    if (reserve > requested) {
      pageStyle[edge] = reserve + "px";
      frame.style.setProperty(role === "header" ? "--cerudew-page-margin-top" : "--cerudew-page-margin-bottom", pageStyle[edge]);
    }
  }
  pass?.heights.set(absolute, measured);
  return { ...sheet, pageStyle };
}

/** SVG paint servers, markers and styles are document-scoped. Give every
 * repeated fragment its own references so they never shadow the active slide. */
export function scopeFragmentIds(fragment: DocumentFragment, prefix: string) {
  const ids = new Map<string, string>();
  for (const element of fragment.querySelectorAll("[id]")) {
    const id = element.id;
    element.id = prefix + id;
    ids.set(id, element.id);
  }
  if (ids.size === 0) return;
  const localUrls = (value: string) => value.replace(/url\((["']?)#([^"')]+)\1\)/gu,
    (match, quote: string, id: string) => ids.has(id) ? "url(" + quote + "#" + ids.get(id) + quote + ")" : match);
  for (const element of fragment.querySelectorAll("svg,svg *, [href]")) {
    for (const attribute of element.attributes) {
      if (attribute.localName === "href" && attribute.value.startsWith("#")) {
        const target = ids.get(attribute.value.slice(1));
        if (target) attribute.value = "#" + target;
      } else if (attribute.value.includes("url(")) {
        attribute.value = localUrls(attribute.value);
      }
    }
    if (element.localName === "style") {
      // Restrict #id rewriting to selectors, leaving color literals unchanged.
      element.textContent = localUrls(element.textContent ?? "").replace(/#([\w-]+)(?=[^{}]*\{)/gu,
        (match, id: string) => ids.has(id) ? "#" + ids.get(id) : match);
    }
  }
}
