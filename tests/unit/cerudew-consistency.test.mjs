import assert from "node:assert/strict";
import { test } from "vitest";
import { collectCerudewDirectiveOccurrences, cerudewDirectiveAt } from "../../src/domain/cerudewScopeSyntax.ts";
import { highlightCerudewSource } from "../../src/features/cerudew-completion/core/cerudewHighlight.ts";
import { CERUDEW_PARAM_SPECS } from "../../src/features/cerudew-completion/schema/cerudewParamSpecs.ts";
import { createCerudewSuggestions } from "../../src/features/cerudew-completion/core/createCerudewSuggestions.ts";
import { validateCerudewDirective, validateCerudewDocument } from "../../src/features/cerudew-completion/core/validateCerudewDirective.ts";
import { collectCerudewScopeDisplayLines } from "../../src/features/cerudew-scope-display/core/collectCerudewScopeDisplayLines.ts";

function suggest(source) {
  const cursorOffset = source.indexOf("¦");
  assert.notEqual(cursorOffset, -1);
  return createCerudewSuggestions({ markdown: source.replace("¦", ""), cursorOffset });
}

function labels(source) {
  return suggest(source).items.map(({ label }) => label);
}

test("snippets and parameters require both a compatible placement and target", () => {
  const inline = labels("<!--c{ ¦ -->abc<!--c}-->");
  for (const wanted of ["color", "underline", "ruby", "text_background", "use"]) {
    assert.ok(inline.includes(wanted), wanted);
  }
  for (const unrelated of ["layout", "video_autoplay", "3d_view", "toc", "page_size", "table_fit", "image size", "scope row"]) {
    assert.ok(!inline.includes(unrelated), unrelated);
  }
  assert.ok(labels("<!--c pa¦ -->\nText").includes("page_size"));
  assert.ok(labels("<!--c ¦ -->\n<!--c width:200 -->\n![video](a.mp4?start=2)").includes("video_loop"));
  assert.ok(!labels("<!--c ¦ -->\n\n![video](a.mp4)").includes("video_loop"));
  assert.ok(!labels("<!--c ¦ -->\nText").includes("3d_view"));
  assert.ok(!labels("<!--c ¦ -->\nText").includes("table_fit"));
  assert.ok(!labels("<!--c ¦ -->\nText").includes("image size"));
  assert.ok(labels("<!--c ¦ -->\n~~~mermaid\ngraph TD\n~~~").includes("mermaid_background"));
  assert.ok(labels("<!--c ¦ -->\n| A |\n| - |\n| B |").includes("table_fit"));
  assert.ok(labels("<!--c ¦ -->\n# Title").includes("heading_number"));
  assert.ok(!labels("<!-- c w:32 ¦ -->\n![](a.png)").includes("width"));
  assert.ok(!labels("<!-- c ¦ -->\n<!--c w:32 -->\n![](a.png)").includes("width"));
  assert.ok(labels("<!--c{ bg¦ -->abc<!-- } -->").includes("text_background"));
  assert.ok(labels("<!--c mar¦ -->\n![](a.png)").includes("margin"));
  assert.deepEqual(labels("<!-- c page_direction:¦ -->"), ["vertical", "horizontal"]);
  assert.ok(labels("<!-- c width:¦ -->\n![](a.png)").includes("50%"));
  assert.ok(labels("<!-- c width:¦ -->\n![](a.png)").includes("page_fit"));
});

test("reference media, list media and attachments across metadata share Rust targets", () => {
  for (const next of ["![vid][id]\n\n[id]: a.mp4", "- ![vid](a.mp4)", "<!-- note -->\n![vid](a.mp4)",
    "[ref]: /url\n![vid](a.mp4)"]) {
    assert.ok(labels("<!-- c ¦ -->\n" + next).includes("video_loop"), next);
    assert.deepEqual(validateCerudewDocument("<!-- c video_loop:true -->\n" + next), [], next);
    assert.ok(validateCerudewDocument("<!-- c 3d_view:iso -->\n" + next)
      .some(w => w.message.includes("not applicable")), next);
  }
  assert.ok(!labels("<!-- c ¦ -->\n>\n![vid](a.mp4)").includes("video_loop"));
});

