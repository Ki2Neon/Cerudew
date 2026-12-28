import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { t } from "../../../i18n";
import { useImagePopup } from "./useImageEscape";

/** Floating fields stay inside the modal and track the bar while zooming.
 * Fixed positioning also lets a palette escape the bar's scroll container. */
export function PropertyPopup({ label, trigger, children, className = "" }: {
  label: string; trigger: ReactNode; children: (close: () => void) => ReactNode; className?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useImagePopup(root, open, () => setOpen(false));
  useLayoutEffect(() => {
    const anchor = button.current;
    const node = panel.current;
    if (!open || !anchor || !node) return;
    const place = () => {
      const r = anchor.getBoundingClientRect();
      const bottom = window.innerHeight - r.bottom - 12;
      const above = bottom < node.scrollHeight + 8 && r.top > bottom;
      node.style.maxHeight = Math.max(64, above ? r.top - 12 : bottom) + "px";
      node.style.top = (above ? r.top - node.offsetHeight - 5 : r.bottom + 5) + "px";
      node.style.left = Math.max(6, Math.min(window.innerWidth - node.offsetWidth - 6,
        r.left + r.width / 2 - node.offsetWidth / 2)) + "px";
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(node);
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
    };
  }, [open]);
  return <div className={"ie-trigger " + className} ref={root}>
    <button type="button" aria-expanded={open} aria-label={t(label)} ref={button} title={t(label)}
      onClick={() => setOpen(!open)}>{trigger}</button>
    {open && <div ref={panel} className="ie-property-popup" role="group" aria-label={t(label)}>
      {children(() => {
        // Pointer activation can intentionally leave an inline caption
        // focused. Only restore focus when it would be removed with the popup.
        if (panel.current?.contains(document.activeElement)) button.current?.focus({ preventScroll: true });
        setOpen(false);
      })}
    </div>}
  </div>;
}
