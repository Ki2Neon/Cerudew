import { parseCerudewBody, parseCerudewParamTokens, visibleCerudewBody, type CerudewParamToken } from "../../../domain/cerudewScopeSyntax";
import { findCerudewParamSpec } from "../schema/cerudewParamSpecs";

export type ParsedCerudewToken = CerudewParamToken;

export function splitCerudewDirectiveTokens(directiveText: string): readonly string[] {
  return parseCerudewBody(directiveText).nodes
    .filter(node => node.parent === undefined)
    .map(node => directiveText.slice(node.nameStart, node.end));
}

export function parseCerudewDirectiveFragment(directiveText: string, rangeStart = 0) {
  const tokens = parseCerudewParamTokens(directiveText, rangeStart);
  const usedParamNames = new Set<string>();
  let hasPageParam = false;
  let hasTocParam = false;
  for (const token of tokens) {
    const spec = findCerudewParamSpec(token.name);
    usedParamNames.add(spec?.name ?? token.name);
    hasPageParam ||= spec?.group === "page";
    hasTocParam ||= spec?.group === "toc";
  }
  return {
    tokens, usedParamNames, hasPageParam, hasTocParam,
    hasScopeOpen: visibleCerudewBody(directiveText).trimStart().startsWith("{"),
  };
}

export type ParsedCerudewDirectiveFragment = ReturnType<typeof parseCerudewDirectiveFragment>;
