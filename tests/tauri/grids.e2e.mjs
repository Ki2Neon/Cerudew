import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { invokeTauri, snapshot } from "./webview.mjs";

const dir = join(process.env.CERUDEW_E2E_RUN_ROOT, "grids-workspace");
const disk = name => readFileSync(join(dir, name), "utf8");
const grid = (table, cell) => '.kg-block[data-grid="' + table + '"] .kg-cell[aria-label="' + cell + '"]';
const wait = (check, timeoutMsg) => browser.waitUntil(check, { timeout: 25000, interval: 120, timeoutMsg });
const value = (table, cell) => browser.execute(selector => document.querySelector(selector)?.textContent, grid(table, cell));
const expectCell = (table, address, expected) => wait(async () => await value(table, address) === expected, address + " should show " + expected);
const click = (table, address) => browser.execute(selector => {
  const el = document.querySelector(selector);
  el.scrollIntoView({ block: "nearest" });
  for (const type of ["pointerdown", "pointerup"]) el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true }));
}, grid(table, address));
const key = (key, ctrlKey = false) => browser.execute((key, ctrlKey) => {
  return !document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey, bubbles: true, cancelable: true }));
}, key, ctrlKey);
async function change(table, address, next, commit = true) {
  await click(table, address);
  assert.equal(await key("F2"), true);
  const edited = await browser.execute((next, commit) => {
    const input = document.querySelector(".kg-input");
    if (!input) return false;
    input.value = next;
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    if (commit) input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    return true;
  }, next, commit);
  assert.ok(edited);
}
async function request(intent) {
  return browser.execute(intent => {
    const key = document.querySelector(".section--edit [data-e2e-document-key]")?.dataset.e2eDocumentKey;
    return window.__TAURI__.core.invoke("grid_workspace", { sessionId: key?.split(":")[0], intent })
      .catch(error => ({ failed: JSON.stringify(error) }));
  }, intent);
}
async function save() {
  assert.equal(await key("s", true), true);
  await wait(async () => !(await snapshot()).dirty, "The grid edit did not save");
}
describe("Markdown spreadsheet workspace", () => {
  const artifacts = resolve("artifacts/tauri/grids");
  before(async () => {
    mkdirSync(artifacts, { recursive: true });
    await wait(async () => (await browser.getWindowHandles()).includes("main"), "Missing editor");
    await browser.switchToWindow("main");
  });
  it("aligns physical source numbers with table rows only when line numbers are enabled", async () => {
    await expectCell(2, "A2", "560");
    const previous = await invokeTauri("get_editor_preferences");
    const revision = (await snapshot()).documentRevision;
    try {
      await invokeTauri("set_editor_preferences", { editorPreferences: { ...previous, showLineNumbers: true } });
      await wait(() => browser.execute(() => {
        const numbers = [...document.querySelectorAll('.kg-line-numbers[data-table-id="1"] > span')];
        const cells = [...document.querySelectorAll('.kg-block[data-grid="1"] th[scope="row"]')];
        const center = el => { const r = el.getBoundingClientRect(); return (r.top + r.bottom) / 2; };
        return numbers.map(n => n.textContent).join(",") === "6,8,9" &&
          numbers.every((n, i) => Math.abs(center(n) - center(cells[i])) < 1);
      }), "Source numbers are missing or not aligned to their rendered rows");
      await browser.saveScreenshot(join(artifacts, "source-lines.png"));
    } finally {
      await invokeTauri("set_editor_preferences", { editorPreferences: previous });
    }
    await wait(() => browser.execute(on => !!document.querySelector(".kg-line-numbers") === on, previous.showLineNumbers),
      "Line number preference was not restored");
    assert.equal((await snapshot()).documentRevision, revision);
  });
  it("opens the keyboard menu and switches the selected table's mode without a chooser", async () => {
    await expectCell(2, "A2", "560");
    const modes = () => browser.execute(() => [...document.querySelectorAll(".kg-dialect")].map(b => b.textContent));
    assert.deepEqual(await modes(), ["Excel", "Excel"]);
    await click(1, "B2");
    assert.equal(await key("ContextMenu"), true);
    await browser.saveScreenshot(join(artifacts, "menu.png"));
    assert.equal(await browser.execute(() => {
      const menu = document.querySelector(".kg-panel");
      if (!menu || menu.querySelector("button:not(:has(svg))")) return false;
      if (!menu.querySelector(".cerudew-table-menu__hint")?.textContent) return false;
      if (!menu.querySelector('[data-action="table.deleteRow"].is-danger')) return false;
      menu.querySelector('[data-action="dialect"]').click();
      return !document.querySelector(".kg-dialog");
    }), true);
    await wait(async () => (await modes())[0] === "Google", "Table mode was not switched");
    assert.deepEqual(await modes(), ["Google", "Excel"]);
    await expectCell(2, "A2", "560");
    assert.equal(await key("z", true), true);
    await wait(async () => (await modes())[0] === "Excel", "Table undo did not restore the document mode");
  });
  it("isolates history, repairs saved and dirty copies separately and propagates across a temporary root", async () => {
    await expectCell(1, "B2", "100");
    await expectCell(2, "A2", "560");
    const fileList = await request({ kind: "list" });
    assert.ok(fileList.paths?.includes("単価.md"), JSON.stringify(fileList));
    assert.ok(!fileList.paths.includes("../private.md"));
    const outside = await request({ kind: "read", path: "../private.md" });
    assert.ok(outside.failed?.includes("invalid_path"));
    const unnamed = (await request({ kind: "read", path: "無名.md" })).file;
    const named = await request({ kind: "name", path: unnamed.path, version: unnamed.version, table: 0, name: "商品" });
    assert.equal(named.file?.tables[0].name, "商品", JSON.stringify(named));
    assert.match(disk("無名.md"), /table_name:"商品"/);
    assert.ok((await request({ kind: "name", path: unnamed.path, version: unnamed.version, table: 0, name: "旧版" })).failed);

    await change(1, "C2", "4");
    await expectCell(2, "A2", "760");
    await wait(() => browser.execute(() => [...document.querySelectorAll(".section--preview td")]
      .some(c => c.textContent.trim() === "760")), "Preview did not catch up with the edited total");
    await browser.saveScreenshot(join(artifacts, "editor.png"));
    const theme = await invokeTauri("get_theme_preferences");
    await invokeTauri("set_theme_preferences", { themePreferences: { ...theme, appThemeId: "vscode-light" } });
    await wait(() => browser.execute(() => getComputedStyle(document.querySelector(".kg-index")).backgroundColor === "rgb(237, 237, 237)"),
      "The grid did not pick up the light palette");
    await browser.saveScreenshot(join(artifacts, "editor-light.png"));
    await click(2, "A2");
    assert.ok(await key("F2"));
    await wait(() => browser.execute(() => document.querySelector(".kg-input")?.value === "=SUM(明細!D2:D3)" &&
      document.querySelectorAll(".kg-cell.kg-mark").length === 2), "No highlight on the two referenced cells");
    await browser.saveScreenshot(join(artifacts, "formula.png"));
    assert.ok(await key("Escape"));
    await save();
    assert.match(disk("document.md"), /400<!-- c =B2\*C2 -->/);
    await wait(() => disk("報告.md").includes("760<!--") && disk("転記.md").includes("400<!--"), "Closed spreadsheets did not refresh transitively");
    assert.equal(disk("報告.md").replaceAll("\r\n", "").includes("\n"), false);
    await click(1, "C2");
    assert.equal(await key("z", true), true);
    await expectCell(1, "C2", "2");
    assert.equal(await key("y", true), true);
    await expectCell(1, "C2", "4");

    await change(1, "B3", "150");
    await expectCell(2, "A2", "850");
    const price = disk("単価.md").replace("100", "125");
    writeFileSync(join(dir, "単価.md"), price);
    await expectCell(1, "D2", "500");
    await expectCell(2, "A2", "950");
    assert.ok(!disk("document.md").includes("150"));
    assert.ok(disk("document.md").includes("400<!--"));
    writeFileSync(join(dir, "単価.md"), price.replace("| CAN通信", "| 追加 | 999 |\n| CAN通信"));
    await wait(() => disk("document.md").includes("価格表'!B3"), "File-level row insertion did not repair the saved consumer");
    await expectCell(1, "D2", "500");
    await expectCell(1, "B3", "150");
    await expectCell(2, "A2", "950");
    assert.ok(disk("document.md").includes("860<!--"));
    assert.ok(!disk("document.md").includes("150"));
    assert.ok((await snapshot()).dirty);

    // Structural edits from a linked document rebase both branches of the
    // consumer history. Undo only the local edit, not the new price address.
    await click(1, "B3");
    assert.ok(await key("z", true));
    await expectCell(1, "B3", "120");
    await expectCell(1, "D2", "500");
    await expectCell(2, "A2", "860");
    assert.ok(await key("y", true));
    await expectCell(2, "A2", "950");
    const report = join(dir, "報告.md");
    await wait(() => disk("転記.md").includes("500<!--"), "Structural change did not reach indirect links");
    chmodSync(report, 0o444);
    try {
      await click(1, "B3");
      await save();
      assert.ok(disk("document.md").includes("150"));
      await wait(async () => (await request({ kind: "pending" })).pending?.some(p => p.includes("報告.md")), "Read-only dependent was not queued");
      assert.ok(!disk("報告.md").includes("950<!--"));
    } finally {
      chmodSync(report, 0o666);
    }
    await request({ kind: "retry" });
    await wait(() => disk("報告.md").includes("950<!--"), "Pending update did not retry");
    assert.deepEqual((await request({ kind: "pending" })).pending, []);

    // Remove the referenced cell, save the broken reference, then undo
    // across the save boundary. A plain inverse coordinate map is lossy.
    await click(1, "C2");
    await browser.execute(selector => {
      document.querySelector(selector).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      document.querySelector('.kg-panel [data-action="table.deleteRow"]').click();
    }, grid(1, "C2"));
    await expectCell(1, "A2", "USB-PD");
    await save();
    await wait(() => disk("報告.md").includes("=#REF!"), "Deleted source was not marked #REF!");
    await click(1, "C2");
    assert.ok(await key("z", true));
    await expectCell(1, "D2", "500");
    await expectCell(2, "A2", "950");
    await save();
    await wait(() => disk("報告.md").includes("500<!-- c ='[document.md]明細'!D2") && disk("転記.md").includes("500<!--"), "Saved undo did not restore the external reference");
    assert.deepEqual((await request({ kind: "pending" })).pending, []);

    await change(1, "C2", "5", false);
    assert.ok(await key("s", true));
    await wait(() => disk("document.md").includes("625<!-- c =B2*C2"), "Ctrl+S missed the uncommitted cell");
    await expectCell(2, "A2", "1075");
    await wait(() => disk("報告.md").includes("1075<!--"), "Saving a draft should also trigger linked recalculation");
  });
  it("picks a range from a second editor and only reads its saved values", async () => {
    const other = "tray-untitled-1";
    await wait(async () => (await browser.getWindowHandles()).includes(other), "Missing second editor");
    try {
      await browser.switchToWindow(other);
      const recent = '.fw-rail [data-command="file.recent"]';
      await wait(async () => browser.execute(s => !!document.querySelector(s), recent), "No library button");
      await browser.execute(s => document.querySelector(s).click(), recent);
      await wait(async () => browser.execute(() => [...document.querySelectorAll(".library-files li button")]
        .some(button => button.title.endsWith("料金.md"))), "Missing saved price list");
      await browser.execute(() => {
        const row = [...document.querySelectorAll(".library-files li button")].find(button => button.title.endsWith("料金.md"));
        row.click();
        row.dispatchEvent(new MouseEvent("dblclick", { bubbles:true, cancelable:true }));
      });
      await expectCell(1, "B2", "123");
      await change(1, "B2", "900");
      await expectCell(1, "B2", "900");
      await browser.switchToWindow("main");
      await change(2, "B2", "=SUM(", false);
      await browser.switchToWindow(other);
      await browser.execute((first, last) => {
        for (const [type, selector] of [["pointerdown", first], ["pointermove", last], ["pointerup", last]]) {
          const cell = document.querySelector(selector);
          const rect = cell.getBoundingClientRect();
          cell.dispatchEvent(new PointerEvent(type, { clientX: rect.x + 6, clientY: rect.y + 10, buttons: 1, bubbles: true, cancelable: true }));
        }
      }, grid(1, "B2"), grid(1, "B3"));
      await browser.switchToWindow("main");
      await wait(async () => browser.execute(() => document.querySelector(".kg-input")?.value === "=SUM('[料金.md]料金'!B2:B3"), "Cross-window range was not inserted");
      await browser.execute(() => {
        const input = document.querySelector(".kg-input");
        input.value += ")";
        input.dispatchEvent(new InputEvent("input", { bubbles:true }));
        input.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter",bubbles:true,cancelable:true}));
      });
      await expectCell(2, "B2", "579");
      assert.ok(!disk("料金.md").includes("900"));
      await browser.switchToWindow(other);
      await click(1,"B2");
      await save();
      await browser.switchToWindow("main");
      await expectCell(2, "B2", "1356");
      assert.ok(!disk("document.md").includes("[料金.md]"));
    } finally {
      await browser.switchToWindow("main");
    }
  });
  it("repairs saved and working formula links on a file workspace rename", async () => {
    await click(2, "B2");
    await save();
    assert.ok(disk("document.md").includes("[料金.md]"));
    await change(1, "C2", "6");
    await expectCell(2, "A2", "1200");
    const { roots } = (await snapshot()).fileWorkspaces.main;
    const root = roots.find(r => r.path === dir);
    assert.ok(root, JSON.stringify(roots));
    const reply = await invokeTauri("file_workspace_operation", {
      operation: "e2e-rename-grid", policy: "ask",
      action: { kind: "rename", node: { rootId: root.id, relativePath: "料金.md" }, name: "料金表.md" },
    });
    assert.equal(reply.changed, 2, JSON.stringify(reply)); // Renamed source and its saved consumer.
    assert.deepEqual(reply.failures, []);
    await wait(() => disk("document.md").includes("[料金表.md]"), "Saved formula path did not follow the rename");
    assert.ok(disk("document.md").includes("1075<!--"));
    await expectCell(2, "A2", "1200");
    await expectCell(2, "B2", "1356");
    await click(2, "B2");
    assert.ok(await key("F2"));
    await wait(() => browser.execute(() => document.querySelector(".kg-input")?.value.includes("[料金表.md]")), "Editor path did not follow rename");
    assert.ok(await key("Escape"));
    await save();
    assert.ok(disk("document.md").includes("1200<!--"));
    assert.ok(disk("document.md").includes("[料金表.md]"));
    assert.ok(!disk("document.md").includes("[料金.md]"));
  });
  it("keeps per-table history across a persisted source-view preference and back", async () => {
    const revision = (await snapshot()).documentRevision;
    const previous = await invokeTauri("get_editor_preferences");
    assert.equal(previous.inlineTables, true);
    assert.equal(await browser.execute(() => {
      const name = document.querySelector('.kg-block[data-grid="1"] .kg-name');
      name.click();
      const field = document.querySelector(".kg-bar .kg-name-input");
      return field === document.activeElement && field?.value === "明細" && !document.querySelector(".kg-dialog");
    }), true, "The table name should be editable in its own bar");
    assert.ok(await key("Escape"));
    await invokeTauri("set_editor_preferences", { editorPreferences: { ...previous, inlineTables: false } });
    await wait(() => browser.execute(() => document.querySelectorAll(".kg-source-toggle").length === 2 &&
      document.querySelector(".cm-content")?.textContent.includes("[料金表.md]")), "Unable to switch to Markdown");
    assert.equal((await invokeTauri("get_editor_preferences")).inlineTables, false);
    assert.ok(await browser.execute(() => [...document.querySelectorAll(".kg-source-toggle")].every(button =>
      button.closest(".cm-line")?.textContent.includes("table_name:") &&
      !button.closest(".cm-edit-table"))), "The view switches should follow the editable table parameters");
    await browser.saveScreenshot(join(artifacts, "source.png"));
    await invokeTauri("set_editor_preferences", { editorPreferences: previous });
    await expectCell(1, "C2", "6");
    assert.equal((await snapshot()).documentRevision, revision);
    await click(1, "C2");
    assert.ok(await key("z", true));
    await expectCell(1, "C2", "5");
    await expectCell(2, "B2", "1356");
    assert.ok(await key("y", true));
    await expectCell(1, "C2", "6");
    assert.ok(disk("document.md").includes("1200<!--"));
  });
  it("pastes a whole working table across editor windows with only a token and values on the clipboard", async () => {
    await click(1, "A1");
    assert.ok(await key("a", true));
    // Forward only the public clipboard formats. The second WebView must
    // resolve the snapshot from the desktop session, not a shared JS global.
    const data = await browser.execute(() => {
      const clipboardData = new DataTransfer();
      document.activeElement.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData }));
      return Object.fromEntries(clipboardData.types.map(type => [type, clipboardData.getData(type)]));
    });
    assert.deepEqual(Object.keys(data).sort(), ["application/x-cerudew-grid", "text/plain"]);
    assert.match(data["text/plain"], /項目\t単価\t数量\t合計/);
    assert.ok(!data["text/plain"].includes("<!--"));
    assert.match(data["application/x-cerudew-grid"], /^[a-f0-9-]{36}$/);
    try {
      await browser.switchToWindow("tray-untitled-1");
      await expectCell(1, "B2", "900");
      await click(1, "A1");
      await key("Escape");
      await browser.execute(data => {
        const clipboardData = new DataTransfer();
        for (const [type, value] of Object.entries(data)) clipboardData.setData(type, value);
        document.activeElement.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }));
      }, data);
      await wait(() => browser.execute(() =>
        document.querySelector('.kg-table[aria-label="明細"] [aria-label="D2"]')?.title === "=B2*C2"),
      "The second editor did not recover the formula-bearing sheet");
      await key("z", true);
      await wait(() => browser.execute(() => document.querySelectorAll(".kg-table").length === 1),
        "Body undo should remove the entire duplicate");
    } finally {
      await browser.switchToWindow("main");
    }
  });
});
