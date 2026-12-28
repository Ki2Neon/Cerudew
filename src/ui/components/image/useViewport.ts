import { useLayoutEffect, useRef, useState } from "react";
import { clamp, type XY } from "./geometry";

export function useViewport(width: number, height: number) {
  const host = useRef<HTMLDivElement>(null);
  const [screen, setScreen] = useState({ w: 0, h: 0 });
  const [manual, setManual] = useState<{ scale: number; dx: number; dy: number } | null>(null);
  useLayoutEffect(() => {
    const node = host.current!;
    const observer = new ResizeObserver(([entry]) => {
      setScreen({ w: entry.contentRect.width, h: entry.contentRect.height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const fit = Math.max(0.001, Math.min((screen.w - 56) / width, (screen.h - 56) / height, 8));
  const scale = manual?.scale ?? fit;
  const centered = (s: number) => ({ x: (screen.w - width * s) / 2, y: (screen.h - height * s) / 2 });
  const origin = centered(scale);
  const offset = { x: origin.x + (manual?.dx ?? 0), y: origin.y + (manual?.dy ?? 0) };
  const at = (p: XY) => ({ x: (p.x - offset.x) / scale, y: (p.y - offset.y) / scale });
  const local = (p: Pick<PointerEvent, "clientX" | "clientY">) => {
    const rect = host.current!.getBoundingClientRect();
    return { x: p.clientX - rect.left, y: p.clientY - rect.top };
  };

  const fitView = () => setManual(null);
  function position(newScale: number, anchor: XY, point: XY) {
    const s = clamp(newScale, Math.min(fit, 0.05), 32);
    const origin = centered(s);
    const move = (value: number, max: number) => clamp(value, -Math.max(0, max - 32), Math.max(0, max - 32));
    setManual({
      scale: s, dx: move(anchor.x - point.x * s - origin.x, (screen.w + width * s) / 2),
      dy: move(anchor.y - point.y * s - origin.y, (screen.h + height * s) / 2),
    });
  }
  const zoom = (target: number, anchor = { x: screen.w / 2, y: screen.h / 2 }) =>
    position(target, anchor, at(anchor));
  return { host, screen, scale, offset, at, local, fitView, position, zoom, auto: manual === null };
}

export type Viewport = ReturnType<typeof useViewport>;
