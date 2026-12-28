import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const base = process.env.CERUDEW_E2E_RUN_ROOT;
const project = join(base, "files-workspace");
const report = resolve("artifacts/tauri/files-perf");
const metrics = [];
// Observe only the executable of this test build. No other Cerudew processes.
function workingSetBytes() {
  if (process.platform !== "win32") return null;
  return (
    Number(
      execFileSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-Command",
          "(Get-Process -Name 'cerudew' | Where-Object { $_.Path -eq $env:CERUDEW_E2E_APP_BINARY } | Measure-Object WorkingSet64 -Sum).Sum",
        ],
        { encoding: "utf8", windowsHide: true },
      ).trim(),
    ) || null
  );
}
async function wait(predicate, message, ...args) {
  await browser.waitUntil(() => browser.execute(predicate, ...args), {
    timeout: 90_000,
    interval: 30,
    timeoutMsg: message,
  });
}

describe("native file workspace scale", () => {
  for (const count of [10_000, 100_000]) {
    it("opens, scrolls and cancels a search across " + count + " files", async () => {
      const path = join(base, "staged-" + count);
      const name = "batch-" + count;
      const selected = "part" + String(count - 1).padStart(6, "0") + ".txt";
      mkdirSync(path);
      // Populate outside the registered roots. An atomic directory rename
      // gives notify one event, separate from the expansion under test.
      for (let i = 0; i < count; i++) {
        closeSync(openSync(join(path, "part" + String(i).padStart(6, "0") + ".txt"), "wx"));
        if (i % 10_000 === 0) await browser.execute(() => document.readyState);
      }
      const directory = join(project, name);
      renameSync(path, directory);
      await wait(
        (n) => [...document.querySelectorAll(".fw-label")].some((e) => e.textContent === n),
        "new folder",
        name,
      );
      const before = workingSetBytes();
      const start = performance.now();
      await browser.execute(
        (n) => [...document.querySelectorAll(".fw-label")].find((e) => e.textContent === n).click(),
        name,
      );
      await wait((limit) => document.querySelector(".fw-tree")?.scrollHeight >= limit * 26, "expand", count);
      const expandMs = performance.now() - start;
      const expanded = workingSetBytes();
      const scrollStart = performance.now();
      await browser.execute(() => {
        const tree = document.querySelector(".fw-tree");
        tree.scrollTop = tree.scrollHeight;
      });
      await wait(
        (file) => [...document.querySelectorAll(".fw-label")].some((e) => e.textContent === file),
        "scroll",
        selected,
      );
      const scrollMs = performance.now() - scrollStart;
      const rowCount = await browser.execute(() => document.querySelectorAll(".fw-row").length);
      assert.ok(rowCount <= 160);
      await browser.execute(() => document.querySelector(".fw-search-toggle")?.click());
      await wait(() => !!document.querySelector(".fw-find input"), "open file search");
      await browser.execute(() => {
        const field = document.querySelector(".fw-find input");
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
        set.call(field, "part");
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await wait(() => document.querySelector(".fw-results") !== null, "search results");
      // Exercise cancellation during an in-flight enumeration, before body IO.
      await browser.execute(() => document.querySelector(".fw-filters button:nth-child(2)").click());
      await wait(() => !!document.querySelector(".fw-hit"), "partial search");
      const inputMs = await browser.execute((value) => {
        const start = performance.now();
        const field = document.querySelector(".fw-find input");
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
        // Hidden WebViews can throttle animation frames. Measure input to
        // controlled value and React commit separately from backend results.
        return new Promise((resolve) => {
          setTimeout(() => resolve(field.value === value ? performance.now() - start : -1), 0);
        });
      }, selected);
      assert.ok(inputMs >= 0);
      const searchStart = performance.now();
      await wait(
        (file) => [...document.querySelectorAll(".fw-hit strong")].some((e) => e.textContent === file),
        "new query",
        selected,
      );
      const searchMs = performance.now() - searchStart;
      // The name filter is still selected. A full result set stays in Rust.
      const allStarted = performance.now();
      await browser.execute(() => {
        const field = document.querySelector(".fw-find input");
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, "part");
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await wait(
        (limit) => document.querySelector(".fw-result-count")?.textContent.trim().startsWith(String(limit)),
        "complete result count",
        count,
      );
      const allResultsMs = performance.now() - allStarted;
      const withResults = workingSetBytes();
      const resultStart = performance.now();
      await browser.execute(() => {
        const list = document.querySelector(".fw-hit-list");
        list.scrollTop = list.scrollHeight;
      });
      await wait(() => {
        const list = document.querySelector(".fw-hit-list");
        const hit = list.querySelector(".fw-hit:last-child");
        return hit && Math.abs(hit.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom) < 3;
      }, "final result page");
      const resultScrollMs = performance.now() - resultStart;
      const sample = await browser.execute(() => ({
        heap: performance.memory?.usedJSHeapSize ?? null,
        hits: document.querySelectorAll(".fw-hit").length,
      }));
      assert.ok(sample.hits <= 80);
      metrics.push({
        count,
        rowCount,
        expandMs,
        scrollMs,
        inputMs,
        searchMs,
        allResultsMs,
        resultScrollMs,
        before,
        expanded,
        withResults,
        ...sample,
      });
      mkdirSync(report, { recursive: true });
      writeFileSync(join(report, "native.json"), JSON.stringify(metrics, null, 2));
      console.info("File workspace " + JSON.stringify(metrics.at(-1)));
      await browser.execute(() => {
        const field = document.querySelector(".fw-find input");
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, "");
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await wait(() => !!document.querySelector(".fw-tree"), "return to files");
      renameSync(directory, path);
      await wait(() => document.querySelector(".fw-tree")?.scrollHeight < 1000, "release listing");
    });
  }
});
