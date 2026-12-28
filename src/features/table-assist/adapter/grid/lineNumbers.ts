import { RangeSet } from "@codemirror/state";
import { GutterMarker, lineNumberMarkers, lineNumberWidgetMarker, type EditorView } from "@codemirror/view";
import { gridState } from "./state";
import { TableWidget, el } from "./widget";

/** The gutter owns the horizontal position. Visible row headers supply the
 * vertical positions, including merged rows and virtualized scroll windows. */
class TableNumbers extends GutterMarker {
  constructor(readonly id: number) { super(); }
  eq(other: TableNumbers) { return other.id === this.id; }
  toDOM(view: EditorView) {
    const host = el("span", "kg-line-numbers");
    host.dataset.tableId = String(this.id);
    measureGridLines(view);
    return host;
  }
}

export const gridLineNumbers = [
  lineNumberWidgetMarker.of((_view, widget) => widget instanceof TableWidget ? new TableNumbers(widget.id) : null),
  // Tables touching the document edges are inline replacements on a real
  // CodeMirror line, so replace that line's single number as well.
  lineNumberMarkers.compute([gridState, "doc"], state => RangeSet.of(
    state.field(gridState).entries.flatMap(({ id, inline, data }) =>
      inline && (!data.metaFrom || data.to === state.doc.length) ? [new TableNumbers(id).range(data.metaFrom)] : []),
  )),
];

export function measureGridLines(view: EditorView) {
  view.requestMeasure({
    key: measureGridLines,
    read: () => {
      const entries = view.state.field(gridState).entries;
      const updates: { host: HTMLElement; rows: [number, number][] }[] = [];
      for (const host of view.dom.querySelectorAll<HTMLElement>(".cm-lineNumbers .kg-line-numbers")) {
        const id = Number(host.dataset.tableId);
        const entry = entries.find(e => e.id === id);
        const scroll = view.contentDOM.querySelector<HTMLElement>('.kg-block[data-grid="' + id + '"] .kg-scroll');
        if (!entry || !scroll) continue;
        const origin = host.getBoundingClientRect().top;
        const bounds = scroll.getBoundingClientRect();
        const top = scroll.querySelector("thead th")?.getBoundingClientRect().bottom ?? bounds.top;
        const bottom = bounds.top + scroll.clientHeight * view.scaleY;
        const rows: [number, number][] = [];
        for (const index of scroll.querySelectorAll<HTMLElement>('th[scope="row"]')) {
          const rect = index.getBoundingClientRect();
          const center = (rect.top + rect.bottom) / 2;
          if (center < top || center > bottom) continue;
          const cell = entry.data.rows[Number(index.dataset.row)]?.[0];
          if (cell) rows.push([view.state.doc.lineAt(entry.shift + cell.from).number, (center - origin) / view.scaleY]);
        }
        updates.push({ host, rows });
      }
      return updates;
    },
    write: updates => {
      for (const { host, rows } of updates) {
        while (host.childElementCount > rows.length) host.lastElementChild!.remove();
        rows.forEach(([line, y], i) => {
          let node = host.children[i] as HTMLElement | undefined;
          if (!node) { node = el("span"); host.append(node); }
          if (node.textContent !== String(line)) node.textContent = String(line);
          if (node.style.top !== y + "px") node.style.top = y + "px";
        });
      }
    },
  });
}
