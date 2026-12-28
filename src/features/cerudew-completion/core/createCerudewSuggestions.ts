import { scoreCandidates } from "../../../domain/fuzzySearch";
import { parseCerudewParamTokens } from "../../../domain/cerudewScopeSyntax";
import { parameterExample } from "../../help/referenceExamples";
import type { HelpLanguage } from "../../help/types";
import { completionSections, completionTerms, localizedPrefix, parameterText, snippetText } from "../schema/completionLocale";
import { findCerudewParamSpec, isCerudewGroup, isValidCerudewValue, CERUDEW_PARAM_SPECS } from "../schema/cerudewParamSpecs";
import { CERUDEW_SNIPPET_SPECS } from "../schema/cerudewSnippetSpecs";
import {
  CERUDEW_BOOLEAN_VALUE_PRESETS,
  CERUDEW_COLOR_VALUE_PRESETS,
  CERUDEW_LENGTH_VALUE_PRESETS,
  CERUDEW_PAGE_LENGTH_VALUE_PRESETS,
  CERUDEW_SIZE_VALUE_PRESETS,
  cerudewFontSizePresets,
} from "../schema/cerudewValuePresets";
import { applicableParam, resolveCerudewSpec } from "./cerudewBindings";
import { detectCerudewCompletionContext } from "./detectCerudewCompletionContext";
import {
  type CerudewCompletionContext,
  type CerudewCompletionItem,
  type CerudewCompletionResult,
  type CerudewCompletionSection,
  type CerudewParamContext,
  type CerudewPathCompletionEntry,
  type CerudewParamSpec,
} from "./types";

export function createCerudewSuggestions(input: {
  readonly markdown: string;
  readonly cursorOffset: number;
  readonly explicit?: boolean;
  readonly language?: HelpLanguage;
  readonly fontFamilies?: readonly string[];
  readonly pathCompletions?: readonly CerudewPathCompletionEntry[];
}): CerudewCompletionResult {
  const language = input.language ?? "ja";
  const context = detectCerudewCompletionContext(input);

  if (!context.active || context.mode === "unknown") {
    return { context, items: [] };
  }

  if (context.mode === "style-use") {
    return {
      context,
      items: createStyleUseSuggestions(context, language),
    };
  }

  if (context.mode === "parameter-value" || context.mode === "style-define") {
    return {
      context,
      items: createValueSuggestions(context, input.fontFamilies ?? [], input.pathCompletions ?? [], language),
    };
  }

  const prefix = context.paramPrefix ?? "";
  const search = localizedPrefix(context.directiveText, prefix, language);
  const query = search === prefix ? context : {
    ...context,
    paramPrefix: search,
    replaceRange: { ...context.replaceRange, start: context.replaceRange.start - (search.length - prefix.length) },
  };
  const items = [
    ...createParamNameSuggestions(query, language),
    ...createSnippetSuggestions(query, language),
  ].sort(compareCompletionItems);
  return {
    context: query,
    items: context.directiveText === ""
      ? items.map(item => ({ ...item, insertText: " " + item.insertText,
        cursorOffset: item.cursorOffset === undefined ? undefined : item.cursorOffset + 1 }))
      : items,
  };
}

