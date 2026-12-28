import { type MarkdownRenderer } from "../../application/editorSession/editorSessionPorts";
import type { RenderedPreviewPage } from "../../domain/preview";
import { t } from "../../i18n";
import { renderMarkdownPreview } from "./browserMarkdownPreviewRenderer";

export { getCodeGrammarRevision, subscribeCodePreferences } from "../../features/code/preferences";

/** The editor renders diagram errors in place. Keep those diagnostics off the projector. */
export function paperDiagramError(pages: readonly RenderedPreviewPage[]): string | null {
  for (const { html } of pages) {
    if (!/data-cerudew-(?:generated-svg|mermaid)-state="(?:error|rendering)"/u.test(html)) continue;
    const template = document.createElement("template");
    template.innerHTML = html;
    const block = template.content.querySelector(
      '[data-cerudew-generated-svg-state="error"], [data-cerudew-mermaid-state="error"], '
      + '[data-cerudew-generated-svg-state="rendering"], [data-cerudew-mermaid-state="rendering"]',
    );
    if (!block) continue;
    return block.querySelector(".cerudew-generated-svg-error-message, .cerudew-mermaid-error-message")
      ?.textContent?.trim() || t("プレビュー描画に失敗しました。");
  }
  return null;
}

export function createBrowserMarkdownRenderer(): MarkdownRenderer {
  return {
    async render(content, filePath, displayMode, options) {
      return renderMarkdownPreview(content, filePath, displayMode, options);
    },
  };
}