test("an expired role cannot hide settings or create duplicate diagnostics on the next role", () => {
  const start = "<!-- c page_role:header page_side:left color:red -->\n";
  assert.deepEqual(validateCerudewDocument(start + "<!-- c page_role:footer color:blue -->\nName"), []);
  assert.ok(labels(start + "<!-- c page_role:footer ¦ -->\nName").includes("color"));
});

test("binding offsets, warning ranges, highlights and rails agree across CRLF and non-BMP text", () => {
  const source = [
    "📜", "<!-- c /* 😀 */ { color:red -->", "| <!--c { color:blue -->A | B<!-- } --> |", "| - | - |",
    "<!-- c /* 📜 */ } -->",
  ].join("\r\n");
  const found = collectCerudewDirectiveOccurrences(source);
  const [outer, left, right, close] = found;
  assert.equal(collectCerudewDirectiveOccurrences(source), found);
  assert.equal(cerudewDirectiveAt(source, source.indexOf("blue")), left);
  assert.equal(outer.delimiter.partner, source.lastIndexOf("}"));
  assert.equal(close.delimiter.partner, source.indexOf("{"));
  const unmatched = [left, right].map(item => item.delimiter.from);
  assert.deepEqual(validateCerudewDocument(source).map(w => w.range.start), unmatched);
  const braces = highlightCerudewSource(source).filter(token => token.kind === "delimiter");
  assert.deepEqual(braces.filter(token => token.partner === undefined).map(token => token.from), unmatched);
  assert.deepEqual(collectCerudewScopeDisplayLines(source).scopes.map(s => [s.startLineNumber, s.endLineNumber]), [[2, 5]]);
});

test("incomplete directives allow completion but cannot swallow the next role or pair a scope", () => {
  assert.ok(labels("<!-- c col¦").includes("color"));
  const source = "😀\n<!-- c { color:red\n<!-- c page_role:footer -->\nName";
  const [unfinished, role] = collectCerudewDirectiveOccurrences(source);
  assert.equal(unfinished.closed, false);
  assert.equal(unfinished.delimiter, undefined);
  assert.equal(role.closed, true);
  assert.equal(role.target, "text");
  assert.notEqual(unfinished.group, role.group);
  assert.deepEqual(validateCerudewDocument(source).map(w => w.message), ["Unclosed cerudew comment"]);
  assert.equal(collectCerudewScopeDisplayLines(source).scopes.length, 0);
});

test("metadata joins one directive group until a genuine source separator", () => {
  const prefix = "<!-- c color:red -->\n<!-- note\n\nend -->\n[ref]: /link\n";
  const end = "<!-- c color:blue -->\n# Title";
  const [first, second] = collectCerudewDirectiveOccurrences(prefix + end);
  assert.equal(first.group, second.group);
  assert.equal(first.target, "heading");
  assert.deepEqual(validateCerudewDocument(prefix + end).map(w => w.message), ["Duplicate parameter: color"]);
  for (const separator of ["\n", "> \n", "<!-- --- -->\n"]) {
    const source = prefix + separator + end;
    const [before, after] = collectCerudewDirectiveOccurrences(source);
    assert.notEqual(before.group, after.group);
    assert.equal(before.target, null);
    assert.deepEqual(validateCerudewDocument(source), []);
  }
});

