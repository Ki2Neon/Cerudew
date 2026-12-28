import type { GridAction, GridClipboard, GridPatch } from "../../../../contracts/generated";
import { loadGridClipboard, storeGridClipboard } from "../../../../adapters/tauri/tauriGrid";
import { isTauri } from "../../../../runtime/runtime";
import { gridModule, type Point, type Rect } from "./api";

const mime = "application/x-cerudew-grid";
// undefined only while a new tab is waiting for the initial handoff.
let recent: GridClipboard | null | undefined;
let channel: BroadcastChannel | undefined;
type Message = { copied: GridClipboard | null } | { request: string | null } | { snapshot: GridClipboard };

/** Share one volatile entry between open browser tabs, including tabs that
 * start after copying. The desktop adapter keeps its entry in Rust. */
export function connectGridClipboard() {
  if (isTauri() || channel || typeof BroadcastChannel === "undefined") return;
  try { channel = new BroadcastChannel("cerudew-grid-clipboard-v1"); }
  catch { return; } // Storage-isolated frames still support local copies.
  channel.onmessage = ({ data }: MessageEvent<Message>) => {
    if ("copied" in data) recent = data.copied;
    else if ("snapshot" in data) {
      if (recent === undefined) recent = data.snapshot;
    } else if (recent && (data.request === null || data.request === recent.token)) {
      channel?.postMessage({ snapshot: recent });
    }
  };
  channel.postMessage({ request: null });
}

function remember(contents: GridClipboard | null) {
  recent = contents;
  if (isTauri()) void storeGridClipboard(contents).catch(() => {});
  else channel?.postMessage({ copied: contents });
}

function parts(source: string, index: number, rects: Rect[]): GridClipboard {
  return JSON.parse(gridModule().grid_clipboard(source, index, JSON.stringify(rects), crypto.randomUUID()));
}
function publish(data: DataTransfer, contents: GridClipboard) {
  data.setData("text/plain", contents.plain);
  data.setData(mime, contents.token);
  remember(contents);
}
export function copyGrid(data: DataTransfer, source: string, index: number, rects: Rect[]) {
  publish(data, parts(source, index, rects));
}
export async function writeGrid(source: string, index: number, rects: Rect[], values: boolean) {
  const contents = parts(source, index, rects);
  if (!values) {
    // Use the same custom DataTransfer format as Ctrl+C. Some WebViews
    // expose async ClipboardItem custom formats only to navigator.clipboard.
    let handled = false;
    const copy = (event: ClipboardEvent) => {
      if (!event.clipboardData) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      publish(event.clipboardData, contents);
      handled = true;
    };
    document.addEventListener("copy", copy, true);
    try { document.execCommand("copy"); }
    catch { /* Try the asynchronous clipboard API below. */ }
    finally { document.removeEventListener("copy", copy, true); }
    if (handled) return;
    if (typeof ClipboardItem !== "undefined" && ClipboardItem.supports?.("web " + mime)) {
      await navigator.clipboard.write([new ClipboardItem({
        "text/plain": new Blob([contents.plain], { type: "text/plain" }),
        ["web " + mime]: new Blob([contents.token], { type: mime }),
      })]);
      remember(contents);
      return;
    }
  }
  await navigator.clipboard.writeText(contents.plain);
  remember(null);
}

export function clipboardToken(data: DataTransfer) {
  return data.getData(mime) || data.getData("web " + mime);
}
function matches(copy: GridClipboard | null, token: string, plain: string) {
  return copy?.token === token && copy.plain.replace(/\r\n/g, "\n") === plain.replace(/\r\n/g, "\n");
}

export async function resolveGridCopy(token: string, plain: string): Promise<GridClipboard | null> {
  if (!/^[\da-f-]{36}$/i.test(token)) return null;
  if (recent && matches(recent, token, plain)) return recent;
  if (isTauri()) {
    const copy = await loadGridClipboard(token).catch(() => null);
    return matches(copy, token, plain) ? copy : null;
  }
  const peer = channel;
  if (!peer) return null;
  return new Promise(resolve => {
    const done = (copy: GridClipboard | null) => {
      clearTimeout(timer);
      peer.removeEventListener("message", receive);
      resolve(copy);
    };
    const receive = ({ data }: MessageEvent<Message>) => {
      if ("snapshot" in data && matches(data.snapshot, token, plain)) done(data.snapshot);
      if ("copied" in data && matches(data.copied, token, plain)) done(data.copied);
    };
    const timer = setTimeout(() => done(null), 300);
    peer.addEventListener("message", receive);
    peer.postMessage({ request: token });
  });
}

export function insertGridCopy(doc: string, from: number, to: number, copy: GridClipboard): GridPatch | null {
  return copy.table ? JSON.parse(gridModule().grid_insert_table(doc, from, to, copy.table, copy.mode)) : null;
}

/** A menu paste has no ClipboardEvent. Use any supplied custom token before
 * falling back to plain text, never infer a source from matching values. */
export async function readGridPaste(formula: boolean) {
  if (formula && navigator.clipboard.read) {
    const items = await navigator.clipboard.read().catch(() => []);
    const item = items.find(i => i.types.includes("text/plain"));
    if (item) {
      const text = await (await item.getType("text/plain")).text();
      const type = item.types.find(t => t === "web " + mime || t === mime);
      const token = type ? await (await item.getType(type)).text() : "";
      return { text, copy: await resolveGridCopy(token, text) };
    }
  }
  return { text: await navigator.clipboard.readText(), copy: null };
}

export function pasteGrid(external: string, table: number, [row, col]: Point, formula = false, local?: GridClipboard | null): GridAction {
  // Only an explicit formula paste may interpret untagged text as a formula.
  return {
    kind: "paste", at: { table, row, col }, text: local?.raw ?? external, formula,
    source: local?.rects ?? null, mode: null,
  };
}
