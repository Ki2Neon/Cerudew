import { afterEach, expect, test, vi } from "vitest";
import "../../../src/App.css";
import spreadSample from "../../../markdown_test/cerudew_spread_layout_test.md?raw";
import manual from "../../../Manual/cerudew-user-manual.md?raw";
import { validateCerudewDocument } from "../../../src/features/cerudew-completion/core/validateCerudewDirective";
import { renderLibraryPreview, renderMarkdownPreview } from "../../../src/adapters/browser/browserMarkdownPreviewRenderer";
import { paginateA4RenderedPage, paginatePaper } from "../../../src/adapters/browser/browserA4Pagination";
import { createBrowserMarkdownDocumentPrinter } from "../../../src/adapters/browser/browserMarkdownDocumentPrinter";
import { snapshotPortableHtml } from "../../../src/adapters/browser/portableDocumentRenderer";
import { prepareA4PrintPreview } from "../../../src/ui/components/prepareA4PrintPreview";
import { mountPreview } from "../support/mountPreview";
import type { RenderedPreview, RenderedPreviewPage } from "../../../src/domain/preview";

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  vi.useRealTimers();
});

const scope = (keys: string, body: string) => "<!-- cerudew { " + keys + " -->\n" + body + "\n<!-- cerudew } -->";
const role = (keys: string, body: string) => scope("page_role:" + keys, body);
const br = "\n<!-- --- -->\n";
const paper = "<!-- cerudew page(size:custom width:440px height:280px margin:20px) -->";
const frameSelector = ".preview-section__page-frame";

async function display(rendered: RenderedPreview, pair = false) {
  const preview = mountPreview();
  disposers.push(preview.dispose);
  preview.host.style.cssText = "width:1100px;height:800px";
  preview.render(rendered, false, null, pair);
  const viewport = preview.host.querySelector<HTMLElement>(".preview-section__body")!;
  if (rendered.mode === "a4" || rendered.paperPages?.length) {
    await vi.waitFor(() => {
      expect(viewport.dataset.paginationError).toBeUndefined();
      expect(viewport.dataset.cerudewA4PaginationReady).toBe("true");
    }, {timeout: 5000});
  }
  return { ...preview, frames: [...preview.host.querySelectorAll<HTMLElement>(frameSelector)], viewport };
}

test.each([["left", false], ["left", true], ["right", false], ["right", true]] as const)(
  "physical sides and page pairs follow %s binding with cover %s", async (binding, cover) => {
    const source = [
      paper,
      "<!-- cerudew page(layout:spread binding:" + binding + " cover:" + cover + " margin(inside:53px outside:11px)) -->",
      role("header align:inside", "Both"), role("header page_side:left align:inside", "Left"),
      role("footer align:outside", "{{page}} / {{total}}"), role("footer page_side:right align:outside", "Right\n\n{{page}} / {{total}}"),
      scope("align:inside", ["A", "B", "C", "D"].join(br)),
    ].join("\n");
    const rendered = await renderMarkdownPreview(source, null, "a4");
    const { frames, render, host } = await display(rendered, true);
    expect(frames).toHaveLength(4);
    frames.forEach((frame, index) => {
      const row = 1 + Math.floor((index + Number(cover)) / 2);
      const isLeft = (index % 2 === Number(cover)) === (binding === "left");
      const wrapper = frame.parentElement!;
      expect(wrapper.style.gridRowStart).toBe(String(row));
      expect(wrapper.style.gridColumnStart).toBe(isLeft ? "1" : "2");
      expect(getComputedStyle(frame).paddingLeft).toBe(isLeft ? "11px" : "53px");
      expect(getComputedStyle(frame).paddingRight).toBe(isLeft ? "53px" : "11px");
      expect(frame.querySelector(".cerudew-page-header")?.textContent).toBe(isLeft ? "Left" : "Both");
      expect(frame.querySelector(".cerudew-page-footer p:not(:last-child)")?.textContent).toBe(isLeft ? undefined : "Right");
      expect(frame.querySelector(".cerudew-page-footer p:last-child")?.textContent).toBe(String(index + 1) + " / 4");
      expect(getComputedStyle(frame.querySelector(".cerudew-page-header p")!).textAlign).toBe(isLeft ? "right" : "left");
      expect(getComputedStyle(frame.querySelector(".cerudew-page-footer p:last-child")!).textAlign).toBe(isLeft ? "left" : "right");
      expect(getComputedStyle(frame.querySelector("main p")!).textAlign).toBe(isLeft ? "right" : "left");
    });
    const [a, b] = frames.slice(Number(cover)).map(f => f.getBoundingClientRect());
    expect(a.top).toBeCloseTo(b.top);
    expect(binding === "left" ? b.left - a.right : a.left - b.right).toBeCloseTo(12, 0);
    if (cover) expect(frames[0].getBoundingClientRect().bottom).toBeLessThan(a.top);
    render(rendered, false, null, false);
    expect(host.querySelector("[data-two-pages]")).toBeNull();
    expect(host.querySelectorAll(frameSelector)).toHaveLength(4);
    expect(host.querySelector(frameSelector)).toBe(frames[0]);
    expect(frames[0].parentElement!.style.gridColumn).toBe("");
    expect(getComputedStyle(frames[0].querySelector("main p")!).textAlign).toBe(
      (binding === "left") !== cover ? "right" : "left");
  },
);

