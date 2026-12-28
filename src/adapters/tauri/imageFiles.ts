import type { ImageFileChanged } from "../../contracts/generated";
import { listenTauriEvent } from "../../infra/tauriCommand";
import { convertRuntimeFileSrc } from "../../runtime/runtime";

export type { ImageReplacement } from "../../contracts/generated";

const versions = new Map<string, string>();

function versioned(url: string, query: string, hash: string, version: string) {
  return url + query + (query ? "&" : "?") + "cerudewImage=" + encodeURIComponent(version) + hash;
}

export function previewMediaUrl(url: string, query: string, hash: string) {
  const version = versions.get(url);
  return version ? versioned(url, query, hash, version) : url + query + hash;
}

// A same-name save must refresh already mounted previews and subsequent
// renders of the same Markdown, without modifying the Markdown document.
export function listenForImageSaves() {
  return listenTauriEvent<ImageFileChanged>("image-file-changed", async ({ path, version }) => {
    const url = await convertRuntimeFileSrc(path);
    versions.set(url, version);
    for (const image of document.images) {
      if (!image.src || image.src.split(/[?#]/, 1)[0] !== url) continue;
      const src = new URL(image.src);
      src.searchParams.set("cerudewImage", version);
      image.src = src.href;
    }
  });
}
