import type { LibraryFolderSummaryPayload, RecentFileLimitPayload, RecentFilePayload } from "../../contracts/generated";
import { invokeTauriCommand, listenTauriEvent } from "../../infra/tauriCommand";
export { openMarkdownDocumentFolder } from "../../infra/fileTransfer";

export function searchRecentFiles(query: string): Promise<readonly RecentFilePayload[]> {
  return invokeTauriCommand("get_recent_files", { query }, "ファイル履歴の読込に失敗しました。");
}

export function getRecentFileLimit(): Promise<RecentFileLimitPayload> {
  return invokeTauriCommand("get_recent_file_limit", {}, "ファイル履歴の読込に失敗しました。");
}

export function setRecentFileLimit(limit: number): Promise<RecentFileLimitPayload> {
  return invokeTauriCommand("set_recent_file_limit", { limit }, "ファイル履歴の保存に失敗しました。");
}

/** Tauri events cover sibling windows. Refocus also picks up other processes. */
export function observeFileHistory(refresh: () => void) {
  let active = true;
  let stop: (() => void) | undefined;
  window.addEventListener("focus", refresh);
  void listenTauriEvent("recent-files-changed", refresh).then(dispose => {
    if (active) stop = dispose;
    else dispose();
  }).catch(() => {}).finally(() => { if (active) refresh(); });
  return () => {
    active = false;
    window.removeEventListener("focus", refresh);
    stop?.();
  };
}

/** Each refresh owns its replies. An old scan cannot update a newer query. */
export function observeLibraryCounts(
  paths: readonly string[], update: (summary: LibraryFolderSummaryPayload) => void,
  failed: () => void,
): () => void {
  const operation = crypto.randomUUID();
  let active = true;
  let stop: (() => void) | undefined;
  void listenTauriEvent<LibraryFolderSummaryPayload>(`library-counts-${operation}`, result => {
    if (active) update(result);
  }).then(dispose => {
    if (!active) return dispose();
    stop = dispose;
    return invokeTauriCommand<void>("count_library_files", { operation, paths }, "ファイル数を取得できませんでした。");
  }).catch(() => { if (active) failed(); });
  return () => {
    active = false;
    if (stop) {
      stop();
      void invokeTauriCommand("cancel_library_file_counts", { operation }, "ファイル数を取得できませんでした。").catch(() => {});
    }
  };
}

/** Null means that reading the file requires an explicit open confirmation. */
export function previewLibraryDocument(path: string): Promise<string | null> {
  return invokeTauriCommand("preview_library_document", { path }, "プレビューを表示できません。");
}
