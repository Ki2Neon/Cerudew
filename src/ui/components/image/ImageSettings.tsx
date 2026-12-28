import { useState } from "react";
import { t } from "../../../i18n";
import type { WorkspaceSettings } from "../../hooks/useEditorPreferences";
import { panels, panelTitle } from "./tools";

export function ImageSettings({ value, dispatch }: WorkspaceSettings) {
  const [draft, setDraft] = useState<string | null>(null);
  return <div className="menu-section__group">
    <h2 className="menu-section__group-title">{t("画像を編集")}</h2>
    <label className="menu-section__label">
      <span className="menu-section__field-label">{t("最初の編集モード")}</span>
      <select className="menu-section__select" value={value.imageInitialMode}
        onChange={event => {
          const mode = panels.find(([key]) => key === event.currentTarget.value)?.[0];
          if (mode) dispatch({ kind: "imageInitialMode", mode });
        }}>
        {panels.map(([key]) => <option key={key} value={key}>{panelTitle(key)}</option>)}
      </select>
    </label>
    <label className="menu-section__label">
      <input type="checkbox" checked={value.imageCloseAfterSave}
        onChange={event => dispatch({ kind: "imageCloseAfterSave", enabled: event.currentTarget.checked })} />
      <span>{t("保存後に画像編集画面を閉じる")}</span>
    </label>
    <label className="menu-section__label">
      <span className="menu-section__field-label">{t("Esc 長押し時間")} (ms)</span>
      <input className="menu-section__select" type="number" inputMode="numeric" min={50} max={5000} step={1}
        value={draft ?? value.imageEscapeHoldMs} onChange={event => setDraft(event.currentTarget.value)}
        onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
        onBlur={event => {
          const ms = event.currentTarget.valueAsNumber;
          if (Number.isFinite(ms) && ms !== value.imageEscapeHoldMs) dispatch({ kind: "imageEscapeHold", ms: Math.min(5000, Math.max(50, Math.round(ms))) });
          setDraft(null);
        }} />
    </label>
  </div>;
}
