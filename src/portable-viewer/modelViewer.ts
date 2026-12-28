import "./viewer";
import { t } from "./viewerI18n";
import { prepareCerudewModelViewers, resetCerudewModelViewerCamera } from "../adapters/browser/browserModelRenderer";

const root = document.querySelector<HTMLElement>("main.markdown-body")!;
for (const viewer of root.querySelectorAll<HTMLElement>(".cerudew-model-viewer[data-cerudew-model-display-src]")) {
  viewer.setAttribute("role", "group");
  const reset = document.createElement("button");
  reset.type = "button";
  reset.className = "cerudew-model-reset";
  reset.textContent = t("視点リセット");
  reset.addEventListener("click", () => resetCerudewModelViewerCamera(viewer));
  viewer.appendChild(reset);
}
prepareCerudewModelViewers(root, { persistCameraSnapshots: false, restoreCameraSnapshots: false });
