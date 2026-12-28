import { useLayoutEffect, useRef } from "react";
import { ArrowDown, ArrowUp, ClipboardPaste, Copy, CopyPlus, Eye, EyeOff, Lock, LockOpen, Scissors, Trash2, Type, type LucideIcon } from "lucide-react";
import { t } from "../../../i18n";
import { useShortcuts } from "../../shortcuts";
import type { DrawingAction, DrawingController } from "./useDrawing";
import { useImagePopup } from "./useImageEscape";
import type { ImageController } from "./useImageSession";

export function DrawingMenu({ drawing, editor: { view } }: { drawing: DrawingController; editor: ImageController }) {
  const { menu, setMenu, perform } = drawing;
  const shortcuts = useShortcuts();
  const root = useRef<HTMLDivElement>(null);
  const close = () => setMenu(null);
  useImagePopup(root, !!menu, close);
  useLayoutEffect(() => {
    const node = root.current;
    if (!menu || !node) return;
    const place = () => {
      node.style.left = Math.max(6, Math.min(menu.x, window.innerWidth - node.offsetWidth - 6)) + "px";
      node.style.top = Math.max(6, Math.min(menu.y, window.innerHeight - node.offsetHeight - 6)) + "px";
    };
    place();
    node.focus({ preventScroll: true });
    const observer = new ResizeObserver(place);
    observer.observe(node);
    window.addEventListener("resize", place);
    return () => { observer.disconnect(); window.removeEventListener("resize", place); };
  }, [menu]);
  if (!menu) return null;
  const index = view.items.findIndex(i => i.id === menu.id);
  const item = view.items[index];
  const locked = item?.locked;
  const command = (action: DrawingAction, label: string, Icon: LucideIcon, disabled = false) => {
    const key = shortcuts.label("image." + action);
    return <button role="menuitem" type="button" aria-label={t(label)} disabled={disabled || (action !== "paste" && item?.id !== drawing.target?.id)}
      onClick={() => {
        close();
        root.current?.closest(".image-editor")?.querySelector<HTMLElement>(".ie-viewport")?.focus({ preventScroll: true });
        perform(action, menu.at);
      }}><Icon size={16} aria-hidden /><span>{t(label)}</span>{key && <kbd>{key}</kbd>}</button>;
  };
  return <div ref={root} tabIndex={-1} role="menu" className="ie-drawing-menu" aria-label={t("描画")}
    onContextMenu={e => e.preventDefault()} onKeyDown={e => {
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled")];
      const i = items.findIndex(b => b === document.activeElement);
      const next = e.key === "Home" ? 0 : e.key === "End" || (i < 0 && e.key === "ArrowUp") ?
        items.length - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    }}>
    {item?.tool === "text" && command("text", "文字の再編集", Type, locked || !item.visible)}
    {item && command("cut", "切り取り", Scissors, locked)}
    {item && command("copy", "コピー", Copy)}
    {command("paste", "貼り付け", ClipboardPaste, !view.canPaste)}
    {item && <>
      {command("duplicate", "複製", CopyPlus, locked)}
      <hr />
      {command("up", "前面へ", ArrowUp, locked || index === view.items.length - 1)}
      {command("down", "背面へ", ArrowDown, locked || index === 0)}
      {command("visibility", item.visible ? "非表示にする" : "表示する", item.visible ? Eye : EyeOff)}
      {command("lock", locked ? "ロックを解除" : "ロック", locked ? Lock : LockOpen)}
      <hr />
      {command("delete", "削除", Trash2, locked)}
    </>}
  </div>;
}
