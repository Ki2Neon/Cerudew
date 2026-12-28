import { useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../../src/App.css";
import "../../../src/ui/components/workspace/workspace.css";
import { createDefaultEditorPreferences } from "../../../src/adapters/browser/browserRustCore";
import type { WorkspacePreferenceAction } from "../../../src/domain/editorPreferences";
import type { ShortcutOverrides } from "../../../src/domain/shortcuts";
import { setUiLanguage } from "../../../src/i18n";
import { SideMenu } from "../../../src/ui/components/workspace/SideMenu";
import { ShortcutProvider, useShortcutCommands } from "../../../src/ui/shortcuts";
import { WorkspaceSettingsContext } from "../../../src/ui/workspaceSettings";
import { updateWorkspacePreferencesWithWasmSync } from "../../../src/wasm/cerudewWeb";

let dispose = () => {};
afterEach(async () => {
  dispose();
  setUiLanguage("ja");
  await page.viewport(1280, 900);
});
const el = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const button = (id: string) => el(`.fw-rail button[data-command="${id}"]`);
const row = (id: string) => el(`.side-menu-editor [data-item="${id}"]`);
const place = (id: string, position: string) => row(id).querySelector<HTMLElement>(`[data-placement="${position}"]`)!;
const visible = () => [...document.querySelectorAll<HTMLElement>(".fw-rail button")].map(node => node.dataset.command);
const initial = ["view.filer", "file.recent", "file.memos", "file.templates", "view.settings"];

function mount(overrides: ShortcutOverrides = {}) {
  setUiLanguage("ja");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const events: string[] = [];
  let dispatch!: (action: WorkspacePreferenceAction) => void;
  function Surface() {
    const [value, update] = useState(() => createDefaultEditorPreferences().workspace);
    dispatch = action => update(previous => updateWorkspacePreferencesWithWasmSync(previous, action));
    useShortcutCommands({
      "file.recent": () => events.push("history"),
      "file.memos": () => events.push("memos"),
      "file.templates": () => events.push("templates"),
      "file.library": () => events.push("library"),
      "file.open": () => events.push("open"),
      "view.settings": () => events.push("settings"),
      "help.manual": () => events.push("help"),
    });
    return <WorkspaceSettingsContext.Provider value={{ value, dispatch }}>
      <div className="fw-host" data-file-workspace="" style={{ height: "90vh" }}>
        <SideMenu expanded={false} toggle={() => events.push("toggle")}
          onLibrary={() => events.push("library")} onSettings={() => events.push("settings")} />
        <div className="fw-tree" tabIndex={0} onKeyDown={event => {
          if (event.key === "F2" || (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "n")) {
            event.preventDefault();
            events.push("local");
          }
        }} />
      </div>
      <button id="outside" style={{ position: "fixed", top: 8, right: 8 }} type="button">Outside</button>
      <dialog id="preview" />
    </WorkspaceSettingsContext.Provider>;
  }
  dispose = () => { flushSync(() => root.unmount()); host.remove(); };
  flushSync(() => root.render(<ShortcutProvider overrides={overrides} onChange={vi.fn()}><Surface /></ShortcutProvider>));
  return {
    events,
    change: (action: WorkspacePreferenceAction) => flushSync(() => dispatch(action)),
  };
}

async function customize() {
  await userEvent.click(el(".side-menu-spacer"), { button: "right" });
  await vi.waitFor(() => expect(el(".side-menu-editor")).toBeTruthy());
}

test("hiding the side menu frees its full width and showing it restores the custom icon size", () => {
  const { change } = mount();
  const host = el(".fw-host");
  host.style.setProperty("--sidebar-rail-icon-size", "40px");
  const treeOffset = () => el(".fw-tree").getBoundingClientRect().left - host.getBoundingClientRect().left;
  expect(treeOffset()).toBe(59);
  change({ kind: "showSideMenu", visible: false });
  expect(treeOffset()).toBe(0);
  change({ kind: "showSideMenu", visible: true });
  expect(treeOffset()).toBe(59);
  expect(el(".fw-rail .fw-icon").getBoundingClientRect().width).toBe(40);
});

test("the icon-only rail dispatches the correct tabs and obeys remaps even with the entire rail hidden", async () => {
  const { events, change } = mount({
    "file.templates": ["F7"], "file.library": ["F4"], "view.settings": ["Mod+Alt+S"],
    "file.open": ["Mod+Shift+N"],
  });
  expect(visible()).toEqual(initial);
  for (const id of initial) {
    expect(button(id).textContent).toBe("");
    expect(button(id).querySelector("svg")).toBeTruthy();
    await userEvent.click(button(id));
  }
  expect(button("view.filer").title).toContain("Ctrl+Shift+E");
  expect(button("file.templates").title).toContain("F7");
  expect(events).toEqual(["toggle", "history", "memos", "templates", "settings"]);
  await customize();
  await userEvent.keyboard("{Control>}{Shift>}e{/Shift}{/Control}");
  expect(events).toHaveLength(5);
  change({ kind: "showSideMenu", visible: false });
  expect(el(".fw-rail")).toBeNull();
  expect(el(".side-menu-editor")).toBeNull();
  const preview = el("#preview") as HTMLDialogElement;
  preview.show();
  el(".fw-tree").focus();
  await userEvent.keyboard("{F2}");
  expect(el(".shortcut-prefix")).toBeNull();
  await userEvent.keyboard("{Control>}{Shift>}n{/Shift}{/Control}{F7}");
  expect(events.slice(-3)).toEqual(["local", "local", "templates"]);
  await userEvent.keyboard("{Control>}{Shift>}e{/Shift}{/Control}");
  expect(events[events.length - 1]).toBe("toggle");
  el("#outside").focus();
  await userEvent.keyboard("{F7}{F4}{Control>}{Alt>}s{/Alt}{/Control}");
  expect(events.slice(-3)).toEqual(["templates", "library", "settings"]);
  preview.close();
  preview.showModal();
  await userEvent.keyboard("{Control>}{Shift>}e{/Shift}{/Control}");
  expect(events[events.length - 1]).toBe("settings");
  preview.close();
  change({ kind: "showSideMenu", visible: true });
  expect(visible()).toEqual(initial);
  expect(el(".side-menu-editor")).toBeNull();
});

test("context controls remain open, reorder commands and dividers, and dismiss outside or on Escape", async () => {
  const { events } = mount();
  await customize();
  expect(document.querySelectorAll(".side-menu-row")).toHaveLength(18);
  expect(document.querySelectorAll(".side-menu-row [aria-checked=true]")).toHaveLength(18);
  expect(el(".side-menu-editor").textContent).not.toMatch(/著作権|更新の確認|Cerudewについて/u);
  await userEvent.click(place("view.settings", "bottom"));
  await userEvent.click(place("file.recent", "hidden"));
  await userEvent.click(place("file.open", "top"));
  expect(visible()).toEqual(["view.filer", "file.memos", "file.templates", "file.open", "view.settings"]);
  expect(el(".fw-rail").getBoundingClientRect().bottom - button("view.settings").getBoundingClientRect().bottom)
    .toBeLessThan(10);
  await userEvent.click(row("file.memos").querySelector(".side-menu-add")!);
  const separator = el(".side-menu-delete").closest<HTMLElement>("[data-item]")!.dataset.item!;
  expect(button("file.memos").nextElementSibling).toBe(el(".side-menu-divider"));
  await userEvent.dragAndDrop(row(separator).querySelector(".side-menu-grip")!, row("view.filer"), {
    targetPosition: { x: 10, y: 3 },
  });
  await vi.waitFor(() => expect(el(".fw-rail").firstElementChild).toBe(el(".side-menu-divider")));
  await userEvent.dragAndDrop(row("file.open").querySelector(".side-menu-grip")!, row("view.filer"), {
    targetPosition: { x: 10, y: 3 },
  });
  await vi.waitFor(() => expect(visible()[0]).toBe("file.open"));
  await userEvent.click(row(separator).querySelector(".side-menu-delete")!);
  expect(el(".side-menu-divider")).toBeNull();
  row("file.open").querySelector<HTMLElement>(".side-menu-grip")!.focus();
  await userEvent.keyboard("{ArrowDown}");
  expect(visible().slice(0, 2)).toEqual(["view.filer", "file.open"]);
  place("file.open", "top").focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(place("file.open", "bottom").getAttribute("aria-checked")).toBe("true");
  await userEvent.click(el("#outside"));
  expect(el(".side-menu-editor")).toBeNull();
  await userEvent.click(button("view.settings"));
  expect(events).toEqual(["settings"]);
  await customize();
  expect(place("file.recent", "hidden").getAttribute("aria-checked")).toBe("true");
  await userEvent.keyboard("{Escape}");
  expect(el(".side-menu-editor")).toBeNull();
  expect(document.activeElement).toBe(el(".fw-rail"));
});

test("a remapped filer toggle and customizer stay usable on a short, narrow display", async () => {
  await page.viewport(320, 460);
  const { events } = mount({ "view.filer": ["F7"] });
  el(".fw-tree").focus();
  await userEvent.keyboard("{Control>}{Shift>}e{/Shift}{/Control}{F7}");
  expect(events).toEqual(["toggle"]);
  await customize();
  for (const language of ["en", "ko", "vi", "zh", "ja"] as const) {
    flushSync(() => setUiLanguage(language));
    const editor = el(".side-menu-editor");
    const rect = editor.getBoundingClientRect();
    expect(rect.left).toBeGreaterThanOrEqual(0);
    expect(rect.right).toBeLessThanOrEqual(innerWidth);
    expect(rect.bottom).toBeLessThanOrEqual(innerHeight);
    expect(el(".side-menu-list").scrollWidth).toBe(el(".side-menu-list").clientWidth);
    if (language !== "ja") expect(editor.textContent).not.toMatch(/[ぁ-んァ-ヶ]/u);
  }
  await userEvent.click(place("view.settings", "bottom"));
  expect(button("view.settings")).toBeTruthy();
});
