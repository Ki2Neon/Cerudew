import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sampleImages } from "./image-fixture.mjs";
import { invokeTauri } from "./webview.mjs";

const root = join(process.env.CERUDEW_E2E_RUN_ROOT, "images-workspace");
const artifacts = resolve("artifacts/tauri/images");
const restore = process.env.CERUDEW_E2E_IMAGES === "verify";
const original = sampleImages();
const dom = (predicate, message, ...args) => browser.waitUntil(() => browser.execute(predicate, ...args), {
  interval: 100, timeout: 20_000, timeoutMsg: message,
});
const click = selector => browser.execute(s => {
  const el = document.querySelector(s);
  if (!el || el.disabled) throw new Error("Unavailable " + s);
  el.click();
}, selector);
const label = value => click('.image-editor button[aria-label="' + value + '"]');
const panel = value => click('.ie-nav [data-panel="' + value + '"]');
const key = (selector, key, options = {}) => browser.execute((s, key, options) => {
  const el = document.querySelector(s);
  el.focus();
  const consumed = !el.dispatchEvent(new KeyboardEvent("keydown", { key, ...options, bubbles: true, cancelable: true }));
  document.activeElement.dispatchEvent(new KeyboardEvent("keyup", { key, ...options, bubbles: true, cancelable: true }));
  return consumed;
}, selector, key, options);
const revision = () => browser.execute(() => Number(document.querySelector(".image-editor")?.dataset.revision));
const shot = async name => {
  mkdirSync(artifacts, { recursive: true });
  await browser.saveScreenshot(join(artifacts, name + ".png"));
};
const tree = (name, event = "click") => browser.execute((name, event) => {
  const row = Array.from(document.querySelectorAll(".fw-label")).find(el => el.textContent === name);
  row.dispatchEvent(new MouseEvent(event, { bubbles: true, cancelable: true, clientX: 80, clientY: 100 }));
}, name, event);
const context = selector => browser.execute(s => document.querySelector(s).dispatchEvent(
  new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 350, clientY: 130 })), selector);
