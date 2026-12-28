import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { assemblyGlb } from "./assembly.mjs";

// Build the same sample in the real document preview and the public 3D viewer.
export async function sampleModel(directory) {
  const bytes = await assemblyGlb({ wheel: 0x0068db, pinion: 0xfcc626, curveSegments: 10 });
  await writeFile(directory + "/gears.glb", bytes);
}

// Silent shape study for the workshop. Encode at a fixed frame rate independent
// of the machine's rendering speed. Playwright's bundled ffmpeg accepts MJPEG.
export async function sampleVideo(page, directory) {
  const frames = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 800;
    canvas.height = 450;
    const ctx = canvas.getContext("2d");
    const palette = ["#0068db", "#fcc626", "#171717", "#84cffa", "#fff"];
    const frames = [];
    for (let i = 0; i < 150; i++) {
      const phase = 2 * Math.PI * i / 150;
      for (let n = 0; n < 12; n++) {
        const x = n % 4;
        const y = Math.floor(n / 4);
        ctx.save();
        ctx.translate(100 + x * 200, 25 + y * 200);
        ctx.fillStyle = palette[(x + 2 * y) % 5];
        ctx.fillRect(-100, -100, 200, 200);
        ctx.rotate((n % 2 ? phase : -phase) + n * Math.PI / 2);
        ctx.fillStyle = palette[(x + 2 * y + 2) % 5];
        ctx.beginPath();
        ctx.arc(0, 0, 94, 0, Math.PI);
        ctx.fill();
        ctx.fillStyle = palette[(x + 2 * y + 3) % 5];
        ctx.beginPath();
        ctx.arc(0, -44, 42, 0, 2 * Math.PI);
        ctx.fill();
        ctx.restore();
      }
      frames.push(canvas.toDataURL("image/jpeg", 0.98).split(",")[1]);
    }
    return frames;
  });
  await writeFile(directory + "/motion.jpg", Buffer.from(frames[0], "base64"));
  execFileSync(process.env.FFMPEG || "ffmpeg", [
    "-y", "-hide_banner", "-loglevel", "error", "-f", "image2pipe", "-framerate", "25", "-c:v", "mjpeg",
    "-i", "pipe:0", "-an", "-c:v", "libvpx-vp9", "-pix_fmt", "yuv420p", "-b:v", "480k", "motion.webm",
  ], { cwd: directory, input: Buffer.concat(frames.map(data => Buffer.from(data, "base64"))) });
}
