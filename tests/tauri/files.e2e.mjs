import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { snapshot as readState } from "./webview.mjs";
import { verifySideMenu } from "./side-menu.mjs";

const project = join(process.env.CERUDEW_E2E_RUN_ROOT, "files-workspace");
const archive = join(process.env.CERUDEW_E2E_RUN_ROOT, "files-archive");
const load = (...segments) => readFileSync(join(project, ...segments), "utf8");
const editor = ".section--edit .cm-content";
const artifacts = resolve("artifacts/tauri/files");
// Return the promise to the embedded driver. Operation failures are assertions
// in the conflict tests, so serialize the rejection inside the WebView.
const invoke = (command, args = {}) =>
  browser.execute(
    (cmd, request) => window.__TAURI__.core.invoke(cmd, request).catch((error) => ({ failed: JSON.stringify(error) })),
    command,
    args,
  );
let mainSession;
let otherSession;
async function waitRenderedImage(name) {
  await dom(
    (file) => {
      const image = Array.from(document.querySelectorAll(".section--preview img")).find(
        (element) => !element.closest(".fw-host") && element.alt === "図",
      );
      return image?.complete && image.naturalWidth === 32 && decodeURIComponent(image.src).includes(file);
    },
    "The editor preview did not resolve " + name,
    name,
  ).catch(async (error) => {
    const images = await browser.execute(() =>
      Array.from(document.querySelectorAll(".section--preview img"), (image) => ({
        src: image.getAttribute("src"),
        alt: image.alt,
        width: image.naturalWidth,
        loaded: image.complete,
      })),
    );
    throw new Error(error.message + " " + JSON.stringify(images));
  });
}
const session = (sessionId) => invoke("get_document_session", { sessionId });
// The app-wide diagnostic can be ambiguous when the other window took
// focus during startup. Check the exact session currently bound to CodeMirror.
const boundSessionId = () =>
  browser.execute(() => {
    const column = document.querySelector(".section--edit [data-e2e-document-key]");
    return column?.dataset.e2eDocumentKey.split(":")[0];
  });
const dom = (predicate, message, ...args) =>
  browser.waitUntil(() => browser.execute(predicate, ...args), {
    interval: 100,
    timeout: 20_000,
    timeoutMsg: message,
  });
const click = (selector) => browser.execute((s) => document.querySelector(s).click(), selector);
const input = (selector, content) =>
  browser.execute(
    (s, value) => {
      const field = document.querySelector(s);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    },
    selector,
    content,
  );
const key = (value, options = {}) =>
  browser.execute(
    (key, options) => {
      const el = document.querySelector(".fw-tree");
      el.focus();
      return !el.dispatchEvent(
        new KeyboardEvent("keydown", { key, ...options, bubbles: true, cancelable: true }),
      );
    },
    value,
    options,
  );
const waitRow = (name) =>
  dom(
    (value) => [...document.querySelectorAll(".fw-label")].some((el) => el.textContent === value),
    "Missing " + name,
    name,
  );
