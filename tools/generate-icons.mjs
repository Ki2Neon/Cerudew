import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const output = "src-tauri/icons";
const work = ".tmp/icons";
const source = readFileSync(resolve(root, "app-icon.png"));
const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
// Minimum enclosing circle of the visible artwork, rounded out to whole pixels.
const artwork = { size: 902, cx: 427, cy: 540, radius: 492 };

function generate(input, dir, sizes = []) {
  const args = sizes.flatMap(size => ["--png", String(size)]);
  execFileSync(process.execPath, ["tools/tauri.mjs", "icon", input, "-o", dir, ...args],
    { cwd: root, stdio: "inherit" });
}

// Reframe before scaling so the Android mask never clips the yellow tip.
function circleFrame(radius) {
  const { cx, cy, size: width } = artwork;
  const size = radius * 2;
  const svg = `${work}/circle-${size}.svg`;
  writeFileSync(resolve(root, svg),
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
    `viewBox="${cx - radius} ${cy - radius} ${size} ${size}" width="${size}" height="${size}">` +
    `<image width="${width}" height="${width}" xlink:href="data:image/png;base64,${source.toString("base64")}"/></svg>`);
  generate(svg, work, [size]);
  return `${work}/${size}x${size}.png`;
}

function android(input, suffix, dp) {
  generate(input, work, Object.values(densities).map(scale => dp * scale));
  for (const [density, scale] of Object.entries(densities)) {
    const size = dp * scale;
    copyFileSync(resolve(root, work, `${size}x${size}.png`),
      resolve(root, output, "android", `mipmap-${density}`, `ic_launcher${suffix}.png`));
  }
}

if (source.readUInt32BE(16) !== artwork.size || source.readUInt32BE(20) !== artwork.size) {
  throw new Error("Recalculate the Android frame for the new app-icon.png dimensions.");
}
mkdirSync(resolve(root, work), { recursive: true });
generate("app-icon.png", output);
copyFileSync(resolve(root, output, "128x128@2x.png"), resolve(root, "public/cerudew.png"));
android("app-icon.png", "", 48);
android(circleFrame(artwork.radius), "_round", 48);
// Android adaptive icons show the central 66dp of a 108dp layer under all masks.
android(circleFrame(Math.ceil(artwork.radius * 108 / 66)), "_foreground", 108);
