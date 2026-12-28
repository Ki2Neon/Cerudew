import {
  type MarkdownDocumentSaveSource,
  type SavedMarkdownDocument,
} from "../../application/editorSession/editorSessionPorts";
import {
  type MemoFilePayload,
  type SaveMemoDocumentRequestPayload,
  type MemoSaveResultPayload,
} from "../../contracts/generated";
import { invokeTauriCommand } from "../../infra/tauriCommand";

export type MemoFile = Readonly<MemoFilePayload>;

export function getStartupMemo(): Promise<MemoFile | null> {
  return invokeTauriCommand("get_startup_memo", {}, "起動時のメモを作成できませんでした。");
}

export function searchSavedMemos(query: string): Promise<readonly MemoFile[]> {
  return invokeTauriCommand("search_saved_memos", { query }, "保存したメモを検索できませんでした。");
}

export function bindMemoSession(sessionId: string): Promise<boolean> {
  return invokeTauriCommand("bind_memo_session", { sessionId }, "メモの保存先を確認できませんでした。");
}

export function prepareMemoAssets(sessionId: string): Promise<string> {
  return invokeTauriCommand("prepare_memo_assets", { sessionId }, "メモの保存先を確認できませんでした。");
}

export async function saveManagedMemo(fileName: string, source: MarkdownDocumentSaveSource): Promise<SavedMarkdownDocument> {
  const request: SaveMemoDocumentRequestPayload = {
    sessionId: source.sessionId,
    expectedRevision: source.revision,
    expectedDiskVersion: source.expectedDiskVersion ?? null,
    overwriteExpectedVersion: source.overwriteExpectedVersion ?? null,
    intent: source.memoIntent ?? "save",
    editorLocked: source.editorLocked ?? false,
  };
  const saved = await invokeTauriCommand<MemoSaveResultPayload>(
    "save_memo_document",
    { request },
    "メモの保存に失敗しました。",
  );
  if (saved.status !== "saved") {
    return { fileName, filePath: null, memoStatus: saved.status, sessionRevision: source.revision };
  }
  return {
    ...saved.document,
    rebased: saved.rebased,
    sessionRevision: source.revision,
  };
}
