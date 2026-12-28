import { workspaceError } from "./workspaceError";
import { useEffect, useRef, useState } from "react";
import type {
  FileNode,
  FileSearchMode,
  FileWorkspaceSnapshot,
  WorkspaceMatch,
} from "../../../contracts/generated";
import { type WorkspaceGateway, nextWorkspaceRequest } from "../../../adapters/tauri/tauriFileWorkspace";
import { t } from "../../../i18n";
import { FileIcon } from "./Controls";
import { useWorkspaceRows } from "./useWorkspaceRows";
import { same } from "./FileTree";

type Props = {
  query: string;
  view: FileWorkspaceSnapshot;
  gateway: WorkspaceGateway;
  refresh: number;
  pick: (hit: WorkspaceMatch, open: boolean) => void;
};
const HEIGHT = 60;

export function FileSearch({ query, view, gateway, refresh, pick }: Props) {
  const [mode, setMode] = useState<FileSearchMode>("all");
  const [scope, setScope] = useState<FileNode | null>(null);
  const [rows, setRows] = useState<WorkspaceMatch[]>([]);
  const [running, setRunning] = useState(true);
  const [skipped, setSkipped] = useState(0);
  const [error, setError] = useState("");
  const [start, setStart] = useState(0);
  const [total, setTotal] = useState(0);
  const generationRef = useRef(0);
  const requested = useRef(0);
  const list = useRef<HTMLDivElement>(null);
  const current = view.focus?.folder;
  useEffect(() => {
    let active = true;
    const generation = nextWorkspaceRequest();
    generationRef.current = generation;
    requested.current = 0;
    setRows([]);
    setRunning(true);
    setSkipped(0);
    setStart(0);
    setTotal(0);
    setError("");
    list.current?.scrollTo(0, 0);
    const remove = gateway.listen((patch) => {
      if (!active || patch.kind !== "search" || patch.generation !== generation) return;
      setTotal((previous) => Math.max(patch.total, previous));
      if (requested.current === patch.start) {
        setRows(patch.rows);
        setStart(patch.start);
      }
      if (patch.done) {
        setRunning(false);
        setSkipped(patch.skipped);
      }
    });
    const timeout = window.setTimeout(() => {
      void remove
        .then(() => (active ? gateway.search(generation, query, mode, scope) : undefined))
        .catch((e) => {
          if (active) {
            setRunning(false);
            setError(workspaceError(e));
          }
        });
    }, 185);
    return () => {
      active = false;
      window.clearTimeout(timeout);
      void remove.then((stop) => stop()).catch(() => {});
      void gateway.search(nextWorkspaceRequest(), "", mode, null).catch(() => {});
    };
  }, [query, mode, scope, gateway, refresh]);
  const { items, height, next } = useWorkspaceRows(list, total, start, rows, HEIGHT, 6);
  useEffect(() => {
    if (next === requested.current) return;
    requested.current = next;
    const generation = generationRef.current;
    void gateway.searchRange(generation, next).catch((e) => {
      if (generation === generationRef.current && requested.current === next) {
        setError(workspaceError(e));
        requested.current = start;
      }
    });
  }, [gateway, next, start]);
  return (
    <div className="fw-results">
      <div className="fw-bar fw-filters">
        {(["all", "name", "body"] as const).map((value) => (
          <button type="button" key={value} aria-pressed={mode === value} onClick={() => setMode(value)}>
            {value === "all" ? t("すべて") : value === "name" ? t("名前") : t("本文")}
          </button>
        ))}
        <select
          aria-label={t("検索範囲")}
          value={scope ? JSON.stringify(scope) : ""}
          onChange={(e) => setScope(e.target.value ? (JSON.parse(e.target.value) as FileNode) : null)}
        >
          <option value="">{t("全ルート")}</option>
          {view.roots.map((root) => (
            <option key={root.id} value={JSON.stringify({ rootId: root.id, relativePath: "" })}>
              {root.label}
            </option>
          ))}
          {scope?.relativePath && !same(scope, current) && (
            <option value={JSON.stringify(scope)}>{scope.relativePath}</option>
          )}
          {current?.relativePath && <option value={JSON.stringify(current)}>{current.relativePath}</option>}
        </select>
      </div>
      <div className="fw-result-count" role="status">
        {error || (running ? t("検索中…") + " " : "") + total + " " + t("件")}
        {skipped > 0 && " · " + t("読込不可") + " " + skipped}
      </div>
      <div className="fw-hit-list" ref={list}>
        <div className="fw-scroll" style={{ height }}>
          {items.map(({ row: hit, index, top }) => {
            const path = hit.rootLabel + " / " + hit.node.relativePath;
            return (
              <button
                className="fw-hit"
                type="button"
                key={index}
                title={path}
                style={{ top, height: HEIGHT }}
                aria-pressed={same(view.focus?.node, hit.node)}
                onClick={() => pick(hit, false)}
                onDoubleClick={() => pick(hit, true)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    pick(hit, true);
                  }
                }}
              >
                <FileIcon kind={hit.kind} />
                <strong>{hit.name}</strong>
                <small>{hit.page ? "p. " + hit.page : hit.line ? "L" + hit.line : ""}</small>
                <span className="fw-result-path">
                  {hit.rootLabel}
                  {hit.occurrences > 1 ? " · " + hit.occurrences + " " + t("件") : ""}
                </span>
                <span>{hit.excerpt || path}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
