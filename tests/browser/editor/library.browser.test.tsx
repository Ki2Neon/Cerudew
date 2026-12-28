import { useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../../src/App.css";
import { getUiLanguage, setUiLanguage } from "../../../src/i18n";
import type { LibraryTab } from "../../../src/domain/library";
import { readLibraryTab } from "../../../src/adapters/browser/browserLibrary";
import { searchSavedMemos } from "../../../src/adapters/tauri/tauriMemoGateway";
import { observeLibraryCounts, openMarkdownDocumentFolder, previewLibraryDocument, searchRecentFiles } from "../../../src/adapters/tauri/tauriLibrary";
import LibraryDialog from "../../../src/ui/components/TemplateDialog";

vi.mock("../../../src/adapters/tauri/tauriMemoGateway", () => ({ searchSavedMemos: vi.fn() }));

vi.mock("../../../src/adapters/tauri/tauriLibrary", async original => ({
  ...await original<typeof import("../../../src/adapters/tauri/tauriLibrary")>(),
  observeLibraryCounts: vi.fn(() => () => {}),
  openMarkdownDocumentFolder: vi.fn(async () => {}),
  previewLibraryDocument: vi.fn(),
  searchRecentFiles: vi.fn(),
}));

const files = [
  { fileName: "議事録.md", filePath: "C:/Documents/開発定例/議事録.md" },
  { fileName: "議事録.md", filePath: "C:/Documents/企画会議/議事録.md" },
  { fileName: "取扱説明書.md", filePath: "C:/Documents/取扱説明書.md" },
];
const original = getUiLanguage();
let dispose: () => void;

function mount(initialPreviewMode: "standard" | "a4" = "standard") {
  vi.mocked(searchRecentFiles).mockResolvedValue(files);
  const open = vi.fn(async () => true);
  const confirm = vi.fn(() => true);
  const close = vi.fn();
  function Host() {
    const [tab, setTab] = useState<LibraryTab>("recent");
    return <LibraryDialog tab={tab} initialPreviewMode={initialPreviewMode} onTabChange={setTab} onOpen={open} onClose={close}
      savedMemosRevision={0} memoDirectory={null} initialName="sample"
      confirmDiscard={confirm} prepare={async () => null} apply={async () => {}} />;
  }
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  setUiLanguage("ja");
  flushSync(() => root.render(<Host />));
  dispose = () => { flushSync(() => root.unmount()); host.remove(); };
  return { dialog: host.querySelector("dialog")!, open, confirm, close };
}

afterEach(() => {
  dispose();
  setUiLanguage(original);
  vi.resetAllMocks();
});

test("folder counts follow the selected library without blocking rows or showing zeroes", async () => {
  vi.mocked(searchSavedMemos).mockResolvedValue([files[1]]);
  vi.mocked(previewLibraryDocument).mockResolvedValue("# Test");
  const stop = vi.fn();
  let publish!: Parameters<typeof observeLibraryCounts>[1];
  vi.mocked(observeLibraryCounts).mockImplementation((_paths, update) => {
    publish = update;
    return stop;
  });
  const { dialog } = mount();
  await vi.waitFor(() => expect(dialog.querySelectorAll(".library-files li button")).toHaveLength(3));
  await vi.waitFor(() => expect(publish).toBeDefined());
  const counts = { markdown: 3, image: 0, video: 1, model: 0, other: 2, incomplete: false };
  const row = () => dialog.querySelector<HTMLButtonElement>(`li button[title="${files[1].filePath}"]`)!;
  const labels = () => [...row().querySelectorAll<HTMLElement>(".library-count")].map(item => {
    expect(item.querySelector("svg")).toBeTruthy();
    expect(item.title).toBe(item.getAttribute("aria-label"));
    return item.title;
  });
  expect(labels()).toEqual([]);
  publish({ paths: [files[1].filePath], counts });
  await vi.waitFor(() => expect(labels()).toEqual([".md 3", "動画 1", "その他 2"]));
  expect(row().querySelector(".library-counts")!.getBoundingClientRect().top)
    .toBeGreaterThanOrEqual(row().querySelector(".template-name")!.getBoundingClientRect().bottom - 1);
  const previous = publish;
  dialog.querySelector<HTMLButtonElement>('[data-library-tab="memos"]')!.click();
  await vi.waitFor(() => expect(publish).not.toBe(previous));
  expect(stop).toHaveBeenCalled();
  expect(labels()).toEqual([]);
  publish({ paths: [files[1].filePath], counts: { ...counts, image: 4, incomplete: true } });
  await vi.waitFor(() => expect(labels()).toEqual([".md 3", "画像 4", "動画 1", "その他 2"]));
  expect(row().querySelector('[aria-label="一部のファイルを集計できませんでした。"]')).toBeTruthy();
});

test("Tab cycles the three libraries and arrows move the preview without opening a document", async () => {
  vi.mocked(searchSavedMemos).mockResolvedValue([files[2], files[0]]);
  vi.mocked(previewLibraryDocument).mockImplementation(async path => "# " + path);
  const { dialog, open, confirm } = mount();
  const tab = () => dialog.querySelector<HTMLButtonElement>('[data-library-tab][aria-pressed="true"]')?.dataset.libraryTab;
  const selected = () => dialog.querySelector<HTMLButtonElement>('.template-list button[aria-pressed="true"]');
  const preview = () => dialog.querySelector(".template-sheet h1")?.textContent;
  await vi.waitFor(() => expect(preview()).toBe(files[0].filePath));
  await userEvent.keyboard("{ArrowDown}");
  await vi.waitFor(() => expect(preview()).toBe(files[1].filePath));
  expect(document.activeElement).toBe(selected());
  await userEvent.keyboard("{Tab}");
  expect(tab()).toBe("memos");
  await vi.waitFor(() => expect(preview()).toBe(files[2].filePath));
  await userEvent.keyboard("{ArrowDown}{ArrowDown}");
  await vi.waitFor(() => expect(preview()).toBe(files[0].filePath));
  expect(document.activeElement).toBe(selected());
  await userEvent.keyboard("{ArrowUp}");
  await vi.waitFor(() => expect(preview()).toBe(files[2].filePath));
  await userEvent.keyboard("{Tab}");
  expect(tab()).toBe("templates");
  const entries = dialog.querySelectorAll<HTMLButtonElement>("[data-template]");
  const title = () => dialog.querySelector(".template-preview-title strong")?.textContent;
  await userEvent.keyboard("{ArrowDown}");
  expect(selected()).toBe(entries[1]);
  expect(title()).toBe(entries[1].querySelector(".template-name")?.textContent);
  await userEvent.keyboard("{ArrowUp}{ArrowUp}");
  expect(selected()).toBe(entries[0]);
  expect(title()).toBe(entries[0].querySelector(".template-name")?.textContent);
  await userEvent.keyboard("{Tab}");
  expect(tab()).toBe("recent");
  await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
  expect(tab()).toBe("templates");
  expect(open).not.toHaveBeenCalled();
  expect(confirm).not.toHaveBeenCalled();
});

test("the dialog and its preview grow with a large window, keeping a small margin", async () => {
  vi.mocked(previewLibraryDocument).mockResolvedValue("# 内容");
  const { dialog } = mount();
  const { innerWidth, innerHeight } = window;
  try {
    await vi.waitFor(() => expect(dialog.querySelector(".template-sheet h1")).toBeTruthy());
    const first = dialog.querySelector(".template-preview")!.getBoundingClientRect();
    await page.viewport(1800, 1150);
    const bounds = dialog.getBoundingClientRect();
    const preview = dialog.querySelector(".template-preview")!.getBoundingClientRect();
    expect(bounds.width).toBeGreaterThan(1650);
    expect(bounds.height).toBeGreaterThan(1050);
    expect(bounds.left).toBeGreaterThan(0);
    expect(bounds.top).toBeGreaterThan(0);
    expect(preview.width).toBeGreaterThan(first.width);
    expect(preview.height).toBeGreaterThan(first.height);
    expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
  } finally {
    await page.viewport(innerWidth, innerHeight);
  }
});

test("selection, folder, preview and open use the same path even with late reads and duplicate names", async () => {
  let late!: (text: string) => void;
  vi.mocked(previewLibraryDocument)
    .mockImplementationOnce(() => new Promise(resolve => { late = resolve; }))
    .mockResolvedValueOnce("# 企画会議\n\n## 議題\n\n- 企画書の確認\n- 次回の日程\n\n![外部画像](https://example.invalid/photo.png)")
    .mockResolvedValueOnce(null);
  const { dialog, open, confirm, close } = mount();
  await vi.waitFor(() => expect(dialog.querySelectorAll('ul[aria-label="履歴"] button')).toHaveLength(3));
  const rows = dialog.querySelectorAll<HTMLButtonElement>("li button");
  expect(readLibraryTab()).toBe("recent");
  expect(document.activeElement).toBe(dialog.querySelector('input[type="search"]'));
  expect([...dialog.querySelectorAll("[data-library-tab]")].map(item => item.textContent))
    .toEqual(["履歴", "メモ", "テンプレート"]);
  expect(getComputedStyle(dialog.querySelector('[data-library-tab="recent"]')!).backgroundColor)
    .not.toBe(getComputedStyle(dialog.querySelector('[data-library-tab="memos"]')!).backgroundColor);
  expect(dialog.querySelector("nav")).toBeNull();
  await userEvent.click(rows[1]);
  await vi.waitFor(() => expect(dialog.querySelector(".template-sheet h1")?.textContent).toBe("企画会議"));
  late("# 古い内容");
  await userEvent.click(dialog.querySelector<HTMLButtonElement>(".library-file-actions button")!);
  expect(openMarkdownDocumentFolder).toHaveBeenCalledWith(files[1].filePath);
  expect(dialog.querySelector(".template-sheet img")).toBeNull();
  expect(dialog.querySelector(".template-sheet h1")?.textContent).toBe("企画会議");
  expect(open).not.toHaveBeenCalled();
  expect(confirm).not.toHaveBeenCalled();
  await userEvent.click(rows[2]);
  await vi.waitFor(() => expect(dialog.textContent).toContain("大きなファイル"));
  confirm.mockReturnValueOnce(false);
  await userEvent.keyboard("{Enter}");
  expect(close).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
  await userEvent.dblClick(rows[2]);
  expect(open).toHaveBeenCalledExactlyOnceWith(files[2]);
  expect(close).toHaveBeenCalledOnce();
});

test("refocusing reloads both full and filtered history, ignoring a late response", async () => {
  vi.mocked(previewLibraryDocument).mockResolvedValue("# 文書");
  const { dialog } = mount();
  const paths = () => [...dialog.querySelectorAll<HTMLButtonElement>("li button")].map(row => row.title);
  await vi.waitFor(() => expect(paths()).toHaveLength(3));
  expect(searchRecentFiles).toHaveBeenCalledWith("");
  let finish!: (items: typeof files) => void;
  vi.mocked(searchRecentFiles).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  window.dispatchEvent(new Event("focus"));
  vi.mocked(searchRecentFiles).mockResolvedValue([files[2]]);
  await userEvent.fill(dialog.querySelector<HTMLInputElement>("input")!, "取扱");
  await vi.waitFor(() => expect(paths()).toEqual([files[2].filePath]));
  finish(files);
  vi.mocked(searchRecentFiles).mockResolvedValue([]);
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(() => expect(dialog.textContent).toContain("一致する項目なし"));
  expect(searchRecentFiles).toHaveBeenLastCalledWith("取扱");
  await userEvent.clear(dialog.querySelector<HTMLInputElement>("input")!);
  await vi.waitFor(() => expect(dialog.textContent).toContain("履歴なし"));
});

test("paper and standard previews share the offline filter and keep the mode across files and tabs", async () => {
  vi.mocked(previewLibraryDocument).mockResolvedValue("# 本文\n\n![画像](https://example.invalid/image.png)\n\n<!-- --- -->\n\n次");
  const { dialog } = mount("a4");
  const mode = (name: string) => dialog.querySelector<HTMLButtonElement>(`[data-preview-mode="${name}"]`)!;
  await vi.waitFor(() => expect(dialog.querySelectorAll(".template-paper .preview-section__page-frame")).toHaveLength(2));
  expect(dialog.querySelector(".template-paper img")).toBeNull();
  expect(mode("a4").getAttribute("aria-pressed")).toBe("true");
  await userEvent.click(mode("standard"));
  await vi.waitFor(() => expect(dialog.querySelector(".template-sheet h1")?.textContent).toBe("本文"));
  expect(dialog.querySelector(".template-sheet img")).toBeNull();
  await userEvent.click(dialog.querySelectorAll<HTMLButtonElement>("li button")[1]);
  await vi.waitFor(() => expect(mode("standard").getAttribute("aria-pressed")).toBe("true"));
  await userEvent.click(dialog.querySelector<HTMLButtonElement>('[data-library-tab="templates"]')!);
  expect(mode("standard").getAttribute("aria-pressed")).toBe("true");
  await userEvent.click(mode("a4"));
  await userEvent.click(dialog.querySelector<HTMLButtonElement>('[data-library-tab="recent"]')!);
  await vi.waitFor(() => expect(mode("a4").getAttribute("aria-pressed")).toBe("true"));
});

test("the file list and preview fit a narrow window in every UI language", async () => {
  vi.mocked(previewLibraryDocument).mockResolvedValue("# 定例会");
  const { dialog } = mount();
  const { innerWidth, innerHeight } = window;
  try {
    await page.viewport(320, 640);
    await vi.waitFor(() => expect(dialog.querySelector(".template-sheet h1")).toBeTruthy());
    for (const language of ["ja", "en", "zh", "ko", "vi"] as const) {
      flushSync(() => setUiLanguage(language));
      expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
      const list = dialog.querySelector(".template-list")!.getBoundingClientRect();
      const preview = dialog.querySelector(".template-sheet")!.getBoundingClientRect();
      expect(list.height).toBeGreaterThan(30);
      expect(preview.top).toBeGreaterThanOrEqual(list.bottom);
      expect(preview.height).toBeGreaterThan(100);
    }
  } finally {
    await page.viewport(innerWidth, innerHeight);
  }
});

test("arrow keys switch the library toolbar and only templates have a second selector", async () => {
  vi.mocked(previewLibraryDocument).mockResolvedValue("# 定例会");
  const { dialog } = mount();
  await userEvent.click(dialog.querySelector<HTMLButtonElement>('[data-library-tab="recent"]')!);
  await userEvent.keyboard("{ArrowLeft}");
  await vi.waitFor(() => expect(dialog.querySelector("nav")?.textContent).toContain("ユーザーテンプレート"));
  expect(readLibraryTab()).toBe("templates");
  expect(dialog.querySelector(".library-files")).toBeNull();
  await userEvent.keyboard("{ArrowRight}");
  expect(readLibraryTab()).toBe("recent");
  expect(dialog.querySelector("nav")).toBeNull();
});
