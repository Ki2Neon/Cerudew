import * as MenuPrimitive from "@radix-ui/react-menu";
import type { FileRoot, WorkspaceRow } from "../../../contracts/generated";
import { t } from "../../../i18n";
import { Icon, type IconName } from "./Controls";
import type { TreeAction } from "./FileTree";
import { canEditImage, ImageEditing } from "../image/useImageHost";
import { useContext } from "react";

export type FileMenuAnchor = { x: number; y: number; row?: WorkspaceRow };
type BackgroundAction = "addRoot" | "followDocument" | "collapseAll";
type Props = {
  menu: FileMenuAnchor;
  roots: readonly FileRoot[];
  hasDocument: boolean;
  close: () => void;
  restoreFocus: () => void;
  choose: (action: TreeAction, row: WorkspaceRow) => void;
  background: (action: BackgroundAction) => void;
};

export function FileMenu({ menu, roots, hasDocument, close, restoreFocus, choose, background }: Props) {
  const anchor = { current: { getBoundingClientRect: () => new DOMRect(menu.x, menu.y, 0, 0) } };
  const { row } = menu;
  const images = useContext(ImageEditing);
  const root = row && !row.node.relativePath;
  const index = root ? roots.findIndex((entry) => entry.id === row.node.rootId) : -1;
  const temporary = !!roots[index]?.temporary;

  function item(
    id: TreeAction | BackgroundAction,
    icon: IconName,
    label: string,
    options: { key?: string; compact?: boolean; disabled?: boolean } = {},
  ) {
    const { key, compact, disabled } = options;
    const text = t(label);
    return (
      <MenuPrimitive.Item
        asChild
        textValue={text}
        disabled={disabled}
        onSelect={() => {
          if (id === "addRoot" || id === "followDocument" || id === "collapseAll") background(id);
          else if (row) choose(id, row);
        }}
      >
        <button
          type="button"
          data-action={id}
          data-danger={id === "remove"}
          aria-label={text}
          title={compact ? text + (key ? " (" + key + ")" : "") : undefined}
          disabled={disabled}
        >
          <Icon name={icon} />
          {!compact && <span>{text}</span>}
          {!compact && key && <kbd>{key}</kbd>}
        </button>
      </MenuPrimitive.Item>
    );
  }
  const quick = (id: TreeAction, icon: IconName, label: string, key?: string) =>
    item(id, icon, label, { key, compact: true });
  return (
    <MenuPrimitive.Root
      open
      modal={false}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <MenuPrimitive.Anchor virtualRef={anchor} />
      <MenuPrimitive.Content
        className="fw-menu"
        align="start"
        collisionPadding={6}
        loop
        onContextMenu={(e) => e.preventDefault()}
        onEntryFocus={(e) => {
          e.preventDefault();
          (e.target as HTMLElement).querySelector("button")?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onEscapeKeyDown={restoreFocus}
        onKeyDown={(e) => {
          if (e.key === "Tab") {
            e.preventDefault();
            close();
            restoreFocus();
          }
        }}
      >
        {!row ? (
          <>
            {item("addRoot", "newFolder", "ルートを追加")}
            <MenuPrimitive.Separator />
            {item("followDocument", "followDocument", "現在の文書をツリーで表示", { disabled: !hasDocument })}
            {item("collapseAll", "collapseAll", "すべて折りたたむ", { disabled: !roots.length })}
          </>
        ) : (
          <>
            <MenuPrimitive.Group
              className="fw-quick-actions"
              onKeyDown={(e) => {
                if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                const buttons = Array.from(e.currentTarget.querySelectorAll("button"));
                const index = buttons.indexOf(e.target as HTMLButtonElement);
                if (index < 0) return;
                e.preventDefault();
                e.stopPropagation();
                const next = index + (e.key === "ArrowRight" ? 1 : -1);
                buttons[(next + buttons.length) % buttons.length].focus();
              }}
            >
              {!root && quick("copy", "copy", "コピー", "Ctrl+C")}
              {!root && quick("cut", "cut", "切り取り", "Ctrl+X")}
              {quick("paste", "paste", "貼り付け", "Ctrl+V")}
              {quick("copyPath", "copyPath", "パスをコピー")}
              {!temporary && quick("rename", "rename", root ? "表示名を変更" : "名前の変更", "F2")}
              {quick(
                "remove",
                temporary ? "close" : root ? "removeRoot" : "remove",
                temporary ? "一時ルートを閉じる" : root ? "ルート登録を解除" : "ごみ箱へ移動",
                "Del",
              )}
            </MenuPrimitive.Group>
            <MenuPrimitive.Separator />
            {row.kind !== "directory" && (
              <>
                {item("open", "file", "開く", { key: "Enter" })}
                {images && row.kind === "image" && canEditImage(row.name) && item("editImage", "rename", "画像を編集")}
                {item("insert", "insert", "相対リンクを挿入")}
                {item("insertCopy", "insertCopy", "コピーして挿入")}
                <MenuPrimitive.Separator />
              </>
            )}
            {item("newFile", "newFile", "新規ファイル")}
            {item("newFolder", "newFolder", "新規フォルダー", { key: "Ctrl+Shift+N" })}
            <MenuPrimitive.Separator />
            {root && index >= 0 && roots.length > 1 && (
              <>
                {item("upRoot", "up", "上へ移動", { disabled: index <= 0 })}
                {item("downRoot", "downRoot", "下へ移動", {
                  disabled: index >= roots.length - 1,
                })}
                <MenuPrimitive.Separator />
              </>
            )}
            {item("show", "show", "OSで表示")}
          </>
        )}
      </MenuPrimitive.Content>
    </MenuPrimitive.Root>
  );
}
