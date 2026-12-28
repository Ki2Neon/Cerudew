import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { canEditImage, ImageEditing } from "../image/useImageHost";
import { renderMarkdownPreview } from "../../../adapters/browser/browserMarkdownPreviewRenderer";
import { nextWorkspaceRequest, type WorkspaceGateway } from "../../../adapters/tauri/tauriFileWorkspace";
import type { WorkspacePreview, WorkspaceRow } from "../../../contracts/generated";
import { A4_PAGE_HEIGHT_MM, A4_PAGE_WIDTH_MM, CSS_MM_TO_PX } from "../../../domain/preview";
import { codeTokens } from "../../../features/code/highlight";
import { t } from "../../../i18n";
import { MarkdownPreview } from "../MarkdownPreview";
import { Tool } from "./Controls";
import { FilePreviewMedia } from "./FilePreviewMedia";
import { MAX_ZOOM, usePreviewViewport } from "./usePreviewViewport";
import { workspaceError } from "./workspaceError";
import "./FilePreviewPane.css";

function Source({ text, name, line, zoom }: { text: string; name: string; line: number | null; zoom: number }) {
  const [fit, setFit] = useState(1);
  const viewport = useRef<HTMLDivElement>(null);
  const [tokens, setTokens] = useState<Awaited<ReturnType<typeof codeTokens>>>([]);
  const pre = useRef<HTMLPreElement>(null);
  useEffect(() => {
    let current = true;
    void codeTokens(name.split(".").pop() ?? "", text)
      .then((result) => {
        if (current) setTokens(result);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [text, name]);
  useLayoutEffect(() => {
    const body = viewport.current!;
    const source = pre.current!;
    // Source has no physical pages. Fit up to one A4 sheet, without
    // shrinking a short source that already fits at its normal font size.
    function measure() {
      const width = Math.min(source.offsetWidth, A4_PAGE_WIDTH_MM * CSS_MM_TO_PX);
      const height = Math.min(source.offsetHeight, A4_PAGE_HEIGHT_MM * CSS_MM_TO_PX);
      if (width && height && body.clientWidth && body.clientHeight)
        setFit(Math.min(1, body.clientWidth / width, body.clientHeight / height));
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, [tokens, text]);
  useLayoutEffect(() => {
    if (line && viewport.current && pre.current)
      viewport.current.scrollTop = (line - 1) * parseFloat(getComputedStyle(pre.current).lineHeight) * fit;
  }, [line, fit]);
  const runs = useMemo(() => {
    let pos = 0;
    const nodes: ReactNode[] = [];
    for (const [start, end, kind] of tokens) {
      if (start > pos) nodes.push(text.slice(pos, start));
      nodes.push(<span key={start} className={"cerudew-code-" + kind}>{text.slice(start, end)}</span>);
      pos = end;
    }
    nodes.push(text.slice(pos));
    return nodes;
  }, [text, tokens]);
  return (
    <div className="fw-source-scroll" ref={viewport}>
      <pre className="fw-source" ref={pre} style={{ zoom: fit * zoom }}>
        <code>{runs}</code>
      </pre>
    </div>
  );
}

function Document({ data, mode, zoom }: {
  data: WorkspacePreview; mode: "standard" | "a4"; zoom: number;
}) {
  const [rendered, setRendered] = useState<Awaited<ReturnType<typeof renderMarkdownPreview>> | null>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void renderMarkdownPreview(data.content, data.path, mode, {
      signal,
      revision: data.generation,
      documentKey: "workspace-preview",
      plantumlRenderEpoch: 0,
      plantumlHttpsHosts: [],
    }).then(
      (result) => { if (!signal.aborted) setRendered(result); },
      () => { if (!signal.aborted) setRendered(null); },
    );
    return () => controller.abort();
  }, [data, mode]);
  if (rendered === undefined) return <span role="status">…</span>;
  if (!rendered) return <span role="alert">{t("プレビューを表示できません。")}</span>;
  return (
    <div
      className="fw-doc"
      onClickCapture={(e) => {
        if ((e.target as Element).closest("a")) e.preventDefault();
      }}
    >
      <MarkdownPreview
        displayMode={rendered.mode}
        html={rendered.mode === "standard" ? rendered.html : ""}
        pages={rendered.mode === "a4" ? rendered.pages : (rendered.paperPages ?? undefined)}
        previewFitMode="page"
        minimumPaperScale={0.01}
        maximumZoomScale={MAX_ZOOM}
        zoomScale={zoom}
        defaultPageStyle={rendered.defaultPageStyle}
        defaultTextStyle={rendered.defaultTextStyle}
      />
    </div>
  );
}

type PreviewProps = {
  row: WorkspaceRow;
  gateway: WorkspaceGateway;
  large: boolean;
  setLarge: (v: boolean) => void;
  initialPage: number;
  line: number | null;
  refresh: number;
  open: () => void;
};

export function FilePreviewPane({
  row,
  gateway,
  large,
  setLarge,
  initialPage,
  line,
  refresh,
  open,
}: PreviewProps) {
  const [mode, setMode] = useState<"a4" | "standard" | "raw">(line ? "raw" : "a4");
  const [explicit, setExplicit] = useState(false);
  const [page, setPage] = useState(initialPage);
  const dialog = useRef<HTMLDialogElement>(null);
  const viewport = usePreviewViewport(large, mode, page);
  const { zoom } = viewport;
  const [response, setResponse] = useState<{ page: number; data: WorkspacePreview } | null>(null);
  const data = response?.data;
  const loadingPage = data?.kind === "pdf" && response?.page !== page;
  const [error, setError] = useState("");
  const { rootId, relativePath } = row.node;
  const images = useContext(ImageEditing);
  const editable = images && row.kind === "image" && canEditImage(row.name);
  const width = row.kind === "pdf" ? (large ? 1600 : 640) : 640;
  useEffect(() => {
    let alive = true;
    const generation = nextWorkspaceRequest();
    const timeout = window.setTimeout(() => {
      void gateway.preview({ rootId, relativePath }, generation, page, width, explicit).then(
        (value) => {
          if (alive && value.generation === generation) {
            const renderedPage = Math.min(page, value.pages ?? page);
            if (page !== renderedPage) setPage(renderedPage);
            setResponse({ page: renderedPage, data: value });
            setError("");
          }
        },
        (err) => {
          if (alive) {
            setError(workspaceError(err));
            setResponse(null);
          }
        },
      );
    }, 75);
    return () => {
      alive = false;
      window.clearTimeout(timeout);
    };
  }, [gateway, rootId, relativePath, row.modified, row.size, page, width, explicit, refresh]);

  // Keep the same video, 3D scene and document mounted in both sizes.
  // Setting open directly avoids stealing focus when a tree row is selected.
  useLayoutEffect(() => {
    const element = dialog.current!;
    if (large) element.showModal();
    else element.open = true;
    return () => element.close();
  }, [large]);

  const expandable = !large && !loadingPage && data && (!data.limited || data.content !== null) && data.kind !== "other";
  return (
    <dialog
      ref={dialog}
      className={large ? "fw-dialog fw-lightbox" : "fw-preview-inline"}
      aria-label={large ? t("拡大プレビュー") : t("ファイルプレビュー")}
      onCancel={(e) => {
        e.preventDefault();
        setLarge(false);
      }}
      onClick={(e) => {
        if (large && e.target === e.currentTarget) setLarge(false);
      }}
    >
      <section className="fw-preview">
        {(large || editable) && (
          <div className="fw-bar fw-preview-title">
            {large && <Tool icon="close" label={t("閉じる")} onClick={() => setLarge(false)} />}
            {editable && (
              <div className="fw-preview-tools">
                <button type="button" onClick={() => images.open({ kind: "workspace", node: row.node })}>
                  {t("画像を編集")}
                </button>
              </div>
            )}
            {data?.kind === "markdown" && (
              <div className="fw-preview-tools">
                {(["standard", "a4", "raw"] as const).map((m) => (
                  <button type="button" key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>
                    {m === "standard" ? t("通常") : m === "a4" ? t("用紙") : t("原文")}
                  </button>
                ))}
              </div>
            )}
            {data && data.pages !== null && (
              <div className="fw-preview-tools">
                <Tool icon="back" label={t("前のページ")} disabled={page <= 1} onClick={() => setPage(page - 1)} />
                <span>{page} / {data.pages}</span>
                <Tool icon="forward" label={t("次のページ")} disabled={page >= data.pages} onClick={() => setPage(page + 1)} />
              </div>
            )}
          </div>
        )}
        <div
          ref={viewport.content}
          className="fw-content"
          data-kind={data?.kind}
          data-zoomed={zoom > 1 || undefined}
          style={{ "--fw-scale": zoom } as CSSProperties}
          tabIndex={expandable ? 0 : undefined}
          role={expandable ? "group" : undefined}
          aria-label={expandable ? t("拡大プレビュー") : undefined}
          aria-keyshortcuts={expandable ? "Enter Space" : undefined}
          aria-description={data?.limited && explicit ? t("先頭のみ表示") : undefined}
          onPointerDownCapture={viewport.onPointerDownCapture}
          onPointerMoveCapture={viewport.onPointerMoveCapture}
          onClickCapture={(e) => {
            if (!expandable || (e.detail && viewport.wasDragged())) return;
            if ((e.target as Element).closest("button, input, .fw-video-tools, [role=alert]")) return;
            e.preventDefault();
            e.stopPropagation();
            setLarge(true);
          }}
          onKeyDown={(e) => {
            if (expandable && e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
              e.preventDefault();
              setLarge(true);
            }
          }}
        >
          {error ? (
            <span role="alert">{error}</span>
          ) : !data || loadingPage ? (
            <span role="status">…</span>
          ) : data.limited && !explicit ? (
            <button type="button" onClick={() => { setResponse(null); setExplicit(true); }}>
              {t("大きなファイルを表示")}
            </button>
          ) : data.kind === "image" || data.kind === "video" || data.kind === "pdf" ? (
            <FilePreviewMedia key={data.generation} data={data} />
          ) : data.kind === "model" || (data.kind === "markdown" && mode !== "raw") ? (
            <Document key={mode} data={data} zoom={zoom} mode={data.kind === "markdown" && mode === "a4" ? "a4" : "standard"} />
          ) : data.content !== null ? (
            <Source key={data.generation} text={data.content} name={data.name} line={line} zoom={zoom} />
          ) : (
            <button type="button" onClick={open}>{t("外部アプリで開く")}</button>
          )}
        </div>
      </section>
    </dialog>
  );
}
