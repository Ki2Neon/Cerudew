// Desktop build only. The running application never downloads or searches for
// a system library. Keep the archive cache usable in an offline build.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  copyFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const targets = {
  "x86_64-pc-windows-msvc": [
    "win-x64",
    "bin/pdfium.dll",
    "836a77c9053f624839c66010cddea7b675628a36b8831d2330178bb169d241b6",
  ],
  "x86_64-unknown-linux-gnu": [
    "linux-x64",
    "lib/libpdfium.so",
    "b4766a6bf2856efbcc6c3cc7d6ae9022bdc6bb36ddc1acdd92d1f1873f773f4b",
  ],
  "x86_64-apple-darwin": [
    "mac-x64",
    "lib/libpdfium.dylib",
    "b29bbfe37efcad5b443fa3556c0485ec96fc1992d5b19d84df49d48fbed1d0d2",
  ],
  "aarch64-apple-darwin": [
    "mac-arm64",
    "lib/libpdfium.dylib",
    "44b7c6f55dd33454d0909728bd0adf6c86a8e141b36f07a6b6f50e228e1dfb46",
  ],
};
const root = resolve(import.meta.dirname, "..");
const destination = join(root, "src-tauri/pdfium");
const cache = resolve(process.env.CERUDEW_PDFIUM_CACHE || join(root, ".tmp/pdfium-8179"));
const host = execFileSync("rustc", ["-vV"], { encoding: "utf8" }).match(/^host:\s+(\S+)/m)?.[1];
const requested = process.env.CERUDEW_MCP_TARGET || host;
const refresh = process.argv.includes("--write-notices");
const notice = join(root, "public/licenses/pdfium.txt");
const all = new Map();
const digest = (data) => createHash("sha256").update(data).digest("hex");
mkdirSync(cache, { recursive: true });
const url = "https://github.com/bblanchon/pdfium-binaries/releases/download/chromium/8179";
for (const target of refresh ? Object.keys(targets) : [requested]) {
  if (!targets[target]) throw new Error("No reviewed PDFium build for " + target);
  const [platform, library, hash] = targets[target];
  const file = "pdfium-" + platform + ".tgz";
  const archive = join(cache, file);
  const temp = mkdtempSync(join(cache, "prepare-"));
  try {
    if (!existsSync(archive)) {
      const partial = join(temp, file);
      execFileSync("curl", ["-fsSL", "--retry", "3", url + "/" + file, "-o", partial], { windowsHide: true });
      assert.equal(digest(readFileSync(partial)), hash, "Unexpected PDFium download");
      copyFileSync(partial, archive);
    }
    assert.equal(digest(readFileSync(archive)), hash, "Invalid PDFium archive " + archive);
    execFileSync("tar", ["-xzf", archive, "-C", temp, library, "LICENSE", "licenses"], { windowsHide: true });
    for (const name of [
      "LICENSE",
      ...readdirSync(join(temp, "licenses"))
        .sort()
        .map((f) => "licenses/" + f),
    ]) {
      const text = readFileSync(join(temp, name), name === "licenses/freetype.txt" ? "latin1" : "utf8")
        .replaceAll("\r\n", "\n")
        .trim();
      assert(text && !text.includes("\uFFFD"), name);
      if (!refresh)
        assert(
          readFileSync(notice, "utf8").replaceAll("\r\n", "\n").includes(text),
          "Missing PDFium notice " + name,
        );
      if (!all.has(text)) all.set(text, new Set());
      all.get(text).add(name);
    }
    if (target === requested) {
      mkdirSync(destination, { recursive: true });
      const name = library.split("/")[1];
      for (const obsolete of ["pdfium.dll", "libpdfium.dylib", "libpdfium.so"]) {
        if (name !== obsolete) rmSync(join(destination, obsolete), { force: true });
      }
      const output = join(destination, name);
      if (!existsSync(output) || digest(readFileSync(output)) !== digest(readFileSync(join(temp, library)))) {
        copyFileSync(join(temp, library), output);
      }
      console.log("PDFium 8179", target, name, digest(readFileSync(output)));
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
if (refresh) {
  const entries = Array.from(all, ([text, names]) => [...names].join(", ") + "\n\n" + text);
  writeFileSync(
    notice,
    ["PDFium Chromium 8179 (without V8)\nhttps://pdfium.googlesource.com/pdfium/\n" + url, ...entries].join(
      "\n\n--------------------\n\n",
    ) + "\n",
  );
}