async function select(name, modifiers = {}) {
  await waitRow(name);
  await browser.execute(
    (name, mods) => {
      const label = [...document.querySelectorAll(".fw-label")].find((el) => el.textContent === name);
      label.dispatchEvent(new MouseEvent("click", { ...mods, bubbles: true, cancelable: true }));
    },
    name,
    modifiers,
  );
  await dom(
    (value) => document.querySelector(".fw-row[data-focus=true] .fw-label")?.textContent === value,
    "Selection did not reach Rust",
    name,
  );
}
async function rename(name) {
  assert.equal(await key("F2"), true);
  await finishInline(name);
}
async function finishInline(name) {
  await dom(() => document.activeElement?.matches(".fw-tree .fw-name-input"), "Inline input did not get focus");
  await input(".fw-name-input", name);
  await browser.execute(() =>
    document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })),
  );
  await waitRow(name);
}
async function startSearch(query) {
  if (!(await browser.execute(() => !!document.querySelector(".fw-find input")))) {
    assert.equal(await key("f", { ctrlKey: true }), true);
    await dom(() => document.activeElement?.matches(".fw-find input"), "Ctrl+F should focus file search");
  }
  await input(".fw-find input", query);
}
async function menu(target, action) {
  await browser.execute((selector) =>
    document.querySelector(selector).dispatchEvent(
      new MouseEvent("contextmenu", { clientX: 160, clientY: 250, bubbles: true, cancelable: true }),
    ), target);
  const option = '.fw-menu [data-action="' + action + '"]';
  await dom(selector => document.querySelector(selector)?.disabled === false, "Missing " + action, option);
  await click(option);
}
async function shot(name) {
  mkdirSync(artifacts, { recursive: true });
  await browser.saveScreenshot(join(artifacts, name + ".png"));
}
async function zoomPreview(selector) {
  const before = await browser.execute((s) => {
    const media = document.querySelector(s);
    const { left, top, width, height } = media.getBoundingClientRect();
    const event = new WheelEvent("wheel", {
      ctrlKey: true, deltaY: -200, bubbles: true, cancelable: true,
      clientX: left + width / 2, clientY: top + height / 2,
    });
    return { width, handled: !media.dispatchEvent(event), pane: document.querySelector(".fw-panel").offsetWidth };
  }, selector);
  assert.equal(before.handled, true);
  await dom((s, previous) => document.querySelector(s)?.getBoundingClientRect().width > previous.width * 1.1 &&
    document.querySelector(".fw-panel")?.offsetWidth === previous.pane, "Zoom escaped the preview", selector, before);
}
async function swapCollapsedRoots(first, upwards = false) {
  await browser.execute((upwards) => {
    const rows = [...document.querySelectorAll(".fw-row[data-root=true] .fw-label")];
    const [source, target] = upwards ? rows.reverse() : rows;
    const drag = (type, element, buttons) => {
      const { left, top, width, height } = element.getBoundingClientRect();
      source.dispatchEvent(new PointerEvent(type, {
        pointerId: 1, bubbles: true, cancelable: true, button: 0, buttons,
        clientX: left + width / 2, clientY: top + height / 2,
      }));
    };
    drag("pointerdown", source, 1);
    drag("pointermove", target, 1);
    drag("pointerup", target, 0);
  }, upwards);
  await dom((name) => document.querySelector(".fw-row .fw-label")?.textContent === name,
    "Dropped root was not reordered", first);
  await browser.waitUntil(async () => (await readState()).fileWorkspaces["tray-untitled-1"].roots[0].label === first,
    { timeoutMsg: "The second editor did not receive the expected root order" });
}
async function verifyLibraryNavigation() {
  const press = (key, shiftKey = false) => browser.execute((key, shiftKey) =>
    !document.activeElement.dispatchEvent(new KeyboardEvent("keydown", {
      key, shiftKey, bubbles: true, cancelable: true,
    })), key, shiftKey);
  const tab = (name) => dom((id) =>
    document.querySelector('.library-tabs [aria-pressed="true"]')?.dataset.libraryTab === id,
  "Expected library tab " + name, name);
  const rows = ".library-files li button";
  await click('.fw-rail [data-command="file.recent"]');
  await dom((s) => document.querySelectorAll(s).length >= 3, "Missing fixture history", rows);
  await browser.execute((s) => document.querySelector(s).focus(), rows);
  assert.equal(await press("ArrowDown"), true);
  await dom((s) => {
    const row = document.querySelectorAll(s)[1];
    const name = row?.querySelector(".template-name")?.textContent.split(".")[0];
    return name && row.getAttribute("aria-pressed") === "true" &&
      document.querySelector(".template-preview")?.textContent.includes(name);
  }, "The selected history item did not update the preview", rows);
  await shot("library");
  assert.equal(await press("ArrowUp"), true);
  await dom((s) => document.querySelector(s)?.getAttribute("aria-pressed") === "true", "First history item", rows);
  for (const [name, backwards] of [["memos", false], ["templates", false], ["recent", false], ["templates", true]]) {
    assert.equal(await press("Tab", backwards), true);
    await tab(name);
  }
  await click(".library-close");
  await dom(() => !document.querySelector(".template-dialog[open]"), "Library did not close");
}
async function enableAutoOpen() {
  const auto = 'input[aria-label="Markdown ファイルを開いたときにファイラーを開く"]';
  await click(".cerudew-tools__menu");
  await dom(() => !!document.querySelector('[data-menu-tab="settings"]'), "Missing settings tab");
  await click('[data-menu-tab="settings"]');
  await dom((s) => !!document.querySelector(s), "Missing file workspace settings", auto);
  if (!await browser.execute(s => document.querySelector(s).checked, auto)) await click(auto);
  await browser.waitUntil(async () => (await invoke("get_editor_preferences")).workspace.autoOpenOnDocument);
  await click(".menu-navigation__close");
  await dom(() => !document.querySelector(".editor-shell__overlay"), "Settings did not close");
}
const readEditor = (text) =>
  dom((s, t) => document.querySelector(s)?.textContent.includes(t), "Editor missing " + text, editor, text);
