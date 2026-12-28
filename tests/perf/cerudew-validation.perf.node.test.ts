import { describe, expect, test } from "vitest";

import { validateCerudewDocument } from "../../src/features/cerudew-completion/core/validateCerudewDirective";
import { elapsedMilliseconds, reportPerformance } from "./support/report";

function validationDocument(pageCount: number): string {
  const page = [
    "# Page",
    "ordinary prose ".repeat(250),
    ...Array.from({ length: 5 }, () => "<!-- c use:hero -->\nordinary prose ".repeat(10)),
  ].join("\n");
  return ["<!-- c define:hero -->", ...Array.from({ length: pageCount }, () => page)].join("\n");
}

describe("Cerudew validation performance (Node)", () => {
  test.each([50, 100, 200])("%i pages", (pageCount) => {
    const source = validationDocument(pageCount);
    const startedAt = performance.now();
    const warnings = validateCerudewDocument(source);
    const durationMs = elapsedMilliseconds(startedAt);
    expect(warnings).toEqual([]);
    reportPerformance("cerudew-validation", "node", {
      pageCount,
      sourceLengthUtf16: source.length,
      durationMs,
    });
  });
});
