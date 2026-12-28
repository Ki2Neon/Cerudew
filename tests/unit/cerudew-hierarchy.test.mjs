import assert from "node:assert/strict";
import { test } from "vitest";
import { collectCerudewDirectiveOccurrences, cerudewDirectiveAt, parseCerudewParamTokens } from "../../src/domain/cerudewScopeSyntax.ts";
import { createCerudewSuggestions } from "../../src/features/cerudew-completion/core/createCerudewSuggestions.ts";
import { validateCerudewDocument } from "../../src/features/cerudew-completion/core/validateCerudewDirective.ts";
import { CERUDEW_PARAM_GROUPS, CERUDEW_PARAM_SPECS } from "../../src/features/cerudew-completion/schema/cerudewParamSpecs.ts";
import { CERUDEW_SNIPPET_SPECS } from "../../src/features/cerudew-completion/schema/cerudewSnippetSpecs.ts";
import { collectCerudewScopeDisplayLines } from "../../src/features/cerudew-scope-display/core/collectCerudewScopeDisplayLines.ts";

function completion(source, explicit = false, extra = {}) {
  const cursorOffset = source.indexOf("¦");
  assert.notEqual(cursorOffset, -1);
  const markdown = source.replace("¦", "");
  const { context, items } = createCerudewSuggestions({ markdown, cursorOffset, explicit, ...extra });
  const { start, end } = context.replaceRange;
  return {
    labels: items.map(item => item.label),
    replace: markdown.slice(start, end),
    context,
    apply(label) {
      const item = items.find(item => item.label === label);
      assert.ok(item, label + " missing for " + source);
      return markdown.slice(0, start) + item.insertText + markdown.slice(end);
    },
  };
}

test("multiline settings parse groups, parent values, comments and color functions independently", () => {
  const source = [
    "<!-- cerudew // { ignored",
    " { page(size:A4 direction:horizontal margin:15mm(top:10mm)",
    '     layout:spread heading(font(family:"📜 // /* title */")) font(size:10pt))',
    " // ignored:1",
    " font(size:12pt /* weight:bold */) color:rgb(0, 1, 2)",
    "-->",
    "Text",
    "<!-- c } // end -->",
  ].join("\r\n");
  const occurrences = collectCerudewDirectiveOccurrences(source);
  assert.equal(occurrences.length, 2);
  const [open] = occurrences;
  assert.equal(open.lineNumber, 1);
  assert.equal(open.endLineNumber, 6);
  assert.equal(open.directiveText, source.slice(open.rangeStart, open.commentEnd - 3));
  assert.equal(cerudewDirectiveAt(source, source.indexOf("font(")), open);
  assert.equal(cerudewDirectiveAt(source, source.indexOf("Text")), null);
  const params = parseCerudewParamTokens(open.directiveText, open.rangeStart);
  assert.deepEqual(Object.fromEntries(params.map(t => [t.name, t.value])), {
    page_size: "A4", page_direction: "horizontal", page_margin: "15mm", page_margin_top: "10mm",
    page_layout: "spread", page_heading_font_family: '"📜 // /* title */"', page_font_size: "10pt", font_size: "12pt", color: "rgb(0, 1, 2)",
  });
  for (const t of params) assert.equal(source.slice(t.valueStart, t.tokenEnd), t.value);
  assert.deepEqual(validateCerudewDocument(source), []);
  const { scopes } = collectCerudewScopeDisplayLines(source);
  assert.deepEqual(scopes.map(s => [s.startLineNumber, s.endLineNumber]), [[1, 8]]);
  const multilineEnd = source.replace("} // end -->", "\n } // end\n-->");
  assert.equal(collectCerudewScopeDisplayLines(multilineEnd).scopes[0].endLineNumber, 10);
});

test("a multiline directive binds at its closing line and groups use the target and preceding definitions", () => {
  const source = "<!--c\n define:card font(size:12pt)\n-->\n<!-- c\n use:¦\n-->\nBody";
  assert.deepEqual(completion(source).labels, ["card"]);
  assert.deepEqual(validateCerudewDocument(source.replace("¦", "card")), []);
  const media = "<!-- c\n  video(¦)\n-->\n![](movie.mp4)";
  assert.ok(completion(media).labels.includes("loop"));
  assert.deepEqual(completion(media.replace("![](movie.mp4)", "text")).labels, []);
  assert.deepEqual(validateCerudewDocument("<!-- c\n font(size:12pt)\n-->\n<!--c font_size:14pt -->\nBody")
    .map(w => w.message), ["Duplicate parameter: font_size"]);
});

