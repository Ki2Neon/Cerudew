import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowUp, Bold, CopyPlus, Eye, EyeOff, Lock, LockOpen, Move, Plus, Trash2,
} from "lucide-react";
import { loadNativeEditFonts } from "../../../adapters/tauri/imageEditor";
import type { ImageItem, ImageRect, ImageStyle, ImageTool } from "../../../contracts/generated";
import { t } from "../../../i18n";
import { Button, ColorField, NumberField } from "./Controls";
import { PropertyPopup } from "./PropertyPopup";
import type { DrawingController } from "./useDrawing";
import { around, asMatrix, center, itemBounds } from "./geometry";
import { isStroke, nameOf, toolIcons } from "./tools";
import type { ImageController } from "./useImageSession";

type StyleProps = { style: ImageStyle; update: (style: ImageStyle) => void };

function TextStyle({ style, update }: StyleProps) {
  const [fonts, setFonts] = useState<readonly string[]>([]);
  const list = useId();
  useEffect(() => { void loadNativeEditFonts().then(result => setFonts(result ?? [])); }, []);
  return <>
    <div className="ie-row">
      <label className="ie-font">{t("フォント")}
        <select id={list} value={style.font} onChange={e => update({ ...style, font: e.target.value })}>
          <option value="">{t("既定")}</option>
          {style.font && !fonts.includes(style.font) && <option>{style.font}</option>}
          {fonts.map(font => <option key={font}>{font}</option>)}
        </select>
      </label>
      <NumberField label="文字サイズ" value={style.fontSize} min={1} max={2048}
        onCommit={fontSize => update({ ...style, fontSize })} />
    </div>
    <div className="ie-row ie-group">
      <Button icon={Bold} label="太字" aria-pressed={style.bold} onClick={() => update({ ...style, bold: !style.bold })} />
      {(["left", "center", "right"] as const).map((align, i) =>
        <Button key={align} icon={[AlignLeft, AlignCenter, AlignRight][i]} label={["左揃え", "中央揃え", "右揃え"][i]}
          aria-pressed={style.align === align} onClick={() => update({ ...style, align })} />)}
    </div>
    <ColorField label="縁取り" optional color={style.outline} onChange={outline => update({ ...style, outline })} />
  </>;
}

function MarkStyle({ tool, style, update }: StyleProps & { tool: ImageTool }) {
  const arrow = tool === "arrow" || tool === "doubleArrow";
  const text = tool === "text";
  return <>
    {text && <TextStyle style={style} update={update} />}
    <ColorField label={text ? "文字色" : "線の色"} color={style.stroke}
      onChange={stroke => update({ ...style, stroke: stroke! })} />
    {!arrow && tool !== "line" && !isStroke(tool) &&
      <ColorField label={text ? "背景色" : "塗りつぶし"} optional color={style.fill}
        onChange={fill => update({ ...style, fill })} />}
    {(!text || style.outline !== null) &&
      <NumberField label={text ? "縁の太さ" : "線の太さ"} value={style.thickness} min={1} max={2048}
        onCommit={thickness => update({ ...style, thickness })} />}
    {!text && !isStroke(tool) && <label>
      <input type="checkbox" checked={style.dashed} onChange={e => update({ ...style, dashed: e.target.checked })} />
      {t("破線")}
    </label>}
    {arrow && <label className="ie-arrow">{t("矢印の先端")}
      <select value={style.head} onChange={e => update({ ...style, head: e.target.value as ImageStyle["head"] })}>
        <option value="triangle">▶ {t("三角形")}</option>
        <option value="open">❯ {t("開いた矢印")}</option>
        <option value="diamond">◆ {t("ひし形")}</option>
      </select>
    </label>}
    {arrow && <NumberField label="矢じりの大きさ" suffix=" ×" value={style.headScale} min={1} max={20}
      onCommit={headScale => update({ ...style, headScale })} />}
    <NumberField label="不透明度" value={Math.round(style.opacity * 100)} min={0} max={100} suffix="%"
      onCommit={opacity => update({ ...style, opacity: opacity / 100 })} />
  </>;
}

const groups = [
  ["select"], ["rect", "rounded", "ellipse", "triangle", "polygon"],
  ["line", "arrow", "doubleArrow"], ["pen", "marker"], ["text"],
] as const;

type DrawingProps = { editor: ImageController; drawing: DrawingController };

