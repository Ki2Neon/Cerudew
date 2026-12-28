import assert from "node:assert/strict";
import { test } from "vitest";
import { collectCerudewDirectiveOccurrences } from "../../src/features/cerudew-completion/core/scanCerudewDirectives.ts";
import { validateCerudewDocument } from "../../src/features/cerudew-completion/core/validateCerudewDirective.ts";
import { warningText } from "../../src/features/cerudew-completion/adapter/cerudewWarningText.ts";

test("ratio syntax and track count warnings preserve UTF-16 ranges and locale", () => {
  const table = "\r\n| A | B |\r\n| --- | --- |\r\n| x | y |";
  assert.deepEqual(validateCerudewDocument("<!--c ratio:1, 80px -->" + table), []);
  assert.deepEqual(validateCerudewDocument("<!--c { layout:col ratio:1:2 -->\nA\n\nB\n<!--c } -->"), []);
  for (const source of [
    "📄\r\n<!--c ratio:1:1:1 -->" + table,
    "📄\n<!--c { layout:col ratio:1:1:1 -->\nA\n\nB\n<!--c } -->",
  ]) {
    const warnings = validateCerudewDocument(source);
    assert.equal(warnings.length, 1, source);
    const { range, message } = warnings[0];
    assert.equal(source.slice(range.start, range.end), "ratio:1:1:1");
    assert.equal(message, "Ratio count mismatch. Expected 2, found 3.");
    for (const language of ["ja", "en", "zh", "ko", "vi"]) {
      assert.match(warningText(message, language), /2.*3/u);
      if (language !== "en") assert.notEqual(warningText(message, language), message);
    }
  }
  const invalid = validateCerudewDocument("<!--c ratio:1:0:1 -->" + table);
  assert.equal(invalid.length, 1);
  assert.match(invalid[0].message, /Invalid value for ratio/u);
});

test("only plain ratio applies to tables and layouts", () => {
  const table = "\n| A | B |\n| - | - |";
  assert.match(validateCerudewDocument("<!-- c ratio:1:2 -->\nBody")[0].message, /Parameter not applicable here/u);
  for (const group of ["table", "layout"]) {
    for (const directive of [group + "(ratio:1:2)", group + "_ratio:1:2"]) {
      const source = "<!-- c " + directive + " -->" + table;
      const warnings = validateCerudewDocument(source);
      assert.deepEqual(warnings.map(w => w.message), ["Unsupported parameter: " + group + "_ratio"], source);
      const range = warnings[0].range;
      assert.match(source.slice(range.start, range.end), /ratio$/u);
    }
  }
  const duplicates = validateCerudewDocument("<!-- c ratio:1:1 ratio:1:2 -->" + table);
  assert.deepEqual(duplicates.map(w => w.message), ["Duplicate parameter: ratio"]);
  assert.deepEqual(validateCerudewDocument("<!-- c /* ratio:1:1 */ -->\nBody"), []);
});

test("validation skips fenced directives and resolves definitions across CRLF", () => {
  const markdown = [
    "<!-- c define:hero -->",
    "`<!-- c use:missing -->`",
    "~~~md",
    "<!-- c use:missing -->",
    "~~~",
    "<!-- c use:hero -->",
    "<!-- c { -->",
    "<!-- c } -->",
  ].join("\r\n");
  assert.equal(collectCerudewDirectiveOccurrences(markdown).length, 4);
  assert.deepEqual(validateCerudewDocument(markdown), []);
});

test("scanner ignores fenced directives but finds multiline and adjacent comments", () => {
  assert.equal(
    collectCerudewDirectiveOccurrences("```md\n<!-- c use:missing -->\n```\n<!-- c use:hero -->").length,
    1,
  );
  assert.equal(
    collectCerudewDirectiveOccurrences("<!--\nc use:hero\n--> <!-- c use:hero -->").length,
    2,
  );
});
