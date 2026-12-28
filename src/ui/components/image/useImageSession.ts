import { useCallback, useEffect, useRef, useState } from "react";
import { imageGateway as gateway, type Sample } from "../../../adapters/tauri/imageEditor";
import type { ImageIntent, ImagePatch, ImageSaved, ImageSaveMode, ImageSettings, ImageStyle, ImageTool } from "../../../contracts/generated";
import { t } from "../../../i18n";
import { imageError } from "./imageError";
import type { ImageDraft } from "../../../contracts/generated";

type Job = { operation: string; progress: (stage: string) => void };
type Work = { operation: string; stage: string };
const stages: Record<string, string> = {
  model: "モデルを読み込み中", inference: "被写体を検出中", matte: "輪郭を調整中",
  angle: "傾きを検出中", render: "画像を描画中", write: "ファイルを保存中", cancel: "中止しています",
};

// Rust computes the delta. The view only updates changed elements and
// preserves raster keys for unchanged or repositioned objects.
export function projectPatch(current: ImagePatch, patch: ImagePatch): ImagePatch {
  if (current.token !== patch.token || current.revision > patch.revision) return current;
  const next = { ...patch, selection: patch.selectionChanged ? patch.selection : current.selection };
  if (patch.photo === current.photo) {
    next.matrix = current.matrix;
    next.settings = current.settings;
  }
  if (!patch.order && !patch.items.length) return { ...next, items: current.items };
  const items = new Map(current.items.map(item => [item.id, item]));
  for (const item of patch.items) items.set(item.id, item);
  return { ...next, items: patch.order ? patch.order.map(id => items.get(id)!) : Array.from(items.values()) };
}

function session({ token, revision }: ImagePatch) {
  return { token, revision };
}

export type ImageController = ReturnType<typeof useImageSession>;

export function useImageSession(initial: ImagePatch, afterSave: (result: ImageSaved) => Promise<void>) {
  const [view, setView] = useState(initial);
  const [work, setWork] = useState<Work | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [changing, setChanging] = useState(0);
  const [draft, setDraft] = useState<ImageDraft | null>(null);
  const active = useRef(initial);
  const queue = useRef(Promise.resolve());
  const timer = useRef<number | undefined>(undefined);
  const generation = useRef(0);
  const pending = useRef<{ settings: ImageSettings; trim: boolean } | null>(null);

  const clearDraft = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    pending.current = null;
    generation.current++;
    setDraft(null);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const preview = useCallback((settings: ImageSettings, trim = false) => {
    pending.current = { settings, trim };
    if (timer.current !== undefined) return;
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      const id = ++generation.current;
      const base = active.current;
      const request = pending.current!;
      void gateway.preview(session(base), id, request.settings, request.trim).then(result => {
        if (generation.current === id && active.current.revision === base.revision) setDraft(result);
      }).catch(() => {
        if (generation.current === id) setDraft(null);
      });
    }, 50);
  }, []);

  const receive = useCallback((patch: ImagePatch) => {
    active.current = projectPatch(active.current, patch);
    setView(active.current);
    clearDraft();
  }, [clearDraft]);

  // A blur can finish editing a text object immediately before Save/Undo.
  // Serialize both intents and use the revision acknowledged by Rust.
  const run = useCallback(<T,>(fn: (base: ImagePatch, job: Job) => Promise<T>, stage?: string) => {
    const result = queue.current.then(async () => {
      const operation = crypto.randomUUID();
      const job = { operation, progress: (next: string) => setWork(prev =>
        prev?.operation === operation && (prev.stage !== "cancel" || next === "write") ? { operation, stage: next } : prev) };
      setError("");
      setNotice("");
      if (stage) setWork({ operation, stage });
      try {
        return await fn(active.current, job);
      } catch (cause) {
        clearDraft();
        const code = cause instanceof Error ? cause.message : "";
        if (code === "cancelled") setNotice(t("キャンセルしました。"));
        else {
          if (code === "stale_image") {
            const snapshot = await gateway.apply(session(active.current), { kind: "snapshot" }, job).catch(() => null);
            if (snapshot) receive(snapshot);
          }
          setError(imageError(cause));
        }
        return undefined;
      } finally {
        if (stage) setWork(null);
      }
    });
    queue.current = result.then(() => {});
    return result;
  }, [clearDraft, receive]);

  const apply = useCallback((intent: ImageIntent) => run(async (base, job) => {
    const patch = await gateway.apply(session(base), intent, job);
    receive(patch);
    return active.current;
  }, intent.kind === "segment" ? "model" : undefined), [receive, run]);

  const change = useCallback((id: number, before: ImageStyle, value: ImageStyle) => {
    // Keep Save actionable across the blur -> click interval while the native
    // editor is measuring text. The queue ensures the accepted revision wins.
    setChanging(count => count + 1);
    return run(async (base, job) => {
      const current = base.selection;
      if (current?.id !== id) return;
      // A second field can commit before the previous native response arrives.
      // Merge only its touched keys into the acknowledged style.
      const changed = Object.fromEntries(Object.entries(value).filter(([key, next]) => before[key as keyof ImageStyle] !== next));
      const patch = await gateway.apply(session(base), {
        kind: "change", id, style: { ...current.style, ...changed }, text: current.text,
      }, job);
      receive(patch);
    }).finally(() => setChanging(count => count - 1));
  }, [receive, run]);

  const stroke = useCallback((tool: ImageTool, style: ImageStyle, samples: Sample[]) =>
    run(async (base) => receive(await gateway.stroke(session(base), tool, style, samples))), [receive, run]);

  const suggest = useCallback((line?: number[]) => run(async (base, job) => {
    const angle = await gateway.angle(base.token, job.operation, line);
    if (angle === null) setNotice(t("傾きを検出できません。水平にしたい線を引いてください。"));
    return angle;
  }, "angle"), [run]);

  const save = useCallback((mode: ImageSaveMode) => run(async (base, job) => {
    const result = await gateway.save(session(base), mode, job);
    if (!result) return false;
    receive(result.patch);
    setNotice(`${t(mode === "export" ? "書き出しました" : result.converted ? "透過PNGを保存しました" : "保存しました")} · ${result.name}`);
    await afterSave(result);
    return true;
  }, "render"), [afterSave, receive, run]);

  const cancel = () => {
    if (!work || work.stage === "write" || work.stage === "cancel") return;
    setWork({ ...work, stage: "cancel" });
    void gateway.cancel(view.token, work.operation).catch(e => setError(imageError(e)));
  };
  const close = useCallback((discard: boolean) => run(async base => {
    await gateway.close(base.token, discard);
    return true;
  }), [run]);
  const dirty = useCallback(async () => {
    await queue.current;
    return active.current.dirty;
  }, []);
  return {
    view, draft, work, error, notice, setNotice, setError, apply, change, preview, clearDraft, stroke, suggest, save,
    cancel, close, dirty, changing: changing > 0, progress: work ? t(stages[work.stage]) : null,
  };
}