test.each(["left", "right"])("single sheets, continuous text and portable HTML keep %s binding", async binding => {
  const outside = binding === "left" ? "right" : "left";
  const source = [
    paper, "<!-- c page(layout:single binding:" + binding + " cover:true) -->",
    "<!-- c page_role:header align:inside -->", "Studio", "Design",
    "<!-- c page_role:footer align:outside -->", "{{page}} / {{total}}", "",
    scope("align:inside", "Bound edge {{page}}" + br + "Bound edge {{page}}"),
    "", "<!-- c align:outside -->", "Fore edge",
  ].join("\n");
  const { frames } = await display(await renderMarkdownPreview(source, null, "a4"), true);
  expect(frames).toHaveLength(2);
  for (const frame of frames) {
    const head = frame.querySelector(".cerudew-page-header p")!;
    expect(head.textContent).toMatch(/Studio\s*Design/u);
    expect(getComputedStyle(head).textAlign).toBe(binding);
    expect(getComputedStyle(frame.querySelector(".cerudew-page-footer p")!).textAlign).toBe(outside);
    expect(getComputedStyle(frame.querySelector("main p")!).textAlign).toBe(binding);
  }
  const standard = await renderMarkdownPreview(source, null, "standard");
  if (standard.mode !== "standard" || !standard.paperPages) throw new Error("Expected continuous mode with paper data");
  const { host } = await display(standard);
  const snapshot = document.createElement("article");
  snapshot.innerHTML = await snapshotPortableHtml(standard.html, standard.paperPages, new Date());
  document.body.append(snapshot);
  disposers.push(() => snapshot.remove());
  for (const root of [host, snapshot]) {
    const lines = [...root.querySelectorAll("p")].filter(p => p.textContent?.includes("edge"));
    expect(lines.map(p => getComputedStyle(p).textAlign)).toEqual([binding, binding, outside]);
    expect(root.textContent).not.toContain("Studio");
  }
});

test("changing a preceding page count invalidates cached alignment even with equal margins and identical roles", async () => {
  const source = [
    paper, "<!-- c page_layout:spread -->", "<!-- c page_role:footer align:outside -->", "{{page}}", "",
    "First", br, "<!-- c page_number_reset:true -->", "<!-- c align:inside -->", "Last",
  ].join("\n");
  const rendered = await renderMarkdownPreview(source, null, "a4");
  if (rendered.mode !== "a4") throw new Error("Expected paper mode");
  const [first, last] = rendered.pages;
  const cache = new Map<RenderedPreviewPage, readonly RenderedPreviewPage[]>();
  const longer = { ...first, html: '<p style="height:150px">First</p><p style="height:150px">Inserted</p>' };
  const preview = mountPreview();
  disposers.push(preview.dispose);
  for (const edited of [first, longer, first]) {
    const pages = [edited, last];
    const extra = edited === longer;
    const work = paginatePaper(pages, null, new Date(), cache);
    let step = work.next();
    while (!step.done) step = work.next();
    const groups = step.value;
    pages.forEach((p, i) => cache.set(p, groups[i]));
    const end = groups[groups.length - 1][0];
    expect(groups[0]).toHaveLength(extra ? 2 : 1);
    expect(end.pageChromeConfig.insideRight).toBe(extra);
    expect(end.pageChromeConfig.blocks[0].html).toContain(">1</span>");
    preview.render({ ...rendered, pages });
    await vi.waitFor(() => {
      expect(preview.host.querySelector('[data-cerudew-a4-pagination-ready="true"]')).not.toBeNull();
      const frames = preview.host.querySelectorAll(frameSelector);
      expect(frames).toHaveLength(extra ? 3 : 2);
      const frame = frames[frames.length - 1];
      expect(frame.querySelector("main p")!.textContent).toBe("Last");
      expect(getComputedStyle(frame.querySelector("main p")!).textAlign).toBe(extra ? "right" : "left");
      expect(getComputedStyle(frame.querySelector(".cerudew-page-footer p")!).textAlign).toBe(extra ? "left" : "right");
    });
  }
});

