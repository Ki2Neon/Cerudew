import assert from "node:assert/strict";
import { test } from "vitest";
import { detectCerudewCompletionContext } from "../../src/features/cerudew-completion/core/detectCerudewCompletionContext.ts";

test("completion context inside open scope with content is text", () => {
  const markdown = "<!--c{ -->基板<!--c}-->";
  const context = detectCerudewCompletionContext({
    markdown,
    cursorOffset: "<!--c{ ".length,
  });
  assert.equal(context.active, true);
  assert.equal(context.contexts.includes("text"), true);
  assert.equal(context.contexts.includes("scope"), false);
});

test("completion context inside an empty scope is scope", () => {
  const markdown = "<!--c{ -->";
  const context = detectCerudewCompletionContext({
    markdown,
    cursorOffset: "<!--c{ ".length,
  });
  assert.equal(context.active, true);
  assert.equal(context.contexts.includes("scope"), true);
});
