import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import type {
  FileNode,
  FileWorkspaceIntent,
  FileWorkspaceSnapshot,
  WorkspaceRow,
} from "../../../contracts/generated";
import { useWorkspaceRows } from "./useWorkspaceRows";
import { t } from "../../../i18n";
import { FileIcon, Icon, Tool } from "./Controls";

export const ROW_HEIGHT = 26;
export const BLOCK = 160;
export function same(a?: FileNode | null, b?: FileNode | null) {
  return a?.rootId === b?.rootId && a?.relativePath === b?.relativePath;
}
export type TreeAction =
  | "editImage"
  | "rename"
  | "remove"
  | "copy"
  | "cut"
  | "paste"
  | "newFile"
  | "newFolder"
  | "insert"
  | "insertCopy"
  | "show"
  | "copyPath"
  | "open"
  | "upRoot"
  | "downRoot";
export type Dispatch = (
  intent: FileWorkspaceIntent,
  start?: number,
) => Promise<FileWorkspaceSnapshot | undefined>;
export type TreeEdit = { kind: "rename" | "newFile" | "newFolder"; row: WorkspaceRow; index: number };
type Props = {
  view: FileWorkspaceSnapshot;
  dispatch: Dispatch;
  tree: RefObject<HTMLDivElement | null>;
  onMenu: (x: number, y: number, row?: WorkspaceRow) => void;
  action: (kind: TreeAction, row: WorkspaceRow) => void;
  edit: TreeEdit | null;
  finishEdit: (name: string | null, focusTree: boolean) => void;
  onDrop: (
    row: WorkspaceRow,
    point: { x: number; y: number },
    copy: boolean | null,
    outside: boolean,
  ) => void;
  enlarge: () => void;
};

export function rowAt(view: FileWorkspaceSnapshot, element: Element | null) {
  const el = element?.closest<HTMLElement>("[data-workspace-row]");
  return el ? view.rows[Number(el.dataset.workspaceRow) - view.start] : undefined;
}

// Keep the input mounted independently of the fetched page. A watcher refresh
// can move the row or replace the visible rows without losing an unfinished IME draft.
function InlineName({ edit, index, finish }: { edit: TreeEdit; index: number; finish: Props["finishEdit"] }) {
  const input = useRef<HTMLInputElement>(null);
  const settled = useRef(false);
  const { kind, row } = edit;
  const rename = kind === "rename";
  const depth = row.depth + (!rename && row.kind === "directory" ? 1 : 0);
  const type = rename ? row.kind : kind === "newFolder" ? "directory" : "markdown";
  const label = rename
    ? row.depth
      ? "名前の変更"
      : "表示名を変更"
    : kind === "newFolder"
      ? "新規フォルダー"
      : "新規ファイル";
  const value = rename ? row.name : kind === "newFolder" ? "" : t("無題") + ".md";
  function submit(cancel: boolean, focusTree: boolean) {
    if (settled.current) return;
    settled.current = true;
    const name = input.current?.value;
    finish(cancel || !name?.trim() ? null : name, focusTree);
  }
  useLayoutEffect(() => {
    const el = input.current!;
    el.scrollIntoView({ block: "nearest", inline: "nearest" });
    el.focus({ preventScroll: true });
    const dot = type === "directory" ? -1 : el.value.lastIndexOf(".");
    el.setSelectionRange(0, dot > 0 ? dot : el.value.length);
  }, [type]);
  useLayoutEffect(() => {
    // Tree pointer handlers suppress native focus changes, so blur alone does
    // not cover a click on another row. A single gesture must commit only once.
    const outside = (event: globalThis.PointerEvent) => {
      if (event.target !== input.current) submit(false, false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  });
  return (
    <div
      id={rename ? "fw-row-" + index : undefined}
      role="treeitem"
      aria-level={depth + 1}
      className="fw-row fw-edit-row"
      style={{ top: index * ROW_HEIGHT, height: ROW_HEIGHT, paddingInlineStart: 5 + depth * 14 }}
    >
      <span className="fw-chevron">
        {type === "directory" && <Icon name={rename && row.expanded ? "down" : "arrow"} />}
      </span>
      <FileIcon kind={type} expanded={rename && row.expanded} />
      <input
        ref={input}
        aria-label={t(label)}
        className="fw-name-input"
        defaultValue={value}
        placeholder={t(label)}
        autoComplete="off"
        spellCheck={false}
        onBlur={() => submit(false, false)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229 || (e.key !== "Enter" && e.key !== "Escape"))
            return;
          e.preventDefault();
          e.stopPropagation();
          submit(e.key === "Escape", true);
        }}
      />
    </div>
  );
}