test("scoped spreads and empty side overrides restore single-page blocks", async () => {
  const source = [
    paper, "<!-- cerudew page_binding:left page_cover:true -->",
    role("header", "Base"), role("footer", "{{page}}/{{total}} • {{abs_page}}/{{abs_total}}"),
    scope("page_number_count:false", "Cover"),
    scope("page_layout:spread page_margin_inside:36px page_number_reset:true page_number_start:3 page_number_style:lower-roman", [
      role("header", "Chapter"), role("header page_side:right", ""), "One" + br + "Two",
    ].join("\n")),
    "After",
  ].join("\n");
  const { frames } = await display(await renderMarkdownPreview(source, null, "a4"));
  expect(frames.map(f => f.querySelector("main")?.textContent)).toEqual(["Cover", "One", "Two", "After"]);
  expect(frames.map(f => f.querySelector(".cerudew-page-header")?.textContent)).toEqual(["Base", "Chapter", undefined, "Base"]);
  expect(frames.map(f => getComputedStyle(f).paddingRight)).toEqual(["20px", "36px", "20px", "20px"]);
  expect(frames[1].querySelector(".cerudew-page-footer p:last-child")?.textContent).toContain("iii/iii • 2/4");
  expect(frames[2].querySelector(".cerudew-page-footer p:last-child")?.textContent).toContain("iv/iii • 3/4");
  expect(frames[3].querySelector(".cerudew-page-footer p:last-child")?.textContent).toContain("5/3 • 4/4");
});

test("nested row and column layouts repeat and reserve their intrinsic height", async () => {
  const header = role("header layout:row ratio:1:2 gap:6px padding:3px border_size:1px", [
    "Logo", "", scope("layout:col gap:2px", "Title\n\nSubtitle {{page}}"),
  ].join("\n"));
  const footer = role("footer layout:row ratio:2:1 gap:5px", "Note\n\n{{page}}/{{total}}");
  const text = Array.from({ length: 32 }, (_, i) => "Paragraph " + (i + 1)).join("\n\n");
  const source = [paper, header, footer, text].join("\n");
  const { frames } = await display(await renderMarkdownPreview(source, null, "a4"));
  const plain = await display(await renderMarkdownPreview(paper + "\n" + text, null, "a4"));
  expect(frames.length).toBeGreaterThan(plain.frames.length);
  for (const [i, frame] of frames.entries()) {
    const top = frame.querySelector<HTMLElement>(".cerudew-page-header")!;
    const bottom = frame.querySelector<HTMLElement>(".cerudew-page-footer")!;
    const body = frame.querySelector<HTMLElement>("main")!;
    const columns = top.querySelectorAll<HTMLElement>(".cerudew-ratio-slot");
    expect(columns).toHaveLength(2);
    expect(columns[1].getBoundingClientRect().width / columns[0].getBoundingClientRect().width).toBeCloseTo(2, 1);
    expect(columns[1].textContent).toContain("Subtitle " + (i + 1));
    const lines = columns[1].querySelectorAll("p");
    expect(lines[0].getBoundingClientRect().bottom).toBeLessThanOrEqual(lines[1].getBoundingClientRect().top);
    expect(bottom.querySelectorAll(".cerudew-ratio-slot")).toHaveLength(2);
    expect(bottom.textContent).toContain(String(i + 1) + "/" + frames.length);
    expect(body.textContent).not.toMatch(/Logo|Subtitle|Note/u);
    expect(top.getBoundingClientRect().bottom).toBeLessThanOrEqual(body.getBoundingClientRect().top + 1);
    expect(bottom.getBoundingClientRect().top + 1).toBeGreaterThanOrEqual(body.getBoundingClientRect().bottom);
  }
  const standard = await renderMarkdownPreview(source, null, "standard");
  if (standard.mode !== "standard") throw new Error("Expected continuous body");
  expect(standard.html).not.toMatch(/Logo|Subtitle|Note/u);
});