function createParamNameSuggestions(context: CerudewCompletionContext, language: HelpLanguage): CerudewCompletionItem[] {
  const prefix = (context.paramPrefix ?? "").toLowerCase();
  const parent = context.group ? context.group + "_" : "";
  const existingAlias = context.existingValue && !parent && findCerudewParamSpec(prefix)?.aliases?.includes(prefix);
  const aliases = new Map<string, string[]>();
  if (!parent && prefix) {
    for (const spec of CERUDEW_PARAM_SPECS) {
      for (const alias of spec.aliases ?? []) {
        if (existingAlias && alias !== prefix) continue;
        const target = resolveCerudewSpec(alias, context.contexts)?.name ?? spec.name;
        aliases.set(target, [...(aliases.get(target) ?? []), alias]);
      }
    }
  }
  const available = CERUDEW_PARAM_SPECS.filter(spec => spec.name.startsWith(parent)
    && applicableParam(spec, context.contexts)
    && (!context.usedParamNames.has(spec.name) || spec.allowMultiple));
  const items: CerudewCompletionItem[] = [];
  const ranked = scoreCandidates(prefix, available, spec => {
    const alternate = aliases.get(spec.name) ?? [];
    if (existingAlias) return alternate;
    const { label } = parameterText(spec, language);
    const names = [spec.name, label, ...alternate];
    if (parent) names.push(spec.name.slice(parent.length));
    if (label.includes(" ")) names.push(label.replace(/ /gu, ""));
    if (label !== spec.label) names.push(spec.label);
    return names;
  });
  for (const { value: spec, rank } of ranked) {
    if (context.existingGroup && !isCerudewGroup(spec.name)) continue;
    if (!rank && !context.explicit) continue;
    const local = spec.name.slice(parent.length);
    const text = parameterText(spec, language);
    const section = sectionForSpec(spec, context);
    const priority = scoreParamSpec(spec, section) + rank * 1000;
    const suffix = context.existingValue ? "" : (spec.insertText ?? spec.name + ":").slice(spec.name.length);
    items.push({
      label: local, insertText: local + suffix,
      description: formatDescription(text.description, language === "ja" ? spec.examples : [parameterExample(spec, false).code]),
      detail: text.label + " · " + spec.name,
      kind: "parameter", priority, section, sortText: sortTextForScore(priority, local),
    });
  }
  if (!context.existingValue) {
    const groups = new Map<string, CerudewParamSpec>();
    for (const spec of available) {
      for (let count = (context.group?.split("_").length ?? 0) + 1; count < spec.path.length; count++) {
        const key = spec.path.slice(0, count).join("_");
        if (!groups.has(key)) groups.set(key, spec);
      }
    }
    const rankedGroups = scoreCandidates(prefix, [...groups], ([key]) => parent ? [key.slice(parent.length), key] : [key]);
    for (const { value: [key, spec], rank } of rankedGroups) {
      const local = key.slice(parent.length);
      if (!rank && !context.explicit) continue;
      const section = sectionForSpec(spec, context);
      const priority = rank * 1000 + (local.includes("_") ? 20 : 100);
      const label = local + "()";
      items.push({
        label, insertText: context.existingGroup ? local : label,
        cursorOffset: context.existingGroup ? undefined : local.length + 1,
        detail: completionTerms.group[language] + " · " + key,
        description: available.filter(x => x.name.startsWith(key + "_") || x.aliases?.includes(key + "_" + x.name))
          .map(x => parameterText(x, language).label).join(language === "ja" || language === "zh" ? "、" : ", "),
        kind: "group", priority, section, sortText: sortTextForScore(priority, label),
      });
    }
  }
  return items;
}

export function isCerudewFontFamilyParamName(name: string): boolean {
  return findCerudewParamSpec(name)?.control === "font";
}

export function isCerudewPathParamName(name: string): boolean {
  return findCerudewParamSpec(name)?.control === "path";
}

function createValueSuggestions(
  context: CerudewCompletionContext,
  fontFamilies: readonly string[],
  pathCompletions: readonly CerudewPathCompletionEntry[],
  language: HelpLanguage,
): readonly CerudewCompletionItem[] {
  const paramName = context.currentParamName ?? "";
  const spec = resolveCerudewSpec(paramName, context.contexts);

  if (!spec || !applicableParam(spec, context.contexts)) {
    return [];
  }

  if (isCerudewFontFamilyParamName(spec.name)) {
    return createFontFamilyValueSuggestions(context, spec, fontFamilies, language);
  }

  if (isCerudewPathParamName(spec.name)) {
    return createPathValueSuggestions(context, spec, pathCompletions, language);
  }

  const values = valuesForParamSpec(spec, context);
  const text = parameterText(spec, language);
  return rankedValues(values, context)
    .map((value, index) => ({
      label: value,
      insertText: withOptionalTrailingSpace(quoted(value, context), context),
      description: text.description,
      detail: text.label + " · " + spec.name,
      kind: "value",
      section: sectionForSpec(spec, context),
      priority: (spec.priority ?? 0) - index,
      sortText: `${String(index).padStart(3, "0")}-${value}`,
    }));
}

function quoted(value: string, context: CerudewCompletionContext): string {
  return context.quote ? context.quote + value + context.quote : value;
}

