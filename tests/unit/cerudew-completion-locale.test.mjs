import assert from "node:assert/strict";
import { test } from "vitest";
import { parameterLocale } from "../../src/features/help/parameterLocale.ts";
import { cerudewFontSizePresets } from "../../src/features/cerudew-completion/schema/cerudewValuePresets.ts";
import { CERUDEW_PARAM_SPECS } from "../../src/features/cerudew-completion/schema/cerudewParamSpecs.ts";
import { createCerudewSuggestions } from "../../src/features/cerudew-completion/core/createCerudewSuggestions.ts";
import { validateCerudewDocument } from "../../src/features/cerudew-completion/core/validateCerudewDirective.ts";
import { warningText } from "../../src/features/cerudew-completion/adapter/cerudewWarningText.ts";
import { CERUDEW_SNIPPET_SPECS } from "../../src/features/cerudew-completion/schema/cerudewSnippetSpecs.ts";
import { snippetText } from "../../src/features/cerudew-completion/schema/completionLocale.ts";
import { collectCerudewScopeDisplayLines } from "../../src/features/cerudew-scope-display/core/collectCerudewScopeDisplayLines.ts";

function complete(source, language) {
  const cursorOffset = source.indexOf("¦");
  const markdown = source.replace("¦", "");
  const { context, items } = createCerudewSuggestions({ markdown, language, cursorOffset });
  const { start, end } = context.replaceRange;
  return { items, replaced: markdown.slice(start, end), apply: item => markdown.slice(0, start) + item.insertText + markdown.slice(end) };
}

test("translated labels match canonical keys and replace only the query words, including in a group", () => {
  for (const language of ["ja", "en", "zh", "ko", "vi"]) {
    const { label, description } = parameterLocale("font_size", language);
    const result = complete("<!-- c color:red " + label + "¦ -->\nSample", language);
    const item = result.items.find(x => x.label === "font_size");
    assert.ok(item, language + " " + label);
    assert.equal(item.detail, label + " · font_size");
    assert.ok(item.description.includes(description));
    assert.equal(result.replaced, label);
    assert.equal(result.apply(item), "<!-- c color:red font_size: -->\nSample");

    const grouped = complete("<!-- c font(" + label + "¦) -->\nSample", language);
    const local = grouped.items.find(x => x.label === "size");
    assert.equal(grouped.apply(local), "<!-- c font(size:) -->\nSample");
  }
  const compact = complete("<!-- c 글자크기¦ -->\nSample", "ko");
  assert.equal(compact.items[0].label, "font_size");
  const abbreviated = complete("<!-- c color:red fo sz¦ -->\nSample", "en");
  assert.equal(abbreviated.replaced, "fo sz");
  assert.equal(abbreviated.apply(abbreviated.items[0]), "<!-- c color:red font_size: -->\nSample");
  const group = complete("<!-- c page(mar¦) -->\nSample", "zh").items.find(x => x.label === "margin()");
  assert.equal(group.detail, "分组 · page_margin");
});

test("snippets use translated names, help and block roles while retaining stable keys", () => {
  for (const spec of CERUDEW_SNIPPET_SPECS) {
    for (const language of ["ja", "en", "zh", "ko", "vi"]) {
      const { label, description } = snippetText(spec, language);
      assert.ok(label && description, spec.label + " " + language);
      if (language !== "ja") assert.doesNotMatch(description, /[\p{Script=Hiragana}\p{Script=Katakana}]/u);
    }
  }
  for (const [language, query, label] of [["zh", "横向排列", "页眉"], ["ko", "가로 배치", "머리글"]]) {
    const row = complete("<!-- c " + query + "¦ -->\nSample", language);
    const option = row.items.find(x => x.label === "scope row");
    assert.equal(option.displayLabel, query);
    assert.ok(row.apply(option).startsWith("<!-- c { layout:row -->"));
    const header = complete("<!-- c page¦ -->\nSample", language).items.find(x => x.label === "page header");
    assert.equal(header.displayLabel, label);
    assert.match(header.insertText, /^\{ page_role:header -->\n.+\n<!-- cerudew \}$/u);
    assert.doesNotMatch(header.insertText, /font|color/u);
  }
});

