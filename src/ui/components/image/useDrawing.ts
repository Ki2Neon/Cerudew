import { useRef, useState } from "react";
import type { Sample } from "../../../adapters/tauri/imageEditor";
import type { ImageDrawing, ImageMode, ImageStyle, ImageTool, ImageToolIntent } from "../../../contracts/generated";
import { createImageToolsWithWasmSync } from "../../../wasm/cerudewWeb";
import { useCaptionEditor } from "./InlineCaption";
import type { Tool } from "./tools";
import type { ImageController } from "./useImageSession";

type Options = {
  initialMode: ImageMode; escapeHoldMs: number;
  drawing?: ImageDrawing; onDrawingChange?: (drawing: ImageDrawing) => void;
};

export type DrawingController = ReturnType<typeof useDrawing>;
export type DrawingAction = "copy" | "cut" | "paste" | "delete" | "duplicate" | "text" | "up" | "down" | "lock" | "visibility";

export function useDrawing(editor: ImageController, options: Options) {
  const { view, apply } = editor;
  const { initialMode, escapeHoldMs, drawing, onDrawingChange } = options;
  const [dispatch] = useState(() => createImageToolsWithWasmSync(initialMode, escapeHoldMs));
  const [controls, setControls] = useState(() => dispatch({
    kind: "initialize", shorter: Math.min(view.width, view.height), drawing: drawing ?? null,
  }));
  const { mode: panel, tool, style } = controls;
  const caption = useCaptionEditor(editor);
  const [menu, setMenu] = useState<{ id: number | null; x: number; y: number; at?: [number, number] } | null>(null);
  const cursor = useRef<(() => [number, number]) | null>(null);
  const abort = useRef<(() => boolean) | null>(null);
  const item = view.items.find(entry => entry.id === view.selection?.id);
  const target = panel === "draw" && item && (tool === "select" || item.tool === tool) &&
    (!caption.draft || caption.draft.id === item.id) ? item : undefined;
  const propertyTool = caption.draft ? "text" : target?.tool ?? (tool === "select" ? null : tool as ImageTool);
  const propertyStyle = caption.draft?.style ?? (target && view.selection ? view.selection.style : style);

  function send(intent: ImageToolIntent) {
    const next = dispatch(intent);
    setControls(next);
    if (intent.kind === "color" || (intent.kind === "remember" && !["erase", "restore"].includes(intent.tool))) {
      onDrawingChange?.(next.drawing);
    }
    return next;
  }
  function update(value: ImageStyle) {
    if (!propertyTool || target?.locked) return;
    send({ kind: "remember", tool: propertyTool, before: propertyStyle, style: value });
    if (caption.draft) caption.update({ style: value });
    else if (target) void editor.change(target.id, propertyStyle, value);
  }
  function choose(next: Tool) {
    if (tool === next) return;
    void caption.commit();
    editor.clearDraft();
    send({ kind: "choose", tool: next });
    if (next !== "select" && view.selection) void apply({ kind: "select", id: null });
  }
  function select(id: number | null, edit = false) {
    void caption.commit();
    choose("select");
    void apply({ kind: "select", id }).then(next => { if (edit && next) caption.edit(next); });
  }
  function context(id: number | null, x: number, y: number, at?: [number, number]) {
    if (editor.work || panel !== "draw") return;
    select(id);
    setMenu({ id, x, y, at });
  }
  function insert(mark: ImageTool, points: Sample[]) {
    if (mark === "text") caption.create(points, style);
    else void apply({ kind: "insert", tool: mark, style, points, text: "" });
  }
  function insertCentered() {
    const w = view.width, h = view.height;
    const mark = tool as ImageTool;
    const stroke = ["pen", "marker", "line", "arrow", "doubleArrow"].includes(mark);
    insert(mark, mark === "polygon" ?
      [[w * 0.5, h * 0.3, 1], [w * 0.7, h * 0.6, 1], [w * 0.5, h * 0.7, 1], [w * 0.3, h * 0.6, 1]] :
      mark === "text" ? [[w * 0.33, h * 0.44, 1], [w * 0.67, h * 0.56, 1]] :
      [[w * 0.3, h * (stroke ? 0.5 : 0.35), 1], [w * 0.7, h * (stroke ? 0.5 : 0.65), 1]]);
  }
  function perform(kind: DrawingAction, at?: [number, number]) {
    if (panel !== "draw" || editor.work || caption.draft) return;
    if (menu) setMenu(null);
    if (kind === "paste") {
      choose("select");
      void apply({ kind, at: at ?? menu?.at ?? cursor.current?.() ?? [view.width / 2, view.height / 2] });
      return;
    }
    if (!target || (target.locked && !["copy", "lock", "visibility"].includes(kind))) return;
    const { id } = target;
    if (kind === "text") caption.edit(view);
    else if (kind === "up" || kind === "down") void apply({ kind: "raise", id, up: kind === "up" });
    else {
      if (kind === "duplicate") choose("select");
      void apply({ kind, id });
    }
  }
  return { send, panel, tool, style, target, propertyTool, propertyStyle, update, choose, select,
    insert, insertCentered, caption, cursor, abort, perform, menu, setMenu, context, recent: controls.drawing.recent };
}
