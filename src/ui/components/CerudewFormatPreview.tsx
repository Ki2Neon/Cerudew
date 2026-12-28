import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { prepareFormatPreview } from "../../adapters/browser/browserFormatPreview";
import type { FormatCommand, CerudewFormatting, ToolbarState } from "../../adapters/editor/codeMirrorCerudewFormatting";
import type { RenderedPreviewPage } from "../../domain/preview";
import type { CerudewParamSpec } from "../../features/cerudew-completion/core/types";
import { t, useUiLanguage } from "../../i18n";
import { MarkdownPreview } from "./MarkdownPreview";

export type PreviewContext = {
  formatting: CerudewFormatting;
  filePath?: string | null;
  sampleGroup?: string;
};

type Frame = { line?: number; page: RenderedPreviewPage | null; count: number; typing: boolean; error?: string };

function Excerpt({ page }: { page: RenderedPreviewPage }) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const article = ref.current!;
    const target = article.querySelector("[data-format-target]");
    if (!target) return;
    const rect = target.getBoundingClientRect();
    article.scrollTop = rect.top - article.getBoundingClientRect().top - Math.max(6, (article.clientHeight - rect.height) / 2);
  }, [page]);
  return <article ref={ref} className="markdown-body" dangerouslySetInnerHTML={{ __html: page.html }} />;
}

export function CerudewFormatPreview({ context, spec, command, state, valid }: {
  context: PreviewContext;
  spec: CerudewParamSpec;
  command: FormatCommand;
  state: ToolbarState;
  valid: boolean;
}) {
  const { formatting, filePath, sampleGroup } = context;
  const language = useUiLanguage();
  const prefix = "detail-" + useId().replace(/\W/gu, "") + "-";
  const field = spec.name;
  const scope = command.scope ?? "auto";
  const value = command.values?.[field];
  const layout = command.values?.layout;
  const paper = spec.group === "page" || field === "page_valign";
  // Compare one specific draft. The next edit or selection automatically
  // returns to After, so a previous comparison never hides a live change.
  const draft = useMemo(() => ({
    field, sampleGroup, language, filePath, scope, revision: state.revision,
    values: value === undefined ? {} : { [field]: value, ...(layout ? { layout } : {}) },
  }), [field, sampleGroup, language, filePath, scope, value, layout, state.revision]);
  const [before, setBefore] = useState<typeof draft>();
  const current = before === draft || !valid;
  const request = useMemo(() => current ? { ...draft, values: {} } : draft, [current, draft]);
  const [result, setResult] = useState<{ request: typeof request; state: ToolbarState; frame: Frame }>();
  useEffect(() => {
    if (state.blocked) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function render(): Promise<Frame> {
      const output = await formatting.preview(request, state.revision, signal);
      signal.throwIfAborted();
      if (!output || output.error !== null) {
        return { page: null, count: 0, typing: false, error: output?.error ?? "プレビューを表示できません。" };
      }
      const line = paper || sampleGroup ? undefined : output.line;
      const page = output.page && await prepareFormatPreview(output.page, line, prefix, signal);
      return { page, line: output.line, count: output.count, typing: output.typing };
    }
    const timer = window.setTimeout(() => {
      void render().catch(() => ({
        page: null, count: 0, typing: false, error: "プレビューを表示できません。",
      })).then(frame => {
        if (!signal.aborted) setResult({ request, state, frame });
      });
    }, 65);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [formatting, request, state, paper, sampleGroup, prefix]);
  // Invalidate synchronously on selection/draft changes, before effects run.
  const frame = result?.request === request && result.state === state ? result.frame : undefined;
  const page = frame?.page;
  const substitute = page?.html.includes('data-substitute="true"');
  const label = sampleGroup || substitute ? t("見本") : frame?.typing ? t("次の入力") : t("プレビュー");
  return <section className="cerudew-format-preview" aria-label={t("プレビュー")}
    data-field={field} data-sample={sampleGroup} data-paper={paper || undefined}>
    <div className="cerudew-format-preview__bar">
      <strong>{label}</strong>
      {frame && frame.count > 1 && <span>{t("対象 {count} 件").replace("{count}", String(frame.count))}</span>}
      <div role="group" aria-label={t("プレビュー")}>
        <button type="button" aria-pressed={current} onClick={() => setBefore(draft)}>{t("適用前")}</button>
        <button type="button" aria-pressed={!current} disabled={!valid} onClick={() => setBefore(undefined)}>{t("適用後")}</button>
      </div>
    </div>
    <div className="cerudew-format-preview__canvas" aria-busy={!frame && !state.blocked}>
      {frame?.error ? <span role="status">{t(frame.error)}</span>
        : !frame ? <span>…</span>
        : !page || (!page.html && !paper) ? <span>{t("表示内容なし")}</span>
        : paper ? <div className="template-paper" data-fit="page" inert>
          <MarkdownPreview displayMode="a4" html="" pages={[page]} previewFitMode="page" minimumPaperScale={0.01}
            activeSourceLine={frame.line === undefined || sampleGroup ? null : frame.line + 1} activeSourceLineScrollMode="page" />
        </div> : <Excerpt page={page} />}
    </div>
    {!valid ? <small>{t("値を確認")}</small> :
      !current && (paper || ["video", "model", "style", "dummy", "mermaid"].includes(spec.group)) &&
      <small>{field} = {value}{paper && page && " · " + page.pageStyle.width + " × " + page.pageStyle.height}</small>}
  </section>;
}
