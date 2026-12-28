import { useLayoutEffect, useRef, useState, useSyncExternalStore, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import type { InlineColorEditing } from "../../adapters/editor/codeMirrorColorEdit";
import type { ColorIntent, ColorView } from "../../domain/editorColor";
import { t, useUiLanguage } from "../../i18n";
import "./inlineColorPicker.css";

const formats = [
  ["hex", "HEX"], ["rgb", "RGB"], ["rgba", "RGBA"], ["hsl", "HSL"], ["hsla", "HSLA"],
  ["hwb", "HWB"], ["lab", "Lab"], ["lch", "LCH"], ["oklab", "OKLab"], ["oklch", "OKLCH"],
  ["srgb", "sRGB"], ["srgb-linear", "Linear sRGB"], ["display-p3", "Display P3"],
  ["a98-rgb", "Adobe RGB"], ["prophoto-rgb", "ProPhoto RGB"], ["rec2020", "Rec. 2020"],
  ["xyz", "XYZ"], ["xyz-d50", "XYZ D50"], ["xyz-d65", "XYZ D65"],
] as const;

export function InlineColorPicker({ editing, mobile }: { editing: InlineColorEditing; mobile: boolean }) {
  const snapshot = useSyncExternalStore(editing.subscribe, editing.getSnapshot);
  if (!snapshot) return null;
  return createPortal(<Picker editing={editing} mobile={mobile} {...snapshot} />, document.body);
}

type Draft = { field: string; text: string; invalid: boolean };
function Picker({ editing, mobile, before, color }: {
  editing: InlineColorEditing; mobile: boolean; before: string; color: ColorView;
}) {
  useUiLanguage();
  const ref = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<Draft>();
  useLayoutEffect(() => {
    const panel = ref.current!;
    const viewport = window.visualViewport;
    const place = () => {
      const rect = editing.anchor();
      if (!rect) { editing.close(); return; }
      const x = viewport?.offsetLeft ?? 0, y = viewport?.offsetTop ?? 0;
      const width = viewport?.width ?? window.innerWidth, height = viewport?.height ?? window.innerHeight;
      panel.style.maxWidth = Math.max(0, width - 16) + "px";
      panel.style.maxHeight = Math.max(0, height - 16) + "px";
      const left = Math.max(x + 8, Math.min(rect.left - 22, x + width - panel.offsetWidth - 8));
      const below = rect.bottom + 8;
      const top = below + panel.offsetHeight + 8 <= y + height ? below : rect.top - 8 - panel.offsetHeight;
      panel.style.left = left + "px";
      panel.style.top = Math.max(y + 8, Math.min(top, y + height - panel.offsetHeight - 8)) + "px";
    };
    const outside = (event: Event) => {
      if (event.target instanceof Node && !panel.contains(event.target)) editing.close();
    };
    place();
    panel.focus({ preventScroll: true });
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("focusin", outside, true);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    viewport?.addEventListener("resize", place);
    viewport?.addEventListener("scroll", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("focusin", outside, true);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      viewport?.removeEventListener("resize", place);
      viewport?.removeEventListener("scroll", place);
    };
  }, [editing]);

  const field = (id: string, label: string, value: string, intent: (text: string) => ColorIntent) => (
    <input aria-label={label} type="text" autoComplete="off" autoCapitalize="off" spellCheck={false}
      inputMode={id === "source" ? "text" : "decimal"}
      value={draft?.field === id ? draft.text : value}
      aria-invalid={draft?.field === id && draft.invalid}
      onChange={event => {
        const text = event.target.value;
        setDraft({ field: id, text, invalid: !editing.apply(intent(text)) });
      }}
      onBlur={() => setDraft(undefined)}
      onFocus={event => event.target.select()} />
  );
  const plane = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    editing.apply({
      kind: "plane",
      saturation: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      brightness: Math.min(1, Math.max(0, (rect.bottom - event.clientY) / rect.height)),
    });
  };
  const opacity = Math.round(color.alpha * 1000) / 10;
  return (
    <div className="cerudew-color-picker" ref={ref} tabIndex={-1} role="dialog" aria-label={t("色を選択")}
      data-mobile={mobile || undefined}
      onKeyDown={event => {
        if ((event.key === "Escape" || event.key === "Enter") && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          editing.close(true);
        }
      }}>
      <header>
        <span className="cerudew-color-picker__pair">
          <span role="img" aria-label={t("変更前")} title={t("変更前") + " " + before} style={{ backgroundColor: before }} />
          <span role="img" aria-label={t("変更後")} title={t("変更後") + " " + color.css} style={{ backgroundColor: color.css }} />
        </span>
        <select aria-label={t("カラーコード形式")} value={color.format}
          onChange={event => editing.apply({ kind: "format", value: event.target.value })}>
          {formats.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          <option value="named" disabled={!color.canName}>{t("色名")}</option>
        </select>
        <button type="button" aria-label={t("閉じる")} onClick={() => editing.close(true)}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3 3L13 13M3 13L13 3" stroke="currentColor" strokeWidth="1.5" />
          </svg>
        </button>
      </header>
      <div className="cerudew-color-picker__plane" style={{ backgroundColor: color.hueCss }}
        aria-label={t("彩度と明るさ")} role="group" tabIndex={0}
        onPointerDown={event => {
          if (event.button !== 0 || !event.isPrimary) return;
          event.currentTarget.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          plane(event);
        }}
        onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) plane(event); }}
        onKeyDown={event => {
          const dx = Number(event.key === "ArrowRight") - Number(event.key === "ArrowLeft");
          const dy = Number(event.key === "ArrowUp") - Number(event.key === "ArrowDown");
          if (!dx && !dy) return;
          event.preventDefault();
          const step = event.shiftKey ? 0.1 : 0.01;
          editing.apply({
            kind: "plane", saturation: Math.max(0, Math.min(1, color.saturation + dx * step)),
            brightness: Math.max(0, Math.min(1, color.brightness + dy * step)),
          });
        }}>
        <span style={{ left: color.saturation * 100 + "%", top: (1 - color.brightness) * 100 + "%" }} />
      </div>
      <label>
        <span>{t("色相")}</span>
        <input type="range" min="0" max="360" step="0.1" value={color.hue} aria-label={t("色相")}
          onChange={event => editing.apply({ kind: "hue", value: event.target.valueAsNumber })} />
        <output>{Math.round(color.hue)}°</output>
      </label>
      <label>
        <span>{t("不透明度")}</span>
        <input type="range" min="0" max="100" step="0.1" value={opacity} aria-label={t("不透明度")}
          style={{ backgroundImage: "linear-gradient(to right, transparent," + color.opaque + "),var(--checker)" }}
          onChange={event => editing.apply({ kind: "alpha", value: event.target.valueAsNumber / 100 })} />
        <output>{opacity}%</output>
      </label>
      <div className="cerudew-color-picker__channels">
        {color.channels.map((value, i) => (
          <label key={i}>
            <span>{color.labels[i]}</span>
            {field(String(i), color.labels[i], value, text => ({ kind: "channel", index: i, value: text }))}
            {color.units[i] && <span>{color.units[i]}</span>}
          </label>
        ))}
      </div>
      {field("source", t("カラーコード"), color.css, value => ({ kind: "text", value }))}
      {draft?.invalid ? <small role="alert">{t("色の値が正しくない")}</small>
        : (color.outsideSrgb || color.clipped) && <small role="status">
          {t(color.clipped ? "sRGB の色域に収めた" : "sRGB 色域外。HEX・RGB・HSL・HWB では色が変わる")}
        </small>}
    </div>
  );
}