test("group diagnostics retain source coordinates and distinguish flattened aliases, quoted and protected content", () => {
  const source = '<!--c page(layout:left heading(font(family:"📜 A B")) font_size:10pt)\n page(font(size:12pt) orientation:landscape) -->';
  const ranges = validateCerudewDocument(source).map(w => source.slice(w.range.start, w.range.end));
  assert.deepEqual(ranges, ["left", "size", "orientation"]);
  for (const body of ["page(size:A4", "page(size:A4))", "font(size:12pt) /* incomplete", "nope()", "page(direction:bad)"]) {
    assert.ok(validateCerudewDocument("<!--c " + body + " -->").length > 0, body);
  }
  for (const text of ["<!--\nc bad:1\n-->", "x<!--c\n bad:1\n-->y", "~~~md\n<!--c\n bad:1\n-->\n~~~"]) {
    assert.deepEqual(validateCerudewDocument(text), []);
    assert.equal(cerudewDirectiveAt(text, text.indexOf("bad")), null);
  }
  assert.deepEqual(completion("<!--c\n // un¦derline:true\n-->").labels, []);
  assert.deepEqual(completion("<!--c /* co¦lor:red */ -->").labels, []);
  assert.deepEqual(validateCerudewDocument('<!--c page(number(start:2 reset:true) size:16:9) -->'), []);
});

test("ratio completion preserves sibling tracks when re-editing a flat field", () => {
  const table = "\n| A | B | C |\n| --- | --- | --- |\n| a | b | c |";
  assert.ok(completion("<!--c rat¦ -->").labels.includes("ratio"));
  assert.ok(!completion("<!--c table(ra¦) -->" + table).labels.includes("ratio"));
  assert.ok(!completion("<!--c { layout:col(ra¦) -->").labels.includes("ratio"));
  assert.ok(!completion("<!--c { layout:col ratio:1,1 ra¦ -->").labels.includes("ratio"));
  assert.ok(!completion("<!--c ra¦ -->\nParagraph").labels.includes("ratio"));
  assert.ok(completion("<!--c { layout:co¦ -->").labels.includes("col"));
  assert.equal(completion("<!--c ratio:¦ -->" + table).apply("1:1:1"), "<!--c ratio:1:1:1 -->" + table);
  assert.equal(completion("<!--c ratio:1, /* keep */ 12p¦x, 2 -->" + table).apply("12pt"),
    "<!--c ratio:1, /* keep */ 12pt, 2 -->" + table);
  assert.equal(completion('<!--c { layout:col ratio:"1:2¦:3" -->').apply("3"),
    '<!--c { layout:col ratio:"1:3:3" -->');
  assert.equal(completion("<!--c { layout:row ratio:1: ¦ -->").apply("2"),
    "<!--c { layout:row ratio:1: 2 -->");
  assert.equal(completion("<!--c { layout:row ratio:1:¦:3 -->").apply("2"),
    "<!--c { layout:row ratio:1:2:3 -->");
});

test("editing populated keys, values and components preserves adjacent syntax", () => {
  const changeKey = completion("<!--c{ ¦underline:true -->x<!-- } -->");
  assert.equal(changeKey.replace, "underline");
  assert.equal(changeKey.apply("strike"), "<!--c{ strike:true -->x<!-- } -->");
  assert.deepEqual(completion("<!--c underline:tr¦ue -->").labels, ["true", "false"]);
  assert.deepEqual(completion("<!--c underline:tr¦ -->").labels, ["true"]);
  assert.deepEqual(completion("<!--c underline:tr¦ -->", true).labels, ["true", "false"]);
  assert.deepEqual(completion("<!--c underline:tx¦ -->").labels, ["true", "false"]);
  assert.equal(completion('<!--c underline:"true"¦ -->', true).apply("false"), '<!--c underline:"false" -->');
  const change = completion('<!--c\n page(direction:"hori¦zontal" size:A4)\n-->');
  assert.equal(change.apply("vertical"), '<!--c\n page(direction:"vertical" size:A4)\n-->');
  assert.equal(completion("<!--c padding:2mm 1¦5mm 6mm /* keep */ -->").apply("20mm"), "<!--c padding:2mm 20mm 6mm /* keep */ -->");
  assert.equal(completion("<!--c padding:1px ¦2px -->").apply("10mm"), "<!--c padding:1px 10mm -->");
  assert.equal(completion('<!--c padding:"1px 2¦px" -->').apply("10mm"), '<!--c padding:"1px 10mm" -->');
  const disabled = "<!--c padding:1px /* 3px */ 2¦px -->";
  assert.deepEqual(validateCerudewDocument(disabled.replace("¦", "")), []);
  assert.equal(completion(disabled).apply("10mm"), "<!--c padding:1px /* 3px */ 10mm -->");
  assert.equal(completion("<!--c font(family:'Noto S¦ans') -->", true, { fontFamilies: ["Yu Gothic"] }).apply("Yu Gothic"),
    "<!--c font(family:'Yu Gothic') -->");
  const poster = completion("<!--c video(poster:'p¦.png') -->\n![](a.mp4)", true, {
    pathCompletions: [{ label: "new.png", entryKind: "file", relativePath: "new.png", insertText: "new.png" }],
  });
  assert.equal(poster.apply("new.png"), "<!--c video(poster:'new.png') -->\n![](a.mp4)");
});

