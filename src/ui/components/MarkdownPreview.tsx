import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent as ReactDragEvent, type FormEvent as ReactFormEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type UIEvent as ReactUIEvent, type WheelEvent as ReactWheelEvent } from "react";
import {
  createCerudewModelViewerScope,
  persistCerudewModelViewerSnapshots,
  preserveReusableCerudewModelViewers,
  type ModelViewerScope,
} from "../../adapters/browser/browserModelRenderer";
import { createPaperMedia } from "../../adapters/browser/browserPaperMedia";
import { syncA4PageLayout } from "../../adapters/browser/browserPageLayout";
import { BOUNDED_SLOT } from "../../adapters/browser/browserPageRatio";
import { prepareCerudewVideoPosterFrame } from "../../adapters/browser/browserVideoPosterFrame";
import { applyVideoIntrinsicSize, PreviewVideoSession, prepareVideoMeasurements } from "../../adapters/browser/browserPreviewVideo";
import { bandHtml, clockSelector, fieldValues, fillFields, fillHtml, numberFields, paperAlignmentStyle, paperBandClass, projectSheet, requiresPaperProjection, resolveClock, scopeFragmentIds } from "../../adapters/browser/browserPaperFields";
import { paperRightPage } from "../../wasm/cerudewWeb";
import { measureA4RenderedPage, paginatePaper } from "../../adapters/browser/browserA4Pagination";
import { prepareA4TocRows } from "../../adapters/browser/browserA4Toc";
import { fitPreviewTables } from "../../adapters/browser/browserTableLayout";
import {
  A4_PAGE_WIDTH_MM,
  CSS_MM_TO_PX,
  DEFAULT_PAGE_CHROME_CONFIG,
  DEFAULT_PAGE_NUMBER_CONFIG,
  DEFAULT_PAGE_STYLE,
  DEFAULT_PREVIEW_TEXT_STYLE,
  type PageChromeConfig,
  type PageChromeRegionConfig,
  type PageNumberConfig,
  type PageStyle,
  type PreviewDisplayMode,
  type PreviewTextStyle,
  type RenderedPreviewPage,
} from "../../domain/preview";
import { shouldPreserveGeneratedSvgDiagramDom } from "./plantUmlPreviewPolicy";
import { shouldSuppressPreviewNativeDrag } from "../../features/preview-navigation/domain/previewNativeDragPolicy";

const A4_PAGE_WIDTH_FOR_FIT_PX = A4_PAGE_WIDTH_MM * CSS_MM_TO_PX;
const MIN_A4_SCALE = 0.1;
const DEFAULT_MAX_PREVIEW_ZOOM_SCALE = 2;
const INTERACTIVE_PREVIEW_PAN_THRESHOLD_PX = 3;
const PREVIEW_CURSOR_TARGET_CLASS_NAME = "preview-section__cursor-target";
const PREVIEW_CURSOR_SCROLL_PADDING_PX = 72;
const PREVIEW_CURSOR_VIEWPORT_ANCHOR_RATIO = 0.35;
const A4_PAGE_NAVIGATION_SCROLL_MARGIN_PX = 16;
const CERUDEW_VIDEO_FRAME_CLASS_NAME = "cerudew-video-frame";
const CERUDEW_VIDEO_ERROR_CLASS_NAME = "cerudew-video-error";
const CERUDEW_VIDEO_POSTER_IMAGE_CLASS_NAME = "cerudew-video-poster-image";
const CERUDEW_MODEL_VIEWER_CLASS_NAME = "cerudew-model-viewer";
const CERUDEW_GENERATED_SVG_REUSE_SELECTOR = ".cerudew-persistent-generated-svg-diagram[data-cerudew-generated-svg-reuse-key]";
const PREVIEW_INTERACTIVE_ELEMENT_SELECTOR = `a, button, input, textarea, select, video, .${CERUDEW_MODEL_VIEWER_CLASS_NAME}`;
const CERUDEW_VIDEO_FAILED_STATE = "failed";
const CERUDEW_VIDEO_POSTER_IMAGE_HIDDEN_STATE = "hidden";
const VIDEO_HAVE_METADATA_READY_STATE = 1;
const URL_SCHEME_PATTERN = /^([a-z][a-z0-9+.-]*):/iu;

type PreviewFitMode = "width" | "page";
type ActiveSourceLineScrollMode = "center" | "none" | "page";

type A4PhysicalPageEntry = {
  readonly page: RenderedPreviewPage;
  readonly sourceIndex: number;
  readonly key: string;
};

function sameRenderedPageContent(left: RenderedPreviewPage, right: RenderedPreviewPage): boolean {
  if (left === right) return true;
  return left.html === right.html
    && JSON.stringify(left.pageStyle) === JSON.stringify(right.pageStyle)
    && JSON.stringify(left.textStyle) === JSON.stringify(right.textStyle)
    && JSON.stringify(left.pageNumberConfig) === JSON.stringify(right.pageNumberConfig)
    && JSON.stringify(left.pageChromeConfig) === JSON.stringify(right.pageChromeConfig);
}

type MarkdownPreviewProps = {
  readonly activeSourceLine?: number | null;
  readonly activeSourceLineScrollMode?: ActiveSourceLineScrollMode;
  readonly defaultPageStyle?: PageStyle;
  readonly defaultTextStyle?: PreviewTextStyle;
  readonly displayMode: PreviewDisplayMode;
  readonly twoPageView?: boolean;
  readonly snapshotTime?: Date;
  readonly enableInteractiveViewportNavigation?: boolean;
  /** A physical sheet already split and numbered by the presenter source. */
  readonly fixedPage?: NumberedRenderedPreviewPage;
  readonly html: string;
  readonly maximumZoomScale?: number;
  readonly minimumZoomScale?: number;
  /** Allow a small catalogue viewport to fit even large poster sheets. */
  readonly minimumPaperScale?: number;
  readonly onPagePositionChange?: (position: { index: number; count: number }) => void;
  readonly onOpenExternalLink?: (url: string) => void;
  readonly onPreviewContextMenu?: (
    clientX: number,
    clientY: number,
    modelViewer: HTMLElement | null,
    modelViewerRoot: HTMLElement,
    image?: HTMLImageElement | null,
  ) => void;
  readonly onSourceLineDoubleClick?: (lineNumber: number) => void;
  readonly onZoomScaleChange?: (zoomScale: number) => void;
  readonly pages?: readonly RenderedPreviewPage[];
  readonly sectionHtmls?: readonly string[];
  readonly pageTransitionFadeMs?: number;
  readonly previewFitMode?: PreviewFitMode;
  readonly suppressTextSelectionOnDoubleClick?: boolean;
  /** @deprecated Use activeSourceLineScrollMode. */
  readonly followActiveSourceLine?: boolean;
  readonly previewNavigationRequest?: PreviewNavigationRequest | null;
  readonly zoomScale?: number;
};

export type PreviewNavigationRequest = {
  readonly direction: -1 | 1;
  readonly requestId: number;
};

type PreviewBlockInfo = {
  readonly containerRect: DOMRect;
  readonly rect: DOMRect;
  readonly visibilityScore: number;
};

type PreviewTargetCandidate = {
  readonly element: HTMLElement;
  readonly sourceLineEnd: number;
  readonly sourceLineStart: number;
  readonly span: number;
};

type NearestPreviewTargetCandidate = PreviewTargetCandidate & {
  readonly distance: number;
};

type PreviewPageConfig = {
  readonly pageStyle: PageStyle;
  readonly textStyle: PreviewTextStyle;
  readonly pageNumberConfig: PageNumberConfig;
  readonly pageChromeConfig: PageChromeConfig;
};

type NumberedRenderedPreviewPage = RenderedPreviewPage & {
  readonly tocPageNumberText: string;
};

type PreviewCssProperties = CSSProperties & Record<string, string | number | undefined>;

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function getPreviewPageConfig(page: RenderedPreviewPage): PreviewPageConfig {
  return {
    pageStyle: page.pageStyle,
    textStyle: page.textStyle,
    pageNumberConfig: page.pageNumberConfig,
    pageChromeConfig: page.pageChromeConfig,
  };
}

function getPreviewPageStyle(pageConfig: PreviewPageConfig): CSSProperties {
  const style: PreviewCssProperties = {
    ...paperAlignmentStyle(pageConfig.pageChromeConfig.insideRight ?? pageConfig.pageChromeConfig.rightBinding),
    "--cerudew-page-width": pageConfig.pageStyle.width,
    "--cerudew-page-height": pageConfig.pageStyle.height,
    "--cerudew-page-margin-top": pageConfig.pageStyle.marginTop,
    "--cerudew-page-margin-right": pageConfig.pageStyle.marginRight,
    "--cerudew-page-margin-bottom": pageConfig.pageStyle.marginBottom,
    "--cerudew-page-margin-left": pageConfig.pageStyle.marginLeft,
    "--cerudew-font-size": pageConfig.textStyle.fontSize,
  };

  if (pageConfig.textStyle.fontFamily.trim().length > 0) {
    style["--cerudew-font-family"] = pageConfig.textStyle.fontFamily;
  }

  if (pageConfig.textStyle.headingFontFamily.trim().length > 0) {
    style["--cerudew-heading-font-family"] = pageConfig.textStyle.headingFontFamily;
  }

  return style;
}

function getPreviewPageScaleStyle(page: RenderedPreviewPage, scale: number): CSSProperties {
  const widthPx = cssLengthToPx(page.pageStyle.width);
  const heightPx = cssLengthToPx(page.pageStyle.height);

  return {
    "--a4-scale": scale,
    width: Number.isFinite(widthPx) ? `${widthPx * scale}px` : `calc(${page.pageStyle.width} * ${scale})`,
    height: Number.isFinite(heightPx) ? `${heightPx * scale}px` : `calc(${page.pageStyle.height} * ${scale})`,
  } as CSSProperties;
}

function cssLengthToPx(value: string): number {
  const match = /^([0-9]+(?:\.[0-9]+)?)(px|mm|cm|in|pt|pc)$/iu.exec(value.trim());

  if (match === null) {
    return Number.NaN;
  }

  const amount = Number.parseFloat(match[1] ?? "");
  const unit = (match[2] ?? "").toLowerCase();

  if (!Number.isFinite(amount)) {
    return Number.NaN;
  }

  switch (unit) {
    case "px":
      return amount;
    case "mm":
      return amount * CSS_MM_TO_PX;
    case "cm":
      return amount * CSS_MM_TO_PX * 10;
    case "in":
      return amount * 96;
    case "pt":
      return amount * (96 / 72);
    case "pc":
      return amount * 16;
    default:
      return Number.NaN;
  }
}

function getA4PreviewPageElements(previewViewport: HTMLElement): HTMLElement[] {
  return Array.from(
    previewViewport.querySelectorAll<HTMLElement>(".preview-section__page-scale"),
  );
}

