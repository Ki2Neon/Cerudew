# Cerudew Manual

## 目的

- 対象は書式ツールバー、直接記述、補完、警告、プレビュー、印刷
- [複数行とグループ記法](cerudew-user-manual.md#複数行とグループ記法) と [補完と入力操作](cerudew-user-manual.md#補完と入力操作) を掲載
- 根拠:
  - `crates/cerudew-core/src/render_markdown_preview.rs`
  - `crates/cerudew-core/src/cerudew_param_schema.rs`
  - `crates/cerudew-core/src/cerudew_syntax.rs`
  - `src/features/cerudew-completion/schema/cerudew-param-schema.json`
  - `src/features/cerudew-completion/core/validateCerudewDirective.ts`
  - `src/ui/components/MarkdownPreview.tsx`
  - `markdown_test/*.md`

## 文書構成

| File | 内容 |
| --- | --- |
| [利用マニュアル](cerudew-user-manual.md) | ツールバー・記法の使い方と注意点 |
| [インライン表と表計算](inline-tables.md) | セル操作・数式・表ごとの履歴とファイル参照 |
| [表計算の関数一覧](cerudew-table-functions.md) | 引数・実行例・計算結果 |
| [パラメータ一覧](cerudew-parameter-reference.md) | 正規名と括弧を使った表記、全項目の値・適用範囲・旧記法からの移行 |
| [処理範囲と検証](cerudew-current-usage-report.md) | 解析・描画・用紙・印刷と定義の更新方法 |

## 最短例

```markdown
<!-- cerudew color:#c00 font(size:14pt weight:bold) -->
重要本文

<!-- cerudew {
  page(size:A4 direction:horizontal margin:15mm)
-->
<!-- cerudew { page_role:footer align:center -->
{{page}} / {{total}}
<!-- cerudew } -->
# 横向きページ
<!-- cerudew } -->
```

## 重要原則

- 設定は Markdown 本文の `<!-- cerudew ... -->` に書く。`cerudew` は `c` と省略できる
- 括弧は名前の共通部分をまとめる。`font(size:14pt)` と `font_size:14pt` は同じ意味
- 単発指定は直後のブロックに適用。空行で失効
- 範囲指定は `<!-- cerudew { ... -->` から `<!-- cerudew } -->` まで適用
- 用紙指定は用紙プレビューと印刷で確認
- 無効な値や未知のキーは描画時に無視し、編集欄で警告