test("inline sample completion and validation use each object's own target", () => {
  const scope = labels("<!-- c { ¦ -->abc<!-- } -->");
  for (const name of ["dummy_text", "dummy_image", "dummy_movie", "dummy_3d"]) {
    assert.ok(labels("- <!-- c dummy_¦ -->").includes(name), name);
    assert.ok(!scope.includes(name), name);
  }
  assert.ok(labels("# <!-- c dummy_text:5(lang:¦) -->").includes("en"));
  assert.ok(labels("a <!-- c dummy_image:true w¦ --> b").includes("width"));
  assert.ok(labels("| <!-- c dummy_3d:true 3d_¦ --> |").includes("3d_view"));
  const movie = labels("> <!-- c dummy_movie:true ¦ -->");
  assert.ok(movie.includes("video_loop"));
  assert.ok(!movie.includes("3d_view") && !movie.includes("page_size") && !movie.includes("toc"));
  assert.deepEqual(validateCerudewDocument([
    "# <!-- c dummy_text:5(lang:ja) font_size:22px -->",
    "- <!-- c dummy_movie:true video_loop:true -->",
    "> <!-- c dummy_3d:true 3d_view:iso -->",
    "abc <!-- c dummy_image:true width:34px --> xyz",
  ].join("\n")), []);
  assert.equal(validateCerudewDocument("- <!-- c dummy_movie:true 3d_view:iso -->").length, 1);
});

test("only preceding standalone definitions participate in use completion and diagnostics", () => {
  const source = [
    "<!-- c define:real -->",
    '<!-- c toc_title:"A B define:fake" -->',
    "<!-- c { define:label -->",
    "<!-- } -->",
    "<!-- c use:¦ -->",
    "<!-- c define:later -->",
  ].join("\n");
  assert.deepEqual(labels(source), ["real"]);
  const warnings = validateCerudewDocument("<!--c use:next -->\ntext\n<!--c define:next -->");
  assert.equal(warnings.filter(w => w.message.includes("Unknown cerudew style")).length, 1);
});

test("completing a marker without a trailing space never joins it to the key", () => {
  const source = "<!--c¦-->\nText";
  const { context, items } = suggest(source);
  const item = items.find(entry => entry.label === "color");
  assert.ok(item);
  const { start, end } = context.replaceRange;
  const markdown = source.replace("¦", "");
  assert.equal(markdown.slice(0, start) + item.insertText + "red" + markdown.slice(end), "<!--c color:red-->\nText");
});

test("comments, multi-backtick code, fenced and indented examples never leak into diagnostics or rails", () => {
  const source = [
    "``x ` <!--c bad:1 -->``",
    "$x <!--c bad:1 --> y$",
    "$$",
    "<!--c bad:1 -->",
    "$$",
    "> ~~~markdown",
    "> <!--c bad:1 -->",
    "> ~~~",
    "    <!--c { bad:1 -->",
    "<!--",
    "<!-- c { bad:1 -->",
    "-->",
    "~~~md",
    "<!--c { bad:1 -->",
    "~~~",
    "<!--\nc bad:1\n-->",
  ].join("\r\n");
  assert.deepEqual(validateCerudewDocument(source), []);
  assert.deepEqual(collectCerudewScopeDisplayLines(source).scopes, []);
  assert.deepEqual(labels("``x <!--c ¦ -->``"), []);
  assert.deepEqual(labels("    <!--c ¦ -->"), []);
  assert.deepEqual(labels("<!--\n<!--c ¦ -->\n-->"), []);
});

test("inline closing markers cannot consume a surrounding block scope", () => {
  const source = "<!--c { color:red -->\ntext<!-- } -->";
  assert.equal(validateCerudewDocument(source).length, 2);
  assert.deepEqual(validateCerudewDocument(source + "\n<!-- } -->").length, 1);
  assert.equal(validateCerudewDocument("<!-- } -->").length, 1);
  assert.deepEqual(validateCerudewDocument("<!--c { color:red -->\ntext<!--c { color:blue -->x<!-- } -->\n<!-- } -->"), []);
});

