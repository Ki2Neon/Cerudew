import { useEffect, useState } from "react";
import { imageGateway } from "../../../adapters/tauri/imageEditor";
import { Crop, Eraser, FlipHorizontal2, FlipVertical2, RotateCcw, RotateCw, Ruler, ScanLine, WandSparkles } from "lucide-react";
import type { ImageRect, ImageStyle, ImageTone } from "../../../contracts/generated";
import { t } from "../../../i18n";
import { Button, ColorField, NumberField, Slider } from "./Controls";
import { fitRatio, fullCrop } from "./geometry";
import type { Tool } from "./tools";
import type { ImageController } from "./useImageSession";

export type ToolChoice = { tool: Tool; choose: (tool: Tool) => void };
type PhotoProps = { editor: ImageController };
export function commitCrop(editor: ImageController, crop: ImageRect) {
  const settings = editor.view.settings;
  void editor.apply({ kind: "settings", settings: { ...settings, geometry: { ...settings.geometry, crop, output: null } } });
}

export function GeometryPanel({ editor, tool, choose, ratio, setRatio, autoCrop, setAutoCrop }: PhotoProps & ToolChoice & {
  autoCrop: boolean; setAutoCrop: (v: boolean) => void;
  ratio: number; setRatio: (ratio: number) => void;
}) {
  const { view, apply } = editor;
  const { extent, settings } = view;
  const { geometry } = settings;
  const { crop, angle } = geometry;
  const [custom, setCustom] = useState([3, 2]);
  const ratios: [string, number][] = [
    [t("自由"), 0], [t("元の比率"), view.source[0] / view.source[1]], ["1:1", 1],
    ["4:3", 4 / 3], ["3:2", 3 / 2], ["16:9", 16 / 9], ["9:16", 9 / 16], ["A4", 210 / 297],
  ];
  function selectRatio(value: number) {
    setRatio(value);
    choose("crop");
    if (value) commitCrop(editor, fitRatio(extent, value, crop));
  }
  function turn(clockwise: boolean) {
    if (ratio) setRatio(1 / ratio);
    void apply({ kind: "turn", clockwise });
  }
  const rotated = (next: number) => ({ ...settings, geometry: { ...geometry, angle: next, output: null } });
  function rotate(next: number) {
    setRatio(0);
    void apply(autoCrop ? { kind: "trim", angle: next } : { kind: "settings", settings: rotated(next) });
  }
  return <>
    <div className="ie-row ie-group">
      <Button icon={RotateCcw} label="左に90°回転" onClick={() => turn(false)} />
      <Button icon={RotateCw} label="右に90°回転" onClick={() => turn(true)} />
      <Button icon={FlipHorizontal2} label="左右反転" aria-pressed={geometry.flipX}
        onClick={() => void apply({ kind: "flip", horizontal: true })} />
      <Button icon={FlipVertical2} label="上下反転" aria-pressed={geometry.flipY}
        onClick={() => void apply({ kind: "flip", horizontal: false })} />
    </div>
    <section>
      <div className="ie-row">
        <Button icon={Crop} label="切り抜き" show aria-pressed={tool === "crop"}
          onClick={() => choose(tool === "crop" ? "pan" : "crop")} />
        <button type="button" onClick={() => { setRatio(0); commitCrop(editor, fullCrop); }}>{t("全範囲")}</button>
      </div>
      <div className="ie-ratios" role="group" aria-label={t("縦横比")}>
        {ratios.map(([label, value]) => <button type="button" key={label}
          aria-pressed={ratio === value && ratios.find(pair => pair[1] === value)?.[0] === label}
          onClick={() => selectRatio(value)}>{label}</button>)}
      </div>
      <details>
        <summary>{t("比率を指定")}</summary>
        <div className="ie-row">
          {custom.map((value, i) => <NumberField key={i} label={i ? "縦" : "横"} value={value} min={1} max={32768}
            onCommit={n => setCustom(i ? [custom[0], n] : [n, custom[1]])} />)}
          <button type="button" onClick={() => selectRatio(custom[0] / custom[1])}>{t("適用")}</button>
        </div>
      </details>
      <details>
        <summary>{t("範囲を数値で指定")}</summary>
        <div className="ie-grid">
          {(["x", "y", "w", "h"] as const).map((key, index) => {
            const dimension = extent[index % 2];
            return <NumberField key={key} label={["X", "Y", "幅", "高さ"][index]}
              value={Math.round(crop[key] * dimension)} min={index < 2 ? 0 : 1} max={Math.round(dimension)}
              onCommit={n => {
                const next = { ...crop, [key]: n / dimension };
                if (ratio && index >= 2) {
                  if (key === "w") next.h = n / ratio / extent[1];
                  else next.w = n * ratio / extent[0];
                }
                commitCrop(editor, next);
              }} />;
          })}
        </div>
      </details>
    </section>
    <section>
      <h3>{t("傾き補正")}</h3>
      <div className="ie-row ie-group">
        <Button icon={ScanLine} label="自動補正" show onClick={async () => {
          const proposal = await editor.suggest();
          if (proposal != null) rotate(proposal);
        }} />
        <Button icon={Ruler} label="基準線" show aria-pressed={tool === "baseline"}
          onClick={() => choose(tool === "baseline" ? "crop" : "baseline")} />
      </div>
      <Slider label="角度" min={-180} max={180} value={angle} suffix="°" reset={0}
        preview={n => editor.preview(rotated(n), autoCrop)} onCommit={rotate} />
      <NumberField label="角度" value={angle} min={-180} max={180} suffix=" (°)" onCommit={rotate} />
      <label><input type="checkbox" checked={autoCrop} onChange={e => setAutoCrop(e.target.checked)} />{t("余白を自動で切り抜く")}</label>
    </section>
  </>;
}

