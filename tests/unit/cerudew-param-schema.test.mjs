import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import { generateReference } from "../../tools/generate-cerudew-reference.mjs";
import {
  CERUDEW_PARAM_SCHEMA,
  CERUDEW_PARAM_GROUPS,
  CERUDEW_PARAM_SPECS,
  canonicalCerudewValue,
  findCerudewParamSpec,
  isCerudewGroup,
  isValidCerudewValue,
} from "../../src/features/cerudew-completion/schema/cerudewParamSpecs.ts";

test("reference covers every public key, including its actual contexts and defaults", () => {
  const reference = readFileSync(new URL("../../Manual/cerudew-parameter-reference.md", import.meta.url), "utf8")
    .replace(/\r\n/gu, "\n");
  assert.equal(generateReference(reference, CERUDEW_PARAM_SCHEMA), reference,
    "Run node tools/generate-cerudew-reference.mjs");
  assert.ok(reference.includes("`page_heading_font_family`<br>`page(heading(font(family:値)))`"));
  assert.ok(reference.includes("`3d_camera_position`<br>`3d(camera(position:値))`"));
  assert.ok(reference.includes("`font_weight`<br>`font(weight:値)`"));
});

test("all spellings have a single owner, allowed defaults and valid presets", () => {
  const spellings = new Set();
  for (const spec of CERUDEW_PARAM_SPECS) {
    for (const key of [spec.name, ...spec.aliases]) {
      assert.ok(!spellings.has(key), key);
      spellings.add(key);
      assert.equal(findCerudewParamSpec(key), spec);
    }
    assert.ok(spec.label && spec.group && spec.control && spec.rule && spec.effects.length && spec.contexts.length, spec.name);
    for (const value of [...(spec.values ?? []), spec.defaultValue].filter(value => value !== undefined)) {
      assert.ok(isValidCerudewValue(spec, value), spec.name + ":" + value);
    }
    if (spec.control === "select" || spec.control === "toggle") {
      assert.ok(spec.values.length > 1, spec.name);
    }
  }
});

test("groups cover only canonical paths", () => {
  const prefixes = new Set();
  for (const spec of CERUDEW_PARAM_SPECS) {
    assert.deepEqual(spec.path, spec.name.split("_"));
    for (let depth = 1; depth < spec.path.length; depth += 1) {
      const name = spec.path.slice(0, depth).join("_");
      assert.ok(isCerudewGroup(name), name);
      prefixes.add(name);
    }
  }
  assert.deepEqual(findCerudewParamSpec("ratio").aliases, []);
  for (const key of ["page_header_left", "page_footer", "page_number", "page_number_format", "page_number_visible"]) {
    assert.ok(!findCerudewParamSpec(key), key);
  }
  assert.equal(findCerudewParamSpec("layout").name, "layout");
  assert.ok(isCerudewGroup("layout"));
  assert.deepEqual(CERUDEW_PARAM_GROUPS, [...prefixes].sort());
  for (const name of ["3d", "3d_camera", "page_number", "mermaid_gantt_section_font"]) {
    assert.ok(isCerudewGroup(name), name);
  }
  for (const name of ["page_margin", "table_cell_padding", "3d_convert", "toc"]) {
    assert.equal(findCerudewParamSpec(name).name, name);
    assert.ok(isCerudewGroup(name), name);
  }
  for (const name of ["", "page_", "page_number_font_size", "background", "w", "model", "3"]) {
    assert.ok(!isCerudewGroup(name), name);
  }
});

test("schema constraints distinguish open sets from enumerations", () => {
  assert.equal(canonicalCerudewValue("orientation", "landscape"), "horizontal");
  assert.equal(canonicalCerudewValue("page_orientation", '"portrait"'), "vertical");
  assert.equal(canonicalCerudewValue("layout", '"col"'), "column");
  const cases = JSON.parse(readFileSync(new URL("../fixtures/cerudew-values.json", import.meta.url), "utf8"));
  for (const [name, accepted, rejected] of cases) {
    const spec = findCerudewParamSpec(name);
    for (const value of accepted) assert.ok(isValidCerudewValue(spec, value), name + ":" + value);
    for (const value of rejected) assert.ok(!isValidCerudewValue(spec, value), name + ":" + value);
  }
});