function rankedValues(values: readonly string[], context: CerudewCompletionContext) {
  const prefix = (context.currentValuePrefix ?? "").replace(/^["']|["']$/gu, "");
  const matched = scoreCandidates(prefix, values, value => {
    if (value === "horizontal") return [value, "landscape"];
    if (value === "vertical") return [value, "portrait"];
    return [value];
  });
  const showAll = context.explicit || !matched.some(entry => entry.rank);
  return matched.filter(entry => showAll || entry.rank)
    .sort((a, b) => b.rank - a.rank)
    .map(entry => entry.value);
}

function createPathValueSuggestions(
  context: CerudewCompletionContext,
  spec: CerudewParamSpec,
  pathCompletions: readonly CerudewPathCompletionEntry[],
  language: HelpLanguage,
): readonly CerudewCompletionItem[] {
  const text = parameterText(spec, language);
  return pathCompletions.map((pathCompletion, index) => {
    const path = context.quote && !pathCompletion.relativePath.includes(context.quote)
      ? quoted(pathCompletion.relativePath, context) : pathCompletion.insertText;
    const insertText = pathCompletion.entryKind === "directory"
      ? pathCompletion.insertText
      : withOptionalTrailingSpace(path, context);

    return {
      label: pathCompletion.label,
      insertText,
      description: text.description + "\n" + pathCompletion.relativePath,
      detail: pathCompletion.entryKind === "directory" ? completionTerms.directory[language] : spec.name,
      kind: "path",
      pathEntryKind: pathCompletion.entryKind,
      section: sectionForSpec(spec, context),
      priority: (spec.priority ?? 0) - index,
      sortText: `${String(index).padStart(3, "0")}-${pathCompletion.label}`,
    };
  });
}

function createFontFamilyValueSuggestions(
  context: CerudewCompletionContext,
  spec: CerudewParamSpec,
  fontFamilies: readonly string[],
  language: HelpLanguage,
): readonly CerudewCompletionItem[] {
  const text = parameterText(spec, language);
  return rankedValues(fontFamilies, context)
    .map((fontFamily, index) => {
      const insertText = context.quote && !fontFamily.includes(context.quote)
        ? quoted(fontFamily, context) : quoteCerudewFontFamilyValue(fontFamily);

      return {
        label: fontFamily,
        insertText: withOptionalTrailingSpace(insertText, context),
        description: text.description + "\n" + fontFamily,
        detail: completionTerms.font[language],
        kind: "value",
        section: sectionForSpec(spec, context),
        priority: (spec.priority ?? 0) - index,
        sortText: `${String(index).padStart(3, "0")}-${fontFamily}`,
      };
    });
}

function createSnippetSuggestions(context: CerudewCompletionContext, language: HelpLanguage): readonly CerudewCompletionItem[] {
  const prefix = context.paramPrefix ?? "";
  if (context.existingGroup || context.existingValue || context.group) return [];
  const items: CerudewCompletionItem[] = [];
  const ranked = scoreCandidates(prefix, CERUDEW_SNIPPET_SPECS, spec =>
    [spec.label, snippetText(spec, language).label, spec.filterText ?? ""]);
  for (const { value: spec, rank } of ranked) {
    if (!rank) continue;
    const text = snippetText(spec, language);
    const { contexts, usedParamNames } = context;
    let insertText = spec.insertText.replace("タイトル", completionTerms.title[language]);
    let section: CerudewCompletionSection = "snippet";
    const example = insertText.replace(/\$\{\d+:([^}]*)\}/gu, "$1");
    const keys = parseCerudewParamTokens(example).map(token => token.name);
    if (keys.some(key => usedParamNames.has(key))) continue;
    if (insertText.startsWith("{")) {
      if (contexts.includes("scope")) {
        insertText = insertText.slice(1).trimStart();
      } else if (contexts.includes("single") && !contexts.includes("inline") && usedParamNames.size === 0
        && /^\s*(?:-->)?\s*$/u.test(context.suffixAfterCursor)) {
        // Reuse the existing comment terminator on the new closing line.
        insertText += " -->\n${99}\n<!-- cerudew }" + (context.suffixAfterCursor.includes("-->") ? "" : " -->");
      } else continue;
      section = spec.contexts.includes("page") ? "page" : "scope";
    } else if (keys.includes("toc")) {
      if (!contexts.includes("single") || contexts.includes("inline")) continue;
      section = "toc";
    } else if (keys.includes("use")) {
      const [defaultName] = context.definitions ?? [];
      if (defaultName === undefined) continue;
      insertText = insertText.replace("style_name", defaultName);
      section = "style";
    } else {
      const placement: readonly CerudewParamContext[] = ["single", "inline", "definition", "scope", "page"];
      const targets = spec.contexts.filter(x => !placement.includes(x));
      if (targets.length && !targets.some(x => contexts.includes(x)) && !spec.contexts.includes("scope")) continue;
      const params = keys.map(key => resolveCerudewSpec(key, contexts));
      if (params.some(param => !param || !applicableParam(param, contexts))) continue;
      if (params[0]) section = sectionForSpec(params[0], context);
    }
    const priority = (prefix ? rank * 1000 : 0) + (spec.priority ?? 0);
    items.push({
      label: spec.label,
      displayLabel: text.label,
      insertText,
      description: formatDescription(text.description, spec.examples),
      detail: completionSections[section][language],
      kind: "snippet",
      priority,
      section,
      snippet: true,
      sortText: sortTextForScore(priority, spec.label),
    });
  }
  return items;
}

function createStyleUseSuggestions(context: CerudewCompletionContext, language: HelpLanguage): readonly CerudewCompletionItem[] {
  return rankedValues(context.definitions ?? [], context)
    .map((name, index) => ({
      label: name,
      insertText: withOptionalTrailingSpace(quoted(name, context), context),
      description: completionTerms.use[language] + " · " + name,
      detail: completionSections.style[language],
      kind: "style",
      section: "style",
      priority: 100 - index,
      sortText: `${String(index).padStart(3, "0")}-${name}`,
    }));
}

function quoteCerudewFontFamilyValue(value: string): string {
  return `"${value.replace(/["\\]/gu, "")}"`;
}

function valuesForParamSpec(spec: CerudewParamSpec, context: CerudewCompletionContext): readonly string[] {
  const values = new Set(spec.type === "ratio" && context.component ? ["1", "2", "3", "80px", "36pt"] : spec.values);
  if (spec.type === "ratio") {
    const amount = /^["']?(\d+(?:\.\d+)?|\.\d+)/u.exec(context.currentValuePrefix ?? "")?.[1];
    if (amount) spec.units.forEach(unit => values.add(amount + unit));
  } else if (spec.type === "boolean") {
    CERUDEW_BOOLEAN_VALUE_PRESETS.forEach(value => values.add(value));
  } else if (spec.type === "color") {
    CERUDEW_COLOR_VALUE_PRESETS.forEach(value => values.add(value));
  } else if (spec.name.endsWith("font_size")) {
    cerudewFontSizePresets(spec.name).forEach(value => values.add(value));
  } else if (spec.type === "length") {
    if (spec.rule === "margin" || spec.rule === "marginSide") values.add("auto");
    const presets = spec.name === "width" || spec.name === "height"
      ? CERUDEW_SIZE_VALUE_PRESETS
      : spec.group === "page" ? CERUDEW_PAGE_LENGTH_VALUE_PRESETS : CERUDEW_LENGTH_VALUE_PRESETS;
    presets.forEach(value => values.add(value));
  }
  return [...values].filter(value => isValidCerudewValue(spec, value));
}

function scoreParamSpec(spec: CerudewParamSpec, section: CerudewCompletionSection): number {
  const targetBoost = ["model", "video", "mermaid", "table", "heading", "image"].includes(section) ? 200 : 0;
  return targetBoost + (spec.priority ?? 0);
}

function sortTextForScore(score: number, label: string): string {
  const inverseScore = Math.max(0, 9_999_999 - score);

  return `${String(inverseScore).padStart(7, "0")}-${label}`;
}

function compareCompletionItems(left: CerudewCompletionItem, right: CerudewCompletionItem): number {
  const priorityDelta = (right.priority ?? 0) - (left.priority ?? 0);

  if (priorityDelta !== 0) {
    return priorityDelta;
  }

  return left.label.localeCompare(right.label, "ja-JP");
}

function withOptionalTrailingSpace(value: string, context: CerudewCompletionContext): string {
  return context.component || /^[\s)}(]|^-->/u.test(context.suffixAfterCursor)
    ? value
    : `${value} `;
}

function sectionForSpec(spec: CerudewParamSpec, context: CerudewCompletionContext): CerudewCompletionSection {
  if (spec.name === "ratio" && context.contexts.includes("table")) return "table";
  if (spec.group === "layout") return "scope";
  if (spec.group !== "paragraph") return spec.group;
  if (context.contexts.includes("image")) return "image";
  if (context.contexts.includes("plantuml")) return "plantuml";
  return "general";
}

function formatDescription(description: string, examples: readonly string[] | undefined): string {
  if (examples === undefined || examples.length === 0) {
    return description;
  }

  return `${description}\n\n${examples.join("\n")}`;
}
