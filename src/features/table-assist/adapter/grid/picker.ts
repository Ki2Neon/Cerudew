import type { GridFile } from "../../../../contracts/generated";
import { type Point, type Rect, contains, rectangle, reference } from "./api";
import { label, warning } from "./labels";
import { Panels } from "./panels";
import { cellPoint } from "./selection";
import type { GridSession } from "./session";
import { el, button } from "./widget";

export type Picked = { file?: string; table: number; name: string; rect: Rect };
export interface LinkedTables {
  list(): Promise<string[]>;
  folder?(): Promise<void>;
  read(path: string): Promise<GridFile>;
  name(file: GridFile, table: number): Promise<GridFile | null>;
}

export async function pickRange(panels: Panels, session: GridSession, links?: LinkedTables): Promise<Picked | null> {
  const dialog = panels.dialog(label("別表を参照"));
  dialog.classList.add("kg-picker");
  const files = el("select"), tables = el("select");
  files.setAttribute("aria-label", label("ファイル"));
  tables.setAttribute("aria-label", label("表名"));
  const folder = button("folder", label("フォルダーを選択"));
  const visible = el("div", "kg-scroll");
  const status = el("div", "kg-status");
  const cancel = button("cancel", label("キャンセル"));
  const accept = button("pick", label("入力を確定"));
  accept.classList.add("kg-primary");
  const footer = el("footer");
  footer.append(cancel, accept);
  dialog.append(files);
  if (links?.folder) dialog.append(folder);
  dialog.append(tables, visible, status, footer);

  const current: GridFile = {
    path: "", version: "",
    tables: session.entries.map(({ data }) => ({
      name: data.name, named: data.named, stale: false, rows: data.rows.map(row => row.map(c => c.text)),
    })),
  };
  let file = current;
  let result: Picked | null = null;
  let start: Point | null = null, rect: Rect = [0, 0, 0, 0];
  const showRange = () => {
    const t = file.tables[tables.selectedIndex];
    if (!t) return;
    status.textContent = reference(file.path || undefined, t.name, rect);
    for (const cell of visible.querySelectorAll<HTMLElement>("[data-row]")) {
      cell.setAttribute("aria-selected", String(contains(rect, ...cellPoint(cell))));
    }
  };
  const showTable = () => {
    visible.replaceChildren();
    const t = file.tables[tables.selectedIndex];
    accept.disabled = !t;
    start = null;
    rect = [0, 0, 0, 0];
    status.textContent = "";
    if (!t) return;
    const table = el("table", "kg-table");
    table.setAttribute("aria-label", t.name);
    const head = table.createTHead().insertRow();
    head.append(el("th", "kg-index"));
    const cols = t.rows[0]?.length ?? 0;
    for (let i = 0; i < cols; i++) head.append(el("th", "kg-index", reference(undefined, undefined, [0, i, 0, i]).slice(0, -1)));
    const body = table.createTBody();
    // Draw in pages to avoid mounting an entire linked document on selection.
    let drawn = 0;
    const more = () => {
      const end = Math.min(t.rows.length, drawn + Math.max(12, Math.floor(4000 / Math.max(cols, 1))));
      for (; drawn < end; drawn++) {
        const row = body.insertRow();
        row.append(el("th", "kg-index", String(drawn + 1)));
        for (let c = 0; c < cols; c++) {
          const cell = el("td", "kg-cell", t.rows[drawn][c]);
          cell.dataset.row = String(drawn);
          cell.dataset.col = String(c);
          row.append(cell);
        }
      }
      showRange();
    };
    visible.append(table);
    visible.onscroll = () => { if (visible.scrollHeight - visible.scrollTop - visible.clientHeight < 200 && drawn < t.rows.length) more(); };
    more();
  };
  const showFile = async () => {
    const path = files.value;
    accept.disabled = true;
    visible.replaceChildren();
    tables.replaceChildren();
    try {
      const data = path && links ? await links.read(path) : current;
      if (path !== files.value) return;
      file = data;
      file.tables.forEach((t, i) => tables.add(new Option(t.name, String(i))));
      showTable();
    } catch (err) { status.textContent = warning(err); }
  };
  const list = async () => {
    files.replaceChildren(new Option(label("この文書"), ""));
    void showFile();
    if (links) {
      try { for (const path of await links.list()) files.add(new Option(path, path)); }
      catch (err) { status.textContent = warning(err); }
    }
  };
  files.onchange = () => void showFile();
  tables.onchange = showTable;
  folder.onclick = async () => {
    try { await links?.folder?.(); await list(); }
    catch (err) { status.textContent = warning(err); }
  };
  visible.onpointerdown = e => {
    if (!(e.target instanceof HTMLElement) || !e.target.matches("[data-row]")) return;
    e.preventDefault();
    start = cellPoint(e.target);
    rect = rectangle(start, start);
    showRange();
  };
  visible.onpointermove = e => {
    if (!start || !e.buttons || !(e.target instanceof HTMLElement) || !e.target.matches("[data-row]")) return;
    rect = rectangle(start, cellPoint(e.target));
    showRange();
  };
  visible.onpointerup = () => { start = null; };
  cancel.onclick = () => dialog.close();
  accept.onclick = () => {
    const table = tables.selectedIndex;
    if (file.tables[table]) {
      result = { table, file: file.path || undefined, name: file.tables[table].name, rect };
      dialog.close("pick");
    }
  };
  void list();
  if (!await panels.show(dialog)) return null;
  const picked = result as Picked | null;
  if (picked?.file && !file.tables[picked.table].named && links) {
    const saved = await links.name(file, picked.table);
    if (!saved) return null;
    picked.name = saved.tables[picked.table].name;
  }
  return picked;
}
