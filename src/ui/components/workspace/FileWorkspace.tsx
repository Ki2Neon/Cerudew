import { workspaceError as message } from "./workspaceError";
import { canEditImage, ImageEditing } from "../image/useImageHost";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import { workspaceGateway, type WorkspaceGateway } from "../../../adapters/tauri/tauriFileWorkspace";
import type {
  CollisionPolicy,
  FileNode,
  FileOperation,
  FileWorkspaceIntent,
  FileWorkspacePatch,
  FileWorkspaceSnapshot,
  WorkspaceMatch,
  WorkspaceRow,
  WorkspaceSort,
} from "../../../contracts/generated";
import { t } from "../../../i18n";
import { FileTree, rowAt, ROW_HEIGHT, BLOCK, same, type TreeAction, type TreeEdit } from "./FileTree";
import { FileMenu, type FileMenuAnchor } from "./FileMenu";
import { SideMenu } from "./SideMenu";
import { FilePreviewPane } from "./FilePreviewPane";
import { FileSearch } from "./FileSearch";
import { Icon, PromptDialog, Tool, type Prompt } from "./Controls";
import "./workspace.css";

type WorkspaceProps = {
  children: ReactNode;
  native: boolean;
  inert: boolean;
  ready: boolean;
  documentSessionId?: string | null;
  documentPath?: string | null;
  autoOpenOnDocument?: boolean;
  showManagedFiles?: boolean;
  onLibrary: () => void;
  onSettings: () => void;
  open: (name: string, path: string, line: number | null) => Promise<void>;
  insert: (node: FileNode, copy: boolean, point?: { x: number; y: number }) => Promise<void>;
  gateway?: WorkspaceGateway;
};
type Point = { x: number; y: number };
type Progress = Extract<FileWorkspacePatch, { kind: "progress" }>;
type Offer = Extract<FileWorkspacePatch, { kind: "rename" }>;

export function FileWorkspace({ native, children, ...props }: WorkspaceProps) {
  if (!native) return <>{children}</>;
  return (
    <div className="fw-body" inert={props.inert}>
      {props.ready && <Panel {...props} />}
      {children}
    </div>
  );
}

