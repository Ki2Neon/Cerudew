import { palette } from "./palette";
import { referenceCopy } from "../../features/help/referenceContent";
import { CerudewFormatPreview, type PreviewContext } from "./CerudewFormatPreview";
import { parameterLocale } from "../../features/help/parameterLocale";
import { searchParameters } from "../../features/cerudew-completion/core/searchParameters";
import { t, useUiLanguage } from "../../i18n";
import { createPortal } from "react-dom";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { currentParam, type FormatCommand, type CerudewFormatting, type ToolbarState } from "../../adapters/editor/codeMirrorCerudewFormatting";
import { loadLocalFontFamilies } from "../../features/cerudew-completion/adapter/localFontFamilies";
import type { CerudewParamGroup, CerudewParamSpec } from "../../features/cerudew-completion/core/types";
import { canonicalCerudewValue, findCerudewParamSpec, isValidCerudewValue } from "../../features/cerudew-completion/schema/cerudewParamSpecs";
import { cerudewFontSizePresets, CERUDEW_LENGTH_VALUE_PRESETS, CERUDEW_PAGE_LENGTH_VALUE_PRESETS, CERUDEW_SIZE_VALUE_PRESETS } from "../../features/cerudew-completion/schema/cerudewValuePresets";
import { DetailsCategories, DetailsList, detailOptions, detailsSession, useRatioDraft, type FieldDraft, type RatioDraft } from "./CerudewFormatDetails";
import { FormatIcon, type FormatIconName } from "./CerudewFormatIcon";

export const ALIGNMENT_CHOICES = [["left", "左揃え"], ["center", "中央揃え"], ["right", "右揃え"]] as const;

const sources = {
  direct: "直接指定", scope: "範囲から継承", preset: "スタイル", default: "既定",
  markdown: "Markdown", mixed: "混在", parent: "親の値を継承",
};

type PanelProps = {
  readonly state: ToolbarState;
  readonly formatting: CerudewFormatting;
  readonly anchor: HTMLElement;
  readonly panel: string;
  readonly mobile: boolean;
  readonly pinned?: boolean;
  readonly filePath?: string | null;
  readonly togglePin?: () => void;
  readonly keepPanel?: (revision: number) => void;
  readonly close: () => void;
};

function groupForTarget(targets: readonly string[]): CerudewParamGroup {
  for (const group of ["model", "video", "table", "mermaid", "image", "toc", "heading"] as const) {
    if (targets.includes(group)) return group;
  }
  return "text";
}

export function choices(spec: CerudewParamSpec, state: ToolbarState) {
  if (spec.control === "style") return state.inspection.presets;
  if (spec.control === "toggle") return ["true", "false"];
  if (spec.values?.length) return spec.values.filter(value => canonicalCerudewValue(spec.name, value) === value);
  if (spec.name.endsWith("font_size")) return cerudewFontSizePresets(spec.name);
  if (spec.rule === "physicalLength") return CERUDEW_PAGE_LENGTH_VALUE_PRESETS;
  if (spec.rule === "size") return CERUDEW_SIZE_VALUE_PRESETS;
  if (spec.rule === "margin" || spec.rule === "marginSide") return ["auto", ...CERUDEW_LENGTH_VALUE_PRESETS];
  return spec.control === "length" ? CERUDEW_LENGTH_VALUE_PRESETS : [];
}

export function displayValue(value: string): string {
  switch (value) {
    case "true": return t("オン");
    case "false": return t("オフ");
    case "vertical": return t("縦");
    case "horizontal": return t("横");
    case "left": return t("左");
    case "right": return t("右");
    case "inside": return t("綴じ側");
    case "outside": return t("小口側");
    case "header": return t("ヘッダー");
    case "footer": return t("フッター");
    case "both": return t("両方");
    case "center": return t("中央");
    case "top": return t("上");
    case "bottom": return t("下");
    case "stretch": return t("引き伸ばす");
    case "row": return t("横並び");
    case "column": return t("縦並び");
    default: return value;
  }
}

