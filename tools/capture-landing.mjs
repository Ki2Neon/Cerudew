// Recreate the public feature gallery with the real editor and an isolated browser profile.
// Run `pnpm build:wasm`, then `node tools/capture-landing.mjs` from the repository root.
// Add --media to regenerate the GLB and silent video (requires ffmpeg or FFMPEG).
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import { createServer } from "vite";
import { sampleModel, sampleVideo } from "./fixtures/landing-media.mjs";

const workshop = `# デザインワークショップ

![メインビジュアル](workshop.svg)

**色と形**をテーマに、ポスターをつくる体験会。
はじめての方も手ぶらで参加できます。

## タイムテーブル

| 時間 | 内容 | 担当 |
| --- | --- | --- |
| 13:00 | オープニング | 田中 |
| 13:15 | ポスター制作 | 佐藤 |
| 14:30 | 作品発表 | 全員 |`;

const budget = `# ワークショップ予算表

**参加者 20 名** 分の材料を準備します。

## 材料費

<!-- c table_name:"材料" table_calc:excel -->
| 品目 | 数量 | 単価 | 金額 |
| :--- | ---: | ---: | ---: |
| 色紙 | 20 | 150 | 3000<!-- c =B2*C2 --> |
| 画材 | 10 | 500 | 5000<!-- c =B3*C3 --> |
| 台紙 | 20 | 100 | 2000<!-- c =B4*C4 --> |

## 費用の内訳

<!-- c table_name:"集計" table_calc:excel -->
| 材料費 | 会場費 | 合計 |
| ---: | ---: | ---: |
| 10000<!-- c =SUM(材料!D2:D4) --> | 8000 | 18000<!-- c =A2+B2 --> |`;

const processDiagram = `# ポスターができるまで

**アイデアから展示まで**の流れを図にしてみましょう。

~~~mermaid
flowchart TD
  A(テーマを決める) --> B(配色を選ぶ)
  A --> C(構図を考える)
  B --> D(ポスターを展示する)
  C --> D
  classDef start fill:#0068db,color:white,stroke:none
  classDef part fill:#84cffa,stroke:none
  classDef endNode fill:#fcc626,stroke:none
  class A start
  class B,C part
  class D endNode
~~~`;

const slides = `<!-- c { page(size:16:9 margin:14mm font_size:18pt) -->

<!-- c color:#0068db -->
**DESIGN LAB　/　01**

# 色と形で伝える

![キービジュアル](workshop.svg)

身近な図形から始めるポスターデザイン

<!-- --- -->

<!-- c color:#0068db -->
**DESIGN LAB　/　02**

## まずは、形を選ぶ

- 円は、やわらかい印象
- 四角形は、安定した印象
- 三角形は、動きのある印象

<!-- c } -->`;

const paper = `<!-- c { page(size:A5 margin:12mm) -->
<!-- c { page_role:header color:#0068db -->
DESIGN LAB　/　参加のしおり
<!-- c } -->
<!-- c { page_role:footer align:right -->
{{page}} / {{total}}
<!-- c } -->
${workshop}

<!-- --- -->

# ワークショップの持ち物

- [x] 画用紙と色紙
- [x] ポスターの台紙
- [ ] 作品を持ち帰る袋
<!-- c } -->`;

const media = `# 動きをデザインする

<!-- c width:100% height:200px
  3d(light(preset:studio)
     camera(yaw:158 pitch:47 zoom:1.22))
-->
![歯車の3Dモデル](gears.glb)

## 色と形のアニメーション

<!-- c width:83% video_muted:true
     video_poster_time:0s -->
![動くポスター](motion.webm)`;