const editorVisible = async name => {
  await dom(name => {
    const image = document.querySelector(".image-editor[open] .ie-photo");
    return image?.complete && image.naturalWidth > 0 && image.alt === name;
  }, "No native image protocol response for " + name, name);
};
const ready = () => dom(() => {
  const marks = Array.from(document.querySelectorAll(".ie-mark img"));
  return marks.length && marks.every(img => img.complete && img.naturalWidth > 0);
}, "The overlay protocol returned missing or empty images");
const fileMenu = async name => {
  await tree(name, "contextmenu");
  await dom(() => document.querySelector('.fw-menu [data-action="editImage"]')?.disabled === false, "No image menu");
  await click('.fw-menu [data-action="editImage"]');
  await editorVisible(name);
};
const edit = async (run, why) => {
  const before = await revision();
  await run();
  await dom(rev => Number(document.querySelector(".image-editor")?.dataset.revision) === rev + 1,
    "A single operation should advance one revision " + why, before);
};
async function writeField(selector, text) {
  await browser.execute((selector, text) => {
    const input = document.querySelector(selector);
    input.focus();
    const proto = input.tagName === "INPUT" ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, selector, text);
  // WebView2 in a hidden window has no OS focus. Deliver the bubbling event
  // that React receives on Tab after it has handled the input.
  await browser.execute(s => document.querySelector(s).dispatchEvent(
    new FocusEvent("focusout", { bubbles: true })), selector);
}
const inline = ".ie-frame .ie-inline";
const mod = letter => key(".ie-viewport", letter, { ctrlKey: true, code: "Key" + letter.toUpperCase() });
const beginText = async value => {
  assert.equal(await key(".ie-viewport", "F2", { code: "F2" }), true);
  await dom((s, v) => document.querySelector(s)?.value === v, "Inline text not editable: " + value, inline, value);
};
const finishText = async value => {
  await writeField(inline, value);
  await key(inline, "Enter", { ctrlKey: true, code: "Enter" });
};
const save = async (byShortcut = false, exits = true) => {
  if (byShortcut) assert.equal(await mod("s"), true);
  else await label("保存");
  if (exits) {
    await dom(() => !document.querySelector(".image-editor"), "Successful save did not close the editor");
    return;
  }
  await dom(() => document.querySelector(".image-editor")?.dataset.dirty === "false" &&
    !document.querySelector(".ie-message progress"), "Image was not saved");
};
const close = async () => {
  await label("閉じる");
  await dom(() => !document.querySelector(".image-editor"), "Editor did not release the session");
};
const discard = async () => {
  await label("閉じる");
  await dom(() => !!document.querySelector(".ie-confirm:modal"), "Discard prompt did not appear");
  await click(".ie-confirm button:nth-child(2)");
  await dom(() => !document.querySelector(".image-editor"), "Could not discard unsaved drawing");
};
const point = (type, x, y) => browser.execute((type, x, y) => {
  const rect = document.querySelector(".ie-frame").getBoundingClientRect();
  document.querySelector(".ie-viewport").dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true,
    pointerId: 1, button: type === "contextmenu" ? 2 : 0, clientX: rect.left + rect.width * x, clientY: rect.top + rect.height * y }));
}, type, x, y);
const centerOfLastMark = () => browser.execute(() => {
  const frame = document.querySelector(".ie-frame").getBoundingClientRect();
  const marks = document.querySelectorAll(".ie-mark");
  const rect = marks[marks.length - 1].getBoundingClientRect();
  return [Math.round(100 * (rect.left + rect.width / 2 - frame.left) / frame.width),
    Math.round(100 * (rect.top + rect.height / 2 - frame.top) / frame.height)];
});
const preview = async alt => {
  const target = '.section--preview img[alt="' + alt + '"]';
  await context(target);
  await dom(() => [...document.querySelectorAll(".preview-context-menu button")].some(el => el.textContent.includes("画像を編集")),
    "Preview context menu has no editable image");
  await browser.execute(() => [...document.querySelectorAll(".preview-context-menu button")]
    .find(el => el.textContent.includes("画像を編集")).click());
};