const choiceIcons: Record<string, FormatIconName> = {
  true: "true", false: "false", left: "left", center: "center", right: "right", top: "top", bottom: "bottom",
  inside: "inside", outside: "outside", stretch: "stretch", row: "row", column: "column", vertical: "vertical", horizontal: "horizontal", table: "table",
};
function ChoiceButtons({ label, name, options, value, disabled, choose }: {
  label: string; name: string; options: readonly string[]; value: string; disabled?: boolean;
  choose: (next: string) => void;
}) {
  return <div className="cerudew-field__choices" role="group" aria-label={label}>
    {options.map(option => {
      const icon = option === "center" && name.endsWith("valign") ? "middle" : choiceIcons[option];
      const caption = name === "ratio" ? t(option === "table" ? "表の列幅" : option === "row" ? "横に分割" : "縦に分割") : displayValue(option);
      return <button key={option} type="button" data-value={option} disabled={disabled}
        aria-label={caption} title={caption} aria-pressed={value === option} onClick={() => choose(option)}>
        {icon && <FormatIcon name={icon} />}
        {caption}
      </button>;
    })}
  </div>;
}

function ResetDraft({ reset }: {reset: () => void}) {
  return <button type="button" aria-label={t("現在値に戻す")} title={t("現在値に戻す")} onClick={reset}>
    <FormatIcon name="reset" size={15} /><span>{t("現在値に戻す")}</span>
  </button>;
}

function RatioField({ spec, state, apply, preferTable, available, ratios, preview }: {
  spec: CerudewParamSpec;
  state: ToolbarState;
  apply: (command: FormatCommand) => void;
  preferTable: boolean;
  preview: PreviewContext;
  available: boolean;
  ratios: ReturnType<typeof useRatioDraft>;
}) {
  const { ratioTable, ratioLayout, details } = state.inspection;
  const sample = !!preview.sampleGroup;
  const table = sample ? preview.sampleGroup === "table" : details.tableRatio;
  const { label, description, constraints } = parameterLocale(spec.name, useUiLanguage()) ?? spec;
  const id = useId();
  const defaultAxis = table && preferTable ? "table" : sample ? "row" : ratioLayout?.direction ?? "row";
  const [sampleDraft, setSampleDraft] = useState<RatioDraft>();
  const draft = (sample ? sampleDraft : ratios.draft) ?? {};
  const save = sample ? setSampleDraft : ratios.update;
  const axis = !draft.axis || (draft.axis === "table" && !table) ? defaultAxis : draft.axis;
  const isTable = axis === "table";
  const scope = isTable ? "block" : "scope";
  const target = sample ? { count: 2, equalValue: "1:1", value: "1:2", wrap: false,
    direction: "row", source: "default" as const } : isTable ? ratioTable : ratioLayout;
  const key = isTable ? "table" : "layout";
  const equal = target?.equalValue ?? "";
  const value = draft[key] ?? target?.value ?? equal;
  const update = (text: string) => save({ ...draft, axis, [key]: text });
  const count = target?.count ?? 0;
  const disabled = state.blocked || (!available && !sample) || !count;
  const matches = target?.wrap || value.split(/[:,]/u).length === count;
  const valid = !disabled && matches && isValidCerudewValue(spec, value.trim());
  const ratio = value.trim();
  const command: FormatCommand = { action: "set", scope, values: isTable || axis === target?.direction ? { ratio } : { layout: axis, ratio } };
  const canClear = !sample && !disabled && target?.source === (isTable ? "direct" : "scope");
  const presets = spec.values?.filter(v => (target?.wrap || v.split(":").length === count) && v !== "1:1" && v !== "1:1:1");
  return (
    <form className="cerudew-field" onSubmit={event => {
      event.preventDefault();
      if (!valid || sample) return;
      update(ratio);
      apply(command);
    }}>
      <div className="cerudew-field__heading">
        <label className="cerudew-field__key" htmlFor={id}>{label}<code>ratio</code></label>
        <span>{t(sources[target?.source ?? "default"])}</span>
      </div>
      <ChoiceButtons label={t("適用範囲")} name="ratio" value={axis} disabled={disabled}
        options={sample && table ? ["table"] : table ? ["table", "row", "column"] : ["row", "column"]}
        choose={next => save({ ...draft, axis: next })} />
      <div className="cerudew-field__value">
        <input value={value} id={id} disabled={disabled} type="text" autoComplete="off" spellCheck={false}
          placeholder={count === 1 ? "1" : count === 2 ? "1:2" : "80px:1:2"} aria-invalid={!!value && !valid}
          onFocus={event => event.target.select()} onChange={event => update(event.target.value)} />
        <span>{t("対象数 {count}").replace("{count}", String(count))}</span>
      </div>
      <div className="cerudew-field__presets">
        <button type="button" disabled={disabled} onClick={() => update(equal)}>{t("均等分割")}</button>
        {presets?.map(v => <button type="button" key={v} disabled={disabled} aria-pressed={v === value} onClick={() => update(v)}>{v}</button>)}
      </div>
      <CerudewFormatPreview context={preview} spec={spec} command={command} state={state} valid={valid} />
      <div className="cerudew-field__hint">{description}<div>{constraints}</div><div>{spec.units.join(" / ")}</div></div>
      {(sample || disabled || state.message || (value && !valid)) && <div className="cerudew-field__error" role="status">
        {t(state.message || (sample || disabled ? "現在の対象には適用できない" : matches ? "値を確認" : "対象数と比率の数を一致させる"))}
      </div>}
      <div className="cerudew-field__buttons">
        <ResetDraft reset={() => save(undefined)} />
        <button type="button" disabled={!canClear} onClick={() => apply({ action: "clear", keys: ["ratio"], scope })}>{t("指定を削除")}</button>
        <button type="submit" className="cerudew-field__apply" disabled={!valid || sample}>{t("適用")}</button>
      </div>
    </form>
  );
}

