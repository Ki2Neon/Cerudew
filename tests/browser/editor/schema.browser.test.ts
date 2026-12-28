import { beforeAll, expect, test } from "vitest";
import {
  findCerudewParamSpec, isValidCerudewValue, CERUDEW_PARAM_SCHEMA, CERUDEW_PARAM_SPECS, matchesCerudewSchema,
} from "../../../src/features/cerudew-completion/schema/cerudewParamSpecs";
import { coreValueValidator } from "../../../src/features/cerudew-completion/schema/cerudewValueValidator";
import { validateCerudewDocument } from "../../../src/features/cerudew-completion/core/validateCerudewDirective";
import { initializeCerudewWeb } from "../../../src/wasm/cerudewWeb";
import corpus from "../../fixtures/cerudew-values.json";

beforeAll(async () => { await initializeCerudewWeb(); });

test("WASM checks the same grammar as Node diagnostics for every public example", () => {
  expect(coreValueValidator).toBeTypeOf("function");
  for (const spec of CERUDEW_PARAM_SPECS) {
    for (const example of spec.examples ?? []) {
      expect(validateCerudewDocument(example), example).toEqual([]);
    }
    for (const candidate of [...(spec.values ?? []), spec.defaultValue]) {
      if (candidate === undefined) continue;
      expect(isValidCerudewValue(spec, candidate), spec.name + ":" + candidate).toBe(true);
    }
  }
});

test("the renderer's native value parsers and schema check the same field boundaries", () => {
  for (const [key, valid, invalid] of corpus as [string, string[], string[]][]) {
    const spec = findCerudewParamSpec(key);
    if (!spec) throw new Error("Missing spec " + key);
    for (const value of [...valid, ...invalid]) {
      const description = key + ":" + value;
      const accepted = valid.includes(value);
      expect(coreValueValidator?.(key, value), description).toBe(accepted);
      expect(matchesCerudewSchema(spec, value), description).toBe(accepted);
    }
  }
});

test("the 148 CSS colors, transparent and currentColor work in both validators", () => {
  const spec = findCerudewParamSpec("color");
  if (!spec) throw new Error("Missing color spec");
  expect(new Set(CERUDEW_PARAM_SCHEMA.colorNames).size).toBe(150);
  for (const name of CERUDEW_PARAM_SCHEMA.colorNames) {
    expect(coreValueValidator?.(spec.name, name), name).toBe(true);
    expect(matchesCerudewSchema(spec, name), name).toBe(true);
  }
});
