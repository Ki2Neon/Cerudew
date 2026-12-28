import { EditorView } from "@codemirror/view";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import App from "../../../src/App";
import { setUiLanguage, t } from "../../../src/i18n";
import { loadEditorPreferences, persistEditorPreferences } from "../../../src/infra/editorPreferences";

let dispose = () => {};
afterEach(() => { dispose(); setUiLanguage("ja"); });

async function mount() {
  const host = document.createElement("div");
  host.id = "root";
  document.body.append(host);
  const root = createRoot(host);
  dispose = () => { flushSync(() => root.unmount()); host.remove(); };
  flushSync(() => root.render(<App />));
  await vi.waitFor(() => expect(host.querySelectorAll('.cerudew-tools [role="switch"]')).toHaveLength(3), { timeout: 10000 });
  const toolbar = host.querySelector<HTMLElement>(".cerudew-tools")!;
  const switches = [...toolbar.querySelectorAll<HTMLButtonElement>('[role="switch"]')];
  const states = () => switches.map(b => b.getAttribute("aria-checked") === "true");
  const view = EditorView.findFromDOM(host.querySelector(".cm-content")!)!;
  view.focus();
  return { host, toolbar, switches, states, view };
}

test("the toolbar setting hides only Markdown actions without replacing the editor", async () => {
  setUiLanguage("ja");
  const { host, toolbar, view } = await mount();
  const buttons = () => toolbar.querySelectorAll(".cerudew-tools__markdown button");
  expect(buttons()).toHaveLength(13);
  expect([...buttons()].slice(-4).map(button => button.getAttribute("aria-label")))
    .toEqual(["表", "画像", "動画", "3D モデル"]);
  await userEvent.click(toolbar.querySelector<HTMLButtonElement>(".cerudew-tools__menu")!);
  await userEvent.click(host.querySelector<HTMLButtonElement>('[data-menu-tab="settings"]')!);
  const toggle = () => host.querySelector<HTMLInputElement>('input[aria-label="Markdownの装飾を表示"]')!;
  await vi.waitFor(() => expect(toggle().checked).toBe(true));
  await userEvent.click(toggle().closest("label")!);
  await vi.waitFor(() => expect(buttons()).toHaveLength(0));
  expect(toolbar.querySelector('button[aria-label="太字"]')).toBeTruthy();
  expect(toolbar.querySelector('button[aria-label="挿入"]')).toBeTruthy();
  await userEvent.click(toggle().closest("label")!);
  await vi.waitFor(() => expect(buttons()).toHaveLength(13));
  expect(EditorView.findFromDOM(host.querySelector(".cm-content")!)).toBe(view);
});

test("icon settings size the toolbar and its samples in pixels without resizing the menu or editing text", async () => {
  setUiLanguage("ja");
  const initial = await loadEditorPreferences();
  try {
    const { host, toolbar, view } = await mount();
    const doc = view.state.doc;
    const menu = toolbar.querySelector<HTMLButtonElement>(".cerudew-tools__menu")!;
    const inset = menu.offsetWidth - 18;
    const fontSize = getComputedStyle(menu).fontSize;
    await userEvent.click(menu);
    const search = host.querySelector<HTMLInputElement>('.menu-navigation input[type="search"]')!;
    await userEvent.fill(search, "アイコンサイズ");
    const control = host.querySelector<HTMLElement>(".icon-size-control")!;
    const range = control.querySelector<HTMLInputElement>('input[type="range"]')!;
    const number = control.querySelector<HTMLInputElement>('input[type="number"]')!;
    const reset = control.querySelector("button")!;
    expect(host.querySelectorAll(".icon-size-control")).toHaveLength(1); // No native rail on Web.
    expect(range.getAttribute("aria-label")).toBe("ツールバーのアイコンサイズ");
    const assertSize = (size: number) => {
      expect(range.valueAsNumber).toBe(size);
      expect(number.valueAsNumber).toBe(size);
      expect(menu.offsetWidth).toBe(size + inset);
      expect(getComputedStyle(menu).fontSize).toBe(fontSize);
      const samples = control.querySelectorAll("svg");
      expect(samples).toHaveLength(3);
      const icons = toolbar.querySelectorAll("button > svg:not(.cerudew-tools__arrow)");
      expect(icons.length).toBeGreaterThan(20);
      for (const icon of [...icons, ...samples]) {
        const rect = icon.getBoundingClientRect();
        expect([rect.width, rect.height]).toEqual([size, size]);
      }
      expect(host.querySelector(".menu-navigation__close svg")!.getBoundingClientRect().width).toBe(20);
    };
    assertSize(18);
    expect(reset.disabled).toBe(true);
    range.focus();
    await userEvent.keyboard("{Home}");
    assertSize(12);
    await userEvent.keyboard("{ArrowRight}");
    assertSize(13);
    await userEvent.fill(number, "40");
    assertSize(40);
    await vi.waitFor(async () => expect(await loadEditorPreferences()).toMatchObject({
      toolbarIconSizePx: 40, sidebarIconSizePx: 21,
    }));
    for (const width of [320, 640, 1280]) {
      host.style.width = width + "px";
      expect(toolbar.scrollWidth).toBeLessThanOrEqual(toolbar.clientWidth);
    }
    await userEvent.fill(number, "41");
    await userEvent.keyboard("{Enter}");
    assertSize(40);
    await userEvent.click(reset);
    assertSize(18);
    await vi.waitFor(async () => expect((await loadEditorPreferences()).toolbarIconSizePx).toBe(18));
    expect(view.state.doc.eq(doc)).toBe(true);
  } finally {
    await persistEditorPreferences(initial);
  }
});

