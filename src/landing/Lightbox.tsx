import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useLayoutEffect, useRef, type ReactNode } from "react";

type LightboxProps = {
  title: string;
  children: ReactNode;
  onClose: () => void;
  onMove?: (step: number) => void;
};

export function Lightbox({ title, children, onClose, onMove }: LightboxProps) {
  const viewer = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { viewer.current?.showModal(); }, []);
  return <dialog ref={viewer} aria-label={onMove ? "操作画面の拡大表示" : title}
    className={onMove ? "gallery-viewer" : "media-viewer"} onClose={onClose}
    onClick={event => { if (event.target === event.currentTarget) viewer.current?.close(); }}
    onKeyDown={event => {
      if (!onMove || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
      event.preventDefault();
      onMove(event.key === "ArrowLeft" ? -1 : 1);
    }}>
    <div className="viewer-bar">
      {onMove && <button className="icon-button" onClick={() => onMove(-1)} aria-label="前の画面"><ChevronLeft /></button>}
      <span aria-live="polite">{title}</span>
      {onMove && <button className="icon-button" onClick={() => onMove(1)} aria-label="次の画面"><ChevronRight /></button>}
      <button className="icon-button" onClick={() => viewer.current?.close()} aria-label="閉じる"><X /></button>
    </div>
    {children}
  </dialog>;
}
