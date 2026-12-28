import type { ImageItem, ImageLine, ImagePatch, ImageRect } from "../../../contracts/generated";

export type XY = { x: number; y: number };
export type Matrix = ImageItem["matrix"];
export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function asMatrix(m: DOMMatrix): Matrix {
  return [m.a, m.b, m.c, m.d, m.e, m.f];
}

/** Pointer coordinates in the ink tile. Include the painted heads but not
 * the entire empty rectangle around a diagonal line. */
export function hitLine(line: ImageLine, both: boolean, point: XY, tolerance: number) {
  const { start: [x, y], end: [u, v], radius, head, headLength: size } = line;
  const length = Math.hypot(u - x, v - y);
  const reach = Math.max(radius, tolerance);
  if (!length) return Math.hypot(point.x - x, point.y - y) <= reach;
  const dx = (u - x) / length, dy = (v - y) / length;
  const along = (point.x - x) * dx + (point.y - y) * dy;
  const across = Math.abs((point.y - y) * dx - (point.x - x) * dy);
  if (Math.hypot(across, along - clamp(along, 0, length)) <= reach) return true;
  if (!head || !size) return false;
  const inHead = (depth: number) => {
    if (depth < 0) return false;
    if (head === "open") return depth <= size + reach && Math.abs(across - depth / 2) <= reach * Math.sqrt(1.25);
    if (head === "diamond") return across * 2 <= Math.min(depth, 2 * size - depth);
    return depth <= size && across * 2 <= depth;
  };
  return inHead(length - along) || both && inHead(along);
}

export function markAt(items: ImageItem[], matrix: DOMMatrix, point: XY, zoom: number, includeLocked: boolean) {
  for (let i = items.length - 1; i >= 0; --i) {
    const item = items[i];
    if (!item.visible || (!includeLocked && item.locked)) continue;
    const local = matrix.multiply(new DOMMatrix(item.matrix));
    if (item.line) {
      const paint = local.multiply(new DOMMatrix(item.ink?.matrix));
      const scale = Math.max(Math.hypot(paint.a, paint.b), Math.hypot(paint.c, paint.d));
      if (hitLine(item.line, item.tool === "doubleArrow", paint.inverse().transformPoint(point), 4 / (zoom * scale))) return item.id;
    } else {
      const p = local.inverse().transformPoint(point);
      const pad = Math.min(item.margin, Math.max(4 / zoom, 3));
      if (p.x >= -pad && p.y >= -pad && p.x <= item.width + pad && p.y <= item.height + pad) return item.id;
    }
  }
  return null;
}

export function itemBounds(item: Pick<ImageItem, "matrix" | "width" | "height">, matrix: DOMMatrix): ImageRect {
  const map = matrix.multiply(new DOMMatrix(item.matrix));
  const corners = [[0, 0], [item.width, 0], [0, item.height], [item.width, item.height]]
    .map(([x, y]) => map.transformPoint({ x, y }));
  const x = Math.min(...corners.map(p => p.x));
  const y = Math.min(...corners.map(p => p.y));
  return { x, y, w: Math.max(...corners.map(p => p.x)) - x, h: Math.max(...corners.map(p => p.y)) - y };
}

export const handles = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
export const center = (r: ImageRect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
export const around = ({ x, y }: XY, transform: DOMMatrix) =>
  new DOMMatrix().translate(x, y).multiply(transform).translate(-x, -y);

export function transformFor(box: ImageRect, handle: string, start: XY, next: XY, lock: boolean) {
  const dx = next.x - start.x, dy = next.y - start.y;
  if (handle === "move") return new DOMMatrix().translate(dx, dy);
  if (handle === "rotate") {
    const c = center(box);
    const angle = (p: XY) => Math.atan2(p.y - c.y, p.x - c.x);
    const degrees = (angle(next) - angle(start)) * 180 / Math.PI;
    return around(c, new DOMMatrix().rotate(lock ? Math.round(degrees / 15) * 15 : degrees));
  }
  const left = handle.includes("w"), top = handle.includes("n");
  let sx = Math.max(0.02, 1 + (left ? -dx : handle.includes("e") ? dx : 0) / box.w);
  let sy = Math.max(0.02, 1 + (top ? -dy : handle.includes("s") ? dy : 0) / box.h);
  if (lock) {
    // Project the drag onto the diagonal from the fixed corner. Vertical
    // jitter on a single line of text should not dominate its horizontal size.
    const w = left ? -box.w : handle.includes("e") ? box.w : 0;
    const h = top ? -box.h : handle.includes("s") ? box.h : 0;
    sx = sy = Math.max(0.02, 1 + (w * dx + h * dy) / (w * w + h * h));
  }
  return around({ x: box.x + (left ? box.w : 0), y: box.y + (top ? box.h : 0) }, new DOMMatrix().scale(sx, sy));
}

export const fullCrop = { x: 0, y: 0, w: 1, h: 1 };

export function fitRatio([width, height]: ImagePatch["extent"], ratio: number, crop: ImageRect) {
  const r = ratio * height / width;
  const w = Math.min(1, r), h = Math.min(1, 1 / r);
  const c = center(crop);
  return { x: clamp(c.x - w / 2, 0, 1 - w), y: clamp(c.y - h / 2, 0, 1 - h), w, h };
}

// Only drag feedback lives here. Rust validates the final normalized rectangle
// against the rotated source bounds and computes the output transform.
export function dragCrop(crop: ImageRect, handle: string, extent: ImagePatch["extent"], from: XY, to: XY, ratio: number) {
  const [width, height] = extent;
  const dx = (to.x - from.x) / width, dy = (to.y - from.y) / height;
  if (handle === "move") return {
    ...crop, x: clamp(crop.x + dx, 0, 1 - crop.w), y: clamp(crop.y + dy, 0, 1 - crop.h),
  };
  const fresh = handle === "new";
  const left = fresh ? dx < 0 : handle.includes("w");
  const top = fresh ? dy < 0 : handle.includes("n");
  const x = fresh ? from.x / width : crop.x + (left ? crop.w : 0);
  const y = fresh ? from.y / height : crop.y + (top ? crop.h : 0);
  const maxW = left ? x : 1 - x, maxH = top ? y : 1 - y;
  let w = clamp(fresh ? Math.abs(dx) : crop.w + (left ? -dx : handle.includes("e") ? dx : 0), 1 / width, maxW);
  let h = clamp(fresh ? Math.abs(dy) : crop.h + (top ? -dy : handle.includes("s") ? dy : 0), 1 / height, maxH);
  if (ratio) {
    const r = ratio * height / width;
    w = Math.min(maxW, maxH * r, Math.abs(dx) > Math.abs(dy) * r ? w : h * r);
    h = w / r;
  }
  if (w * width < 0.5 || h * height < 0.5) return crop;
  return { x: left ? x - w : x, y: top ? y - h : y, w, h };
}

export function visibleTiles(width: number, height: number, screen: { w: number; h: number }, scale: number, offset: XY) {
  const left = Math.max(0, Math.floor(-offset.x / scale / 512) * 512);
  const top = Math.max(0, Math.floor(-offset.y / scale / 512) * 512);
  const right = Math.min((screen.w - offset.x) / scale, width);
  const bottom = Math.min((screen.h - offset.y) / scale, height);
  const tiles: XY[] = [];
  for (let x = left; x < right; x += 512) {
    for (let y = top; y < bottom; y += 512) tiles.push({ x, y });
  }
  return tiles;
}
