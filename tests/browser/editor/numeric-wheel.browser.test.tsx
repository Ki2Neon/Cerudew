import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { useState } from "react";
import { expect, test } from "vitest";
import { useNumericWheel } from "../../../src/ui/hooks/useNumericWheel";

function Numbers() {
  useNumericWheel();
  const [value, setValue] = useState("2.5");
  return <>
    <input type="number" min={1} max={4} value={value} onChange={event => setValue(event.target.value)} />
    <output>{value}</output>
    <input type="range" min={-4} max={4} step={0.05} defaultValue={-0.1} />
    <input inputMode="decimal" defaultValue="13.5pt" />
    <input inputMode="numeric" defaultValue="72" data-max="72" />
    <input type="text" defaultValue="30" />
    <input type="number" defaultValue="6" readOnly />
  </>;
}

test("wheel edits only the focused numeric target, respecting fractional steps, units, limits, zoom and IME", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<Numbers />));
    const [number, range, decimal, numeric, text, readOnly] = host.querySelectorAll("input");
    const wheel = (field: HTMLInputElement, deltaY = -100, ctrlKey = false) => field.dispatchEvent(
      new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY, ctrlKey }));
    number.focus();
    expect(wheel(range)).toBe(true);
    expect(wheel(number, -10, true)).toBe(true);
    expect(number.value).toBe("2.5");
    expect(wheel(number)).toBe(false);
    await Promise.resolve();
    expect(host.querySelector("output")!.value).toBe("3.5");
    wheel(number);
    expect(number.value).toBe("4");
    range.focus();
    wheel(range, 50);
    expect(range.value).toBe("-0.15");
    decimal.focus();
    decimal.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    wheel(decimal);
    expect(decimal.value).toBe("13.5pt");
    decimal.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    wheel(decimal);
    expect(decimal.value).toBe("14.5pt");
    numeric.focus();
    wheel(numeric);
    expect(numeric.value).toBe("72");
    wheel(numeric, 5);
    expect(numeric.value).toBe("71");
    for (const field of [text, readOnly]) {
      field.focus();
      expect(wheel(field)).toBe(true);
    }
  } finally {
    root.unmount();
    host.remove();
  }
});
