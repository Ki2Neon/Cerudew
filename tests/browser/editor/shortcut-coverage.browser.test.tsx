import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { imageFixture } from "./image-fixture";
import ImageEditor from "../../../src/ui/components/image/ImageEditor";
import { imageGateway } from "../../../src/adapters/tauri/imageEditor";
import App from "../../../src/App";
import "../../../src/App.css";
import { COMMANDS } from "../../../src/domain/shortcuts";
import { loadEditorPreferences, persistEditorPreferences } from "../../../src/infra/editorPreferences";
import { SideMenu } from "../../../src/ui/components/workspace/SideMenu";
import { SubWindowScreen } from "../../../src/ui/screens/SubWindowScreen";
import { ShortcutProvider, useShortcutCommands } from "../../../src/ui/shortcuts";

// Observe the actual handler maps, including entries generated for table actions,
// panels and formatting toggles. Never execute file, print or window operations.
vi.mock(import("../../../src/ui/shortcuts"), async original => {
  const api = await original();
  return { ...api, useShortcutCommands: vi.fn(api.useShortcutCommands) };
});

function registeredIds() {
  const ids = new Set<string>();
  for (const [handlers] of vi.mocked(useShortcutCommands).mock.calls) {
    for (const [id, handler] of Object.entries(handlers)) {
      expect(typeof handler, id).toBe("function");
      ids.add(id);
    }
  }
  return ids;
}

test("web editor, native file pane and subwindow own exactly the commands available in their scopes", async () => {
  const host = document.createElement("div");
  host.id = "root";
  document.body.append(host);
  const root = createRoot(host);
  const initial = await loadEditorPreferences();
  try {
    await persistEditorPreferences({ ...initial, shortcutOverrides: { "file.library": ["F7"], "view.settings": ["F4"] } });
    flushSync(() => root.render(<App />));
    await vi.waitFor(() => expect(host.querySelector(".cerudew-tools")).not.toBeNull(), { timeout: 10_000 });
    const editor = registeredIds();
    expect(editor.delete("view.dismiss")).toBe(true); // Private Escape handler.
    const content = host.querySelector<HTMLElement>(".cm-content")!;
    content.focus();
    await userEvent.keyboard("{F7}");
    await vi.waitFor(() => expect(host.querySelector('.template-dialog[open] [data-library-tab="templates"]')).toBeTruthy());
    await userEvent.click(host.querySelector<HTMLButtonElement>(".library-close")!);
    content.focus();
    await userEvent.keyboard("{F4}");
    await vi.waitFor(() => expect(host.querySelector('[data-menu-tab="settings"][aria-selected="true"]')).toBeTruthy());
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(host.querySelector(".editor-shell__sidebar")).toBeNull());
    // The shortcut dialog is owned by the provider itself.
    content.focus();
    await userEvent.keyboard("{F2}k");
    await vi.waitFor(() => expect(host.querySelector(".shortcut-dialog[open]")).not.toBeNull());
    editor.add("help.shortcuts");
    // The Web editor also owns the library and settings commands. Only the
    // native file pane has a filer to toggle, even if its rail is hidden.
    expect([...editor].sort()).toEqual(
      COMMANDS.filter(c => !["subwindow", "image"].includes(c.scope) && c.id !== "view.filer").map(c => c.id).sort(),
    );

    flushSync(() => root.render(null));
    vi.mocked(useShortcutCommands).mockClear();
    const toggle = vi.fn();
    flushSync(() => root.render(
      <ShortcutProvider>
        <SideMenu expanded={false} toggle={toggle} onLibrary={vi.fn()} onSettings={vi.fn()} />
      </ShortcutProvider>,
    ));
    const native = registeredIds();
    expect([...native]).toEqual(["view.filer"]);
    host.querySelector<HTMLElement>(".fw-rail")!.focus();
    await userEvent.keyboard("{Control>}{Shift>}e{/Shift}{/Control}");
    expect(toggle).toHaveBeenCalledOnce();

    flushSync(() => root.render(null));
    vi.mocked(useShortcutCommands).mockClear();
    flushSync(() => root.render(
      <ShortcutProvider subwindow><SubWindowScreen stateKey={null} /></ShortcutProvider>,
    ));
    const second = registeredIds();
    expect([...second].sort()).toEqual(
      COMMANDS.filter(c => c.scope === "subwindow" || c.scope === "preview").map(c => c.id).sort(),
    );
    flushSync(() => root.render(null));
    vi.mocked(useShortcutCommands).mockClear();
    const url = vi.spyOn(imageGateway, "url").mockReturnValue("data:,");
    flushSync(() => root.render(
      <ShortcutProvider>
        <ImageEditor initial={imageFixture(true)} requestClose={{ current: null }} afterSave={async () => {}} closed={vi.fn()} />
      </ShortcutProvider>,
    ));
    const image = registeredIds();
    url.mockRestore();
    expect([...image].sort()).toEqual(COMMANDS.filter(c => c.scope === "image").map(c => c.id).sort());
    expect(new Set([...editor, ...native, ...second, ...image]).size).toBe(COMMANDS.length);
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    await persistEditorPreferences(initial);
  }
});
