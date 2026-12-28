import { useLayoutEffect, useMemo, useRef, type KeyboardEvent } from "react";
import { Check, Expand, Minus, Plus, RotateCw, Undo2, X } from "lucide-react";
import { imageGateway } from "../../../adapters/tauri/imageEditor";
import type { ImageRect } from "../../../contracts/generated";
import { t } from "../../../i18n";
import { Button } from "./Controls";
import { clamp, handles, itemBounds, markAt, type XY } from "./geometry";
import { Ghost, Mark, Photo } from "./ImageLayers";
import { InlineCaption, captionBox } from "./InlineCaption";
import { PropertyBar } from "./MarkPanels";
import type { DrawingController } from "./useDrawing";
import { isStroke, nameOf, panelTitle } from "./tools";
import { useGestures, type Gestures } from "./useGestures";
import { useViewport } from "./useViewport";

function Box({ rect, crop, proportional, label }: { rect: ImageRect; proportional: boolean; crop: boolean; label: string }) {
  // Keep the selected object's stroke visible under the control outline.
  const pad = crop ? 0 : 4;
  return <div className={crop ? "ie-box ie-crop" : "ie-box"} data-handle="move" aria-label={label}
    style={{ left: rect.x - pad, top: rect.y - pad, width: rect.w + 2 * pad, height: rect.h + 2 * pad }}>
    {handles.filter(key => !proportional || key.length === 2).map(key => <div key={key} data-handle={key} className="ie-handle" style={{
      left: key.includes("w") ? "0%" : key.includes("e") ? "100%" : "50%",
      top: key.includes("n") ? "0%" : key.includes("s") ? "100%" : "50%", cursor: key + "-resize",
      display: (key.length === 1 && (rect.w < 45 || rect.h < 45)) ? "none" : undefined,
    }} />)}
    {!crop && <div className="ie-rotate" data-handle="rotate" title={t("回転")}><RotateCw size={14} aria-hidden /></div>}
  </div>;
}

type StageProps = Gestures & { original: boolean; drawing: DrawingController };