describe("local editable images", () => {
  let sessionId;
  before(async () => {
    await browser.switchToWindow("main");
    await dom(() => document.querySelector('.section--preview img[alt="second"]')?.complete &&
      Array.from(document.querySelectorAll(".fw-label")).some(el => el.textContent === "図.png"),
    "The document and file workspace did not load");
    sessionId = await browser.execute(() =>
      document.querySelector(".section--edit [data-e2e-document-key]").dataset.e2eDocumentKey.split(":")[0]);
  });

  if (restore) {
    it("restores editable text, shapes and the redo branch in a second process", async () => {
      await fileMenu("図.png");
      assert.equal(await browser.execute(() => document.querySelector(".image-editor").dataset.panel), "tone");
      const prefs = (await invokeTauri("get_editor_preferences")).workspace;
      assert.equal(prefs.imageEscapeHoldMs, 201);
      assert.equal(prefs.imageCloseAfterSave, false);
      assert.equal(prefs.imageDrawing.thickness, 10);
      assert.equal(prefs.imageDrawing.recent[0], 0x1d4ed8);
      assert.equal(await key(".ie-viewport", "1", { code: "Digit1" }), true);
      await dom(() => document.querySelector(".image-editor").dataset.panel === "draw", "Draw shortcut did not work");
      await ready();
      assert.equal(await browser.execute(() => document.querySelectorAll(".ie-mark").length), 2);
      await click(".ie-layers .ie-row:first-child button:first-child");
      await dom(() => !!document.querySelector(".ie-bar .ie-font"), "No text controls after restart");
      await beginText("図の説明 1");
      await key(inline, "Escape");
      await edit(() => label("やり直す"), "redo after restart");
      await beginText("図の説明 2");
      await key(inline, "Escape");
      await edit(() => label("元に戻す"), "undo after restart");
      await ready();
      const layer = () => browser.execute(() => {
        const mark = document.querySelector('[data-mark="2"]');
        return { url: mark.querySelector("img").src, x: new DOMMatrix(mark.style.transform).e,
          text: document.querySelector('.ie-layers [data-item="2"] span').textContent };
      });
      const before = await layer();
      await edit(() => browser.execute(() => document.querySelector(".ie-viewport")
        .dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "ArrowRight" }))),
      "move a restored caption with the keyboard");
      assert.deepEqual(await layer(), { ...before, x: before.x + 1 });
      await edit(() => label("元に戻す"), "restore position");
      await close();
      assert.ok(existsSync(join(root, "図.png.cerudew-edit")));
    });
    return;
  }

  it("opens the selected file and the enlarged image using Ctrl+E without toggling the filer", async () => {
    await tree("pair.bmp");
    await dom(() => document.querySelector(".fw-preview-inline img")?.naturalWidth, "No selected image");
    assert.equal(await key(".fw-tree", "e", { ctrlKey: true, code: "KeyE" }), true);
    await editorVisible("pair.bmp");
    await close();
    assert.equal(await key(".fw-tree", " "), true);
    await dom(() => !!document.querySelector(".fw-lightbox:modal img"), "No large image");
    assert.equal(await key(".fw-lightbox .fw-preview-title button", "e", { ctrlKey: true, code: "KeyE" }), true);
    await editorVisible("pair.bmp");
    await close();
    await click(".fw-lightbox .fw-preview-title button");
  });

  it("closes from the canvas before the physical Escape key is released", async () => {
    await fileMenu("pair.bmp");
    await browser.execute(() => {
      document.querySelector(".ie-viewport").focus();
      const ring = document.querySelector(".ie-close-ring circle");
      const observer = new MutationObserver(() => {
        if (ring.dataset.holding && Number(ring.style.strokeDashoffset) < 1) {
          document.body.dataset.sawRing = "yes";
          observer.disconnect();
        }
      });
      observer.observe(ring, { attributes: true });
    });
    try {
      await browser.performActions([{ type: "key", id: "hold", actions: [{ type: "keyDown", value: "\uE00C" }] }]);
      await browser.waitUntil(() => browser.execute(() => !document.querySelector(".image-editor")),
        { timeout: 2500, interval: 50, timeoutMsg: "Held Escape never closed the editor" });
      assert.equal(await browser.execute(() => document.body.dataset.sawRing), "yes");
    } finally {
      await browser.releaseActions();
    }
  });

  it("repeats arrows with the requested stroke and head, then starts each caption afresh", async () => {
    await fileMenu("pair.bmp");
    await label("矢印");
    const width = '.ie-bar input[aria-label="線の太さ"]';
    const head = '.ie-bar input[aria-label="矢じりの大きさ"]';
    const field = selector => browser.execute(s => document.querySelector(s)?.value, selector);
    await writeField(width, "12");
    await writeField(head, "9");
    for (let i = 0; i < 2; ++i) {
      await edit(() => label("中央に追加"), "repeat arrow " + i);
      assert.equal(await browser.execute(() => document.querySelector(".image-editor").dataset.tool), "arrow");
    }
    await edit(() => writeField(width, "10"), "style last arrow and future lines");
    await label("線の色");
    await edit(() => click('.ie-swatches button[aria-label="#1d4ed8"]'), "change the last arrow color");
    await shot("arrow-tools");
    assert.ok(await browser.execute(() => {
      const bar = document.querySelector(".ie-bar").getBoundingClientRect();
      const frame = document.querySelector(".ie-frame").getBoundingClientRect();
      const center = frame.top + frame.height / 2;
      const reach = 10 * 9 / 2 * frame.width / 640;
      return bar.bottom < center - reach || bar.top > center + reach;
    }), "The property bar covered the visible arrowhead");
    await key(".ie-viewport", "Escape");
    await dom(() => document.querySelector(".image-editor").dataset.tool === "select", "No selection mode");
    assert.equal(await field(width), "10");
    assert.equal(await field(head), "9");
    // The two 256 px arrows run horizontally from (192,200) to (448,200).
    // At (384,224) the top arrowhead is filled but its shaft is far away.
    await point("contextmenu", 0.60, 0.56);
    await dom(() => !!document.querySelector(".ie-drawing-menu"), "No context menu on the arrowhead");
    assert.ok(await browser.execute(() => !!document.querySelector(".ie-drawing-menu [aria-label=コピー]")),
      "Right-clicking the visible arrowhead opened the empty-canvas menu");
    await key(".ie-drawing-menu", "Escape");
    await dom(() => !document.querySelector(".ie-drawing-menu"), "Arrow menu remained open after Escape");
    assert.equal(await field(width), "10");
    await point("pointerdown", 0.1, 0.1);
    await point("pointerup", 0.1, 0.1);
    await dom(() => !document.querySelector(".ie-box"), "Blank click did not clear the arrow");
    await point("pointerdown", 0.60, 0.56);
    await point("pointerup", 0.60, 0.56);
    await dom(s => document.querySelector(s)?.value === "10", "Arrowhead click missed the top layer", width);
    await label("文字");
    for (const caption of ["注釈1", "注釈2"]) {
      await label("中央に追加");
      await dom(s => document.querySelector(s)?.value === "", "Caption was reused", inline);
      await edit(() => finishText(caption), "create caption");
      assert.equal(await browser.execute(() => document.querySelector(".image-editor").dataset.tool), "text");
    }
    await key(".ie-viewport", "Escape");
    await dom(() => document.querySelectorAll(".ie-layers [data-item]").length === 4, "Missing repeated objects");
    await discard();
    assert.ok(!existsSync(join(root, "pair.bmp.cerudew-edit")));
  });

  it("saves a frame and Japanese text in place through the file preview", async () => {
    const rows = await browser.execute(() => [...document.querySelectorAll(".fw-label")].map(el => el.textContent));
    assert.ok(rows.includes("other.lock") && !rows.includes(".cerudew-memo.lock"));
    await tree("図.png");
    await dom(() => document.querySelector(".fw-preview-title button")?.textContent === "画像を編集", "Missing editor in file preview");
    await click(".fw-preview-title button");
    await editorVisible("図.png");
    await panel("crop");
    await edit(() => label("右に90°回転"), "rotate");
    await edit(() => label("元に戻す"), "undo");
    await panel("draw");
    await label("四角形");
    await edit(() => label("中央に追加"), "insert rectangle");
    await ready();
    await label("文字");
    await label("中央に追加");
    await dom(s => document.activeElement?.matches(s), "Text did not enter inline editing", inline);
    await edit(() => finishText("図の説明 1"), "text");
    await beginText("図の説明 1");
    await shot("inline-edit");
    await edit(() => finishText("図の説明 2"), "revise text");
    await edit(() => label("元に戻す"), "undo revise text");
    await ready();
    await shot("annotations");
    await save(true);
    assert.ok(existsSync(join(root, "図.png.cerudew-edit")));
    assert.ok(!readFileSync(join(root, "図.png")).equals(original.png));
    await dom(() => document.querySelector('.section--preview img[alt="図"]')?.src.includes("cerudewImage="),
      "Same-name save left the Markdown preview cached");
    assert.equal((await invokeTauri("get_document_session", { sessionId })).isDirty, false);
    await dom(() => ![...document.querySelectorAll(".fw-label")].some(el => el.textContent.endsWith(".cerudew-edit")),
      "Managed files are visible by default");
  });

  it("reopens from CodeMirror and recovers reversible edits without replacing the saved state", async () => {
    await browser.execute(() => {
      const line = [...document.querySelectorAll(".section--edit .cm-line")].find(el => el.textContent.includes("図.png"));
      const rect = line.getBoundingClientRect();
      line.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true,
        clientX: rect.left + 18, clientY: rect.top + rect.height / 2 }));
    });
    await dom(() => document.querySelector(".cm-markdownTableContextMenu button")?.textContent.includes("画像を編集"), "Missing image syntax menu");
    await click(".cm-markdownTableContextMenu button");
    await editorVisible("図.png");
    await ready();
    await click('.ie-layers [data-item="1"] button:first-child');
    await dom(() => document.querySelector(".ie-box") !== null, "Frame is flattened");
    await edit(() => label("複製"), "duplicate");
    await label("閉じる");
    await dom(() => !!document.querySelector(".ie-confirm[open]"), "Unsaved edits were not guarded");
    await key(".ie-confirm button", "Escape");
    await dom(() => !!document.querySelector(".image-editor:modal") && !document.querySelector(".ie-confirm"),
      "Escape left a hidden, blocking dialog");
    await edit(() => label("元に戻す"), "undo after cancel");
    await close();
  });

  it("cuts, pastes and copies a vector between images, including context and cursor anchors at zoom", async () => {
    await fileMenu("pair.bmp");
    await label("四角形");
    const width = '.ie-bar input[aria-label="線の太さ"]';
    await dom(s => document.querySelector(s)?.value === "10", "Arrow width did not reach the next rectangle", width);
    await edit(() => label("中央に追加"), "draw rectangle");
    await ready();
    assert.ok(await mod("c"));
    await dom(() => document.querySelector(".image-editor").dataset.tool === "rect", "Copy changed the tool");
    await label("拡大");
    await point("pointermove", 0.32, 0.62);
    await edit(() => mod("v"), "paste at pointer");
    assert.deepEqual(await centerOfLastMark(), [32, 62]);
    await edit(() => mod("x"), "cut pasted rectangle");
    assert.equal(await browser.execute(() => document.querySelectorAll(".ie-mark").length), 1);
    await edit(() => mod("z"), "undo cut");
    assert.equal(await browser.execute(() => document.querySelectorAll(".ie-mark").length), 2);
    await edit(() => mod("z"), "undo paste");
    await point("contextmenu", 0.5, 0.5);
    await dom(() => !!document.querySelector(".ie-drawing-menu [aria-label=コピー]:enabled"), "Right click did not select the mark");
    await shot("drawing-menu");
    await click('.ie-drawing-menu [aria-label="コピー"]');
    await discard();
    await fileMenu("図.png");
    await point("contextmenu", 0.75, 0.25);
    await dom(() => !!document.querySelector(".ie-drawing-menu [aria-label=貼り付け]:enabled"), "No clipboard in second editor");
    await point("pointermove", 0.55, 0.75);
    await edit(() => click('.ie-drawing-menu [aria-label="貼り付け"]'), "paste at original menu point");
    assert.deepEqual(await centerOfLastMark(), [75, 25]);
    assert.equal(await browser.execute(s => document.querySelector(s).value, width), "10");
    const beforeStretch = await revision();
    await browser.execute(() => {
      const handle = document.querySelector('.ie-box [data-handle="se"]');
      const { x, y, width, height } = handle.getBoundingClientRect();
      const position = { bubbles: true, pointerId: 1, button: 0, clientX: x + width / 2, clientY: y + height / 2 };
      handle.dispatchEvent(new PointerEvent("pointerdown", position));
      document.querySelector(".ie-viewport").dispatchEvent(new PointerEvent("pointermove",
        { ...position, clientX: position.clientX - 38, clientY: position.clientY + 25 }));
    });
    await dom(() => document.querySelector('svg[data-resizing] [stroke-width="10"] path')?.getAttribute("d") &&
      !document.querySelector(".ie-photo").src.includes(".draft."), "Stretch preview lost the original SVG stroke");
    await point("pointercancel", 0.5, 0.5);
    await dom(() => !document.querySelector("svg[data-resizing]"), "Cancelled preview stayed on the image");
    assert.equal(await revision(), beforeStretch);
    await label("位置とサイズ");
    await edit(() => writeField('.ie-property-popup input[aria-label="幅"]', "300"), "resize pasted vector");
    await ready();
    assert.equal(await browser.execute(s => document.querySelector(s).value, width), "10");
    await key(".ie-viewport", "Escape");
    await edit(() => mod("z"), "undo vector resize");
    await edit(() => mod("z"), "undo cross-document paste");
    await close();
  });

  it("crops by dragging inside a full frame, resizes proportionally, and commits each slider drag once", async () => {
    const size = () => browser.execute(() => document.querySelector(".ie-status > span").textContent);
    const slide = async (label, max) => {
      const revisionBefore = await revision();
      const selector = '.ie-slider input[aria-label="' + label + '"]';
      await browser.execute((selector, max) => {
        const slider = document.querySelector(selector);
        slider.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, pointerType: "mouse" }));
        for (let i = 1; i <= max; i++) {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(slider, String(i));
          slider.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }, selector, max);
      await dom(() => {
        const img = document.querySelector(".ie-photo");
        return img.src.includes(".draft.") && img.complete && img.naturalWidth > 0;
      }, "No draft on slider input " + label);
      assert.equal(await revision(), revisionBefore);
      const previewSize = await size();
      await edit(() => browser.execute(selector => document.querySelector(selector)
        .dispatchEvent(new PointerEvent("lostpointercapture", { bubbles: true, pointerId: 1 })), selector), label);
      assert.equal(await size(), previewSize);
    };
    await fileMenu("pair.bmp");
    await panel("crop");
    await dom(() => !!document.querySelector(".ie-crop"), "Missing full frame");
    await edit(() => browser.execute(() => {
      const rect = document.querySelector(".ie-frame").getBoundingClientRect();
      for (const [type, fraction] of [["pointerdown", 0.25], ["pointermove", 0.5], ["pointerup", 0.75]]) {
        const target = document.querySelector(type === "pointerdown" ? ".ie-crop" : ".ie-viewport");
        target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: "mouse",
          clientX: rect.left + rect.width * fraction, clientY: rect.top + rect.height * fraction }));
      }
    }), "crop by drag");
    assert.equal(await size(), "320 × 200 px");
    await panel("size");
    await edit(() => writeField('.ie-properties input[aria-label="幅"]', "160"), "lock crop ratio");
    assert.equal(await size(), "160 × 100 px");
    await panel("tone");
    await slide("明るさ", 25);
    for (const name of ["tone", "size", "crop"]) await edit(() => label("元に戻す"), "undo " + name);
    assert.equal(await size(), "640 × 400 px");
    await panel("crop");
    await slide("角度", 12);
    assert.notEqual(await size(), "640 × 400 px");
    await edit(() => label("元に戻す"), "undo auto-trimmed rotation");
    await close();
  });

  it("sends one binary pen stroke, renders the native mark and undoes it", async () => {
    await fileMenu("pair.bmp");
    await panel("draw");
    await label("ペン");
    await edit(() => browser.execute(() => {
      const viewport = document.querySelector(".ie-viewport");
      const rect = document.querySelector(".ie-frame").getBoundingClientRect();
      for (let i = 0; i <= 100; i++) {
        const type = i === 0 ? "pointerdown" : i === 100 ? "pointerup" : "pointermove";
        viewport.dispatchEvent(new PointerEvent(type, {
          bubbles: true, cancelable: true, pointerType: "pen", pointerId: 1, button: 0, buttons: i < 100 ? 1 : 0,
          pressure: i / 100, clientX: rect.left + 50 + i * 2, clientY: rect.top + 60 + 20 * Math.sin(i / 20),
        }));
      }
    }), "binary pointer samples");
    await ready();
    await edit(() => label("元に戻す"), "undo stroke");
    assert.equal(await browser.execute(() => document.querySelectorAll(".ie-mark").length), 0);
    await close();
  });

  it("cancels a cold inference, retries offline, refines edges and undoes the mask", async () => {
    await fileMenu("pair.bmp");
    await panel("background");
    const before = await revision();
    await label("背景を自動で削除");
    await dom(() => document.querySelector(".ie-message progress")?.getAttribute("aria-label") === "被写体を検出中",
      "Inference did not start");
    assert.equal(await key(".ie-viewport", "Escape"), true);
    await dom(() => document.querySelector(".ie-message [role=status]")?.textContent.includes("キャンセル"),
      "Interrupted inference did not return control to the editor");
    assert.equal(await revision(), before);
    const measureCutout = async () => {
      const initial = await revision();
      const start = performance.now();
      await label("背景を自動で削除");
      await browser.waitUntil(() => browser.execute(rev =>
        Number(document.querySelector(".image-editor")?.dataset.revision) === rev + 1 &&
          !document.querySelector(".ie-message progress"), initial),
      { timeout: 90_000, interval: 100, timeoutMsg: "No automatic cutout revision" });
      return Math.round(performance.now() - start);
    };
    const coldMs = await measureCutout();
    await browser.waitUntil(() => browser.execute(() => {
      const image = document.querySelector(".ie-photo");
      return image?.src.includes(".fit.1.") && image.complete && image.naturalWidth && !document.querySelector(".ie-message progress");
    }), { timeout: 90000, interval: 120, timeoutMsg: "Background model did not publish the first mask" });
    await shot("background");
    await edit(() => writeField('.ie-inspector input[aria-label="境界のぼかし"]', "4"), "feather");
    await edit(() => label("元に戻す"), "undo feather");
    await edit(() => label("元に戻す"), "undo mask");
    await edit(() => label("背景を自動で削除"), "reuse automatic mask");
    await edit(() => label("元に戻す"), "undo reused mask");
    await close();
    assert.equal(existsSync(join(root, "pair.bmp.cerudew-edit")), false);

    // Performance runs deliberately cross the old 15 s expiry boundary.
    const idle = performance.now();
    if (process.env.CERUDEW_E2E_IMAGE_REUSE === "1") {
      await browser.waitUntil(() => performance.now() - idle >= 16_000, { interval: 250, timeout: 22_000 });
    }
    const idleMs = Math.round(performance.now() - idle);
    // A different file gets its own mask and history, even when the worker
    // is still available from the previous edit. Timing is diagnostic only.
    await fileMenu("図.png");
    await panel("background");
    const warmMs = await measureCutout();
    console.log("Automatic removal in WebView2 (ms)", { coldMs, idleMs, warmMs });
    await edit(() => label("元に戻す"), "undo the second image's own mask");
    assert.equal(await browser.execute(() => document.querySelectorAll(".ie-mark").length), 2);
    await close();
    if (process.env.CERUDEW_E2E_IMAGE_REUSE === "1") {
      await browser.switchToWindow("tray-untitled-1");
      try {
        await dom(() => Array.from(document.querySelectorAll(".fw-label")).some(el => el.textContent === "pair.bmp"),
          "The tray editor did not load its own image workspace");
        await fileMenu("pair.bmp");
        await edit(() => mod("v"), "paste shared vector into tray editor");
        await ready();
        assert.equal(await browser.execute(() => document.querySelector('.ie-bar input[aria-label="線の太さ"]').value), "10");
        await edit(() => mod("z"), "undo tray paste");
        await panel("background");
        const trayMs = await measureCutout();
        console.log("Automatic removal in tray editor (ms)", { trayMs });
        await edit(() => label("元に戻す"), "undo tray mask");
        await close();
      } finally {
        await browser.switchToWindow("main");
      }
    }
  });

  it("converts transparent BMP to PNG and updates only the clicked same-line Markdown reference", async () => {
    await click(".cerudew-tools__menu");
    await dom(() => !!document.querySelector('[data-menu-tab="settings"]'), "No settings tab");
    await click('[data-menu-tab="settings"]');
    const toggle = '.menu-section__label:has(input[type="checkbox"])';
    await dom(s => [...document.querySelectorAll(s)].some(e => e.textContent.includes("保存後に画像編集画面を閉じる") &&
      e.querySelector("input").checked), "Close after save must default on", toggle);
    await browser.execute(s => [...document.querySelectorAll(s)].find(el =>
      el.textContent.includes("保存後に画像編集画面を閉じる")).querySelector("input").click(), toggle);
    await browser.waitUntil(async () => !(await invokeTauri("get_editor_preferences")).workspace.imageCloseAfterSave,
      { timeoutMsg: "Close after save preference was not persisted" });
    await click(".menu-navigation__close");
    await preview("second");
    await editorVisible("pair.bmp");
    await panel("crop");
    await click('.ie-properties input[type="checkbox"]');
    await edit(() => writeField('.ie-properties input[type="number"][aria-label="角度"]', "12"), "manual angle");
    await save(false, false);
    assert.ok(existsSync(join(root, "pair.png.cerudew-edit")));
    assert.ok(readFileSync(join(root, "pair.bmp")).equals(original.bmp));
    await close();
    await dom(() => [...document.querySelectorAll(".section--edit .cm-line")].some(el =>
      el.textContent === '![first](pair.bmp "A") ![second](pair.png "B")'), "Wrong link replacement");
    assert.equal((await invokeTauri("get_document_session", { sessionId })).isDirty, true);
    const onDisk = readFileSync(join(root, "document.md"), "utf8");
    assert.ok(!onDisk.includes("pair.png"));
    await click('.cerudew-tools button[aria-label="元に戻す"]');
    await browser.waitUntil(async () => !(await invokeTauri("get_document_session", { sessionId })).isDirty, {
      timeoutMsg: "The generated link must be one ordinary Markdown undo transaction",
    });
    assert.ok(existsSync(join(root, "pair.png")));
  });

  it("only exposes Cerudew metadata when the workspace setting is checked", async () => {
    await click(".cerudew-tools__menu");
    await dom(() => !!document.querySelector('[data-menu-tab="settings"]'), "No settings tab");
    await click('[data-menu-tab="settings"]');
    const toggle = 'input[aria-label="Cerudewの管理ファイルを表示"]';
    await dom(s => document.querySelector(s)?.checked === false, "Default metadata visibility", toggle);
    for (const visible of [true, false]) {
      await click(toggle);
      await dom(show => {
        const names = Array.from(document.querySelectorAll(".fw-label"), el => el.textContent);
        return names.includes("other.lock") && names.includes(".cerudew-memo.lock") === show &&
          names.includes("pair.png.cerudew-edit") === show && names.includes("図.png.cerudew-edit") === show;
      }, "File tree did not apply metadata visibility", visible);
    }
    await click(".menu-navigation__close");
  });

  it("persists the initial mode and a one-step wheel change to the Escape delay", async () => {
    await click(".cerudew-tools__menu");
    await dom(() => !!document.querySelector('[data-menu-tab="settings"]'), "No settings tab");
    await click('[data-menu-tab="settings"]');
    const mode = 'select:has(option[value="tone"]):has(option[value="crop"])';
    const hold = 'input[type="number"][min="50"][max="5000"]';
    await dom((m, h) => document.querySelector(m)?.value === "draw" && document.querySelector(h)?.value === "200",
      "Missing image editor defaults", mode, hold);
    await browser.execute(s => {
      const input = document.querySelector(s);
      input.value = "tone";
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, mode);
    await browser.waitUntil(async () => (await invokeTauri("get_editor_preferences")).workspace.imageInitialMode === "tone",
      { timeoutMsg: "Initial editing mode was not persisted" });
    await browser.execute(s => {
      const input = document.querySelector(s);
      input.focus();
      input.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -100 }));
    }, hold);
    await dom(s => document.querySelector(s)?.value === "201", "Expected 1 ms wheel increment", hold);
    await browser.execute(s => document.querySelector(s).dispatchEvent(new FocusEvent("focusout", { bubbles: true })), hold);
    await browser.waitUntil(async () => (await invokeTauri("get_editor_preferences")).workspace.imageEscapeHoldMs === 201,
      { timeoutMsg: "Escape hold time was not persisted" });
    await click(".menu-navigation__close");
  });
});
