import { collectCerudewDirectiveOccurrences, isCerudewParserReady, parseCerudewBody, parseCerudewParamTokens, visibleCerudewBody, type CerudewDirectiveOccurrence, type CerudewParamToken } from "../../../domain/cerudewScopeSyntax";
import { isCerudewGroup, layoutLocalKeys, isValidCerudewValue, CERUDEW_PARAM_SPECS } from "../schema/cerudewParamSpecs";
import { coreRatioWarnings } from "../schema/cerudewValueValidator";
import { cerudewDefinitionName, normalizeCerudewDefinitionName } from "./collectCerudewDefinitions";
import { applicableParam, bindCerudewDirectives, resolveCerudewSpec } from "./cerudewBindings";
import { type CerudewParamContext, type CerudewValidationWarning } from "./types";

const unsupportedParams = new Set(["3d_shadow", "3d_poster", "block_align", "block_valign", "layout_ratio", "table_ratio", "object_position", "pos"]);

export function validateCerudewDirective(input: {
  readonly directiveText: string;
  readonly rangeStart: number;
}): readonly CerudewValidationWarning[] {
  const tokens = parseCerudewParamTokens(input.directiveText, input.rangeStart);
  const definition = !visibleCerudewBody(input.directiveText).trimStart().startsWith("{") && tokens.some(token => token.name === "define");
  return [...structuralWarnings(input), ...validateTokens(tokens, new Set(), definition ? ["definition"] : undefined)]
    .sort(compareWarnings);
}

function structuralWarnings({ directiveText, rangeStart }: Pick<CerudewDirectiveOccurrence, "directiveText" | "rangeStart">) {
  const body = parseCerudewBody(directiveText);
  const warnings: CerudewValidationWarning[] = [];
  for (const { start, end, message } of body.errors) {
    warnings.push({ message, range: { start: rangeStart + start, end: rangeStart + end } });
  }
  for (const node of body.nodes) {
    if (node.open === undefined || isCerudewGroup(node.key)) continue;
    warnings.push({
      message: `Unknown cerudew group: ${node.key}`,
      range: { start: rangeStart + node.nameStart, end: rangeStart + node.nameEnd },
    });
  }
  return warnings;
}

export function validateCerudewDocument(markdown: string): readonly CerudewValidationWarning[] {
  if (!isCerudewParserReady()) return [];
  const warnings: CerudewValidationWarning[] = [];
  const definitions = new Set<string>();
  const occurrences = collectCerudewDirectiveOccurrences(markdown);
  const bindings = bindCerudewDirectives(occurrences);
  const seen = new Set<string>();
  let previousGroup: number | undefined;

  for (const { delimiter } of occurrences) {
    if (!delimiter || delimiter.partner !== undefined) continue;
    const { from, opening } = delimiter;
    warnings.push({
      message: opening ? "Missing cerudew scope close comment" : "Unexpected cerudew scope close comment",
      range: { start: from, end: from + 1 },
    });
  }
  for (const { occurrence, tokens, contexts, layoutOpening } of bindings) {
    if (!occurrence.closed) {
      warnings.push({ message: "Unclosed cerudew comment", range: occurrence.markerRange });
      continue;
    }
    if (occurrence.group !== previousGroup) seen.clear();
    else if (layoutOpening) for (const key of layoutLocalKeys) seen.delete(key);
    previousGroup = occurrence.group;
    warnings.push(...structuralWarnings(occurrence));
    if (occurrence.placement === "close") continue;
    warnings.push(...validateTokens(tokens, seen, contexts, definitions));
    // Forward references are not visible, even in the definition's own declaration.
    const name = cerudewDefinitionName(occurrence, tokens);
    if (name !== null) definitions.add(name);
  }
  if (coreRatioWarnings && markdown.includes("ratio:") && bindings.some(({ tokens, contexts }) =>
    tokens.some(token => resolveCerudewSpec(token.name, contexts)?.name === "ratio"))) {
    for (const { start, end, expected, actual } of coreRatioWarnings(markdown)) {
      warnings.push({
        message: "Ratio count mismatch. Expected " + expected + ", found " + actual + ".",
        range: { start, end },
      });
    }
  }
  return warnings.sort(compareWarnings);
}

