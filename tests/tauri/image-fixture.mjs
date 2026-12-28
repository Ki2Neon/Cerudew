import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";

// Local test drawings in two formats. Never depend on a photo, fonts or a download.
export function sampleImages() {
  const w = 640, h = 400;
  const png = Buffer.alloc(h * (1 + w * 3));
  const bmp = Buffer.alloc(54 + h * w * 3);
  bmp.write("BM");
  for (const [at, n] of [[2, bmp.length], [10, 54], [14, 40], [18, w], [22, h], [34, w * h * 3]]) bmp.writeUInt32LE(n, at);
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(24, 28);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = Math.hypot(x - w / 2, y - h / 2);
      const c = d < 120 ? [218, 94 + x / 8, 40] : [230 - y / 8, 239 - y / 32, 246];
      png.set(c, y * (w * 3 + 1) + 1 + 3 * x);
      bmp.set(c.reverse(), 54 + ((h - 1 - y) * w + x) * 3);
    }
  }
  function chunk(type, data) {
    const b = Buffer.alloc(data.length + 12);
    b.writeUInt32BE(data.length);
    b.write(type, 4);
    b.set(data, 8);
    b.writeUInt32BE(crc32(b.subarray(4, -4)), b.length - 4);
    return b;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return {
    bmp,
    png: Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", ihdr),
      chunk("IDAT", deflateSync(png)), chunk("IEND", Buffer.alloc(0))]),
  };
}

export function createImageFixture(root, config) {
  const state = join(config, "state");
  mkdirSync(state, { recursive: true });
  const imageWindow = {
    width: 280, height: 220, visible: true, sort: "name", expanded: [{ rootId: "p", relativePath: "" }],
  };
  writeFileSync(join(state, "file-workspace.json"), JSON.stringify({
    roots: [{ id: "p", label: "Project", path: root }],
    windows: { main: imageWindow, "tray-untitled-1": imageWindow },
  }));
  const { png, bmp } = sampleImages();
  writeFileSync(join(root, "図.png"), png);
  writeFileSync(join(root, "pair.bmp"), bmp);
  writeFileSync(join(root, "other.lock"), "keep");
  writeFileSync(join(root, ".cerudew-memo.lock"), "managed");
  writeFileSync(join(root, "document.md"),
    '# Image editing\n\n![図](図.png)\n\n![first](pair.bmp "A") ![second](pair.bmp "B")\n');
}
