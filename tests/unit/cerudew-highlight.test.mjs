import assert from "node:assert/strict";
import { test } from "vitest";
import { highlightCerudewSource } from "../../src/features/cerudew-completion/core/cerudewHighlight.ts";
import { validateCerudewDocument } from "../../src/features/cerudew-completion/core/validateCerudewDirective.ts";
import { CERUDEW_PARAM_SPECS } from "../../src/features/cerudew-completion/schema/cerudewParamSpecs.ts";
import { editColorLiterals } from "./cerudewParserSetup.mjs";

function tokens(source, mode) {
  const spans = highlightCerudewSource(source, mode);
  const byStart = new Map(spans.map(span => [span.from, span]));
  let end = 0;
  for (const { from, to, partner, depth } of spans) {
    assert.ok(end <= from && from < to && to <= source.length, JSON.stringify({ source, end, from, to }));
    end = to;
    if (partner === undefined) continue;
    assert.equal(byStart.get(partner)?.partner, from);
    assert.equal(byStart.get(partner)?.depth, depth);
  }
  return spans.map(span => ({ ...span, text: source.slice(span.from, span.to) }));
}

function entries(source, mode) {
  return tokens(source, mode).map(span => [span.kind, span.text]);
}

test("sample parameters and full Markdown directives share typed UTF-16 tokens", () => {
  const body = 'toc:true(title:"🌸 // /* title */") page(heading(font(family:"Arial"))) font(size:10pt) color:#666 use:card';
  const expected = [
    ["group", "toc"], ["separator", ":"], ["boolean", "true"], ["delimiter", "("],
    ["key", "title"], ["separator", ":"], ["string", '"🌸 // /* title */"'], ["delimiter", ")"],
    ["group", "page"], ["delimiter", "("], ["group", "heading"], ["delimiter", "("],
    ["group", "font"], ["delimiter", "("], ["key", "family"], ["separator", ":"], ["string", '"Arial"'],
    ["delimiter", ")"], ["delimiter", ")"], ["delimiter", ")"],
    ["group", "font"], ["delimiter", "("],
    ["key", "size"], ["separator", ":"], ["number", "10"], ["unit", "pt"],
    ["delimiter", ")"], ["key", "color"], ["separator", ":"], ["color", "#666"],
    ["key", "use"], ["separator", ":"], ["identifier", "card"],
  ];
  assert.deepEqual(entries(body), []);
  assert.deepEqual(entries(body, "cerudew"), expected);
  assert.deepEqual(entries("c " + body, "cerudew"), [["marker", "c"], ...expected]);
  const directive = "🌸<!-- cerudew " + body + " -->";
  const wrapped = [["boundary", "<!--"], ["marker", "cerudew"], ...expected, ["boundary", "-->"]];
  assert.deepEqual(entries(directive), wrapped);
  assert.deepEqual(entries(directive, "cerudew"), wrapped);
  assert.deepEqual(tokens(body, "cerudew").filter(t => t.kind === "delimiter").map(t => t.depth), [0, 0, 0, 1, 2, 2, 1, 0, 0, 0]);
});

test("numeric tracks, time, units, colors and quoted paths keep their original spelling", () => {
  const body = [
    "layout:col ratio:1: 20px: 2",
    "3d_camera_position:-1,0,1.5e-2",
    "padding:5px /* skip:1 */ 2%",
    'video_poster:"C:/a,b.png" video_poster_time:1:02.25s',
    "line_height:1.2 shadow:1px 0 #abc",
  ].join("\r\n");
  const ranges = tokens(body, "cerudew");
  const parts = kind => ranges.filter(t => t.kind === kind).map(t => t.text);
  assert.deepEqual(parts("number"), ["1", "20", "2", "-1", "0", "1.5e-2", "5", "2", "1", "02.25", "1.2", "1", "0"]);
  assert.deepEqual(parts("unit"), ["px", "px", "%", "s", "px"]);
  assert.deepEqual(parts("enum"), ["col"]);
  assert.deepEqual(parts("color"), ["#abc"]);
  assert.deepEqual(parts("comment"), ["/* skip:1 */"]);
  assert.deepEqual(parts("string"), ['"C:/a,b.png"']);
  assert.equal(parts("separator").filter(v => v === ",").length, 2);
});

test("only validated fixed colors produce swatches", () => {
  const swatches = body => editColorLiterals("<!-- c " + body + " -->\nExample");
  const colors = ["red", "#f0a3", "rgb(1, 2, 3)", "rgba(2, 3, 4, 0.5)", "transparent",
    "hsl(150 70% 30%)", "oklch(70% .2 240)", "color(display-p3 1 .2 0)"];
  for (const value of colors) {
    assert.deepEqual(swatches("color:" + value), [value]);
    assert.equal(tokens("color:" + value, "cerudew").find(t => t.kind === "color")?.text, value);
  }
  for (const value of ["var(--ink)", "currentColor", "paper", "none", "bogus", "url(data:x)", '"red;position:fixed"']) {
    assert.deepEqual(swatches("mermaid_background:" + value), []);
  }
  assert.deepEqual(swatches("color:red /* old */ blue"), []);
  const mixed = tokens("color:rgb(1, /* old */ 2, 3)", "cerudew");
  assert.deepEqual(swatches("color:rgb(1, /* old */ 2, 3)"), ["rgb(1, /* old */ 2, 3)"]);
  assert.equal(mixed.find(t => t.kind === "comment").text, "/* old */");
});

test("scope pairs and warnings use identical inline and block boundaries", () => {
  for (const body of [
    "Before <!-- c { color:red -->x\n\ny<!-- } -->",
    "| A | B |\n|---|---|\n| <!-- c { -->x | y<!-- } --> |",
  ]) {
    const source = "<!--c // ignored {\r\n /* } */ { -->\n" + body + "\n<!-- } -->";
    const delimiters = tokens(source).filter(t => t.kind === "delimiter");
    const warnings = validateCerudewDocument(source);
    assert.equal(delimiters.length, 4);
    assert.equal(delimiters[0].partner, delimiters[3].from);
    assert.deepEqual(delimiters.filter(t => t.partner === undefined).map(t => t.from), warnings.map(t => t.range.start));
    assert.equal(warnings.length, 2);
  }
});

test("protected Markdown, disabled settings and in-progress edits do not leak tokens", () => {
  const directive = "<!-- c color:red -->";
  for (const body of [
    "~~~md\n" + directive + "\n~~~", "`" + directive + "`", "$" + directive + "$", "\\" + directive,
    "    " + directive, "<!-- ordinary -->", "before <!-- c\n color:red --> after",
  ]) assert.deepEqual(entries(body), []);
  const source = '<!--c { page(heading(font(family:"🌸 // .")) font(size:12pt)) /* a /*b*/ c */ -->\nBody\n<!-- } -->';
  for (let i = 0; i <= source.length; i += 1) tokens(source.slice(0, i));
  assert.equal(tokens(source).find(t => t.kind === "comment").text, "/* a /*b*/ c */");
  for (const { name, examples } of CERUDEW_PARAM_SPECS) {
    for (const example of examples ?? []) tokens(name + ":" + example, "cerudew");
  }
});