test("continuous, print and portable snapshots agree with physical sheets across automatic breaks", async () => {
  const source = [
    paper, role("header", "A\n\nB"), role("footer", "{{page}}"),
    "# Section {{page}}", "", "Date {{datetime}}",
    "", Array.from({ length: 30 }, (_, i) => "Row " + i + " **{{page}}** of {{total}}").join("\n\n"),
    "", "| page | sheets |", "| --- | --- |", "| {{abs_page}} | {{abs_total}} |",
    "", "`{{page}}` $x{{time}}$ \\{{date}} {{unknown}}",
  ].join("\n");
  const { frames } = await display(await renderMarkdownPreview(source, null, "a4"));
  expect(frames.length).toBeGreaterThan(2);
  for (const [index, frame] of frames.entries()) {
    expect(frame.querySelector(".cerudew-page-footer")?.textContent).toBe(String(index + 1));
    for (const value of frame.querySelectorAll("main [data-cerudew-variable=page]")) expect(value.textContent).toBe(String(index + 1));
  }
  const expected = frames.flatMap(frame => [...frame.querySelectorAll("main strong")].map(node => node.textContent));
  expect(expected).toHaveLength(30);
  const standard = await renderMarkdownPreview(source, null, "standard");
  if (standard.mode !== "standard") throw new Error("Expected continuous mode");
  const { host } = await display(standard);
  const verify = (root: ParentNode) => {
    expect([...root.querySelectorAll("strong")].map(node => node.textContent)).toEqual(expected);
    expect(root.querySelector("table")?.textContent).toContain(String(frames.length));
    expect(root.querySelector("code")?.textContent).toBe("{{page}}");
    expect(root.querySelectorAll(".cerudew-page-header,.cerudew-page-footer")).toHaveLength(0);
  };
  verify(host);
  const time = new Date(2026, 2, 4, 5, 6, 7);
  const printer = createBrowserMarkdownDocumentPrinter({
    prepareA4Preview: prepareA4PrintPreview,
    async printWindow(win) {
      verify(win.document);
      expect(win.document.querySelector("[data-cerudew-variable=datetime]")?.textContent).toBe("2026-03-04 05:06:07");
    },
  });
  await printer.print({ displayMode: "standard", html: standard.html, textStyle: standard.defaultTextStyle,
    paperPages: standard.paperPages, snapshotTimeMs: time.getTime(), sourceFileName: "grid.md" });
  const template = document.createElement("template");
  template.innerHTML = await snapshotPortableHtml(standard.html, standard.paperPages, time);
  verify(template.content);
  expect(template.content.querySelector("[data-cerudew-variable=datetime]")?.textContent).toBe("2026-03-04 05:06:07");
});

test("clock updates and the library keeps the hidden paper copy offline", async () => {
  const source = [paper, role("header", "![private](https://example.org/untrusted.png)"), "{{page}} • {{datetime}}"].join("\n");
  const standard = await renderLibraryPreview(source, "standard", false);
  if (standard.mode !== "standard") throw new Error("Expected continuous mode");
  expect(JSON.stringify(standard)).not.toContain("example.org");
  const { host } = await display(standard);
  const output = host.querySelector("[data-cerudew-variable=datetime]")!;
  const previous = output.textContent;
  await vi.waitFor(() => expect(output.textContent).not.toBe(previous), { timeout: 2500 });
  expect(host.querySelector("[data-cerudew-variable=page]")?.textContent).toBe("1");
});

