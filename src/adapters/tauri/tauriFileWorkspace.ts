import type {
  FileNode,
  FileWorkspaceIntent,
  FileWorkspacePatch,
  FileWorkspaceSnapshot,
  FileOperation,
  FileOperationReply,
  WorkspacePreview,
  CollisionPolicy,
  FileSearchMode,
} from "../../contracts/generated";
import { invokeTauriCommand, listenTauriEvent } from "../../infra/tauriCommand";

const failure = "ファイル操作に失敗しました。";
// A reloaded WebView can attach to a still-running native search.
let serial = Date.now() * 1000;
export function nextWorkspaceRequest() {
  return ++serial;
}

export const workspaceGateway = {
  dispatch(intent: FileWorkspaceIntent, start: number, count: number) {
    return invokeTauriCommand<FileWorkspaceSnapshot>("file_workspace", { intent, start, count }, failure);
  },
  operate(operation: string, action: FileOperation, policy: CollisionPolicy = "ask") {
    return invokeTauriCommand<FileOperationReply>(
      "file_workspace_operation",
      { operation, action, policy },
      failure,
    );
  },
  preview(node: FileNode, generation: number, page: number, width: number, explicit: boolean) {
    return invokeTauriCommand<WorkspacePreview>(
      "file_workspace_preview",
      { node, generation, page, width, explicit },
      failure,
    );
  },
  search(generation: number, query: string, mode: FileSearchMode, scope: FileNode | null) {
    return invokeTauriCommand<void>("file_workspace_search", { generation, query, mode, scope }, failure);
  },
  searchRange(generation: number, start: number) {
    return invokeTauriCommand<void>("file_workspace_search_range", { generation, start }, failure);
  },
  cancel(operation: string) {
    return invokeTauriCommand<void>("file_workspace_cancel", { operation }, failure);
  },
  ready(operation: string, session: string | null, revision: number) {
    return invokeTauriCommand<void>("file_workspace_ready", { operation, session, revision }, failure);
  },
  listen(callback: (patch: FileWorkspacePatch) => void) {
    return listenTauriEvent<FileWorkspacePatch>("file-workspace-patch", callback);
  },
};
export type WorkspaceGateway = typeof workspaceGateway;
export type { FileNode };
