import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import "../../../src/App.css";
import { FileWorkspace } from "../../../src/ui/components/workspace/FileWorkspace";
import { ShortcutProvider, useShortcutCommands } from "../../../src/ui/shortcuts";
import type { WorkspaceGateway } from "../../../src/adapters/tauri/tauriFileWorkspace";
import type {
  FileWorkspaceIntent,
  FileWorkspacePatch,
  FileWorkspaceSnapshot,
  WorkspaceRow,
} from "../../../src/contracts/generated";

const wait = (check: () => void) => vi.waitFor(check, { timeout: 5000, interval: 20 });
let dispose = () => {};
afterEach(() => {
  dispose();
  vi.restoreAllMocks();
});

// Only a viewport travels through the gateway. Never build a large DOM or
// mock the browser's scrolling, focus, pointer or dialog primitives.
function mount(total: number, native = true, rootsOnly = false) {
  const host = document.body.appendChild(document.createElement("div"));
  host.style.cssText = "height:720px;width:1140px;display:flex;position:relative";
  const element = <T extends HTMLElement = HTMLElement>(s: string) => host.querySelector<T>(s)!;
  const roots = [
    { id: "r", label: "Project", path: "/project", temporary: false },
    { id: "s", label: "Archive", path: "/archive", temporary: false },
    { id: "t", label: "Temporary", path: "/temp", temporary: true },
  ].slice(0, rootsOnly ? total : Math.min(1, total));
  const row = (i: number): WorkspaceRow => ({
    node: { rootId: "r", relativePath: i === 0 ? "" : i + ".md" },
    folder: { rootId: "r", relativePath: "" },
    name: i === 0 ? "Project" : i + ".md",
    expanded: i === 0,
    depth: i === 0 ? 0 : 1,
    selected: i === selected,
    kind: i === 0 ? "directory" : "markdown",
    modified: 12345678,
    size: 80,
    error: null,
    ...(rootsOnly && {
      node: { rootId: roots[i].id, relativePath: "" },
      folder: { rootId: roots[i].id, relativePath: "" },
      name: roots[i].label,
      kind: "directory",
      depth: 0,
    }),
  });
  let selected: number | null = null;
  const patches = new Set<(patch: FileWorkspacePatch) => void>();
  const layout = { visible: false, width: 280, previewHeight: 208, previewVisible: true, descending: false };
  let revision = 0;
  const dispatch = vi.fn(
    async (intent: FileWorkspaceIntent, offset: number, count: number): Promise<FileWorkspaceSnapshot> => {
      if (intent.kind === "layout") {
        layout.visible = intent.visible;
        layout.width = intent.width;
        layout.previewHeight = intent.height;
      }
      if (intent.kind === "select")
        selected = rootsOnly
          ? roots.findIndex((r) => r.id === intent.node.rootId)
          : Number.parseInt(intent.node.relativePath, 10) || 0;
      if (intent.kind === "sortDirection") layout.descending = intent.descending;
      if (intent.kind === "preview") layout.previewVisible = intent.visible;
      if (intent.kind === "followDocument" && intent.show) layout.visible = true;
      const start = Math.min(offset, Math.max(0, total - count));
      return {
        roots,
        revision: ++revision,
        total,
        start,
        rows: Array.from({ length: Math.min(count, total - start) }, (_, i) => row(start + i)),
        focusIndex: selected,
        focus: selected === null ? null : row(selected),
        selectionCount: selected === null ? 0 : 1,
        warnings: [],
        sort: "name",
        selectionRevision: revision,
        ...layout,
      };
    },
  );
  const operate = vi.fn<WorkspaceGateway["operate"]>(async (operation) => ({
    operation,
    changed: 0,
    failures: [],
    collisions: [],
    path: null,
    markdown: null,
  }));
  const search = vi.fn<WorkspaceGateway["search"]>(async () => {});
  const searchRange = vi.fn<WorkspaceGateway["searchRange"]>(async () => {});
  const gateway: WorkspaceGateway = {
    dispatch,
    operate,
    search,
    searchRange,
    preview: vi.fn<WorkspaceGateway["preview"]>(async (node, generation) => ({
      kind: "markdown",
      content: "# File " + node.relativePath,
      name: node.relativePath,
      limited: false,
      path: "/project/" + node.relativePath,
      size: 100,
      modified: 0,
      pages: null,
      generation,
    })),
    ready: async () => {},
    cancel: async () => {},
    listen: async (cb) => {
      patches.add(cb);
      return () => {
        patches.delete(cb);
      };
    },
  };
  const insert = vi.fn(async () => {});
  const find = vi.fn();
  function FindCommand() {
    useShortcutCommands({ "edit.find": find });
    return <div className="cm-content" tabIndex={0} />;
  }
  const root = createRoot(host);
  dispose = () => {
    flushSync(() => root.unmount());
    host.remove();
  };
  const render = (documentSessionId?: string, documentPath?: string, autoOpenOnDocument = false) =>
    flushSync(() =>
      root.render(
        <ShortcutProvider>
          <FileWorkspace
            native={native}
            ready
            inert={false}
            gateway={gateway}
            documentSessionId={documentSessionId}
            documentPath={documentPath}
            autoOpenOnDocument={autoOpenOnDocument}
            insert={insert}
            open={async () => {}}
            onLibrary={() => {}}
            onSettings={() => {}}
          >
            <div className="workspace-grid" style={{ flex: 1 }}>
              <textarea className="workspace-grid__panel--edit" aria-label="unchanged" />
              <FindCommand />
            </div>
          </FileWorkspace>
        </ShortcutProvider>,
      ),
    );
  render();
  const show = async () => {
    await wait(() => expect(dispatch).toHaveBeenCalled());
    element(".fw-rail button").click();
    await wait(() => expect(element(".fw-tree")).toBeTruthy());
  };
  return {
    host,
    element,
    show,
    dispatch,
    operate,
    search,
    searchRange,
    insert,
    render,
    find,
    preview: gateway.preview,
    emit: (event: FileWorkspacePatch) => patches.forEach((cb) => cb(event)),
  };
}

