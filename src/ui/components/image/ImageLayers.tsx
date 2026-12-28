import { memo, useState } from "react";
import { imageGateway, type Sample } from "../../../adapters/tauri/imageEditor";
import type { ImageItem, ImagePatch, ImageSelection, ImageStyle } from "../../../contracts/generated";
import { t } from "../../../i18n";
import { visibleTiles } from "./geometry";
import { isStroke, rgb, type Tool } from "./tools";
import type { Viewport } from "./useViewport";

export function Photo({ src, tiles, viewport, view, error }: {
  src: string; tiles: boolean; viewport: Viewport; view: ImagePatch; error: (s: string) => void;
}) {
  const { width, height, photo, token } = view;
  const { screen, scale, offset } = viewport;
  const visible = tiles ? visibleTiles(width, height, screen, scale, offset) : [];
  const [ready, setReady] = useState<{ key: string; ids: Set<string> }>({ key: "", ids: new Set() });
  const urls = visible.map(({ x, y }) => imageGateway.url(token, "tile", photo, x, y));
  const loaded = urls.length > 0 && ready.key === src && urls.every(url => ready.ids.has(url));
  return <>
    <img className="ie-photo" draggable={false} src={src} alt={view.name} style={{ visibility: loaded ? "hidden" : "visible" }}
      onError={event => {
        if (event.currentTarget.currentSrc === src && !src.includes(".draft.")) error(t("プレビューを読み込めません。"));
      }} />
    {visible.map(({ x, y }, i) =>
      <img className="ie-tile" key={urls[i]} src={urls[i]} draggable={false} alt=""
        style={{ left: x, top: y, width: Math.min(width - x, 512), height: Math.min(height - y, 512), visibility: loaded ? "visible" : "hidden" }}
        onLoad={() => setReady(prev => ({ key: src, ids: new Set(prev.key === src ? prev.ids : []).add(urls[i]) }))} />)}
  </>;
}

export const Mark = memo(function Mark({ token, item, matrix, gesture, zoom, selection }: {
  token: string; item: ImageItem; matrix: DOMMatrix; gesture?: DOMMatrix; zoom: number;
  selection: ImageSelection | null;
}) {
  const local = matrix.multiply(new DOMMatrix(item.matrix));
  const ink = new DOMMatrix(item.ink?.matrix);
  const paint = local.multiply(ink);
  const { width, height, margin } = item;
  if (gesture && item.tool !== "text" && selection &&
    (Math.abs(Math.hypot(gesture.a, gesture.b) - 1) > 1e-6 || Math.abs(Math.hypot(gesture.c, gesture.d) - 1) > 1e-6)) {
    const path = paint.inverse().multiply(gesture).multiply(local);
    return <svg className="ie-ghost" width="100%" height="100%" aria-hidden data-resizing={item.id}>
      <g transform={paint.toString()}><Vector tool={item.tool} style={selection.style} points={selection.preview}
        box={[0, 0, width, height]} path={path} /></g>
    </svg>;
  }
  const density = zoom * Math.max(Math.hypot(paint.a, paint.b), Math.hypot(paint.c, paint.d));
  const scale = Math.max(12, Math.min(400, Math.round(100 * 2 ** Math.ceil(Math.log2(density)))));
  return <div data-mark={item.id} data-locked={item.locked} className="ie-mark"
    style={{ width, height, transform: (gesture ? gesture.multiply(local) : local).toString() }}>
    <img draggable={false} alt="" src={imageGateway.url(token, "mark", item.raster, item.id, scale)}
      style={{ transform: ink.translate(-margin, -margin).toString(),
        width: (item.ink?.width ?? width) + 2 * margin, height: (item.ink?.height ?? height) + 2 * margin }} />
  </div>;
});

