import { Box, CirclePlay, RotateCcw, ZoomIn } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Lightbox } from "./Lightbox";
import image from "./assets/poster.svg";
import videoCover from "./assets/motion.jpg";
import video from "./assets/motion.webm";
import modelCover from "./assets/gears.png";
import model from "./assets/gears.glb?url";
import "./media.css";

const examples = [
  { kind: "image", icon: ZoomIn, label: "画像を拡大", title: "ワークショップのポスター", cover: image },
  { kind: "video", icon: CirclePlay, label: "動画を再生", title: "色と形のアニメーション", cover: videoCover },
  { kind: "model", icon: Box, label: "3Dモデルを回す", title: "歯車の3Dモデル", cover: modelCover },
] as const;

// Share the document viewer's controls and lighting. The landing page never
// persists a camera or starts a WebGL context before the example is opened.
function ModelExample() {
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<HTMLDivElement>(null);
  const reset = useRef<() => void>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;
    void import("../adapters/browser/browserModelRenderer").then(renderer => {
      if (disposed) return;
      cleanup = renderer.prepareCerudewModelViewers(host.current!, {
        persistCameraSnapshots: false, restoreCameraSnapshots: false, forceEagerLoading: true,
      });
      reset.current = () => renderer.resetCerudewModelViewerCamera(viewer.current!);
    }).catch(() => { if (!disposed) setFailed(true); });
    return () => { disposed = true; cleanup?.(); };
  }, []);

  return <div ref={host} className="model-example">
    <div ref={viewer} className="cerudew-model-viewer" role="group" aria-label="回転できる歯車"
      data-cerudew-model-display-src={model} data-cerudew-model-light-preset="studio"
      data-cerudew-model-camera-yaw="158" data-cerudew-model-camera-pitch="47" data-cerudew-model-camera-zoom="1.22">
      <img src={modelCover} alt="青と黄色の歯車の組み合わせ" />
      <div className="cerudew-model-canvas" />
      <span className="cerudew-model-status" role="status">{failed ? "3Dモデルを読み込めませんでした。" : "読み込み中…"}</span>
    </div>
    <div className="model-controls">
      <span>ドラッグで回転</span>
      <button onClick={() => reset.current?.()}><RotateCcw size={16} />視点をリセット</button>
    </div>
  </div>;
}

export function Media() {
  const [active, setActive] = useState<typeof examples[number] | null>(null);
  return <section className="section media" aria-labelledby="media-heading">
    <p className="eyebrow" lang="en">Interactive media</p>
    <h2 id="media-heading">画像も、動画も、3Dも。</h2>
    <p className="section-intro">資料を読みながら、気になるところを拡大したり、角度を変えたり。</p>
    <div className="media-grid">
      {examples.map(example => <button key={example.kind} onClick={() => setActive(example)} aria-haspopup="dialog">
        <img src={example.cover} alt="" loading="lazy" />
        <span><example.icon size={21} />{example.label}</span>
      </button>)}
    </div>
    {active && <Lightbox title={active.title} onClose={() => setActive(null)}>
      {active.kind === "image" && <div className="viewer-image" tabIndex={0}>
        <img src={image} alt="Design Workshop 6月14日、13時から15時まで、第2アトリエ" />
      </div>}
      {active.kind === "video" && <video src={video} poster={videoCover} aria-label={active.title}
        controls muted playsInline autoPlay />}
      {active.kind === "model" && <ModelExample />}
    </Lightbox>}
  </section>;
}
