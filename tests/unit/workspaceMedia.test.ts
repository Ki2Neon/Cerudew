import { afterEach, expect, test, vi } from "vitest";
import { workspaceVideoBlob } from "../../src/adapters/tauri/workspaceMedia";
import { workspaceError } from "../../src/ui/components/workspace/workspaceError";

afterEach(() => vi.unstubAllGlobals());

const source = "asset://localhost/example.webm";
const chunk = 1000 * 1024;
const total = chunk + 3;
function part(start: number, end: number, length = total) {
  return new Response(new Uint8Array(end - start + 1).fill(start ? 8 : 2), {
    status: 206,
    headers: { "Content-Range": `bytes ${start}-${end}/${length}`, "Content-Type": "video/webm" },
  });
}

test("video fallback requests bounded consecutive ranges and retains the media type", async () => {
  const controller = new AbortController();
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(part(0, chunk - 1))
    .mockResolvedValueOnce(part(chunk, total - 1));
  vi.stubGlobal("fetch", fetch);
  const progress: number[] = [];
  const blob = await workspaceVideoBlob(source, total, controller.signal, (n) => progress.push(n));
  expect(fetch.mock.calls.map(([, options]) => options.headers.Range)).toEqual([
    "bytes=0-1023999",
    "bytes=1024000-1024002",
  ]);
  expect(blob.size).toBe(total);
  expect(blob.type).toBe("video/webm");
  expect(new Uint8Array(await blob.slice(chunk - 1, chunk + 1).arrayBuffer())).toEqual(
    new Uint8Array([2, 8]),
  );
  expect(progress).toEqual([chunk, total]);
});

test("a replaced video or an aborted selection cannot produce a partial preview", async () => {
  const controller = new AbortController();
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(part(0, chunk - 1, total + 1))
    .mockResolvedValueOnce(part(0, chunk - 1));
  vi.stubGlobal("fetch", fetch);
  await expect(workspaceVideoBlob(source, total, controller.signal, vi.fn())).rejects.toThrow(
    "invalid_range",
  );
  const task = workspaceVideoBlob(source, total, controller.signal, vi.fn());
  controller.abort();
  await expect(task).rejects.toMatchObject({ name: "AbortError" });
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("workspace errors keep Windows paths while translating nested codes", () => {
  expect(workspaceError(new Error("C:\\notes\\A.md: trash_unavailable: 5"))).toBe(
    "C:\\notes\\A.md: ごみ箱を利用できないため削除を中止しました。: 5",
  );
});
