import {
  ArrowDown,
  ArrowDownNarrowWide,
  ArrowDownWideNarrow,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Box,
  ChevronDown,
  ChevronRight,
  ChevronsDown,
  ChevronsUp,
  ClipboardPaste,
  Copy,
  CopyPlus,
  File,
  FileCode,
  FilePlus,
  FileText,
  FileType,
  Film,
  FoldVertical,
  Folder,
  FolderMinus,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  Image,
  Link,
  Link2,
  LocateFixed,
  PanelBottom,
  Pencil,
  Scissors,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useLayoutEffect, useRef, type ReactNode, type ButtonHTMLAttributes } from "react";
import { t } from "../../../i18n";
import type { WorkspaceKind } from "../../../contracts/generated";

const icons = {
  folder: Folder,
  opened: FolderOpen,
  back: ArrowLeft,
  forward: ArrowRight,
  up: ArrowUp,
  downRoot: ArrowDown,
  levelOpen: ChevronsDown,
  levelClose: ChevronsUp,
  collapseAll: FoldVertical,
  followDocument: LocateFixed,
  preview: PanelBottom,
  newFile: FilePlus,
  newFolder: FolderPlus,
  close: X,
  copy: Copy,
  cut: Scissors,
  paste: ClipboardPaste,
  rename: Pencil,
  remove: Trash2,
  removeRoot: FolderMinus,
  insert: Link,
  insertCopy: CopyPlus,
  show: FolderSearch,
  copyPath: Link2,
  search: Search,
  arrow: ChevronRight,
  down: ChevronDown,
  file: File,
  markdown: FileCode,
  text: FileText,
  image: Image,
  video: Film,
  model: Box,
  pdf: FileType,
  sort: ArrowDownWideNarrow,
  sortAscending: ArrowDownNarrowWide,
};
export type IconName = keyof typeof icons;
export function Icon({ name }: { name: IconName }) {
  const Glyph = icons[name];
  return <Glyph className="fw-icon" aria-hidden="true" />;
}

export function FileIcon({ kind, expanded }: { kind: WorkspaceKind; expanded?: boolean }) {
  return (
    <span className="fw-type" data-kind={kind}>
      <Icon
        name={kind === "directory" ? (expanded ? "opened" : "folder") : kind === "other" ? "file" : kind}
      />
    </span>
  );
}
export function Tool({
  icon,
  label,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      data-danger={icon === "close" || icon === "levelClose"}
      {...props}
    >
      <Icon name={icon} />
    </button>
  );
}

export type Prompt = {
  title: string;
  description?: string;
  choices?: readonly string[];
  accept?: string;
  danger?: boolean;
  resolve: (value: string | null) => void;
};

function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="fw-dialog"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="fw-dialog-inner">{children}</div>
    </dialog>
  );
}

export function PromptDialog({ prompt }: { prompt: Prompt }) {
  return (
    <Modal title={prompt.title} onClose={() => prompt.resolve(null)}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!prompt.choices) prompt.resolve("");
        }}
      >
        <h3>{prompt.title}</h3>
        {prompt.description && <p>{prompt.description}</p>}
        <div className="fw-actions">
          <button type="button" onClick={() => prompt.resolve(null)}>
            {t("キャンセル")}
          </button>
          {prompt.choices ? (
            prompt.choices.map((item, i) => (
              <button type="button" key={item} onClick={() => prompt.resolve(String(i))}>
                {item}
              </button>
            ))
          ) : (
            <button type="submit" className={prompt.danger ? "fw-danger" : "fw-primary"}>
              {prompt.accept ?? t("決定")}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
