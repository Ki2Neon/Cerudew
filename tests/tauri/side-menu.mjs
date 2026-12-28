import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { invokeTauri } from "./webview.mjs";

const wait = (until, message) => browser.waitUntil(until, { interval: 100, timeout: 15_000, timeoutMsg: message });
const present = (selector, visible = true) => wait(
  () => browser.execute((s, expected) => Boolean(document.querySelector(s)) === expected, selector, visible),
  "Expected " + selector + (visible ? " to appear" : " to disappear"),
);
const click = (selector) => browser.execute(s => document.querySelector(s).click(), selector);
const readWorkspace = async () => (await invokeTauri("get_editor_preferences")).workspace;
const command = id => `.fw-rail [data-command="${id}"]`;
const placement = (id, value) => `.side-menu-editor [data-item="${id}"] [data-placement="${value}"]`;

async function customize() {
  await browser.execute(() => {
    const blank = document.querySelector(".side-menu-spacer");
    const box = blank.getBoundingClientRect();
    blank.dispatchEvent(new MouseEvent("contextmenu", {
      bubbles: true, cancelable: true, button: 2, clientX: box.left + 3, clientY: box.top + 3,
    }));
  });
  await present(".side-menu-editor");
}

async function toggleFiles(from, visible) {
  assert.equal(await browser.execute(selector => {
    const target = document.querySelector(selector);
    target.focus();
    return !target.dispatchEvent(new KeyboardEvent("keydown", {
      key: "e", code: "KeyE", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true,
    }));
  }, from), true, "Ctrl+Shift+E was not handled");
  await present(".fw-tree", visible);
}

/** Verify real Rust-backed preferences, leaving both workspace and rail as found. */
export async function verifySideMenu(shot) {
  const original = await readWorkspace();
  assert.equal(original.showSideMenu, true);
  assert.equal(original.autoOpenOnDocument, false);
  const initial = ["view.filer", "file.recent", "file.memos", "file.templates", "view.settings"];
  const commands = () => browser.execute(() => Array.from(
    document.querySelectorAll(".fw-rail button"), button => button.dataset.command,
  ));
  assert.deepEqual(await commands(), initial);
  await customize();
  await click(placement("view.settings", "bottom"));
  await present(command("view.settings"));
  await click('.side-menu-editor [data-item="view.filer"] .side-menu-add');
  await present(".fw-rail .side-menu-divider");
  await wait(async () => {
    const items = (await readWorkspace()).sideMenuItems;
    return items[1].id.startsWith("separator:") && items.some(i => i.id === "view.settings" && i.placement === "bottom");
  }, "Rust did not persist the placement and divider");
  await shot("side-menu");
  await click(".side-menu-editor .side-menu-delete");
  await click(".side-menu-spacer");
  await present(".side-menu-editor", false);
  await click(command("view.settings"));
  const show = 'input[aria-label="サイドメニューを表示"]';
  const auto = 'input[aria-label="Markdown ファイルを開いたときにファイラーを開く"]';
  await present(show);
  await click(show);
  await click(auto);
  await present(".fw-rail", false);
  await wait(async () => {
    const prefs = await readWorkspace();
    return !prefs.showSideMenu && prefs.autoOpenOnDocument;
  }, "Workspace switches did not reach Rust");
  await click(".menu-navigation__close");
  await present(".editor-shell__overlay", false);
  await toggleFiles(".fw-tree", false);
  await toggleFiles(".section--edit .cm-content", true);
  await click(".cerudew-tools__menu");
  await present('[data-menu-tab="settings"]');
  await click('[data-menu-tab="settings"]');
  await present(show);
  await click(auto);
  await click(show);
  await click(".menu-navigation__close");
  await present(".editor-shell__overlay", false);
  await present(command("view.settings"));
  await customize();
  await click(placement("view.settings", "hidden"));
  await present(command("view.settings"), false);
  await click(placement("view.settings", "bottom"));
  await click(".side-menu-spacer");
  await present(".side-menu-editor", false);
  await wait(async () => isDeepStrictEqual(await readWorkspace(), original), "Workspace preferences were not restored");
  assert.deepEqual(await commands(), initial);
  await present(".fw-tree");
}
