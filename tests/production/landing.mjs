// Exercise the actual production entry points below a Pages-style project path.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { preview } from "vite";

const server = await preview({
  configFile: false, base: "/Cerudew/", build: { outDir: process.argv[2] || "dist" },
  preview: { host: "127.0.0.1", port: 0 },
});
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
try {
  const base = server.resolvedUrls.local[0];
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: "reduce" });
  const errors = [];
  const requests = [];
  context.on("page", page => page.on("pageerror", error => errors.push(error.message)));
  context.on("response", response => {
    if (response.status() >= 400) errors.push(response.url());
  });
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(base).origin) {
      errors.push(url.href);
      return route.abort();
    }
    requests.push(url.pathname);
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const button = name => page.getByRole("button", { name, exact: true });
  const tab = name => page.getByRole("tab", { name, exact: true });
  const storage = () => page.evaluate(() => ({ ...localStorage }));
  const closeDialog = async () => {
    await page.keyboard.press("Escape");
    await page.locator("dialog").waitFor({ state: "detached" });
  };
  await page.goto(base);
  await page.locator(".hero h1").waitFor();
  await page.locator(".screen img").evaluate(image => image.decode());
  assert.equal(await page.locator(".cm-editor").count(), 0);
  assert.deepEqual(requests.filter(url => /\.(wasm|glb|webm)$|browserModelRenderer-/u.test(url)), []);
  const initialStorage = await storage();
  await tab("文書作成").press("ArrowRight");
  assert.equal(await tab("表計算").getAttribute("aria-selected"), "true");
  await button("操作画面を拡大").click();
  await page.keyboard.press("ArrowRight");
  await page.getByRole("dialog").getByText("図解", { exact: false }).waitFor();
  await closeDialog();
  for (const item of await page.getByRole("tab").all()) {
    await item.click();
    await page.locator(".screen img").evaluate(image => image.decode());
  }

  await button("画像を拡大").click();
  await page.locator("dialog img").evaluate(image => image.decode());
  await closeDialog();
  await button("動画を再生").click();
  await page.waitForFunction(() => document.querySelector("dialog video")?.currentTime > 0);
  await closeDialog();
  await button("3Dモデルを回す").click();
  const canvas = page.locator('dialog [data-cerudew-model-frame-state="rendered"] canvas');
  const before = await canvas.screenshot();
  await canvas.hover();
  const { x, y, width, height } = await canvas.boundingBox();
  await page.mouse.down();
  await page.mouse.move(x + width * 0.7, y + height * 0.6, { steps: 5 });
  await page.mouse.up();
  assert.ok(!before.equals(await canvas.screenshot()), "Dragging must change the actual model view");
  await button("視点をリセット").click();
  await closeDialog();

  await page.locator("#demo").scrollIntoViewIfNeeded();
  const input = page.getByRole("textbox", { name: "デモのMarkdown" });
  const output = page.locator(".demo-preview");
  const replace = async text => {
    await input.press("Control+a");
    await page.keyboard.insertText(text);
  };
  await output.locator("h1").waitFor();
  await input.press("Control+Home");
  await input.press("End");
  await page.keyboard.insertText("（更新）");
  await output.locator("h1").getByText(/更新/u).waitFor();
  await button("スライド").click();
  await page.locator(".demo-slides h1").getByText(/更新/u).waitFor();
  await button("次のスライド").click();
  await output.getByText("開催日時").waitFor();
  await button("文書").click();
  await button("チェックリスト").click();
  await output.locator('[data-checked="true"]').first().waitFor();
  await button("表計算").click();
  await output.getByText("8000", { exact: true }).waitFor();
  const table = (await input.locator(".cm-line").allTextContents()).join("\n");
  await replace(table.replace("| 20 |", "| 40 |"));
  await output.getByText("11000", { exact: true }).waitFor();
  await button("サンプルをリセット").click();
  await output.getByText("8000", { exact: true }).waitFor();
  await button("スライド").click();
  await page.locator(".demo-slides").getByText("8000", { exact: true }).waitFor();

  for (const width of [320, 390, 720, 820, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    assert.equal(await page.evaluate(() => document.body.scrollWidth), width);
    assert.equal(await output.evaluate(el => el.scrollHeight <= el.clientHeight + 1), true,
      "The total should fit on the slide at width " + width);
  }
  await button("企画メモ").click();
  await output.locator("h1").getByText(/更新/u).waitFor();
  const local = "# ローカルのみ\n\n![外部画像](https://example.invalid/blocked.png)";
  await replace(local);
  await output.getByText("ローカルのみ").waitFor();
  await button("文書").click();
  await output.getByText("ローカルのみ").waitFor();
  assert.equal(await output.locator("img,iframe,script,video").count(), 0);
  assert.deepEqual(await storage(), initialStorage);

  await page.setViewportSize({ width: 390, height: 844 });
  await button("編集").click();
  assert.equal(await page.locator(".screen-image").getAttribute("data-pane"), "source");
  await button("プレビュー").click();
  await button("メニューを開く").press("Enter");
  await page.locator("#main-nav a:focus").waitFor();
  await page.keyboard.press("Escape");
  await page.locator("#main-nav").waitFor({ state: "hidden" });
  await page.getByRole("link", { name: "ブラウザで試す" }).click();
  await page.waitForURL(base + "editor.html");
  await page.locator(".cerudew-tools__menu").waitFor();
  await page.goto(base + "?cerudewInitialDocument=new-untitled");
  await page.locator(".cerudew-tools__menu").waitFor();
  assert.deepEqual(errors, []);
  console.log("PASS: landing, mobile navigation, media, memo and slide previews, recalculation, editor entry points");
} finally {
  await browser.close();
  await server.close();
}