test("inline scopes stay inside their paragraph, heading or table cell", () => {
  const open = "<!--c { underline:true -->";
  const close = "<!-- } -->";
  assert.equal(validateCerudewDocument(`# ${open}A\nB${close}`).length, 2);
  assert.equal(validateCerudewDocument(`| ${open}A | B${close} |\n| - | - |`).length, 2);
  assert.equal(validateCerudewDocument(`A | B\n- | -\n${open}a | b${close}`).length, 2);
  assert.deepEqual(validateCerudewDocument(`A | B\n- | -\n${open}a \\| b${close} | c`), []);
  assert.deepEqual(validateCerudewDocument(`${open}A | B\nC${close}`), []);
  assert.deepEqual(validateCerudewDocument(`\\<!--c bad:1 -->`), []);
  assert.equal(validateCerudewDocument(`\\\\<!--c bad:1 -->`).length, 1);
});

test("free values are independent from examples and warnings point to complete UTF-16 values", () => {
  const directive = (directiveText) => validateCerudewDirective({ directiveText, rangeStart: 0 });
  assert.deepEqual(directive('3d_fov:40 3d_bg:#fff mermaid_gantt_bar_height:24 mermaid_background:#000'), []);
  assert.deepEqual(directive('toc_title:"x y:z" page_heading_font_family:"A B" page_size:16:9'), []);
  assert.deepEqual(directive('toc_title:"A B 3d_fov:wrong" 3d_camera_position:1, 2, 3 padding:1px 2px'), []);
  const source = 'toc_title:"📜 x y:z" video_loop:yes opacity:1.7 page_margin:20% 3d_camera_target:1, 2';
  assert.deepEqual(directive(source).map(w => source.slice(w.range.start, w.range.end)), ["yes", "1.7", "20%", "1, 2"]);
  assert.equal(directive("w:12 width:45").length, 1);
  assert.equal(directive("background:red bg:blue block_background:white").length, 2);
  assert.equal(directive('font_family:"unfinished').length, 1);
});

test("align has one meaning in definitions, layouts, paragraphs and tables", () => {
  for (const source of [
    "<!--c define:box align:right margin:auto valign:bottom -->",
    "<!--c align:center -->\r\n<!--c color:blue -->\r\n<!--c define:box -->",
    "<!--c align:left -->\n<!--c { layout:row align:center valign:center -->\nText\n<!-- } -->",
    "<!--c { layout:row margin:auto align:right valign:stretch -->\nText\n<!-- } -->",
    "<!--c margin:0 auto align:right -->\n| A |\n| - |\n| B |",
  ]) {
    assert.deepEqual(validateCerudewDocument(source), [], source);
  }
  assert.deepEqual(validateCerudewDirective({ directiveText: "align:center define:box", rangeStart: 42 }), []);
  assert.deepEqual(validateCerudewDocument("<!--c align:right -->\n<!--c define:box align:left -->")
    .map(w => w.message), ["Duplicate parameter: align"]);
  const remaining = labels("<!--c define:box align:left ¦ -->");
  assert.ok(!remaining.includes("block_align") && !remaining.includes("block_valign"));
  assert.ok(remaining.includes("layout_align") && remaining.includes("layout_valign"));
  assert.ok(!remaining.includes("align"));
  assert.equal(labels("<!--c { align¦:left -->\nText\n<!-- } -->")[0], "align");
  assert.ok(labels("<!--c ¦ -->\n![](a.png)").includes("align"));
});

test("layout and children can set the same box keys independently", () => {
  const prefix = "<!--c height:120mm padding:8mm align:right -->\n";
  const children = "<!--c { layout:row ratio:1:2 padding:2mm align:center valign:center -->\nA\n\nB\n<!-- } -->";
  assert.deepEqual(validateCerudewDocument(prefix + children), []);
  assert.ok(labels(prefix + children.replace("padding:2mm", "pad¦")).includes("padding"));
  assert.ok(labels(prefix.replace("padding:8mm", "pad¦") + children).includes("padding"));
  const duplicates = validateCerudewDocument(prefix + children.replace("padding:2mm", "padding:2mm padding:4mm"));
  assert.deepEqual(duplicates.map(w => w.message), ["Duplicate parameter: padding"]);
  assert.ok(labels("<!--c valign:¦ -->\nText").includes("stretch"));
});

