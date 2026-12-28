import { useLayoutEffect, useRef, type RefObject } from "react";

const dismissPopup = "cerudew:image-dismiss";

/** Only a popup consumes the first Escape. Keep the editor's next physical
 * press independent of where focus moves when the popup unmounts. */
export function useImagePopup(root: RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  const current = useRef(close);
  useLayoutEffect(() => { current.current = close; });
  useLayoutEffect(() => {
    if (!open) return;
    const dismiss = (e: Event) => {
      if (e.type === dismissPopup) e.preventDefault();
      else if (e.target instanceof Node && root.current?.contains(e.target)) return;
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && root.current?.contains(focused)) {
        // The popup can unmount before the browser sends focusout, losing a
        // pending number. Commit it while the controlled field is still live.
        if (focused.matches("input[type=number]")) focused.blur();
        if (e.type === dismissPopup) {
          root.current.closest(".image-editor")?.querySelector<HTMLElement>(".ie-viewport")?.focus({ preventScroll: true });
        }
      }
      current.current();
    };
    window.addEventListener("pointerdown", dismiss, true);
    window.addEventListener("focusin", dismiss);
    window.addEventListener(dismissPopup, dismiss);
    return () => {
      window.removeEventListener("pointerdown", dismiss, true);
      window.removeEventListener("focusin", dismiss);
      window.removeEventListener(dismissPopup, dismiss);
    };
  }, [open, root]);
}

/** Own a press through keyup, even after it opens a nested dialog. The timer
 * and progress ring measure the same monotonic interval, never auto-repeat. */
export function useImageEscape(
  holdMs: number, apply: (heldMs: number) => void, interrupt: () => boolean,
) {
  const ring = useRef<SVGCircleElement>(null);
  const current = useRef({ apply, interrupt });
  useLayoutEffect(() => { current.current = { apply, interrupt }; });
  useLayoutEffect(() => {
    let pressed = false;
    let start: number | null = null;
    let timer = 0, frame = 0;
    const clear = () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
      start = null;
      if (ring.current) {
        ring.current.style.strokeDashoffset = "1";
        delete ring.current.dataset.holding;
      }
    };
    const reset = () => { pressed = false; clear(); };
    const tick = () => {
      if (start === null || !ring.current) return;
      ring.current.style.strokeDashoffset = String(Math.max(0, 1 - (performance.now() - start) / holdMs));
      frame = requestAnimationFrame(tick);
    };
    const take = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const down = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
      take(event);
      if (pressed || event.repeat) return;
      pressed = true;
      if (!window.dispatchEvent(new Event(dismissPopup, { cancelable: true })) || current.current.interrupt()) return;
      start = performance.now();
      if (ring.current) ring.current.dataset.holding = "true";
      tick();
      timer = window.setTimeout(() => {
        clear();
        current.current.apply(holdMs);
      }, holdMs);
    };
    const up = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !pressed) return;
      take(event);
      const elapsed = start === null ? null : Math.floor(performance.now() - start);
      reset();
      if (elapsed !== null) current.current.apply(elapsed);
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", reset);
    return () => {
      reset();
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", reset);
    };
  }, [holdMs]);
  return ring;
}
