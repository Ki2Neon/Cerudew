import type { MarkdownFileHandle } from "./fileTransfer";

type OnSaved = (diskVersion?: string) => void;
type BeforeSave = () => OnSaved;
const listeners = new Map<string, BeforeSave>();
let handle: MarkdownFileHandle | null = null;

/** Scope in-flight edits to the same editor session and revision as Save.
 * The host calls the completion callback only after the actual file commit. */
export function attachGridSave(session: string, before: BeforeSave) {
  listeners.set(session, before);
  return () => { if (listeners.get(session) === before) listeners.delete(session); };
}
export function captureGridSave(session: string) {
  return listeners.get(session)?.() ?? (() => {});
}
export function currentGridHandle() { return handle; }
export function bindGridHandle(next: MarkdownFileHandle | null) { handle = next; }
