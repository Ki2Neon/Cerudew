import { collectCerudewDirectiveOccurrences, parseCerudewParamTokens, type CerudewDirectiveOccurrence, type CerudewParamToken } from "../../../domain/cerudewScopeSyntax";

export function collectCerudewDefinitions(markdown: string): readonly string[] {
  return collectCerudewDefinitionsFromOccurrences(collectCerudewDirectiveOccurrences(markdown));
}

export function collectCerudewDefinitionsFromOccurrences(
  occurrences: readonly CerudewDirectiveOccurrence[],
): readonly string[] {
  const definitions = new Set<string>();
  for (const occurrence of occurrences) {
    const name = cerudewDefinitionName(occurrence);
    if (name !== null) definitions.add(name);
  }
  return [...definitions].sort((left, right) => left.localeCompare(right, "ja-JP"));
}

export function cerudewDefinitionName(
  occurrence: CerudewDirectiveOccurrence,
  tokens?: readonly CerudewParamToken[],
): string | null {
  if (!occurrence.executable || !occurrence.closed || occurrence.placement !== "definition") {
    return null;
  }
  let defined: string | null = null;
  for (const token of tokens ?? parseCerudewParamTokens(occurrence.directiveText)) {
    if (token.name === "define") defined = normalizeCerudewDefinitionName(token.value) ?? defined;
  }
  return defined;
}

export function normalizeCerudewDefinitionName(value: string): string | null {
  const match = /^(?:"([\w-]+)"|'([\w-]+)'|([\w-]+))$/u.exec(value.trim());
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? null;
}
