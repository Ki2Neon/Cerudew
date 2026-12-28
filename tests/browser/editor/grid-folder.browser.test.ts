import { afterEach, expect, test, vi } from "vitest";
import { BrowserGridFolder } from "../../../src/adapters/browser/browserGridFolder";
import { bindGridHandle } from "../../../src/infra/gridDocuments";

const grid = new BrowserGridFolder();
let remove = async () => {};
afterEach(async () => {
  grid.stop();
  bindGridHandle(null);
  vi.unstubAllGlobals();
  await remove();
});

async function setup() {
  const opfs = await navigator.storage.getDirectory();
  const name = "grids-" + crypto.randomUUID();
  const dir = await opfs.getDirectoryHandle(name, { create: true });
  remove = () => opfs.removeEntry(name, { recursive: true });
  const write = async (path: string, text: string) => {
    const f = await dir.getFileHandle(path, { create: true });
    const stream = await f.createWritable();
    await stream.write(text);
    await stream.close();
    return f;
  };
  const read = async (path: string) => (await (await dir.getFileHandle(path)).getFile()).text();
  vi.stubGlobal("showDirectoryPicker", vi.fn(async () => dir));
  vi.stubGlobal("FileSystemObserver", undefined);
  return { dir, read, write };
}
const original = "<!-- c table_name:\"単価\" -->\n| ID | 値 |\n|-|-|\n| A | 10 |";
const consumer = "<!-- c table_name:\"集計\" -->\r\n| 小計 | メモ |\r\n| - | - |\r\n| 20<!-- c ='[a.md]単価'!B2*2 --> | 未着手 |";
const report = "| 合計 |\n| - |\n| 21<!-- c ='[b.md]集計'!A2+1 --> |";
test("directory permission, saved-only recalculation and naming recheck use real browser handles", async () => {
  const { write, read } = await setup();
  const a = await write("a.md", original);
  await write("b.md", consumer);
  await write("c.md", report);
  await write("d.md", "| A |\n|---|\n| 7 |");
  bindGridHandle(a);
  await grid.choose();
  expect(await grid.list()).toEqual(["b.md", "c.md", "d.md"]);
  await expect(grid.read("../not-allowed.md")).rejects.toBeTruthy();
  const d = await grid.read("d.md");
  expect(d.tables[0].named).toBe(false);
  await write("d.md", "| A |\n|---|\n| 111 |");
  await expect(grid.name(d, 0, "名前")).rejects.toBe("external_document_changed");
  await grid.poll();
  const updated = await grid.name(await grid.read("d.md"), 0, "名前");
  expect(updated.tables[0].name).toBe("名前");
  expect(await read("d.md")).toContain("111");
  await write("a.md", original.replace("10", "125"));
  await grid.saved([]);
  expect(await read("b.md")).toBe(consumer.replace("20", "250"));
  expect(await read("c.md")).toBe(report.replace("21", "251"));
  expect(grid.failures).toEqual([]);
});

test("open value changes remain unsaved, structural updates repair both copies and missing files retain prior values", async () => {
  const { write, read, dir } = await setup();
  await write("a.md", original);
  const b = await write("b.md", consumer);
  bindGridHandle(b);
  let working = consumer.replace("未着手", "編集中");
  const detach = grid.attach({
    working: () => working,
    notify: () => {},
    replace(old, next) { expect(old).toBe(working); working = next; },
  });
  try {
    await grid.choose();
    const changed = original.replace("10", "155");
    await write("a.md", changed);
    await grid.poll();
    expect(working).toBe(consumer.replace("20", "310").replace("未着手", "編集中"));
    expect(await read("b.md")).toBe(consumer);
    await write("a.md", changed.replace("| A |", "| B | 1 |\n| A |"));
    await grid.poll();
    expect(await read("b.md")).toBe(consumer.replace("B2", "B3").replace("20", "310"));
    expect(working).toBe(consumer.replace("B2", "B3").replace("20", "310").replace("未着手", "編集中"));
    await dir.removeEntry("a.md");
    await grid.poll();
    expect(working).toContain("310<!--");
    expect(working).toContain("@stale");
  } finally { detach(); }
});