test("the manual example excludes the cover and swaps chapter footers", async () => {
  const source = manual.split("### ヘッダー・フッター・ページ番号を置く")[1].split("```markdown")[1].split("```")[0].trim();
  expect(validateCerudewDocument(source)).toEqual([]);
  const { frames } = await display(await renderMarkdownPreview(source, null, "a4"), true);
  expect(frames).toHaveLength(3);
  expect(frames[0].querySelector(".cerudew-paper-band")).toBeNull();
  expect(frames.slice(1).map(frame => frame.querySelector(".cerudew-page-footer p:first-child")?.textContent))
    .toEqual(["観察班", "資料編"]);
  expect(frames.slice(1).map(frame => frame.querySelector(".cerudew-page-footer p:last-child")?.textContent)).toEqual(["1 / 2", "2 / 2"]);
});

test("bounded row and column slots in running blocks fit their contents on screen and in print", async () => {
  const source = [
    paper, "<!-- c height:75px -->", role("header layout:col ratio:1:2", "長い見出し ".repeat(50) + "\n\n下"),
    "<!-- c height:52px -->", role("footer layout:row ratio:1:2", "末尾 ".repeat(30) + "\n\n{{page}}"),
    "Body",
  ].join("\n");
  const rendered = await renderMarkdownPreview(source, null, "a4");
  if (rendered.mode !== "a4") throw new Error("Expected paper");
  const check = (frame: HTMLElement) => {
    const slots = [...frame.querySelectorAll<HTMLElement>(".cerudew-paper-band .cerudew-ratio-slot")];
    expect(slots).toHaveLength(4);
    const [a, b, c, d] = slots.map(slot => slot.getBoundingClientRect());
    expect(b.height / a.height).toBeCloseTo(2, 1);
    expect(d.width / c.width).toBeCloseTo(2, 1);
    for (const slot of [slots[0], slots[2]]) {
      const item = slot.querySelector<HTMLElement>(".cerudew-ratio-content")!;
      expect(item.getBoundingClientRect().bottom).toBeLessThanOrEqual(slot.getBoundingClientRect().bottom + 1);
      expect(item.style.transform).toContain("scale(");
    }
    const body = frame.querySelector("main")!.getBoundingClientRect();
    expect(b.bottom).toBeLessThanOrEqual(body.top);
    expect(c.top).toBeGreaterThanOrEqual(body.bottom);
  };
  const { frames } = await display(rendered);
  await vi.waitFor(() => check(frames[0]));
  const printer = createBrowserMarkdownDocumentPrinter({
    prepareA4Preview: prepareA4PrintPreview,
    async printWindow(win) { check(win.document.querySelector<HTMLElement>(frameSelector)!); },
  });
  await printer.print({ displayMode: "a4", pages: rendered.pages, sourceFileName: "header.md" });
});

test("intrinsic header images reserve space in continuous preview and in a cold export", async () => {
  const source = [paper, role("header", "Logo"), "Total {{abs_total}}", "",
    Array.from({ length: 24 }, (_, i) => "Row " + i).join("\n\n")].join("\n");
  const story = await renderMarkdownPreview(source, null, "standard");
  if (story.mode !== "standard" || !story.paperPages) throw new Error("Expected hidden paper");
  function pages(color: string, height?: number) {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="100"><rect width="80" height="100" fill="' + color + '"/></svg>';
    const image = '<img ' + (height ? 'width="80" height="' + height + '" ' : "") +
      'src="data:image/svg+xml,' + encodeURIComponent(svg) + '" alt="logo">';
    return story.mode === "standard" ? story.paperPages!.map(p => ({
      ...p, pageChromeConfig: { ...p.pageChromeConfig,
        blocks: p.pageChromeConfig.blocks.map(block => ({ ...block, html: image })),
      },
    })) : [];
  }
  const preview = await display({ ...story, mode: "a4", pages: pages("red", 100) });
  const expected = preview.frames.length;
  const logo = preview.frames[0].querySelector("img");
  expect(expected).toBeGreaterThan(5);
  const template = document.createElement("template");
  template.innerHTML = await snapshotPortableHtml(story.html, pages("green"), new Date());
  expect(template.content.querySelector("[data-cerudew-variable=abs_total]")?.textContent).toBe(String(expected));
  const { host } = await display({ ...story, paperPages: pages("blue") });
  await vi.waitFor(() =>
    expect(host.querySelector("[data-cerudew-variable=abs_total]")?.textContent).toBe(String(expected)));
  expect(preview.frames[0].querySelector("img")).toBe(logo);
  expect(preview.viewport.dataset.cerudewA4PaginationReady).toBe("true");
});

