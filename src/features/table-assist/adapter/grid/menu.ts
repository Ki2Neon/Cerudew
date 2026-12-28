import type { GridAction, GridTable } from "../../../../contracts/generated";
import { tableOperations, type TableMenuGroup } from "../tableMenu";
import { dialectLabel, label } from "./labels";
import type { Selection } from "./selection";

const numberFormats = [
  [["general", "標準"], ["text", "文字列"]],
  [["number", "数値"], ["group", "桁区切り"], ["percent", "百分率"]],
  [["yen", "円"], ["dollar", "ドル"], ["euro", "ユーロ"]],
  [["date", "日付"], ["time", "時刻"], ["datetime", "日時"]],
] as const;
export const decimalPlaces = (format: string) => /^(?:number|group|percent|yen|dollar|euro)$/.test(format);
export function formatItems(): TableMenuGroup[] {
  return numberFormats.map(row => ({
    items: row.map(([code, title]) => ({ id: `format-${code}` as const, title: label(title) })),
  }));
}
export function menuItems(table: GridTable, selection: Selection, undo: boolean, redo: boolean): TableMenuGroup[] {
  const [r, c] = selection.anchor;
  const [top, left, bottom, right] = selection.range;
  const head = table.rows[top][left];
  const mode = dialectLabel(table.mode);
  return [
    { icons: true, items: [{ id: "edit.undo", disabled: !undo }, { id: "edit.redo", disabled: !redo }] },
    { columns: 2, items: [
      { id: "copy", title: label("式を維持してコピー") }, { id: "formula", title: label("式として貼り付け") },
      { id: "values", title: label("値だけコピー") }, { id: "paste", title: label("値を貼り付け") },
    ] },
    ...tableOperations(r, c, table.rows.length, table.columns.length,
      top > 0 && (bottom > top || right > left),
      top > 0 && (!!head.owner || head.width > 1 || head.height > 1)),
    { columns: 2, items: [{ id: "format", title: label("書式") }, { id: "table.clear", caption: label("内容消去") }] },
    { separated: true, columns: 2, items: [
      { id: "fx", title: label("関数を挿入") }, { id: "pick", title: label("別表を参照") },
      { id: "recalc", title: label("再計算") }, { id: "dialect", title: mode.tooltip, caption: mode.current },
      { id: "name", title: label("表名") }, { id: "toggle", title: label("ソース表示") },
    ] },
  ];
}
export function actionFor(id: string, table: number, selection: Selection): GridAction | undefined {
  const rect = selection.range;
  const [r, c] = selection.anchor;
  const rows = id.includes("Row");
  const from = rows ? r : c;
  const axis = (op: string, to = from): GridAction => ({ kind: "axis", rows, table, op, from, to: Math.max(to, 0) });
  switch (id) {
    case "table.clear": return { kind: "clear", table, rects: selection.ranges };
    case "table.split": case "table.merge": return { kind: "merge", table, rect, split: id === "table.split" };
    case "table.addRowAbove": case "table.addColumnLeft": return axis("before");
    case "table.addRowBelow": case "table.addColumnRight": return axis("after");
    case "table.deleteRow": case "table.deleteColumn": return axis("delete");
    case "table.moveRowUp": case "table.moveColumnLeft": return axis("move", from - 1);
    case "table.moveRowDown": case "table.moveColumnRight": return axis("move", from + 1);
    case "table.alignLeft": case "table.alignRight": case "table.alignCenter":
      return { kind: "align", table, rect, alignment: id.slice("table.align".length).toLowerCase() };
  }
}
