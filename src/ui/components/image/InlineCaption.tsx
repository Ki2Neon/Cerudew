import { useLayoutEffect, useRef, useState } from "react";
import type { Sample } from "../../../adapters/tauri/imageEditor";
import type { ImageItem, ImagePatch, ImageStyle } from "../../../contracts/generated";
import { t } from "../../../i18n";
import { rgb } from "./tools";
import type { ImageController } from "./useImageSession";

type CaptionDraft = {
  id: number | null;
  points: Sample[];
  text: string;
  style: ImageStyle;
  changed: boolean;
};

export type CaptionEditor = ReturnType<typeof useCaptionEditor>;

/** A draft is not a layer. Commit its text and style together, including
 * when the next action is Save or the window's guarded close request. */
export function useCaptionEditor(editor: ImageController) {
  const [draft, setDraft] = useState<CaptionDraft | null>(null);
  const active = useRef<CaptionDraft | null>(null);
  const pending = useRef<Promise<boolean> | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  function show(value: CaptionDraft | null) {
    active.current = value;
    setDraft(value);
  }
  function commit(): Promise<boolean> {
    const current = active.current;
    if (!current) return pending.current ?? Promise.resolve(true);
    show(null);
    const { id, style, text, points, changed } = current;
    if (!text.trim() || !changed) return pending.current ?? Promise.resolve(true);
    const result = editor.apply(id === null ? { kind: "insert", tool: "text", points, style, text } :
      { kind: "change", id, style, text }).then(patch => {
      if (!patch && !active.current) show(current);
      return !!patch;
    });
    pending.current = result;
    void result.finally(() => { if (pending.current === result) pending.current = null; });
    return result;
  }
  return {
    input, draft, commit,
    dirty: !!draft?.changed && !!draft.text.trim(),
    create(points: Sample[], style: ImageStyle) {
      void commit();
      show({ id: null, text: "", points, style, changed: false });
    },
    edit(view: ImagePatch) {
      const selected = view.selection;
      if (!selected || !view.items.some(i => i.id === selected.id && i.tool === "text" && i.visible && !i.locked)) return;
      if (active.current?.id === selected.id) { input.current?.focus(); return; }
      void commit();
      show({ id: selected.id, text: selected.text, points: [], style: selected.style, changed: false });
    },
    update(fields: Partial<Pick<CaptionDraft, "style" | "text">>) {
      if (active.current) show({ ...active.current, ...fields, changed: true });
    },
  };
}

/** Same local text box for the inline input, property anchor and native layer.
 * A click uses the remaining image width, a drag defines an explicit box. */
export function captionBox(draft: CaptionDraft, item: ImageItem | undefined, view: ImagePatch) {
  const { style, text, points } = draft;
  const [x, y] = points[0] ?? [0, 0];
  const [u, v] = points[1] ?? [x, y];
  const left = Math.min(x, u);
  const width = item?.width ?? (Math.abs(u - x) < 2 ? Math.max(view.width - left, style.fontSize * 6) : Math.abs(u - x));
  const height = Math.max(item?.height ?? Math.abs(v - y), 1.4 * style.fontSize * text.split("\n").length);
  const matrix = item ? new DOMMatrix(view.matrix).multiply(new DOMMatrix(item.matrix)) :
    new DOMMatrix().translate(left, Math.min(y, v));
  return { width, height, matrix };
}

export function InlineCaption({ caption, box, done }: {
  caption: CaptionEditor; box: ReturnType<typeof captionBox>; done: () => void;
}) {
  const { draft, input } = caption;
  const { text, style } = draft!;
  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true });
    if (draft?.id != null) input.current?.select();
  }, [draft?.id, input]);
  useLayoutEffect(() => {
    const node = input.current!;
    node.style.height = box.height + "px";
    node.style.height = Math.max(box.height, node.scrollHeight) + "px";
  }, [input, box.height, box.width, style, text]);
  return <textarea className="ie-inline" aria-label={t("文字の内容")} dir="auto" ref={input}
    value={text} spellCheck={false} rows={1}
    style={{
      transform: box.matrix.toString(), width: box.width,
      fontFamily: style.font || "sans-serif", fontWeight: style.bold ? 700 : 400, fontSize: style.fontSize,
      color: rgb(style.stroke), textAlign: style.align, background: style.fill === null ? "transparent" : rgb(style.fill),
      opacity: Math.max(0.25, style.opacity), paintOrder: "stroke fill",
      WebkitTextStroke: style.outline === null ? undefined : style.thickness + "px " + rgb(style.outline),
    }}
    onChange={event => caption.update({ text: event.currentTarget.value })}
    onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
    onContextMenu={event => event.stopPropagation()}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        done();
      }
    }} />;
}