function findNearestA4PreviewPageIndex(
  previewViewport: HTMLElement,
  previewPages: readonly HTMLElement[],
): number | null {
  if (previewPages.length === 0) {
    return null;
  }

  const viewportCenterTop = previewViewport.scrollTop + (previewViewport.clientHeight / 2);

  return previewPages.reduce((nearestIndex, previewPage, index) => {
    const nearestPage = previewPages[nearestIndex];
    const nearestDistance = Math.abs(
      nearestPage.offsetTop + (nearestPage.offsetHeight / 2) - viewportCenterTop,
    );
    const previewPageDistance = Math.abs(
      previewPage.offsetTop + (previewPage.offsetHeight / 2) - viewportCenterTop,
    );

    return previewPageDistance < nearestDistance ? index : nearestIndex;
  }, 0);
}

function scrollPreviewToA4Page(previewViewport: HTMLElement, previewPage: HTMLElement): void {
  previewViewport.scrollTo({
    top: Math.max(0, previewPage.offsetTop - A4_PAGE_NAVIGATION_SCROLL_MARGIN_PX),
    left: previewPage.offsetLeft < previewViewport.scrollLeft ||
      previewPage.offsetLeft + previewPage.offsetWidth > previewViewport.scrollLeft + previewViewport.clientWidth
      ? Math.max(0, previewPage.offsetLeft - A4_PAGE_NAVIGATION_SCROLL_MARGIN_PX) : previewViewport.scrollLeft,
    behavior: "auto",
  });
}

function resolveA4ZoomAnchorElement(
  previewViewport: HTMLElement,
  eventTarget: EventTarget | null,
  clientX: number,
  clientY: number,
): HTMLElement | null {
  const targetElement = resolveEventTargetElement(eventTarget);
  const targetPage = targetElement?.closest<HTMLElement>(".preview-section__page-frame") ?? null;

  if (targetPage !== null && previewViewport.contains(targetPage)) {
    return targetPage;
  }

  return Array.from(previewViewport.querySelectorAll<HTMLElement>(".preview-section__page-frame"))
    .find((previewPage) => isPointInsideRect(previewPage.getBoundingClientRect(), clientX, clientY))
    ?? null;
}

function resolveEventTargetElement(eventTarget: EventTarget | null): Element | null {
  if (eventTarget instanceof Element) {
    return eventTarget;
  }

  if (eventTarget instanceof Node && eventTarget.parentElement !== null) {
    return eventTarget.parentElement;
  }

  return null;
}

function isPointInsideRect(rect: DOMRect, clientX: number, clientY: number): boolean {
  return clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
}

function getVisibleAreaWithinContainer(subject: DOMRect, container: DOMRect): number {
  const visibleWidth = Math.max(0, Math.min(subject.right, container.right) - Math.max(subject.left, container.left));
  const visibleHeight = Math.max(0, Math.min(subject.bottom, container.bottom) - Math.max(subject.top, container.top));

  return visibleWidth * visibleHeight;
}

function getPreviewBlockInfo(
  previewViewport: HTMLElement,
  previewBlock: HTMLElement,
): PreviewBlockInfo | null {
  const rect = previewBlock.getBoundingClientRect();

  if (rect.width <= 0 || rect.height <= 0) {
    return null;
  }

  const containerRect = previewViewport.getBoundingClientRect();

  return {
    containerRect,
    rect,
    visibilityScore: getVisibleAreaWithinContainer(rect, containerRect),
  };
}

function getPreviewTargetCandidate(previewBlock: HTMLElement): PreviewTargetCandidate | null {
  const sourceLineStart = Number.parseInt(previewBlock.dataset.sourceLineStart ?? "", 10);
  const sourceLineEnd = Number.parseInt(previewBlock.dataset.sourceLineEnd ?? "", 10);

  if (!Number.isFinite(sourceLineStart) || !Number.isFinite(sourceLineEnd)) {
    return null;
  }

  return {
    element: previewBlock,
    sourceLineEnd,
    sourceLineStart,
    span: Math.max(0, sourceLineEnd - sourceLineStart),
  };
}

function isMoreSpecificPreviewTarget(
  candidate: PreviewTargetCandidate,
  current: PreviewTargetCandidate,
): boolean {
  if (current.element !== candidate.element && current.element.contains(candidate.element)) {
    return true;
  }

  if (current.element !== candidate.element && candidate.element.contains(current.element)) {
    return false;
  }

  return false;
}

function getSourceLineProgress(
  sourceLineRange: { start: number; end: number },
  activeSourceLine: number,
): number {
  if (sourceLineRange.end <= sourceLineRange.start) {
    return 0.5;
  }

  return clamp(
    (Math.max(sourceLineRange.start, Math.min(activeSourceLine, sourceLineRange.end)) - sourceLineRange.start)
      / (sourceLineRange.end - sourceLineRange.start),
    0,
    1,
  );
}

function findPreviewCursorTarget(
  previewViewport: HTMLElement,
  activeSourceLine: number,
): HTMLElement | null {
  const previewBlocks = Array.from(
    previewViewport.querySelectorAll<HTMLElement>("[data-source-line-start][data-source-line-end]"),
  );
  let containingBlock: PreviewTargetCandidate | null = null;
  let nearestBlock: NearestPreviewTargetCandidate | null = null;

  for (const previewBlock of previewBlocks) {
    const candidate = getPreviewTargetCandidate(previewBlock);

    if (candidate === null) {
      continue;
    }

    if (activeSourceLine >= candidate.sourceLineStart && activeSourceLine <= candidate.sourceLineEnd) {
      if (
        containingBlock === null
        || candidate.span < containingBlock.span
        || (candidate.span === containingBlock.span && isMoreSpecificPreviewTarget(candidate, containingBlock))
      ) {
        containingBlock = candidate;
      }

      continue;
    }

    const distance = activeSourceLine < candidate.sourceLineStart
      ? candidate.sourceLineStart - activeSourceLine
      : activeSourceLine - candidate.sourceLineEnd;

    if (
      nearestBlock === null
      || distance < nearestBlock.distance
      || (
        distance === nearestBlock.distance
        && (
          candidate.span < nearestBlock.span
          || (candidate.span === nearestBlock.span && isMoreSpecificPreviewTarget(candidate, nearestBlock))
        )
      )
    ) {
      nearestBlock = {
        ...candidate,
        distance,
      };
    }
  }

  return containingBlock?.element ?? nearestBlock?.element ?? null;
}

function getPreviewCursorTargetLineRange(
  previewTarget: HTMLElement,
): { start: number; end: number } | null {
  const sourceLineStart = Number.parseInt(previewTarget.dataset.sourceLineStart ?? "", 10);
  const sourceLineEnd = Number.parseInt(previewTarget.dataset.sourceLineEnd ?? "", 10);

  if (!Number.isFinite(sourceLineStart) || !Number.isFinite(sourceLineEnd)) {
    return null;
  }

  return {
    start: sourceLineStart,
    end: sourceLineEnd,
  };
}

function resolveDoubleClickSourceLine(
  previewViewport: HTMLElement,
  previewTarget: HTMLElement,
  clientX: number,
  clientY: number,
): number | null {
  const previewTargetLineRange = getPreviewCursorTargetLineRange(previewTarget);
  const previewBlockInfo = getPreviewBlockInfo(previewViewport, previewTarget);

  if (previewTargetLineRange === null || previewBlockInfo === null) {
    return null;
  }

  if (!isPointInsideRect(previewBlockInfo.rect, clientX, clientY)) {
    return null;
  }

  const lineProgress = previewBlockInfo.rect.height <= 0
    ? 0.5
    : clamp((clientY - previewBlockInfo.rect.top) / previewBlockInfo.rect.height, 0, 1);
  const zeroBasedLineNumber = previewTargetLineRange.end <= previewTargetLineRange.start
    ? previewTargetLineRange.start
    : Math.round(
      previewTargetLineRange.start
        + ((previewTargetLineRange.end - previewTargetLineRange.start) * lineProgress),
    );

  return zeroBasedLineNumber + 1;
}

function resolveExternalLink(anchor: HTMLAnchorElement): string | null {
  const href = anchor.getAttribute("href")?.trim() ?? "";

  if (href.length === 0 || href.startsWith("#")) {
    return null;
  }

  const scheme = URL_SCHEME_PATTERN.exec(href)?.[1]?.toLocaleLowerCase("en-US") ?? "";

  if (scheme !== "http" && scheme !== "https") {
    return null;
  }

  try {
    const parsedUrl = new URL(href);

    return parsedUrl.protocol === "http:" || parsedUrl.protocol === "https:"
      ? parsedUrl.href
      : null;
  } catch {
    return null;
  }
}

function resolvePreviewHashTargetId(anchor: HTMLAnchorElement): string | null {
  const href = anchor.getAttribute("href")?.trim() ?? "";

  if (!href.startsWith("#") || href.length <= 1) {
    return null;
  }

  try {
    return decodeURIComponent(href.slice(1));
  } catch {
    return href.slice(1);
  }
}

function scrollPreviewHashTarget(previewViewport: HTMLElement, targetId: string): void {
  for (const element of previewViewport.querySelectorAll<HTMLElement>("[id]")) {
    if (element.id !== targetId) {
      continue;
    }

    element.scrollIntoView({ block: "start", behavior: "auto" });
    return;
  }
}

function hardenPreviewSurfaceNavigation(surface: HTMLElement): void {
  for (const form of surface.querySelectorAll<HTMLFormElement>("form")) {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
  }

  for (const anchor of surface.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    anchor.removeAttribute("target");
    anchor.setAttribute("rel", "noreferrer noopener");
  }
}

function resolveNumberedPreviewPages(pages: readonly RenderedPreviewPage[]): readonly NumberedRenderedPreviewPage[] {
  const values = numberFields(pages);
  return pages.map((page, index) => ({
    ...page,
    tocPageNumberText: values[index].page,
  }));
}

const MAX_A4_HEADING_CACHE_ENTRIES = 512;
const MAX_A4_TOC_HTML_CACHE_ENTRIES = 32;

type A4TocHtmlCacheEntry = {
  readonly headingPageNumbersKey: string;
  readonly html: string;
};