test("layout presets separate box fields for both diagnostics and completions", () => {
  for (const definition of [
    "<!--c define:grid layout:row ratio:1:2 -->",
    "<!--c layout:row ratio:1:2 -->\n<!--c define:grid -->",
  ]) {
    const source = definition + "\n\n<!--c padding:8px -->\n<!--c { use:grid padding:2px -->\nA\n\nB\n<!-- } -->";
    assert.deepEqual(validateCerudewDocument(source), []);
    assert.ok(labels(source.replace("padding:2px", "pad¦")).includes("padding"));
    assert.ok(labels(source.replace("padding:8px", "pad¦")).includes("padding"));
  }
  const plain = "<!--c define:ink color:red -->\n\n<!--c padding:8px -->\n<!--c { use:ink padding:2px -->\nA\n<!-- } -->";
  assert.deepEqual(validateCerudewDocument(plain).map(w => w.message), ["Duplicate parameter: padding"]);
});

test("retired placement keys are diagnosed individually without losing block background", () => {
  for (const args of ["block_align:center block_valign:top", "block(align:center valign:top background:red)"]) {
    const warnings = validateCerudewDocument("<!--c " + args + " align:right valign:stretch -->\nText");
    assert.deepEqual(warnings.map(w => w.message), ["Unsupported parameter: block_align", "Unsupported parameter: block_valign"]);
  }
});

test("slot placement is separate from content alignment, with canonical grouped and flat names", () => {
  for (const body of [
    "layout:row layout_align:left ratio:1:2 layout_valign:center",
    "layout:row(align:left valign:center) ratio:1:2",
    "layout(align:left valign:center) ratio:1:2",
  ]) {
    const source = "<!--c { " + body + " valign:bottom align:right -->\nA\n\n<!--c layout_align:center -->\nB\n<!-- } -->";
    assert.deepEqual(validateCerudewDocument(source), []);
    assert.deepEqual(validateCerudewDocument(source.replace("valign:bottom", "layout_align:right"))
      .map(w => w.message), ["Duplicate parameter: layout_align"]);
  }
  const invalid = "<!--c { layout:col(align:top valign:stretch ratio:1:2) -->\nA\n\nB\n<!-- } -->";
  assert.deepEqual(validateCerudewDocument(invalid).map(w => invalid.slice(w.range.start, w.range.end)), ["top", "stretch", "ratio"]);
  const grouped = labels("<!--c { layout:row(¦) ratio:1:1 -->\nA\n\nB\n<!-- } -->");
  assert.ok(grouped.includes("align") && grouped.includes("valign"));
  assert.ok(!grouped.includes("ratio"));
  assert.ok(labels("<!--c layout_a¦ -->\nA").includes("layout_align"));
});

test("media accepts block alignment and rejects retired positions", () => {
  for (const target of ["![](a.png)", "![](a.mp4)"]) {
    const doc = fields => "<!--c " + fields + " -->\n" + target;
    assert.deepEqual(validateCerudewDocument(doc("align:right valign:bottom")), []);
    const options = labels(doc("¦"));
    for (const field of ["align", "valign", "margin_left", "padding_bottom"]) assert.ok(options.includes(field), field);
    for (const field of ["object_position","pos"]) {
      assert.ok(!options.includes(field));
      assert.deepEqual(validateCerudewDocument(doc(field + ":top_left")).map(w => w.message), ["Unsupported parameter: " + field]);
    }
    assert.ok(validateCerudewDocument(doc("object(position:top_right)")).length > 0);
  }
});

