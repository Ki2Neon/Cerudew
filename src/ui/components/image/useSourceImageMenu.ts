import { ensureSyntaxTree } from "@codemirror/language";
import type { EditorView } from "@codemirror/view";
import { type RefObject, useContext, useLayoutEffect, useMemo, useRef } from "react";
import { editorMenuActions } from "../../../features/table-assist/adapter/codeMirrorMarkdownTableEditExtension";
import { t } from "../../../i18n";
import { ImageEditing } from "./useImageHost";

function imageAt(view: EditorView, offset: number) {
  const tree = ensureSyntaxTree(view.state, view.state.doc.lineAt(offset).to, 30);
  for (const side of [1, -1] as const) {
    for (let node = tree?.resolveInner(offset, side); node; node = node.parent ?? undefined) {
      if (node.name === "Image") return { kind: "markdown" as const, offsetUtf16: node.from };
    }
  }
  return null;
}

export function useSourceImageMenu(editor: RefObject<EditorView | null>) {
  const images = useContext(ImageEditing);
  const host = useRef(images);
  useLayoutEffect(() => { host.current = images; }, [images]);
  useLayoutEffect(() => images?.register("markdown", () => {
    const view = editor.current;
    if (!view || !view.contentDOM.contains(document.activeElement) || view.composing) return null;
    return imageAt(view, view.state.selection.main.head);
  }), [editor, images]);
  return useMemo(() => editorMenuActions.of((view, offset) => {
    if (!host.current) return null;
    const doc = view.state.doc;
    const target = imageAt(view, offset);
    return target && {
      id: "image", label: t("画像を編集"),
      run: () => { if (view.state.doc === doc) host.current?.open(target); },
    };
  }), []);
}
