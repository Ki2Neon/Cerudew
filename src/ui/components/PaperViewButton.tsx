import { useId, useRef } from "react";
import { createPortal } from "react-dom";
import { t, useUiLanguage } from "../../i18n";

export type PaperViewOptions = {
  readonly twoPageView: boolean;
  readonly onTwoPageViewChange: (enabled: boolean) => void;
};

/** Local view preference only. The paper layout belongs to the document. */
export function PaperViewButton({ twoPageView, onTwoPageViewChange }: PaperViewOptions) {
  useUiLanguage();
  const group = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const label = t("用紙表示設定");
  return <>
    <button type="button" className="paper-view-button" aria-label={label} title={label} aria-haspopup="dialog"
      onClick={() => dialog.current?.showModal()}>
      <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor"
        strokeWidth="1.7" strokeLinejoin="round">
        <path d="M10 2h4l.6 2.6 2 .9L19 4.2l2.8 3-1.4 2.3.8 1.6 1.8.4v2.6l-2.4.6-.8 1.9 1.2 2-2.9 2.7-2.2-1.4-1.5.6L14 23h-4l-.6-2.5-1.8-.8-2.1 1.2L2.7 18l1.4-2.2-.7-1.6L1 13.6v-3.2l2.5-.6.8-1.8L3 5.9 5.9 3l2.2 1.5 1.4-.4Z" />
        <circle cx="12" cy="12" r="3.5" />
      </svg>
    </button>
    {createPortal(<dialog ref={dialog} className="paper-view-dialog" aria-label={label}
      onKeyDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
      <h2>{label}</h2>
      <div className="paper-view-dialog__choices" role="radiogroup" aria-label={t("ページ表示")}>
        {[false, true].map(pair => <label key={String(pair)}>
          <span aria-hidden="true"><i />{pair && <i />}</span>
          <span><input type="radio" name={group} checked={twoPageView === pair}
            onChange={() => onTwoPageViewChange(pair)} />{t(pair ? "2ページ表示" : "1ページ表示")}</span>
        </label>)}
      </div>
      <button type="button" onClick={() => dialog.current?.close()}>{t("閉じる")}</button>
    </dialog>, document.body)}
  </>;
}
