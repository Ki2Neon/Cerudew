import { expect, test } from "vitest";
import { openColorEdit } from "../../../src/wasm/cerudewWeb";

// The browser provides an independent CSS color implementation. Comparing
// rendered bytes catches inverse scale errors that round trips alone can hide.
function pixels(css: string) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  expect(CSS.supports("color", css), css).toBe(true);
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  return ctx.getImageData(0, 0, 1, 1).data;
}

function sameColor(source: string, converted: string) {
  const before = pixels(source);
  const after = pixels(converted);
  for (let i = 0; i < 4; ++i) {
    // Canvas quantizes premultiplied alpha before returning unpremultiplied bytes.
    const tolerance = i === 3 ? 0 : 2;
    expect(Math.abs(before[i] - after[i]), source + " -> " + converted + " [" + i + "]").toBeLessThanOrEqual(tolerance);
  }
}

test("the browser paints Rust conversions consistently across CSS Color 4 spaces", () => {
  for (const source of ["#357dab99", "#dd4411", "#aaa", "#fff", "#000"]) {
    for (const value of ["rgb", "rgba", "hsl", "hsla", "hwb", "lab", "lch", "oklab", "oklch",
      "srgb", "srgb-linear", "display-p3", "a98-rgb", "prophoto-rgb", "rec2020", "xyz", "xyz-d50", "xyz-d65"]) {
      const edit = openColorEdit(source)!;
      try {
        const view = edit.apply({ kind: "format", value })!;
        expect(view.format).toBe(value);
        expect(view.clipped, value + " from " + source).toBe(false);
        sameColor(source, view.source);
      } finally {
        edit.dispose();
      }
    }
  }
});

test("percentage channels and hue units use the CSS scale for each color space", () => {
  for (const source of [
    "rgb(50% 25% 10% / 80%)", "hsla(.25turn, 60%, 40%, .75)", "hsl(2rad 35% 60%)",
    "hwb(200grad 15% 30%)", "lab(65% 4% -10%)", "lch(65% 12% 240deg)",
    "oklab(65% -6% 8%)", "oklch(65% 12% .5turn)", "color(display-p3 60% 30% 25%)",
    "color(srgb-linear 10% 20% 30% / 75%)", "rebeccapurple", "transparent",
  ]) {
    const edit = openColorEdit(source)!;
    try {
      const view = edit.apply({ kind: "format", value: "hex" })!;
      expect(view.clipped, source).toBe(false);
      sameColor(source, view.source);
    } finally {
      edit.dispose();
    }
  }
});
