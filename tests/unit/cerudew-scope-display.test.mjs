import assert from "node:assert/strict";
import { test } from "vitest";
import { collectCerudewScopeDisplayLines } from "../../src/features/cerudew-scope-display/core/collectCerudewScopeDisplayLines.ts";

function getLine(document, lineNumber) {
  return document.lines.find((line) => line.lineNumber === lineNumber) ?? null;
}

test("legacy scope rails and range", () => {
  const document = collectCerudewScopeDisplayLines([
    "<!-- c { table compact:true } -->",
    "| A | B |",
    "<!-- } -->",
  ].join("\n"));
  const contentLine = getLine(document, 2);

  assert.equal(contentLine.rails.length, 1);
  assert.equal(contentLine.rails[0].depthIndex, 0);
  assert.equal(contentLine.rails[0].paletteKey, "tone-0");
  assert.equal(document.scopes.length, 1);
  assert.equal(document.scopes[0].startLineNumber, 1);
  assert.equal(document.scopes[0].endLineNumber, 3);
});

test("nested scopes use depth palette", () => {
  const document = collectCerudewScopeDisplayLines([
    "<!-- cerudew { hero } -->",
    "<!-- cerudew { image_group } -->",
    "<!-- cerudew { table } -->",
    "nested",
    "<!-- cerudew } -->",
    "<!-- cerudew } -->",
    "<!-- cerudew } -->",
  ].join("\n"));
  const nestedLine = getLine(document, 4);

  assert.deepEqual(nestedLine.rails.map((rail) => rail.depthIndex), [0, 1, 2]);
  assert.deepEqual(nestedLine.rails.map((rail) => rail.paletteKey), ["tone-0", "tone-1", "tone-2"]);
});

test("same-name nested scopes retain separate rails", () => {
  const document = collectCerudewScopeDisplayLines([
    "<!-- cerudew { table } -->",
    "<!-- cerudew { table } -->",
    "same scope name nested",
    "<!-- cerudew } -->",
    "<!-- cerudew } -->",
  ].join("\n"));
  const nestedLine = getLine(document, 3);

  assert.deepEqual(nestedLine.rails.map((rail) => rail.colorKey), ["table", "table"]);
  assert.deepEqual(nestedLine.rails.map((rail) => rail.paletteKey), ["tone-0", "tone-1"]);
});

test("sixteen nested scopes retain distinct palette keys", () => {
  const document = collectCerudewScopeDisplayLines([
    "<!-- cerudew { layer_1 } -->",
    "<!-- cerudew { layer_2 } -->",
    "<!-- cerudew { layer_3 } -->",
    "<!-- cerudew { layer_4 } -->",
    "<!-- cerudew { layer_5 } -->",
    "<!-- cerudew { layer_6 } -->",
    "<!-- cerudew { layer_7 } -->",
    "<!-- cerudew { layer_8 } -->",
    "<!-- cerudew { layer_9 } -->",
    "<!-- cerudew { layer_10 } -->",
    "<!-- cerudew { layer_11 } -->",
    "<!-- cerudew { layer_12 } -->",
    "<!-- cerudew { layer_13 } -->",
    "<!-- cerudew { layer_14 } -->",
    "<!-- cerudew { layer_15 } -->",
    "<!-- cerudew { layer_16 } -->",
    "sixteen layers",
    "<!-- cerudew } -->",
    "<!-- cerudew } -->",
    "<!-- cerudew } -->",
    "<!-- cerudew } -->",
    "<!-- cerudew } -->",
    "<!-- cerudew } -->",
    "<!-- cerudew } -->",
    "<!-- cerudew } -->",
    "<!-- cerudew } -->",
    "<!-- cerudew } -->",
    "<!-- cerudew } -->",
    "<!-- cerudew } -->",
    "<!-- cerudew } -->",
    "<!-- cerudew } -->",
    "<!-- cerudew } -->",
    "<!-- cerudew } -->",
  ].join("\n"));
  const nestedLine = getLine(document, 17);

  assert.deepEqual(nestedLine.rails.map((rail) => rail.paletteKey), [
    "tone-0",
    "tone-1",
    "tone-2",
    "tone-3",
    "tone-4",
    "tone-5",
    "tone-6",
    "tone-7",
    "tone-8",
    "tone-9",
    "tone-10",
    "tone-11",
    "tone-12",
    "tone-13",
    "tone-14",
    "tone-15",
  ]);
});

test("defined scope uses display name and color key", () => {
  const document = collectCerudewScopeDisplayLines([
    "<!-- cerudew { define:\"hero\" layout:row } -->",
    "defined",
    "<!-- cerudew } -->",
  ].join("\n"));
  const contentLine = getLine(document, 2);

  assert.equal(contentLine.rails[0].displayName, "hero");
  assert.equal(contentLine.rails[0].colorKey, "hero");
  assert.equal(contentLine.rails[0].paletteKey, "tone-0");
});

test("fenced markers outside scope are ignored", () => {
  const document = collectCerudewScopeDisplayLines([
    "```markdown",
    "<!-- cerudew { table } -->",
    "ignored",
    "<!-- cerudew } -->",
    "```",
    "outside",
  ].join("\n"));

  assert.equal(document.lines.length, 0);
});

test("fenced markers inside scope preserve parent", () => {
  const document = collectCerudewScopeDisplayLines([
    "<!-- c { hero } -->",
    "```markdown",
    "<!-- cerudew { table } -->",
    "ignored marker, visible parent scope",
    "<!-- cerudew } -->",
    "```",
    "<!-- } -->",
  ].join("\n"));
  const fencedContentLine = getLine(document, 4);

  assert.equal(fencedContentLine.rails.length, 1);
  assert.equal(fencedContentLine.rails[0].displayName, "hero");
});

test("single-line scope has single shape", () => {
  const document = collectCerudewScopeDisplayLines("<!-- c { table } --> <!-- } -->");
  const singleLine = getLine(document, 1);

  assert.equal(singleLine.rails[0].shape, "single");
  assert.equal(document.scopes[0].startLineNumber, 1);
  assert.equal(document.scopes[0].endLineNumber, 1);
});

test("compact scope syntax is recognized", () => {
  const document = collectCerudewScopeDisplayLines([
    "<!--c{ quick_scope color:red -->",
    "quick",
    "<!--c}-->",
  ].join("\n"));
  const contentLine = getLine(document, 2);

  assert.equal(contentLine.rails.length, 1);
  assert.equal(contentLine.rails[0].displayName, "quick_scope");
  assert.equal(contentLine.rails[0].paletteKey, "tone-0");
});

test("plain text scope markers are ignored", () => {
  const document = collectCerudewScopeDisplayLines([
    "c{ quick_scope color:red",
    "quick",
    "c}",
  ].join("\n"));

  assert.equal(document.lines.length, 0);
});