export function SizePanel({ editor: { view, apply } }: PhotoProps) {
  const [percent, setPercent] = useState(false);
  const [locked, setLocked] = useState(true);
  const dimensions = [view.width, view.height];
  return <>
    <div className="ie-row"><span>{t("元のサイズ")}</span><span>{view.source.join(" × ")}</span></div>
    <div className="ie-row ie-group">
      {["px", "%"].map((label, i) => <button key={label} type="button" aria-pressed={percent === !!i}
        onClick={() => setPercent(!!i)}>{label}</button>)}
    </div>
    <div className="ie-grid">
      {dimensions.map((v, i) => <NumberField key={i} label={i ? "高さ" : "幅"}
        value={percent ? v / view.natural[i] * 100 : v} min={percent ? 0.01 : 1} max={percent ? undefined : 32768}
        suffix={percent ? " (%)" : " (px)"}
        onCommit={n => void apply({
          kind: "resize", percent, byHeight: !!i, locked,
          width: i ? (percent ? view.width / view.natural[0] * 100 : view.width) : n,
          height: i ? n : (percent ? view.height / view.natural[1] * 100 : view.height),
        })} />)}
    </div>
    <label><input type="checkbox" checked={locked} onChange={e => setLocked(e.target.checked)} />{t("縦横比を固定")}</label>
    <button type="button" onClick={() => void apply({ kind: "settings",
      settings: { ...view.settings, geometry: { ...view.settings.geometry, output: null } } })}>{t("切り抜き後のサイズに戻す")}</button>
    <p>{t("拡大・縮小の基準は切り抜き後のサイズです。文字や図形も一緒に変わります。")}</p>
  </>;
}

const tones: [keyof ImageTone, string, number, number, number, number][] = [
  ["brightness", "明るさ", -100, 100, 1, 0], ["contrast", "コントラスト", -100, 100, 1, 0],
  ["saturation", "彩度", -100, 100, 1, 0], ["exposure", "露出", -4, 4, 0.05, 0],
  ["temperature", "色温度", -100, 100, 1, 0], ["highlights", "ハイライト", -100, 100, 1, 0],
  ["shadows", "シャドウ", -100, 100, 1, 0], ["hue", "色相", -180, 180, 1, 0], ["gamma", "ガンマ", 0.1, 4, 0.01, 1],
];

export function TonePanel({ editor: { view: { settings }, apply, preview } }: PhotoProps) {
  const sliders = tones.map(([key, label, min, max, step, reset]) => {
    const withValue = (n: number) => ({ ...settings, tone: { ...settings.tone, [key]: n } });
    return <Slider key={key} {...{ label, min, max, step, reset }} value={settings.tone[key]}
      preview={n => preview(withValue(n))} onCommit={n => void apply({ kind: "settings", settings: withValue(n) })} />;
  });
  return <>
    {sliders.slice(0, 5)}
    <details><summary>{t("詳細調整")}</summary>{sliders.slice(5)}</details>
    <button type="button" onClick={() => {
      const tone = { ...settings.tone };
      for (const [key, , , , , reset] of tones) tone[key] = reset;
      void apply({ kind: "settings", settings: { ...settings, tone } });
    }}>{t("色調をリセット")}</button>
  </>;
}

export function BackgroundPanel({ editor: { view, apply, preview }, tool, choose, style, update, rememberColor }: PhotoProps & ToolChoice & {
  style: ImageStyle; update: (style: ImageStyle) => void;
  rememberColor: (color: number) => void;
}) {
  const { settings } = view;
  useEffect(() => {
    void imageGateway.prepareBackground(view.token).catch(() => {});
  }, [view.token]);
  return <>
    <Button icon={WandSparkles} show label="背景を自動で削除" className="ie-primary"
      onClick={() => void apply({ kind: "segment" })} />
    <section>
      <h3>{t("ブラシで修正")}</h3>
      <div className="ie-row ie-group">
        <Button icon={Eraser} show label="消す" aria-pressed={tool === "erase"} onClick={() => choose("erase")} />
        <Button icon={RotateCcw} show label="戻す" aria-pressed={tool === "restore"} onClick={() => choose("restore")} />
      </div>
      <Slider label="ブラシの太さ" value={style.thickness} min={1} max={Math.min(2048, Math.max(80, Math.round(Math.min(view.width, view.height) / 3)))}
        onCommit={n => update({ ...style, thickness: n })} />
      <Slider label="境界のぼかし" value={settings.feather} min={0} max={64} reset={0}
        preview={feather => preview({ ...settings, feather })}
        onCommit={feather => void apply({ kind: "settings", settings: { ...settings, feather } })} />
      <ColorField label="背景色" optional color={settings.background}
        onChange={background => {
          if (background !== null) rememberColor(background);
          void apply({ kind: "settings", settings: { ...settings, background } });
        }} />
      <button type="button" disabled={!view.hasMask && settings.background === null && !settings.feather}
        onClick={() => void apply({ kind: "clearMask" })}>{t("背景を元に戻す")}</button>
    </section>
    {/\.(?:jpe?g|bmp)$/i.test(view.name) && <p>{t("透明な部分がある場合は元のファイルを残し、PNGで保存します。")}</p>}
  </>;
}