test("preview switches share settings with the sidebar and keyboard even while preview is hidden", async () => {
  const { host, toolbar, switches, states, view } = await mount();
  const [visible, paper, colors] = switches;
  const original = states();
  const initialDocument = view.state.doc;
  const selection = view.state.selection;
  expect(visible.title).toContain("F8");
  expect(paper.title).toContain("Shift+F8");
  expect(colors.title).toContain("F2 → T");
  if (original[0]) await userEvent.click(visible);
  await vi.waitFor(() => expect(host.querySelector(".section--preview")).toBeNull());
  await userEvent.click(paper);
  await userEvent.click(colors);
  await vi.waitFor(() => expect(states()).toEqual([false, !original[1], !original[2]]));
  expect(view.hasFocus).toBe(true);
  await userEvent.keyboard("{F8}");
  await vi.waitFor(() => {
    expect(host.querySelector(".section--preview")).not.toBeNull();
    expect(!!host.querySelector(".preview-section__body--a4")).toBe(!original[1]);
    expect(document.documentElement.dataset.previewColors).toBe(original[2] ? "fixed" : "app");
  });
  await userEvent.click(toolbar.querySelector<HTMLButtonElement>(".cerudew-tools__menu")!);
  await vi.waitFor(() => expect(host.querySelector('.editor-shell__sidebar[aria-modal="true"]')).not.toBeNull());
  await userEvent.click(host.querySelector<HTMLButtonElement>('[data-menu-tab="settings"]')!);
  const inputs = switches.map(button =>
    host.querySelector<HTMLInputElement>(`.editor-shell__sidebar input[aria-label="${button.getAttribute("aria-label")}"]`)!);
  expect(inputs.map(input => input.checked)).toEqual(states());
  for (const input of inputs) {
    await userEvent.click(input.closest("label")!);
  }
  await vi.waitFor(() => expect(states()).toEqual([false, original[1], original[2]]));
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(host.querySelector(".editor-shell__sidebar")).toBeNull());
  view.focus();
  await userEvent.keyboard("{Shift>}{F8}{/Shift}{F2}t");
  await vi.waitFor(() => expect(states()).toEqual([false, !original[1], !original[2]]));
  await userEvent.keyboard("{Shift>}{F8}{/Shift}{F2}t");
  if (original[0]) await userEvent.keyboard("{F8}");
  await vi.waitFor(() => expect(states()).toEqual(original));
  expect(view.state.doc.eq(initialDocument)).toBe(true);
  expect(view.state.selection.eq(selection)).toBe(true);
});

