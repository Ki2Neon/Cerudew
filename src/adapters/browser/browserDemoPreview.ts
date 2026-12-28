import { ChangeSet, Text } from "@codemirror/state";
import { calculate } from "../../features/table-assist/adapter/grid/api";
import { initializeCerudewWeb, renderMarkdownPreviewWithWasm } from "../../wasm/cerudewWeb";
import { offlinePreviewHtml, renderHelpContent } from "./browserHelpContent";

/** Compute a preview-only snapshot. No source edits, filesystem references or session state. */
export async function renderDemoPreview(source: string, slides: boolean): Promise<readonly string[]> {
  if (source.includes("|")) {
    await initializeCerudewWeb();
    const { patches } = calculate(source, { kind: "recalculate", volatile: false }, []);
    if (patches.length) {
      const doc = Text.of(source.split("\n"));
      source = ChangeSet.of(patches, doc.length).apply(doc).toString();
    }
  }
  // Both modes use the handbook filter before inserting user content into the page.
  if (!slides) return [await renderHelpContent(source)];
  const preview = await renderMarkdownPreviewWithWasm(
    `<!-- c { page(size:16:9 margin:14mm font_size:18pt) -->\n${source}\n<!-- c } -->`,
    null, "a4", { underscoreUnderline: true, doubleUnderscoreUnderline: false, dummyLanguage: "ja" },
  );
  if (preview.mode !== "a4") throw new Error("Expected a paged preview");
  return Promise.all(preview.pages.map(page => offlinePreviewHtml(page.html)));
}