function drag(element: HTMLElement, x: number, y: number) {
  element.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 250, clientY: 300 }),
  );
  for (const type of ["pointermove", "pointerup"]) {
    window.dispatchEvent(new PointerEvent(type, { clientX: 250 + x, clientY: 300 + y }));
  }
}

test("a browser build keeps the original workspace and never requests native access", () => {
  const { host, dispatch } = mount(0, false);
  expect(host.firstElementChild?.className).toBe("workspace-grid");
  expect(host.querySelector("[data-file-workspace]")).toBeNull();
  expect(dispatch).not.toHaveBeenCalled();
});

test("the file panel follows the rail edge without resizing its own icons", async () => {
  const { host, element, show } = mount(4);
  await show();
  for (const width of [1140, 780]) {
    host.style.width = width + "px";
    for (const size of [12, 40]) {
      host.style.setProperty("--sidebar-rail-icon-size", size + "px");
      const rail = element(".fw-rail").getBoundingClientRect();
      expect(rail.width).toBe(size + 19);
      expect(element(".fw-rail .fw-icon").getBoundingClientRect().width).toBe(size);
      expect(element(".fw-rail button").offsetWidth).toBe(size + 11);
      expect(element(".fw-rail button").offsetHeight).toBe(size + 12);
      expect(element(".fw-panel").getBoundingClientRect().left).toBe(rail.right);
      expect(element(".fw-head .fw-icon").getBoundingClientRect().width).toBe(16);
    }
  }
});

function contextMenu(el: HTMLElement) {
  const rect = el.getBoundingClientRect();
  el.dispatchEvent(
    new MouseEvent("contextmenu", {
      clientX: rect.left + 12,
      clientY: rect.top + 10,
      bubbles: true,
      cancelable: true,
    }),
  );
}

test("the compact toolbar toggles order and an empty preview, and search stays local to the tree", async () => {
  const { element, show, dispatch, find } = mount(10);
  await show();
  const bar = element(".fw-head");
  expect(element(".fw-head strong")).toBeNull();
  expect(element(".fw-navigate")).toBeNull();
  expect(bar.querySelectorAll("button")).toHaveLength(3);
  expect(element(".fw-find")).toBeNull();
  expect(element(".fw-bottom")?.childElementCount).toBe(0);
  const direction = element(".fw-sort-direction");
  expect(direction.textContent).toBe("");
  await userEvent.click(direction);
  await wait(() => expect(direction.getAttribute("aria-pressed")).toBe("true"));
  expect(dispatch).toHaveBeenCalledWith({ kind: "sortDirection", descending: true }, 0, 160);
  await userEvent.click(direction);
  await wait(() => expect(direction.getAttribute("aria-pressed")).toBe("false"));
  await userEvent.click(element(".fw-preview-toggle"));
  await wait(() => expect(element(".fw-bottom")).toBeNull());
  await userEvent.click(element(".fw-preview-toggle"));
  await wait(() => expect(element(".fw-bottom")).toBeTruthy());
  await userEvent.click(element("#fw-row-0"));
  expect(element(".fw-bottom")?.childElementCount).toBe(0);
  element(".fw-tree").focus();
  await userEvent.keyboard("{Control>}f{/Control}");
  await wait(() => expect(document.activeElement).toBe(element(".fw-find input")));
  expect(find).not.toHaveBeenCalled();
  await userEvent.keyboard("{Escape}");
  await wait(() => expect(element(".fw-find")).toBeNull());
  await userEvent.click(element("#fw-row-1"));
  await wait(() => expect(element(".fw-content[data-kind=markdown]")).toBeTruthy());
  element(".cm-content").focus();
  await userEvent.keyboard("{Control>}f{/Control}");
  expect(find).toHaveBeenCalledOnce();
  expect(element(".fw-find")).toBeNull();
  drag(element(".fw-resize-width"), -100, 0);
  await wait(() => expect(element(".fw-panel").offsetWidth).toBe(200));
  expect(bar.scrollWidth).toBeLessThanOrEqual(bar.clientWidth);
  await userEvent.click(element(".fw-preview-toggle"));
  await wait(() => expect(element(".fw-bottom")).toBeNull());
  element(".fw-tree").focus();
  await userEvent.keyboard(" ");
  await wait(() => expect(element(".fw-lightbox .fw-content[data-kind=markdown]")).toBeTruthy());
  await userEvent.keyboard("{Escape}");
  await wait(() => expect(element(".fw-lightbox")).toBeNull());
  expect(element(".fw-bottom")).toBeNull();
});

