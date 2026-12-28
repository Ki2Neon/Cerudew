import { t } from "../../../i18n";
import { workspaceError } from "../workspace/workspaceError";

const messages: Record<string, string> = {
  empty_clipboard: "貼り付ける図形や文字がありません。",
  unsupported_reference: "保存済み文書のローカル画像を選択してください。",
  unsupported_image: "PNG、JPEG、WebP、BMP の静止画を選択してください。",
  animated_image: "アニメーション画像は編集できません。静止画を選択してください。",
  invalid_image: "画像を読み込めません。形式とファイルの状態を確認してください。",
  invalid_crop: "切り抜く範囲を画像内で指定してください。",
  invalid_model: "背景除去モデルを読み込めません。アプリを再インストールしてください。",
  no_subject: "被写体を判別できません。ブラシで背景を消せます。",
  sidecar_conflict: "編集データが画像と一致しません。表示中の画像から編集し、別名で保存してください。",
  image_changed: "画像か編集データが外部で変更されました。上書きせずに別名で保存してください。",
  image_too_large: "画像の容量が上限を超えています。",
  image_dimensions: "画像サイズが範囲外です。幅と高さを確認してください。",
  history_too_large: "編集履歴が上限を超えています。画像のみ書き出せます。",
  stale_image: "編集状態を再取得しました。もう一度操作してください。",
  stale_session: "文書が変更されました。プレビューを更新してから再試行してください。",
  link_changed: "画像は保存済みです。文書が変更されたためリンクを更新できませんでした。",
  locked_object: "ロックを解除してから編集してください。",
  invalid_transform: "大きさと位置を確認してください。",
  invalid_object: "文字数、大きさ、図形の頂点数を確認してください。",
  encode_error: "画像を書き出せません。別の形式を選択してください。",
};

export function imageError(error: unknown) {
  const code = error instanceof Error ? error.message : String(error);
  return Object.prototype.hasOwnProperty.call(messages, code) ? t(messages[code]) : workspaceError(error);
}
