import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";

describe("restarting with saved file workspace preferences", () => {
  it("restores registered roots and layout, selecting only the opened document", async () => {
    await browser.waitUntil(
      () =>
        browser.execute(() =>
          [...document.querySelectorAll(".fw-label")].some((el) => el.textContent === "plan.png") &&
            document.querySelector(".fw-row[data-focus=true] .fw-label")?.textContent === "document.md",
        ),
      { timeout: 20_000, timeoutMsg: "Expansion state did not survive restart" },
    );
    const state = await browser.execute(() => ({
      width: document.querySelector(".fw-panel")?.offsetWidth,
      roots: [...document.querySelectorAll(".fw-row[data-root=true] .fw-label")].map((el) => el.textContent),
      selected: document.querySelectorAll(".fw-row[aria-selected=true]").length,
      searchOpen: !!document.querySelector(".fw-find input"),
      previewVisible: !!document.querySelector(".fw-bottom"),
      descending: document.querySelector(".fw-sort-direction")?.getAttribute("aria-pressed") === "true",
    }));
    assert.deepEqual(state, {
      width: 296, roots: ["Project"], selected: 1, searchOpen: false, previewVisible: false, descending: true,
    });
    assert.ok(existsSync(join(process.env.CERUDEW_E2E_RUN_ROOT, "files-archive", "参照.md")));
  });
});
