import type { GridClipboard, GridWorkspaceIntent, GridWorkspaceView } from "../../contracts/generated";
import { invokeTauriCommand, listenTauriEvent } from "../../infra/tauriCommand";

export function gridWorkspace(sessionId: string, intent: GridWorkspaceIntent) {
  return invokeTauriCommand<GridWorkspaceView>("grid_workspace", { sessionId, intent }, "ファイル操作に失敗しました。");
}
export function watchGridWorkspace(notify: () => void) {
  return listenTauriEvent("grid-sources-changed", notify);
}
export function storeGridClipboard(contents: GridClipboard | null) {
  return invokeTauriCommand<void>("grid_session_copy", { contents }, "表をコピーできませんでした。");
}
export function loadGridClipboard(token: string) {
  return invokeTauriCommand<GridClipboard | null>("grid_session_paste", { token }, "表を貼り付けられませんでした。");
}
