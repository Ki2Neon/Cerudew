import {
  insertCompletionText,
  pickedCompletion,
  snippetCompletion,
  startCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  type CompletionSection,
  type CompletionSource,
} from "@codemirror/autocomplete";
import { EditorSelection, type EditorState, type Text } from "@codemirror/state";
import { type EditorView } from "@codemirror/view";
import { markCerudewPair, ratioInputWithDefault } from "../../../adapters/editor/codeMirrorCerudewInput";
import type { GridFormulaCompletion } from "../../../contracts/generated";
import { scoreCandidates } from "../../../domain/fuzzySearch";
import { getUiLanguage, type UiLanguage } from "../../../i18n";
import { functions, gridModule } from "../../table-assist/adapter/grid/api";
import { gridState } from "../../table-assist/adapter/grid/state";
import { createCerudewSuggestions, isCerudewFontFamilyParamName, isCerudewPathParamName } from "../core/createCerudewSuggestions";
import { applicableParam, resolveCerudewSpec } from "../core/cerudewBindings";
import { type CerudewCompletionItem, type CerudewCompletionSection, type CerudewPathCompletionEntry } from "../core/types";
import { paperVariables } from "../../../wasm/cerudewWeb";
import { completionSections, variableHelp } from "../schema/completionLocale";
import { loadLocalFontFamilies } from "./localFontFamilies";

const sectionRanks: Record<CerudewCompletionSection, number> = {
  dummy: 72,
  image: 10, video: 15, model: 18, mermaid: 19, plantuml: 20, heading: 21,
  scope: 30, table: 40, text: 50, toc: 60, page: 65, style: 70, snippet: 80, general: 90,
};
const sections = new Map<string, CompletionSection>();

function sectionFor(key: CerudewCompletionSection, language: UiLanguage): CompletionSection {
  const id = language + "." + key;
  let section = sections.get(id);
  if (!section) {
    section = { name: completionSections[key][language], rank: sectionRanks[key] };
    sections.set(id, section);
  }
  return section;
}

export type CerudewPathCompletionFilter =
  | { readonly kind: "all" }
  | { readonly kind: "extensions"; readonly extensions: readonly string[] };

export type CerudewPathCompletionRequest = {
  readonly filter: CerudewPathCompletionFilter;
  readonly input: string;
  readonly markdownFilePath: string;
};

export type CerudewPathCompletionProvider = (
  request: CerudewPathCompletionRequest,
) => Promise<readonly CerudewPathCompletionEntry[]>;

export type CodeMirrorCerudewCompletionSourceOptions = {
  readonly markdownFilePath?: string | null;
  readonly pathCompletionProvider?: CerudewPathCompletionProvider;
  /** Markdown snippets are only a fallback for an explicit request outside Cerudew. */
  readonly markdownFallback?: CompletionSource;
};

const IMAGE_PATH_COMPLETION_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"] as const;

let source: { readonly doc: Text; readonly markdown: string } | undefined;

/** Caret updates share CodeMirror's immutable buffer and the core directive index. */
export function completionMarkdown(doc: Text): string {
  if (source?.doc !== doc) source = { doc, markdown: doc.toString() };
  return source.markdown;
}

