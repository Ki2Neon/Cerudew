// Desktop build input. The optional full model is never fetched by this script.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";

const root = resolve(import.meta.dirname, "..");
const spec = JSON.parse(readFileSync(join(root, "crates/cerudew-image/models/birefnet-lite.json"), "utf8"));
const destination = join(root, "src-tauri/image-models");
const output = join(destination, "birefnet-lite.zlib");
const cache = resolve(process.env.CERUDEW_MODEL_CACHE || join(root, ".tmp/image-models"));
const original = join(cache, spec.sha256 + ".onnx");
const url = "https://huggingface.co/onnx-community/BiRefNet_lite-ONNX/resolve/" + spec.revision + "/onnx/model.onnx";
const block = 1024 * 1024;
function verify(data) {
  assert.equal(data.length, spec.bytes);
  assert.equal(createHash("sha256").update(data).digest("hex"), spec.sha256, "Unexpected BiRefNet Lite model");
}
// Group bytes with the same offset within FP32 words. The transformation
// is reversible for every byte in the file, including protobuf metadata.
function shuffle(data, reverse) {
  const scratch = Buffer.allocUnsafe(block);
  for (let start = 0; start < data.length; start += block) {
    const n = Math.min(block, data.length - start);
    assert.equal(n % 4, 0);
    data.copy(scratch, 0, start, start + n);
    for (let lane = 0; lane < 4; ++lane) {
      let other = lane * (n / 4);
      for (let i = lane; i < n; i += 4, ++other) {
        if (reverse) data[start + i] = scratch[other];
        else data[start + other] = scratch[i];
      }
    }
  }
  return data;
}
function verifyPacked(path) {
  verify(shuffle(inflateSync(readFileSync(path), { maxOutputLength: spec.bytes }), true));
}
if (existsSync(output)) {
  verifyPacked(output);
} else {
  mkdirSync(cache, { recursive: true });
  mkdirSync(destination, { recursive: true });
  const temp = mkdtempSync(join(cache, "lite-"));
  const partial = output + "." + process.pid;
  try {
    if (!existsSync(original)) {
      const download = join(temp, "model.onnx");
      execFileSync("curl", ["-fsSL", "--proto", "=https", "--retry", "3", "--max-filesize", String(spec.bytes),
        url, "-o", download], { windowsHide: true, stdio: "inherit" });
      verify(readFileSync(download));
      renameSync(download, original);
    }
    const data = readFileSync(original);
    verify(data);
    const packed = deflateSync(shuffle(data, false), { level: 6 });
    writeFileSync(partial, packed);
    verifyPacked(partial);
    renameSync(partial, output);
    console.log("BiRefNet Lite", spec.bytes, "->", packed.length, "bytes");
  } finally {
    rmSync(temp, { recursive: true, force: true });
    rmSync(partial, { force: true });
  }
}