test("provisional sheets never flash raw variables or both side-specific headers", async () => {
  const source = [paper, "<!-- c page_layout:spread -->",
    role("header page_side:left", "Left {{page}}"),
    role("header page_side:right", "Right {{page}}"), "Body {{page}} of {{total}}",
  ].join("\n");
  const preview = mountPreview();
  disposers.push(preview.dispose);
  const short = await renderMarkdownPreview(source, null, "a4");
  const long = await renderMarkdownPreview(source + br + "Last", null, "a4");
  preview.render(long);
  expect(preview.host.querySelector(".cerudew-page-header")?.textContent).toBe("Left 1");
  expect(preview.host.textContent).not.toContain("{{");
  await vi.waitFor(() => expect(preview.host.querySelector('[data-cerudew-a4-pagination-ready="true"]')).not.toBeNull());
  preview.render(short);
  expect(preview.host.textContent).toContain("Body 1 of 1");
  preview.render(await renderMarkdownPreview(source, null, "standard"));
  expect(preview.host.textContent).toContain("Body 1 of 1");
});

test("a repeated table heading resolves the current physical sheet", async () => {
  const source = [paper, "| Sheet {{page}} |", "| --- |", ...Array.from({ length: 30 }, (_, i) => "| row " + i + " |")].join("\n");
  const { frames } = await display(await renderMarkdownPreview(source, null, "a4"));
  expect(frames.length).toBeGreaterThan(2);
  for (const [i, frame] of frames.entries()) {
    expect(frame.querySelector("th")?.textContent).toBe("Sheet " + (i + 1));
  }
});

test("a diagram in a repeated layout is measured once and has independent SVG references", async () => {
  const diagram = "~~~mermaid\ngraph LR\nA --> B\n~~~";
  const source = [
    "<!-- c page_margin:10px -->",
    role("header layout:row ratio:1:1", "Flow {{page}}\n\n" + diagram),
    "Body", br, "Next",
  ].join("\n");
  const { frames } = await display(await renderMarkdownPreview(source, null, "a4"));
  expect(frames).toHaveLength(2);
  const ids = new Set<string>();
  for (const frame of frames) {
    const svg = frame.querySelector<SVGSVGElement>(".cerudew-page-header .cerudew-mermaid-rendered svg");
    expect(svg).not.toBeNull();
    expect(svg!.getBoundingClientRect().bottom).toBeLessThanOrEqual(frame.querySelector("main")!.getBoundingClientRect().top);
    for (const node of frame.querySelectorAll("[id]")) {
      expect(ids.has(node.id), node.id).toBe(false);
      ids.add(node.id);
    }
  }
}, 20000);

test("page fields in running blocks keep their own side, typography and layout above and below the body", async () => {
  const source = [
    paper, "<!-- c page_layout:spread -->",
    role("header", "A"), role("footer", "B"),
    role("header page_side:left layout:row ratio:1:2 color:#1769aa font_size:10px",
      "L {{page}}\n\n{{abs_total}}"),
    role("footer page_side:right align:right", "R {{page}}"),
    "Left" + br + "Right",
  ].join("\n");
  const { frames: [left, right] } = await display(await renderMarkdownPreview(source, null, "a4"));
  const upper = left.querySelector(".cerudew-page-header .cerudew-paper-region")!;
  expect(upper.textContent).toBe("L 12");
  expect(upper.querySelectorAll(".cerudew-ratio-slot")).toHaveLength(2);
  expect(right.querySelector(".cerudew-page-header")?.textContent).toBe("A");
  expect(getComputedStyle(upper.querySelector("[data-cerudew-variable=page]")!).color).toBe("rgb(23, 105, 170)");
  expect(getComputedStyle(upper.querySelector("[data-cerudew-variable=page]")!).fontSize).toBe("10px");
  const lower = right.querySelector(".cerudew-page-footer .cerudew-paper-region")!;
  expect(lower.textContent).toBe("R 2");
  expect(left.querySelector(".cerudew-page-footer")?.textContent).toBe("B");
  expect(getComputedStyle(lower.querySelector("p")!).textAlign).toBe("right");
  expect(left.querySelectorAll(".cerudew-paper-band [data-cerudew-variable=page]")).toHaveLength(1);
  expect(right.querySelectorAll(".cerudew-paper-band [data-cerudew-variable=page]")).toHaveLength(1);
});

