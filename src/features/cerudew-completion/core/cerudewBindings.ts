import { parseCerudewParamTokens, type CerudewDirectiveOccurrence, type CerudewParamToken } from "../../../domain/cerudewScopeSyntax";
import { findCerudewParamSpec } from "../schema/cerudewParamSpecs";
import { type CerudewParamContext, type CerudewParamSpec } from "./types";

type CerudewBinding = {
  readonly occurrence: CerudewDirectiveOccurrence;
  readonly layoutOpening: boolean;
  readonly tokens: readonly CerudewParamToken[];
  readonly contexts: readonly CerudewParamContext[];
};

const TARGETS: readonly CerudewParamContext[] = [
  "video", "model", "image", "mermaid", "plantuml", "heading", "table", "toc", "text",
];
/** The parser owns attachments. This projection only maps its targets to
 * the contexts supported by the suggestion and warning schema. */
function contextsFor({ inline, placement, target }: CerudewDirectiveOccurrence): CerudewParamContext[] {
  if (placement === "close") return [];
  if (placement === "scope") return inline ? ["inline", "text"] : ["scope", "page"];
  if (placement === "definition") return ["definition"];
  const contexts: CerudewParamContext[] = inline ? ["inline", "single"] : ["single", "page"];
  if (target) contexts.push(target === "code" ? "text" : target);
  return contexts;
}

export function bindCerudewDirectives(
  occurrences: readonly CerudewDirectiveOccurrence[],
): readonly CerudewBinding[] {
  return occurrences.filter(item => item.executable).map(occurrence => ({
    occurrence,
    tokens: parseCerudewParamTokens(occurrence.directiveText, occurrence.rangeStart),
    contexts: contextsFor(occurrence),
    layoutOpening: occurrence.layoutOpening,
  }));
}

export function applicableParam(
  spec: CerudewParamSpec,
  active: readonly CerudewParamContext[],
): boolean {
  const allowed = spec.contexts;
  if (active.includes("inline")) {
    if (!active.includes("single")) return spec.group !== "dummy" && allowed.includes("inline");
    const target = active.find(context => TARGETS.includes(context));
    return target === undefined ? allowed.includes("inline") : spec.name === "use" || allowed.includes(target);
  }
  if (active.includes("definition")) return allowed.includes("definition") || spec.name === "define";
  if (active.includes("scope")) return allowed.includes("scope");
  if (allowed.includes("page")) return active.includes("page");
  if (!active.includes("single") || !allowed.includes("single")) return false;
  // TOC options may be set before enabling the standalone TOC. They
  // do not change the following Markdown target until toc:true is present.
  if (spec.name === "define" || spec.name === "use" || spec.group === "dummy" || spec.group === "toc") return true;
  const target = active.find(context => TARGETS.includes(context));
  return target === undefined || allowed.includes(target);
}

export function resolveCerudewSpec(name: string, contexts: readonly CerudewParamContext[]) {
  if (contexts.includes("inline") && !contexts.some(c => c === "image" || c === "video" || c === "model")
    && (name === "bg" || name === "background")) {
    return findCerudewParamSpec("text_background");
  }
  return findCerudewParamSpec(name);
}
