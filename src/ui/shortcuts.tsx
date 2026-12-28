import {
  createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode,
} from "react";
import { t, useUiLanguage } from "../i18n";
import { commandLabel, COMMANDS, resolveShortcuts, shortcutMatch, shortcutStroke, type ShortcutOverrides } from "../domain/shortcuts";
import { ShortcutDialog, shortcutText } from "./components/ShortcutDialog";
import "./components/shortcuts.css";

type Handler = () => unknown;
type Handlers = Readonly<Record<string, Handler>>;
type Registration = { handlers: Handlers; available?: (id: string) => boolean };
type Binding = { id: string; scope: string; name: string; second?: string };
type Prefix = { stroke: string; choices: readonly Binding[] };

type ShortcutContextValue = {
  standaloneEditor: boolean;
  register: (entry: Registration) => () => void;
  run: (id: string) => boolean;
  label: (id: string) => string;
  openSettings: () => void;
};

const shortcutContext = createContext<ShortcutContextValue | null>(null);
export const MenuExpandedContext = createContext(false);
const defaults = resolveShortcuts({});
const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/u.test(navigator.platform);
const display = (values: ShortcutOverrides, id: string) =>
  values[id]?.map(sequence => shortcutText(sequence, mac)).join(" / ") ?? "";
const standalone: ShortcutContextValue = {
  standaloneEditor: true,
  register: () => () => {}, run: () => false, label: id => display(defaults, id), openSettings: () => {},
};

export function useShortcuts() {
  return useContext(shortcutContext) ?? standalone;
}

/** Register commands only while their owner is mounted and available. */
export function useShortcutCommands(handlers: Handlers, enabled = true, available?: (id: string) => boolean) {
  const { register } = useShortcuts();
  useLayoutEffect(() => {
    if (enabled) return register({ handlers, available });
  }, [handlers, enabled, available, register]);
}

/** Also support standalone editor hosts without the app's preference provider. */
export function EditorShortcutBoundary({ children }: { children: ReactNode }) {
  return useContext(shortcutContext) ? children : <ShortcutProvider standaloneEditor>{children}</ShortcutProvider>;
}

type ShortcutProviderProps = {
  readonly children: ReactNode;
  readonly overrides?: ShortcutOverrides;
  readonly onChange?: (overrides: ShortcutOverrides) => unknown;
  readonly subwindow?: boolean;
  readonly enabled?: boolean;
  readonly standaloneEditor?: boolean;
};

function consume(event: KeyboardEvent) {
  event.preventDefault();
  event.stopPropagation();
}