// Resolve toolbar choices to the same parameter as the paper settings panel.
// This keeps help, validation, current value, undo and history on the same key.
function fieldSpec(base: CerudewParamSpec, target: FieldDraft["scope"]) {
  if (base.name !== "font_family" && base.name !== "font_size") return base;
  if (target === "document") return findCerudewParamSpec("page_" + base.name)!;
  if (target === "heading" && base.name === "font_family") return findCerudewParamSpec("page_heading_font_family")!;
  return base;
}

function FormatField({ base, spec, state, apply, available, draft, update, details, preview }: {
  base: CerudewParamSpec;
  spec: CerudewParamSpec;
  state: ToolbarState;
  apply: (command: FormatCommand) => void;
  available?: boolean;
  draft: FieldDraft;
  update: (next?: FieldDraft) => void;
  details: boolean;
  preview?: PreviewContext;
}) {
  const font = base.name === "font_family" || base.name === "font_size";
  const target = draft.scope;
  const scope = target === "heading" ? "document" : target;
  const documentFont = spec !== base;
  const { name, control, rule } = spec;
  const { contexts } = base;
  const { label, description, constraints } = parameterLocale(name, useUiLanguage()) ?? spec;
  const param = currentParam(state, name);
  const sample = !!preview?.sampleGroup;
  const [sampleValue, setSampleValue] = useState<string>();
  const value = sample ? sampleValue ?? canonicalCerudewValue(name, referenceCopy[name].value) : draft.value ?? (param?.mixed ? "" : param?.value ?? spec.defaultValue ?? "");
  const setValue = (next: string) => sample ? setSampleValue(next) : update({ value: next, scope: target });
  const setScope = (next: FieldDraft["scope"]) => update({ ...draft, scope: next });
  const [fonts, setFonts] = useState<readonly string[]>([]);
  const id = useId();
  const options = control === "font" ? fonts : sample && control === "style" ? ["accent", "note"] : choices(spec, state);
  const select = control === "select" || control === "toggle" || control === "style";
  const buttons = control === "toggle"
    || (control === "select" && options.length <= 5 && options.every(option => option in choiceIcons));
  const optional = rule === "optionalText";
  const isPage = base.group === "page";
  const documentOnly = name === "page_binding" || name === "page_cover";
  const roleOnly = name === "page_role" || name === "page_side";
  const editable = Boolean(param?.applicable);
  const unavailable = documentFont ? !editable : !(available ?? editable);
  const disabled = state.blocked || (!sample && unavailable);
  const text = optional || control === "font" || rule === "text" ? value : value.trim();
  const needsSelection = !sample && (scope === "selection" || scope === "inline") && !state.hasSelection;
  const missingStyle = control === "style" && !options.includes(value);
  const valid = !disabled && !needsSelection && !missingStyle
    && (text.length > 0 || optional) && isValidCerudewValue(spec, text || '""');
  const reason = !editable ? (state.inspection.protected ? "コードやコメントの内部には適用できない" : "現在の対象には適用できない")
    : unavailable ? (name === "use" ? "先にスタイルを定義" : "現在の対象には適用できない") : needsSelection ? "対象範囲を選択してください" : null;
  const source = name in state.pending ? "次の入力" : param?.mixed ? "混在" : sources[param?.source ?? "default"];
  const inline = contexts.includes("inline") && base.group === "text";
  const rangeLabel = inline && (state.hasSelection || state.inspection.canType) ? (state.hasSelection ? "選択した文字" : "次に入力する文字")
    : spec.group === "style" && name === "define" ? "現在の書式を定義"
    : spec.group === "layout" ? "現在のレイアウトまたは選択ブロック" : (state.hasSelection ? "選択ブロック" : "現在のブロック");
  const command: FormatCommand = { action: "set", values: { [name]: text }, scope };
  const isDirect = param?.source === "direct" || param?.source === "mixed";
  const editsScope = documentFont || isPage || spec.group === "layout" || scope === "scope";
  const canClear = !sample && !disabled && editable && !needsSelection && (isDirect || (editsScope && param?.source === "scope") || name in state.pending);

  return (
    <form className="cerudew-field" onSubmit={event => {
      event.preventDefault();
      if (valid && !sample) {
        setValue(text);
        apply(command);
      }
    }}>
      <div className="cerudew-field__heading">
        <label className="cerudew-field__key" htmlFor={buttons ? undefined : id}>{label}<code>{name}</code></label>
        {!sample && <span>{t(source)}</span>}
      </div>
      <div className="cerudew-field__value">
        {control === "color" && (
          <input type="color" aria-label={t("色を選択")} disabled={disabled}
            value={/^#[\da-f]{6}$/iu.test(value) ? value : "#000000"}
            onChange={event => setValue(event.target.value)} />
        )}
        {buttons ? (
          <ChoiceButtons label={label} name={name} value={value} options={options} choose={setValue} disabled={disabled} />
        ) : select ? (
          <select value={value} id={id} disabled={disabled} onChange={event => setValue(event.target.value)}>
            {!options.includes(value) && <option value={value}>{value || t(param?.mixed ? "混在" : "選択")}</option>}
            {options.map(option => <option key={option} value={option}>{displayValue(option)}</option>)}
          </select>
        ) : (
          <>
            <input value={value} id={id} disabled={disabled} type="text" autoComplete="off" spellCheck={false}
              list={id + "-options"} aria-invalid={text !== "" && !disabled && !valid}
              inputMode={control === "number" ? "decimal" : "text"}
              data-min={spec.min} data-max={spec.max} data-min-exclusive={spec.minExclusive || undefined}
              placeholder={param?.mixed ? t("混在") : spec.defaultValue || t(spec.units.length ? "値と単位" : "値を入力")}
              onFocus={event => {
                event.target.select();
                if (control === "font" && !fonts.length) void loadLocalFontFamilies().then(setFonts);
              }}
              onChange={event => setValue(event.target.value)}
            />
            <datalist id={id + "-options"}>
              {options.map(option => <option value={option} key={option} />)}
            </datalist>
          </>
        )}
      </div>
      {control === "color" && !disabled && (
        <div className="cerudew-field__palette">
          {palette.map(color => <button type="button" aria-label={color} title={color} key={color}
            aria-pressed={value === color} style={{ backgroundColor: color }} onClick={() => setValue(color)} />)}
        </div>
      )}
      {!select && control !== "color" && control !== "font" && options.length > 0 && options.length <= 12 && (
        <div className="cerudew-field__presets">
          {options.map(option => <button type="button" key={option} disabled={disabled}
            aria-pressed={option === value} onClick={() => setValue(option)}>{displayValue(option)}</button>)}
        </div>
      )}
      {(!sample || font) && <div className="cerudew-field__scope">
        <span>{t("適用範囲")}</span>
        {documentOnly || roleOnly ? <span>{t(documentOnly ? "文書全体" : rangeLabel)}</span>
          : isPage || (contexts.includes("scope") && spec.group !== "layout") ? (
          <select aria-label={t("適用範囲")} value={target} disabled={disabled && !(font && state.inspection.params["page_" + base.name]?.applicable)}
            onChange={event => setScope(event.target.value as FieldDraft["scope"])}>
            {isPage ? <>
              <option value="auto">{t(state.inspection.hasPageScope ? "現在の用紙設定範囲" : "文書全体（既定）")}</option>
              {(state.inspection.hasPageScope || scope === "document") && <option value="document">{t("文書全体")}</option>}
              <option value="section">{t("明示改ページ区間")}</option>
              <option value="selection" disabled={!state.hasSelection}>{t("選択ブロック")}</option>
            </> : <>
              <option value="auto">{t(rangeLabel)}</option>
              {inline && contexts.includes("single") && <option value="block">{t("段落全体")}</option>}
              {name === "use" && (state.hasSelection || scope === "inline") &&
                <option value="inline" disabled={!state.hasSelection}>{t("選択した文字")}</option>}
              <option value="scope">{t("ブロックを範囲指定")}</option>
              {font && <>
                <option value="document">{t("文書全体")}</option>
                {base.name === "font_family" && <option value="heading">{t("見出し")}</option>}
              </>}
            </>}
          </select>
        ) : <span>{t(rangeLabel)}</span>}
      </div>}
      {preview && <CerudewFormatPreview context={preview} spec={spec} command={command} state={state} valid={valid} />}
      <div className="cerudew-field__hint">
        {documentFont ? t("文書全体の用紙表示と印刷に反映") : description}
        {constraints && <div>{constraints}</div>}
        {spec.units.length > 0 && <div>{spec.units.join(" / ")}</div>}
      </div>
      {(reason || state.message || (text && !valid)) && <div className="cerudew-field__error" role="status">
        {t(reason || state.message || "値を確認")}
      </div>}
      <div className="cerudew-field__buttons">
        {details && <ResetDraft reset={() => sample ? setSampleValue(undefined) : update()} />}
        <button type="button" disabled={!canClear} onClick={() => apply({ action: "clear", keys: [name], scope })}>
          {t("指定を削除")}
        </button>
        <button type="submit" className="cerudew-field__apply" disabled={!valid || sample}>{t("適用")}</button>
      </div>
    </form>
  );
}

export function useToolbarPanel(anchor: HTMLElement, mobile: boolean) {
  const panelRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = panelRef.current;
    if (!element) return;
    const viewport = window.visualViewport;
    const toolbar = anchor.closest(".cerudew-tools");
    const position = () => {
      const target = anchor.getBoundingClientRect();
      const width = viewport?.width ?? window.innerWidth;
      const height = viewport?.height ?? window.innerHeight;
      const top = viewport?.offsetTop ?? 0;
      const left = viewport?.offsetLeft ?? 0;
      element.style.maxWidth = Math.max(0, width - 12) + "px";
      if (element.dataset.dragX !== undefined) {
        const clamp = (value: number, min: number, max: number) => Math.max(min + 6, Math.min(value, max - 6));
        element.style.left = clamp(Number(element.dataset.dragX), left, left + width - element.offsetWidth) + "px";
        // Keep the header reachable. A tall mobile sheet can be pulled down
        // to reveal the document and remains scrollable in the free space.
        const y = clamp(Number(element.dataset.dragY), top, top + height - 100);
        element.style.top = y + "px";
        element.style.maxHeight = Math.max(0, top + height - y - 6) + "px";
        return;
      }
      const editor = anchor.closest(".cerudew-editor-column")?.getBoundingClientRect();
      const end = editor && editor.width > element.offsetWidth + 12 ? editor.right - 6 : left + width - 6;
      const x = mobile ? left + (width - element.offsetWidth) / 2 : Math.min(target.left, end - element.offsetWidth);
      element.style.left = Math.max(left + 6, Math.min(x, left + width - element.offsetWidth - 6)) + "px";
      const below = top + height - target.bottom;
      const above = target.top - top;
      const opensAbove = above > below;
      const space = Math.max(above, below);
      if (element.hasAttribute("data-workbench") && width < 548 && space < 600) {
        element.style.maxHeight = Math.max(0, height - 12) + "px";
        element.style.top = Math.max(top + 6, Math.min(target.bottom + 6, top + height - 6 - element.offsetHeight)) + "px";
        return;
      }
      element.style.maxHeight = Math.min(height - 12, Math.max(140, space - 12)) + "px";
      element.style.top = Math.max(top + 6, opensAbove ? target.top - element.offsetHeight - 6 : target.bottom + 6) + "px";
    };
    const header = element.querySelector("header");
    let drag: { id: number; x: number; y: number } | undefined;
    function begin(event: PointerEvent) {
      if (!element?.hasAttribute("data-pinned") || event.button !== 0 || !event.isPrimary
        || (event.target instanceof Element && event.target.closest("button"))) return;
      const rect = element.getBoundingClientRect();
      drag = { id: event.pointerId, x: event.clientX - rect.left, y: event.clientY - rect.top };
      header?.setPointerCapture(event.pointerId);
    }
    function move(event: PointerEvent) {
      if (!element || !drag || drag.id !== event.pointerId) return;
      element.dataset.dragX = String(event.clientX - drag.x);
      element.dataset.dragY = String(event.clientY - drag.y);
      position();
    }
    function end() { drag = undefined; }
    header?.addEventListener("pointerdown", begin);
    header?.addEventListener("pointermove", move);
    header?.addEventListener("lostpointercapture", end);
    position();
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(position);
    });
    observer.observe(element);
    observer.observe(anchor);
    if (toolbar) {
      // Changing the split can move an unchanged button to another row.
      observer.observe(toolbar);
      toolbar.addEventListener("scroll", position);
    }
    window.addEventListener("resize", position);
    viewport?.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);
    element.focus({ preventScroll: true });
    return () => {
      header?.removeEventListener("pointerdown", begin);
      header?.removeEventListener("pointermove", move);
      header?.removeEventListener("lostpointercapture", end);
      cancelAnimationFrame(frame);
      observer.disconnect();
      toolbar?.removeEventListener("scroll", position);
      window.removeEventListener("resize", position);
      viewport?.removeEventListener("resize", position);
      viewport?.removeEventListener("scroll", position);
    };
  }, [anchor, mobile]);

  return panelRef;
}