// Map path points before SVG stroking. This preserves the ink coordinate system
// through horizontal, vertical and rotated stretches, including pen pressure.
function Vector({ tool, style, points, box, path, zoom = 1, drawing = false }: {
  tool: Tool; style: ImageStyle; points: Sample[]; box: [number, number, number, number];
  path: DOMMatrix; zoom?: number; drawing?: boolean;
}) {
  const [l, top, w, h] = box;
  const pair = (x: number, y: number) => {
    const p = path.transformPoint({ x: x + l, y: y + top });
    return p.x + "," + p.y;
  };
  const shape = () => {
    if (tool === "ellipse") {
      const x = w / 2, y = h / 2, k = 0.55228475;
      return ["M", pair(x, 0), "C", pair(x + k * x, 0), pair(w, y - k * y), pair(w, y),
        "C", pair(w, y + k * y), pair(x + k * x, h), pair(x, h),
        "C", pair(x - k * x, h), pair(0, y + k * y), pair(0, y),
        "C", pair(0, y - k * y), pair(x - k * x, 0), pair(x, 0), "Z"].join(" ");
    }
    if (tool === "triangle") return ["M", pair(w / 2, 0), pair(w, h), pair(0, h), "Z"].join(" ");
    if (tool === "rounded") {
      const r = Math.min(w, h) * 0.18;
      return ["M", pair(r, 0), pair(w - r, 0), "Q", pair(w, 0), pair(w, r), "L", pair(w, h - r),
        "Q", pair(w, h), pair(w - r, h), "L", pair(r, h), "Q", pair(0, h), pair(0, h - r),
        "L", pair(0, r), "Q", pair(0, 0), pair(r, 0), "Z"].join(" ");
    }
    return ["M", pair(0, 0), pair(w, 0), pair(w, h), pair(0, h), "Z"].join(" ");
  };
  const samples = points.map(([x, y, pressure]) => {
    const p = path.transformPoint({ x, y });
    return [p.x, p.y, pressure] as Sample;
  });
  const [x, y] = samples[0] ?? [0, 0];
  const [u, v] = samples[samples.length - 1] ?? [0, 0];
  const mask = tool === "erase" || tool === "restore";
  const guide = tool === "baseline" || tool === "text";
  const arrow = tool === "arrow" || tool === "doubleArrow";
  const stroke = mask ? (tool === "erase" ? "#f16e60" : "#40ba89") : guide ? "#3185ff" : rgb(style.stroke);
  const fill = style.fill !== null && !guide && !isStroke(tool) ? rgb(style.fill) : "none";
  const sequence = samples.map(p => p[0] + "," + p[1]).join(" ");
  const length = Math.hypot(u - x, v - y);
  const n = Math.min(length * 0.46, style.thickness * style.headScale);
  const tip = (a: number, b: number, angle: number) => <g transform={`translate(${a},${b}) rotate(${angle})`} strokeDasharray="none">
    <path d={`M ${-n} ${n / 2} L 0 0 L ${-n} ${-n / 2}` + (style.head === "diamond" ? ` L ${-2 * n} 0 Z` : "")}
      fill={style.head === "open" ? "none" : stroke} stroke={style.head === "open" ? stroke : "none"} />
  </g>;
  const angle = Math.atan2(v - y, u - x) * 180 / Math.PI;
  return <g stroke={stroke} strokeWidth={guide ? 2 / zoom : style.thickness} opacity={mask ? 0.55 : style.opacity}
    fill={fill} strokeLinejoin="round" strokeLinecap="round"
    strokeDasharray={guide ? `${6 / zoom} ${4 / zoom}` :
      style.dashed && !isStroke(tool) ? `${style.thickness * 3} ${style.thickness * 2}` : undefined}>
    {tool === "polygon" ? <polygon points={sequence} fillRule="evenodd" /> :
      isStroke(tool) ? <path d={brush(samples, style.thickness)} fill={stroke} stroke="none" /> :
        arrow || tool === "line" || tool === "baseline" ? <polyline points={sequence} fill="none" /> :
          <path d={shape()} />}
    {arrow && length > 0 && tip(u, v, angle)}
    {tool === "doubleArrow" && length > 0 && tip(x, y, angle + 180)}
    {drawing && tool === "polygon" && samples.map(([a, b], i) => <circle key={i} cx={a} cy={b} fill={stroke} r={4 / zoom} />)}
  </g>;
}

function brush(samples: Sample[], thickness: number) {
  const radius = (p: Sample) => 0.5 * thickness * Math.max(0.08, p[2]);
  return samples.map(([x, y], i) => {
    const r = radius(samples[i]);
    const disk = `M${x - r} ${y}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0Z`;
    if (!i) return disk;
    const [a, b] = samples[i - 1];
    const length = Math.hypot(x - a, y - b);
    if (length < 0.0001) return disk;
    const nx = (b - y) / length, ny = (x - a) / length, old = radius(samples[i - 1]);
    return disk + `M${a - nx * old} ${b - ny * old} L${x - nx * r} ${y - ny * r} ${x + nx * r} ${y + ny * r} ${a + nx * old} ${b + ny * old}Z`;
  }).join("");
}

// Only the transient input outline is drawn in the WebView. The published
// path, glyphs and brush masks are rasterized by the same Rust code as Save.
export function Ghost({ points, tool, style, zoom }: {
  points: Sample[]; tool: Tool; style: ImageStyle; zoom: number;
}) {
  if (!points.length) return null;
  const [x, y] = points[0];
  const [u, v] = points[points.length - 1];
  const w = Math.abs(u - x), h = Math.abs(v - y), l = Math.min(x, u), top = Math.min(y, v);
  return <svg className="ie-ghost" width="100%" height="100%" aria-hidden>
    <Vector {...{ tool, style, points, zoom }} box={[l, top, w, h]} path={new DOMMatrix()} drawing />
  </svg>;
}
