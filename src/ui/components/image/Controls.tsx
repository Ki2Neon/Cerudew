import { palette } from "../palette";
import { PropertyPopup } from "./PropertyPopup";
import { createContext, useContext, useRef, useState, type ButtonHTMLAttributes } from "react";
import type { LucideIcon } from "lucide-react";
import { t } from "../../../i18n";
import { useShortcuts } from "../../shortcuts";
import { rgb } from "./tools";

export function Button({ icon: Icon, label, show, command, badge, ...props }:
  ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string; show?: boolean; command?: string; badge?: boolean }) {
  const shortcuts = useShortcuts();
  const key = command && shortcuts.label(command);
  return <button type="button" title={key ? t(label) + " (" + key + ")" : t(label)} aria-label={t(label)} {...props}>
    <Icon size={17} strokeWidth={1.8} aria-hidden />{show && <span>{t(label)}</span>}
    {badge && key && <kbd aria-hidden>{key}</kbd>}
  </button>;
}

type NumberProps = {
  label: string; value: number; min?: number; max?: number; step?: number;
  onCommit: (value: number) => void; suffix?: string;
};

export function NumberField({ label, value, min, max, step = 1, onCommit, suffix }: NumberProps) {
  const [input, setInput] = useState<string | null>(null);
  return <label className="ie-number">
    <span>{t(label)}{suffix}</span>
    <input type="number" aria-label={t(label)} min={min === undefined ? undefined : Math.floor(min)}
      data-min={min} max={max} step={step} value={input ?? +value.toFixed(2)}
      onChange={event => setInput(event.currentTarget.value)}
      onKeyDown={event => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          const current = event.currentTarget.valueAsNumber;
          if (!Number.isFinite(current)) return;
          event.preventDefault();
          const next = current + (event.key === "ArrowUp" ? step : -step);
          setInput(String(Math.min(max ?? Infinity, Math.max(min ?? -Infinity, +next.toFixed(6)))));
        }
      }}
      onBlur={event => {
        setInput(null);
        const next = event.currentTarget.valueAsNumber;
        if (!input || !Number.isFinite(next)) return;
        const valid = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, next));
        if (valid !== value) onCommit(valid);
      }} />
  </label>;
}

// During a pointer gesture the range owns only its tentative value.
// Release, keyboard change or blur produces a single history transaction.
export function Slider({ label, value, min, max, step = 1, onCommit, preview, reset, suffix }: NumberProps & {
  preview?: (value: number) => void; reset?: number;
}) {
  const [input, setInput] = useState<number | null>(null);
  const dragging = useRef(false);
  const latest = useRef<number | null>(null);
  function finish() {
    dragging.current = false;
    const next = latest.current;
    latest.current = null;
    setInput(null);
    if (next !== null) onCommit(next);
  }
  return <div className="ie-slider">
    <div className="ie-row">
      <span>{t(label)}</span>
      {reset !== undefined && <button type="button" className="ie-value" disabled={input === null && value === reset}
        aria-label={t(label) + " " + t("リセット")} title={t("リセット")}
        onClick={() => onCommit(reset)}>{+(input ?? value).toFixed(2)}{suffix}</button>}
      {reset === undefined && <output>{+(input ?? value).toFixed(2)}{suffix}</output>}
    </div>
    <input type="range" aria-label={t(label)} min={min} max={max} step={step} value={input ?? value}
      onPointerDown={e => { dragging.current = true; e.currentTarget.setPointerCapture(e.pointerId); }}
      onChange={e => {
        const next = e.currentTarget.valueAsNumber;
        latest.current = next;
        setInput(next);
        if (dragging.current) preview?.(next);
        else finish();
      }}
      onLostPointerCapture={finish} onBlur={finish} />
  </div>;
}

export const ColorHistory = createContext<readonly number[]>([]);

export function ColorField({ label, color, onChange, optional, initial = 0xffffff }: {
  label: string; color: number | null; optional?: boolean; initial?: number; onChange: (n: number | null) => void;
}) {
  // Native color pickers send many input events but only one change event.
  const [draft, setDraft] = useState<string | null>(null);
  const picker = (node: HTMLInputElement | null) => {
    if (!node) return;
    const commit = () => { setDraft(null); onChange(parseInt(node.value.slice(1), 16)); };
    node.addEventListener("change", commit);
    return () => node.removeEventListener("change", commit);
  };
  const recent = useContext(ColorHistory);
  const swatches = (colors: readonly string[], close: () => void) =>
    <div className="ie-swatches">{colors.map(hex => <button key={hex} type="button" aria-label={hex}
      aria-pressed={color !== null && rgb(color) === hex} style={{ backgroundColor: hex }} title={hex}
      onClick={() => { onChange(parseInt(hex.slice(1), 16)); close(); }} />)}</div>;
  return <PropertyPopup label={label} className="ie-color" trigger={<>
    <span className="ie-swatch" style={{ backgroundColor: color === null ? undefined : rgb(color) }} />
    <span>{t(label)}</span>
  </>}>{close => <>
    <div className="ie-row">
      <strong>{t(label)}</strong>
      {optional && <button type="button" aria-pressed={color === null} onClick={() => { onChange(null); close(); }}>
        {t("なし")}</button>}
    </div>
    {!!recent.length && <><span>{t("最近使った色")}</span>{swatches(recent.map(rgb), close)}</>}
    <span>{t("標準色")}</span>
    {swatches(palette, close)}
    <label className="ie-row">{t("その他の色")}
      <input ref={picker} type="color" value={draft ?? rgb(color ?? initial)}
        aria-label={t(label)} onChange={e => setDraft(e.target.value)} onBlur={() => setDraft(null)} />
    </label>
  </>}</PropertyPopup>;
}
