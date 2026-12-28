import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import {
  ChevronDown, Download, FilePlus, Redo2, RotateCcw, Save, SplitSquareHorizontal, Undo2, X,
} from "lucide-react";
import type { ImageDrawing, ImagePatch, ImageSaved, ImageSaveMode } from "../../../contracts/generated";
import { useDrawing } from "./useDrawing";
import { DrawingMenu } from "./DrawingMenu";
import { useShortcutCommands } from "../../shortcuts";
import { useImageEscape, useImagePopup } from "./useImageEscape";
import { t, useUiLanguage } from "../../../i18n";
import { Button, ColorHistory } from "./Controls";
import { DrawTools } from "./MarkPanels";
import { BackgroundPanel, GeometryPanel, SizePanel, TonePanel } from "./PhotoPanels";
import { Stage } from "./Stage";
import { panels, panelTitle, type Panel } from "./tools";
import { useImageSession, type ImageController } from "./useImageSession";
import "./ImageEditor.css";
import "./Drawing.css";

type Props = {
  initial: ImagePatch;
  initialMode?: Panel;
  escapeHoldMs?: number;
  closeAfterSave?: boolean;
  drawing?: ImageDrawing;
  onDrawingChange?: (value: ImageDrawing) => void;
  requestClose: RefObject<(() => Promise<boolean>) | null>;
  afterSave: (result: ImageSaved) => Promise<void>;
  closed: () => void;
};

function commitFocusedField() {
  if (document.activeElement instanceof HTMLElement && document.activeElement.matches("input,textarea,select")) {
    document.activeElement.blur();
  }
}

function SaveChoices({ editor, unsaved, original, submit }: {
  editor: ImageController; unsaved: boolean; original: boolean; submit: (mode: ImageSaveMode) => Promise<void>;
}) {
  const popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useImagePopup(popup, open, () => setOpen(false));
  return <div className="ie-save" ref={popup}>
    <Button label={editor.view.warning ? "別名で保存" : "保存"} icon={Save} command={editor.view.warning ? "image.saveAs" : "image.save"} show
      className="ie-primary" disabled={original || (!unsaved && !editor.view.warning)}
      onClick={() => void submit(editor.view.warning ? "saveAs" : "save")} />
    <button type="button" disabled={original} aria-expanded={open} aria-label={t("保存オプション")}
      onClick={() => setOpen(!open)}><ChevronDown size={16} aria-hidden /></button>
    {open && <div className="ie-popup">
      <Button label="別名で保存" icon={FilePlus} command="image.saveAs" show onClick={() => { setOpen(false); void submit("saveAs"); }} />
      <Button label="画像のみ書き出す" icon={Download} show onClick={() => { setOpen(false); void submit("export"); }} />
      <p>{t("保存すると元画像と履歴を隣の編集ファイルに保持します。書き出しは画像のみです。")}</p>
      <Button label="元の画像に戻す" icon={RotateCcw} show
        onClick={() => { setOpen(false); void editor.apply({ kind: "reset" }); }} />
    </div>}
  </div>;
}

