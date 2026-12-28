import { expect, test, vi } from "vitest";
import "../../../src/App.css";
import { renderHelpContent } from "../../../src/adapters/browser/browserHelpContent";
import {
  bootstrapBrowserPreviewSession,
  renderMarkdownPreview,
} from "../../../src/adapters/browser/browserMarkdownPreviewRenderer";
import { preparePortableBody } from "../../../src/adapters/browser/portableDocumentRenderer";
import { getCodePreferences, parseCustomGrammar, setCodePreferences } from "../../../src/features/code/preferences";
import { printMarkdownDocument } from "../../../src/infra/printDocument";
import { renderMarkdownPreviewWithWasm } from "../../../src/wasm/cerudewWeb";

const body = 'const value = "a\\nb <script>";\n\n\t// note\n';
const source = "```JS title=example\n" + body + "```";

function read(html: string): DocumentFragment {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content;
}

function checkCode(root: ParentNode) {
  const code = root.querySelector("pre > code")!;
  expect(code.textContent).toBe(body);
  expect(code.querySelector("script,br")).toBeNull();
  expect(code.querySelector(".cerudew-code-keyword")?.textContent).toBe("const");
  expect(code.querySelector(".cerudew-code-comment")?.textContent).toContain("note");
}

test("continuous preview, print, offline export and help share literal, highlighted code", async () => {
  const preview = await renderMarkdownPreview(source, null, "standard");
  if (preview.mode !== "standard") throw new Error("Expected continuous mode");
  checkCode(read(preview.html));
  await printMarkdownDocument({ displayMode: "standard", title: "Code", html: preview.html }, {
    async printWindow(win) {
      checkCode(win.document);
      const keyword = win.document.querySelector(".cerudew-code-keyword")!;
      const plain = keyword.closest("code")!;
      expect(win.getComputedStyle(keyword).color).not.toBe(win.getComputedStyle(plain).color);
    },
  });
  const raw = await renderMarkdownPreviewWithWasm(source);
  if (raw.mode !== "standard") throw new Error("Expected continuous mode");
  const portable = await preparePortableBody(raw.html, []);
  expect(portable.resources).toEqual([]);
  checkCode(read(portable.html));
  checkCode(read(await renderHelpContent(source)));
});

test("the capture entry point waits for highlighting before publishing a ready document", async () => {
  const root = document.createElement("main");
  root.className = "cerudew-preview markdown-body";
  document.body.prepend(root);
  window.__CERUDEW_CAPTURE_CONTENT__ = source;
  try {
    await import("../../../src/previewCapture");
    await vi.waitFor(() => expect(document.documentElement.dataset.ready).toBe("true"), { timeout: 10000 });
    checkCode(root);
    const keyword = root.querySelector(".cerudew-code-keyword")!;
    expect(getComputedStyle(keyword).color).not.toBe(getComputedStyle(keyword.closest("code")!).color);
  } finally {
    delete window.__CERUDEW_CAPTURE_CONTENT__;
    delete document.documentElement.dataset.ready;
    root.remove();
  }
});

test("explicit color wins, unknown and unlabelled fences and inline code stay plain", async () => {
  const markdown = [
    "<!-- cerudew color:red -->\n" + source,
    "```no-such-language\n" + body + "```",
    "```\n" + body + "```",
    "`const value = 1;`",
  ].join("\n\n");
  const preview = await renderMarkdownPreview(markdown, null, "standard");
  if (preview.mode !== "standard") throw new Error("Expected continuous mode");
  const root = read(preview.html);
  expect(Array.from(root.querySelectorAll("pre code"), (elem) => elem.textContent)).toEqual([body, body, body]);
  expect(root.querySelector("pre")?.style.color).toBe("red");
  expect(root.querySelector("p code")?.textContent).toBe("const value = 1;");
  expect(root.querySelector(".cerudew-code-keyword, .cerudew-code-string")).toBeNull();
});

test("an unchanged preview session re-renders after importing or removing a grammar", async () => {
  const sessionId = crypto.randomUUID();
  const content = "```cerudew-sample\nBEGIN\n```";
  await bootstrapBrowserPreviewSession({ sessionId, content, revision: 1, isDirty: false });
  const render = async () => {
    const preview = await renderMarkdownPreview(null, null, "standard", {
      revision: 1, documentRevision: 1, documentKey: sessionId, documentSessionId: sessionId,
      plantumlRenderEpoch: 0, plantumlHttpsHosts: [],
    });
    if (preview.mode !== "standard") throw new Error("Expected continuous mode");
    return read(preview.html).querySelector(".cerudew-code-keyword")?.textContent;
  };
  const previous = getCodePreferences();
  const grammar = parseCustomGrammar(JSON.stringify({
    scopeName: "source.cerudew-sample",
    patterns: [{ name: "keyword.control.sample", match: "BEGIN" }],
  }));
  expect(await render()).toBeUndefined();
  try {
    setCodePreferences({ ...previous, grammars: [...previous.grammars, grammar] });
    expect(await render()).toBe("BEGIN");
  } finally {
    setCodePreferences(previous);
  }
  expect(await render()).toBeUndefined();
});