const shots = { document: workshop, sheets: budget, diagram: processDiagram, media, slides, paper };
const output = "src/landing/assets";
await mkdir(output, { recursive: true });
const server = await createServer({ server: { host: "127.0.0.1", port: 0, hmr: false } });
await server.listen();
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
try {
  if (process.argv.includes("--media")) {
    const page = await browser.newPage();
    await sampleModel(output);
    await sampleVideo(page, output);
    await page.close();
  }
  for (const [id, source] of Object.entries(shots)) {
    const page = await browser.newPage({ viewport: { width: 1120, height: 676 }, deviceScaleFactor: 2, locale: "ja-JP" });
    page.setDefaultTimeout(15000);
    await page.context().route("**/workshop.svg", route => route.fulfill({ path: "tools/fixtures/workshop.svg" }));
    if (id === "media") {
      for (const file of ["gears.glb", "motion.webm"]) {
        await page.route("**/" + file, route => route.continue({
          url: new URL(output + "/" + file, server.resolvedUrls.local[0]).href,
        }));
      }
    }
    page.on("pageerror", error => { throw error; });
    await page.goto(new URL("editor.html?cerudewInitialDocument=new-untitled", server.resolvedUrls.local[0]).href);
    const editor = page.locator(".cm-content").first();
    const preview = page.locator(".section--preview");
    await editor.waitFor();
    await page.evaluate(async (id) => {
      const prefs = await import("/src/infra/editorPreferences.ts");
      const theme = await import("/src/infra/themePreferences.ts");
      await prefs.persistEditorPreferences({
        ...await prefs.loadEditorPreferences(), inlineTables: id === "sheets", showLineNumbers: true,
        editFontSizePx: 16, editFontId: "Consolas",
      });
      await theme.persistThemePreferences({ ...await theme.loadThemePreferences(), appThemeId: "github-light" });
    }, id);
    await page.reload();
    await page.locator('html[data-app-theme="github-light"]').waitFor();
    await editor.focus();
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText(source);
    await page.keyboard.press("Control+Home");
    await preview.locator("h1").first().waitFor();
    if (id === "slides" || id === "paper") {
      await page.keyboard.press("Shift+F8");
      await preview.locator('[data-cerudew-a4-pagination-ready="true"] .preview-section__page-frame').nth(1).waitFor();
    }
    if (id === "diagram") await preview.locator(".cerudew-mermaid-rendered svg").waitFor();
    if (id === "media") {
      await preview.locator('[data-cerudew-model-frame-state="rendered"]').waitFor();
      await preview.locator("video").evaluate(async video => { await video.play(); video.pause(); });
    }
    if (id === "sheets") {
      if (await editor.locator(".kg-source-toggle").count()) await editor.locator(".kg-source-toggle").last().click();
      await page.locator('.kg-block [aria-label="A2"]').nth(1).click();
      await page.keyboard.press("F2");
      await page.locator(".kg-input").waitFor();
    } else {
      await editor.blur();
      await preview.locator(".preview-section__cursor-target").waitFor({ state: "hidden" });
    }
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.fonts.ready);
    await preview.locator("img").evaluateAll(images => Promise.all(images.map(image => image.decode())));
    const capture = (target, name) => target.screenshot({
      path: output + "/" + name + ".png", animations: "disabled", caret: "hide",
    });
    await capture(page, id);
    if (id === "media") await capture(preview.locator(".cerudew-model-canvas"), "gears");
    if (id === "sheets") await capture(editor.locator(".kg-table").first(), "grid");
    if (id === "diagram") await capture(preview.locator(".cerudew-mermaid-rendered svg"), "flow");
    if (id === "paper") {
      await capture(preview.locator(".preview-section__page-scale").first(), "handout");
      await page.locator(".cerudew-tools__menu").click();
      await page.locator(".menu-library").getByRole("button", { name: "テンプレート" }).click();
      const dialog = page.locator(".template-dialog");
      await dialog.locator('[data-preview-mode="a4"]').click();
      for (const sample of ["quote", "sales-analysis"]) {
        await dialog.locator(`[data-template="${sample}"]`).click();
        const sheet = dialog.locator('[data-cerudew-a4-pagination-ready=true] .preview-section__page-scale').first();
        await capture(sheet, sample);
      }
    }
    if (id === "slides") {
      await page.keyboard.press("Control+Shift+b");
      const popup = page.waitForEvent("popup");
      await page.getByTestId("open-presenter").click();
      const presenter = await popup;
      await presenter.setViewportSize({ width: 1024, height: 650 });
      await presenter.locator(".presenter-current img").first().evaluate(image => image.decode());
      await presenter.evaluate(() => document.fonts.ready);
      await capture(presenter, "presenter");
      await presenter.close();
    }
    if (id === "document") {
      await page.setViewportSize({ width: 956, height: 574 });
      await page.evaluate(() => import("/tools/fixtures/capture-image.tsx"));
      await page.locator(".ie-photo").evaluate(photo => photo.decode());
      await page.locator(".ie-crop").waitFor();
      await capture(page, "editing");
    }
    await page.close();
    console.log("Captured", id);
  }
} finally {
  await browser.close();
  await server.close();
}