test("file search keeps at least three quarters of the narrowest panel available for text", async () => {
  const { element, show } = mount(4);
  await show();
  drag(element(".fw-resize-width"), -100, 0);
  await wait(() => expect(element(".fw-panel").offsetWidth).toBe(200));
  await userEvent.click(element(".fw-search-toggle"));
  const bar = element(".fw-head");
  const field = element<HTMLInputElement>(".fw-find input");
  const query = "プロジェクトの仕様書.md";
  await userEvent.fill(field, query);
  const style = getComputedStyle(field);
  const textWidth = field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  expect(textWidth).toBeGreaterThanOrEqual(bar.clientWidth * 0.75);
  expect(element(".fw-find .fw-icon")).toBeNull();
  expect(bar.scrollWidth).toBeLessThanOrEqual(bar.clientWidth);
  // The right edge is editable space, including where Chromium draws its native clear button.
  await userEvent.click(field, { position: { x: field.clientWidth - 10, y: field.clientHeight / 2 } });
  expect(field.value).toBe(query);
  await userEvent.click(element(".fw-head button"));
  await wait(() => expect(element(".fw-find")).toBeNull());
});

test("the first root can be added from the empty tree background", async () => {
  const { element, dispatch } = mount(0);
  await wait(() => expect(dispatch).toHaveBeenCalled());
  await userEvent.click(element(".fw-rail button"));
  await wait(() => expect(element(".fw-empty")).toBeTruthy());
  expect(element(".fw-bottom").childElementCount).toBe(0);
  contextMenu(element(".fw-empty"));
  await wait(() => expect(element(".fw-menu")).toBeTruthy());
  expect(element<HTMLButtonElement>('[data-action="collapseAll"]').disabled).toBe(true);
  await userEvent.click(element('[data-action="addRoot"]'));
  await wait(() => expect(dispatch).toHaveBeenCalledWith({ kind: "pickRoot" }, 0, 160));
});

test("both splitters resize, the narrow panel overlays and closing preserves the editor", async () => {
  const { host, element, show } = mount(4);
  const editor = element("textarea");
  await show();
  expect(element(".fw-panel").offsetWidth).toBe(280);
  const initial = element(".workspace-grid").offsetWidth;
  drag(element(".fw-resize-width"), 50, 0);
  await wait(() => expect(element(".fw-panel").offsetWidth).toBe(330));
  expect(element(".workspace-grid").offsetWidth).toBe(initial - 50);
  element("#fw-row-1").click();
  await wait(() => expect(element(".fw-bottom")).toBeTruthy());
  drag(element(".fw-resize-height"), 0, -35);
  await wait(() => expect(element(".fw-bottom").offsetHeight).toBe(243));
  host.style.width = "780px";
  expect(getComputedStyle(element(".fw-panel")).position).toBe("absolute");
  expect(element(".workspace-grid").offsetWidth).toBe(740);
  element(".fw-rail button").click();
  await wait(() => expect(element(".fw-panel")).toBeNull());
  expect(element("textarea")).toBe(editor);
  await show();
  expect(element(".fw-panel").offsetWidth).toBe(330);
  expect(element(".fw-bottom").offsetHeight).toBe(243);
});