export function variableInput(doc: Text, pos: number) {
  return /\{\{([a-z_]*|\}{1,2})$/iu.exec(doc.sliceString(Math.max(0, pos - 24), pos));
}

/** Formula comments are deliberately excluded from the parameter parser.
 * Use the source table projection so fenced examples and bare '=' stay text. */
export function sourceFormulaAt(state: EditorState, pos: number): GridFormulaCompletion | null {
  const entry = state.field(gridState, false)?.entries.find(e => !e.inline && e.data.from <= pos && pos <= e.data.to);
  if (!entry) return null;
  const { data, shift } = entry;
  const line = state.doc.lineAt(pos).number - state.doc.lineAt(data.from).number;
  if (line === 1) return null; // Markdown alignment row
  const row = data.rows[line > 1 ? line - 1 : line];
  const cell = row?.find(c => c.from + shift <= pos && pos <= c.to + shift);
  if (!cell) return null;
  const start = cell.from + shift;
  const raw = state.sliceDoc(start, cell.to + shift);
  if (!raw.includes("<!--")) return null;
  const result = JSON.parse(gridModule().grid_formula_completion(raw, pos - start)) as GridFormulaCompletion | null;
  return result && { ...result, from: start + result.from, to: start + result.to };
}

function formulaCompletion({ from, to, hasArguments, candidates }: GridFormulaCompletion): CompletionResult | null {
  if (!candidates.length) return null;
  const catalog = functions();
  return {
    from, to, filter: false,
    options: candidates.map<Completion>(index => {
      const { name, args, example } = catalog[index];
      return {
        label: name, type: "function", detail: "(" + args + ")", info: example,
        apply: hasArguments ? name : (view, completion, start, end) => {
          const caret = start + name.length + 1;
          view.dispatch({
            ...insertCompletionText(view.state, name + "()", start, end),
            selection: EditorSelection.cursor(caret),
            effects: markCerudewPair(caret - 1, caret),
            annotations: pickedCompletion.of(completion),
          });
        },
      };
    }),
  };
}

/** Include paired closing braces in the replacement, even when the caret
 * is between them or the user has already typed the entire empty pair. */
function variableCompletion(doc: Text, pos: number, language: UiLanguage): CompletionResult | null {
  const match = variableInput(doc, pos);
  if (!match) return null;
  const from = pos - match[0].length;
  const prefix = match[1].replace(/\}/gu, "");
  const rest = doc.sliceString(pos, pos + 24);
  const suffix = match[1].startsWith("}") ? (match[1] === "}" && rest.startsWith("}") ? "}" : "")
    : /^[a-z_]*\}{1,2}/iu.exec(rest)?.[0] ?? "";
  const names = scoreCandidates(prefix, paperVariables(completionMarkdown(doc), from), name => [name])
    .filter(entry => entry.rank)
    .sort((a, b) => b.rank - a.rank)
    .map(entry => entry.value);
  if (!names.length) return null;
  return {
    from, to: pos + suffix.length, filter: false,
    options: names.map(name => {
      const [title, sample] = variableHelp[name];
      return { label: "{{" + name + "}}", type: "variable", detail: title[language], info: sample };
    }),
  };
}

export function createCodeMirrorCerudewCompletionSource(options: CodeMirrorCerudewCompletionSourceOptions = {}) {
  return async (context: CompletionContext, explicit = context.explicit): Promise<CompletionResult | null> => {
    if (context.aborted) return null;
    const formula = sourceFormulaAt(context.state, context.pos);
    if (formula) return formulaCompletion(formula);
    const { doc } = context.state;
    const input = {
      markdown: completionMarkdown(doc),
      language: getUiLanguage(),
      cursorOffset: context.pos,
      explicit,
    };
    const variable = variableCompletion(doc, context.pos, input.language);
    if (variable) return variable;
    const firstResult = createCerudewSuggestions(input);
    if (!firstResult.context.active) {
      return explicit && context.explicit ? options.markdownFallback?.(context) ?? null : null;
    }
    const { contexts, currentParamName, mode } = firstResult.context;
    if (mode === "parameter-value" && currentParamName) {
      const spec = resolveCerudewSpec(currentParamName, contexts);
      if (!spec || !applicableParam(spec, contexts)) return null;
    }

    // An asynchronous file/font response may only complete the exact token
    // that triggered it. A new keystroke must be able to start a fresh query.
    context.addEventListener("abort", () => {}, { onDocChange: true });
    const fontFamilies = currentParamName !== undefined
      && isCerudewFontFamilyParamName(currentParamName)
      ? await loadLocalFontFamilies()
      : [];
    const pathCompletions = currentParamName !== undefined
      && isCerudewPathParamName(currentParamName)
      && options.markdownFilePath !== null
      && options.markdownFilePath !== undefined
      && options.pathCompletionProvider !== undefined
      ? await options.pathCompletionProvider({
        filter: pathCompletionFilterForParam(currentParamName),
        input: firstResult.context.currentValuePrefix ?? "",
        markdownFilePath: options.markdownFilePath,
      }).catch(() => [])
      : [];
    if (input.language !== getUiLanguage() || context.aborted || (context.view && (context.view.state.doc !== doc
        || !context.view.state.selection.eq(context.state.selection)))) return null;
    const resolvedResult = fontFamilies.length > 0 || pathCompletions.length > 0
      ? createCerudewSuggestions({ ...input, fontFamilies, pathCompletions })
      : firstResult;

    if (!resolvedResult.items.length) {
      return null;
    }

    // CodeMirror sorts sections before options even with filter disabled.
    // Only the unfiltered list can use fixed category headers.
    const grouped = !resolvedResult.context.paramPrefix;
    return {
      from: resolvedResult.context.replaceRange.start,
      options: resolvedResult.items.map(item => toCodeMirrorCompletion(item, input.language, grouped)),
      to: resolvedResult.context.replaceRange.end,
      // Matching is already alias-aware. CodeMirror filtering would hide the
      // canonical name when entering a legacy prefix such as `bg`.
      filter: false,
    };
  };
}