function validateTokens(
  tokens: readonly CerudewParamToken[],
  seen: Set<string>,
  contexts?: readonly CerudewParamContext[],
  definitions?: ReadonlySet<string>,
): CerudewValidationWarning[] {
  const warnings: CerudewValidationWarning[] = [];
  for (const token of tokens) {
    const spec = resolveCerudewSpec(token.name, contexts ?? []);
    const range = { start: token.nameStart, end: token.nameEnd };
    if (!spec || (token.nested && spec.name !== token.name)) {
      warnings.push({
        message: unsupportedParams.has(token.name)
          ? `Unsupported parameter: ${token.name}`
          : formatUnknownParamMessage(token.name),
        range,
      });
      continue;
    }
    const valueRange = { start: token.valueStart, end: token.tokenEnd };
    if (token.value === "") {
      warnings.push({ message: `Missing value for ${token.name}`, range });
    } else if (!isValidCerudewValue(spec, token.value)) {
      const help = spec.type === "enum" && spec.values
        ? `Allowed values: ${spec.values.join(", ")}` : spec.constraints;
      warnings.push({
        message: `Invalid value for ${token.name}: ${token.value}${help ? "\n" + help : ""}`,
        range: valueRange,
      });
    } else if (spec.name === "use" && definitions !== undefined) {
      const name = normalizeCerudewDefinitionName(token.value);
      if (name !== null && !definitions.has(name)) {
        warnings.push({ message: `Unknown cerudew style: ${name}`, range: valueRange });
      }
    }
    if (contexts !== undefined && !applicableParam(spec, contexts)) {
      warnings.push({ message: `Parameter not applicable here: ${token.name}`, range });
    }
    const key = spec.name;
    if (seen.has(key) && !spec.allowMultiple) {
      warnings.push({ message: `Duplicate parameter: ${key}`, range });
    }
    seen.add(key);
  }
  return warnings;
}

function formatUnknownParamMessage(name: string): string {
  const suggestion = findClosestParamName(name);

  return suggestion === null
    ? `Unknown parameter: ${name}`
    : `Unknown parameter: ${name}\nDid you mean ${suggestion}?`;
}

function findClosestParamName(name: string): string | null {
  let closestName: string | null = null;
  let closestDistance = Number.POSITIVE_INFINITY;

  for (const spec of CERUDEW_PARAM_SPECS) {
    for (const candidate of [spec.name, ...(spec.aliases ?? [])]) {
      if (Math.abs(name.length - candidate.length) > 2) continue;
      const distance = levenshteinDistance(name, candidate);

      if (distance < closestDistance) {
        closestDistance = distance;
        closestName = spec.name;
      }
    }
  }

  return closestDistance <= 2 ? closestName : null;
}

function levenshteinDistance(left: string, right: string): number {
  const previousRow = Array.from({ length: right.length + 1 }, (_value, index) => index);
  const currentRow = Array.from({ length: right.length + 1 }, () => 0);

  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    currentRow[0] = leftIndex;

    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      currentRow[rightIndex] = Math.min(
        previousRow[rightIndex] + 1,
        currentRow[rightIndex - 1] + 1,
        previousRow[rightIndex - 1] + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1),
      );
    }

    for (let index = 0; index < previousRow.length; index += 1) {
      previousRow[index] = currentRow[index];
    }
  }

  return previousRow[right.length] ?? 0;
}

function compareWarnings(left: CerudewValidationWarning, right: CerudewValidationWarning): number {
  return left.range.start - right.range.start || left.range.end - right.range.end;
}
