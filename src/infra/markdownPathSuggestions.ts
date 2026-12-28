import { isTauri } from "../runtime/runtime";
import { invokeTauriCommand } from "./tauriCommand";
import {
  type MarkdownPathSuggestionFilterPayload,
  type MarkdownPathSuggestionPayload,
} from "../contracts/generated";
import { type CerudewPathCompletionFilter } from "../features/cerudew-completion/adapter/codeMirrorCerudewCompletionSource";
import { type CerudewPathCompletionEntry } from "../features/cerudew-completion/core/types";

const LIST_MARKDOWN_PATH_SUGGESTIONS_COMMAND = "list_markdown_path_suggestions";

export async function listMarkdownPathSuggestions(input: {
  readonly filter: CerudewPathCompletionFilter;
  readonly input: string;
  readonly markdownFilePath: string;
}): Promise<readonly CerudewPathCompletionEntry[]> {
  if (!isTauri()) {
    return [];
  }

  try {
    const filter: MarkdownPathSuggestionFilterPayload = input.filter.kind === "all"
      ? { kind: "all" }
      : { kind: "extensions", extensions: [...input.filter.extensions] };
    return await invokeTauriCommand<readonly MarkdownPathSuggestionPayload[]>(
      LIST_MARKDOWN_PATH_SUGGESTIONS_COMMAND,
      {
        filter,
        input: input.input,
        markdownFilePath: input.markdownFilePath,
      },
      "Path候補の取得に失敗しました。",
    );
  } catch {
    return [];
  }
}
