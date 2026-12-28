export type CerudewScopeSyntaxConfig = {
  readonly directiveNames: readonly string[];
  readonly openScopeToken: string;
  readonly closeScopeToken: string;
  readonly allowBareClose: boolean;
};

export type ParsedCerudewScopeCommentBody = {
  readonly directiveName: string | null;
  readonly directiveText: string;
  readonly directiveTextStart: number;
  readonly directiveNameStart: number;
  readonly directiveNameEnd: number;
};

export const defaultCerudewScopeSyntaxConfig: CerudewScopeSyntaxConfig = {
  directiveNames: ["c", "cerudew"],
  openScopeToken: "{",
  closeScopeToken: "}",
  allowBareClose: true,
};

export function parseCerudewScopeCommentBody(
  body: string,
  config: CerudewScopeSyntaxConfig = defaultCerudewScopeSyntaxConfig,
): ParsedCerudewScopeCommentBody | null {
  const leadingWhitespace = body.match(/^\s*/u)?.[0].length ?? 0;
  const trimmedStart = leadingWhitespace;
  const trimmedBody = body.slice(trimmedStart);
  const bareCloseStart = trimmedBody.indexOf(config.closeScopeToken);

  if (
    config.allowBareClose
    && bareCloseStart >= 0
    && trimmedBody.slice(0, bareCloseStart).trim().length === 0
    && trimmedBody.slice(bareCloseStart + config.closeScopeToken.length).trim().length === 0
  ) {
    const tokenStart = trimmedStart + bareCloseStart;

    return {
      directiveName: null,
      directiveText: body.slice(tokenStart),
      directiveTextStart: tokenStart,
      directiveNameStart: tokenStart,
      directiveNameEnd: tokenStart + config.closeScopeToken.length,
    };
  }

  for (const directiveName of [...config.directiveNames].sort((left, right) => right.length - left.length)) {
    if (!trimmedBody.startsWith(directiveName)) {
      continue;
    }

    const afterName = trimmedBody.charAt(directiveName.length);

    if (afterName.length > 0 && isCerudewDirectiveNameCharacter(afterName)) {
      continue;
    }

    const directiveNameStart = trimmedStart;
    const directiveTextStart = trimmedStart + directiveName.length;

    return {
      directiveName,
      directiveText: body.slice(directiveTextStart),
      directiveTextStart,
      directiveNameStart,
      directiveNameEnd: directiveNameStart + directiveName.length,
    };
  }

  return null;
}

export function findLastCerudewDirectiveMarker(
  lineBeforeCursor: string,
  config: CerudewScopeSyntaxConfig = defaultCerudewScopeSyntaxConfig,
): { readonly index: number; readonly text: string } | null {
  let lastMatch: { index: number; text: string } | null = null;

  for (const match of lineBeforeCursor.matchAll(/<!--\s*[A-Za-z][A-Za-z0-9_-]*/gu)) {
    if (match.index === undefined) {
      continue;
    }

    const text = match[0];
    const marker = text.match(/[A-Za-z][A-Za-z0-9_-]*$/u)?.[0] ?? "";

    if (!config.directiveNames.includes(marker)) {
      continue;
    }

    lastMatch = {
      index: match.index,
      text,
    };
  }

  return lastMatch;
}

function isCerudewDirectiveNameCharacter(character: string): boolean {
  return /^[A-Za-z0-9_-]$/u.test(character);
}

/** Offsets use the editor's UTF-16 coordinates. The end of each range is exclusive. */
export type CerudewDirectiveOccurrence = {
  readonly directiveText: string;
  readonly rangeStart: number;
  readonly markerRange: { readonly start: number; readonly end: number };
  readonly commentStart: number;
  readonly commentEnd: number;
  readonly lineNumber: number;
  readonly endLineNumber: number;
  readonly inline: boolean;
  readonly multiline: boolean;
  readonly closed: boolean;
  /** Only standalone multiline comments with the marker on the opening line execute. */
  readonly executable: boolean;
  readonly group: number;
  readonly placement: "single" | "scope" | "definition" | "close";
  readonly target: "text" | "image" | "video" | "model" | "mermaid" | "plantuml" | "heading" | "table" | "toc" | "code" | null;
  readonly layoutOpening: boolean;
  readonly delimiter?: ScopeDelimiter;
};

