import {
  defaultCerudewScopeSyntaxConfig,
  collectCerudewDirectiveOccurrences,
  parseCerudewParamTokens,
  visibleCerudewBody,
  type CerudewScopeSyntaxConfig,
} from "../../../domain/cerudewScopeSyntax";

export type CerudewScopePaletteKey =
  | "tone-0"
  | "tone-1"
  | "tone-2"
  | "tone-3"
  | "tone-4"
  | "tone-5"
  | "tone-6"
  | "tone-7"
  | "tone-8"
  | "tone-9"
  | "tone-10"
  | "tone-11"
  | "tone-12"
  | "tone-13"
  | "tone-14"
  | "tone-15";

export type CerudewScopeRailShape = "start" | "middle" | "end" | "single";

export type CerudewScopeLineRail = {
  readonly id: number;
  readonly displayName: string;
  readonly colorKey: string;
  readonly paletteKey: CerudewScopePaletteKey;
  readonly depthIndex: number;
  readonly shape: CerudewScopeRailShape;
};

export type CerudewScopeLineDisplay = {
  readonly lineNumber: number;
  readonly rails: readonly CerudewScopeLineRail[];
};

export type CerudewScopeDisplayScope = {
  readonly id: number;
  readonly displayName: string;
  readonly colorKey: string;
  readonly paletteKey: CerudewScopePaletteKey;
  readonly depthIndex: number;
  readonly startLineNumber: number;
  readonly endLineNumber: number;
};

export type CerudewScopeDisplayDocument = {
  readonly lines: readonly CerudewScopeLineDisplay[];
  readonly scopes: readonly CerudewScopeDisplayScope[];
};

const PALETTE_KEYS = [
  "tone-0",
  "tone-1",
  "tone-2",
  "tone-3",
  "tone-4",
  "tone-5",
  "tone-6",
  "tone-7",
  "tone-8",
  "tone-9",
  "tone-10",
  "tone-11",
  "tone-12",
  "tone-13",
  "tone-14",
  "tone-15",
] as const satisfies readonly CerudewScopePaletteKey[];

export function collectCerudewScopeDisplayLines(
  markdown: string,
  syntaxConfig: CerudewScopeSyntaxConfig = defaultCerudewScopeSyntaxConfig,
  unnamedScope = "scope",
): CerudewScopeDisplayDocument {
  const occurrences = collectCerudewDirectiveOccurrences(markdown, syntaxConfig);
  const closes = new Map(occurrences.flatMap(item =>
    item.delimiter && !item.delimiter.opening ? [[item.delimiter.from, item] as const] : []));
  const scopes: CerudewScopeDisplayScope[] = [];
  const byLine = new Map<number, CerudewScopeLineRail[]>();
  let lineCount: number | undefined;
  for (const item of occurrences) {
    const { delimiter } = item;
    if (!delimiter?.opening) continue;
    const close = delimiter.partner === undefined ? undefined : closes.get(delimiter.partner);
    const first = item.lineNumber;
    if (item.inline) {
      // An isolated empty pair still gets a single-line rail. Inline text
      // scopes use the editor's delimiter highlighting only.
      if (!close || close.lineNumber !== first || markdown.slice(item.commentEnd, close.commentStart).trim()) continue;
      const end = markdown.indexOf("\n", close.commentEnd);
      if (markdown.slice(markdown.lastIndexOf("\n", item.commentStart) + 1, item.commentStart).trim()
        || markdown.slice(close.commentEnd, end < 0 ? undefined : end).trim()) continue;
    }
    const last = close?.endLineNumber ?? (lineCount ??= markdown.split(/\r\n|\n|\r/u).length);
    const depthIndex = item.inline ? byLine.get(first)?.length ?? 0 : delimiter.depth;
    const metadata = parseScopeMetadata(visibleCerudewBody(item.directiveText).trim(), unnamedScope);
    const rail = { id: scopes.length + 1, ...metadata, depthIndex, paletteKey: resolveDepthPalette(depthIndex) };
    scopes.push({ ...rail, startLineNumber: first, endLineNumber: last });
    for (let line = first; line <= last; line++) {
      const rails = byLine.get(line) ?? [];
      rails.push({ ...rail, shape: resolveRailShape(line === first, close !== undefined && line === last) });
      byLine.set(line, rails);
    }
  }
  return { lines: [...byLine].map(([lineNumber, rails]) => ({ lineNumber, rails })), scopes };
}

function resolveRailShape(isStart: boolean, isEnd: boolean): CerudewScopeRailShape {
  if (isStart && isEnd) {
    return "single";
  }

  if (isStart) {
    return "start";
  }

  if (isEnd) {
    return "end";
  }

  return "middle";
}

function parseScopeMetadata(directiveText: string, unnamedScope: string): {
  readonly displayName: string;
  readonly colorKey: string;
} {
  const content = normalizeScopeOpenContent(directiveText);
  const bareToken = content.match(/^\s*([A-Za-z][A-Za-z0-9_-]*)(?=\s|$)/u)?.[1] ?? null;
  const defineValue = parseDefineValue(content);
  const displayName = defineValue ?? bareToken ?? unnamedScope;
  const colorKey = bareToken ?? defineValue ?? "scope";

  return {
    displayName,
    colorKey,
  };
}

function normalizeScopeOpenContent(directiveText: string): string {
  const content = directiveText.slice(1).trim();

  return content.endsWith("}")
    ? content.slice(0, -1).trim()
    : content;
}

function parseDefineValue(content: string): string | null {
  const value = parseCerudewParamTokens(content).find(token => token.name === "define")?.value;
  return value?.replace(/^["']|["']$/gu, "").trim() || null;
}

function resolveDepthPalette(depthIndex: number): CerudewScopePaletteKey {
  return PALETTE_KEYS[depthIndex % PALETTE_KEYS.length] ?? "tone-0";
}