const operation = (action) =>
  invoke("file_workspace_operation", { operation: "e2e-" + Date.now(), action, policy: "ask" });
const node = (relativePath, rootId = "p") => ({ relativePath, rootId });

describe("desktop file workspace", () => {
  before(async () => {
    await browser.waitUntil(async () => (await browser.getWindowHandles()).includes("main"));
    await browser.switchToWindow("main");
  });
  it("restores two roots and independent views without changing the active document", async () => {
    await readEditor("# Project");
    await waitRenderedImage("図.png");
    await waitRow("図.png");
    await waitRow("Archive");
    await browser.waitUntil(async () => Object.keys((await readState()).fileWorkspaces).length === 2, {
      timeoutMsg: "The real tray editor did not subscribe to file changes",
    });
    mainSession = await boundSessionId();
    assert.ok(mainSession);
    const initial = await session(mainSession);
    assert.equal(initial.filePath, join(project, "document.md"));
    assert.equal(initial.isDirty, false);
    const initialHistory = await invoke("get_recent_files");
    assert.equal(initialHistory.failed, undefined);
    const external = await invoke("get_external_api_preferences");
    assert.deepEqual(external.roots, [], "Private roots must not be published to REST or MCP");
    assert.equal(await browser.execute(() => document.querySelector(".fw-panel").offsetWidth), 280);
    await dom(() => document.querySelector(".fw-row[data-focus=true] .fw-label")?.textContent === "document.md",
      "Opening the startup document must select its row");
    await verifySideMenu(shot);
    await verifyLibraryNavigation();
    assert.deepEqual(await invoke("get_recent_files"), initialHistory);
    assert.equal(await boundSessionId(), mainSession);
    await click(".fw-preview-toggle");
    await dom(() => !document.querySelector(".fw-bottom"), "Preview did not hide");
    await click(".fw-preview-toggle");
    await dom(() => !!document.querySelector(".fw-bottom"), "Preview did not return");
    await click(".fw-sort-direction");
    await dom(() => document.querySelector(".fw-sort-direction")?.getAttribute("aria-pressed") === "true",
      "Descending order did not reach the panel");
    await click(".fw-sort-direction");
    await dom(() => document.querySelector(".fw-sort-direction")?.getAttribute("aria-pressed") === "false",
      "Ascending order did not reach the panel");
    await menu(".fw-tree", "collapseAll");
    await dom(() => document.querySelectorAll(".fw-row").length === 2 && !!document.querySelector(".fw-bottom"),
      "The empty preview frame must survive collapsing all roots");
    await swapCollapsedRoots("Archive");
    await swapCollapsedRoots("Project");
    await menu(".fw-tree", "followDocument");
    await waitRow("document.md");
    await click(".fw-level-open");
    await waitRow("図.png");
    await click(".fw-level-close");
    await dom(() => ![...document.querySelectorAll(".fw-label")].some(e => e.textContent === "図.png"),
      "Closing one level did not collapse child folders");
    await click(".fw-level-open");
    await waitRow("設計.md");
    await select("設計.md");
    await dom(
      () => document.querySelector(".fw-doc h1")?.textContent === "設計",
      "Isolated Markdown preview",
    );
    await click(".fw-doc");
    await dom(() => !!document.querySelector(".fw-lightbox .fw-preview-tools"), "Markdown lightbox did not open");
    await click(".fw-lightbox .fw-preview-tools button:nth-child(3)");
    await dom(() => document.querySelector(".fw-source")?.textContent.includes("![図]"), "Source view");
    await click(".fw-lightbox .fw-preview-title button");
    await select("図.png");
    await dom(() => document.querySelector(".fw-pixels img")?.naturalWidth === 32, "Image preview from disk");
    await zoomPreview(".fw-preview-inline img");
    assert.equal(await key(" "), true);
    await dom(() => Boolean(document.querySelector(".fw-lightbox[open] img")), "Large preview");
    await zoomPreview(".fw-lightbox img");
    await click(".fw-lightbox .fw-preview-title button");
    await select("sea.webm");
    await dom(() => {
      const video = document.querySelector(".fw-content video");
      return video?.muted && !video.controls && video.videoWidth > 0 && video.paused && video.duration > 0
        && document.querySelector(".fw-video-tools input[type=range]") !== null;
    }, "Video metadata and controls are missing");
    await click(".fw-video-tools button:first-child");
    await dom(() => document.querySelector(".fw-content video")?.currentTime > 0, "Playback did not start");
    await click(".fw-video-tools button:first-child");
    await click(".fw-video-tools button:last-child");
    await dom(() => document.querySelector(".fw-content video")?.muted === false, "Video mute toggle");
    await click(".fw-video-tools button:last-child");
    const seekTo = await browser.execute(() => document.querySelector(".fw-content video").duration / 4);
    await input(".fw-video-tools input[type=range]", String(seekTo));
    await dom((time) => {
      const video = document.querySelector(".fw-content video");
      return video?.muted && !video.seeking && Math.abs(video.currentTime - time) < 0.05;
    }, "Seek failed", seekTo);
    await shot("video");
    const position = await browser.execute(() => document.querySelector(".fw-content video").currentTime);
    await click(".fw-content video");
    await dom((time) => {
      const video = document.querySelector(".fw-lightbox video");
      return video?.muted && video.paused && Math.abs(video.currentTime - time) < 0.05;
    }, "Video position changed on enlargement", position);
    await zoomPreview(".fw-lightbox video");
    await click(".fw-video-tools button:first-child");
    await dom((time) => document.querySelector(".fw-lightbox video")?.currentTime > time, "Playback did not resume", position);
    await click(".fw-lightbox .fw-preview-title button");
    await dom((time) => {
      const video = document.querySelector(".fw-preview-inline video");
      return video?.muted && !video.paused && video.currentTime > time;
    }, "Closing the lightbox interrupted playback", position);
    await click(".fw-video-tools button:first-child");
    await select("gears.glb");
    await dom(() => {
      const viewer = document.querySelector(".fw-content .cerudew-model-viewer[data-cerudew-model-state=ready]");
      if (!viewer?.querySelector("canvas")) return false;
      return Math.abs(viewer.clientHeight - viewer.closest(".fw-content").clientHeight) < 4;
    }, "3D viewer did not fit its pane");
    await key(" ");
    await dom(() => {
      const viewer = document.querySelector(".fw-lightbox .cerudew-model-viewer[data-cerudew-model-state=ready]");
      if (!viewer || viewer.clientWidth < 600 || viewer.clientHeight < 400) return false;
      const { left, bottom } = viewer.getBoundingClientRect();
      return viewer.contains(document.elementFromPoint(left + viewer.clientWidth / 2, bottom - 15));
    }, "Expanded 3D model must be visible and draggable to its lower edge");
    await shot("model");
    await click(".fw-lightbox .fw-preview-title button");
    await select("資料.pdf", { ctrlKey: true });
    await dom(
      () => document.querySelectorAll(".fw-row[aria-selected=true]").length === 2,
      "Multiple selection",
    );
    await select("資料.pdf");
    await dom(
      () => document.querySelector(".fw-content[data-kind=pdf] img")?.naturalWidth > 0,
      "Offline PDF rendering failed",
    );
    await shot("preview");
    await startSearch("Dimension");
    await dom(
      () => document.querySelector(".fw-hit small")?.textContent === "p. 2",
      "Search did not find page 2",
    );
    await click(".fw-hit");
    await dom(() => document.querySelector(".fw-content[data-kind=pdf] img")?.naturalWidth > 0,
      "Page two was not rendered");
    await click(".fw-content[data-kind=pdf] img");
    await dom(
      () => document.querySelector(".fw-preview-tools span")?.textContent === "2 / 2",
      "PDF did not jump to page 2",
    );
    await dom(() => document.querySelector(".fw-lightbox img")?.naturalWidth === 1600, "Full-size PDF");
    await shot("search");
    const pageTwo = await browser.execute(() => document.querySelector(".fw-lightbox img").src);
    await click(".fw-preview-tools button:first-child");
    await dom((old) => {
      const image = document.querySelector(".fw-lightbox img");
      return document.querySelector(".fw-preview-tools span")?.textContent === "1 / 2"
        && image?.naturalWidth === 1600 && image.src !== old;
    }, "PDF page change did not update the rendered page", pageTwo);
    await click(".fw-lightbox .fw-preview-title button");
    await input(".fw-find input", "");
    await waitRow("設計.md");
    const previewed = await readState();
    assert.equal(await boundSessionId(), mainSession);
    const unchanged = await session(mainSession);
    assert.equal(unchanged.revision, initial.revision);
    assert.equal(unchanged.isDirty, false);
    assert.deepEqual(await invoke("get_recent_files"), initialHistory);
    const other = previewed.fileWorkspaces["tray-untitled-1"];
    assert.deepEqual(other.roots, previewed.fileWorkspaces.main.roots);
    assert.equal(other.selectionCount, 0);
    assert.equal(other.total, 2, "Expansion leaked from main to the other editor");
    await browser.switchToWindow("tray-untitled-1");
    try {
      await click(".fw-rail button");
      await select("Project");
      await select("docs");
      await select("設計.md");
      await key("Enter");
      await readEditor("# 設計");
      otherSession = await boundSessionId();
      assert.ok(otherSession && otherSession !== mainSession);
      assert.equal((await readState()).fileWorkspaces.main.focus.name, "資料.pdf");
    } finally {
      await browser.switchToWindow("main");
    }
  });

  it("inserts at the caret, isolates Undo and only duplicates attachments on request", async () => {
    const initial = load("document.md");
    const duplicate = join(project, "資料 (2).pdf");
    for (const [label, fragment, copied] of [
      ["相対リンクを挿入", "[資料.pdf](資料.pdf)", false],
      ["コピーして挿入", "[資料 (2).pdf](", true],
    ]) {
      await select("資料.pdf");
      await browser.execute(() =>
        document
          .querySelector(".fw-row[data-focus=true]")
          .dispatchEvent(
            new MouseEvent("contextmenu", { clientX: 180, clientY: 260, bubbles: true, cancelable: true }),
          ),
      );
      await dom(() => !!document.querySelector(".fw-menu"), "File action menu");
      const onScreen = await browser.execute((text) => {
        const menu = document.querySelector(".fw-menu");
        const rect = menu.getBoundingClientRect();
        [...menu.querySelectorAll("button")].find((el) => el.textContent === text).click();
        return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
      }, label);
      assert.ok(onScreen);
      await readEditor(fragment);
      await browser.waitUntil(async () => (await session(mainSession)).isDirty);
      assert.equal(existsSync(duplicate), copied);
      assert.equal(load("document.md"), initial);
      if (copied) assert.deepEqual(readFileSync(duplicate), readFileSync(join(project, "資料.pdf")));
      await dom(
        () => document.querySelector('.cerudew-tools button[aria-label="元に戻す"]')?.disabled === false,
        "Undo enabled",
      );
      await click('.cerudew-tools button[aria-label="元に戻す"]');
      await browser.waitUntil(async () => (await session(mainSession)).isDirty === false, {
        timeoutMsg: "A single undo must restore the original Markdown",
      });
    }
  });

  it("rebases a dirty session, closed CRLF document and references from another root", async () => {
    const inserted = await browser.execute((selector) => {
      const el = document.querySelector(selector);
      el.focus();
      const range = document.createRange();
      range.selectNodeContents(el.querySelector(".cm-line"));
      range.collapse(false);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
      return document.execCommand("insertText", false, "-UNSAVED");
    }, editor);
    assert.ok(inserted);
    await browser.waitUntil(async () => (await session(mainSession)).isDirty, {
      timeoutMsg: "Mutation did not reach the session",
    });
    await select("図.png");
    await rename("完成図.png");
    await readEditor("![図](images/完成図.png)");
    await waitRenderedImage("完成図.png");
    await readEditor("Project-UNSAVED");
    assert.equal((await session(mainSession)).isDirty, true);
    assert.equal(load("document.md"), "# Project\n\n![図](images/完成図.png)\n\n`[例](images/図.png)`\n");
    assert.equal(load("docs", "設計.md"), '# 設計\r\n\r\n![図](../images/完成図.png "平面図")\r\n');
    assert.equal(
      readFileSync(join(archive, "参照.md"), "utf8"),
      "[図](../files-workspace/images/完成図.png#部品)\n",
    );
    assert.equal(load(".obsidian", "app.json"), '{"preserved":true}');
    assert.equal(
      await browser.execute(() => document.querySelector(".fw-notification")?.textContent ?? ""),
      "",
    );
    renameSync(join(project, "images", "完成図.png"), join(project, "images", "plan.png"));
    await waitRow("plan.png");
    await dom(
      () => document.querySelector(".fw-notification")?.textContent.includes("plan.png"),
      "External rename has no proposal",
    );
    assert.ok(load("document.md").includes("完成図.png"));
    await click(".fw-notification .fw-primary");
    await readEditor("![図](images/plan.png)");
    await waitRenderedImage("plan.png");
    await browser.switchToWindow("tray-untitled-1");
    try {
      await readEditor("../images/plan.png");
      await waitRenderedImage("plan.png");
      await dom(
        () => !document.querySelector(".fw-notification"),
        "An accepted proposal must close in all editors",
      );
      assert.equal((await session(otherSession)).isDirty, false);
    } finally {
      await browser.switchToWindow("main");
    }
    assert.ok(load("docs", "設計.md").includes("../images/plan.png"));
    await readEditor("Project-UNSAVED");
    await shot("updated");
  });

  it("applies collision decisions only to the exact destination and selection confirmed", async () => {
    const file = join(project, "collision.txt");
    writeFileSync(file, "first");
    await select("collision.txt");
    const { selectionRevision } = (await readState()).fileWorkspaces.main;
    await select("plan.png");
    const stale = await operation({
      kind: "delete",
      node: node("collision.txt"),
      selection: selectionRevision,
    });
    assert.match(stale.failed, /stale_selection/);
    assert.equal(load("collision.txt"), "first");
    const action = { kind: "create", directory: false, parent: node(""), name: "collision.txt" };
    for (const policy of ["skip", "keep", "replace"]) {
      const request = { action, operation: "confirmed-" + policy };
      const ask = await invoke("file_workspace_operation", { ...request, policy: "ask" });
      assert.deepEqual(ask.collisions, [file]);
      if (policy === "replace") writeFileSync(file, "changed after confirmation");
      const reply = await invoke("file_workspace_operation", { ...request, policy });
      if (policy === "replace") assert.match(reply.failed, /external_document_changed/);
      else assert.equal(reply.changed, policy === "keep" ? 1 : 0);
    }
    assert.equal(load("collision.txt"), "changed after confirmation");
    assert.equal(load("collision (2).txt"), "");
  });

  it("creates a folder, copies a selection, follows a move and refreshes search", async () => {
    await select("設計.md");
    assert.equal(await key("N", { ctrlKey: true, shiftKey: true }), true);
    await finishInline("sub");
    assert.ok(existsSync(join(project, "docs", "sub")));
    await select("設計.md");
    await select("plan.png", { ctrlKey: true });
    const copied = await operation({
      kind: "transfer",
      node: node("images/plan.png"),
      parent: node("", "a"),
      copy: null,
    });
    assert.equal(copied.changed, 2, JSON.stringify(copied));
    for (const name of ["設計.md", "plan.png"]) assert.ok(existsSync(join(archive, name)));
    const moved = await operation({
      kind: "transfer",
      node: node("docs/sub"),
      parent: node("images"),
      copy: null,
    });
    assert.equal(moved.changed, 1, JSON.stringify(moved));
    assert.ok(existsSync(join(project, "images", "sub")));
    await select("設計.md");
    const docMoved = await operation({
      kind: "transfer",
      node: node("docs/設計.md"),
      parent: node("docs/sub"),
      copy: false,
    });
    assert.ok(docMoved.failed || docMoved.failures?.length, "Destination no longer exists");
    const valid = await operation({
      kind: "transfer",
      node: node("docs/設計.md"),
      parent: node("images/sub"),
      copy: false,
    });
    assert.equal(valid.changed, 2, JSON.stringify(valid));
    assert.ok(load("images", "sub", "設計.md").includes('(../plan.png "平面図")'));
    await startSearch("needle_301");
    await dom(
      () => document.querySelector(".fw-result-count")?.textContent.trim().startsWith("0"),
      "Empty search did not finish",
    );
    writeFileSync(join(project, "note.txt"), "first\nneedle_301\n");
    await dom(
      () => document.querySelector(".fw-hit small")?.textContent === "L2",
      "External create not reflected in search",
    );
    await browser.execute(() => document.querySelector(".fw-find input")
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    await dom(() => !!document.querySelector(".fw-sort-direction"), "Escape did not restore the file toolbar");
    await waitRow("note.txt");
    await readEditor("Project-UNSAVED");
    assert.equal((await session(mainSession)).isDirty, true);
    assert.equal((await session(otherSession)).filePath, join(project, "images", "sub", "設計.md"));
    await select("Archive");
    await rename("Library B");
    await browser.waitUntil(
      async () => (await readState()).fileWorkspaces["tray-untitled-1"].roots[1].label === "Library B",
    );
    await key("Delete");
    await dom(() => !!document.querySelector(".fw-dialog button[type=submit]"), "Root unregister dialog");
    await click(".fw-dialog button[type=submit]");
    await browser.waitUntil(
      async () => (await readState()).fileWorkspaces["tray-untitled-1"].roots.length === 1,
    );
    assert.ok(existsSync(join(archive, "参照.md")));
    await browser.execute(() =>
      document
        .querySelector(".fw-resize-width")
        .dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })),
    );
    await dom(() => document.querySelector(".fw-panel")?.offsetWidth === 296, "Save pane width");
  });
  it("keeps the current document's unregistered parent private, live and temporary", async () => {
    await browser.switchToWindow("tray-untitled-1");
    try {
      const openFromHistory = async (name) => {
        await click('.fw-rail [data-command="file.recent"]');
        await dom((file) => [...document.querySelectorAll(".library-files li button")]
          .some(button => button.title.endsWith(file)), "Missing history entry", name);
        await browser.execute((file) => {
          const row = [...document.querySelectorAll(".library-files li button")].find(button => button.title.endsWith(file));
          row.click();
          row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
        }, name);
        await dom(() => !document.querySelector(".template-dialog[open]"), "Library did not open selected file");
      };
      await click('.fw-rail [data-command="view.filer"]');
      await dom(() => !document.querySelector(".fw-panel"), "File tree still open");
      let previous;
      for (const directory of ["outside-one", "outside-two"]) {
        const name = directory + ".md";
        if (directory === "outside-two") {
          await enableAutoOpen();
          await click('.fw-rail [data-command="view.filer"]');
          await dom(() => !document.querySelector(".fw-panel"), "The panel should start hidden");
        }
        await openFromHistory(name);
        await readEditor("# " + directory);
        await browser.waitUntil(async () =>
          (await readState()).fileWorkspaces["tray-untitled-1"].focus?.name === name,
        { timeoutMsg: "The tree did not follow " + name });
        const summary = (await readState()).fileWorkspaces;
        const pane = summary["tray-untitled-1"];
        assert.equal(summary.main.roots.length, 1);
        assert.equal(pane.roots.length, 2);
        assert.equal(pane.roots[1].temporary, true);
        assert.equal(pane.roots[1].path, join(process.env.CERUDEW_E2E_RUN_ROOT, directory));
        assert.equal(pane.focus.node.rootId, pane.roots[1].id);
        assert.notEqual(pane.roots[1].id, previous);
        previous = pane.roots[1].id;
        if (directory === "outside-one") {
          assert.equal(pane.visible, false);
          await click('.fw-rail [data-command="view.filer"]');
          await waitRow(name);
          await menu(".fw-tree", "collapseAll");
          await dom(() => document.querySelectorAll(".fw-row").length === 2, "Collapse both roots before dragging");
          await swapCollapsedRoots(directory, true);
          await menu(".fw-tree", "followDocument");
          await waitRow(name);
          const reordered = (await readState()).fileWorkspaces;
          assert.equal(reordered["tray-untitled-1"].roots[0].id, previous);
          assert.deepEqual(reordered.main.roots.map(root => root.label), ["Project"]);
        } else {
          assert.equal(pane.visible, true, "An explicit open should honor the auto-open preference");
          await dom(() => !document.querySelector(".fw-notification"),
            "The old temporary root should no longer offer to update links");
        }
        await waitRow(name);
        await menu(".fw-row[data-focus=true]", "newFile");
        await finishInline("local.txt");
        const local = join(pane.roots[1].path, "local.txt");
        assert.equal(readFileSync(local, "utf8"), "");
        await dom(() => document.querySelector(".fw-row[data-focus=true] .fw-label")?.textContent === "local.txt",
          "New file was not selected");
        await readEditor("# " + directory);
        writeFileSync(local, "edited outside " + directory);
        await dom((value) => document.querySelector(".fw-source")?.textContent === value,
          "The selected file preview was not refreshed", "edited outside " + directory);
        if (directory === "outside-one") {
          renameSync(local, join(pane.roots[1].path, "external.txt"));
          await dom(() => document.querySelector(".fw-notification")?.textContent.includes("external.txt"),
            "Missing private rename proposal");
          await browser.switchToWindow("main");
          assert.equal(await browser.execute(() => !!document.querySelector(".fw-notification")), false);
          await browser.switchToWindow("tray-untitled-1");
        }
      }
      await browser.switchToWindow("main");
      const otherFile = await operation({ kind: "open", node: node("outside-two.md", previous) });
      assert.match(otherFile.failed, /unknown_root/);
      await readEditor("Project-UNSAVED");
      assert.deepEqual((await invoke("get_external_api_preferences")).roots, []);
      await click(".fw-sort-direction");
      await dom(() => document.querySelector(".fw-sort-direction")?.getAttribute("aria-pressed") === "true",
        "Save descending sort");
      await click(".fw-preview-toggle");
      await dom(() => !document.querySelector(".fw-bottom"), "Save hidden preview");
      await click('.fw-rail [data-command="view.filer"]');
      await dom(() => !document.querySelector(".fw-panel"), "Save closed panel for automatic startup reveal");
    } finally {
      await browser.switchToWindow("main");
    }
  });
});