export type ScopeDelimiter = {
  readonly from: number;
  readonly opening: boolean;
  readonly depth: number;
  readonly partner?: number;
};

/** The WebCerudewFormat read model uses UTF-16 offsets and one-based lines. */
type Binding = readonly [
  start: number, end: number, line: number, lastLine: number, closed: boolean, executable: boolean, inline: boolean,
  group: number, placement: CerudewDirectiveOccurrence["placement"], target: CerudewDirectiveOccurrence["target"],
  layoutOpening: boolean, delimiter: readonly [number, boolean, number, number | null] | null,
];

const bindingsRequest = JSON.stringify({ action: "directiveBindings", ranges: [], mainIndex: 0 });
let formatQuery: ((markdown: string, request: string) => string) | undefined;
let lastDocument: { markdown: string; occurrences: readonly CerudewDirectiveOccurrence[] } | undefined;

/** Immutable source ranges shared by completion, warnings, syntax highlighting and rails. */
export function collectCerudewDirectiveOccurrences(
  markdown: string,
  syntaxConfig: CerudewScopeSyntaxConfig = defaultCerudewScopeSyntaxConfig,
): readonly CerudewDirectiveOccurrence[] {
  if (!formatQuery || !markdown.includes("<!--")) return [];
  if (syntaxConfig !== defaultCerudewScopeSyntaxConfig) return scanDocument(markdown, syntaxConfig);
  if (lastDocument?.markdown !== markdown) {
    lastDocument = { markdown, occurrences: scanDocument(markdown, syntaxConfig) };
  }
  return lastDocument.occurrences;
}

/** Cursor on the first '-' of '-->' is still in the body, past it is outside. */
export function cerudewDirectiveAt(markdown: string, cursorOffset: number): CerudewDirectiveOccurrence | null {
  const directives = collectCerudewDirectiveOccurrences(markdown);
  let lo = 0;
  let hi = directives.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (directives[mid].commentStart <= cursorOffset) lo = mid + 1;
    else hi = mid;
  }
  const item = directives[lo - 1];
  return item?.executable && cursorOffset >= item.rangeStart
    && cursorOffset <= item.rangeStart + item.directiveText.length ? item : null;
}

function scanDocument(
  markdown: string,
  syntaxConfig: CerudewScopeSyntaxConfig,
): readonly CerudewDirectiveOccurrence[] {
  if (!formatQuery) return [];
  // Preserve editor offsets when a display configuration aliases the marker.
  const source = syntaxConfig === defaultCerudewScopeSyntaxConfig ? markdown
    : markdown.replace(/(<!--\s*)([A-Za-z][A-Za-z0-9_-]*)/gu, (_, prefix: string, name: string) =>
      prefix + (syntaxConfig.directiveNames.includes(name) ? "c".padEnd(name.length) : "x".repeat(name.length)));
  const bindings = JSON.parse(formatQuery(source, bindingsRequest)) as readonly Binding[];
  const occurrences: CerudewDirectiveOccurrence[] = [];
  for (const [commentStart, commentEnd, lineNumber, endLineNumber, closed, executable, inline,
    group, placement, target, layoutOpening, delimiter] of bindings) {
    const start = commentStart + 4;
    const parsed = parseCerudewScopeCommentBody(markdown.slice(start, closed ? commentEnd - 3 : commentEnd), syntaxConfig);
    if (!parsed || /^[=@]/u.test(parsed.directiveText.trimStart())) continue;
    occurrences.push({
      directiveText: parsed.directiveText,
      rangeStart: start + parsed.directiveTextStart,
      markerRange: { start: start + parsed.directiveNameStart, end: start + parsed.directiveNameEnd },
      commentStart, commentEnd, lineNumber, endLineNumber, inline, multiline: lineNumber !== endLineNumber,
      closed, executable, group, placement, target, layoutOpening,
      delimiter: delimiter ? {
        from: delimiter[0], opening: delimiter[1], depth: delimiter[2], partner: delimiter[3] ?? undefined,
      } : undefined,
    });
  }
  return occurrences;
}