test("an oversized running block reports an error and recovers after an edit", async () => {
  const preview = mountPreview();
  disposers.push(preview.dispose);
  const source = [paper, role("header", Array(18).fill("Very tall").join("\n\n")), "Body"].join("\n");
  preview.render(await renderMarkdownPreview(source, null, "a4"));
  const viewport = preview.host.querySelector<HTMLElement>(".preview-section__body")!;
  await vi.waitFor(() => expect(viewport.dataset.paginationError).toBeTruthy());
  expect(viewport.dataset.cerudewA4PaginationReady).toBe("false");
  preview.render(await renderMarkdownPreview(paper + "\n" + role("header", "OK") + "\nBody", null, "a4"));
  await vi.waitFor(() => expect(viewport.dataset.cerudewA4PaginationReady).toBe("true"));
  expect(viewport.dataset.paginationError).toBeUndefined();
  expect(viewport.querySelector(".cerudew-page-header")?.textContent).toBe("OK");
});

test("the spread sample keeps a solo cover and two pairs with independent chapter counters", async () => {
  expect(validateCerudewDocument(spreadSample)).toEqual([]);
  const { frames } = await display(await renderMarkdownPreview(spreadSample, null, "a4"), true);
  expect(frames).toHaveLength(5);
  expect(frames[0].querySelector(".cerudew-paper-band")).toBeNull();
  expect(frames.map(frame => frame.querySelector(".cerudew-page-footer .cerudew-paper-region > p:last-child")?.textContent))
    .toEqual([undefined, "1 / 2", "2 / 2", "1 / 2", "2 / 2"]);
  expect(frames[1].querySelector(".cerudew-page-header")?.textContent).toContain("水辺の観察手帳");
  expect(frames[3].querySelector(".cerudew-page-header")?.textContent).toContain("夕方の干潟");
  expect(frames[4].querySelector(".cerudew-page-header")?.textContent).toContain("野鳥観察班");
  expect(frames[4].querySelector("main")?.textContent).toContain("5 / 5");
});

test("one-shot pagination resolves page fields across the decimal digit boundary", async () => {
  const source = [
    paper, role("header", "{{page}} / {{total}}"),
    Array.from({ length: 75 }, (_, i) => "Row " + i + " {{page}}").join("\n\n"),
  ].join("\n");
  const rendered = await renderMarkdownPreview(source, null, "a4");
  if (rendered.mode !== "a4") throw new Error("Expected paper");
  const pages = paginateA4RenderedPage(rendered.pages[0]);
  expect(pages.length).toBeGreaterThan(9);
  const template = document.createElement("template");
  for (const [i, sheet] of pages.entries()) {
    template.innerHTML = sheet.pageChromeConfig.blocks[0].html;
    expect(template.content.textContent).toBe((i + 1) + " / " + pages.length);
    template.innerHTML = sheet.html;
    for (const field of template.content.querySelectorAll("[data-cerudew-variable=page]")) {
      expect(field.textContent).toBe(String(i + 1));
    }
  }
});

test("variable-width Roman numerals trigger new line breaks before committing the page", async () => {
  const rendered = await renderMarkdownPreview(
    "<!-- c page_number_style:upper-roman -->\n{{page}}", null, "a4",
  );
  if (rendered.mode !== "a4") throw new Error("Expected paper");
  const source = rendered.pages[0];
  const html = Array.from({ length: 36 }, (_, i) =>
    '<p style="margin:0;font:14px/20px monospace;width:11ch">12345678 ' +
    '<span class="cerudew-variable" data-cerudew-field="' + i + '" data-cerudew-variable="page">{{page}}</span></p>',
  ).join("");
  const pageStyle = { ...source.pageStyle, width: "260px", height: "140px",
    marginLeft: "20px", marginRight: "20px", marginTop: "20px", marginBottom: "20px" };
  const { frames } = await display({ ...rendered, pages: [{ ...source, pageStyle, html }] });
  expect(frames.length).toBeGreaterThan(7);
  expect(frames.flatMap(frame => [...frame.querySelectorAll("[data-cerudew-field]")])).toHaveLength(36);
  for (const frame of frames) {
    const main = frame.querySelector("main")!;
    expect(main.scrollHeight, main.textContent ?? "").toBeLessThanOrEqual(101);
  }
});
