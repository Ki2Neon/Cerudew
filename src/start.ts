import { isTauri } from "./runtime/runtime";

// Desktop windows and existing editor links still target index.html.
// Load only the selected entry so neither page inherits the other's styles.
const params = new URLSearchParams(location.search);
if (isTauri() || params.has("cerudewWindow") || params.has("cerudewSessionId") || params.has("cerudewInitialDocument")) {
  document.title = "Cerudew";
  document.querySelector('meta[name="viewport"]')?.setAttribute("content",
    "width=device-width, initial-scale=1, maximum-scale=1, minimum-scale=1, user-scalable=no, viewport-fit=cover");
  void import("./main");
} else {
  void import("./landing");
}