test("quick layout and paper snippets leave optional formatting unset", () => {
  const snippets = new Map(CERUDEW_SNIPPET_SPECS.map(item => [item.label, item.insertText]));
  assert.equal(snippets.get("scope row"), "{ layout:row");
  assert.equal(snippets.get("scope column"), "{ layout:column");
  assert.equal(snippets.get("page A4 vertical"), "{ page(size:A4 direction:vertical)");
  assert.equal(snippets.get("page A4 horizontal"), "{ page(size:A4 direction:horizontal)");
});

test("localized diagnostics preserve typed values, suggested keys, enum choices and raw domain messages", () => {
  const [warning] = validateCerudewDocument("<!-- c page_direction:sideways -->\nSample");
  assert.equal(warning.message, "Invalid value for page_direction: sideways\nAllowed values: vertical, horizontal");
  assert.equal(warningText(warning.message, "zh"), "无效的参数值 page_direction: sideways\n可用值: vertical, horizontal");
  assert.equal(warningText(warning.message, "ko"), "잘못된 값 page_direction: sideways\n허용되는 값: vertical, horizontal");
  assert.equal(warningText(warning.message, "en"), warning.message);

  const [typo] = validateCerudewDocument("<!-- c font_siz:12pt -->\nSample");
  assert.equal(warningText(typo.message, "ko"), "알 수 없는 매개변수: font_siz\n추천 매개변수: font_size");
  const [missing] = validateCerudewDocument("<!-- c { -->\nSample");
  assert.equal(warningText(missing.message, "zh"), "缺少结束 Cerudew 范围的注释");
  assert.equal(warningText("閉じ引用符が必要", "ko"), "닫는 따옴표 필요");
  assert.equal(warningText("Unknown cerudew style: 内部.name", "zh"), "未知的 Cerudew 样式: 内部.name");
  assert.equal(warningText("Other diagnostic", "ko"), "Other diagnostic");
  const [bad] = validateCerudewDocument("<!-- c page_width:-1cm -->\nSample");
  for (const language of ["en", "zh", "ko"]) {
    assert.ok(warningText(bad.message, language).includes(parameterLocale("page_width", language).constraints));
  }
});

test("localizing unnamed scopes leaves named scopes and palette keys intact", () => {
  const markdown = "<!-- c { -->\nA\n<!-- c { scope -->\nB\n<!-- c } -->\n<!-- c } -->";
  const { scopes } = collectCerudewScopeDisplayLines(markdown, undefined, "범위");
  assert.deepEqual(scopes.map(s => s.displayName), ["범위", "scope"]);
  assert.deepEqual(scopes.map(s => s.colorKey), ["scope", "scope"]);
});

test("font size suggestions match the panel presets, including grouped page and diagram settings", () => {
  for (const spec of CERUDEW_PARAM_SPECS.filter(s => s.name.endsWith("font_size"))) {
    const diagram = spec.group === "mermaid";
    const target = diagram ? "~~~mermaid\ngantt\n~~~" : "Sample";
    const result = complete("<!-- c " + spec.name + ":¦ -->\n" + target, "ko");
    const labels = result.items.map(item => item.label);
    assert.deepEqual(labels, cerudewFontSizePresets(spec.name), spec.name);
    assert.ok(labels.includes(diagram ? "16px" : "10.5pt"), spec.name);
    assert.ok(labels.every(label => label.endsWith(diagram ? "px" : "pt")));
  }
  const page = complete("<!-- c page(font(size:¦)) -->\nSample", "zh");
  assert.deepEqual(page.items.map(item => item.label), cerudewFontSizePresets("page_font_size"));
});