function pathCompletionFilterForParam(paramName: string): CerudewPathCompletionFilter {
  if (paramName === "video_poster") {
    return {
      kind: "extensions",
      extensions: IMAGE_PATH_COMPLETION_EXTENSIONS,
    };
  }

  return { kind: "all" };
}

function toCodeMirrorCompletion(item: CerudewCompletionItem, language: UiLanguage, grouped: boolean): Completion {
  const completion = {
    detail: item.detail,
    info: item.description,
    label: item.label,
    displayLabel: item.displayLabel,
    section: grouped && item.section !== undefined ? sectionFor(item.section, language) : undefined,
    sortText: item.sortText,
    type: toCodeMirrorCompletionType(item.kind),
  };

  if (item.snippet === true) {
    return snippetCompletion(item.insertText, completion);
  }

  return {
    ...completion,
    apply: item.kind === "parameter" || item.kind === "group"
      ? applyParameterCompletion(item)
      : item.kind === "path"
        ? applyPathCompletion(item)
        : item.insertText,
  };
}

function applyParameterCompletion(item: CerudewCompletionItem): Completion["apply"] {
  return (view, completion, from, to) => {
    if (item.insertText.trimStart() === "ratio:") {
      const edit = ratioInputWithDefault(view.state, from, to, item.insertText.slice(0, -1));
      if (edit) {
        view.dispatch({ ...edit, userEvent: "input.complete", annotations: pickedCompletion.of(completion) });
        return;
      }
    }
    const insertion = insertCompletionText(view.state, item.insertText, from, to);
    const cursorOffset = item.cursorOffset ?? (item.insertText.endsWith(':""') ? item.insertText.length - 1 : undefined);
    const caret = cursorOffset === undefined ? undefined : from + cursorOffset;
    view.dispatch({
      ...insertion,
      selection: caret === undefined ? insertion.selection : EditorSelection.cursor(caret),
      effects: caret === undefined ? insertion.effects : markCerudewPair(caret - 1, caret),
      annotations: pickedCompletion.of(completion),
    });
    if (caret !== undefined || item.insertText.endsWith(":")) continueCompletion(view);
  };
}

function applyPathCompletion(item: CerudewCompletionItem): Completion["apply"] {
  return (view, completion, from, to) => {
    view.dispatch({
      ...insertCompletionText(view.state, item.insertText, from, to),
      annotations: pickedCompletion.of(completion),
    });

    if (item.pathEntryKind !== "directory") {
      return;
    }

    continueCompletion(view);
  };
}

function continueCompletion(view: EditorView): void {
  const { doc, selection } = view.state;
  queueMicrotask(() => {
    if (view.hasFocus && view.state.doc === doc && view.state.selection.eq(selection)) startCompletion(view);
  });
}

function toCodeMirrorCompletionType(kind: CerudewCompletionItem["kind"]): Completion["type"] {
  switch (kind) {
    case "group":
    case "parameter":
      return "property";
    case "value":
    case "style":
    case "path":
      return "constant";
    case "snippet":
      return "keyword";
  }
}
