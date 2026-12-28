import { initializeCerudewWeb, cerudewFormatWithWasmSync } from "../../wasm/cerudewWeb";
import type { MarkdownSyntax } from "../../domain/markdownSyntax";

export type PreviewJob = { markdown: string; request: string; syntax?: MarkdownSyntax };

// The worker owns a separate immutable index. Cancelling a large document
// render cannot interrupt editing or the main preview worker.
self.onmessage = async ({ data }: MessageEvent<PreviewJob>) => {
  try {
    await initializeCerudewWeb();
    self.postMessage(cerudewFormatWithWasmSync(data.markdown, data.request, data.syntax));
  } catch {
    self.postMessage(null);
  }
};
