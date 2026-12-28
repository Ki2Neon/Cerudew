import { imageStyle } from "../../fixtures/image-style";
import type { ImagePatch } from "../../../src/contracts/generated";

export function imageFixture(text: boolean): ImagePatch {
  return {
    token: "test", name: "画像.png", width: 800, height: 600, revision: 0, photo: 0,
    dirty: false, canUndo: text, canRedo: false, canPaste: false, hasMask: false, warning: null, order: null, selectionChanged: true,
    source: [800, 600], natural: [800, 600], extent: [800, 600], matrix: [1, 0, 0, 1, 0, 0],
    settings: {
      geometry: { crop: { x: 0, y: 0, w: 1, h: 1 }, angle: 0, flipX: false, flipY: false, output: null },
      tone: { brightness: 0, contrast: 0, exposure: 0, highlights: 0, shadows: 0, hue: 0, saturation: 0, temperature: 0, gamma: 1 },
      background: null, feather: 0,
    },
    selection: text ? { id: 5, text: "初期", style: { ...imageStyle }, preview: [] } : null,
    items: text ? [{ id: 5, tool: "text", visible: true, locked: false, label: "初期", width: 90, height: 30, margin: 4,
      matrix: [1, 0, 0, 1, 120, 180], raster: 0, ink: null, line: null }] : [],
  };
}
