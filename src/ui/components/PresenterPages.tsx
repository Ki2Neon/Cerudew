import { memo, useId, useLayoutEffect, useRef, useState } from "react";
import { mountPaperMedia, pendingPaperMedia } from "../../adapters/browser/browserPaperMedia";
import { scopeFragmentIds } from "../../adapters/browser/browserPaperFields";
import { syncA4PageLayout } from "../../adapters/browser/browserPageLayout";
import { preparePresenterVideos } from "../../adapters/browser/presenterMedia";
import type { PresenterPage } from "../../domain/presenter";
import type { RenderedPreviewPage } from "../../domain/preview";
import { MarkdownPreview, PaperSheet, usePaperPagination } from "./MarkdownPreview";
import "./presenterPages.css";

/** Keep only size probes in the editor. In particular, never mount a second
 * interactive preview, start a model renderer, or honor authored autoplay. */
const MediaProbes = memo(function MediaProbes({ html, index }: { html: string; index: number }) {
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => mountPaperMedia(slot.current!, html), [html]);
  return <div ref={slot} data-cerudew-source-page-index={index} />;
});

type PaginationProps = {
  readonly pages: readonly RenderedPreviewPage[];
  readonly onReady: (pages: readonly PresenterPage[]) => void;
  readonly onError?: (message: string) => void;
};

/** Source lines in rendered HTML are zero-based. Navigation reserves zero
 * for sheets that contain no source block, including explicit blank sheets. */
function sheetAnchor(html: string): number {
  const line = /<[a-z][^<>]*?\sdata-source-line-start="(\d+)"/u.exec(html)?.[1];
  return line === undefined ? 0 : Number(line) + 1;
}

export function PresenterPagination({ pages, onReady, onError }: PaginationProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const { ready, normalizedPages, numberedA4DisplayPages } = usePaperPagination(
    { displayMode: "a4", html: "", pages, measureOnly: true, onError },
    viewport,
  );
  useLayoutEffect(() => {
    const root = viewport.current;
    if (!ready || !root) return;
    const publish = () => {
      if (root.dataset.cerudewA4PaginationReady !== "true") return;
      onReady(numberedA4DisplayPages.map(page => ({ ...page, anchor: sheetAnchor(page.html) })));
    };
    const loading = document.fonts.status === "loading" || pendingPaperMedia(root);
    if (!loading) {
      publish();
      return;
    }
    // Broken or offline resources must not block the presentation. A later
    // metadata/font event invalidates this result and remeasures its source.
    const fallback = window.setTimeout(publish, 2000);
    return () => window.clearTimeout(fallback);
  }, [numberedA4DisplayPages, onReady, ready]);

  return <div ref={viewport} className="presenter-pagination" inert aria-hidden="true">
    {normalizedPages.map((page, index) => {
      const html = page.html + page.pageChromeConfig.blocks.map(block => block.html).join("");
      return /<(?:img|video)\b/iu.test(html) ? <MediaProbes key={index} html={html} index={index} /> : null;
    })}
  </div>;
}

function thumbnailContent(html: string, prefix: string) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const fragment = template.content;
  for (const video of fragment.querySelectorAll("video")) {
    const poster = video.getAttribute("poster");
    const still = document.createElement(poster ? "img" : "span");
    if (poster) still.setAttribute("src", poster);
    else still.textContent = "▶";
    still.className = "presenter-video-still";
    still.style.cssText = video.style.cssText;
    still.style.width ||= String(video.width || 300) + "px";
    still.style.height ||= String(video.height || 150) + "px";
    video.replaceWith(still);
  }
  for (const viewer of fragment.querySelectorAll(".cerudew-model-viewer")) {
    viewer.removeAttribute("data-cerudew-model-display-src");
    viewer.textContent = "3D";
  }
  scopeFragmentIds(fragment, prefix);
  return fragment;
}

function PresenterThumbnail({ page }: { page: PresenterPage }) {
  const prefix = useId().replace(/\W/gu, "") + "-";
  const viewport = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    body.current!.replaceChildren(thumbnailContent(page.html, prefix));
  }, [page.html, prefix]);
  useLayoutEffect(() => {
    const root = viewport.current!;
    const frame = body.current!.parentElement!;
    let pending: number | undefined;
    const resize = () => {
      pending = undefined;
      const factor = Math.min(root.clientWidth / frame.offsetWidth, root.clientHeight / frame.offsetHeight);
      if (Number.isFinite(factor) && factor > 0) setScale(factor);
    };
    const observer = new ResizeObserver(() => { pending ??= window.requestAnimationFrame(resize); });
    observer.observe(root);
    resize();
    return () => {
      observer.disconnect();
      if (pending !== undefined) window.cancelAnimationFrame(pending);
    };
  }, [page.pageStyle]);
  useLayoutEffect(() => {
    const root = viewport.current!;
    const layout = () => syncA4PageLayout(root);
    layout();
    root.addEventListener("load", layout, true);
    return () => root.removeEventListener("load", layout, true);
  }, [page, scale]);
  return <div ref={viewport} className="presenter-thumbnail" inert aria-hidden="true">
    <PaperSheet page={page} scale={scale}>
      <div ref={body} className="preview-section__page cerudew-page-body markdown-body markdown-body--a4" />
    </PaperSheet>
  </div>;
}

type PageViewProps = {
  readonly page: PresenterPage;
  readonly fit: "page" | "width";
  readonly thumbnail?: boolean;
  readonly onOpenExternalLink?: (url: string) => void;
  readonly fadeMs?: number;
  readonly slideIndex?: number;
};

/** Changing slides resets width-fit scroll. Edits, resizing and moving a dock
 * leave the current surface mounted so video and model state can be reused. */
export const PresenterPageView = memo(function PresenterPageView({
  page, fit, thumbnail, onOpenExternalLink, fadeMs = 0, slideIndex = page.anchor,
}: PageViewProps) {
  const root = useRef<HTMLDivElement>(null);
  const previous = useRef(slideIndex);
  useLayoutEffect(() => {
    if (root.current) preparePresenterVideos(root.current);
  }, [page]);
  useLayoutEffect(() => {
    if (previous.current === slideIndex) return;
    previous.current = slideIndex;
    const viewport = root.current?.querySelector<HTMLElement>(".preview-section__body");
    if (!viewport) return;
    viewport.scrollTo(0, 0);
    if (fadeMs <= 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const animation = viewport.animate([{ opacity: 0 }, { opacity: 1 }], { duration: fadeMs });
    return () => animation.cancel();
  }, [fadeMs, slideIndex]);
  if (thumbnail) return <PresenterThumbnail page={page} />;
  return <div className="presenter-page-view" data-fit={fit} ref={root}>
    <MarkdownPreview
      displayMode="a4"
      html=""
      fixedPage={page}
      minimumPaperScale={0.001}
      previewFitMode={fit}
      onOpenExternalLink={onOpenExternalLink}
    />
  </div>;
});