export function Stage(props: StageProps) {
  const { editor, tool, style, original, drawing } = props;
  const { caption, target, panel } = drawing;
  const { view, draft } = editor;
  const { token, photo, settings } = view;
  const cropping = tool === "crop" && !original && !draft;
  const [width, height] = original ? view.source : cropping ? view.extent :
    [draft?.width ?? view.width, draft?.height ?? view.height];
  const viewport = useViewport(width, height);
  const { host, scale, offset, screen, zoom, fitView } = viewport;
  const actions = useGestures({ ...props, tool: original ? "pan" : tool }, viewport, width, height);
  const { ghost, transform, polygon, pan } = actions;
  const crop = actions.crop ?? settings.geometry.crop;
  const selected = tool === "select" && !original ? view.items.find(item => item.id === view.selection?.id && item.visible && !item.locked) : undefined;
  const matrix = useMemo(() => {
    if (cropping) {
      const r = settings.geometry.crop;
      return new DOMMatrix().translate(r.x * width, r.y * height)
        .scale(r.w * width / view.width, r.h * height / view.height).multiply(new DOMMatrix(view.matrix));
    }
    return new DOMMatrix(draft?.matrix ?? view.matrix);
  }, [cropping, draft, view.matrix, view.width, view.height, width, height, settings.geometry.crop]);
  const box = cropping ? { x: crop.x * width, y: crop.y * height, w: crop.w * width, h: crop.h * height } :
    selected ? itemBounds(selected, transform?.id === selected.id ? transform.matrix.multiply(matrix) : matrix) : null;
  const dpr = window.devicePixelRatio || 1;
  const long = Math.min(2048, Math.max(768, Math.ceil(Math.max(screen.w, screen.h) * dpr / 256) * 256));
  const src = original ? imageGateway.url(token, "original", 0) : draft ? imageGateway.url(token, "draft", draft.generation) :
    imageGateway.url(token, cropping ? "uncropped" : "fit", photo, long);
  const tiles = !original && !draft && !cropping && scale * dpr >= 0.9 && Math.max(width, height) > long;
  const last = useRef<{ time: number; id: number; x: number; y: number } | null>(null);
  const brush = useRef<HTMLDivElement>(null);

  const pointer = useRef<XY | null>(null);
  const editing = caption.draft && !original ? captionBox(caption.draft, target, view) : null;
  const anchor = target && !editing ? itemBounds(target, matrix) : null;
  if (anchor && target) {
    // The geometric selection box of a horizontal arrow is only one pixel
    // tall. Reserve its head (and the stroke) in the actual ink coordinate
    // system so that the floating controls do not cover it.
    const ink = new DOMMatrix(target.ink?.matrix);
    const paint = matrix.multiply(new DOMMatrix(target.matrix)).multiply(ink);
    const radius = (drawing.propertyStyle.thickness + (target.line?.headLength ?? 0)) / 2;
    const pad = radius * Math.hypot(paint.b, paint.d);
    anchor.y -= pad;
    anchor.h += 2 * pad;
  }
  const screenRect = (r: ImageRect) => ({
    x: offset.x + r.x * scale, y: offset.y + r.y * scale, w: r.w * scale, h: r.h * scale,
  });
  function propertyAnchor() {
    // Only the rendered textarea knows the height of its soft-wrapped lines.
    // Its client rect already includes rotation, pan and zoom.
    const input = caption.input.current?.getBoundingClientRect();
    if (input) return { ...viewport.local({ clientX: input.left, clientY: input.top }), w: input.width, h: input.height };
    return anchor ? screenRect(anchor) : null;
  }
  const toImage = (point: XY): [number, number] => [clamp(point.x, 0, width), clamp(point.y, 0, height)];
  const pastePosition = (): [number, number] => {
    const local = pointer.current;
    const p = local && viewport.at(local);
    if (p && p.x >= 0 && p.y >= 0 && p.x < width && p.y < height) return [p.x, p.y];
    const a = viewport.at({ x: 0, y: 0 }), b = viewport.at({ x: screen.w, y: screen.h });
    return toImage({ x: (Math.max(0, a.x) + Math.min(width, b.x)) / 2,
      y: (Math.max(0, a.y) + Math.min(height, b.y)) / 2 });
  };
  useLayoutEffect(() => {
    drawing.cursor.current = pastePosition;
    drawing.abort.current = actions.abort;
    return () => { drawing.cursor.current = null; drawing.abort.current = null; };
  });
  function contextAt(point: XY, clientX: number, clientY: number) {
    // Marks ignore pointer input in continuous drawing mode. Find the topmost
    // object in local coordinates even when the current tool is a pen.
    drawing.context(markAt(view.items, matrix, point, scale, true), clientX, clientY, toImage(point));
  }
  function keyDown(event: KeyboardEvent) {
    if (panel === "draw" && !original && (event.key === "ContextMenu" || event.key === "F10" && event.shiftKey)) {
      event.preventDefault();
      const rect = host.current!.getBoundingClientRect();
      const [x, y] = pastePosition();
      drawing.context(target?.id ?? null, rect.left + offset.x + x * scale, rect.top + offset.y + y * scale, [x, y]);
      return;
    }
    if (event.key === "Escape" && actions.abort()) {
      event.preventDefault();
      event.stopPropagation();
    } else if (event.code === "Space") {
      event.preventDefault();
      actions.setPan(true);
    } else if (event.key === "=" || event.key === "+") zoom(scale * 1.25);
    else if (event.key === "-") zoom(scale / 1.25);
    else if (event.key === "0") fitView();
    else if (polygon.length && event.key === "Enter") actions.finishPolygon();
    else if (polygon.length && event.key === "Backspace") {
      event.preventDefault();
      event.stopPropagation();
      actions.stepBack();
    }
  }

  return <div className="ie-stage">
    <div className="ie-viewport" ref={host} tabIndex={0} role="group" aria-label={t("編集キャンバス")}
      data-tool={original || pan ? "pan" : tool} onContextMenu={event => {
        event.preventDefault();
        if (!original && panel === "draw") contextAt(viewport.at(viewport.local(event)), event.clientX, event.clientY);
      }}
      onPointerDown={event => {
        if (event.button > 1) return;
        pointer.current = viewport.local(event);
        const el = event.target as HTMLElement;
        const id = tool !== "select" || original ? null : el.closest("[data-handle]") ? selected?.id ?? null :
          markAt(view.items, matrix, viewport.at(pointer.current), scale, false);
        const previous = last.current;
        if (tool === "select" && id && previous?.id === id && event.timeStamp - previous.time < 450 &&
          Math.hypot(previous.x - event.clientX, previous.y - event.clientY) < 5 &&
          view.items.some(item => item.id === id && item.tool === "text" && !item.locked)) {
          last.current = null;
          props.select(id, true);
          return;
        }
        last.current = id ? { time: event.timeStamp, id, x: event.clientX, y: event.clientY } : null;
        actions.down(event, id);
      }}
      onPointerMove={event => {
        pointer.current = viewport.local(event);
        if (brush.current) {
          const { x, y } = viewport.local(event);
          brush.current.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
          brush.current.hidden = event.pointerType === "touch";
        }
        actions.move(event);
      }} onPointerLeave={() => { pointer.current = null; if (brush.current) brush.current.hidden = true; }}
      onPointerUp={actions.up} onPointerCancel={actions.cancel}
      onLostPointerCapture={actions.cancel} onDoubleClick={() => { if (tool === "polygon") actions.finishPolygon(); }}
      onKeyDown={keyDown} onKeyUp={e => { if (e.code === "Space") actions.setPan(false); }}
      onBlur={() => actions.setPan(false)}
      onWheel={event => zoom(scale * Math.exp(-event.deltaY * 0.002), viewport.local(event))}>
      {screen.w > 0 && <>
        <div className="ie-frame" style={{ width, height, transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }}>
          <Photo src={src} tiles={tiles} viewport={viewport} view={view} error={editor.setError} />
          {!original && view.items.map(item => item.visible && item.id !== caption.draft?.id &&
            <Mark key={item.id} item={item} token={token} matrix={matrix} zoom={scale * dpr}
              gesture={transform?.id === item.id ? transform.matrix : undefined}
              selection={view.selection?.id === item.id ? view.selection : null} />)}
          {editing && <InlineCaption caption={caption} box={editing} done={() => {
            void caption.commit();
            host.current?.focus({ preventScroll: true });
          }} />}
          {!original && <Ghost points={polygon.length ? polygon : ghost} tool={tool} style={style} zoom={scale} />}
        </div>
        {box && !editing && <Box crop={cropping} proportional={selected?.tool === "text"} label={selected ? nameOf(selected) : panelTitle("crop")}
          rect={screenRect(box)} />}
      </>}
      {original && <span className="ie-badge">{t("元の画像")}</span>}
      {isStroke(tool) && !original && !pan && <div ref={brush} className="ie-brush" aria-hidden
        style={{ width: Math.max(3, style.thickness * scale), height: Math.max(3, style.thickness * scale) }} />}
      {(tool === "baseline" || tool === "text" || tool === "polygon") && !editing && !original &&
        <span className="ie-badge">{t(tool === "baseline" ? "水平にしたい線を引いてください" :
          tool === "text" ? "文字を置く位置をクリック" : "頂点をクリックし、Enterで確定")}</span>}
    </div>
    {panel === "draw" && !original && !editor.work && screen.w > 0 &&
      <PropertyBar {...{ editor, drawing, screen }} getAnchor={propertyAnchor}
        hidden={!!transform || !!ghost.length || polygon.length > 0 || !!drawing.menu} />}
    <div className="ie-status">
      {polygon.length > 0 ? <div className="ie-row">
        <Button label="頂点を戻す" icon={Undo2} onClick={actions.stepBack} />
        <Button label="キャンセル" icon={X} onClick={actions.abort} />
        <Button label="確定" icon={Check} disabled={polygon.length < 3} onClick={actions.finishPolygon} show />
      </div> : <span>{Math.round(cropping ? crop.w * width : width)} × {Math.round(cropping ? crop.h * height : height)} px</span>}
      <div className="ie-row">
        <Button icon={Minus} label="縮小" onClick={() => zoom(scale / 1.25)} />
        <button type="button" onClick={() => zoom(1)} title={t("等倍")} aria-label={t("等倍")}>{Math.round(scale * 100)}%</button>
        <Button icon={Plus} label="拡大" onClick={() => zoom(scale * 1.25)} />
        <Button icon={Expand} label="全体を表示" aria-pressed={viewport.auto} onClick={fitView} />
      </div>
    </div>
  </div>;
}