/** Offsets from the Rust parser are UTF-16 spans relative to directiveText.
 * A parent:value(child:...) node may carry both a value and children. */
export type CerudewParsedNode = {
  readonly key: string;
  readonly nameStart: number;
  readonly nameEnd: number;
  readonly valueStart?: number;
  readonly valueEnd?: number;
  readonly open?: number;
  readonly close?: number;
  readonly parent?: number;
  readonly end: number;
};

export type CerudewParsedBody = {
  readonly nodes: readonly CerudewParsedNode[];
  readonly comments: readonly { start: number; end: number; closed: boolean }[];
  readonly errors: readonly { start: number; end: number; message: string }[];
};

const emptyBody: CerudewParsedBody = { nodes: [], comments: [], errors: [] };
let bodyParser: ((body: string) => string) | undefined;
const parsedBodies = new Map<string, CerudewParsedBody>();
let largeBody: { source: string; parsed: CerudewParsedBody } | undefined;

export function bindCerudewParser(
  parse: (body: string) => string,
  query: (markdown: string, request: string) => string,
): void {
  bodyParser = parse;
  formatQuery = query;
  lastDocument = undefined;
  parsedBodies.clear();
  largeBody = undefined;
}

export function isCerudewParserReady(): boolean {
  return bodyParser !== undefined;
}

/** Bound the cache by both count and body size. Never retain a whole unfinished
 * document as an additional parser cache entry. */
export function parseCerudewBody(body: string): CerudewParsedBody {
  if (!bodyParser) return emptyBody;
  if (largeBody?.source === body) return largeBody.parsed;
  const cached = parsedBodies.get(body);
  if (cached) return cached;
  const parsed = JSON.parse(bodyParser(body)) as CerudewParsedBody;
  if (body.length <= 4096) {
    if (parsedBodies.size >= 256) parsedBodies.delete(parsedBodies.keys().next().value!);
    parsedBodies.set(body, parsed);
  } else if (body.length <= 128 * 1024) {
    largeBody = { source: body, parsed };
  }
  return parsed;
}

const maskedBodies = new WeakMap<CerudewParsedBody, string>();

/** Ignore braces/keys in comments without moving any UTF-16 source positions. */
export function visibleCerudewBody(body: string): string {
  if (!body.includes("/")) return body;
  const parsed = parseCerudewBody(body);
  if (!parsed.comments.length) return body;
  const cached = maskedBodies.get(parsed);
  if (cached !== undefined) return cached;
  let start = 0;
  let masked = "";
  for (const comment of parsed.comments) {
    masked += body.slice(start, comment.start) + " ".repeat(comment.end - comment.start);
    start = comment.end;
  }
  masked += body.slice(start);
  maskedBodies.set(parsed, masked);
  return masked;
}

export type CerudewParamToken = {
  readonly name: string;
  readonly value: string;
  readonly nameStart: number;
  readonly nameEnd: number;
  readonly valueStart: number;
  readonly tokenEnd: number;
  readonly nested: boolean;
};

/** Flatten only leaves and groups with an explicit own value. The source
 * ranges of group delimiters and comments stay in the parser tree. */
export function parseCerudewParamTokens(directiveText: string, rangeStart = 0): readonly CerudewParamToken[] {
  const tokens: CerudewParamToken[] = [];
  const visible = visibleCerudewBody(directiveText);
  for (const node of parseCerudewBody(directiveText).nodes) {
    if (node.open !== undefined && node.valueStart === undefined) continue;
    const valueStart = node.valueStart ?? node.nameEnd;
    const valueEnd = node.valueEnd ?? valueStart;
    const raw = directiveText.slice(valueStart, valueEnd);
    const value = !/^['"]/u.test(raw) && ((visible !== directiveText && raw.includes("/*"))
      || (raw.includes("(") && /[\t\n\r]/u.test(raw)))
      ? visible.slice(valueStart, valueEnd).trim().replace(/\s+/gu, " ") : raw;
    tokens.push({
      name: node.key, value,
      nameStart: rangeStart + node.nameStart, nameEnd: rangeStart + node.nameEnd,
      valueStart: rangeStart + valueStart, tokenEnd: rangeStart + valueEnd,
      nested: node.parent !== undefined,
    });
  }
  return tokens;
}