test("tree keyboard commands respect composition, cancellation and isolated preview modes", async () => {
  const { element, show, operate } = mount(42);
  await show();
  await userEvent.click(element("#fw-row-1"));
  await wait(() => expect(element(".fw-content[data-kind=markdown]")).toBeTruthy());
  await userEvent.click(element(".fw-content"));
  await wait(() => expect(element(".fw-lightbox .fw-preview-tools")).toBeTruthy());
  element(".fw-lightbox .fw-preview-tools button:nth-child(3)").click();
  await wait(() => expect(element(".fw-source")?.textContent).toContain("# File 1.md"));
  await userEvent.keyboard("{Escape}");
  await wait(() => expect(element(".fw-lightbox")).toBeNull());
  const tree = element(".fw-tree");
  tree.focus();
  expect(
    tree.dispatchEvent(
      new KeyboardEvent("keydown", { key: "F2", isComposing: true, bubbles: true, cancelable: true }),
    ),
  ).toBe(true);
  expect(element(".fw-name-input")).toBeNull();
  await userEvent.keyboard("{F2}");
  await wait(() => expect(element<HTMLInputElement>(".fw-name-input")?.value).toBe("1.md"));
  expect(element(".fw-dialog")).toBeNull();
  await userEvent.keyboard("{Escape}");
  await wait(() => expect(element(".fw-name-input")).toBeNull());
  tree.focus();
  await userEvent.keyboard("{Delete}");
  await wait(() => expect(element(".fw-danger")).toBeTruthy());
  element(".fw-dialog button").click();
  await wait(() => expect(element(".fw-dialog")).toBeNull());
  expect(operate).not.toHaveBeenCalled();
  tree.focus();
  await userEvent.keyboard(" ");
  await wait(() => expect(element(".fw-lightbox .fw-source")?.textContent).toContain("# File 1.md"));
  await userEvent.keyboard("{Escape}");
  await wait(() => expect(element(".fw-dialog")).toBeNull());
  element("textarea").focus();
  await userEvent.keyboard("{F2}");
  expect(element(".fw-dialog")).toBeNull();
});

test("file menu stays on screen and groups icon commands above the text actions", async () => {
  const { element, show, insert } = mount(20);
  await show();
  await userEvent.click(element("#fw-row-1"));
  const tree = element(".fw-tree");
  tree.focus();
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  const first = () => element(".fw-menu button");
  await wait(() => expect(document.activeElement).toBe(first()));
  await userEvent.keyboard("{ArrowRight}");
  await wait(() => expect(document.activeElement).toBe(element('[data-action="cut"]')));
  await userEvent.keyboard("{ArrowLeft}");
  await userEvent.keyboard("{ArrowUp}");
  await wait(() => expect(document.activeElement).toBe(element('[data-action="show"]')));
  await userEvent.keyboard("{Escape}");
  await wait(() => expect(element(".fw-menu")).toBeNull());
  element("#fw-row-1").dispatchEvent(
    new MouseEvent("contextmenu", {
      clientX: innerWidth - 1,
      clientY: innerHeight - 1,
      bubbles: true,
      cancelable: true,
    }),
  );
  await wait(() => {
    const rect = element(".fw-menu").getBoundingClientRect();
    expect(rect.left).toBeGreaterThanOrEqual(0);
    expect(rect.top).toBeGreaterThanOrEqual(0);
    expect(rect.right).toBeLessThanOrEqual(innerWidth);
    expect(rect.bottom).toBeLessThanOrEqual(innerHeight);
  });
  const quick = Array.from(
    element(".fw-menu").querySelectorAll<HTMLButtonElement>(".fw-quick-actions button"),
  );
  expect(quick.map((button) => button.dataset.action)).toEqual([
    "copy",
    "cut",
    "paste",
    "copyPath",
    "rename",
    "remove",
  ]);
  expect(quick.every((button) => !button.textContent && button.title && button.ariaLabel)).toBe(true);
  expect(new Set(quick.map((button) => button.offsetTop)).size).toBe(1);
  expect(element(".fw-menu").querySelectorAll("button:not(:has(svg))")).toHaveLength(0);
  expect(element(".fw-menu").querySelectorAll("[role=separator]").length).toBeGreaterThan(1);
  expect(element('[data-action="addRoot"]')).toBeNull();
  expect(element('[data-action="remove"]').dataset.danger).toBe("true");
  await userEvent.click(element('[data-action="insert"]'));
  await wait(() => expect(insert).toHaveBeenCalledOnce());
  await wait(() => expect(element(".fw-menu")).toBeNull());
  contextMenu(tree);
  await wait(() => expect(first()).toBeTruthy());
  expect(
    Array.from(element(".fw-menu").querySelectorAll("button")).map((button) => button.dataset.action),
  ).toEqual(["addRoot", "followDocument", "collapseAll"]);
  expect(element<HTMLButtonElement>('[data-action="followDocument"]').disabled).toBe(true);
  await userEvent.click(element("textarea"));
  await wait(() => expect(element(".fw-menu")).toBeNull());
});