test("the paper gear changes only the saved display preference from the toolbar and settings", async () => {
  setUiLanguage("ja");
  const { host, toolbar, switches, view, states } = await mount();
  const initial = states();
  const doc = view.state.doc;
  const gear = toolbar.querySelector<HTMLButtonElement>(".paper-view-button")!;
  expect(switches[1].nextElementSibling).toBe(gear);
  const dialog = () => document.querySelector<HTMLDialogElement>("dialog.paper-view-dialog[open]")!;
  const choice = (index: number) => dialog().querySelectorAll<HTMLInputElement>("input")[index];
  await userEvent.click(gear);
  expect(dialog().getAttribute("aria-label")).toBe("用紙表示設定");
  const wasTwo = choice(1).checked;
  const index = wasTwo ? 0 : 1;
  await userEvent.click(choice(index));
  await vi.waitFor(() => expect(choice(index).checked).toBe(true));
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(dialog()).toBeNull());
  expect(states()).toEqual(initial);
  if (!initial[0]) await userEvent.click(switches[0]);
  if (!initial[1]) await userEvent.click(switches[1]);
  const stack = () => host.querySelector(".preview-section__page-stack");
  await vi.waitFor(() => expect(stack()?.hasAttribute("data-two-pages")).toBe(!wasTwo));
  await userEvent.click(toolbar.querySelector<HTMLButtonElement>(".cerudew-tools__menu")!);
  await userEvent.click(host.querySelector<HTMLButtonElement>('[data-menu-tab="settings"]')!);
  await userEvent.click(host.querySelector<HTMLButtonElement>(".editor-shell__sidebar .paper-view-button")!);
  expect(choice(index).checked).toBe(true);
  await userEvent.click(choice(Number(wasTwo)));
  await vi.waitFor(() => expect(stack()?.hasAttribute("data-two-pages")).toBe(wasTwo));
  await userEvent.click(dialog().querySelector("button")!);
  expect(view.state.doc).toBe(doc);
});

test("all desktop controls stay visible in five languages and remain keyboard accessible in a short pane", async () => {
  const { host, toolbar, switches, states, view } = await mount();
  const shell = host.querySelector<HTMLElement>(".editor-shell")!;
  const grid = host.querySelector<HTMLElement>(".workspace-grid")!;
  const all = [...toolbar.querySelectorAll("button")];
  const original = states();
  for (const language of ["ja", "en", "zh", "ko", "vi"] as const) {
    setUiLanguage(language);
    await vi.waitFor(() => expect(switches[0].getAttribute("aria-label")).toBe(t("プレビューの表示を切り替え", language)));
    expect(switches.map(b => b.textContent)).toEqual([
      t(original[0] ? "表示" : "非表示"), t(original[1] ? "用紙" : "通常"), t(original[2] ? "アプリテーマ色" : "固定色"),
    ]);
    for (const width of [180, 210, 300, 440, 640, 780, 960, 1280, 1370, 1440, 1500, 1570, 1640, 1780]) {
      host.style.width = width + "px";
      expect(toolbar.offsetWidth).toBe(grid.clientWidth);
      expect(toolbar.getBoundingClientRect().bottom).toBeLessThanOrEqual(grid.getBoundingClientRect().top);
      expect(toolbar.scrollWidth).toBeLessThanOrEqual(toolbar.clientWidth);
      expect(toolbar.scrollHeight).toBeLessThanOrEqual(toolbar.clientHeight);
      expect(all.every(button => button.offsetWidth && button.offsetHeight)).toBe(true);
      if (width >= 1280) expect(all[0].offsetTop, language).toBe(switches[2].offsetTop);
      if (width >= 440) expect(new Set(switches.map(button => button.offsetTop)).size).toBe(1);
    }
  }
  host.style.width = "180px";
  shell.style.cssText = "height:160px;min-height:0";
  expect(toolbar.scrollHeight).toBeGreaterThan(toolbar.clientHeight);
  expect(host.querySelector<HTMLElement>(".cerudew-editor-host")!.clientHeight).toBeGreaterThan(30);
  all[0].focus();
  await userEvent.keyboard("{ArrowDown}");
  expect((document.activeElement as HTMLElement).offsetTop).toBeGreaterThan(all[0].offsetTop);
  await userEvent.keyboard("{ArrowUp}");
  expect(document.activeElement).toBe(all[0]);
  await userEvent.keyboard("{End}");
  expect(document.activeElement).toBe(switches[2]);
  expect(toolbar.scrollTop).toBeGreaterThan(0);
  await userEvent.keyboard(" ");
  await vi.waitFor(() => expect(states()[2]).toBe(!original[2]));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(states()[2]).toBe(original[2]));
  view.focus();
  await userEvent.keyboard("{F2}f");
  await vi.waitFor(() => expect(document.querySelector(".cerudew-format-panel")).not.toBeNull());
  const font = toolbar.querySelector<HTMLElement>(".cerudew-tools__font_family")!.getBoundingClientRect();
  const bounds = toolbar.getBoundingClientRect();
  expect(font.top).toBeGreaterThanOrEqual(bounds.top);
  expect(font.bottom).toBeLessThanOrEqual(bounds.bottom);
});
