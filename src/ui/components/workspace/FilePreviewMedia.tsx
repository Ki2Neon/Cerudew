import { Pause, Play, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { workspaceAssetUrl, workspaceVideoBlob } from "../../../adapters/tauri/workspaceMedia";
import type { WorkspacePreview } from "../../../contracts/generated";
import { t } from "../../../i18n";

// The fitted element itself is the zoom and pan target. Letterboxing stays
// outside it so a portrait image can be dragged all the way to either edge.
function setAspect(target: HTMLElement, width: number, height: number) {
  if (width && height) target.style.setProperty("--fw-media-aspect", String(width / height));
}

function Video({ url, onError }: { url: string; onError: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [duration, setDuration] = useState(0);
  const [position, setPosition] = useState(0);
  const playLabel = t(playing ? "一時停止" : "再生");
  const soundLabel = t(muted ? "ミュートを解除" : "ミュート");
  const Playback = playing ? Pause : Play;
  const Sound = muted ? VolumeX : Volume2;

  function togglePlayback() {
    const video = ref.current;
    if (!video) return;
    if (!video.paused) video.pause();
    else void video.play().catch((error: unknown) => {
      // A quick pause or a new selection can interrupt a pending play().
      if (ref.current === video && !(error instanceof DOMException && error.name === "AbortError"))
        setPlaying(false);
    });
  }
  return (
    <>
      <div className="fw-pixels">
        <video
          ref={ref}
          src={url}
          muted={muted}
          playsInline
          preload="metadata"
          onLoadedMetadata={({ currentTarget: video }) => setAspect(video, video.videoWidth, video.videoHeight)}
          onDurationChange={({ currentTarget: video }) => setDuration(Number.isFinite(video.duration) ? video.duration : 0)}
          onTimeUpdate={(e) => setPosition(e.currentTarget.currentTime)}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onVolumeChange={(e) => setMuted(e.currentTarget.muted)}
          onError={onError}
        />
      </div>
      <div className="fw-bar fw-video-tools">
        <button type="button" title={playLabel} aria-label={playLabel} onClick={togglePlayback}>
          <Playback className="fw-icon" aria-hidden="true" />
        </button>
        <input
          type="range"
          min={0}
          max={duration}
          step="any"
          value={position}
          disabled={!duration}
          aria-label={t("再生位置")}
          onChange={(e) => {
            const time = e.currentTarget.valueAsNumber;
            if (ref.current) ref.current.currentTime = time;
            setPosition(time);
          }}
        />
        <button type="button" title={soundLabel} aria-label={soundLabel} onClick={() => setMuted(!muted)}>
          <Sound className="fw-icon" aria-hidden="true" />
        </button>
      </div>
    </>
  );
}

export function FilePreviewMedia({ data }: { data: WorkspacePreview }) {
  const [url, setUrl] = useState(data.kind === "pdf" ? data.content : null);
  const [broken, setBroken] = useState(false);
  const [fallback, setFallback] = useState<"direct" | "confirm" | "load">("direct");
  const [loaded, setLoaded] = useState(0);
  useEffect(() => {
    if (data.kind === "pdf" || fallback === "confirm") return;
    const controller = new AbortController();
    const { signal } = controller;
    let objectUrl: string | undefined;
    void workspaceAssetUrl(data)
      .then(async (source) => {
        if (signal.aborted) return;
        if (fallback === "direct") {
          setUrl(source);
          return;
        }
        const video = await workspaceVideoBlob(source, data.size, signal, setLoaded);
        if (signal.aborted) return;
        objectUrl = URL.createObjectURL(video);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!signal.aborted) setBroken(true);
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [data, fallback]);
  if (broken) return <span role="alert">{t("プレビューを表示できません。")}</span>;
  if (fallback === "confirm")
    return <button type="button" onClick={() => setFallback("load")}>{t("動画全体を読み込む")}</button>;
  if (!url && fallback === "load")
    return <span role="status">{Math.floor((loaded / data.size) * 100)}%</span>;
  if (!url) return null;
  if (data.kind === "video")
    return (
      <Video
        url={url}
        onError={() => {
          if (fallback !== "direct" || !data.size) {
            setBroken(true);
            return;
          }
          setUrl(null);
          setFallback(data.size > 64 * 1024 * 1024 ? "confirm" : "load");
        }}
      />
    );
  return (
    <div className="fw-pixels">
      <img
        src={url}
        alt={data.name}
        draggable={false}
        onError={() => setBroken(true)}
        onLoad={({ currentTarget: image }) => setAspect(image, image.naturalWidth, image.naturalHeight)}
      />
    </div>
  );
}