test("inline naming preserves IME edits through tree invalidations and commits once on Enter or outside click", async () => {
  const { element, show, operate, dispatch, emit } = mount(40);
  await show();
  const field = () => element<HTMLInputElement>(".fw-name-input");
  const command = async (row: number, id: string) => {
    contextMenu(element("#fw-row-" + row));
    const item = () => element('[data-action="' + id + '"]');
    await wait(() => expect(item()).toBeTruthy());
    await userEvent.click(item());
    await wait(() => expect(field()).toBeTruthy());
    expect(document.activeElement).toBe(field());
    expect(element(".fw-dialog")).toBeNull();
  };
  await command(1, "rename");
  expect(field().value).toBe("1.md");
  expect([field().selectionStart, field().selectionEnd]).toEqual([0, 1]);
  await userEvent.fill(field(), "資料.md");
  field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }));
  const reads = dispatch.mock.calls.length;
  emit({ kind: "invalidate", revision: 40, preview: false });
  await wait(() => expect(dispatch.mock.calls.length).toBeGreaterThan(reads));
  expect(field().value).toBe("資料.md");
  expect(operate).not.toHaveBeenCalled();
  await userEvent.keyboard("{Enter}");
  await wait(() => expect(field()).toBeNull());
  expect(operate).toHaveBeenCalledExactlyOnceWith(
    expect.any(String),
    {
      kind: "rename",
      node: { rootId: "r", relativePath: "1.md" },
      name: "資料.md",
    },
    "ask",
  );
  operate.mockClear();
  await command(2, "newFile");
  expect(field().value.endsWith(".md")).toBe(true);
  expect(field().closest("[role=treeitem]")?.getAttribute("aria-level")).toBe("2");
  await userEvent.fill(field(), "新規.md");
  await userEvent.click(element("#fw-row-1"));
  await wait(() => expect(field()).toBeNull());
  expect(operate).toHaveBeenCalledExactlyOnceWith(
    expect.any(String),
    {
      kind: "create",
      parent: { rootId: "r", relativePath: "" },
      name: "新規.md",
      directory: false,
    },
    "ask",
  );
  operate.mockClear();
  await command(0, "newFolder");
  expect(field().closest("[role=treeitem]")?.getAttribute("aria-level")).toBe("2");
  await userEvent.fill(field(), "入れ物");
  await userEvent.click(element("textarea"));
  expect(operate).toHaveBeenCalledExactlyOnceWith(
    expect.any(String),
    {
      kind: "create",
      parent: { rootId: "r", relativePath: "" },
      name: "入れ物",
      directory: true,
    },
    "ask",
  );
  operate.mockClear();
  await command(0, "rename");
  await userEvent.fill(field(), "Project 2");
  await userEvent.keyboard("{Enter}");
  await wait(() =>
    expect(dispatch).toHaveBeenCalledWith({ kind: "labelRoot", id: "r", label: "Project 2" }, 0, 160),
  );
  await command(2, "newFile");
  await userEvent.fill(field(), "    ");
  await userEvent.keyboard("{Enter}");
  await wait(() => expect(field()).toBeNull());
  await userEvent.keyboard("{Control>}{Shift>}n{/Shift}{/Control}");
  await wait(() => expect(field()).toBeTruthy());
  await userEvent.fill(field(), "cancelled");
  await userEvent.keyboard("{Escape}");
  await wait(() => expect(field()).toBeNull());
  expect(operate).not.toHaveBeenCalled();
});