test("hierarchy completion uses relative keys, mixed duplicates, local labels and new key prefixes", () => {
  assert.deepEqual(completion("<!--c page(font_size:12pt font(¦)) -->").labels.sort(), ["family"]);
  assert.ok(completion("<!--c page(he¦) -->").labels.includes("heading()"));
  assert.ok(completion('<!--c page(heading(fo¦)) -->').labels.includes("font()"));
  assert.ok(completion("<!--c page(size:A4 di¦) -->").labels.includes("direction"));
  assert.ok(completion("<!--c 文字¦ -->").labels.includes("font_size"));
  assert.ok(completion("<!--c h¦ -->\n# Heading").labels.includes("heading_number"));
  assert.ok(completion("<!--c derli¦ -->").labels.includes("underline"));
  assert.equal(completion("<!--c page(mar¦gin:10mm(top:20mm)) -->").apply("margin"), "<!--c page(margin:10mm(top:20mm)) -->");
  assert.equal(completion("<!--c page(n¦umber(font(family:Arial))) -->").apply("heading()"), "<!--c page(heading(font(family:Arial))) -->");
  assert.deepEqual(completion("<!--c page(orientation:¦) -->").labels, []);
  assert.equal(completion("<!--c orientation:land¦scape -->").labels[0], "horizontal");
});

test("ordered abbreviations rank names, groups, localized labels, aliases and value suggestions", () => {
  const margin = completion("<!--c PaMa¦ -->\nText");
  assert.equal(margin.labels[0], "page_margin");
  assert.ok(margin.labels.includes("page_margin()"));
  assert.ok(margin.labels.includes("page_margin_left"));
  assert.equal(margin.apply("page_margin"), "<!--c page_margin: -->\nText");
  assert.equal(completion("<!--c pama¦:12mm -->").apply("page_margin"), "<!--c page_margin:12mm -->");
  assert.ok(!completion("<!--c pmaa¦ -->").labels.includes("page_margin"));
  assert.ok(!completion("<!--c page_margin:2cm pama¦ -->").labels.includes("page_margin"));
  assert.ok(!completion("<!--c { pama¦ -->inline<!-- } -->").labels.includes("page_margin"));
  assert.ok(completion("<!--c page(mgt¦) -->").labels.includes("margin_top"));
  assert.equal(completion("<!--c fsz¦ -->").labels[0], "font_size");
  assert.equal(completion("<!--c 文サ¦ -->").labels[0], "font_size");
  assert.equal(completion("<!--c ornt¦ -->").labels[0], "page_direction");
  assert.equal(completion("<!--c bg¦ -->\nText").labels[0], "block_background");
  assert.equal(completion("<!--c scrw¦ -->").labels[0], "scope row");
  assert.deepEqual(completion("<!--c page_direction:hrz¦ -->").labels, ["horizontal"]);
  assert.deepEqual(completion("<!--c font_family:ng¦ -->", false,
    { fontFamilies: ["Other", "Noto Sans Gothic", "NG", "Noto Gothic"] }).labels,
    ["NG", "Noto Gothic", "Noto Sans Gothic"]);
  assert.deepEqual(completion("<!--c define:blue_card color:blue -->\n<!--c use:bc¦ -->").labels, ["blue_card"]);
});

test("ratio is offered on either layout line but never inside the placement group", () => {
  const scope = body => "<!--c { " + body + " -->\nA\n\nB\n<!-- } -->";
  assert.ok(completion(scope("lay¦")).labels.includes("layout()"));
  assert.ok(!completion(scope("layout:row(ra¦)")).labels.includes("ratio"));
  assert.ok(completion(scope("layout:row ra¦")).labels.includes("ratio"));
  assert.ok(completion("<!--c ra¦ -->\n" + scope("layout:col")).labels.includes("ratio"));
  assert.ok(!completion("<!--c ratio:1:2 -->\n" + scope("layout:col ra¦")).labels.includes("ratio"));
  assert.deepEqual(validateCerudewDocument("<!--c ratio:1:2 -->\n" + scope("layout:col")), []);
});

