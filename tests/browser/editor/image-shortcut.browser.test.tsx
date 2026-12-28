import { markdown } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { imageGateway } from "../../../src/adapters/tauri/imageEditor";
import { ImageEditing, useImageHost } from "../../../src/ui/components/image/useImageHost";
import { useSourceImageMenu } from "../../../src/ui/components/image/useSourceImageMenu";
import { ShortcutProvider } from "../../../src/ui/shortcuts";

function Source() {
  const parent = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const imageMenu = useSourceImageMenu(view);
  useLayoutEffect(() => {
    const editor = new EditorView({
      parent: parent.current!,
      state: EditorState.create({
        doc: "😀 ![one](one.png)", selection: { anchor: 10 },
        extensions: [markdown(), imageMenu],
      }),
    });
    view.current = editor;
    editor.focus();
    return () => editor.destroy();
  }, [imageMenu]);
  return <div ref={parent} />;
}

function Host() {
  const images = useImageHost(true, async preview => ({ sessionId: "doc", revision: preview ? 2 : 1 }),
    async () => {}, () => {});
  return <ImageEditing.Provider value={images.entry}>
    <Source />
    <div data-image-preview="">
      <img width="100" height="60" data-source-line-start="1" alt="first" src="asset://localhost/first.png" />
      <img width="100" height="60" data-source-line-start="1" alt="second" src="asset://localhost/second.png" />
    </div>
  </ImageEditing.Provider>;
}

test("Ctrl+E resolves the focused CodeMirror image unless a specific preview occurrence is hovered", async () => {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const open = vi.spyOn(imageGateway, "open").mockRejectedValue(new Error("cancelled"));
  try {
    flushSync(() => root.render(<ShortcutProvider><Host /></ShortcutProvider>));
    const source = container.querySelector<HTMLElement>(".cm-content")!;
    await userEvent.hover(source);
    await userEvent.keyboard("{Control>}e{/Control}");
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith({
      kind: "markdown", sessionId: "doc", revision: 1, offsetUtf16: 3,
    }));
    await userEvent.hover(container.querySelector<HTMLImageElement>('img[alt="second"]')!);
    expect(document.activeElement).toBe(source);
    await userEvent.keyboard("{Control>}e{/Control}");
    await vi.waitFor(() => expect(open).toHaveBeenLastCalledWith({
      kind: "preview", sessionId: "doc", revision: 2, line: 2, ordinal: 1,
    }));
    await userEvent.hover(source);
    await userEvent.keyboard("{Home}{Control>}e{/Control}");
    expect(open).toHaveBeenCalledTimes(2);
  } finally {
    root.unmount();
    container.remove();
    vi.restoreAllMocks();
  }
});