test("edge completions and diagnostics distinguish shorthand, side lengths, and auto", () => {
  for (const field of ["padding", "margin"]) {
    const doc = fields => "<!--c " + fields + " -->\nbody";
    for (const side of ["top", "right", "bottom", "left"]) {
      const key = field + "_" + side;
      assert.deepEqual(validateCerudewDocument(doc(field + ":1px 2px(" + side + ":4mm)")), []);
      assert.match(validateCerudewDocument(doc(key + ":1px 2px"))[0].message, /Invalid value/u);
      assert.equal(labels(doc(key + ":¦")).includes("auto"), field === "margin");
      assert.equal(validateCerudewDocument(doc(key + ":auto")).length, field === "margin" ? 0 : 1);
    }
    assert.deepEqual(validateCerudewDocument(doc(field + "(right:2mm) " + field + "_right:4px")).map(w => w.message),
      ["Duplicate parameter: " + field + "_right"]);
    assert.deepEqual(validateCerudewDocument("<!--c " + field + "_top:4px -->\n<!--c { layout:row " + field + "_top:2px -->\nA\n<!-- } -->"), []);
  }
});

test("align excludes inline runs and models, and the former spelling is unknown", () => {
  for (const source of ["<!--c { align:right -->Text<!-- } -->", "<!--c align:right -->\n![](a.obj)"]) {
    assert.deepEqual(validateCerudewDocument(source).map(w => w.message), ["Parameter not applicable here: align"]);
  }
  for (const param of ["text_align:right", "text(align:right)"]) {
    const warnings = validateCerudewDocument("<!--c " + param + " -->\nText");
    assert.equal(warnings.length, 1);
    assert.match(warnings[0].message, /Unknown parameter: text_align/u);
  }
});

test("all schema examples are complete, valid documents", () => {
  for (const spec of CERUDEW_PARAM_SPECS) {
    for (const example of spec.examples ?? []) {
      assert.deepEqual(validateCerudewDocument(example), [], spec.name + "\n" + example);
    }
  }
});

test("every public parameter is reachable via canonical completion in its supported placements", () => {
  const targets = {
    inline: "abc<!--c ¦ -->",
    scope: "<!--c{ ¦ -->\nText\n<!-- } -->",
    definition: "<!--c define:demo ¦ -->",
    page: "<!--c ¦ -->\nText",
    text: "<!--c ¦ -->\nText",
    heading: "<!--c ¦ -->\n# Heading",
    toc: "<!--c toc:true ¦ -->\n# Heading",
    table: "<!--c ¦ -->\n| A |\n| - |\n| B |",
    image: "<!--c ¦ -->\n![](photo.jpg)",
    model: "<!--c ¦ -->\n![](board.stl)",
    video: "<!--c ¦ -->\n![](shoot.mp4)",
    mermaid: "<!--c ¦ -->\n~~~mermaid\ngraph TD\n~~~",
    plantuml: "<!--c ¦ -->\n~~~plantuml\n@startuml\n@enduml\n~~~",
  };
  const available = new Set();
  for (const [target, source] of Object.entries(targets)) {
    const params = suggest(source).items.filter(x => x.kind === "parameter");
    const names = new Set(params.map(item => item.label));
    assert.equal(params.length, names.size, target);
    for (const item of params) {
      assert.ok(item.insertText.startsWith(item.label + ":"), item.label);
      available.add(item.label);
    }
    for (const spec of CERUDEW_PARAM_SPECS) {
      if (!spec.contexts.includes(target) || (target === "toc" && spec.name === "toc")) continue;
      if (!["page", "scope", "definition", "inline"].includes(target) && !spec.contexts.includes("single")) continue;
      assert.ok(names.has(spec.name), spec.name + " / " + target);
    }
  }
  assert.deepEqual([...available].sort(), CERUDEW_PARAM_SPECS.map(spec => spec.name).sort());
});

test("diagnostics reject misplaced fields and ignore code in multi-line spans", () => {
  const invalid = "<!--c video_loop:true -->\nText\n\n<!-- c { width:55 -->text<!-- } -->";
  assert.deepEqual(validateCerudewDocument(invalid).map(w => invalid.slice(w.range.start, w.range.end)), ["video_loop", "width"]);
  const protectedSource = "``some code\n<!--c { video_loop:yes -->\nx``\n\n<!--c no_such:1 -->";
  assert.deepEqual(validateCerudewDocument(protectedSource).map(w => protectedSource.slice(w.range.start, w.range.end)), ["no_such"]);
});
