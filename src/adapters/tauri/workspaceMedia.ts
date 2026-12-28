import type { WorkspacePreview } from "../../contracts/generated";
import { convertRuntimeFileSrc } from "../../runtime/runtime";

export async function workspaceAssetUrl(data: WorkspacePreview) {
  // A watcher can report a replacement with the same timestamp and size.
  return (await convertRuntimeFileSrc(data.path)) + "?v=" + data.modified + "&g=" + data.generation;
}

// WebKitGTK can reject an asset: URI before GStreamer reads any bytes. Retain
// native streaming on platforms where it works. For the fallback, never load a
// whole video into an IPC string, nor allow a server to repeat the first chunk.
export async function workspaceVideoBlob(
  source: string,
  size: number,
  signal: AbortSignal,
  progress: (bytes: number) => void,
) {
  const parts: Blob[] = [];
  let start = 0;
  let type = "";
  while (start < size) {
    const end = Math.min(size, start + 1000 * 1024) - 1;
    const response = await fetch(source, {
      signal,
      headers: { Range: `bytes=${start}-${end}` },
    });
    const expected = `bytes ${start}-${end}/${size}`;
    const range = response.headers.get("Content-Range");
    const complete = start === 0 && response.status === 200;
    if (!complete && (response.status !== 206 || (range && range !== expected))) {
      throw new Error("invalid_range");
    }
    const part = await response.blob();
    if (part.size !== (complete ? size : end + 1 - start)) throw new Error("stale_media");
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    if (!start) type = part.type;
    parts.push(part);
    start += part.size;
    progress(start);
  }
  return new Blob(parts, { type });
}