test("all roots support drag and menu reordering, and temporary roots can close but cannot rename", async () => {
  const { host, element, show, dispatch, operate } = mount(3, true, true);
  await show();
  expect(host.querySelectorAll(".fw-level")).toHaveLength(3);
  await userEvent.click(element("#fw-row-1 .fw-level-open"));
  await userEvent.click(element("#fw-row-1 .fw-level-close"));
  await wait(() => expect(dispatch).toHaveBeenCalledWith({ kind: "level", id: "s", expand: false }, 0, 160));
  expect(dispatch).toHaveBeenCalledWith({ kind: "level", id: "s", expand: true }, 0, 160);
  await userEvent.dragAndDrop(element("#fw-row-0 .fw-label"), element("#fw-row-1 .fw-label"));
  await wait(() =>
    expect(dispatch).toHaveBeenCalledWith({ kind: "moveRoot", id: "r", target: "s", after: true }, 0, 160),
  );
  await userEvent.dragAndDrop(element("#fw-row-1 .fw-label"), element("#fw-row-0 .fw-label"));
  await wait(() =>
    expect(dispatch).toHaveBeenCalledWith({ kind: "moveRoot", id: "s", target: "r", after: false }, 0, 160),
  );
  await userEvent.dragAndDrop(element("#fw-row-0 .fw-label"), element("#fw-row-2 .fw-label"));
  await wait(() =>
    expect(dispatch).toHaveBeenCalledWith({ kind: "moveRoot", id: "r", target: "t", after: true }, 0, 160),
  );
  await userEvent.dragAndDrop(element("#fw-row-2 .fw-label"), element("#fw-row-0 .fw-label"));
  await wait(() =>
    expect(dispatch).toHaveBeenCalledWith({ kind: "moveRoot", id: "t", target: "r", after: false }, 0, 160),
  );
  await userEvent.dragAndDrop(element("#fw-row-1 .fw-label"), element("textarea"));
  await userEvent.dragAndDrop(element("#fw-row-2 .fw-label"), element("textarea"));
  expect(dispatch.mock.calls.filter(([intent]) => intent.kind === "moveRoot")).toHaveLength(4);
  expect(dispatch.mock.calls.some(([intent]) => intent.kind === "toggle")).toBe(false);
  contextMenu(element("#fw-row-1"));
  await wait(() => expect(element(".fw-menu")).toBeTruthy());
  await userEvent.click(element('[data-action="downRoot"]'));
  await wait(() => expect(dispatch).toHaveBeenCalledWith({ kind: "orderRoot", id: "s", down: true }, 0, 160));
  await wait(() => expect(element(".fw-menu")).toBeNull());
  contextMenu(element("#fw-row-2"));
  await wait(() => expect(element(".fw-menu")).toBeTruthy());
  expect(element('[data-action="downRoot"]').hasAttribute("disabled")).toBe(true);
  await userEvent.click(element('[data-action="upRoot"]'));
  await wait(() => expect(dispatch).toHaveBeenCalledWith({ kind: "orderRoot", id: "t", down: false }, 0, 160));
  await wait(() => expect(element(".fw-menu")).toBeNull());
  contextMenu(element("#fw-row-2"));
  await wait(() => expect(element(".fw-menu")).toBeTruthy());
  for (const id of ["rename", "open", "addRoot"]) {
    expect(element('[data-action="' + id + '"]')).toBeNull();
  }
  await userEvent.click(element('[data-action="remove"]'));
  await wait(() => expect(dispatch).toHaveBeenCalledWith({ kind: "removeRoot", id: "t" }, 0, 160));
  expect(element(".fw-dialog")).toBeNull();
  expect(operate).not.toHaveBeenCalled();
});

test("active document following respects a hidden pane, optional opening and manual background actions", async () => {
  const { element, show, render, dispatch } = mount(4);
  render("doc-1", "/outside/chapter.md");
  const follow = (session: string | null, show: boolean) =>
    wait(() => expect(dispatch).toHaveBeenCalledWith({ kind: "followDocument", session, show }, 0, 160));
  await follow("doc-1", false);
  expect(element(".fw-panel")).toBeNull();
  render("doc-1", "/outside/chapter.md", true);
  await show();
  expect(dispatch.mock.calls.filter(([intent]) => intent.kind === "followDocument")).toHaveLength(1);
  const background = async (id: string) => {
    contextMenu(element(".fw-tree"));
    await wait(() => expect(element(".fw-menu")).toBeTruthy());
    await userEvent.click(element('[data-action="' + id + '"]'));
    await wait(() => expect(element(".fw-menu")).toBeNull());
  };
  await background("followDocument");
  await follow("doc-1", true);
  await background("collapseAll");
  expect(dispatch).toHaveBeenCalledWith({ kind: "collapseAll" }, 0, 160);
  await background("addRoot");
  expect(dispatch).toHaveBeenCalledWith({ kind: "pickRoot" }, 0, 160);
  await userEvent.click(element(".fw-rail button"));
  await wait(() => expect(element(".fw-panel")).toBeNull());
  render("doc-2", "/outside/next.md", true);
  await follow("doc-2", true);
  await wait(() => expect(element(".fw-panel")).toBeTruthy());
  render();
  await follow(null, false);
});

test("saving or renaming the same session follows its new location without forcing the pane open", async () => {
  const { element, render, dispatch } = mount(4);
  render("draft", undefined, true);
  await wait(() => expect(element(".fw-rail")).toBeTruthy());
  await wait(() => expect(dispatch).toHaveBeenCalledWith({ kind: "read" }, 0, 160));
  render("draft", "/first/saved.md", true);
  const follows = () => dispatch.mock.calls.flatMap(([intent]) =>
    intent.kind === "followDocument" && intent.session === "draft" ? [intent.show] : []);
  await wait(() => expect(follows()).toEqual([false]));
  render("draft", "/moved/renamed.md", true);
  await wait(() => expect(follows()).toEqual([false, false]));
  expect(element(".fw-panel")).toBeNull();
  render("opened", "/second/opened.md", true);
  await wait(() => expect(element(".fw-panel")).toBeTruthy());
});

