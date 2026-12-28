// Menu controls live in CodeMirror widgets and body portals outside React.
// Each command uses a static, inheritable 24-unit outline.
const copy = "M8 8h12v13H8zM15 5V3H3v13h2";
const paste = "M9 5H5v16h14V5h-4M9 3h6v4H9z";
const fx = "M11 18l2-6q.5-2 3-1M10 14h5M15 16l3 3m0-3-3 3";
const value = "M11 14l2-2v6m-2 0h4M16 13q2-2 2 0l-2 5h2";
const calendar = "M3 5h18v16H3zM3 10h18M8 3v4m8-4v4";
const paths = {
  "edit.undo": "M9 5L3 11l6 6M4 11h10a6 6 0 0 1 6 6v2",
  "edit.redo": "M15 5l6 6-6 6m5-6H10a6 6 0 0 0-6 6v2",
  "table.insert": "M21 11V4H3v16h8M3 9h18M9 9v11m8-7v8m-4-4h8",
  "table.addRowAbove": "M3 14h18v6H3zM12 3v8M8 7h8",
  "table.addRowBelow": "M3 4h18v6H3zM12 13v8m-4-4h8",
  "table.addColumnLeft": "M14 3h6v18h-6zM3 12h8m-4-4v8",
  "table.addColumnRight": "M4 3h6v18H4zM13 12h8m-4-4v8",
  "table.moveRowUp": "M3 15h18v5H3zM12 12V3M8 7l4-4 4 4",
  "table.moveRowDown": "M3 4h18v5H3zM12 12v9m-4-4 4 4 4-4",
  "table.moveColumnLeft": "M15 3h5v18h-5zM12 12H3m4-4-4 4 4 4",
  "table.moveColumnRight": "M4 3h5v18H4zM12 12h9m-4-4 4 4-4 4",
  "table.deleteRow": "M3 14h18v6H3zM9 4l6 6m0-6-6 6",
  "table.deleteColumn": "M4 3h6v18H4zM14 9l6 6m0-6-6 6",
  "table.alignLeft": "M3 5h18M3 10h11M3 15h18M3 20h9",
  "table.alignCenter": "M3 5h18M7 10h10M3 15h18M8 20h8",
  "table.alignRight": "M3 5h18M10 10h11M3 15h18M12 20h9",
  "table.merge": "M10 4H3v4m0 8v4h7m4-16h7v4m0 8v4h-7M2 12h7m-3-3 3 3-3 3m16-3h-7m3-3-3 3 3 3",
  "table.split": "M9 4H3v4m0 8v4h6m6-16h6v4m0 8v4h-6M12 4v16M9 12H2m3-3-3 3 3 3m10-3h7m-3-3 3 3-3 3",
  "table.clear": "M3 14 14 3l7 7-10 10H8zM8 9l7 7m-5 4h11",
  copy: copy + fx, values: copy + value, paste: paste + value, formula: paste + fx,
  fx: "M3 20q5 2 6-4l2-10q1-5 6-3M5 10h10m-2 3 8 8m0-8-8 8",
  pick: "M21 9V4H3v16h6M3 9h18M9 9v11M13 16l4-4a3 3 0 0 1 4 4l-2 2m-3-3-4 4a3 3 0 0 0 4 4l1-1",
  recalc: "M20 10a8 8 0 0 0-14-4L3 9m0-6v6h6M4 14a8 8 0 0 0 14 4l3-3m0 6v-6h-6",
  format: "M4 4h16v6H4zM16 10v3H9v4m-2 0h4v5H7z",
  name: "M3 4h13v16H3zM7 9h5m-5 5h3m9-10h3m-1.5 0v16M19 20h3",
  dialect: "M3 8h17l-4-4m5 12H4l4 4",
  toggle: "M8 6 2 12l6 6m8-12 6 6-6 6M14 3l-4 18",
  image: "M21 12V3H3v18h9M3 16l5-5 4 4 5-5m-5 11 7-7 2 2-7 7h-2z",
  "format-general": "M3 4h18v16H3zM3 10h18M10 10v10",
  "format-number": "M10 3 6 21m12-18-4 18M4 9h17M3 15h17",
  "format-group": "M3 9l3-3v12M10 18l-1 3M15 8a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z",
  "format-percent": "M5 19 19 5M4 7a3 3 0 1 0 6 0 3 3 0 1 0-6 0m10 10a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
  "format-yen": "M5 4l7 9 7-9M12 13v8M6 12h12M6 16h12",
  "format-dollar": "M12 2v20M18 6C8 0 3 11 12 12s4 12-6 6",
  "format-euro": "M19 5C5-5 1 28 19 19M4 10h12M4 14h10",
  "format-date": calendar + "M8 15h3",
  "format-time": "M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M12 7v5l3 2",
  "format-datetime": "M21 10V5H3v15h7M3 10h18M8 3v4m8-4v4m-4 10a5 5 0 1 0 10 0 5 5 0 1 0-10 0M17 14v3l2 1",
  "format-text": "M5 7V4h14v3M12 4v16M8 20h8",
} as const;

export type TableMenuId = keyof typeof paths;
export function tableMenuIcon(doc: Document, id: TableMenuId) {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(namespace, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.75");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("stroke-linecap", "round");
  const path = doc.createElementNS(namespace, "path");
  path.setAttribute("d", paths[id]);
  svg.append(path);
  return svg;
}