type RootDrop = { target: string; after: boolean };

// Root order changes never enter the filesystem transfer path, even if the
// pointer leaves the tree or is released over a child of another root.
function rootDrop(view: FileWorkspaceSnapshot, id: string, x: number, y: number): RootDrop | undefined {
  const element = document.elementFromPoint(x, y);
  if (!element?.closest(".fw-tree")) return;
  const { roots } = view;
  const from = roots.findIndex((entry) => entry.id === id);
  const row = rowAt(view, element);
  // The visible page may still be loading during an edge scroll. Only the
  // blank area after the scroll content denotes the end of the root list.
  if (!row && element.closest(".fw-scroll")) return;
  const target = row?.node.rootId ?? roots[roots.length - 1]?.id;
  const to = roots.findIndex((entry) => entry.id === target);
  if (from < 0 || to < 0 || from === to) return;
  const rect = element.closest("[data-workspace-row]")?.getBoundingClientRect();
  // Dropping in the middle of a header swaps relative order in either direction.
  const after = !rect || !!row?.depth || y - rect.top > rect.height * (from < to ? 0.35 : 0.65);
  return { target, after };
}

export function FileTree({ view, dispatch, tree, onMenu, action, onDrop, enlarge, edit, finishEdit }: Props) {
  const { focus, focusIndex, start, total } = view;
  const [ghost, setGhost] = useState<{
    name: string;
    x: number;
    y: number;
    target?: FileNode;
    order?: RootDrop;
  } | null>(null);
  const gesture = useRef<{
    x: number;
    y: number;
    id: number;
    row: WorkspaceRow;
    active: boolean;
    delayed: boolean;
  } | null>(null);
  const pending = useRef(-1);
  const dragged = useRef(false);
  const { items, height, next } = useWorkspaceRows(tree, total, start, view.rows, ROW_HEIGHT, 16);
  useEffect(() => {
    if (next === start || pending.current === next) return;
    pending.current = next;
    void dispatch({ kind: "read" }, next).finally(() => {
      if (pending.current === next) pending.current = -1;
    });
  }, [next, start, dispatch]);

  const select = (node: FileNode, toggle = false, range = false) =>
    dispatch({ kind: "select", node, toggle, range });
  async function selectIndex(index: number, extend: boolean) {
    if (!total) return;
    const target = Math.min(total - 1, Math.max(0, index));
    let page: FileWorkspaceSnapshot | undefined = view;
    if (target < start || target >= start + view.rows.length)
      page = await dispatch({ kind: "read" }, Math.max(0, target - 32));
    if (page) {
      const node = page.rows[target - page.start]?.node;
      if (node) await select(node, false, extend);
    }
  }
  function keydown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || event.nativeEvent.isComposing || event.keyCode === 229)
      return;
    const key = event.key;
    const command = event.ctrlKey || event.metaKey;
    const row = focus;
    const i = focusIndex ?? -1;
    const act = (kind: TreeAction) => {
      if (row) action(kind, row);
    };
    if (event.altKey) return;
    if (command && key.toLowerCase() === "c") act("copy");
    else if (command && key.toLowerCase() === "x") act("cut");
    else if (command && key.toLowerCase() === "v") act("paste");
    else if (command && event.shiftKey && key.toLowerCase() === "n") act("newFolder");
    else if (key === "F2") act("rename");
    else if (key === "Delete") act("remove");
    else if (key === "Enter") act("open");
    else if (key === " " && row?.kind !== "directory") enlarge();
    else if (key === "Home") void selectIndex(0, event.shiftKey);
    else if (key === "End") void selectIndex(total - 1, event.shiftKey);
    else if (key === "ArrowDown" || key === "ArrowUp")
      void selectIndex(i + (key === "ArrowDown" ? 1 : -1), event.shiftKey);
    else if (key === "ArrowRight" && row?.kind === "directory") {
      if (!row.expanded) void dispatch({ kind: "toggle", node: row.node });
      else if (view.rows[i + 1 - start]?.depth > row.depth) void selectIndex(i + 1, false);
    } else if (key === "ArrowLeft" && row) {
      if (row.expanded) void dispatch({ kind: "toggle", node: row.node });
      else void dispatch({ kind: "up" });
    } else if (key === "ContextMenu" || (key === "F10" && event.shiftKey)) {
      const rect = tree.current!.getBoundingClientRect();
      const y = row ? rect.top + (i + 1) * ROW_HEIGHT - tree.current!.scrollTop : rect.top;
      onMenu(rect.left + 24, y, row ?? undefined);
    } else if (key === "Escape" && gesture.current) {
      gesture.current = null;
      setGhost(null);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  function down(e: PointerEvent<HTMLDivElement>, row: WorkspaceRow) {
    if (e.button !== 0) return;
    dragged.current = false;
    // A selected text preview must not start a separate WebKit text drag.
    e.preventDefault();
    tree.current?.focus({ preventScroll: true });
    const toggle = e.ctrlKey || e.metaKey;
    const delayed =
      !!row.node.relativePath && row.selected && (view.selectionCount > 1 || toggle || e.shiftKey);
    if (!delayed) void select(row.node, toggle, e.shiftKey);
    gesture.current = { row, x: e.clientX, y: e.clientY, id: e.pointerId, active: false, delayed };
    if (e.isTrusted) e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId || !e.buttons) return;
    if (!g.active && Math.hypot(g.x - e.clientX, g.y - e.clientY) < 5) return;
    // Keep tracking the gesture even after virtualization unmounts its row.
    if (!g.active && e.isTrusted) tree.current?.setPointerCapture(e.pointerId);
    g.active = true;
    dragged.current = true;
    const root = !g.row.node.relativePath;
    if (
      !root &&
      (e.clientX <= 3 ||
        e.clientY <= 3 ||
        e.clientX >= window.innerWidth - 4 ||
        e.clientY >= window.innerHeight - 4)
    ) {
      gesture.current = null;
      setGhost(null);
      if (e.target instanceof Element && e.target.hasPointerCapture(e.pointerId))
        e.target.releasePointerCapture(e.pointerId);
      onDrop(g.row, { x: e.clientX, y: e.clientY }, true, true);
      return;
    }
    const { clientX: x, clientY: y } = e;
    const target = root ? undefined : rowAt(view, document.elementFromPoint(x, y))?.node;
    const order = root ? rootDrop(view, g.row.node.rootId, x, y) : undefined;
    setGhost({ name: g.row.name, x, y, target, order });
  }
  useEffect(() => {
    const el = tree.current;
    if (!el || !ghost) return;
    const rect = el.getBoundingClientRect();
    if (ghost.x < rect.left || ghost.x > rect.right) return;
    const delta = ghost.y < rect.top + 20 ? -9 : ghost.y > rect.bottom - 20 ? 9 : 0;
    if (!delta) return;
    let frame = requestAnimationFrame(scroll);
    function scroll() {
      if (!el) return;
      const before = el.scrollTop;
      el.scrollBy(0, delta);
      if (el.scrollTop !== before) frame = requestAnimationFrame(scroll);
    }
    return () => cancelAnimationFrame(frame);
  }, [tree, ghost]);
  function end(e: PointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!g || e.pointerId !== g.id) return;
    gesture.current = null;
    setGhost(null);
    if (g.active && !g.row.node.relativePath) {
      const id = g.row.node.rootId;
      const order = rootDrop(view, id, e.clientX, e.clientY);
      if (order) void dispatch({ kind: "moveRoot", id, ...order });
      return;
    }
    if (g.active)
      onDrop(
        g.row,
        { x: e.clientX, y: e.clientY },
        e.ctrlKey || e.metaKey ? true : e.shiftKey ? false : null,
        false,
      );
    else if (g.delayed) void select(g.row.node, e.ctrlKey || e.metaKey, e.shiftKey);
  }
  const creating = edit && edit.kind !== "rename";
  const anchorIndex =
    edit && focusIndex !== null && same(edit.row.node, focus?.node) ? focusIndex : (edit?.index ?? 0);
  const editIndex = anchorIndex + (creating ? 1 : 0);
  return (
    <div
      className="fw-tree"
      tabIndex={0}
      ref={tree}
      role="tree"
      aria-label={t("フォルダーツリー")}
      aria-multiselectable="true"
      aria-activedescendant={
        focusIndex !== null && items.some((item) => item.index === focusIndex)
          ? "fw-row-" + focusIndex
          : undefined
      }
      onKeyDown={keydown}
      onPointerMove={move}
      onPointerUp={end}
      onDragStart={(e) => e.preventDefault()}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }
      }}
      onDrop={(e) => e.preventDefault()}
      onPointerCancel={() => {
        gesture.current = null;
        setGhost(null);
      }}
    >
      <div className="fw-scroll" style={{ height: height + (creating ? ROW_HEIGHT : 0) }}>
        {items.map(({ row, index, top }) => {
          const folder = row.kind === "directory";
          if (edit?.kind === "rename" && same(edit.row.node, row.node)) return null;
          const root = !row.depth && view.roots.find((r) => r.id === row.node.rootId);
          const drop = root && ghost?.order?.target === root.id ? ghost.order : null;
          return (
            <div
              key={JSON.stringify(row.node)}
              id={"fw-row-" + index}
              role="treeitem"
              aria-level={row.depth + 1}
              aria-expanded={folder ? row.expanded : undefined}
              aria-selected={row.selected}
              className="fw-row"
              data-workspace-row={index}
              data-focus={focusIndex === index}
              data-root={!row.depth}
              data-temporary={!!root && root.temporary}
              data-edge={drop ? (drop.after ? "after" : "before") : undefined}
              data-target={same(ghost?.target, row.node)}
              style={{
                height: ROW_HEIGHT,
                top: top + (creating && index >= editIndex ? ROW_HEIGHT : 0),
                paddingInlineStart: 5 + row.depth * 14,
              }}
              title={row.error ?? (root ? root.path : row.node.relativePath)}
              onPointerDown={(e) => down(e, row)}
              onClick={(e) => {
                if (e.detail && dragged.current) return;
                if (!e.detail) void select(row.node, e.ctrlKey || e.metaKey, e.shiftKey);
                if (folder && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.detail <= 1)
                  void dispatch({ kind: "toggle", node: row.node });
              }}
              onDoubleClick={() => {
                if (!folder && !dragged.current) action("open", row);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!row.selected) void select(row.node);
                onMenu(e.clientX, e.clientY, row);
              }}
            >
              <span className="fw-chevron">{folder && <Icon name={row.expanded ? "down" : "arrow"} />}</span>
              <FileIcon kind={row.kind} expanded={row.expanded} />
              <span className="fw-label">{row.name}</span>
              {row.error && (
                <span className="fw-bad" title={row.error}>
                  !
                </span>
              )}
              {root && (
                <span
                  className="fw-level"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                >
                  <Tool
                    className="fw-level-open"
                    icon="levelOpen"
                    label={t("1段開く") + " (" + row.name + ")"}
                    onClick={() => void dispatch({ kind: "level", id: root.id, expand: true })}
                  />
                  <Tool
                    className="fw-level-close"
                    icon="levelClose"
                    label={t("1段閉じる") + " (" + row.name + ")"}
                    onClick={() => void dispatch({ kind: "level", id: root.id, expand: false })}
                  />
                </span>
              )}
            </div>
          );
        })}
        {edit && <InlineName edit={edit} index={editIndex} finish={finishEdit} />}
      </div>
      {ghost && (
        <div className="fw-ghost" style={{ left: ghost.x + 10, top: ghost.y + 10 }}>
          {ghost.name}
        </div>
      )}
    </div>
  );
}
