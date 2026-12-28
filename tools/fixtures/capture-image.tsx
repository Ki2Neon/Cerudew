// Capture the desktop image editor with a local, read-only example. This module
// runs only in the isolated Playwright tab after the WebAssembly tools are ready.
import { createRoot } from "react-dom/client";
import { imageGateway } from "../../src/adapters/tauri/imageEditor";
import type { ImagePatch } from "../../src/contracts/generated";
import ImageEditor from "../../src/ui/components/image/ImageEditor";
import { EditorShortcutBoundary } from "../../src/ui/shortcuts";
import poster from "../../src/landing/assets/poster.svg";

const example: ImagePatch = {
  token: "workshop", name: "ポスター.png", revision: 1, photo: 1, dirty: true,
  canUndo: true, canRedo: false, canPaste: false, hasMask: false,
  source: [1200, 780], extent: [1200, 780], natural: [1200, 600],
  width: 1200, height: 600, matrix: [1, 0, 0, 1, 0, 0],
  settings: {
    geometry: { crop: { x: 0, y: 0, w: 1, h: 600 / 780 }, angle: 0, flipX: false, flipY: false, output: null },
    tone: { brightness: 0, exposure: 0, contrast: 0, saturation: 0, hue: 0, temperature: 0, highlights: 0, shadows: 0, gamma: 1 },
    feather: 0, background: null,
  },
  items: [], order: [], selection: null, selectionChanged: false, warning: null,
};
imageGateway.url = () => poster;
createRoot(document.body.appendChild(document.createElement("div"))).render(
  <EditorShortcutBoundary>
    <ImageEditor initial={example} initialMode="crop" requestClose={{ current: null }}
      afterSave={async () => {}} closed={() => {}} />
  </EditorShortcutBoundary>,
);
