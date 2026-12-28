import { Facet } from "@codemirror/state";
import { commandLabel, COMMANDS } from "../../../domain/shortcuts";
import { getUiLanguage } from "../../../i18n";
import { label } from "./grid/labels";
import { tableMenuIcon, type TableMenuId } from "./tableMenuIcons";
import "./tableMenu.css";

export const tableShortcutLabel = Facet.define<(id: string) => string, (id: string) => string>({
  combine: values => values[0] ?? (() => ""),
});
export type TableMenuItem = {
  id: TableMenuId;
  title?: string;
  caption?: string;
  disabled?: boolean;
};
export type TableMenuGroup = {
  items: TableMenuItem[];
  columns?: number;
  icons?: boolean;
  axis?: "row" | "column";
  separated?: boolean;
};

const destructive = new Set<TableMenuId>(["table.deleteRow", "table.deleteColumn", "table.clear", "table.split"]);

// Both editors use the same locations, including disabled operations.
export function tableOperations(row: number, col: number, rows: number, columns: number,
  merge: boolean, split: boolean): TableMenuGroup[] {
  return [
    { icons: true, axis: "row", separated: true, items: [
      { id: "table.addRowAbove", disabled: !row }, { id: "table.addRowBelow" },
      { id: "table.moveRowUp", disabled: row <= 1 }, { id: "table.moveRowDown", disabled: !row || row >= rows - 1 },
      { id: "table.deleteRow", disabled: !row },
    ] },
    { icons: true, axis: "column", items: [
      { id: "table.addColumnLeft" }, { id: "table.addColumnRight" },
      { id: "table.moveColumnLeft", disabled: !col }, { id: "table.moveColumnRight", disabled: col >= columns - 1 },
      { id: "table.deleteColumn", disabled: columns <= 1 },
    ] },
    { separated: true, icons: true, items: [
      { id: "table.alignLeft" }, { id: "table.alignCenter" }, { id: "table.alignRight" },
      { id: "table.merge", disabled: !merge }, { id: "table.split", disabled: !split },
    ] },
  ];
}

// Use actual button positions, so navigation also follows wrapped labels and narrow menus.
function navigate(menu: HTMLElement, current: HTMLButtonElement, key: string) {
  const buttons = [...menu.querySelectorAll<HTMLButtonElement>("button:enabled")];
  if (key === "Home") return buttons[0];
  if (key === "End") return buttons[buttons.length - 1];
  const horizontal = key === "ArrowLeft" || key === "ArrowRight";
  const direction = key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1;
  const x = current.offsetLeft + current.offsetWidth / 2;
  let next: HTMLButtonElement | undefined;
  let distance = Infinity;
  for (const b of buttons) {
    const dx = b.offsetLeft + b.offsetWidth / 2 - x;
    const dy = b.offsetTop - current.offsetTop;
    if (horizontal ? dy !== 0 || dx * direction <= 0 : dy * direction <= 0) continue;
    const score = Math.abs(dy) * menu.offsetWidth + Math.abs(dx);
    if (score < distance) { distance = score; next = b; }
  }
  return next;
}

export function createTableMenu(doc: Document, groups: TableMenuGroup[], shortcut: (id: string) => string,
  choose: (id: TableMenuId, event: MouseEvent) => void, dismiss: () => void) {
  const menu = doc.createElement("div");
  menu.className = "cerudew-table-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", label("表の操作"));
  const hint = doc.createElement("div");
  hint.className = "cerudew-table-menu__hint";
  hint.setAttribute("aria-hidden", "true");
  let hasIconsOnly = false;
  for (const group of groups) {
    const row = doc.createElement("div");
    row.className = "cerudew-table-menu__group";
    row.setAttribute("role", "group");
    row.style.setProperty("--buttons", String(group.columns ?? group.items.length));
    if (group.separated) row.classList.add("is-separated");
    if (group.icons) {
      row.classList.add("is-icons");
      hasIconsOnly = true;
    }
    if (group.axis) {
      const name = label(group.axis === "row" ? "行全体" : "列全体");
      row.setAttribute("aria-label", name);
      row.classList.add("is-axis");
    }
    for (const { id, title, disabled, caption } of group.items) {
      const command = COMMANDS.find(c => c.id === id);
      const name = title ?? (command ? commandLabel(command, getUiLanguage()) : id);
      const keys = id === "recalc" ? "F9" : shortcut(id);
      const button = doc.createElement("button");
      button.type = "button";
      button.dataset.action = id;
      button.setAttribute("role", "menuitem");
      button.setAttribute("aria-label", name);
      button.title = keys ? name + "   " + keys : name;
      button.disabled = !!disabled;
      button.tabIndex = -1;
      if (destructive.has(id)) button.classList.add("is-danger");
      button.append(tableMenuIcon(doc, id));
      if (!group.icons) {
        const text = doc.createElement("span");
        text.textContent = caption ?? name;
        button.append(text);
      }
      if (id === "format") button.setAttribute("aria-haspopup", "menu");
      if (id === "format" || id === "recalc") {
        const suffix = doc.createElement("small");
        suffix.textContent = id === "format" ? "›" : "F9";
        button.append(suffix);
      }
      button.onpointerenter = () => { hint.textContent = button.title; };
      button.onfocus = () => {
        if (button.matches(":focus-visible")) hint.textContent = button.title;
      };
      button.onmousedown = event => event.preventDefault();
      button.onclick = event => { event.preventDefault(); choose(id, event); };
      row.append(button);
    }
    menu.append(row);
  }
  if (hasIconsOnly) {
    const guide = label("矢印キーで選択　Enterで実行　Escで閉じる");
    hint.textContent = guide;
    menu.onpointerleave = () => {
      hint.textContent = menu.querySelector<HTMLButtonElement>("button:focus-visible")?.title ?? guide;
    };
    menu.append(hint);
  }
  menu.onkeydown = event => {
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    } else if (event.target instanceof HTMLButtonElement && /^(Arrow(Left|Right|Up|Down)|Home|End)$/.test(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      navigate(menu, event.target, event.key)?.focus();
    }
  };
  return menu;
}

export function focusMenu(menu: HTMLElement) {
  menu.querySelector<HTMLButtonElement>("button:enabled")?.focus({ preventScroll: true });
}
