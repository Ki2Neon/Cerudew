import { scoreCandidates } from "../../../domain/fuzzySearch";
import type { HelpLanguage } from "../../help/types";
import { parameterText } from "../schema/completionLocale";
import type { CerudewParamSpec } from "./types";

/** Keep the editor's availability partitions and source order on ties.
 * A description-only hit follows matches on keys, aliases and labels. */
export function searchParameters<T extends { spec: CerudewParamSpec; available?: boolean }>(
  options: T[], search: string, language: HelpLanguage,
): T[] {
  const query = search.trim();
  if (!query) return options;
  const ranked = scoreCandidates(query, options, ({ spec }) => [
    spec.name, parameterText(spec, language).label, ...(spec.aliases ?? []),
  ]);
  const descriptions = scoreCandidates(query, options, ({ spec }) => [parameterText(spec, language).description]);
  return ranked
    .map(({ value, rank }, i) => ({ value, rank, description: rank ? 0 : descriptions[i].rank }))
    .filter(hit => hit.rank || hit.description)
    .sort((a, b) => Number(a.value.available === false) - Number(b.value.available === false)
      || b.rank - a.rank || b.description - a.description)
    .map(hit => hit.value);
}
