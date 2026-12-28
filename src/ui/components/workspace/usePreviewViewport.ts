import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";

type Anchor = {
  viewport: HTMLElement;
  target: Element;
  x: number;
  y: number;
  fractionX: number;
  fractionY: number;
};

const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 8;

/** Fit is recalculated by the document or media surface. This local scale
 * applies on top of that fit and never changes the editor's zoom setting. */
export function usePreviewViewport(large: boolean, mode: string, page: number) {
  const content = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const anchor = useRef<Anchor | null>(null);
  const gesture = useRef<{
    x: number; y: number; left: number; top: number; stage: HTMLElement | null; moved: boolean;
  } | null>(null);

  useLayoutEffect(() => {
    anchor.current = null;
    setZoom(1);
  }, [large, mode, page]);

  useLayoutEffect(() => {
    const body = content.current!;
    function wheel(event: WheelEvent) {
      if (!event.ctrlKey || !event.deltaY || !(event.target instanceof Element)) return;
      event.preventDefault();
      // The embedded 3D camera handles zoom directly on its own canvas.
      if (event.target.closest(".cerudew-model-viewer")) return;
      const viewport = body.querySelector<HTMLElement>(".fw-pixels, .fw-source-scroll, .preview-section__body");
      const target = event.target.closest(".preview-section__page-scale") ?? viewport?.firstElementChild;
      if (!viewport || !target) return;
      event.stopPropagation();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? viewport.clientHeight : 1;
      const { clientX: x, clientY: y } = event;
      const rect = target.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      anchor.current = {
        viewport, target, x, y,
        fractionX: (x - rect.left) / rect.width,
        fractionY: (y - rect.top) / rect.height,
      };
      const factor = Math.exp(-event.deltaY * unit * 0.0015);
      setZoom((scale) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale * factor)));
    }
    // React delegates wheel listeners as passive. Intercept Ctrl+wheel here
    // so the WebView cannot also zoom the entire application.
    body.addEventListener("wheel", wheel, { passive: false, capture: true });
    return () => body.removeEventListener("wheel", wheel, true);
  }, []);

  useLayoutEffect(() => {
    if (!anchor.current) return;
    const { viewport, target, fractionX, fractionY, x, y } = anchor.current;
    anchor.current = null;
    const rect = target.getBoundingClientRect();
    viewport.scrollLeft += rect.left + rect.width * fractionX - x;
    viewport.scrollTop += rect.top + rect.height * fractionY - y;
  }, [zoom]);

  function onPointerDownCapture(event: PointerEvent) {
    gesture.current = null;
    if (event.button !== 0 || !(event.target instanceof Element)) return;
    const stage = zoom > 1 ? event.target.closest<HTMLElement>(".fw-pixels") : null;
    gesture.current = {
      x: event.clientX, y: event.clientY, stage, moved: false,
      left: stage?.scrollLeft ?? 0, top: stage?.scrollTop ?? 0,
    };
    stage?.setPointerCapture(event.pointerId);
  }

  function onPointerMoveCapture(event: PointerEvent) {
    const drag = gesture.current;
    if (!drag || !(event.buttons & 1)) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) < 4 && !drag.moved) return;
    drag.moved = true;
    if (drag.stage) {
      drag.stage.scrollLeft = drag.left - dx;
      drag.stage.scrollTop = drag.top - dy;
    }
  }

  return { content, zoom, onPointerDownCapture, onPointerMoveCapture, wasDragged: () => gesture.current?.moved };
}