export function ShortcutProvider({
  children, overrides, onChange, subwindow = false, enabled = true, standaloneEditor = false,
}: ShortcutProviderProps) {
  const language = useUiLanguage();
  const registrations = useRef(new Set<Registration>());
  const register = useCallback((entry: Registration) => {
    registrations.current.add(entry);
    return () => { registrations.current.delete(entry); };
  }, []);
  const [dialog, setDialog] = useState(false);
  const [prefix, setPrefix] = useState<Prefix | null>(null);
  const openSettings = useCallback(() => setDialog(true), []);
  const handlerFor = useCallback((id: string) => {
    if (id === "help.shortcuts" && onChange) return openSettings;
    for (const entry of registrations.current) {
      if (entry.handlers[id] && entry.available?.(id) !== false) return entry.handlers[id];
    }
  }, [onChange, openSettings]);
  const run = useCallback((id: string) => {
    const handler = handlerFor(id);
    return handler !== undefined && handler() !== false;
  }, [handlerFor]);
  const resolved = useMemo(() => overrides ? resolveShortcuts(overrides) : defaults, [overrides]);
  const context = useMemo(() => ({
    register, run, label: (id: string) => display(resolved, id), openSettings, standaloneEditor,
  }), [register, run, resolved, openSettings, standaloneEditor]);
  const bindings = useMemo(() => {
    const map = new Map<string, Binding[]>();
    for (const command of COMMANDS) {
      const { id, scope } = command;
      if (scope !== "preview" && subwindow !== (scope === "subwindow")) continue;
      for (const sequence of resolved[id] ?? []) {
        const [first, second] = shortcutMatch(sequence, mac).split(" ");
        const entries = map.get(first) ?? [];
        entries.push({ id, scope, name: commandLabel(command, language), second });
        map.set(first, entries);
      }
    }
    return map;
  }, [resolved, subwindow, language]);

  useLayoutEffect(() => {
    setPrefix(null);
    if (!enabled || dialog) return;
    let chord: Prefix | null = null;
    let timer: number | undefined;
    let composing = false;
    const cancel = () => {
      clearTimeout(timer);
      if (chord) setPrefix(null);
      chord = null;
    };
    const beginComposition = () => { composing = true; cancel(); };
    const endComposition = () => { composing = false; };
    const blur = () => { endComposition(); cancel(); };
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || composing || event.isComposing || event.keyCode === 229
          || (event.getModifierState("AltGraph") && event.key.length === 1)) return;
      if (event.key === "Escape") {
        if (document.querySelector(".image-editor:modal")) { cancel(); return; }
        if (chord) { cancel(); consume(event); }
        return;
      }
      const stroke = shortcutStroke(event, mac);
      if (!stroke) return;
      const key = shortcutMatch(stroke, mac);
      const candidates = chord ? chord.choices : bindings.get(key);
      if (!candidates) return;
      const target = event.target instanceof Element ? event.target : document.activeElement;
      if (target?.closest(".side-menu-editor, .fw-menu")) { cancel(); return; }
      const grid = target?.closest(".kg-table");
      const input = !grid && target?.closest("input, textarea, select, [contenteditable]:not(.cm-content)");
      const sidebar = document.querySelector(".editor-shell__sidebar[aria-modal=true]");
      const blocked = document.querySelector("[aria-modal=true]:not(.editor-shell__sidebar), dialog:modal");
      // A native image dialog owns its own key scope. A nested confirmation
      // must never let a shortcut reach the editor or the document below it.
      const imageEditor = target?.closest(".image-editor:modal") && !document.querySelector(".ie-confirm:modal");
      const lightbox = !!document.querySelector(".fw-lightbox");
      if (blocked && !imageEditor && !(lightbox && blocked.matches(".fw-lightbox"))) { cancel(); return; }
      const editor = !sidebar && (target?.closest(".cm-content, .cerudew-tools")
        || target === document.body || target === document.documentElement);
      const active = candidates.filter(binding => {
        if (imageEditor) {
          const save = ["image.save", "image.saveAs"].includes(binding.id) && (event.ctrlKey || event.metaKey);
          return binding.scope === "image" && (!input || save) && !!handlerFor(binding.id);
        }
        if (binding.scope === "image" || (lightbox && binding.id !== "image.open")) return false;
        if (grid && (event.key === "F2" || event.key === "F9" || binding.scope === "cerudew")) return false;
        const search = target?.closest(".cm-search") && ["edit.find", "edit.replace"].includes(binding.id);
        const gridSave = input && input.matches(".kg-input") && ["file.save", "file.saveAs"].includes(binding.id);
        if (input && !search && !gridSave && !(sidebar && binding.id === "view.menu")) return false;
        if (["editor", "cerudew", "table"].includes(binding.scope) && !editor) return false;
        return !!handlerFor(binding.id);
      });
      if (chord) {
        consume(event);
        if (event.repeat) return;
        const match = active.find(entry => entry.second === key);
        cancel();
        if (match) run(match.id);
        return;
      }
      const direct = active.find(entry => !entry.second);
      if (direct) {
        if (event.repeat && !["table", "subwindow"].includes(direct.scope)) { consume(event); return; }
        if (run(direct.id)) consume(event);
      } else if (active.length) {
        consume(event);
        chord = { stroke, choices: active };
        setPrefix(chord);
        timer = window.setTimeout(cancel, 3000);
      }
    };
    // Bubble Escape after CodeMirror, overlays and the active menu panel.
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing && !composing
          && !document.querySelector("[aria-modal=true]:not(.editor-shell__sidebar), dialog:modal")) run("view.dismiss");
    };
    // File-tree editing and search have first refusal (F2, Ctrl+F, etc.).
    // Dispatch unhandled shortcuts after React, before the browser guard,
    // without maintaining a second list of pane-local shortcuts.
    const inWorkspace = (event: KeyboardEvent) =>
      event.target instanceof Element && event.target.closest("[data-file-workspace]");
    const capture = (event: KeyboardEvent) => { if (!inWorkspace(event)) keydown(event); };
    const afterWorkspace = (event: KeyboardEvent) => { if (inWorkspace(event)) keydown(event); };
    window.addEventListener("keydown", capture, true);
    document.addEventListener("keydown", afterWorkspace);
    window.addEventListener("keydown", escape);
    window.addEventListener("pointerdown", cancel, true);
    window.addEventListener("blur", blur, true);
    window.addEventListener("compositionstart", beginComposition, true);
    window.addEventListener("compositionend", endComposition, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", capture, true);
      document.removeEventListener("keydown", afterWorkspace);
      window.removeEventListener("keydown", escape);
      window.removeEventListener("pointerdown", cancel, true);
      window.removeEventListener("blur", blur, true);
      window.removeEventListener("compositionstart", beginComposition, true);
      window.removeEventListener("compositionend", endComposition, true);
    };
  }, [bindings, enabled, dialog, handlerFor, run]);

  return <shortcutContext.Provider value={context}>
    {children}
    {prefix && <div role="status" className="shortcut-prefix">
      <header><kbd>{shortcutText(prefix.stroke, mac)}</kbd> {t("次のキーを入力")} <span>{t("Esc でキャンセル")}</span></header>
      <div>{prefix.choices.map(item => <span key={item.second}>
        <kbd>{shortcutText(item.second!, mac)}</kbd> {item.name}
      </span>)}</div>
    </div>}
    {dialog && <ShortcutDialog mac={mac} overrides={overrides ?? {}} onChange={onChange} close={() => setDialog(false)} />}
  </shortcutContext.Provider>;
}
