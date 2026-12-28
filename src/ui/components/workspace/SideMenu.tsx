import {
  ArrowDownToLine, ArrowUpToLine, BookOpen, EyeOff, FileCode, FilePenLine, FilePlus, Files,
  Folder, FolderOpen, GripVertical, History, Keyboard, LayoutTemplate, Library, PanelsTopLeft,
  Presentation, Printer, RefreshCw, Save, SeparatorHorizontal, Settings, StickyNote, Trash2,
  type LucideIcon,
} from "lucide-react";
import {
  useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type PointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { createDefaultEditorPreferences } from "../../../adapters/browser/browserRustCore";
import type { SideMenuItem, SideMenuPlacement, WorkspacePreferences } from "../../../domain/editorPreferences";
import { t, useUiLanguage } from "../../../i18n";
import type { WorkspaceSettings } from "../../hooks/useEditorPreferences";
import { MenuExpandedContext, useShortcutCommands, useShortcuts } from "../../shortcuts";
import { WorkspaceSettingsContext } from "../../workspaceSettings";
import "./sideMenu.css";

// Keys match the Rust command catalogue. Both rail clicks and keyboard
// bindings use the same registered actions, including a hidden command.
const commands: Readonly<Record<string, readonly [LucideIcon, string]>> = {
  "view.filer": [Files, "ファイラー"],
  "file.recent": [History, "履歴"],
  "file.memos": [StickyNote, "メモ"],
  "file.templates": [LayoutTemplate, "テンプレート"],
  "file.new": [FilePlus, "新規作成"],
  "file.open": [FolderOpen, "開く"],
  "file.save": [Save, "上書き保存"],
  "file.saveAs": [FilePenLine, "名前を付けて保存"],
  "file.print": [Printer, "印刷"],
  "file.exportHtml": [FileCode, "ポータブルHTMLを書き出す"],
  "file.folder": [Folder, ".mdのフォルダーを開く"],
  "file.library": [Library, "ライブラリ"],
  "view.subwindow": [PanelsTopLeft, "サブウィンドウを開く"],
  "view.presenter": [Presentation, "プレゼンター画面を開く"],
  "preview.regenerate": [RefreshCw, "PlantUMLを再生成"],
  "help.manual": [BookOpen, "説明書"],
  "help.shortcuts": [Keyboard, "キーボードショートカット"],
  "view.settings": [Settings, "設定"],
};

type Point = { x: number; y: number };
type Props = {
  expanded: boolean;
  toggle: () => void;
  onLibrary: () => void;
  onSettings: () => void;
};

export function SideMenu({ expanded, toggle, onLibrary, onSettings }: Props) {
  const settings = useContext(WorkspaceSettingsContext);
  const workspace = useMemo(() => settings?.value ?? createDefaultEditorPreferences().workspace, [settings]);
  const menuExpanded = useContext(MenuExpandedContext);
  const handlers: Record<string, () => void> = {
    "view.filer": toggle,
    "file.library": onLibrary,
    "view.settings": onSettings,
  };
  // A hidden rail still owns shortcuts. Unmount its editor so a visibility
  // change in another window also clears ephemeral focus and drag state.
  useShortcutCommands({ "view.filer": toggle }, !menuExpanded);
  return workspace.showSideMenu
    ? <SideMenuRail expanded={expanded} settings={settings} items={workspace.sideMenuItems} handlers={handlers} />
    : null;
}

function SideMenuRail({ expanded, settings, items, handlers }: {
  expanded: boolean; settings: WorkspaceSettings | null;
  items: WorkspacePreferences["sideMenuItems"]; handlers: Record<string, () => void>;
}) {
  useUiLanguage();
  const { run, label } = useShortcuts();
  const rail = useRef<HTMLElement>(null);
  const [anchor, setAnchor] = useState<Point | null>(null);
  const dismiss = useCallback(() => setAnchor(null), []);
  function buttons(placement: SideMenuPlacement) {
    return items.map(({ id, placement: current }) => {
      if (current !== placement) return null;
      if (id.startsWith("separator:")) return <span key={id} role="separator" className="side-menu-divider" />;
      const [Glyph, title] = commands[id];
      const name = t(title);
      const hint = label(id);
      const filer = id === "view.filer";
      return <button key={id} type="button" data-command={id}
        title={hint ? name + " (" + hint + ")" : name} aria-label={name}
        aria-expanded={filer ? expanded : undefined} aria-controls={filer ? "file-workspace-pane" : undefined}
        onClick={handlers[id] ?? (() => run(id))}>
        <Glyph aria-hidden="true" className="fw-icon" />
      </button>;
    });
  }
  return <>
    <nav ref={rail} className="fw-rail" aria-label={t("サイドメニュー")} tabIndex={0}
      onContextMenu={event => {
        event.preventDefault();
        if (settings && !(event.target as Element).closest("button")) {
          setAnchor({ x: event.currentTarget.getBoundingClientRect().right + 4, y: event.clientY });
        }
      }}
      onKeyDown={event => {
        if (!settings || (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10"))) return;
        event.preventDefault();
        const bounds = event.currentTarget.getBoundingClientRect();
        setAnchor({ x: bounds.right, y: bounds.top });
      }}>
      {buttons("top")}
      <span className="side-menu-spacer" aria-hidden="true" />
      {buttons("bottom")}
    </nav>
    {anchor && settings && createPortal(
      <SideMenuEditor anchor={anchor} settings={settings} dismiss={dismiss}
        restoreFocus={() => rail.current?.focus({ preventScroll: true })} />, document.body,
    )}
  </>;
}

const choices = [
  ["top", "上寄せ", ArrowUpToLine],
  ["bottom", "下寄せ", ArrowDownToLine],
  ["hidden", "非表示", EyeOff],
] as const;

function PlacementButtons({ item, name, dispatch }: {
  item: SideMenuItem; name: string; dispatch: WorkspaceSettings["dispatch"];
}) {
  return <div role="radiogroup" aria-label={name} className="side-menu-choices">
    {choices.map(([placement, title, Glyph], index) => (
      <button type="button" key={placement} role="radio" aria-label={t(title)} title={t(title)}
        aria-checked={item.placement === placement} tabIndex={item.placement === placement ? 0 : -1}
        data-placement={placement} onClick={() => {
          if (item.placement !== placement) dispatch({ kind: "place", id: item.id, placement });
        }}
        onKeyDown={event => {
          const change = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1
            : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
          if (!change) return;
          event.preventDefault();
          const next = (index + change + choices.length) % choices.length;
          const button = event.currentTarget.parentElement!.querySelectorAll("button")[next];
          button.focus();
          button.click();
        }}>
        <Glyph aria-hidden="true" />
      </button>
    ))}
  </div>;
}

type Drag = { id: string; target: string; after: boolean };

function SideMenuEditor({ anchor, settings, dismiss, restoreFocus }: {
  anchor: Point; settings: WorkspaceSettings; dismiss: () => void; restoreFocus: () => void;
}) {
  const popup = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const { value: { sideMenuItems: items }, dispatch } = settings;

  useLayoutEffect(() => {
    const node = popup.current!;
    const place = () => {
      node.style.left = Math.max(6, Math.min(anchor.x, innerWidth - node.offsetWidth - 6)) + "px";
      node.style.top = Math.max(6, Math.min(anchor.y, innerHeight - node.offsetHeight - 6)) + "px";
    };
    const outside = (event: Event) => {
      if (!node.contains(event.target as Node)) dismiss();
    };
    place();
    node.focus({ preventScroll: true });
    const observer = new ResizeObserver(place);
    observer.observe(node);
    window.addEventListener("resize", place);
    window.addEventListener("blur", dismiss);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("click", outside, true);
    document.addEventListener("focusin", outside, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("blur", dismiss);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("click", outside, true);
      document.removeEventListener("focusin", outside, true);
    };
  }, [anchor, dismiss]);

  function destination(event: PointerEvent<HTMLButtonElement>, id: string): Drag | null {
    const rows = list.current!;
    const { clientX: x, clientY: y } = event;
    const bounds = rows.getBoundingClientRect();
    if (y < bounds.top + 24) rows.scrollTop -= 15;
    if (y > bounds.bottom - 24) rows.scrollTop += 15;
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-item]");
    if (!row || !rows.contains(row)) return null;
    const rect = row.getBoundingClientRect();
    return { id, target: row.dataset.item!, after: y > rect.top + rect.height / 2 };
  }

  return <div ref={popup} className="side-menu-editor" role="dialog" tabIndex={-1}
    aria-label={t("サイドメニューをカスタマイズ")} onContextMenu={event => event.preventDefault()}
    onKeyDown={event => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (drag) setDrag(null);
        else { dismiss(); restoreFocus(); }
      }
    }}>
    <header>{t("サイドメニューをカスタマイズ")}</header>
    <div className="side-menu-list" ref={list}>
      {items.map((item, index) => {
        const { id } = item;
        const divider = id.startsWith("separator:");
        const [Glyph, title] = divider ? [SeparatorHorizontal, "区切り線"] as const : commands[id];
        const name = t(title);
        const drop = drag && drag.id !== id && drag.target === id ? drag.after ? "after" : "before" : undefined;
        const edit = t(divider ? "区切り線を削除" : "下に区切り線を追加");
        const EditIcon = divider ? Trash2 : SeparatorHorizontal;
        return <div key={id} data-item={id} className="side-menu-row" data-dragging={drag?.id === id} data-drop={drop}>
          <button type="button" className="side-menu-grip" title={t("ドラッグまたは上下キーで移動")}
            aria-label={name + " " + t("ドラッグまたは上下キーで移動")}
            onKeyDown={event => {
              const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
              if (!step) return;
              event.preventDefault();
              const target = items[index + step]?.id;
              if (target) {
                const handle = event.currentTarget;
                dispatch({ kind: "move", id, target, after: step > 0 });
                requestAnimationFrame(() => handle.scrollIntoView({ block: "nearest" }));
              }
            }}
            onPointerDown={event => {
              if (event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              setDrag({ id, target: id, after: false });
            }}
            onPointerMove={event => {
              if (drag?.id !== id || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
              setDrag(destination(event, id) ?? { id, target: id, after: false });
            }}
            onPointerUp={event => {
              if (drag?.id !== id) return;
              const next = destination(event, id);
              setDrag(null);
              if (next && next.target !== id) dispatch({ kind: "move", ...next });
            }}
            onLostPointerCapture={() => setDrag(null)}>
            <GripVertical aria-hidden="true" />
          </button>
          <Glyph aria-hidden="true" />
          <span title={name}>{name}</span>
          <PlacementButtons item={item} name={name} dispatch={dispatch} />
          <button type="button" className={divider ? "side-menu-delete" : "side-menu-add"}
            title={edit} aria-label={edit} onClick={() => dispatch(divider
              ? { kind: "removeSeparator", id } : { kind: "insertSeparator", after: id })}>
            <EditIcon aria-hidden="true" />
          </button>
        </div>;
      })}
    </div>
  </div>;
}