export function DrawTools({ editor: { view, apply }, drawing }: DrawingProps) {
  const { tool, choose, select } = drawing;
  return <>
    <div className="ie-tools" role="toolbar" aria-label={t("描画")}>
      {groups.map(group => <div className="ie-tool-group" key={group[0]}>
        {group.map(key => {
          const [icon, label] = toolIcons[key];
          return <Button key={key} data-tool={key} label={label} icon={icon} aria-pressed={tool === key}
            onClick={() => choose(key)} />;
        })}
      </div>)}
    </div>
    <section>
      <h3>{t("レイヤー")} · {view.items.length}</h3>
      <div className="ie-layers">
        {view.items.slice().reverse().map(item => {
          const [Icon] = toolIcons[item.tool];
          return <div className="ie-row" key={item.id} data-item={item.id} role="group" aria-label={nameOf(item)}
            onContextMenu={event => { event.preventDefault(); drawing.context(item.id, event.clientX, event.clientY); }}>
            <button type="button" aria-pressed={item.id === view.selection?.id} onClick={() => select(item.id)} onDoubleClick={() => { if (item.tool === "text") select(item.id, true); }}>
              <Icon size={15} aria-hidden /><span dir="auto">{nameOf(item)}</span>
            </button>
            <Button icon={item.visible ? Eye : EyeOff} label={item.visible ? "非表示にする" : "表示する"}
              onClick={() => void apply({ kind: "visibility", id: item.id })} />
            <Button icon={item.locked ? Lock : LockOpen} label={item.locked ? "ロックを解除" : "ロック"}
              onClick={() => void apply({ kind: "lock", id: item.id })} />
          </div>;
        })}
      </div>
      {!view.items.length && <p>{t("図形や文字を追加すると、ここで選び直して編集できます。")}</p>}
    </section>
  </>;
}

function TransformPanel({ editor: { view, apply }, item }: { editor: ImageController; item: ImageItem }) {
  const rect = itemBounds(item, new DOMMatrix(view.matrix));
  const move = (matrix: DOMMatrix) => void apply({ kind: "transform", id: item.id, matrix: asMatrix(matrix) });
  return <PropertyPopup label="位置とサイズ" trigger={<Move size={16} aria-hidden />}>{() => <>
    <strong>{t("位置とサイズ")}</strong>
    <div className="ie-grid">
      {(["x", "y", "w", "h"] as const).map((key, i) =>
        <NumberField label={["X", "Y", "幅", "高さ"][i]} value={rect[key]} key={key} min={i < 2 ? undefined : 1}
          onCommit={value => {
            const m = new DOMMatrix();
            if (key === "x" || key === "y") move(m.translate(key === "x" ? value - rect.x : 0, key === "y" ? value - rect.y : 0));
            else if (item.tool === "text") move(around(rect, m.scale(value / rect[key])));
            else move(around(rect, m.scale(key === "w" ? value / rect.w : 1, key === "h" ? value / rect.h : 1)));
          }} />)}
    </div>
    <NumberField label="回転" suffix=" (°)" min={-360} max={360} value={0}
      onCommit={degrees => move(around(center(rect), new DOMMatrix().rotate(degrees)))} />
  </>}</PropertyPopup>;
}

export function PropertyBar({ editor, drawing, getAnchor, screen, hidden }: DrawingProps & {
  getAnchor: () => ImageRect | null; screen: { w: number; h: number }; hidden: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const { target, propertyTool: tool, propertyStyle, update, caption, perform } = drawing;
  const visible = tool && !target?.locked && target?.visible !== false;
  const handles = drawing.tool === "select" && !caption.draft;
  useLayoutEffect(() => {
    const node = root.current;
    if (!visible || !node) return;
    const place = () => {
      const anchor = getAnchor();
      const w = node.offsetWidth, h = node.offsetHeight;
      const edge = 7;
      const center = anchor ? anchor.x + anchor.w / 2 : screen.w / 2;
      const x = Math.max(edge, Math.min(screen.w - edge - w, center - w / 2));
      const above = anchor ? anchor.y - h - (handles ? 42 : 14) : edge;
      const below = anchor ? anchor.y + anchor.h + (handles ? 18 : 14) : edge;
      const y = above >= edge ? above : below + h <= screen.h - edge ? below : edge;
      node.style.left = x + "px";
      node.style.top = Math.max(edge, Math.min(y, screen.h - h - edge)) + "px";
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(node);
    if (caption.input.current) observer.observe(caption.input.current);
    return () => observer.disconnect();
  }, [getAnchor, handles, screen, visible, caption.input]);
  if (!visible || !tool) return null;
  const index = editor.view.items.findIndex(i => i.id === target?.id);
  return <div ref={root} className="ie-bar" role="group" aria-label={t("描画の設定")}
    style={{ visibility: hidden ? "hidden" : undefined, maxHeight: Math.max(50, screen.h - 14) }}
    onPointerDown={event => {
      // Button commands preserve the text selection. Inputs and selects still
      // receive focus for normal keyboard editing and native color dialogs.
      if (caption.draft && document.activeElement === caption.input.current &&
        (event.target as Element).closest("button")) event.preventDefault();
    }}>
    {drawing.tool !== "select" && !caption.draft &&
      <Button icon={Plus} label="中央に追加" onClick={drawing.insertCentered} />}
    <MarkStyle tool={tool} style={propertyStyle} update={update} />
    {target && !caption.draft && <div className="ie-object-actions">
      <TransformPanel editor={editor} item={target} />
      <Button icon={ArrowUp} label="前面へ" disabled={index === editor.view.items.length - 1} onClick={() => perform("up")} />
      <Button icon={ArrowDown} label="背面へ" disabled={index === 0} onClick={() => perform("down")} />
      <Button icon={CopyPlus} label="複製" command="image.duplicate" onClick={() => perform("duplicate")} />
      <Button icon={Trash2} label="削除" command="image.delete" onClick={() => perform("delete")} />
    </div>}
  </div>;
}
