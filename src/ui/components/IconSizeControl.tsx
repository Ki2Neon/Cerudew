import { Files, Library, Settings } from "lucide-react";
import { useId, useState } from "react";
import { t } from "../../i18n";
import { FormatIcon } from "./CerudewFormatIcon";

/** Use the same glyphs and CSS dimensions as the controls hidden behind the menu. */
export function IconSizeControl({ target, sizePx, onChange }: {
  readonly target: "toolbar" | "rail";
  readonly sizePx: number;
  readonly onChange: (sizePx: number) => void;
}) {
  const id = useId();
  const toolbar = target === "toolbar";
  const defaultSize = toolbar ? 18 : 21;
  const bounds = { min: 12, max: 40, step: 1 };
  // An empty field or the first digit of a two-digit value is not a preference.
  const [draft, setDraft] = useState<string | null>(null);
  const label = t(toolbar ? "ツールバーのアイコンサイズ" : "サイドバーのアイコンサイズ");
  return <div className="icon-size-control">
    <div className="icon-size-control__title">
      <label htmlFor={id}>{t(toolbar ? "ツールバー" : "サイドバー")}</label>
      <label className="icon-size-control__value">
        <input type="number" inputMode="numeric" aria-label={label + " (px)"} {...bounds}
          value={draft ?? sizePx} onChange={({ currentTarget: field }) => {
            if (!field.value || !field.validity.valid) {
              setDraft(field.value);
              return;
            }
            setDraft(null);
            onChange(field.valueAsNumber);
          }}
          onBlur={() => setDraft(null)}
          onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} />
        px
      </label>
      <button type="button" disabled={sizePx === defaultSize} onClick={() => onChange(defaultSize)}
        aria-label={t("{command} を既定に戻す").replace("{command}", label)}>{t("既定に戻す")}</button>
    </div>
    <input type="range" id={id} aria-label={label} aria-valuetext={sizePx + " px"} {...bounds}
      value={sizePx} onChange={event => onChange(event.currentTarget.valueAsNumber)} />
    <span className="icon-size-control__preview" data-icons={target} aria-hidden="true">
      {toolbar ? <><FormatIcon name="heading" /><FormatIcon name="table" /><FormatIcon name="image" /></>
        : <><Files className="fw-icon" /><Library className="fw-icon" /><Settings className="fw-icon" /></>}
    </span>
  </div>;
}
