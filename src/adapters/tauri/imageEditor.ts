import { Channel, convertFileSrc, invoke } from "@tauri-apps/api/core";
import type {
  ImageDraft, ImageIntent, ImagePatch, ImageProgress, ImageSaved, ImageSaveMode,
  ImageSettings, ImageSource, ImageStyle, ImageTool,
} from "../../contracts/generated";
import { invokeTauriCommand, toCommandErrorMessage } from "../../infra/tauriCommand";
export { loadNativeEditFonts } from "../../infra/editorPreferences";

const failure = "画像の編集に失敗しました。";
export type Sample = [number, number, number];
type Session = Pick<ImagePatch, "token" | "revision">;
type Job = { operation: string; progress: (stage: string) => void };

function channel({ operation, progress }: Job) {
  const events = new Channel<ImageProgress>();
  events.onmessage = (message) => {
    if (message.operation === operation) progress(message.stage);
  };
  return { operation, events };
}

// Little endian payload shared with image_stroke. No pixels, point objects or
// growing JSON arrays travel across the bridge during pointer movement.
export function packStroke(session: Session, tool: ImageTool, style: ImageStyle, samples: Sample[]) {
  const header = new TextEncoder().encode(JSON.stringify({ ...session, tool, style }));
  const bytes = new Uint8Array(4 + header.length + samples.length * 12);
  const data = new DataView(bytes.buffer);
  data.setUint32(0, header.length, true);
  bytes.set(header, 4);
  let cursor = 4 + header.length;
  for (const point of samples) {
    for (const value of point) {
      data.setFloat32(cursor, value, true);
      cursor += 4;
    }
  }
  return bytes;
}

export const imageGateway = {
  open(source: ImageSource) {
    return invokeTauriCommand<ImagePatch>("image_open", { source }, failure);
  },
  prepareBackground(token: string) {
    return invokeTauriCommand<void>("image_prepare_background", { token }, failure);
  },
  apply(session: Session, intent: ImageIntent, job: Job) {
    return invokeTauriCommand<ImagePatch>("image_apply", { ...session, intent, ...channel(job) }, failure);
  },
  async stroke(session: Session, tool: ImageTool, style: ImageStyle, samples: Sample[]) {
    const data = packStroke(session, tool, style, samples);
    const trace = { command: "image_stroke", sessionId: session.token.slice(0, 8),
      operationId: "stroke", revision: session.revision, byteLength: data.byteLength };
    console.info("[cerudew:ipc] begin", trace);
    try {
      const patch = await invoke<ImagePatch>("image_stroke", data);
      console.info("[cerudew:ipc] end", { ...trace, resultRevision: patch.revision });
      return patch;
    } catch (error) {
      console.error("[cerudew:ipc] error", trace);
      throw new Error(toCommandErrorMessage(error, failure));
    }
  },
  preview(session: Session, generation: number, settings: ImageSettings, trim = false) {
    return invokeTauriCommand<ImageDraft>("image_preview", { ...session, generation, settings, trim }, failure);
  },
  angle(token: string, operation: string, line?: number[]) {
    return invokeTauriCommand<number | null>("image_angle", { token, operation, line }, failure);
  },
  save(session: Session, mode: ImageSaveMode, job: Job) {
    return invokeTauriCommand<ImageSaved | null>("image_save", { ...session, mode, ...channel(job) }, failure);
  },
  cancel(token: string, operation: string) {
    return invokeTauriCommand<void>("image_cancel", { token, operation }, failure);
  },
  close(token: string, discard: boolean) {
    return invokeTauriCommand<void>("image_close", { token, discard }, failure);
  },
  url(token: string, layer: "original" | "mark" | "draft" | "fit" | "tile" | "uncropped",
    version: number, x = 0, y = 0) {
    return convertFileSrc([token, layer, version, x, y].join("."), "cerudewimg");
  },
};