export function CerudewFormatPanel({ state, formatting, anchor, mobile, panel, close, keepPanel, pinned, togglePin, filePath }: PanelProps) {
  const language = useUiLanguage();
  const local = (spec: CerudewParamSpec) => parameterLocale(spec.name, language) ?? spec;
  const details = panel === "details" || panel === "style" || panel === "page";
  const session = details ? detailsSession(anchor, formatting) : undefined;
  const ratios = useRatioDraft(session, state.inspection, !!pinned);
  const previous = panel === "details" ? session?.selection : undefined;
  const [fields, setFields] = useState(() => new Map(session?.fields));
  const initial = panel === "style" || panel === "page" ? panel : groupForTarget(state.inspection.targets);
  const [group, setGroup] = useState<CerudewParamGroup | undefined>(previous ? previous.group : initial);
  const [name, setName] = useState(previous?.name ?? (panel === "page" ? "page_size" :
    panel === "style" && state.inspection.presets.length ? "use" : panel));
  const [search, setSearch] = useState(previous?.search ?? "");
  const listId = useId();
  const [migrationCount, setMigrationCount] = useState(() =>
    panel === "migrateItalic" ? formatting.legacyItalicCount() : null);
  const panelRef = useToolbarPanel(anchor, mobile);
  useLayoutEffect(() => {
    const root = panelRef.current;
    if (!session || !root) return;
    if (panel === "details") root.scrollTop = session.panelScroll;
    return () => { session.panelScroll = root.scrollTop; };
  }, [panel, panelRef, session]);
  const query = search.trim();
  const options = useMemo(() => details
    ? searchParameters(detailOptions(state.inspection.details, group), query, language) : [],
  [details, state.inspection.details, group, query, language]);
  const option = options.find(item => item.spec.name === name) ?? options[0];
  // A category's implicit first item must survive reordering on selection changes.
  if (pinned && option && option.spec.name !== name) setName(option.spec.name);
  const selected = details ? option?.spec : findCerudewParamSpec(name);
  const draft: FieldDraft = fields.get(selected?.name ?? "") ?? { scope: selected?.group === "layout" ? "scope" : "auto" };
  const field = selected && fieldSpec(selected, draft.scope);
  const updateField = (next?: FieldDraft) => {
    if (!selected) return;
    const updated = new Map(fields);
    if (next) updated.set(selected.name, next);
    else updated.delete(selected.name);
    if (session) session.fields = updated;
    setFields(updated);
  };
  const unavailable = field && selected !== field ? !state.inspection.params[field.name]?.applicable : option?.available === false;
  const sampleGroup = unavailable && field
    ? (group === "image" || group === "video" || group === "table" || group === "layout" ? group : field.group)
    : undefined;
  const preview = { formatting, filePath, sampleGroup };
  const selectedLabel = selected && local(selected).label;
  const title = migrationCount !== null ? t("旧斜体記法を変換")
    : details ? t("書式の詳細設定") : panel === "column-align" ? t("列の配置") : selectedLabel;
  const dismiss = () => {
    close();
    formatting.focus();
  };
  const apply = (command: FormatCommand) => {
    if (state.blocked) return;
    if (keepPanel && ((command.action === "set" && selected) || pinned)) {
      formatting.run(command, state.revision, undefined, revision => {
        // Pin an implicit first result even if the edit changes availability.
        if (migrationCount !== null) setMigrationCount(null);
        if (selected) setName(selected.name);
        keepPanel(revision);
      });
    } else if (formatting.run(command, state.revision)) close();
  };

  return createPortal(
    <div className="cerudew-format-panel" data-details={details && migrationCount === null || undefined}
      data-workbench={details || undefined} data-pinned={pinned || undefined}
      data-compact={mobile || undefined} ref={panelRef} role="dialog" tabIndex={-1}
      aria-label={title}>
      <header>
        <strong>{title}</strong>
        {details && togglePin && <button type="button" className="cerudew-details__pin"
          aria-label={t("詳細をピン留め")} aria-pressed={!!pinned}
          title={t(pinned ? "ピン留めを解除" : "詳細をピン留め")} onClick={togglePin}>
          <FormatIcon name="pin" />
        </button>}
        {migrationCount === null && field && <button type="button" aria-label={t("{label} のヘルプ").replace("{label}", local(field).label)} title={t("この項目のヘルプ")}
          onClick={() => {
            if (!pinned) close();
            window.dispatchEvent(new CustomEvent("cerudew-context-help", { detail: "param." + field.name }));
          }}><FormatIcon name="help" /></button>}
        <button type="button" onClick={dismiss} aria-label={t("書式設定を閉じる")}><FormatIcon name="close" /></button>
      </header>
      {migrationCount !== null ? <div className="cerudew-field">
        <p role="status">{migrationCount === 0 ? t("変換対象なし")
          : t("文書全体で _文字_ を *文字* に置き換えます。新しく付けた下線も斜体に変わります。")}</p>
        <div className="cerudew-field__buttons">
          <button type="button" autoFocus onClick={pinned ? () => setMigrationCount(null) : dismiss}>{t("キャンセル")}</button>
          {migrationCount > 0 && <button type="button" onClick={() => apply({ action: "migrateItalic" })}>
            {t("{count}件を変換").replace("{count}", String(migrationCount))}
          </button>}
        </div>
      </div> : <>
      {details && <div className="cerudew-details__search">
        <FormatIcon name="search" size={16} />
        <input type="search" aria-label={t("パラメータを検索")} aria-controls={listId}
          placeholder={t("すべての分類から検索")} value={search}
          onChange={event => {
            const next = event.target.value;
            if (!next.trim()) setGroup(group ?? selected?.group ?? initial);
            else if (!query) setGroup(undefined);
            setSearch(next);
            setName("");
          }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || !["ArrowDown", "Enter"].includes(event.key)) return;
            event.preventDefault();
            panelRef.current?.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"]')?.focus();
          }} />
      </div>}
      {details && <DetailsCategories availableGroups={state.inspection.details.availableGroups}
        group={group} resultGroup={group ? undefined : selected?.group} choose={next => {
          setGroup(query && group === next ? undefined : next);
          setName(query && selected ? selected.name : "");
        }} />}
      <div className={details ? "cerudew-details__body" : undefined}>
      {session && <DetailsList id={listId} session={session} selected={selected} options={options} group={group}
        search={search} choose={setName} />}
      {panel === "column-align" && <div className="cerudew-field__buttons">
        {ALIGNMENT_CHOICES.map(([value, label]) =>
          <button key={value} type="button"
            aria-pressed={state.columnAlignment?.mixed ? "mixed" : state.columnAlignment?.value === value}
            onClick={() => {
              if (formatting.currentRevision() === state.revision && formatting.alignTable(value)) close();
            }}><FormatIcon name={value} />{t(label)}</button>)}
      </div>}
      {selected?.name === "ratio"
        ? <RatioField ratios={ratios} preview={preview} key={sampleGroup ?? group} preferTable={!group || group === "table"}
            available={option?.available ?? false} state={state} spec={selected} apply={apply} />
        : selected && field && <FormatField details={details} preview={details ? preview : undefined} key={selected.name + (sampleGroup ?? "")} available={option?.available}
            state={state} base={selected} spec={field} draft={draft} update={updateField} apply={apply} />}
      </div>
      {details && <div className="cerudew-format-panel__footer">
        <button type="button" onClick={() => apply({ action: "clear" })} disabled={state.inspection.protected}>
          {t("直接書式をクリア")}
        </button>
        <button type="button" title={t("文書内の判別可能な旧記法を正規名に変更。元に戻す操作が可能")}
          onClick={() => apply({ action: "migrate" })}>{t("文書の旧記法を変換")}</button>
        <button type="button" onClick={() => setMigrationCount(formatting.legacyItalicCount())}>
          {t("旧斜体記法を変換")}
        </button>
      </div>}
      </>}
    </div>, document.body,
  );
}
