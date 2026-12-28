// Exercise exactly the parser used in the editor, including the UTF-16 wire format.
import { readFileSync } from "node:fs";
import { bindCerudewParser } from "../../src/domain/cerudewScopeSyntax.ts";
import { bindFuzzyScores } from "../../src/domain/fuzzySearch.ts";
import { bindCerudewRatioWarnings } from "../../src/features/cerudew-completion/schema/cerudewValueValidator.ts";
import { fuzzy_scores, initSync, cerudew_parse_directive_json, WebCerudewFormat } from "../../src/wasm/pkg/cerudew_web.js";

initSync({ module: readFileSync(new URL("../../src/wasm/pkg/cerudew_web_bg.wasm", import.meta.url)) });
export function editColorLiterals(source) {
  const index = new WebCerudewFormat(source);
  try {
    return JSON.parse(index.edit_colors_json()).map(([from, to]) => source.slice(from, to));
  } finally {
    index.free();
  }
}

bindFuzzyScores(fuzzy_scores);
function queryDocument(markdown, request) {
  const index = new WebCerudewFormat(markdown);
  try {
    return index.query(request);
  } finally {
    index.free();
  }
}
bindCerudewParser(cerudew_parse_directive_json, queryDocument);
bindCerudewRatioWarnings(queryDocument);