function Unsaved({ saving, name, resolve }: {
  saving: boolean; name: string; resolve: (choice: "save" | "discard" | "cancel") => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog ref={dialog} className="ie-confirm" aria-labelledby="ie-unsaved-title"
    onCancel={e => { e.preventDefault(); e.stopPropagation(); if (!saving) resolve("cancel"); }} onKeyDown={e => e.stopPropagation()}>
    <h2 id="ie-unsaved-title">{t("画像の変更を保存しますか？")}</h2>
    <p>{name}</p>
    <div className="ie-row">
      <button disabled={saving} type="button" onClick={() => resolve("cancel")}>{t("キャンセル")}</button>
      <button disabled={saving} type="button" onClick={() => resolve("discard")}>{t("破棄")}</button>
      <button disabled={saving} className="ie-primary" type="button" onClick={() => resolve("save")}>{t("保存")}</button>
    </div>
  </dialog>;
}

export default function ImageEditor({ initial, initialMode = "draw", escapeHoldMs = 200, closeAfterSave = true,
  drawing: initialDrawing, onDrawingChange, requestClose, afterSave, closed }: Props) {
  useUiLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const editor = useImageSession(initial, afterSave);
  const { view, apply, work, close, dirty, save } = editor;
  const drawing = useDrawing(editor, { initialMode, escapeHoldMs, drawing: initialDrawing, onDrawingChange });
  const { tool, panel, send, select, choose, style, update, caption, insert, perform } = drawing;
  const [original, setOriginal] = useState(false);
  const [ratio, setRatio] = useState(0);
  const [autoCrop, setAutoCrop] = useState(true);
  const [asking, setAsking] = useState(false);
  const resolving = useRef<((result: boolean) => void) | null>(null);
  const closing = useRef(false);
  const unsaved = view.dirty || editor.changing || caption.dirty;
  const saveMode = view.warning ? "saveAs" : "save";

  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.querySelector<HTMLElement>(".ie-viewport")?.focus();
    return () => node.close();
  }, []);

  useLayoutEffect(() => {
    // Blur on commit and disabling a focused save button can leave WebView2
    // targeting the document body, outside the modal's keyboard scope.
    const node = dialog.current;
    if (!node || asking) return;
    const active = document.activeElement;
    if (!node.contains(active) || active === node || active?.closest("[inert]")) {
      node.querySelector<HTMLElement>(".ie-viewport")?.focus();
    }
  }, [asking, work, panel, tool, view.revision, drawing.menu]);

  const finish = useCallback(async (discard: boolean) => {
    if (!await close(discard)) return false;
    closed();
    return true;
  }, [close, closed]);
  async function submit(mode: ImageSaveMode) {
    if (work || closing.current) return;
    closing.current = true;
    try {
      commitFocusedField();
      if (!await caption.commit()) return;
      if (await save(mode) && closeAfterSave && mode !== "export") await finish(false);
    } finally {
      closing.current = false;
    }
  }
  const leave = useCallback(async () => {
    if (work || closing.current) return false;
    closing.current = true;
    try {
      commitFocusedField();
      if (!await caption.commit()) return false;
      if (!await dirty()) return await finish(false);
      return await new Promise<boolean>(resolve => {
        resolving.current = resolve;
        setAsking(true);
      });
    } finally {
      closing.current = false;
    }
  }, [work, dirty, finish, caption]);

  useLayoutEffect(() => {
    requestClose.current = leave;
    return () => { requestClose.current = null; };
  }, [requestClose, leave]);

  async function confirm(choice: "save" | "discard" | "cancel") {
    const resolve = resolving.current;
    if (!resolve) return;
    resolving.current = null;
    setAsking(false);
    const result = choice !== "cancel" && (choice !== "save" || await save(saveMode)) && await finish(choice === "discard");
    if (!result) requestAnimationFrame(() => dialog.current?.querySelector<HTMLElement>(".ie-viewport")?.focus());
    resolve(!!result);
  }
  function switchTo(mode: Panel) {
    commitFocusedField();
    void caption.commit();
    drawing.setMenu(null);
    setOriginal(false);
    send({ kind: "switch", mode });
    editor.clearDraft();
    if (mode !== "draw" && view.selection) void apply({ kind: "select", id: null });
  }
  const ring = useImageEscape(escapeHoldMs, heldMs => {
    if (heldMs >= escapeHoldMs || panel === "draw") commitFocusedField();
    if (send({ kind: "escape", heldMs }).close) void leave();
    else if (panel === "draw") {
      void caption.commit();
      editor.clearDraft();
      dialog.current?.querySelector<HTMLElement>(".ie-viewport")?.focus();
    }
  }, () => {
    if (asking) void confirm("cancel");
    else if (work) editor.cancel();
    else if (original) setOriginal(false);
    else {
      drawing.abort.current?.();
      return false;
    }
    return true;
  });

  const selected = drawing.target;
  const commands: Record<string, () => void> = {
    "image.save": () => void submit(saveMode),
    "image.saveAs": () => void submit("saveAs"),
    "image.undo": () => { if (view.canUndo) void apply({ kind: "undo" }); },
    "image.redo": () => { if (view.canRedo) void apply({ kind: "redo" }); },
  };
  for (const [mode] of panels) commands["image." + mode] = () => switchTo(mode);
  if (panel === "draw" && !caption.draft) {
    commands["image.paste"] = () => perform("paste");
    if (selected) {
      commands["image.copy"] = () => perform("copy");
      if (!selected.locked) {
        commands["image.cut"] = () => perform("cut");
        commands["image.duplicate"] = () => perform("duplicate");
        commands["image.delete"] = () => perform("delete");
        if (selected.tool === "text") commands["image.text"] = () => perform("text");
      }
    }
  }
  useShortcutCommands(commands, !work && !original && !asking);

  function keyDown(e: KeyboardEvent<HTMLDialogElement>) {
    e.stopPropagation();
    if (e.nativeEvent.isComposing || e.defaultPrevented || asking || work || original || !selected || selected.locked || caption.draft) return;
    if (e.target instanceof HTMLElement && e.target.closest("input,textarea,select,[contenteditable]")) return;
    if (e.key.startsWith("Arrow")) {
      e.preventDefault();
      const d = e.shiftKey ? 10 : 1;
      const x = e.key === "ArrowLeft" ? -d : e.key === "ArrowRight" ? d : 0;
      const y = e.key === "ArrowUp" ? -d : e.key === "ArrowDown" ? d : 0;
      void apply({ kind: "transform", id: selected.id, matrix: [1, 0, 0, 1, x, y] });
    }
  }

  return <dialog className="image-editor" aria-label={t("画像を編集")} ref={dialog}
    data-revision={view.revision} data-dirty={unsaved} data-panel={panel} data-tool={tool}
    onPointerDownCapture={event => {
      if (caption.draft && !(event.target as Element).closest(".ie-inline, .ie-bar, .ie-save, .ie-close")) void caption.commit();
    }}
    onKeyDown={keyDown} onCancel={e => { e.preventDefault(); e.stopPropagation(); }}>
    <ColorHistory.Provider value={drawing.recent}>
      <div className="ie-layout">
        <header className="ie-header" inert={!!work}>
          <button type="button" className="ie-close" aria-label={t("閉じる")} title={t("Esc 長押し時間") + " · " + escapeHoldMs + " ms"}
            onClick={() => void leave()}>
            <X size={17} aria-hidden />
            <svg className="ie-close-ring" width="34" height="34" viewBox="0 0 34 34" aria-hidden>
              <circle ref={ring} cx="17" cy="17" r="15" fill="none" pathLength="1" strokeDasharray="1" strokeDashoffset="1" />
            </svg>
          </button>
          <div className="ie-title"><strong title={view.name} dir="auto">{view.name}</strong>
            {unsaved && <small>{t("未保存")}</small>}
          </div>
          <nav className="ie-nav" aria-label={t("編集ツール")}>
            {panels.map(([key, icon]) => <Button key={key} icon={icon} label={panelTitle(key)} data-panel={key}
              command={"image." + key} badge aria-pressed={panel === key} onClick={() => switchTo(key)} />)}
          </nav>
          <div className="ie-row">
            <Button icon={Undo2} label="元に戻す" command="image.undo" disabled={original || !view.canUndo}
              onClick={() => void apply({ kind: "undo" })} />
            <Button icon={Redo2} label="やり直す" command="image.redo" disabled={original || !view.canRedo}
              onClick={() => void apply({ kind: "redo" })} />
            <Button icon={SplitSquareHorizontal} label="元の画像と比較" aria-pressed={original} onClick={() => setOriginal(!original)} />
          </div>
          <SaveChoices submit={submit} editor={editor} unsaved={unsaved} original={original} />
        </header>
        <Stage {...{ editor, tool, style, autoCrop, ratio, insert, select, original, drawing }} />
        <DrawingMenu drawing={drawing} editor={editor} />
        <aside className="ie-inspector" inert={!!work || original} aria-label={t("編集設定")}>
          <h2>{panelTitle(panel)}</h2>
          <div className="ie-properties" key={panel}>
            {panel === "draw" && <DrawTools {...{ drawing, editor }} />}
            {panel === "crop" && <GeometryPanel {...{ editor, tool, choose, ratio, setRatio, autoCrop, setAutoCrop }} />}
            {panel === "size" && <SizePanel editor={editor} />}
            {panel === "tone" && <TonePanel editor={editor} />}
            {panel === "background" && <BackgroundPanel {...{ editor, tool, choose, style, update }}
              rememberColor={value => send({ kind: "color", value })} />}
          </div>
        </aside>
        {(work || editor.error || editor.notice || view.warning) && <div className="ie-message">
          {work ? <>
            <progress aria-label={editor.progress!} />
            <span role="status">{editor.progress}</span>
            {work.stage !== "write" && <button type="button" disabled={work.stage === "cancel"} onClick={editor.cancel}>{t("中止")}</button>}
          </> : <>
            <span role={editor.error || view.warning ? "alert" : "status"}>
              {editor.error || editor.notice || t("編集データが画像と一致しません。表示中の画像から編集し、別名で保存してください。")}
            </span>
            {(editor.error || editor.notice) && <Button icon={X} label="通知を閉じる" onClick={() => {
              editor.setNotice(""); editor.setError("");
            }} />}
          </>}
        </div>}
      </div>
    </ColorHistory.Provider>
    {asking && <Unsaved saving={!!work} name={view.name} resolve={choice => void confirm(choice)} />}
  </dialog>;
}
