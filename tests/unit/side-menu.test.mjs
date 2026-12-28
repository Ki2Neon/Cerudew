import { expect, test } from "vitest";
import { EditorPreferencesController } from "../../src/application/editorPreferences/editorPreferencesController.ts";
import { COMMANDS, resolveShortcuts, validateShortcut } from "../../src/domain/shortcuts.ts";
import { sideMenuLabels } from "../../src/i18n/sideMenu.ts";
import { normalize_editor_preferences_json, update_workspace_preferences_json } from "../../src/wasm/pkg/cerudew_web.js";

const normalize = state => JSON.parse(normalize_editor_preferences_json(JSON.stringify(state), false));
const updateWorkspace = (state, action) =>
  JSON.parse(update_workspace_preferences_json(JSON.stringify(state), JSON.stringify(action)));

test("old preferences gain the bottom settings gear and preserve explicit overrides when shortcuts change", () => {
  const legacy = normalize({ appFontId: "Inter", shortcutOverrides: { "file.new": ["F7"] } });
  const { workspace } = legacy;
  expect(workspace.showSideMenu).toBe(true);
  expect(workspace.autoOpenOnDocument).toBe(false);
  expect(workspace.sideMenuItems.filter(item => item.placement !== "hidden")).toEqual(
    [...["view.filer", "file.recent", "file.memos", "file.templates"].map(id => ({ id, placement: "top" })),
      { id: "view.settings", placement: "bottom" }],
  );
  expect(workspace.sideMenuItems).toHaveLength(18);
  const ids = new Set(COMMANDS.filter(command => command.scope === "global").map(command => command.id));
  for (const { id } of workspace.sideMenuItems) expect(ids.has(id), id).toBe(true);
  expect(resolveShortcuts(legacy.shortcutOverrides)["view.filer"]).toEqual(["Mod+Shift+E"]);
  expect(resolveShortcuts(legacy.shortcutOverrides)["image.open"]).toEqual(["Mod+E"]);
  expect(validateShortcut("view.settings", "Ctrl+E", {}).conflicts).toEqual(["image.open"]);
  const next = normalize({ ...legacy, shortcutOverrides: { "view.filer": ["F7"], "view.settings": ["Mod+E"] } });
  expect(next.shortcutOverrides).toEqual({ "view.filer": ["F7"], "view.settings": ["Mod+E"], "image.open": [] });
  expect(next.workspace).toEqual(workspace);
});

test("Rust workspace intents round trip through the preferences controller without touching unrelated settings", () => {
  const controller = new EditorPreferencesController({
    preferencesGateway: { normalize, updateWorkspace }, windowsStartupTrayResidentGateway: {},
  });
  const initial = normalize({ systemFontSizePx: 21, memoDirectory: "/memos", shortcutOverrides: { "file.open": ["F7"] } });
  let current = initial;
  const dispatch = action => { current = controller.changeWorkspace(current, action); };
  dispatch({ kind: "insertSeparator", after: "view.filer" });
  const separator = current.workspace.sideMenuItems[1].id;
  expect(separator).toMatch(/^separator:/u);
  dispatch({ kind: "move", id: separator, target: "file.memos", after: true });
  dispatch({ kind: "place", id: "view.settings", placement: "bottom" });
  dispatch({ kind: "showSideMenu", visible: false });
  dispatch({ kind: "autoOpenOnDocument", enabled: true });
  const saved = normalize(current);
  expect(saved).toEqual(current);
  expect(saved.workspace.sideMenuItems[3]).toEqual({ id: separator, placement: "top" });
  expect(saved.workspace.sideMenuItems).toContainEqual({ id: "view.settings", placement: "bottom" });
  expect(saved.workspace).toMatchObject({ showSideMenu: false, autoOpenOnDocument: true });
  dispatch({ kind: "removeSeparator", id: separator });
  dispatch({ kind: "place", id: "view.settings", placement: "hidden" });
  dispatch({ kind: "showSideMenu", visible: true });
  dispatch({ kind: "autoOpenOnDocument", enabled: false });
  expect(normalize(current).workspace.sideMenuItems).toContainEqual({ id: "view.settings", placement: "hidden" });
  dispatch({ kind: "place", id: "view.settings", placement: "bottom" });
  expect(current).toEqual(initial);
  dispatch({ kind: "imageInitialMode", mode: "background" });
  dispatch({ kind: "imageEscapeHold", ms: 15 });
  expect(normalize(current).workspace).toMatchObject({ imageInitialMode: "background", imageEscapeHoldMs: 50 });
  dispatch({ kind: "imageEscapeHold", ms: 5001 });
  expect(normalize(current).workspace.imageEscapeHoldMs).toBe(5000);
  expect(initial.workspace.imageCloseAfterSave).toBe(true);
  dispatch({ kind: "imageCloseAfterSave", enabled: false });
  dispatch({ kind: "imageDrawing", drawing: { ...current.workspace.imageDrawing,
    stroke: 0x4477cc, markerSize: 23, fontSize: 18, headScale: 7, recent: [4, 1, 4, 0xff000000, 8] } });
  expect(normalize(current).workspace).toMatchObject({
    imageCloseAfterSave: false,
    imageDrawing: { stroke: 0x4477cc, markerSize: 23, fontSize: 18, headScale: 7, recent: [4, 1, 8] },
  });
  expect(validateShortcut("image.copy", "Ctrl+C", {}).error).toBeUndefined();
  expect(validateShortcut("image.paste", "Ctrl+C", {}).error).toBeTruthy();
  expect(validateShortcut("file.open", "Ctrl+V", {}).error).toBeTruthy();
});

test("all workspace settings and customization controls have four additional translations", () => {
  for (const variants of Object.values(sideMenuLabels)) {
    expect(variants).toHaveLength(4);
    for (const text of variants) expect(text.trim()).not.toBe("");
  }
});