function collectA4HeadingPageNumbers(
  pages: readonly NumberedRenderedPreviewPage[],
  headingKeysByHtml: Map<string, readonly string[]>,
): ReadonlyMap<string, string> {
  const pageNumbersByHeading = new Map<string, string>();

  pages.forEach((page) => {
    let headingKeys = headingKeysByHtml.get(page.html);
    if (headingKeys !== undefined) {
      headingKeysByHtml.delete(page.html);
      headingKeysByHtml.set(page.html, headingKeys);
    } else {
      if (!/<h[1-6](?=[\s>])/iu.test(page.html)) {
        headingKeys = [];
      } else {
        const template = document.createElement("template");
        template.innerHTML = page.html;
        headingKeys = Array.from(template.content.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6"))
          .flatMap((heading) => {
            const keys: string[] = [];
            if (heading.id) keys.push(`id:${heading.id}`);
            const line = heading.dataset.sourceLineStart;
            if (line !== undefined) keys.push(`line:${line}`);
            return keys;
          });
      }
      if (headingKeysByHtml.size >= MAX_A4_HEADING_CACHE_ENTRIES) {
        const oldestHtml = headingKeysByHtml.keys().next().value;
        if (oldestHtml !== undefined) {
          headingKeysByHtml.delete(oldestHtml);
        }
      }
      headingKeysByHtml.set(page.html, headingKeys);
    }

    for (const headingId of headingKeys) {
      if (!pageNumbersByHeading.has(headingId)) {
        pageNumbersByHeading.set(headingId, page.tocPageNumberText);
      }
    }
  });

  return pageNumbersByHeading;
}

function resolveA4TocPageNumberHtml(
  html: string,
  pageNumbersByHeading: ReadonlyMap<string, string>,
): string {
  if (!html.includes("cerudew-toc")) {
    return html;
  }

  const template = document.createElement("template");
  template.innerHTML = html;

  prepareA4TocRows(template.content, pageNumbersByHeading);
  return template.innerHTML;
}

function resolveA4TocPageNumbers(
  pages: readonly NumberedRenderedPreviewPage[],
  headingKeysByHtml: Map<string, readonly string[]>,
  tocHtmlBySource: Map<string, A4TocHtmlCacheEntry>,
): readonly NumberedRenderedPreviewPage[] {
  if (!pages.some((page) => page.html.includes("cerudew-toc"))) {
    return pages;
  }

  const pageNumbersByHeading = collectA4HeadingPageNumbers(pages, headingKeysByHtml);
  const headingPageNumbersKey = JSON.stringify([...pageNumbersByHeading]);

  return pages.map((page) => {
    if (!page.html.includes("cerudew-toc")) {
      return page;
    }
    const cached = tocHtmlBySource.get(page.html);
    if (cached?.headingPageNumbersKey === headingPageNumbersKey) {
      tocHtmlBySource.delete(page.html);
      tocHtmlBySource.set(page.html, cached);
      return { ...page, html: cached.html };
    }
    const html = resolveA4TocPageNumberHtml(page.html, pageNumbersByHeading);
    if (tocHtmlBySource.size >= MAX_A4_TOC_HTML_CACHE_ENTRIES) {
      const oldestHtml = tocHtmlBySource.keys().next().value;
      if (oldestHtml !== undefined) {
        tocHtmlBySource.delete(oldestHtml);
      }
    }
    tocHtmlBySource.set(page.html, { headingPageNumbersKey, html });
    return { ...page, html };
  });
}

function PaperBand({ page, role }: { page: RenderedPreviewPage; role: PageChromeRegionConfig["role"] }) {
  // The same Rust-rendered HTML and wrapper are used in the measurement frame and print.
  const prefix = useId();
  const html = useMemo(() => {
    const markup = bandHtml(page.pageChromeConfig.blocks, role);
    if (!markup.includes(' id="')) return markup;
    const template = document.createElement("template");
    template.innerHTML = markup;
    scopeFragmentIds(template.content, prefix.replace(/\W/gu, "") + "-");
    return template.innerHTML;
  }, [page.pageChromeConfig.blocks, prefix, role]);
  // A fresh innerHTML object replaces identical images. Their load events
  // would invalidate the page and start another measurement indefinitely.
  const content = useMemo(() => ({ __html: html }), [html]);
  return html ? <div className={paperBandClass(role)} dangerouslySetInnerHTML={content} /> : null;
}

function resolveCerudewVideoFrame(video: HTMLVideoElement): HTMLElement | null {
  const parentElement = video.parentElement;

  return parentElement instanceof HTMLElement && parentElement.classList.contains(CERUDEW_VIDEO_FRAME_CLASS_NAME)
    ? parentElement
    : null;
}

function ensureCerudewVideoFrame(video: HTMLVideoElement): HTMLElement {
  const currentFrame = resolveCerudewVideoFrame(video);

  if (currentFrame !== null) {
    return currentFrame;
  }

  const frame = document.createElement("span");
  frame.className = CERUDEW_VIDEO_FRAME_CLASS_NAME;
  // The poster frame becomes the layout item in place of the video.
  for (const property of ["--cerudew-slot-x", "--cerudew-slot-y"]) {
    const position = video.style.getPropertyValue(property);
    if (position) frame.style.setProperty(property, position);
  }
  // Keep the authored edges on the reusable player. CSS suppresses them
  // only while this frame owns the margins.
  for (const side of ["Top", "Right", "Bottom", "Left"] as const) {
    const key = `margin${side}` as const;
    if (video.style[key]) frame.style[key] = video.style[key];
  }
  if (video.parentElement?.classList.contains("cerudew-ratio-content") && !video.hasAttribute("data-cerudew-page-fit")) {
    frame.style.width = video.style.width;
    frame.style.height = video.style.height;
  }
  video.insertAdjacentElement("beforebegin", frame);
  frame.appendChild(video);

  return frame;
}

function resolveVideoSiblingAnchor(video: HTMLVideoElement): HTMLElement {
  return resolveCerudewVideoFrame(video) ?? video;
}

function resolveVideoErrorElement(video: HTMLVideoElement): HTMLElement | null {
  const nextElement = resolveVideoSiblingAnchor(video).nextElementSibling;

  return nextElement instanceof HTMLElement && nextElement.classList.contains(CERUDEW_VIDEO_ERROR_CLASS_NAME)
    ? nextElement
    : null;
}

function ensureVideoErrorElement(video: HTMLVideoElement): HTMLElement {
  const currentElement = resolveVideoErrorElement(video);

  if (currentElement !== null) {
    return currentElement;
  }

  const errorElement = document.createElement("span");
  errorElement.className = CERUDEW_VIDEO_ERROR_CLASS_NAME;
  errorElement.hidden = true;
  errorElement.setAttribute("role", "alert");
  resolveVideoSiblingAnchor(video).insertAdjacentElement("afterend", errorElement);

  return errorElement;
}

function setCerudewVideoFrameLoadState(video: HTMLVideoElement, state: string | null): void {
  const frame = resolveCerudewVideoFrame(video);

  if (frame === null) {
    return;
  }

  if (state === null) {
    delete frame.dataset.cerudewVideoLoadState;
    return;
  }

  frame.dataset.cerudewVideoLoadState = state;
}

function showVideoLoadError(video: HTMLVideoElement): void {
  const errorElement = ensureVideoErrorElement(video);
  const altText = video.dataset.cerudewVideoAlt?.trim() ?? "";
  const source = video.dataset.cerudewVideoSource?.trim() || video.currentSrc || video.getAttribute("src") || "";

  video.dataset.cerudewVideoLoadState = CERUDEW_VIDEO_FAILED_STATE;
  setCerudewVideoFrameLoadState(video, CERUDEW_VIDEO_FAILED_STATE);
  errorElement.textContent = [
    "動画を読み込めませんでした",
    altText,
    source,
  ].filter((line) => line.length > 0).join("\n");
  errorElement.hidden = false;
}

function hideVideoLoadError(video: HTMLVideoElement): void {
  delete video.dataset.cerudewVideoLoadState;
  setCerudewVideoFrameLoadState(video, null);

  const errorElement = resolveVideoErrorElement(video);
  if (errorElement !== null) {
    errorElement.hidden = true;
  }
}

type PreviewHtmlSurfaceElement = "article" | "main";

type PreviewHtmlSurfaceProps = {
  readonly className: string;
  readonly element: PreviewHtmlSurfaceElement;
  readonly videoSession: PreviewVideoSession;
  readonly html: string;
  readonly style?: CSSProperties;
};

function syncReusablePlantUmlDiagramAttributes(target: HTMLElement, source: HTMLElement): void {
  for (const attribute of Array.from(target.attributes)) {
    if (!source.hasAttribute(attribute.name)) {
      target.removeAttribute(attribute.name);
    }
  }
  for (const attribute of Array.from(source.attributes)) {
    target.setAttribute(attribute.name, attribute.value);
  }
}

function preserveReusableGeneratedSvgDiagrams(currentRoot: ParentNode, nextRoot: ParentNode): void {
  const reusableDiagrams = new Map<string, HTMLElement>();
  for (const diagram of currentRoot.querySelectorAll<HTMLElement>(CERUDEW_GENERATED_SVG_REUSE_SELECTOR)) {
    const reuseKey = diagram.dataset.cerudewGeneratedSvgReuseKey;
    if (reuseKey !== undefined) {
      reusableDiagrams.set(reuseKey, diagram);
    }
  }
  for (const nextDiagram of nextRoot.querySelectorAll<HTMLElement>(CERUDEW_GENERATED_SVG_REUSE_SELECTOR)) {
    const reuseKey = nextDiagram.dataset.cerudewGeneratedSvgReuseKey;
    if (reuseKey === undefined) {
      continue;
    }
    const reusableDiagram = reusableDiagrams.get(reuseKey);
    if (reusableDiagram === undefined || !reusableDiagram.isConnected) {
      continue;
    }
    reusableDiagrams.delete(reuseKey);
    if (!shouldPreserveGeneratedSvgDiagramDom(
      reusableDiagram.dataset.cerudewGeneratedSvgDiagramState,
      nextDiagram.dataset.cerudewGeneratedSvgDiagramState,
    )) {
      continue;
    }
    syncReusablePlantUmlDiagramAttributes(reusableDiagram, nextDiagram);
    nextDiagram.replaceWith(reusableDiagram);
  }
}

function applyPreviewSurfaceHtml(surface: HTMLElement, html: string, videoSession: PreviewVideoSession): void {
  const template = document.createElement("template");

  template.innerHTML = html;
  videoSession.prepare(template.content);
  persistCerudewModelViewerSnapshots(surface);
  preserveReusableGeneratedSvgDiagrams(surface, template.content);
  preserveReusableCerudewModelViewers(surface, template.content);
  surface.replaceChildren(...Array.from(template.content.childNodes));
  hardenPreviewSurfaceNavigation(surface);
}

function syncPreviewSurfaceModelViewers(
  surface: HTMLElement,
  scopeRef: { current: ModelViewerScope | null },
): void {
  if (scopeRef.current === null) {
    scopeRef.current = createCerudewModelViewerScope(surface);
  }

  scopeRef.current.sync();
}

function isPreviewSurfaceFullscreen(surface: HTMLElement): boolean {
  const fullscreenElement = document.fullscreenElement;

  return fullscreenElement instanceof Element
    && (fullscreenElement === surface || surface.contains(fullscreenElement));
}

const PreviewHtmlSurface = memo(function PreviewHtmlSurface({
  className,
  element,
  html,
  style,
  videoSession,
}: PreviewHtmlSurfaceProps) {
  const surfaceRef = useRef<HTMLElement | null>(null);
  const appliedHtmlRef = useRef<string | null>(null);
  const modelViewerScopeRef = useRef<ModelViewerScope | null>(null);
  const pendingHtmlRef = useRef<string | null>(null);

  const handleSurfaceRef = useCallback((node: HTMLElement | null) => {
    if (surfaceRef.current !== node) {
      modelViewerScopeRef.current?.dispose();
      modelViewerScopeRef.current = null;
      appliedHtmlRef.current = null;
      pendingHtmlRef.current = null;
    }

    surfaceRef.current = node;
  }, []);

  useLayoutEffect(() => {
    const surface = surfaceRef.current;

    if (surface === null || appliedHtmlRef.current === html) {
      return;
    }

    if (isPreviewSurfaceFullscreen(surface)) {
      pendingHtmlRef.current = html;
      return;
    }

    applyPreviewSurfaceHtml(surface, html, videoSession);
    syncPreviewSurfaceModelViewers(surface, modelViewerScopeRef);
    appliedHtmlRef.current = html;
    pendingHtmlRef.current = null;
  }, [html, videoSession]);

  useLayoutEffect(() => {
    const handleFullscreenChange = () => {
      const surface = surfaceRef.current;
      const pendingHtml = pendingHtmlRef.current;

      if (surface === null || pendingHtml === null || isPreviewSurfaceFullscreen(surface)) {
        return;
      }

      applyPreviewSurfaceHtml(surface, pendingHtml, videoSession);
      syncPreviewSurfaceModelViewers(surface, modelViewerScopeRef);
      appliedHtmlRef.current = pendingHtml;
      pendingHtmlRef.current = null;
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);

    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
    };
  }, [videoSession]);

  useLayoutEffect(() => () => {
    modelViewerScopeRef.current?.dispose();
    modelViewerScopeRef.current = null;
    appliedHtmlRef.current = null;
    pendingHtmlRef.current = null;
  }, []);

  if (element === "main") {
    return <main ref={handleSurfaceRef} className={className} style={style} />;
  }

  return <article ref={handleSurfaceRef} className={className} style={style} />;
});