test("a delayed response for the previous document cannot leave a stale file error", async () => {
  const { element, show, render, dispatch } = mount(4);
  await show();
  let reject!: (reason: Error) => void;
  dispatch.mockImplementationOnce(
    () =>
      new Promise<FileWorkspaceSnapshot>((_, fail) => {
        reject = fail;
      }),
  );
  render("doc-1", "/first/chapter.md");
  await wait(() =>
    expect(dispatch).toHaveBeenCalledWith({ kind: "followDocument", session: "doc-1", show: false }, 0, 160),
  );
  render("doc-2", "/second/chapter.md");
  reject(new Error("stale_session"));
  await wait(() =>
    expect(dispatch).toHaveBeenCalledWith({ kind: "followDocument", session: "doc-2", show: false }, 0, 160),
  );
  expect(element(".fw-notification")).toBeNull();
});

test("the inline editor closes without committing if its target disappears from the tree", async () => {
  const { element, show, dispatch, operate, emit } = mount(4);
  await show();
  await userEvent.click(element("#fw-row-1"));
  await userEvent.keyboard("{F2}");
  await wait(() => expect(element(".fw-name-input")).toBeTruthy());
  await userEvent.fill(element(".fw-name-input"), "edited.md");
  const original = dispatch.getMockImplementation()!;
  dispatch.mockImplementationOnce(async (...args) => ({
    ...(await original(...args)),
    focus: null,
    focusIndex: null,
    selectionCount: 0,
  }));
  emit({ kind: "invalidate", revision: 42, preview: true });
  await wait(() => expect(element(".fw-name-input")).toBeNull());
  expect(operate).not.toHaveBeenCalled();
});

test("a watcher patch reloads just the affected preview even if its size and timestamp are unchanged", async () => {
  const { element, show, emit, dispatch, preview } = mount(8);
  await show();
  await userEvent.click(element("#fw-row-1"));
  await wait(() => expect(preview).toHaveBeenCalledOnce());
  const reads = dispatch.mock.calls.length;
  emit({ kind: "invalidate", revision: 36, preview: false });
  await wait(() => expect(dispatch.mock.calls.length).toBeGreaterThan(reads));
  // Keep the selected node while the search UI changes.
  await userEvent.click(element(".fw-search-toggle"));
  await userEvent.keyboard("{Escape}");
  await wait(() => expect(element(".fw-search-toggle")).toBeTruthy());
  expect(preview).toHaveBeenCalledOnce();
  emit({ kind: "invalidate", revision: 37, preview: true });
  await wait(() => expect(preview).toHaveBeenCalledTimes(2));
  expect(element("#fw-row-1").ariaSelected).toBe("true");
});

test("search virtualizes distant pages and ignores late responses from prior ranges", async () => {
  const { host, element, show, search, searchRange, emit } = mount(50);
  await show();
  await userEvent.click(element(".fw-search-toggle"));
  await userEvent.fill(element(".fw-find input"), "file");
  await wait(() => expect(search).toHaveBeenCalled());
  const generation = search.mock.calls[0][0];
  const total = 100_000;
  const send = (start: number) =>
    emit({
      kind: "search",
      generation,
      start,
      total,
      skipped: 0,
      done: true,
      rows: Array.from({ length: Math.min(80, total - start) }, (_, i) => ({
        kind: "markdown",
        name: "file" + (start + i),
        line: null,
        page: null,
        node: { rootId: "r", relativePath: start + i + ".md" },
        excerpt: "sample",
        rootLabel: "Project",
        occurrences: 1,
      })),
    });
  send(0);
  await wait(() => expect(element(".fw-hit strong")?.textContent).toBe("file0"));
  const list = element(".fw-hit-list");
  // A partial final group must not allocate extra blank rows.
  expect(list.scrollHeight).toBe(total * 60);
  list.scrollTop = list.scrollHeight;
  await wait(() => expect(searchRange).toHaveBeenCalled());
  const [id, offset] = searchRange.mock.calls[0];
  expect(id).toBe(generation);
  expect(offset).toBeGreaterThan(total - 80);
  send(offset);
  send(0);
  await wait(() => expect(element(".fw-hit:last-child strong")?.textContent).toBe("file99999"));
  expect(host.querySelectorAll(".fw-hit").length).toBeLessThan(80);
  list.scrollTop = 0;
  await wait(() => expect(searchRange).toHaveBeenLastCalledWith(generation, 0));
  send(0);
  await wait(() => expect(element(".fw-hit strong")?.textContent).toBe("file0"));
});

