import { createContext, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useShortcutCommands } from "../../shortcuts";
import { listenForImageSaves } from "../../../adapters/tauri/imageFiles";
import type { FileNode, ImagePatch, ImageReplacement, ImageSaved, ImageSource } from "../../../contracts/generated";
import { imageError } from "./imageError";

type Binding = { sessionId: string; revision: number };
type Target = Extract<ImageSource, { kind: "workspace" }> | { kind: "markdown"; offsetUtf16: number }
  | { kind: "preview"; line: number; ordinal: number };
type FocusOwner = "workspace" | "markdown";
type Resolve = () => Target | null;
export type ImageEntry = {
  open: (target: Target) => void;
  reveal: FileNode | null;
  register: (owner: FocusOwner, resolve: Resolve) => () => void;
};
export const ImageEditing = createContext<ImageEntry | null>(null);

export function canEditImage(name: string) {
  return /\.(?:png|jpe?g|bmp|webp)$/i.test(name);
}

export function previewTarget(root: HTMLElement, image?: HTMLImageElement | null): Target | null {
  const line = Number(image?.dataset.sourceLineStart);
  if (!image || !Number.isSafeInteger(line) || line < 0 || !/^(?:asset:|https?:\/\/asset\.localhost\/)/i.test(image.src)) return null;
  const ordinal = Array.from(root.querySelectorAll(`img[data-source-line-start="${line}"]`)).indexOf(image);
  // Preview line data is zero-based. The native occurrence locator is one-based.
  return ordinal < 0 ? null : { kind: "preview", line: line + 1, ordinal };
}

/** Only one editor is attached to a native window. Keep the initial patch
 * stable so Markdown preview rerenders can't reset an active gesture. */
export function useImageHost(enabled: boolean, bind: (preview: boolean) => Promise<Binding>,
  replace: (change: ImageReplacement) => Promise<void>, report: (message: string) => void) {
  const [initial, setInitial] = useState<ImagePatch | null>(null);
  const [opening, setOpening] = useState(false);
  const [reveal, setReveal] = useState<FileNode | null>(null);
  const active = useRef(false);
  const requestClose = useRef<(() => Promise<boolean>) | null>(null);
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const unlisten = listenForImageSaves().catch(error => {
      report(imageError(error));
      return undefined;
    });
    return () => { void unlisten.then(stop => stop?.()); };
  }, [enabled, report]);

  const open = useCallback(async (target: Target) => {
    if (!enabled || active.current) return;
    active.current = true;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpening(true);
    try {
      const source = target.kind === "workspace" ? target : { ...target, ...await bind(target.kind === "preview") };
      const { imageGateway } = await import("../../../adapters/tauri/imageEditor");
      setInitial(await imageGateway.open(source));
    } catch (error) {
      active.current = false;
      if (!(error instanceof Error && error.message === "cancelled")) report(imageError(error));
    } finally {
      setOpening(false);
    }
  }, [enabled, bind, report]);

  const afterSave = useCallback(async (result: ImageSaved) => {
    if (result.node && result.converted) setReveal(result.node);
    if (result.change) await replace(result.change);
  }, [replace]);
  const closed = useCallback(() => {
    setInitial(null);
    active.current = false;
    requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }));
  }, []);
  const guardExit = useCallback(async () => !active.current || (await requestClose.current?.() ?? false), []);
  const sources = useRef<Partial<Record<FocusOwner, Resolve>>>({});
  const register = useCallback((owner: FocusOwner, resolve: Resolve) => {
    sources.current[owner] = resolve;
    return () => { if (sources.current[owner] === resolve) delete sources.current[owner]; };
  }, []);
  useShortcutCommands({
    "image.open": () => {
      // Resolve on keydown. A preview repaint or a moved caret invalidates any
      // target previously computed for the context menu.
      const lightbox = document.querySelector(".fw-lightbox:modal");
      const hovered = document.querySelector<HTMLImageElement>("[data-image-preview] img:hover");
      const root = hovered?.closest<HTMLElement>("[data-image-preview]");
      const target = lightbox ? sources.current.workspace?.() :
        root ? previewTarget(root, hovered) : sources.current.markdown?.() ?? sources.current.workspace?.();
      if (!target) return false;
      void open(target);
    },
  }, enabled && !opening && !initial);
  const entry = useMemo(() => enabled ? { open, reveal, register } : null, [enabled, open, reveal, register]);
  return { initial, entry, opening, requestClose, afterSave, closed, guardExit };
}