function resolveCerudewVideoPosterImage(frame: HTMLElement): HTMLImageElement | null {
  const posterImage = frame.querySelector(`img.${CERUDEW_VIDEO_POSTER_IMAGE_CLASS_NAME}`);

  return posterImage instanceof HTMLImageElement ? posterImage : null;
}

function setCerudewVideoPosterImageHidden(video: HTMLVideoElement, hidden: boolean): void {
  const frame = resolveCerudewVideoFrame(video);
  const posterImage = frame === null ? null : resolveCerudewVideoPosterImage(frame);

  if (hidden) {
    video.dataset.cerudewVideoPosterImageState = CERUDEW_VIDEO_POSTER_IMAGE_HIDDEN_STATE;
  } else {
    delete video.dataset.cerudewVideoPosterImageState;
  }

  if (posterImage !== null) {
    posterImage.hidden = hidden;
  }
}

function prepareCerudewVideoPosterImage(video: HTMLVideoElement): () => void {
  const posterUrl = video.dataset.cerudewVideoPoster || video.getAttribute("poster") || "";

  if (posterUrl.length === 0) {
    return () => {};
  }

  const frame = ensureCerudewVideoFrame(video);
  video.dataset.cerudewVideoPoster = posterUrl;
  video.removeAttribute("poster");

  let posterImage = resolveCerudewVideoPosterImage(frame);
  if (posterImage === null) {
    posterImage = document.createElement("img");
    posterImage.className = CERUDEW_VIDEO_POSTER_IMAGE_CLASS_NAME;
    posterImage.alt = "";
    posterImage.decoding = "async";
    posterImage.setAttribute("aria-hidden", "true");
    frame.appendChild(posterImage);
  }
  // The overlay covers the video border box. Keep its content at the same
  // inset and anchor so that playback does not shift the picture.
  for (const key of [
    "objectPosition", "borderWidth", "borderStyle", "borderColor", "borderRadius",
    "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
  ] as const) {
    posterImage.style[key] = video.style[key];
  }
  if (posterImage.getAttribute("src") !== posterUrl) {
    posterImage.src = posterUrl;
  }

  const hidePosterImage = () => {
    setCerudewVideoPosterImageHidden(video, true);
  };

  if (
    !video.paused
    || video.dataset.cerudewVideoPosterPlaybackStarted === "true"
    || video.dataset.cerudewVideoPosterImageState === CERUDEW_VIDEO_POSTER_IMAGE_HIDDEN_STATE
  ) {
    hidePosterImage();
  } else {
    setCerudewVideoPosterImageHidden(video, false);
  }

  video.addEventListener("play", hidePosterImage);
  video.addEventListener("playing", hidePosterImage);

  return () => {
    video.removeEventListener("play", hidePosterImage);
    video.removeEventListener("playing", hidePosterImage);
  };
}

function syncCerudewVideoIntrinsicSize(video: HTMLVideoElement): void {
  applyVideoIntrinsicSize(video, video, resolveCerudewVideoFrame(video) ?? video);
}

type PaperPaginationOptions = Pick<MarkdownPreviewProps,
  "defaultPageStyle" | "defaultTextStyle" | "displayMode" | "fixedPage" | "html" | "pages"
> & {
  readonly measureOnly?: boolean;
  readonly continuousPaper?: boolean;
  readonly snapshotTime?: Date;
  readonly onError?: (message: string) => void;
};

/** Measure logical pages once, then resolve numbering and TOC against the physical sheets.
 * A presenter can publish the result even while its editor tab is in the background. */
export function usePaperPagination(
  {
    defaultPageStyle = DEFAULT_PAGE_STYLE,
    defaultTextStyle = DEFAULT_PREVIEW_TEXT_STYLE,
    displayMode,
    fixedPage,
    html,
    pages,
    measureOnly = false,
    continuousPaper = false,
    snapshotTime,
    onError,
  }: PaperPaginationOptions,
  previewViewportRef: { readonly current: HTMLElement | null },
) {
  const headingKeysByHtmlRef = useRef(new Map<string, readonly string[]>());
  const tocHtmlBySourceRef = useRef(new Map<string, A4TocHtmlCacheEntry>());
  const a4PaginationCacheRef = useRef(new Map<RenderedPreviewPage, readonly RenderedPreviewPage[]>());
  const measuredSources = useRef<readonly RenderedPreviewPage[]>([]);
  const previousSourcePagesRef = useRef<readonly RenderedPreviewPage[]>([]);
  const a4SourceIdsRef = useRef(new WeakMap<RenderedPreviewPage, number>());
  const nextA4SourceIdRef = useRef(0);
  const [paginationError, setPaginationError] = useState("");
  const [a4PaginationEpoch, setA4PaginationEpoch] = useState(0);

  const normalizedPages = useMemo(() => {
    if (fixedPage) return [fixedPage];
    if (pages !== undefined && (measureOnly || pages.length > 0)) {
      // IPC/subwindow updates deserialize every page. Reuse unchanged source objects
      // so only the modified page loses its physical-layout cache and DOM identity.
      return pages.map((page, index) => {
        const previous = previousSourcePagesRef.current[index];
        return previous !== undefined && sameRenderedPageContent(page, previous) ? previous : page;
      });
    }

    return [{
      html,
      pageStyle: defaultPageStyle,
      textStyle: defaultTextStyle,
      pageNumberConfig: DEFAULT_PAGE_NUMBER_CONFIG,
      pageChromeConfig: DEFAULT_PAGE_CHROME_CONFIG,
    }];
  }, [defaultPageStyle, defaultTextStyle, fixedPage, html, measureOnly, pages]);
  useLayoutEffect(() => {
    previousSourcePagesRef.current = normalizedPages;
  }, [normalizedPages]);
  const dynamicPaper = useMemo(
    () => displayMode === "a4" && normalizedPages.some(requiresPaperProjection),
    [displayMode, normalizedPages],
  );
  const { a4DisplayEntries, ready } = useMemo(() => {
    // The epoch invalidates this projection after the mutable measurement cache changes.
    void a4PaginationEpoch;
    if (fixedPage) {
      return { a4DisplayEntries: [{ page: fixedPage, sourceIndex: 0, key: "presenter" }], ready: true };
    }
    let complete = !dynamicPaper || (measuredSources.current.length === normalizedPages.length
      && normalizedPages.every((page, i) => measuredSources.current[i] === page));
    const entries: readonly A4PhysicalPageEntry[] = normalizedPages.flatMap((page, sourceIndex) => {
      let sourceId = a4SourceIdsRef.current.get(page);
      if (sourceId === undefined) {
        sourceId = ++nextA4SourceIdRef.current;
        a4SourceIdsRef.current.set(page, sourceId);
      }
      const measured = a4PaginationCacheRef.current.get(page);
      if (measured === undefined) complete = false;
      return (measured ?? [page]).map((physicalPage, physicalIndex) => ({
        page: physicalPage,
        sourceIndex,
        key: `${sourceId}:${physicalIndex}`,
      }));
    });
    return { a4DisplayEntries: entries, ready: complete };
  }, [a4PaginationEpoch, dynamicPaper, fixedPage, normalizedPages]);
  const a4DisplayPages = useMemo(() => {
    const sheets = a4DisplayEntries.map(entry => entry.page);
    if (ready || !dynamicPaper) return sheets;
    const fields = numberFields(sheets);
    return sheets.map((sheet, i) => ({
      ...projectSheet(normalizedPages[a4DisplayEntries[i].sourceIndex], i, fields[i], sheet),
      html: fillHtml(sheet.html, fields[i]),
    }));
  }, [a4DisplayEntries, dynamicPaper, normalizedPages, ready]);
  const numberedA4DisplayPages = useMemo(
    () => fixedPage ? [fixedPage] : resolveA4TocPageNumbers(
      resolveNumberedPreviewPages(a4DisplayPages),
      headingKeysByHtmlRef.current,
      tocHtmlBySourceRef.current,
    ),
    [a4DisplayPages, fixedPage],
  );

  // Media and font events invalidate readiness immediately. Publish it again
  // after committing the measured DOM, even if page HTML stayed identical.
  useLayoutEffect(() => {
    const viewport = previewViewportRef.current;
    if (displayMode === "a4" && viewport) {
      viewport.dataset.cerudewA4PaginationReady = String(ready);
    }
  }, [a4PaginationEpoch, displayMode, normalizedPages, previewViewportRef, ready]);

  useLayoutEffect(() => {
    setPaginationError("");
    if (!dynamicPaper || fixedPage) measuredSources.current = [];
    if (fixedPage || displayMode !== "a4") {
      a4PaginationCacheRef.current.clear();
      return;
    }

    const viewport = previewViewportRef.current;
    const probes = continuousPaper ? createPaperMedia(normalizedPages) : undefined;
    const mediaRoot = probes?.root ?? viewport;
    const cache = a4PaginationCacheRef.current;
    const activeSources = new Set(normalizedPages);
    for (const cachedSource of cache.keys()) {
      if (!activeSources.has(cachedSource)) {
        cache.delete(cachedSource);
      }
    }

    let timerId: number | null = null;
    let frameId: number | null = null;
    let disposed = false;
    let pending: Generator<void, void> | null = null;
    // The source can be hidden throughout a presentation. Hidden WebViews
    // suspend animation frames and throttle nested timers to one per second.
    const slices = measureOnly ? new MessageChannel() : null;
    function* paginateChangedPages(): Generator<void, void> {
      if (dynamicPaper) {
        const groups = yield* paginatePaper(normalizedPages, mediaRoot, snapshotTime ?? new Date(), cache);
        groups.forEach((group, i) => cache.set(normalizedPages[i], group));
        measuredSources.current = normalizedPages;
        setPaginationError("");
        setA4PaginationEpoch(epoch => epoch + 1);
        return;
      }
      let changed = false;
      for (const page of normalizedPages) {
        if (cache.has(page)) continue;
        const result = yield* measureA4RenderedPage(page, viewport);
        cache.set(page, result);
        changed = true;
      }
      if (changed) setA4PaginationEpoch(epoch => epoch + 1);
    }
    const scheduleSlice = () => {
      if (slices) slices.port2.postMessage(null);
      else frameId = window.requestAnimationFrame(runSlice);
    };
    const runSlice = () => {
      frameId = null;
      if (disposed || !pending) return;
      const deadline = performance.now() + 8;
      try {
        do {
          if (pending.next().done) {
            pending = null;
            return;
          }
        } while (performance.now() < deadline);
      } catch (error) {
        pending = null;
        const message = error instanceof Error ? error.message : String(error);
        setPaginationError(message);
        onError?.(message);
        return;
      }
      scheduleSlice();
    };
    if (slices) slices.port1.onmessage = runSlice;
    const cancelPagination = () => {
      if (timerId !== null) window.clearTimeout(timerId);
      if (frameId !== null) window.cancelAnimationFrame(frameId);
      // Generator.return closes the measurement root in finally, including
      // updates superseded by new editor revisions or late font/media sizes.
      pending?.return();
      pending = null;
      frameId = null;
      timerId = null;
    };
    const schedulePagination = () => {
      cancelPagination();
      timerId = window.setTimeout(() => {
        timerId = null;
        pending = paginateChangedPages();
        scheduleSlice();
      }, 40);
    };
    const invalidateMediaPage = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const scale = target.closest<HTMLElement>("[data-cerudew-source-page-index]");
      if (scale === null) return;
      const sourceIndex = Number(scale.dataset.cerudewSourcePageIndex);
      const source = normalizedPages[sourceIndex];
      if (source === undefined) return;
      cache.delete(source);
      if (viewport) viewport.dataset.cerudewA4PaginationReady = "false";
      schedulePagination();
    };
    const invalidateFonts = () => {
      if (disposed) return;
      cache.clear();
      if (viewport) viewport.dataset.cerudewA4PaginationReady = "false";
      schedulePagination();
    };

    schedulePagination();
    mediaRoot?.addEventListener("load", invalidateMediaPage, true);
    mediaRoot?.addEventListener("error", invalidateMediaPage, true);
    mediaRoot?.addEventListener("loadedmetadata", invalidateMediaPage, true);
    document.fonts.addEventListener?.("loadingdone", invalidateFonts);
    const themeObserver = new MutationObserver(invalidateFonts);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-app-theme", "data-preview-colors"],
    });
    if (document.fonts.status !== "loaded") {
      void document.fonts.ready.then(invalidateFonts);
    }

    return () => {
      disposed = true;
      cancelPagination();
      slices?.port1.close();
      slices?.port2.close();
      mediaRoot?.removeEventListener("load", invalidateMediaPage, true);
      mediaRoot?.removeEventListener("error", invalidateMediaPage, true);
      mediaRoot?.removeEventListener("loadedmetadata", invalidateMediaPage, true);
      document.fonts.removeEventListener?.("loadingdone", invalidateFonts);
      probes?.dispose();
      themeObserver.disconnect();
    };
  }, [continuousPaper, displayMode, dynamicPaper, fixedPage, measureOnly, normalizedPages, onError, previewViewportRef, snapshotTime]);

  return { normalizedPages, a4DisplayEntries, a4DisplayPages, numberedA4DisplayPages, ready, paginationError };
}

