import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { Sample } from "../../../adapters/tauri/imageEditor";
import type { ImageRect, ImageStyle, ImageTool } from "../../../contracts/generated";
import { asMatrix, clamp, dragCrop, itemBounds, transformFor, type XY } from "./geometry";
import { commitCrop } from "./PhotoPanels";
import { isStroke, type Tool } from "./tools";
import type { ImageController } from "./useImageSession";
import type { Viewport } from "./useViewport";

export type Gestures = {
  editor: ImageController; tool: Tool; style: ImageStyle; ratio: number; autoCrop: boolean;
  insert: (tool: ImageTool, samples: Sample[]) => void; select: (id: number | null, focus?: boolean) => void;
};
type Drag = {
  pointer: number; start: XY; samples: Sample[]; handle: string;
  mark?: { id: number; text: boolean; bounds: ImageRect }; crop?: ImageRect; matrix?: DOMMatrix;
};
type Pinch = { start: XY; distance: number; scale: number };
const gap = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);

export function useGestures(props: Gestures, viewport: Viewport, width: number, height: number) {
  const { editor, tool, style, ratio, select, insert } = props;
  const { view, apply } = editor;
  const drag = useRef<Drag | null>(null);
  const pinch = useRef<Pinch | null>(null);
  const touches = useRef(new Map<number, XY>());
  const [ghost, setGhost] = useState<Sample[]>([]);
  const [crop, setCrop] = useState<ImageRect | null>(null);
  const [transform, setTransform] = useState<{ id: number; matrix: DOMMatrix } | null>(null);
  const [polygon, setPolygon] = useState<Sample[]>([]);
  const [pan, setPan] = useState(false);
  const frame = useRef<number | null>(null);

  function clear() {
    drag.current = null;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    setCrop(null);
    setGhost([]);
    setTransform(null);
  }
  useEffect(() => {
    setPolygon([]);
    clear();
    return () => { if (frame.current !== null) cancelAnimationFrame(frame.current); };
  }, [tool]);

  function finishPolygon() {
    if (polygon.length < 3) return;
    insert("polygon", polygon);
    setPolygon([]);
  }
  function track(event: PointerEvent) {
    touches.current.set(event.pointerId, viewport.local(event));
    if (touches.current.size < 2) return false;
    const [a, b] = Array.from(touches.current.values());
    const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (!pinch.current) {
      clear();
      pinch.current = { start: viewport.at(center), scale: viewport.scale, distance: Math.max(1, gap(a, b)) };
    }
    const { scale, distance, start } = pinch.current;
    viewport.position(scale * gap(a, b) / distance, center, start);
    return true;
  }
  function pressure(e: globalThis.PointerEvent) {
    return e.pointerType === "pen" && e.pressure ? e.pressure : 1;
  }
  function down(event: PointerEvent<HTMLDivElement>, id: number | null) {
    if (event.button > 1 || editor.work || editor.draft) return;
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    if (track(event)) return;
    const start = viewport.at(viewport.local(event));
    const target = event.target as HTMLElement;
    const inside = start.x >= 0 && start.x < width && start.y >= 0 && start.y < height;
    const handle = target.closest<HTMLElement>("[data-handle]")?.dataset.handle;
    const mark = id === null ? undefined : view.items.find(item => item.id === id && !item.locked);
    const next = { pointer: event.pointerId, start, samples: [[start.x, start.y, pressure(event.nativeEvent)]] as Sample[] };
    if (event.button === 1 || pan || tool === "pan" || (!inside && !handle)) {
      drag.current = { ...next, handle: "pan" };
    } else if (tool === "select") {
      if (mark) {
        if (view.selection?.id !== mark.id) select(mark.id);
        drag.current = {
          ...next, handle: handle ?? "move", mark: { id: mark.id, text: mark.tool === "text", bounds: itemBounds(mark, new DOMMatrix(view.matrix)) },
        };
      } else {
        if (view.selection) select(null);
        drag.current = { ...next, handle: "pan" };
      }
    } else if (tool === "crop") {
      // The initial box fills the entire image. Dragging its interior
      // should start a new crop instead of trying to move an immovable box.
      const current = view.settings.geometry.crop;
      const full = current.w >= 1 && current.h >= 1;
      drag.current = { ...next, handle: full && handle === "move" ? "new" : handle ?? "new" };
    } else if (tool === "polygon") {
      if (polygon.length >= 3 && gap(start, { x: polygon[0][0], y: polygon[0][1] }) * viewport.scale < 10) finishPolygon();
      else if (!polygon.length || gap(start, { x: polygon[polygon.length - 1][0], y: polygon[polygon.length - 1][1] }) * viewport.scale > 2) {
        setPolygon([...polygon, next.samples[0]]);
      }
    } else {
      drag.current = { ...next, handle: "draw" };
    }
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    if (!touches.current.has(event.pointerId) || track(event)) return;
    const d = drag.current;
    if (!d || d.pointer !== event.pointerId) return;
    const local = viewport.local(event);
    if (d.handle === "pan") {
      viewport.position(viewport.scale, local, d.start);
      return;
    }
    const point = viewport.at(local);
    if (tool === "crop") {
      d.crop = dragCrop(view.settings.geometry.crop, d.handle, view.extent, d.start, point, ratio);
      setCrop(d.crop);
    } else if (d.mark) {
      d.matrix = transformFor(d.mark.bounds, d.handle, d.start, point, event.shiftKey || (d.mark.text && d.handle !== "rotate"));
      setTransform({ id: d.mark.id, matrix: d.matrix });
    } else {
      if (isStroke(tool)) {
        const batch = event.nativeEvent.getCoalescedEvents?.();
        const rect = event.currentTarget.getBoundingClientRect();
        for (const raw of batch?.length ? batch : [event.nativeEvent]) {
          const pos = viewport.at({ x: raw.clientX - rect.left, y: raw.clientY - rect.top });
          d.samples.push([pos.x, pos.y, pressure(raw)]);
        }
      } else {
        d.samples[1] = [clamp(point.x, 0, width), clamp(point.y, 0, height), 1];
      }
      if (frame.current === null) frame.current = requestAnimationFrame(() => {
        frame.current = null;
        // Keep all pressure samples for the native stroke. Bound the size
        // of the per-frame SVG used for temporary pointer feedback.
        const stride = Math.ceil(d.samples.length / 4096);
        setGhost(stride === 1 ? [...d.samples] :
          d.samples.filter((_, i) => i % stride === 0 || i === d.samples.length - 1));
      });
    }
  }

  function up(event: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    const end = viewport.at(viewport.local(event));
    const moved = d && gap(d.start, end) * viewport.scale > 2;
    if (d && d.pointer === event.pointerId && moved && d.handle !== "pan") move(event);
    touches.current.delete(event.pointerId);
    if (touches.current.size < 2) pinch.current = null;
    if (!d || d.pointer !== event.pointerId) return;
    clear();
    if (d.handle === "pan") return;
    if (d.mark) {
      if (moved && d.matrix) void apply({ kind: "transform", id: d.mark.id, matrix: asMatrix(d.matrix) });
    } else if (tool === "crop") {
      if (moved && d.crop) commitCrop(editor, d.crop);
    } else if (tool === "baseline") {
      if (moved) void editor.suggest([d.start.x, d.start.y, end.x, end.y]).then(angle => {
        if (angle != null) void apply(props.autoCrop ? { kind: "trim", angle } : {
          kind: "settings", settings: { ...view.settings, geometry: { ...view.settings.geometry, output: null, angle } },
        });
      });
    } else if (isStroke(tool)) {
      if (event.pointerType === "pen" && d.samples.length > 1) d.samples[d.samples.length - 1][2] = d.samples[d.samples.length - 2][2];
      void editor.stroke(tool, style, d.samples);
    } else if (tool !== "select" && tool !== "pan" && (moved || tool === "text")) {
      insert(tool, moved ? d.samples : d.samples.slice(0, 1));
    }
  }

  const cancel = (event: PointerEvent) => {
    touches.current.delete(event.pointerId);
    pinch.current = null;
    if (drag.current?.pointer === event.pointerId) clear();
  };
  return {
    down, move, up, cancel, crop, transform, ghost, polygon, pan, setPan, finishPolygon,
    abort() {
      const handled = !!drag.current || polygon.length > 0;
      setPolygon([]);
      clear();
      return handled;
    },
    stepBack() { setPolygon(polygon.slice(0, -1)); },
  };
}
