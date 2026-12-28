import { t } from "../../../i18n";

const messages: Record<string, string> = {
  invalid_name: "ファイル名が無効です。",
  invalid_path: "無効なパスです。",
  different_volume: "別のドライブへの相対リンクは作成できません。",
  editor_busy: "編集中のため操作できません。",
  operation_busy: "別のファイル操作が進行中です。",
  cancelled: "キャンセルしました。",
  protected_root: "登録ルートは移動・削除できません。",
  cyclic_transfer: "フォルダーの中に自身を移動・コピーできません。",
  unsafe_overwrite: "上書きできない項目が含まれます。",
  stale_session: "編集中の文書が変更されました。",
  external_document_changed: "外部で変更された文書があります。",
  open_destination: "開いている文書には上書きできません。",
  executable_blocked: "実行ファイルはOSで開いてください。",
  recovery_required: "ファイル操作の復旧が必要です。",
  link_or_device: "リンクまたは特殊ファイルは対象外です。",
  root_changed: "フォルダーを開けません。",
  stale_selection: "選択した項目が見つかりません。",
  clipboard_unavailable: "クリップボードを利用できません。",
  stale_drop: "ファイルをもう一度ドロップしてください。",
  stale_rename: "移動先が変更されました。最新の状態を確認してください。",
  invalid_root: "このフォルダーは登録できません。",
  unknown_root: "登録フォルダーが見つかりません。",
  invalid_window: "編集ウィンドウで操作してください。",
  trash_unavailable: "ごみ箱を利用できないため削除を中止しました。",
  trash_worker: "ごみ箱を利用できないため削除を中止しました。",
  read_only: "読み取り専用の項目です。",
  empty_pdf: "PDFにページがありません。",
  invalid_pdfium_path: "PDF表示用のライブラリを読み込めません。",
  PDFium: "PDF表示用のライブラリを読み込めません。",
  PDF: "PDFを開けません。",
  name_exhausted: "別の名前を指定してください。",
  outside_root: "登録フォルダーの外にある項目です。",
  recovery_outside_root: "ファイル操作の復旧が必要です。",
  invalid_backup: "復旧データを読み込めません。",
  stage_failed: "ファイル操作に失敗しました。",
  stale_proposal: "編集中の文書が変更されました。",
  save_first: "先に文書を保存してください。",
};

export function workspaceError(value: unknown) {
  const text = value instanceof Error ? value.message : String(value);
  return text.replace(/(^|: |; )([A-Za-z_]+)(?=:|$)/gm, (raw, prefix, code) =>
    Object.prototype.hasOwnProperty.call(messages, code) ? prefix + t(messages[code]) : raw,
  );
}