/** The preview, audience and inert slide list share the same physical paper and chrome. */
function pairPlacement(page: RenderedPreviewPage, index: number): CSSProperties {
  const { rightBinding, cover } = page.pageChromeConfig;
  const right = paperRightPage(index, rightBinding, cover);
  return {
    gridRow: 1 + Math.floor((index + Number(cover)) / 2),
    gridColumn: right ? 2 : 1,
    justifySelf: right ? "start" : "end",
  };
}

export function PaperSheet({ page, sourceIndex, scale, placement, children }: {
  readonly placement?: CSSProperties;
  readonly page: NumberedRenderedPreviewPage;
  readonly sourceIndex?: number;
  readonly scale: number;
  readonly children: ReactNode;
}) {
  return (
    <div
      className="preview-section__page-scale"
      data-cerudew-source-page-index={sourceIndex}
      style={{ ...getPreviewPageScaleStyle(page, scale), ...placement }}
    >
      <div className="preview-section__page-frame" style={getPreviewPageStyle(getPreviewPageConfig(page))}>
        <PaperBand page={page} role="header" />
        {children}
        <PaperBand page={page} role="footer" />
      </div>
    </div>
  );
}

function MarkdownPreviewComponent({
  activeSourceLine = null,
  twoPageView = false,
  snapshotTime,
  activeSourceLineScrollMode,
  defaultPageStyle = DEFAULT_PAGE_STYLE,
  defaultTextStyle = DEFAULT_PREVIEW_TEXT_STYLE,
  displayMode,
  enableInteractiveViewportNavigation = false,
  fixedPage,
  html,
  maximumZoomScale = DEFAULT_MAX_PREVIEW_ZOOM_SCALE,
  minimumZoomScale = MIN_A4_SCALE,
  minimumPaperScale = MIN_A4_SCALE,
  onPagePositionChange,
  onOpenExternalLink,
  onPreviewContextMenu,
  onSourceLineDoubleClick,
  onZoomScaleChange,
  pages,
  sectionHtmls,
  pageTransitionFadeMs = 0,
  previewFitMode = "width",
  suppressTextSelectionOnDoubleClick = false,
  followActiveSourceLine = true,
  previewNavigationRequest = null,
  zoomScale = 1,
}: MarkdownPreviewProps) {
  const previewViewportRef = useRef<HTMLElement | null>(null);
  const activeA4PageIndexRef = useRef(0);
  const lastCursorTargetRef = useRef<HTMLElement | null>(null);
  const pageTransitionAnimationRef = useRef<Animation | null>(null);
  const pageTransitionOverlayRef = useRef<HTMLElement | null>(null);
  const pendingA4NavigationScrollRef = useRef(false);
  const pendingViewportZoomAnchorRef = useRef<{
    readonly anchorElement: HTMLElement | null;
    readonly anchorElementOffsetX: number;
    readonly anchorElementOffsetY: number;
    readonly previousDisplayScale: number;
    readonly nextDisplayScale: number;
    readonly scrollLeft: number;
    readonly scrollTop: number;
    readonly viewportOffsetX: number;
    readonly viewportOffsetY: number;
  } | null>(null);
  const panPointerStateRef = useRef<{
    readonly pointerId: number;
    readonly startClientX: number;
    readonly startClientY: number;
    readonly startScrollLeft: number;
    readonly startScrollTop: number;
  } | null>(null);
  const [videoSession] = useState(() => new PreviewVideoSession());
  const [fullscreenEpoch, setFullscreenEpoch] = useState(0);
  useLayoutEffect(() => {
    const refreshDeferredMedia = () => setFullscreenEpoch(epoch => epoch + 1);
    document.addEventListener("fullscreenchange", refreshDeferredMedia);
    return () => {
      document.removeEventListener("fullscreenchange", refreshDeferredMedia);
      videoSession.dispose();
    };
  }, [videoSession]);
  const [a4FitScale, setA4FitScale] = useState(1);
  const [activeA4PageIndex, setActiveA4PageIndex] = useState(0);
  const [isViewportPanning, setIsViewportPanning] = useState(false);
  const continuousPaper = displayMode === "standard" && !!pages?.length;
  const { normalizedPages, a4DisplayEntries, a4DisplayPages, numberedA4DisplayPages, paginationError } = usePaperPagination(
    { continuousPaper, defaultPageStyle, defaultTextStyle, displayMode: continuousPaper ? "a4" : displayMode, fixedPage, html, pages, snapshotTime },
    previewViewportRef,
  );
  useEffect(() => {
    if (displayMode === "a4" && onPagePositionChange) {
      onPagePositionChange({ index: activeA4PageIndex, count: numberedA4DisplayPages.length });
    }
  }, [activeA4PageIndex, displayMode, numberedA4DisplayPages.length, onPagePositionChange]);

  const continuousValues = useMemo(() => continuousPaper
    ? fieldValues(numberedA4DisplayPages, numberFields(numberedA4DisplayPages)) : undefined,
    [continuousPaper, numberedA4DisplayPages]);
  const continuousHtml = useMemo(() => continuousValues
    ? fillHtml(html, {}, continuousValues) : html, [html, continuousValues]);
  const continuousSections = useMemo(() => continuousValues
    ? sectionHtmls?.map(section => fillHtml(section, {}, continuousValues)) : sectionHtmls, [sectionHtmls, continuousValues]);
  useLayoutEffect(() => {
    const root = previewViewportRef.current;
    if (!root?.querySelector(clockSelector)) return;
    const refresh = () => fillFields(root, resolveClock(snapshotTime ?? new Date()));
    refresh();
    if (snapshotTime) return;
    const timer = window.setInterval(refresh, 1000);
    return () => window.clearInterval(timer);
  }, [numberedA4DisplayPages, continuousHtml, continuousSections, displayMode, snapshotTime]);
  const currentPreviewPages = displayMode === "a4" ? numberedA4DisplayPages : normalizedPages;
  const currentPreviewPageHtmls = useMemo(
    () => currentPreviewPages.map((page) => page.html),
    [currentPreviewPages],
  );
  const resolvedActiveSourceLineScrollMode = activeSourceLineScrollMode
    ?? (followActiveSourceLine ? "center" : "none");

  const clearViewportPan = useCallback((previewViewport?: HTMLElement) => {
    const viewport = previewViewport ?? previewViewportRef.current;

    if (viewport !== null && panPointerStateRef.current !== null && viewport.hasPointerCapture(panPointerStateRef.current.pointerId)) {
      viewport.releasePointerCapture(panPointerStateRef.current.pointerId);
    }

    panPointerStateRef.current = null;
    setIsViewportPanning(false);
  }, []);

  const handlePreviewViewportRef = useCallback((node: HTMLElement | null) => {
    previewViewportRef.current = node;
  }, []);

  const updateActiveA4PageIndex = useCallback((nextPageIndex: number) => {
    activeA4PageIndexRef.current = nextPageIndex;
    setActiveA4PageIndex((currentPageIndex) => (
      currentPageIndex === nextPageIndex ? currentPageIndex : nextPageIndex
    ));
  }, []);

  const updateActiveA4PageIndexFromScroll = useCallback((previewViewport: HTMLElement) => {
    const previewPages = getA4PreviewPageElements(previewViewport);
    const nearestPageIndex = findNearestA4PreviewPageIndex(previewViewport, previewPages);

    if (nearestPageIndex === null) {
      return;
    }

    const current = previewPages[activeA4PageIndexRef.current];
    if (current && current.offsetTop === previewPages[nearestPageIndex].offsetTop &&
        current.offsetLeft + current.offsetWidth > previewViewport.scrollLeft &&
        current.offsetLeft < previewViewport.scrollLeft + previewViewport.clientWidth) return;
    updateActiveA4PageIndex(nearestPageIndex);
  }, [updateActiveA4PageIndex]);

  const handlePreviewScroll = useCallback((event: ReactUIEvent<HTMLElement>) => {
    updateActiveA4PageIndexFromScroll(event.currentTarget);
  }, [updateActiveA4PageIndexFromScroll]);

  const interactiveViewportNavigationEnabled = enableInteractiveViewportNavigation && onZoomScaleChange !== undefined;

  const startPreviewPageTransitionFade = useCallback(() => {
    const previewViewport = previewViewportRef.current;
    const duration = Math.max(0, pageTransitionFadeMs);

    if (previewViewport === null || duration <= 0) {
      return;
    }

    const viewportRect = previewViewport.getBoundingClientRect();

    if (viewportRect.width <= 0 || viewportRect.height <= 0) {
      return;
    }

    pageTransitionAnimationRef.current?.cancel();
    pageTransitionOverlayRef.current?.remove();

    // A transient fade overlay must never restart playback or fetch media.
    const template = document.createElement("template");
    template.innerHTML = previewViewport.outerHTML;
    prepareVideoMeasurements(template, previewViewport);
    const overlay = template.content.firstElementChild as HTMLElement;
    overlay.setAttribute("aria-hidden", "true");
    overlay.classList.add("preview-section__transition-overlay");
    overlay.style.left = `${viewportRect.left}px`;
    overlay.style.top = `${viewportRect.top}px`;
    overlay.style.width = `${viewportRect.width}px`;
    overlay.style.height = `${viewportRect.height}px`;
    overlay.scrollLeft = previewViewport.scrollLeft;
    overlay.scrollTop = previewViewport.scrollTop;
    document.body.append(overlay);
    overlay.scrollLeft = previewViewport.scrollLeft;
    overlay.scrollTop = previewViewport.scrollTop;
    pageTransitionOverlayRef.current = overlay;

    const animation = overlay.animate(
      [
        { opacity: 1 },
        { opacity: 0 },
      ],
      {
        duration,
        easing: "linear",
      },
    );
    const cleanup = () => {
      if (pageTransitionAnimationRef.current === animation) {
        pageTransitionAnimationRef.current = null;
      }

      if (pageTransitionOverlayRef.current === overlay) {
        pageTransitionOverlayRef.current = null;
      }

      overlay.remove();
    };

    pageTransitionAnimationRef.current = animation;
    animation.onfinish = cleanup;
    animation.oncancel = cleanup;
  }, [pageTransitionFadeMs]);

  useEffect(() => (
    () => {
      pageTransitionAnimationRef.current?.cancel();
      pageTransitionAnimationRef.current = null;
      pageTransitionOverlayRef.current?.remove();
      pageTransitionOverlayRef.current = null;
    }
  ), []);

  const handlePreviewDoubleClick = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    if (onSourceLineDoubleClick === undefined) {
      return;
    }

    const previewViewport = previewViewportRef.current;

    if (previewViewport === null) {
      return;
    }

    const eventTarget = resolveEventTargetElement(event.target);

    if (eventTarget === null) {
      return;
    }

    if (eventTarget.closest(PREVIEW_INTERACTIVE_ELEMENT_SELECTOR) !== null) {
      return;
    }

    const previewTarget = eventTarget.closest<HTMLElement>("[data-source-line-start][data-source-line-end]");

    if (previewTarget === null) {
      return;
    }

    const sourceLine = resolveDoubleClickSourceLine(
      previewViewport,
      previewTarget,
      event.clientX,
      event.clientY,
    );

    if (sourceLine === null) {
      return;
    }

    if (suppressTextSelectionOnDoubleClick) {
      event.preventDefault();
      window.getSelection()?.removeAllRanges();
    }

    onSourceLineDoubleClick(sourceLine);
  }, [onSourceLineDoubleClick, suppressTextSelectionOnDoubleClick]);

  const handlePreviewMouseDown = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    if (!suppressTextSelectionOnDoubleClick || event.detail < 2) {
      return;
    }

    const eventTarget = resolveEventTargetElement(event.target);

    if (eventTarget?.closest(PREVIEW_INTERACTIVE_ELEMENT_SELECTOR) !== null) {
      return;
    }

    event.preventDefault();
  }, [suppressTextSelectionOnDoubleClick]);

  const handlePreviewClick = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    const eventTarget = resolveEventTargetElement(event.target);

    if (eventTarget === null) {
      return;
    }

    const anchor = eventTarget.closest<HTMLAnchorElement>("a[href]");

    if (anchor === null) {
      return;
    }

    const hashTargetId = resolvePreviewHashTargetId(anchor);

    if (hashTargetId !== null) {
      event.preventDefault();
      scrollPreviewHashTarget(event.currentTarget, hashTargetId);
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    const externalLink = resolveExternalLink(anchor);

    if (externalLink === null || onOpenExternalLink === undefined) {
      return;
    }

    onOpenExternalLink(externalLink);
  }, [onOpenExternalLink]);

  const handlePreviewSubmit = useCallback((event: ReactFormEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
  }, []);

  const handlePreviewContextMenu = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    if (onPreviewContextMenu === undefined) {
      return;
    }

    clearViewportPan();
    event.preventDefault();
    const eventTarget = resolveEventTargetElement(event.target);
    const modelViewer = eventTarget?.closest<HTMLElement>(`.${CERUDEW_MODEL_VIEWER_CLASS_NAME}`) ?? null;

    const image = modelViewer ? null : eventTarget?.closest<HTMLImageElement>("img[data-source-line-start]");
    onPreviewContextMenu(event.clientX, event.clientY, modelViewer, event.currentTarget, image);
  }, [clearViewportPan, onPreviewContextMenu]);

  const normalizedZoomScale = useMemo(
    () => clamp(zoomScale, minimumZoomScale, maximumZoomScale),
    [maximumZoomScale, minimumZoomScale, zoomScale],
  );

  const effectiveA4Scale = useMemo(
    () => Math.max(minimumPaperScale, a4FitScale * normalizedZoomScale),
    [a4FitScale, minimumPaperScale, normalizedZoomScale],
  );

  const currentDisplayScale = useMemo(
    () => (displayMode === "a4" ? effectiveA4Scale : normalizedZoomScale),
    [displayMode, effectiveA4Scale, normalizedZoomScale],
  );

  const maxA4PageWidthPx = useMemo(
    () => {
      const pageWidths = a4DisplayPages
        .map((page) => cssLengthToPx(page.pageStyle.width))
        .filter(Number.isFinite);

      return pageWidths.length > 0 ? Math.max(...pageWidths) : A4_PAGE_WIDTH_FOR_FIT_PX;
    },
    [a4DisplayPages],
  );

  const activeA4Page = a4DisplayPages[Math.min(activeA4PageIndex, Math.max(0, a4DisplayPages.length - 1))]
    ?? a4DisplayPages[0]
    ?? null;

  useEffect(() => {
    activeA4PageIndexRef.current = activeA4PageIndex;
  }, [activeA4PageIndex]);

  useEffect(() => {
    if (displayMode !== "a4") {
      updateActiveA4PageIndex(0);
      return;
    }

    const maxPageIndex = Math.max(0, numberedA4DisplayPages.length - 1);
    const nextPageIndex = clamp(activeA4PageIndexRef.current, 0, maxPageIndex);

    updateActiveA4PageIndex(nextPageIndex);
  }, [displayMode, numberedA4DisplayPages.length, updateActiveA4PageIndex]);

  const standardPreviewContentStyle = useMemo(
    () => {
      const textStyle = defaultTextStyle;
      const style: PreviewCssProperties = { zoom: normalizedZoomScale };

      if (textStyle.fontFamily.trim().length > 0) {
        style["--cerudew-font-family"] = textStyle.fontFamily;
      }

      if (textStyle.headingFontFamily.trim().length > 0) {
        style["--cerudew-heading-font-family"] = textStyle.headingFontFamily;
      }

      return style;
    },
    [defaultTextStyle, normalizedZoomScale],
  );

  useLayoutEffect(() => {
    if (displayMode !== "a4") {
      return;
    }

    const previewBody = previewViewportRef.current;

    if (previewBody === null) {
      return;
    }

    let animationFrameId: number | null = null;

    const updateA4Scale = () => {
      const previewBodyStyle = window.getComputedStyle(previewBody);
      const paddingX = Number.parseFloat(previewBodyStyle.paddingLeft) + Number.parseFloat(previewBodyStyle.paddingRight);
      const paddingY = Number.parseFloat(previewBodyStyle.paddingTop) + Number.parseFloat(previewBodyStyle.paddingBottom);
      const availableWidth = Math.max(0, (previewBody.clientWidth - paddingX - (twoPageView ? 12 : 0)) / (twoPageView ? 2 : 1));
      const availableHeight = Math.max(0, previewBody.clientHeight - paddingY);
      const activePageWidthPx = activeA4Page === null ? Number.NaN : cssLengthToPx(activeA4Page.pageStyle.width);
      const activePageHeightPx = activeA4Page === null ? Number.NaN : cssLengthToPx(activeA4Page.pageStyle.height);
      const nextScale = previewFitMode === "page"
        && Number.isFinite(activePageWidthPx)
        && Number.isFinite(activePageHeightPx)
        && activePageWidthPx > 0
        && activePageHeightPx > 0
        ? Math.max(
            minimumPaperScale,
            Math.min(availableWidth / activePageWidthPx, availableHeight / activePageHeightPx),
          )
        : Math.max(
            minimumPaperScale,
            availableWidth / maxA4PageWidthPx,
          );

      setA4FitScale((currentScale) => (Math.abs(currentScale - nextScale) < 0.001 ? currentScale : nextScale));
    };

    updateA4Scale();

    const resizeObserver = new ResizeObserver(() => {
      if (animationFrameId !== null) {
        window.cancelAnimationFrame(animationFrameId);
      }

      animationFrameId = window.requestAnimationFrame(() => {
        animationFrameId = null;
        updateA4Scale();
      });
    });

    resizeObserver.observe(previewBody);

    return () => {
      if (animationFrameId !== null) {
        window.cancelAnimationFrame(animationFrameId);
      }

      resizeObserver.disconnect();
    };
  }, [activeA4Page, displayMode, maxA4PageWidthPx, minimumPaperScale, previewFitMode, twoPageView]);

  useLayoutEffect(() => {
    const previewViewport = previewViewportRef.current;

    if (previewViewport === null) {
      return;
    }

    videoSession.sync(previewViewport);
    const previewVideos = Array.from(
      previewViewport.querySelectorAll<HTMLVideoElement>("video[data-cerudew-video-source]"),
    );
    const videoCleanups: Array<() => void> = [];
    const handleVideoLoaded = (event: Event) => {
      if (event.currentTarget instanceof HTMLVideoElement) {
        syncCerudewVideoIntrinsicSize(event.currentTarget);
        hideVideoLoadError(event.currentTarget);
      }
    };
    const handleVideoError = (event: Event) => {
      if (event.currentTarget instanceof HTMLVideoElement) {
        showVideoLoadError(event.currentTarget);
      }
    };

    for (const previewVideo of previewVideos) {
      videoCleanups.push(prepareCerudewVideoPosterImage(previewVideo));
      ensureVideoErrorElement(previewVideo);
      videoCleanups.push(prepareCerudewVideoPosterFrame(previewVideo));
      previewVideo.addEventListener("loadedmetadata", handleVideoLoaded);
      previewVideo.addEventListener("loadeddata", handleVideoLoaded);
      previewVideo.addEventListener("canplay", handleVideoLoaded);
      previewVideo.addEventListener("error", handleVideoError);

      if (previewVideo.readyState >= VIDEO_HAVE_METADATA_READY_STATE) {
        syncCerudewVideoIntrinsicSize(previewVideo);
      }

      if (previewVideo.error !== null) {
        showVideoLoadError(previewVideo);
      } else if (previewVideo.readyState >= VIDEO_HAVE_METADATA_READY_STATE) {
        hideVideoLoadError(previewVideo);
      }
    }

    return () => {
      for (const cleanup of videoCleanups) {
        cleanup();
      }
      for (const previewVideo of previewVideos) {
        previewVideo.removeEventListener("loadedmetadata", handleVideoLoaded);
        previewVideo.removeEventListener("loadeddata", handleVideoLoaded);
        previewVideo.removeEventListener("canplay", handleVideoLoaded);
        previewVideo.removeEventListener("error", handleVideoError);
      }
    };
  }, [currentPreviewPageHtmls, displayMode, fullscreenEpoch, html, sectionHtmls, videoSession]);

  useLayoutEffect(() => {
    if (displayMode !== "a4") {
      return;
    }

    const previewViewport = previewViewportRef.current;

    if (previewViewport === null) {
      return;
    }

    let animationFrameId: number | null = null;
    let disposed = false;

    const schedulePageLayout = () => {
      if (animationFrameId !== null) {
        return;
      }
      animationFrameId = window.requestAnimationFrame(() => {
        animationFrameId = null;
        syncA4PageLayout(previewViewport);
      });
    };

    schedulePageLayout();

    const resizeObserver = new ResizeObserver(schedulePageLayout);
    resizeObserver.observe(previewViewport);
    // A late diagram or model resize changes the slot's natural content size
    // without resizing the paper. CSS transforms do not trigger this observer.
    const layoutBoxes = `.preview-section__page-frame, ${BOUNDED_SLOT} > .cerudew-ratio-content`;
    for (const box of previewViewport.querySelectorAll<HTMLElement>(layoutBoxes)) {
      resizeObserver.observe(box);
    }
    const mutationObserver = new MutationObserver(schedulePageLayout);
    mutationObserver.observe(previewViewport, { childList: true, subtree: true });

    previewViewport.addEventListener("load", schedulePageLayout, true);
    previewViewport.addEventListener("error", schedulePageLayout, true);
    previewViewport.addEventListener("loadedmetadata", schedulePageLayout, true);
    void document.fonts.ready.then(() => {
      if (!disposed) {
        schedulePageLayout();
      }
    });
    document.fonts.addEventListener?.("loadingdone", schedulePageLayout);

    return () => {
      disposed = true;

      if (animationFrameId !== null) {
        window.cancelAnimationFrame(animationFrameId);
      }

      resizeObserver.disconnect();
      mutationObserver.disconnect();
      previewViewport.removeEventListener("load", schedulePageLayout, true);
      previewViewport.removeEventListener("error", schedulePageLayout, true);
      previewViewport.removeEventListener("loadedmetadata", schedulePageLayout, true);
      document.fonts.removeEventListener?.("loadingdone", schedulePageLayout);
    };
  }, [currentDisplayScale, currentPreviewPageHtmls, displayMode, html]);

  useLayoutEffect(() => {
    const previewViewport = previewViewportRef.current;

    if (previewViewport === null) {
      return;
    }

    let animationFrameId: number | null = null;

    // A4 tables are measured as complete tables before splitting and retain
    // those metrics in all continuation pages and the print document.
    if (displayMode === "a4") return;
    const schedulePreviewTableFit = () => {
      if (animationFrameId !== null) {
        window.cancelAnimationFrame(animationFrameId);
      }

      animationFrameId = window.requestAnimationFrame(() => {
        animationFrameId = null;
        fitPreviewTables(previewViewport);
      });
    };

    schedulePreviewTableFit();

    const resizeObserver = new ResizeObserver(() => {
      schedulePreviewTableFit();
    });

    resizeObserver.observe(previewViewport);
    document.fonts.addEventListener?.("loadingdone", schedulePreviewTableFit);
    previewViewport.addEventListener("load", schedulePreviewTableFit, true);

    return () => {
      if (animationFrameId !== null) {
        window.cancelAnimationFrame(animationFrameId);
      }
      document.fonts.removeEventListener?.("loadingdone", schedulePreviewTableFit);
      previewViewport.removeEventListener("load", schedulePreviewTableFit, true);
      resizeObserver.disconnect();
    };
  }, [currentDisplayScale, currentPreviewPageHtmls, displayMode, html, sectionHtmls]);

  useLayoutEffect(() => {
    const previewViewport = previewViewportRef.current;
    const pendingViewportZoomAnchor = pendingViewportZoomAnchorRef.current;

    if (previewViewport === null || pendingViewportZoomAnchor === null) {
      return;
    }

    pendingViewportZoomAnchorRef.current = null;

    const maxScrollLeft = Math.max(0, previewViewport.scrollWidth - previewViewport.clientWidth);
    const maxScrollTop = Math.max(0, previewViewport.scrollHeight - previewViewport.clientHeight);
    const viewportRect = previewViewport.getBoundingClientRect();
    const anchorElement = pendingViewportZoomAnchor.anchorElement;
    let nextScrollLeft: number;
    let nextScrollTop: number;

    if (anchorElement !== null && anchorElement.isConnected && previewViewport.contains(anchorElement)) {
      const anchorRect = anchorElement.getBoundingClientRect();
      const anchorClientX = anchorRect.left
        + (pendingViewportZoomAnchor.anchorElementOffsetX * pendingViewportZoomAnchor.nextDisplayScale);
      const anchorClientY = anchorRect.top
        + (pendingViewportZoomAnchor.anchorElementOffsetY * pendingViewportZoomAnchor.nextDisplayScale);

      nextScrollLeft = clamp(
        previewViewport.scrollLeft + anchorClientX - viewportRect.left - pendingViewportZoomAnchor.viewportOffsetX,
        0,
        maxScrollLeft,
      );
      nextScrollTop = clamp(
        previewViewport.scrollTop + anchorClientY - viewportRect.top - pendingViewportZoomAnchor.viewportOffsetY,
        0,
        maxScrollTop,
      );
    } else {
      const contentAnchorX = (pendingViewportZoomAnchor.scrollLeft + pendingViewportZoomAnchor.viewportOffsetX)
        / pendingViewportZoomAnchor.previousDisplayScale;
      const contentAnchorY = (pendingViewportZoomAnchor.scrollTop + pendingViewportZoomAnchor.viewportOffsetY)
        / pendingViewportZoomAnchor.previousDisplayScale;

      nextScrollLeft = clamp(
        (contentAnchorX * pendingViewportZoomAnchor.nextDisplayScale) - pendingViewportZoomAnchor.viewportOffsetX,
        0,
        maxScrollLeft,
      );
      nextScrollTop = clamp(
        (contentAnchorY * pendingViewportZoomAnchor.nextDisplayScale) - pendingViewportZoomAnchor.viewportOffsetY,
        0,
        maxScrollTop,
      );
    }

    previewViewport.scrollTo({
      left: nextScrollLeft,
      top: nextScrollTop,
      behavior: "auto",
    });
  }, [currentDisplayScale]);

  useLayoutEffect(() => {
    if (displayMode !== "a4" || !pendingA4NavigationScrollRef.current) {
      return;
    }

    const previewViewport = previewViewportRef.current;

    if (previewViewport === null) {
      pendingA4NavigationScrollRef.current = false;
      return;
    }

    const animationFrameId = window.requestAnimationFrame(() => {
      const previewPages = getA4PreviewPageElements(previewViewport);
      const previewPage = previewPages[activeA4PageIndexRef.current] ?? null;

      pendingA4NavigationScrollRef.current = false;

      if (previewPage === null) {
        return;
      }

      scrollPreviewToA4Page(previewViewport, previewPage);
    });

    return () => {
      window.cancelAnimationFrame(animationFrameId);
    };
  }, [activeA4PageIndex, currentPreviewPageHtmls, displayMode, effectiveA4Scale]);

  const handlePreviewWheel = useCallback((event: ReactWheelEvent<HTMLElement>) => {
    if (!interactiveViewportNavigationEnabled || !event.ctrlKey) {
      return;
    }

    const nextZoomScale = clamp(
      normalizedZoomScale * Math.exp(-event.deltaY * 0.001),
      minimumZoomScale,
      maximumZoomScale,
    );

    if (Math.abs(nextZoomScale - normalizedZoomScale) < 0.001) {
      return;
    }

    event.preventDefault();

    const previewViewport = event.currentTarget;
    const previewViewportRect = previewViewport.getBoundingClientRect();
    const anchorElement = displayMode === "a4"
      ? resolveA4ZoomAnchorElement(previewViewport, event.target, event.clientX, event.clientY)
      : null;
    const anchorElementRect = anchorElement?.getBoundingClientRect() ?? null;
    const nextDisplayScale = displayMode === "a4"
      ? Math.max(minimumPaperScale, a4FitScale * nextZoomScale)
      : nextZoomScale;

    pendingViewportZoomAnchorRef.current = {
      anchorElement,
      anchorElementOffsetX: anchorElementRect === null ? 0 : (event.clientX - anchorElementRect.left) / currentDisplayScale,
      anchorElementOffsetY: anchorElementRect === null ? 0 : (event.clientY - anchorElementRect.top) / currentDisplayScale,
      previousDisplayScale: currentDisplayScale,
      nextDisplayScale,
      scrollLeft: previewViewport.scrollLeft,
      scrollTop: previewViewport.scrollTop,
      viewportOffsetX: event.clientX - previewViewportRect.left,
      viewportOffsetY: event.clientY - previewViewportRect.top,
    };

    onZoomScaleChange(nextZoomScale);
  }, [a4FitScale, currentDisplayScale, displayMode, interactiveViewportNavigationEnabled, maximumZoomScale, minimumPaperScale, minimumZoomScale, normalizedZoomScale, onZoomScaleChange]);

  const handlePreviewPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (!enableInteractiveViewportNavigation || event.button !== 0 || !event.isPrimary || event.ctrlKey) {
      return;
    }

    const eventTarget = resolveEventTargetElement(event.target);

    if (eventTarget === null || eventTarget.closest(PREVIEW_INTERACTIVE_ELEMENT_SELECTOR) !== null) {
      return;
    }

    panPointerStateRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startScrollLeft: event.currentTarget.scrollLeft,
      startScrollTop: event.currentTarget.scrollTop,
    };
    setIsViewportPanning(false);
  }, [enableInteractiveViewportNavigation]);

  const handlePreviewDragStart = useCallback((event: ReactDragEvent<HTMLElement>) => {
    if (shouldSuppressPreviewNativeDrag({
      interactionEnabled: enableInteractiveViewportNavigation,
      pendingPanPointerId: panPointerStateRef.current?.pointerId ?? null,
    })) {
      event.preventDefault();
    }
  }, [enableInteractiveViewportNavigation]);

  const handlePreviewPointerMove = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const panPointerState = panPointerStateRef.current;

    if (panPointerState === null || panPointerState.pointerId !== event.pointerId) {
      return;
    }

    const deltaX = event.clientX - panPointerState.startClientX;
    const deltaY = event.clientY - panPointerState.startClientY;

    if (!isViewportPanning && Math.abs(deltaX) < INTERACTIVE_PREVIEW_PAN_THRESHOLD_PX && Math.abs(deltaY) < INTERACTIVE_PREVIEW_PAN_THRESHOLD_PX) {
      return;
    }

    if (!isViewportPanning) {
      event.preventDefault();

      if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.setPointerCapture(event.pointerId);
      }

      window.getSelection()?.removeAllRanges();
      setIsViewportPanning(true);
    }

    event.currentTarget.scrollTo({
      left: panPointerState.startScrollLeft - deltaX,
      top: panPointerState.startScrollTop - deltaY,
      behavior: "auto",
    });
  }, [isViewportPanning]);

  const handlePreviewPointerEnd = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (panPointerStateRef.current?.pointerId !== event.pointerId) {
      return;
    }

    clearViewportPan(event.currentTarget);
  }, [clearViewportPan]);

  useEffect(() => {
    if (enableInteractiveViewportNavigation) {
      return;
    }

    clearViewportPan();
  }, [clearViewportPan, enableInteractiveViewportNavigation]);

  useEffect(() => {
    if (previewNavigationRequest === null) {
      return;
    }

    const previewViewport = previewViewportRef.current;

    if (previewViewport === null) {
      return;
    }

    if (displayMode !== "a4") {
      previewViewport.scrollBy({
        top: previewNavigationRequest.direction * Math.max(120, previewViewport.clientHeight * 0.85),
        behavior: "auto",
      });
      startPreviewPageTransitionFade();
      return;
    }

    const previewPages = getA4PreviewPageElements(previewViewport);

    if (previewPages.length === 0) {
      return;
    }

    const currentPageIndex = clamp(
      activeA4PageIndexRef.current,
      0,
      previewPages.length - 1,
    );
    const nextPageIndex = clamp(
      currentPageIndex + previewNavigationRequest.direction,
      0,
      previewPages.length - 1,
    );

    if (nextPageIndex === currentPageIndex) {
      updateActiveA4PageIndex(nextPageIndex);
      scrollPreviewToA4Page(previewViewport, previewPages[nextPageIndex]);
      return;
    }

    startPreviewPageTransitionFade();
    pendingA4NavigationScrollRef.current = true;
    updateActiveA4PageIndex(nextPageIndex);
  }, [displayMode, previewNavigationRequest, startPreviewPageTransitionFade, updateActiveA4PageIndex]);

  useEffect(() => {
    const lastCursorTarget = lastCursorTargetRef.current;

    if (lastCursorTarget !== null) {
      lastCursorTarget.classList.remove(PREVIEW_CURSOR_TARGET_CLASS_NAME);
      lastCursorTargetRef.current = null;
    }

    if (activeSourceLine === null) {
      return;
    }

    const previewViewport = previewViewportRef.current;

    if (previewViewport === null) {
      return;
    }

    const nextCursorTarget = findPreviewCursorTarget(previewViewport, Math.max(0, activeSourceLine - 1));

    if (nextCursorTarget === null) {
      return;
    }

    nextCursorTarget.classList.add(PREVIEW_CURSOR_TARGET_CLASS_NAME);
    lastCursorTargetRef.current = nextCursorTarget;

    if (resolvedActiveSourceLineScrollMode === "none") {
      return () => {
        nextCursorTarget.classList.remove(PREVIEW_CURSOR_TARGET_CLASS_NAME);
      };
    }

    if (resolvedActiveSourceLineScrollMode === "page") {
      if (displayMode === "a4") {
        const previewPage = nextCursorTarget.closest<HTMLElement>(".preview-section__page-scale");

        if (previewPage !== null) {
          const previewPages = getA4PreviewPageElements(previewViewport);
          const targetPageIndex = previewPages.indexOf(previewPage);

          if (targetPageIndex >= 0) {
            const currentPageIndex = clamp(
              activeA4PageIndexRef.current,
              0,
              Math.max(0, previewPages.length - 1),
            );

            if (targetPageIndex !== currentPageIndex) {
              startPreviewPageTransitionFade();
              pendingA4NavigationScrollRef.current = true;
            }

            updateActiveA4PageIndex(targetPageIndex);
          }
        }
      }

      return () => {
        nextCursorTarget.classList.remove(PREVIEW_CURSOR_TARGET_CLASS_NAME);
      };
    }

    const cursorTargetLineRange = getPreviewCursorTargetLineRange(nextCursorTarget);
    const previewBlockInfo = getPreviewBlockInfo(previewViewport, nextCursorTarget);

    if (cursorTargetLineRange === null || previewBlockInfo === null) {
      return () => {
        nextCursorTarget.classList.remove(PREVIEW_CURSOR_TARGET_CLASS_NAME);
      };
    }

    const cursorTargetOffsetTop = previewBlockInfo.rect.top - previewBlockInfo.containerRect.top + previewViewport.scrollTop;
    const cursorTargetOffsetBottom = previewBlockInfo.rect.bottom - previewBlockInfo.containerRect.top + previewViewport.scrollTop;
    const cursorTargetLineProgress = getSourceLineProgress(cursorTargetLineRange, activeSourceLine - 1);
    const cursorAnchorOffsetTop =
      cursorTargetOffsetTop + ((cursorTargetOffsetBottom - cursorTargetOffsetTop) * cursorTargetLineProgress);
    const viewportAnchorOffsetTop = Math.max(
      PREVIEW_CURSOR_SCROLL_PADDING_PX,
      previewViewport.clientHeight * PREVIEW_CURSOR_VIEWPORT_ANCHOR_RATIO,
    );
    const maxScrollTop = Math.max(0, previewViewport.scrollHeight - previewViewport.clientHeight);
    const nextScrollTop = Math.max(
      0,
      Math.min(maxScrollTop, cursorAnchorOffsetTop - viewportAnchorOffsetTop),
    );

    if (Math.abs(previewViewport.scrollTop - nextScrollTop) > 2) {
      previewViewport.scrollTo({
        top: nextScrollTop,
        behavior: "auto",
      });
    }

    return () => {
      nextCursorTarget.classList.remove(PREVIEW_CURSOR_TARGET_CLASS_NAME);
    };
  }, [
    activeSourceLine,
    currentDisplayScale,
    currentPreviewPageHtmls,
    displayMode,
    html,
    resolvedActiveSourceLineScrollMode,
    startPreviewPageTransitionFade,
    updateActiveA4PageIndex,
  ]);

  if (displayMode === "a4") {
    return (
      <section className="section section--preview" aria-label="Preview">
        <div
          ref={handlePreviewViewportRef}
          className="preview-section__body preview-section__body--a4"
          data-pagination-error={paginationError || undefined}
          data-interactive-pan={enableInteractiveViewportNavigation ? "true" : "false"}
          data-panning={isViewportPanning ? "true" : "false"}
          onAuxClick={handlePreviewClick}
          onClick={handlePreviewClick}
          data-image-preview={onPreviewContextMenu ? "" : undefined}
          onContextMenu={handlePreviewContextMenu}
          onDoubleClick={handlePreviewDoubleClick}
          onDragStartCapture={handlePreviewDragStart}
          onMouseDown={handlePreviewMouseDown}
          onPointerCancel={handlePreviewPointerEnd}
          onPointerDown={handlePreviewPointerDown}
          onPointerMove={handlePreviewPointerMove}
          onPointerUp={handlePreviewPointerEnd}
          onScroll={handlePreviewScroll}
          onSubmit={handlePreviewSubmit}
          onWheel={handlePreviewWheel}
        >
          {paginationError && <div role="alert">{paginationError}</div>}
          <div className="preview-section__page-stack" data-two-pages={twoPageView || undefined}>
            {numberedA4DisplayPages.map((page, index) => (
              <PaperSheet
                key={a4DisplayEntries[index]?.key ?? index}
                page={page}
                sourceIndex={a4DisplayEntries[index]?.sourceIndex}
                scale={effectiveA4Scale}
                placement={twoPageView ? pairPlacement(page, index) : undefined}
              >
                <PreviewHtmlSurface
                  videoSession={videoSession}
                  className="preview-section__page cerudew-page-body markdown-body markdown-body--a4"
                  element="main"
                  html={page.html}
                />
              </PaperSheet>
            ))}
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="section section--preview" aria-label="Preview">
      <div
        ref={handlePreviewViewportRef}
        className="preview-section__body"
        data-pagination-error={paginationError || undefined}
        data-interactive-pan={enableInteractiveViewportNavigation ? "true" : "false"}
        data-panning={isViewportPanning ? "true" : "false"}
        onAuxClick={handlePreviewClick}
        onClick={handlePreviewClick}
        data-image-preview={onPreviewContextMenu ? "" : undefined}
        onContextMenu={handlePreviewContextMenu}
        onDoubleClick={handlePreviewDoubleClick}
        onDragStartCapture={handlePreviewDragStart}
        onMouseDown={handlePreviewMouseDown}
        onPointerCancel={handlePreviewPointerEnd}
        onPointerDown={handlePreviewPointerDown}
        onPointerMove={handlePreviewPointerMove}
        onPointerUp={handlePreviewPointerEnd}
        onSubmit={handlePreviewSubmit}
        onWheel={handlePreviewWheel}
      >
        {paginationError && <div role="alert">{paginationError}</div>}
        {continuousSections === undefined ? (
          <PreviewHtmlSurface
            videoSession={videoSession}
            className="preview-section__standard-content markdown-body"
            element="article"
            html={continuousHtml}
            style={standardPreviewContentStyle}
          />
        ) : (
          <div className="preview-section__standard-content markdown-body" style={standardPreviewContentStyle}>
            {continuousSections.map((sectionHtml, index) => (
              <PreviewHtmlSurface
                videoSession={videoSession}
                key={index}
                className="preview-section__standard-segment"
                element="article"
                html={sectionHtml}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

export const MarkdownPreview = memo(MarkdownPreviewComponent);
