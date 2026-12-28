import { useEffect } from "react";

const numeric = 'input[type="number"], input[type="range"], input[inputmode="numeric"], input[inputmode="decimal"]';

/** Increment without rounding a typed fractional value onto the HTML min/step
 * lattice. Formatting controls can include a unit, e.g. "12.5pt". */
function increment(input: HTMLInputElement, direction: number) {
  const match = input.value.trim().match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(\s*[a-z%°]*)$/iu);
  if (!match && input.value.trim() !== "") return;
  const step = Number(input.step || input.dataset.step) || 1;
  const min = input.dataset.min ?? input.min;
  const max = input.dataset.max ?? input.max;
  const start = Number(match?.[1] ?? 0);
  const next = Math.max(min ? Number(min) : -Infinity,
    Math.min(max ? Number(max) : Infinity, Number((start + direction * step).toFixed(10))));
  if (!Number.isFinite(next) || (start === next && match) || (input.dataset.minExclusive && next === Number(min))) return;

  // React tracks assignments on the instance. Set the native value so the
  // same input/change path runs as for a spinner or a keyboard edit.
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  set?.call(input, next + (match?.[2] ?? ""));
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

/** Wheel editing is opt-in by both focus and pointer location. */
export function useNumericWheel() {
  useEffect(() => {
    let composing = false;
    const start = () => { composing = true; };
    const end = () => { composing = false; };
    const wheel = (event: WheelEvent) => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement) || input !== document.activeElement || !input.matches(numeric)
          || event.defaultPrevented || event.deltaY === 0 || event.ctrlKey || event.metaKey
          || input.disabled || input.readOnly) return;
      event.preventDefault();
      event.stopPropagation();
      if (!composing) increment(input, -Math.sign(event.deltaY));
    };
    window.addEventListener("compositionstart", start, true);
    window.addEventListener("compositionend", end, true);
    window.addEventListener("blur", end);
    window.addEventListener("wheel", wheel, { capture: true, passive: false });
    return () => {
      window.removeEventListener("compositionstart", start, true);
      window.removeEventListener("compositionend", end, true);
      window.removeEventListener("blur", end);
      window.removeEventListener("wheel", wheel, true);
    };
  }, []);
}
