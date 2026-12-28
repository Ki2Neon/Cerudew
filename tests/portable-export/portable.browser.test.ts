import { commands } from "vitest/browser";
import { expect, test } from "vitest";
import { preparePortableBody } from "../../src/adapters/browser/portableDocumentRenderer";
import type { PortableExportRequest } from "../../src/contracts/generated";
import { loadPortableViewerAssets } from "../../src/portable-viewer/loadPortableViewerAssets";
import { initializeCerudewWeb } from "../../src/wasm/cerudewWeb";

declare module "vitest/browser" {
  interface BrowserCommands {
    portableFixture(input: string | PortableExportRequest): Promise<string>;
  }
}

test.each(["local", "dummy"])("a moved portable HTML opens offline with %s media, diagrams, links and attachments", async kind => {
  await initializeCerudewWeb();
  const source = [
    "<!-- c page(binding:right layout:spread) -->",
    "<!-- c page_role:header -->\nPaper-only title",
    "<!-- c { page_role:footer align:outside -->\nPaper-only counter {{page}}\n<!-- } -->",
    "<!-- c border_size:2px align:inside -->\n# Portable\nShared caption",
    ...(kind === "dummy" ? [
      "<!-- cerudew dummy_text:32(lang:en) -->",
      "<!-- cerudew dummy_image:true -->",
      "<!-- cerudew dummy_movie:true video_poster:photo.png -->",
      "<!-- cerudew dummy_3d:true -->",
    ] : [
      "![Photo](photo.png)",
      "<!-- cerudew video_poster:photo.png -->\n![Movie](sample.webm)",
      "![Model](model.obj)",
    ]),
    "[Attachment](../配布資料.bin)",
    "<!-- c align:outside -->\n[Start](#portable) [External](https://example.org/guide)",
    "| A | B |\n| --- | --- |\n| one | two |\n|   |   |",
    "```js\nconst offline = true;\n```",
    "```mermaid\ngraph LR\nA --> B\n```",
    "```plantuml\n@startuml\nAlice -> Bob\n@enduml\n```",
    "```dot\ndigraph G { x -> y; }\n```",
  ].join("\n\n");
  const rawHtml = await commands.portableFixture(source);
  expect(rawHtml).not.toContain("Paper-only");
  const body = await preparePortableBody(rawHtml, []);
  expect(body.resources.filter(item => item.issue)).toEqual([]);
  if (kind === "dummy") {
    expect(body.html).toContain("Alice was beginning");
    expect(body.resources.filter(item => item.source.startsWith("cerudew-dummy:"))).toHaveLength(3);
  }
  const { css, script } = await loadPortableViewerAssets(true);
  expect(body.html).toContain('class="cerudew-code-keyword"');
  expect(css).toContain(".cerudew-code-keyword");
  const report = await commands.portableFixture({
    title: "Portable",
    filePath: null,
    html: body.html,
    resources: body.resources,
    css,
    runtime: script,
  });
  expect(report).toContain("offline");
});