test("drag gestures, clipboard shortcuts and native drops reach their intended destination", async () => {
  const { element, show, operate, emit, insert } = mount(20);
  await show();
  const source = element("#fw-row-1");
  const dest = element("#fw-row-2");
  const point = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    return { clientX: Math.round(rect.left + 16), clientY: Math.round(rect.top + 10) };
  };
  const gesture = (end: { clientX: number; clientY: number }, mods: PointerEventInit = {}) => {
    const dispatch = (type: string, coords: typeof end, buttons: number) =>
      source.dispatchEvent(
        new PointerEvent(type, { ...coords, ...mods, bubbles: true, button: 0, pointerId: 9, buttons }),
      );
    dispatch("pointerdown", point(source), 1);
    dispatch("pointermove", end, 1);
    dispatch("pointerup", end, 0);
  };
  const node = { rootId: "r", relativePath: "1.md" };
  const parent = { rootId: "r", relativePath: "" };
  const sent = async (action: object) => {
    await wait(() => expect(operate).toHaveBeenCalledWith(expect.any(String), action, "ask"));
    operate.mockClear();
  };
  await userEvent.dragAndDrop(source, dest);
  await sent({ kind: "transfer", node, parent, copy: null });
  gesture(point(dest), { ctrlKey: true });
  await sent({ kind: "transfer", node, parent, copy: true });
  gesture(point(dest), { shiftKey: true });
  await sent({ kind: "transfer", node, parent, copy: false });
  const editor = point(element("textarea"));
  gesture(editor);
  await wait(() =>
    expect(insert).toHaveBeenCalledWith(node, false, { x: editor.clientX, y: editor.clientY }),
  );
  gesture({ clientX: 0, clientY: 200 });
  await sent({ kind: "drag", node });
  const { clientX, clientY } = point(dest);
  emit({ kind: "drop", token: "native", x: clientX * devicePixelRatio, y: clientY * devicePixelRatio });
  await sent({ kind: "drop", parent, token: "native" });
  emit({
    kind: "drop",
    token: "editor",
    x: editor.clientX * devicePixelRatio,
    y: editor.clientY * devicePixelRatio,
  });
  element(".fw-tree").focus();
  for (const [key, action] of [
    ["c", { kind: "clipboard", node, cut: false }],
    ["x", { kind: "clipboard", node, cut: true }],
    ["v", { kind: "paste", parent }],
  ] as const) {
    await userEvent.keyboard("{Control>}" + key + "{/Control}");
    await sent(action);
  }
});

test.each([10_000, 100_000])(
  "scrolling a %i row tree requests a bounded viewport and ignores stale search results",
  async (total) => {
    const { host, element, show, dispatch, search, emit } = mount(total);
    await show();
    const tree = element(".fw-tree");
    const started = performance.now();
    for (const index of [200, Math.floor(total / 2), total - 80]) {
      tree.scrollTop = index * 26;
      await wait(() => expect(element("#fw-row-" + index)).toBeTruthy());
      expect(element("#fw-row-" + index + " .fw-label").textContent).toBe(index + ".md");
      expect(host.querySelectorAll(".fw-row").length).toBeLessThan(160);
    }
    tree.focus();
    await userEvent.keyboard("{Home}");
    await wait(() => expect(element("#fw-row-0")?.getAttribute("aria-selected")).toBe("true"));
    expect(tree.scrollTop).toBe(0);
    await userEvent.keyboard("{End}");
    await wait(() => expect(element("#fw-row-" + (total - 1))?.getAttribute("aria-selected")).toBe("true"));
    expect(tree.scrollTop).toBeGreaterThan((total - 100) * 26);
    const elapsed = performance.now() - started;
    expect(dispatch.mock.calls.length).toBeLessThan(22);
    await userEvent.click(element(".fw-search-toggle"));
    const field = element<HTMLInputElement>(".fw-find input");
    await userEvent.fill(field, "old");
    await wait(() => expect(search).toHaveBeenCalled());
    const first = search.mock.calls[0][0];
    const inputStart = performance.now();
    await userEvent.fill(field, "new");
    expect(field.value).toBe("new");
    const inputMs = performance.now() - inputStart;
    await wait(() => expect(search.mock.calls.some(([, q]) => q === "new")).toBe(true));
    const current = search.mock.calls.find(([, q]) => q === "new")![0];
    const send = (generation: number, name: string) =>
      emit({
        kind: "search",
        generation,
        done: true,
        skipped: 0,
        start: 0,
        total: 1,
        rows: [
          {
            kind: "markdown",
            node: { rootId: "r", relativePath: name },
            name,
            line: 2,
            page: null,
            excerpt: "sample",
            rootLabel: "Project",
            occurrences: 1,
          },
        ],
      });
    send(current, "new.md");
    send(first, "old.md");
    await wait(() => expect(element(".fw-hit strong")?.textContent).toBe("new.md"));
    expect(host.querySelectorAll(".fw-hit").length).toBe(1);
    const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    console.info(
      JSON.stringify({
        total,
        elapsed,
        inputMs,
        calls: dispatch.mock.calls.length,
        heap: memory?.usedJSHeapSize,
      }),
    );
  },
);