test("all spacing groups offer physical directions and binding edges alongside shorthand and honor the target", () => {
  const fields = [
    "margin", "padding", "page_margin", "table_cell_padding", "mermaid_gantt_bar_padding",
  ];
  for (const field of fields) {
    const target = field.startsWith("table") ? "| A |\n| - |\n| B |"
      : field.startsWith("mermaid") ? "~~~mermaid\ngantt\n~~~" : "Text";
    const group = field.split("_").reduceRight((inner, key) => key + "(" + inner + ")", "¦");
    const labels = completion("<!-- c " + group + " -->\n" + target).labels;
    assert.deepEqual(labels.sort(), field === "page_margin"
      ? ["bottom", "inside", "left", "outside", "right", "top", "x", "y"]
      : ["bottom", "left", "right", "top", "x", "y"], field);
    const flat = completion("<!-- c " + field + "_¦ -->\n" + target).labels;
    for (const suffix of labels) assert.ok(flat.includes(field + "_" + suffix), field + "_" + suffix);
  }
  assert.deepEqual(completion("<!-- c padding:1mm(x:4mm ¦) -->\nText").labels.sort(),
    ["bottom", "left", "right", "top", "y"]);
  assert.deepEqual(validateCerudewDocument("<!-- c table_cell_padding_x:4px table(cell(padding:2px(left:8px))) -->\n| A |\n| - |\n| B |"), []);
});

test("all generated prefixes and leaf keys are reachable in hierarchy completion", () => {
  const reachable = new Set();
  for (const spec of CERUDEW_PARAM_SPECS) {
    if (spec.path.length < 2) continue;
    const groups = spec.path.slice(0, -1);
    const body = groups.join("(") + "(¦" + ")".repeat(groups.length);
    const scoped = spec.contexts.includes("scope");
    if (scoped || spec.contexts.includes("table")) {
      const { labels, context } = completion(scoped
        ? "<!--c { " + body + " -->\nBody\n<!-- } -->"
        : "<!-- c " + body + " -->\n| A | B |\n| - | - |\n| 1 | 2 |");
      assert.ok(labels.includes(spec.path.at(-1)), spec.name);
      assert.equal(context.group, groups.join("_"));
      for (let i = 1; i <= groups.length; i++) reachable.add(groups.slice(0, i).join("_"));
    }
  }
  for (const group of CERUDEW_PARAM_GROUPS.filter(group => !reachable.has(group))) {
    assert.ok(completion("<!-- c ¦ -->\nText").labels.includes(group + "()")
      || completion("<!-- c { ¦ -->\nBody\n<!-- } -->").labels.includes(group + "()")
      || completion("<!--c toc:true ¦ -->").labels.includes(group + "()"), group);
  }
});

test("running roles, relative placement and mirrored margin names are the only accepted vocabulary", () => {
  const roles = completion("<!-- c page_role:¦ -->\nTitle").labels;
  assert.deepEqual(new Set(roles), new Set(["header", "footer"]));
  for (const key of ["align", "layout_align"]) {
    const values = completion("<!-- c { " + key + ":¦ -->\nTitle\n<!-- } -->").labels;
    assert.deepEqual(new Set(values), new Set(["left", "center", "right", "inside", "outside"]));
  }
  const sides = completion("<!-- c page(margin(¦)) -->\nText").labels;
  assert.ok(sides.includes("inside") && sides.includes("outside"));
  assert.ok(!sides.includes("inner") && !sides.includes("outer"));
  const keys = completion("<!-- c page_¦ -->\nText").labels;
  for (const key of ["page_position", "page_margin_inner", "page_margin_outer"]) assert.ok(!keys.includes(key));
  for (const old of ["page_role:number", "page_position:top", "page_margin_inner:2mm", "page_margin_outer:3mm",
    "page(margin(inner:2mm outer:3mm))", "valign:inside", "layout_valign:outside", "page_valign:inside"]) {
    assert.ok(validateCerudewDocument("<!-- c { " + old + " -->\nContent\n<!-- } -->").length, old);
  }
  assert.deepEqual(validateCerudewDocument("<!-- c page(role:footer side:right) align:outside -->\n{{page}}\n\nBody"), []);
});

test("snippet default fields parse as complete documents and respect used descendants", () => {
  for (const spec of CERUDEW_SNIPPET_SPECS) {
    const body = spec.insertText.replace(/\$\{\d+:([^}]*)\}/gu, "$1");
    const [before, after] = body.startsWith("{") ? ["", "\nBody\n<!-- } -->"]
      : spec.contexts.includes("image") ? ["", "\n![](image.jpg)"]
        : spec.contexts.includes("heading") ? ["", "\n# Title"]
          : spec.contexts.includes("table") ? ["", "\n| A |\n| - |\n| B |"]
            : ["<!--c define:style_name -->\n", "\nBody"];
    assert.deepEqual(validateCerudewDocument(before + "<!-- c " + body + " -->" + after), [], spec.label);
  }
  assert.ok(!completion("<!--c { page_role:header ¦ -->").labels.includes("page header"));
});
