import { expect, test } from "vitest";
import { packStroke } from "../../src/adapters/tauri/imageEditor";
import { imageStyle } from "../fixtures/image-style";
import { dragCrop, fitRatio, fullCrop, hitLine, visibleTiles } from "../../src/ui/components/image/geometry";
import { projectPatch } from "../../src/ui/components/image/useImageSession";
import type { ImageItem, ImageLine, ImagePatch } from "../../src/contracts/generated";

test("line hit testing follows both tips, their shape and the zoom tolerance", () => {
  const line: ImageLine = { start: [0, 0], end: [256, 0], radius: 5, head: "triangle", headLength: 90 };
  const hit = (x: number, y: number) => hitLine(line, false, { x, y }, 1);
  expect(hit(192, 24)).toBe(true);
  expect(hit(64, 24)).toBe(false);
  expect(hitLine(line, true, { x: 64, y: 24 }, 1)).toBe(true);
  expect(hit(126, -20)).toBe(false);
  line.head = "diamond";
  expect(hit(126, -20)).toBe(true);
  line.head = "open";
  expect(hit(192, 12)).toBe(false);
  expect(hit(192, 32)).toBe(true);
  line.end = [100, 100];
  line.head = null;
  expect(hit(50, 30)).toBe(false);
  expect(hit(50, 57)).toBe(true);
  expect(hitLine(line, false, { x: 50, y: 62 }, 10)).toBe(true);
  line.end = [0, 0];
  expect(hit(3, 4)).toBe(true);
  expect(hit(4, 4)).toBe(false);
});

test("a long pen stroke costs twelve bytes per point and one constant UTF-8 header", () => {
  const session = { token: "local", revision: 7 };
  const style = { ...imageStyle, font: "苺" };
  const data = packStroke(session, "pen", style, Array.from({ length: 2000 }, () => [21.5, 712.125, 0.25]));
  const view = new DataView(data.buffer);
  const start = 4 + view.getUint32(0, true);
  expect(data.length - start).toBe(12 * 2000);
  expect(start).toBeLessThan(400);
  expect(JSON.parse(new TextDecoder().decode(data.slice(4, start)))).toEqual({ ...session, style, tool: "pen" });
  expect([0, 4, 8].map(offset => view.getFloat32(start + offset, true))).toEqual([21.5, 712.125, 0.25]);
});

test("the view keeps unchanged objects and rejects stale or foreign patches", () => {
  const a = { id: 3, raster: 2 } as ImageItem;
  const b = { id: 5, raster: 4 } as ImageItem;
  const base = { token: "a", revision: 4, items: [a, b], order: null } as ImagePatch;
  const delta = { ...base, revision: 5, items: [{ ...a, visible: false }] };
  const next = projectPatch(base, delta);
  expect(next.items[0]).toBe(delta.items[0]);
  expect(next.items[1]).toBe(b);
  expect(projectPatch(next, base)).toBe(next);
  expect(projectPatch(next, { ...next, token: "b" })).toBe(next);
  const removed = projectPatch(next, { ...next, revision: 6, order: [5], items: [] });
  expect(removed.items).toEqual([b]);
});

test("crop previews respect the pixel ratio in a non-square rotated extent", () => {
  const bounds: [number, number] = [800, 400];
  const square = fitRatio(bounds, 1, fullCrop);
  expect(square).toEqual({ x: 0.25, y: 0, w: 0.5, h: 1 });
  const cropped = dragCrop(square, "se", bounds, { x: 600, y: 400 }, { x: 500, y: 300 }, 1);
  expect(cropped.w * 800).toBeCloseTo(cropped.h * 400);
  const moved = dragCrop(cropped, "move", bounds, { x: 300, y: 20 }, { x: -10, y: 700 }, 1);
  expect(moved.x).toBe(0);
  expect(moved.y + moved.h).toBe(1);
  expect(moved.w).toEqual(cropped.w);
});

test("zoom requests only the intersecting 512 px tiles", () => {
  const tiles = visibleTiles(16000, 4000, { w: 900, h: 400 }, 2, { x: -1700, y: -2200 });
  expect(tiles).toEqual([{ x: 512, y: 1024 }, { x: 1024, y: 1024 }]);
});