function Panel({
  gateway = workspaceGateway,
  documentSessionId,
  documentPath,
  autoOpenOnDocument = false,
  showManagedFiles = false,
  onLibrary,
  onSettings,
  open,
  insert,
}: Omit<WorkspaceProps, "native" | "children">) {
  const [view, setView] = useState<FileWorkspaceSnapshot>();
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [hit, setHit] = useState<WorkspaceMatch | null>(null);
  const [refresh, setRefresh] = useState(0);
  const images = useContext(ImageEditing);
  const [previewRefresh, setPreviewRefresh] = useState(0);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [menu, setMenu] = useState<FileMenuAnchor | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [edit, setEdit] = useState<TreeEdit | null>(null);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [large, setLarge] = useState(false);
  const [dragSize, setDragSize] = useState<{ w: number; h: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const tree = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const focusAfterSearch = useRef(false);
  const panel = useRef<HTMLElement>(null);
  const active = useRef<FileWorkspaceSnapshot | undefined>(undefined);
  const followed = useRef<{ session: string | null; path: string | null }>({ session: null, path: null });
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const busyId = useRef<string | null>(null);
  const reveal = useRef(false);
  const promptRef = useRef<Prompt | null>(null);
  const report = useCallback((e: unknown) => setError(message(e)), []);

  const dispatch = useCallback(
    (intent: FileWorkspaceIntent, offset?: number) => {
      // A fast document switch can detach the previous session before the
      // queued request reaches Rust. Only the current document owns this reply.
      const document = followed.current;
      const superseded = () => intent.kind === "followDocument" && document !== followed.current;
      const task = queue.current
        .then(async () => {
          if (superseded()) return undefined;
          const data = await gateway.dispatch(intent, offset ?? active.current?.start ?? 0, BLOCK);
          if (superseded()) return undefined;
          if (!["read", "layout", "preview", "level"].includes(intent.kind)) reveal.current = true;
          active.current = data;
          setEdit((draft) => (draft && same(draft.row.node, data.focus?.node) ? draft : null));
          setView(data);
          return data;
        })
        .catch((e) => {
          if (!superseded()) report(e);
          return undefined;
        });
      queue.current = task;
      return task;
    },
    [gateway, report],
  );

  const clearSearch = useCallback(() => {
    setQuery("");
    setHit(null);
    setSearchOpen(false);
  }, []);
  const ready = !!view;
  const revealed = useRef(images?.reveal);
  useEffect(() => {
    if (!images?.reveal || images.reveal === revealed.current) return;
    revealed.current = images.reveal;
    void dispatch({ kind: "reveal", node: images.reveal });
  }, [dispatch, images?.reveal]);
  const managed = useRef(false);
  useEffect(() => {
    if (!ready || managed.current === showManagedFiles) return;
    managed.current = showManagedFiles;
    void dispatch({ kind: "managedFiles", visible: showManagedFiles }).then(() => setRefresh(n => n + 1));
  }, [dispatch, ready, showManagedFiles]);
  const documentSession = documentPath && documentSessionId ? documentSessionId : null;
  useEffect(() => {
    if (!ready) return;
    const previous = followed.current;
    const session = documentSessionId ?? null;
    const path = documentPath ?? null;
    if (previous.session === session && previous.path === path) return;
    // Keep the draft session identity. Saving a memo or moving the current
    // document changes the path but must not reopen a pane the user closed.
    followed.current = { session, path };
    if (!documentSession && !previous.session) return;
    clearSearch();
    setLarge(false);
    setMenu(null);
    void dispatch({
      kind: "followDocument",
      session: documentSession,
      show: !!documentSession && autoOpenOnDocument && session !== previous.session,
    });
  }, [autoOpenOnDocument, clearSearch, dispatch, documentPath, documentSession, documentSessionId, ready]);

  useLayoutEffect(() => {
    if (!view || !tree.current || query) return;
    const el = tree.current;
    if (!reveal.current) return;
    reveal.current = false;
    if (view.focusIndex === null) return;
    const top = view.focusIndex * ROW_HEIGHT;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_HEIGHT > el.scrollTop + el.clientHeight)
      el.scrollTop = top + ROW_HEIGHT - el.clientHeight;
  }, [view, query]);

  const ask = useCallback(
    (options: Omit<Prompt, "resolve">) =>
      new Promise<string | null>((resolve) => {
        const entry = {
          ...options,
          resolve: (result: string | null) => {
            promptRef.current = null;
            setPrompt(null);
            resolve(result);
          },
        };
        promptRef.current?.resolve(null);
        promptRef.current = entry;
        setPrompt(entry);
      }),
    [],
  );

  const run = useCallback(
    async (action: FileOperation) => {
      if (busyId.current) return;
      const operation = crypto.randomUUID();
      busyId.current = operation;
      setBusy(true);
      setError("");
      try {
        await queue.current;
        const send = (policy: CollisionPolicy) => gateway.operate(operation, action, policy);
        let result = await send("ask");
        if (result.collisions.length) {
          const choice = await ask({
            title: t("同名の項目があります"),
            description: result.collisions.join("\n"),
            choices: [t("上書き"), t("別名で保持"), t("スキップ")],
          });
          if (choice === null) {
            await gateway.cancel(operation);
            return;
          }
          result = await send((["replace", "keep", "skip"] as const)[Number(choice)]);
        }
        if (result.failures.length) setError(result.failures.map(message).join("\n"));
        if (result.changed) {
          reveal.current = true;
          await dispatch({ kind: "read" });
        }
        return result;
      } catch (e) {
        report(e);
        return undefined;
      } finally {
        busyId.current = null;
        setBusy(false);
        setProgress(null);
      }
    },
    [gateway, dispatch, ask, report],
  );

  const insertNode = useCallback(
    async (node: FileNode, copy: boolean, point?: Point) => {
      try {
        await insert(node, copy, point);
      } catch (e) {
        if (!copy && e instanceof Error && e.message === "different_volume") {
          const confirm = await ask({
            title: t("コピーして挿入"),
            description: message(e),
            accept: t("コピーして挿入"),
          });
          if (confirm !== null) await insert(node, true, point).catch(report);
        } else report(e);
      }
    },
    [insert, ask, report],
  );

  const nativeDrop = useCallback(
    (patch: Extract<FileWorkspacePatch, { kind: "drop" }>) => {
      const data = active.current;
      if (!data?.visible || !panel.current) return;
      const element = document.elementFromPoint(
        patch.x / window.devicePixelRatio,
        patch.y / window.devicePixelRatio,
      );
      if (!element?.closest(".fw-tree")) return;
      const parent = rowAt(data, element)?.folder ?? data.focus?.folder;
      if (parent) void run({ kind: "drop", parent, token: patch.token });
    },
    [run],
  );

  useEffect(() => {
    let alive = true;
    const unlisten = gateway.listen((patch) => {
      if (!alive) return;
      if (patch.kind === "invalidate") {
        void dispatch({ kind: "read" });
        setRefresh((n) => n + 1);
        if (patch.preview) setPreviewRefresh((n) => n + 1);
      }
      if (patch.kind === "progress" && patch.operation === busyId.current) setProgress(patch);
      if (patch.kind === "rename") setOffers((prev) => [...prev, patch]);
      if (patch.kind === "dismissRename")
        setOffers((prev) => prev.filter((offer) => offer.token !== patch.token));
      if (patch.kind === "drop") nativeDrop(patch);
    });
    void unlisten
      .then(() => {
        if (alive) void dispatch({ kind: "read" });
      })
      .catch(report);
    return () => {
      alive = false;
      void unlisten.then((stop) => stop()).catch(() => {});
    };
  }, [gateway, dispatch, report, nativeDrop]);

  const answer = async (accept: boolean) => {
    const offer = offers[0];
    if (offer && !busy) {
      setOffers((prev) => prev.slice(1));
      await run({ kind: "external", token: offer.token, accept });
    }
  };

  async function activate(row: WorkspaceRow, line: number | null = null) {
    if (row.kind === "directory") {
      await dispatch({ kind: "toggle", node: row.node });
      return;
    }
    const result = await run({ kind: "open", node: row.node });
    if (result?.path) await open(row.name, result.path, line);
  }
  function finishEdit(name: string | null, focusTree: boolean) {
    setEdit(null);
    if (focusTree) tree.current?.focus({ preventScroll: true });
    if (!name || !edit || !same(edit.row.node, active.current?.focus?.node)) return;
    const { row, kind } = edit;
    if (kind !== "rename") {
      void run({ kind: "create", parent: row.folder, name, directory: kind === "newFolder" });
    } else if (name !== row.name) {
      if (row.node.relativePath) void run({ kind: "rename", node: row.node, name });
      else void dispatch({ kind: "labelRoot", id: row.node.rootId, label: name });
    }
  }

  async function action(kind: TreeAction, row: WorkspaceRow) {
    setMenu(null);
    const { node, folder } = row;
    const root = !node.relativePath;
    const id = node.rootId;
    const temporary = root && view?.roots.find((entry) => entry.id === id)?.temporary;
    switch (kind) {
      case "upRoot":
      case "downRoot":
        await dispatch({ kind: "orderRoot", id, down: kind === "downRoot" });
        break;
      case "open":
        await activate(row);
        break;
      case "editImage":
        images?.open({ kind: "workspace", node });
        break;
      case "show":
        await run({ kind: "reveal", node });
        break;
      case "copyPath":
        await run({ kind: "copyPath", node });
        break;
      case "copy":
      case "cut":
        if (!root) await run({ kind: "clipboard", node, cut: kind === "cut" });
        break;
      case "paste":
        await run({ kind: "paste", parent: folder });
        break;
      case "insert":
      case "insertCopy":
        if (row.kind !== "directory") await insertNode(node, kind === "insertCopy");
        break;
      case "newFile":
      case "newFolder":
      case "rename": {
        if (busyId.current || (temporary && kind === "rename")) return;
        const selected = await dispatch({ kind: "select", node, toggle: false, range: false });
        if (!selected?.focus || selected.focusIndex === null) return;
        if (kind !== "rename" && selected.focus.kind === "directory" && !selected.focus.expanded) {
          if (!(await dispatch({ kind: "toggle", node }))) return;
        }
        if (tree.current && same(node, active.current?.focus?.node))
          setEdit({ kind, row: selected.focus, index: selected.focusIndex });
        return;
      }
      case "remove": {
        await queue.current;
        const selection = active.current;
        if (!selection || (!root && !selection.selectionCount)) return;
        const count = selection.selectionCount;
        if (temporary) {
          await dispatch({ kind: "removeRoot", id });
        } else if (root) {
          if (
            (await ask({
              title: t("ルート登録を解除"),
              description: row.name + "\n" + t("フォルダーとファイルは残ります。"),
              danger: true,
              accept: t("登録解除"),
            })) !== null
          )
            await dispatch({ kind: "removeRoot", id });
        } else if (
          (await ask({
            title: t("ごみ箱へ移動"),
            description: count > 1 ? count + " " + t("件") : row.name,
            danger: true,
            accept: t("ごみ箱へ移動"),
          })) !== null
        )
          await run({ kind: "delete", node, selection: selection.selectionRevision });
        break;
      }
    }
    if (!["insert", "insertCopy", "open"].includes(kind)) tree.current?.focus({ preventScroll: true });
  }

  async function pick(hit: WorkspaceMatch, edit: boolean) {
    setHit(hit);
    const data = await dispatch({ kind: "reveal", node: hit.node });
    if (!data?.focus) return;
    if (edit) {
      if (hit.kind === "pdf") setLarge(true);
      else if (hit.kind === "directory") {
        setQuery("");
        reveal.current = true;
      } else await activate(data.focus, hit.line);
    }
  }

  function drop(row: WorkspaceRow, point: Point, copy: boolean | null, outside: boolean) {
    if (outside) {
      void run({ kind: "drag", node: row.node });
      return;
    }
    const el = document.elementFromPoint(point.x, point.y);
    if (el?.closest(".workspace-grid__panel--edit")) {
      void insertNode(row.node, false, point);
      return;
    }
    if (!view || !el?.closest(".fw-tree")) return;
    const dest = rowAt(view, el);
    if (dest && !same(row.node, dest.node))
      void run({ kind: "transfer", node: row.node, parent: dest.folder, copy });
  }

  function layout(width: number, height: number, visible = true) {
    void dispatch({ kind: "layout", width: Math.round(width), height: Math.round(height), visible });
  }
  function resize(e: PointerEvent, vertical: boolean) {
    if (e.button !== 0 || !view || !panel.current) return;
    e.preventDefault();
    const bounds = panel.current.getBoundingClientRect();
    const rail = panel.current.parentElement?.querySelector<HTMLElement>(".fw-rail")?.offsetWidth ?? 0;
    const maxWidth = (panel.current.closest(".fw-body")?.clientWidth ?? window.innerWidth) - rail;
    const origin = { x: e.clientX, y: e.clientY };
    const initial = vertical ? view.width : view.previewHeight;
    const update = (event: globalThis.PointerEvent) => {
      const w = vertical
        ? Math.max(200, Math.min(720, maxWidth, initial + event.clientX - origin.x))
        : view.width;
      const h = vertical
        ? view.previewHeight
        : Math.max(90, Math.min(bounds.height - 160, initial + origin.y - event.clientY));
      setDragSize({ w, h });
      return { w, h };
    };
    const finish = (event: globalThis.PointerEvent) => {
      window.removeEventListener("pointermove", update);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      const { w, h } = update(event);
      setDragSize(null);
      if (event.type === "pointerup") layout(w, h);
    };
    window.addEventListener("pointermove", update);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }
  function divider(vertical: boolean) {
    if (!view) return null;
    return (
      <div
        className={vertical ? "fw-resize-width" : "fw-resize-height"}
        role="separator"
        aria-orientation={vertical ? "vertical" : "horizontal"}
        tabIndex={0}
        aria-label={t(vertical ? "ファイラーの幅" : "プレビューの高さ")}
        aria-valuenow={vertical ? view.width : view.previewHeight}
        onPointerDown={(e) => resize(e, vertical)}
        onDoubleClick={() => layout(vertical ? 280 : view.width, vertical ? view.previewHeight : 215)}
        onKeyDown={(e) => {
          const move =
            e.key === "ArrowRight" || e.key === "ArrowUp"
              ? 16
              : e.key === "ArrowLeft" || e.key === "ArrowDown"
                ? -16
                : 0;
          if (move) {
            e.preventDefault();
            layout(view.width + (vertical ? move : 0), view.previewHeight + (vertical ? 0 : move));
          }
        }}
      />
    );
  }
  const selected = view?.focus;
  const preview =
    selected && selected.kind !== "directory" && selected.selected && view?.selectionCount === 1
      ? selected
      : null;
  useLayoutEffect(() => images?.register("workspace", () => {
    if (!view?.visible || edit || menu || prompt || busy || preview?.kind !== "image" || !canEditImage(preview.name)) return null;
    if (!large && !panel.current?.contains(document.activeElement)) return null;
    return { kind: "workspace", node: preview.node };
  }), [images, view?.visible, preview, edit, menu, prompt, busy, large]);
  const nav = (intent: FileWorkspaceIntent) => {
    clearSearch();
    setMenu(null);
    void dispatch(intent);
  };
  useLayoutEffect(() => {
    if (searchOpen && view?.visible) search.current?.focus();
    else if (focusAfterSearch.current) {
      focusAfterSearch.current = false;
      (tree.current ?? panel.current?.querySelector<HTMLButtonElement>(".fw-search-toggle"))?.focus();
    }
  }, [searchOpen, view?.visible]);
  const closeSearch = () => {
    focusAfterSearch.current = true;
    clearSearch();
  };
  useEffect(() => {
    if (!preview) setLarge(false);
  }, [preview]);
  const toggle = () => {
    if (!view) {
      void dispatch({ kind: "read" });
      return;
    }
    setLarge(false);
    setMenu(null);
    setEdit(null);
    clearSearch();
    layout(view.width, view.previewHeight, !view.visible);
  };
  function showMenu(x: number, y: number, row?: WorkspaceRow) {
    setMenu({ x, y, row });
  }
  const currentHit = query && same(hit?.node, selected?.node) ? hit : null;
  const previewPane = preview && (
    <FilePreviewPane
      key={JSON.stringify([preview.node, currentHit?.page, currentHit?.line])}
      row={preview}
      gateway={gateway}
      refresh={previewRefresh}
      large={large}
      setLarge={setLarge}
      initialPage={currentHit?.page ?? 1}
      line={currentHit?.line ?? null}
      open={() => void activate(preview)}
    />
  );
  return (
    <div className="fw-host" data-file-workspace="" data-resizing={!!dragSize}>
      <SideMenu
        expanded={view?.visible ?? false}
        toggle={toggle}
        onLibrary={onLibrary}
        onSettings={onSettings}
      />
      {view?.visible && (
        <aside
          id="file-workspace-pane"
          aria-label={t("ファイラー")}
          className="fw-panel"
          ref={panel}
          style={{ width: dragSize?.w ?? view.width }}
          onContextMenu={(e) => {
            const target = e.target as Element;
            if (target.closest("input,select")) return;
            e.preventDefault();
            if (!target.closest("button, .fw-preview, .fw-edit-row, [role=separator]"))
              showMenu(e.clientX, e.clientY);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229 || edit || large) return;
            if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f") {
              e.preventDefault();
              e.stopPropagation();
              setSearchOpen(true);
              search.current?.focus();
              search.current?.select();
            } else if (searchOpen && e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              closeSearch();
            }
          }}
        >
          <div className="fw-bar fw-head">
            {searchOpen ? (
              <>
                <div className="fw-find">
                  <input
                    type="search"
                    ref={search}
                    aria-label={t("ファイル検索")}
                    placeholder={t("名前・本文を検索")}
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setHit(null);
                    }}
                  />
                </div>
                <Tool icon="close" label={t("検索を閉じる")} onClick={closeSearch} />
              </>
            ) : (
              <>
                <div className="fw-order">
                  <Tool
                    icon={view.descending ? "sort" : "sortAscending"}
                    className="fw-sort-direction"
                    aria-pressed={view.descending}
                    label={t(view.descending ? "降順" : "昇順")}
                    onClick={() => nav({ kind: "sortDirection", descending: !view.descending })}
                  />
                  <select
                    aria-label={t("並べ替え")}
                    value={view.sort}
                    onChange={(e) => nav({ kind: "sort", sort: e.target.value as WorkspaceSort })}
                  >
                    <option value="name">{t("名前")}</option>
                    <option value="modified">{t("更新日時")}</option>
                    <option value="size">{t("サイズ")}</option>
                  </select>
                </div>
                <Tool
                  icon="search"
                  className="fw-search-toggle"
                  label={t("ファイル検索") + " (Ctrl+F)"}
                  aria-keyshortcuts="Control+f"
                  onClick={() => setSearchOpen(true)}
                />
                <Tool
                  icon="preview"
                  className="fw-preview-toggle"
                  label={t(view.previewVisible ? "プレビューを非表示" : "プレビューを表示")}
                  aria-pressed={view.previewVisible}
                  onClick={() => void dispatch({ kind: "preview", visible: !view.previewVisible })}
                />
              </>
            )}
          </div>
          {!view.roots.length ? (
            <div className="fw-empty">
              <Icon name="opened" />
              <strong>{t("フォルダーを登録")}</strong>
              <p>{t("文書や素材をまとめて表示します。")}</p>
              <button type="button" className="fw-primary" onClick={() => nav({ kind: "pickRoot" })}>
                {t("フォルダーを選択")}
              </button>
            </div>
          ) : query.trim() ? (
            <FileSearch query={query} view={view} gateway={gateway} refresh={refresh} pick={pick} />
          ) : (
            <FileTree
              view={view}
              dispatch={dispatch}
              tree={tree}
              onMenu={showMenu}
              onDrop={drop}
              action={action}
              edit={edit}
              finishEdit={finishEdit}
              enlarge={() => {
                if (preview) setLarge(true);
              }}
            />
          )}
          {progress && (
            <div className="fw-progress" role="status">
              <span>
                {progress.total > 0 ? progress.current + " / " + progress.total : "…"} · {progress.name}
              </span>
              <Tool
                icon="close"
                label={t("キャンセル")}
                onClick={() => void gateway.cancel(progress.operation).catch(report)}
              />
              <progress max={progress.total || 1} value={progress.total ? progress.current : undefined} />
            </div>
          )}
          {selected?.error && (
            <div className="fw-alert" role="alert">
              {message(selected.error)}
            </div>
          )}
          {view.warnings.map((w) => (
            <div key={w} className="fw-alert" role="alert">
              {message(w)}
            </div>
          ))}
          {view.previewVisible ? (
            <>
              {divider(false)}
              <div className="fw-bottom" style={{ height: dragSize?.h ?? view.previewHeight }}>
                {previewPane}
              </div>
            </>
          ) : large ? (
            previewPane
          ) : null}
          {divider(true)}
        </aside>
      )}
      {(error || offers.length > 0) && (
        <div className="fw-notification" role="alert">
          {error ? (
            <>
              <span>{error}</span>
              <Tool icon="close" label={t("閉じる")} onClick={() => setError("")} />
            </>
          ) : (
            <div>
              <strong>{t("外部で名前が変更されました")}</strong>
              <p>
                {offers[0].from} → {offers[0].to}
              </p>
              <div className="fw-actions">
                <button type="button" disabled={busy} onClick={() => void answer(false)}>
                  {t("変更しない")}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  className="fw-primary"
                  onClick={() => void answer(true)}
                >
                  {t("リンクを修正")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {menu && view?.visible && (
        <FileMenu
          menu={menu}
          roots={view.roots}
          hasDocument={!!documentSession}
          close={closeMenu}
          restoreFocus={() => tree.current?.focus({ preventScroll: true })}
          choose={action}
          background={(kind) => {
            if (kind === "followDocument") nav({ kind, session: documentSession, show: true });
            else if (kind === "addRoot") nav({ kind: "pickRoot" });
            else nav({ kind });
          }}
        />
      )}
      {prompt && <PromptDialog prompt={prompt} />}
    </div>
  );
}
