export type CerudewParamType =
  | "enum"
  | "number"
  | "length"
  | "color"
  | "boolean"
  | "vector3"
  | "ratio"
  | "string"
  | "identifier";

export type CerudewParamContext =
  | "single"
  | "inline"
  | "definition"
  | "scope"
  | "page"
  | "image"
  | "video"
  | "model"
  | "text"
  | "heading"
  | "mermaid"
  | "plantuml"
  | "table"
  | "toc";

export type CerudewParamGroup =
  | "dummy"
  | "text" | "paragraph" | "layout" | "table" | "image" | "video" | "model"
  | "mermaid" | "toc" | "heading" | "page" | "style";

export type CerudewParamControl =
  | "select" | "toggle" | "number" | "length" | "color" | "text" | "font" | "path" | "style";

export type CerudewParamSpec = {
  readonly name: string;
  readonly path: readonly string[];
  readonly group: CerudewParamGroup;
  readonly label: string;
  readonly control: CerudewParamControl;
  readonly rule: string;
  readonly constraints: string;
  readonly effects: readonly string[];
  readonly units: readonly string[];
  readonly min?: number;
  readonly max?: number;
  readonly minExclusive?: boolean;
  readonly aliases?: readonly string[];
  readonly type: CerudewParamType;
  readonly contexts: readonly CerudewParamContext[];
  /** Only finite enumerations restrict input to these values. Other controls use them as suggestions. */
  readonly values?: readonly string[];
  readonly defaultValue?: string;
  readonly insertText?: string;
  readonly description: string;
  readonly examples?: readonly string[];
  readonly allowMultiple?: boolean;
  readonly deprecated?: boolean;
  readonly priority?: number;
};

export type CerudewSnippetSpec = {
  readonly label: string;
  readonly description: string;
  readonly contexts: readonly CerudewParamContext[];
  readonly insertText: string;
  readonly filterText?: string;
  readonly priority?: number;
  readonly examples?: readonly string[];
};

export type CerudewCompletionMode =
  | "directive-start"
  | "parameter-name"
  | "parameter-value"
  | "snippet"
  | "scope-open"
  | "scope-close"
  | "page-preset"
  | "style-define"
  | "style-use"
  | "unknown";

export type CerudewReplaceRange = {
  readonly start: number;
  readonly end: number;
};

export type CerudewCompletionContext = {
  readonly active: boolean;
  readonly mode: CerudewCompletionMode;
  readonly lineText: string;
  readonly cursorInLine: number;
  readonly directiveText: string;
  readonly currentParamName?: string;
  readonly currentValuePrefix?: string;
  readonly paramPrefix?: string;
  readonly group?: string;
  readonly explicit?: boolean;
  readonly existingValue?: boolean;
  readonly existingGroup?: boolean;
  readonly quote?: string;
  readonly component?: boolean;
  readonly definitions?: readonly string[];
  readonly contexts: readonly CerudewParamContext[];
  readonly replaceRange: CerudewReplaceRange;
  readonly usedParamNames: ReadonlySet<string>;
  readonly suffixAfterCursor: string;
};

export type CerudewCompletionItemKind = "parameter" | "group" | "value" | "snippet" | "style" | "path";
export type CerudewPathCompletionEntryKind = "directory" | "file";

export type CerudewPathCompletionEntry = {
  readonly label: string;
  readonly insertText: string;
  readonly relativePath: string;
  readonly entryKind: CerudewPathCompletionEntryKind;
};

export type CerudewCompletionSection =
  | "dummy"
  | "mermaid"
  | "heading"
  | "plantuml"
  | "image"
  | "video"
  | "model"
  | "page"
  | "scope"
  | "table"
  | "text"
  | "style"
  | "toc"
  | "snippet"
  | "general";

export type CerudewCompletionItem = {
  readonly label: string;
  /** Human-readable snippet name. Canonical lookup and insertion remain stable. */
  readonly displayLabel?: string;
  readonly insertText: string;
  readonly cursorOffset?: number;
  readonly description: string;
  readonly detail?: string;
  readonly kind: CerudewCompletionItemKind;
  readonly pathEntryKind?: CerudewPathCompletionEntryKind;
  readonly section?: CerudewCompletionSection;
  readonly snippet?: boolean;
  readonly priority?: number;
  readonly sortText?: string;
};

export type CerudewCompletionResult = {
  readonly context: CerudewCompletionContext;
  readonly items: readonly CerudewCompletionItem[];
};

export type CerudewValidationWarning = {
  readonly message: string;
  readonly range: CerudewReplaceRange;
};
