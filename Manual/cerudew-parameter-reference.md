# Cerudew パラメータ一覧

[書式ツールバーと入力例](cerudew-user-manual.md) / [グループ記法](#グループ記法) / [旧記法からの移行](#旧記法からの移行) / [全項目](#全項目)

行の先頭に `<!-- cerudew キー:値 -->` と書くと直後のブロックに適用される。`cerudew` は `c` と省略できる。ツールバーでは太字・斜体・下線・取り消し線と表の列揃えに Markdown を優先し、色や用紙設定などは Cerudew コメントを編集する。

```markdown
<!-- cerudew { font_family:"Yu Gothic" color:#193e68 -->
# 仕様書

これは<!-- c { font_weight:bold text_background:#fff2c4 -->重要<!-- } -->な条件。

<!-- cerudew margin:0 auto width:70mm -->
![寸法図](part.png)
<!-- cerudew } -->
```

## 指定方法と競合

- **文字**　開始と終了のコメントで本文の一部を囲む。`ruby` はこの範囲だけに指定できる。
- **単発**　直後の1ブロックに適用。コメントを続けると結合し、空行で失効する。対象外のキーが後続の別ブロックへ移動することはない。
- **範囲**　開始行 `<!-- cerudew { ... -->` と終了行 `<!-- cerudew } -->` で囲む。入れ子にでき、外側の指定は内側を抜けると復帰する。開始行の末尾に `}` を書いても閉じない。
- **定義**　`define` で再利用できる項目。`use` は同じ文書の前方で定義した書式を参照する。定義は改ページ後も有効。
- **用紙**　単独指定はその位置以降、範囲指定は囲んだ部分に適用。**詳細** で **文書全体** に適用すると、文書先頭の単独指定になり、終了コメントは付かない。本文サイズ・本文フォント・見出しフォントは同じ用紙内で変更できる。内容が収まらない場合は自動で次の用紙に続く。
- **改ページ**　用紙寸法・向き・余白や、ヘッダー・フッター・ページ番号の表示が変わるときに改ページする。非表示部分の書式変更、同じ値の再指定、空の範囲では改ページしない。`page_number_reset:true` は次の本文から新しい用紙で番号を振り直す。
- **優先順**　同一キーは最後の有効な指定が優先。対象に近い階層から解決し、同じ階層では直接指定が `use` より優先する。
- **下線**　初期設定の `_語_` と、設定に依存しない `<u>語</u>` に対応。`underline:true` は範囲や段落にも使える。継承した下線を一部で打ち消すには `underline:false` を使う。[アンダースコアの切替](cerudew-user-manual.md#アンダースコアの意味を切り替える) と [旧文書の斜体の変換](cerudew-user-manual.md#旧文書の斜体を保つ) を参照。
- **解除**　ボタンのオフは対象の記号を外し、継承を打ち消すときは Cerudew で無効化する。「直接書式をクリア」は選択範囲の太字・斜体・下線・取り消し線の記号、`<u>` タグと文字単位の Cerudew 指定を外す。「詳細 → 指定を削除」は選んだ Cerudew 項目だけを外す。
- **見出しリンク**　目次の有無にかかわらず見出しにIDが付く。同じ見出しが続く場合は、2つ目から末尾に `-1`、`-2` と連番が付く。

コード内、通常の複数行コメント内の記述は処理しない。無効値・未知のキーは描画に使わない。コメント内に `-->` を含めない。

## グループ記法

正規名の `_` で区切った共通部分を括弧の外に出せる。たとえば `font(size:12pt weight:bold)` は `font_size:12pt font_weight:bold` と同じ指定。グループ内でもキーを `_` でつないだまま書ける。

| 書き方 | 展開後の正規名と値 |
| --- | --- |
| `page(heading(font(family:Arial)))` | `page_heading_font_family:Arial` |
| `page(heading_font_family:Arial)` | `page_heading_font_family:Arial` |
| `page(margin:15mm(top:10mm bottom:20mm))` | `page_margin:15mm page_margin_top:10mm page_margin_bottom:20mm` |
| `margin:2mm(left:auto)` | `margin:2mm margin_left:auto` |
| `padding:2mm(x:4mm left:8mm)` | `padding:2mm padding_x:4mm padding_left:8mm` |
| `page(margin(inside:22mm))` | `page_margin_inside:22mm` |
| `block(background:#eef)` | `block_background:#eef` |
| `table(cell(padding:1mm(x:2mm)))` | `table_cell_padding:1mm table_cell_padding_x:2mm` |
| `3d(camera(position:1,2,3 target:0,0,0))` | `3d_camera_position:1,2,3 3d_camera_target:0,0,0` |

- 括弧だけの `page(margin(top:10mm))` は子項目だけを指定する。親にも値を指定する場合は `page(margin:15mm(top:10mm))` と書く。親に値を持てるのはその名前自体が公開項目のときだけ。
- 括弧はキーの共通部分をまとめる。本文を囲む範囲は `{` と `}` で指定する。ツールバーの分類名がそのまま入力できるとは限らない。たとえば 3D モデルの接頭辞は `3d`。
- 展開後のキーごとに値・対象・優先順位を判定する。`font_size:10pt font(size:12pt)` は重複し、最後の有効値 `12pt` が使われる。
- 括弧内には正規名の残りを書く。たとえば用紙の向きは `page(direction:horizontal)` と指定する。旧名 `orientation` は括弧内で使えない。未知のグループや閉じ括弧が不足したグループは描画時に無視される。
- 複数行に分ける場合は `<!--` と同じ行に `cerudew` または `c` を書く。`//` から行末、`/*` から `*/` までの指定は無効になる。[複数行の入力例と操作](cerudew-user-manual.md#複数行とグループ記法) を参照。

## 値の規則

編集欄ではキー、値の種類、数値と単位、括弧の深さが色分けされる。`color:#1769aa` のような固定色は色見本から変更できる。[Edit で色を変える](cerudew-user-manual.md#edit-で色を変える) を参照。

外側の `margin`・内側の `padding` は上・右・下・左の順で1〜4個の値を取る。一辺だけを変える場合は [四辺の余白](cerudew-user-manual.md#四辺の余白を個別に指定する) を参照。`x` は左右、`y` は上下にそれぞれ指定値を適用する。枠、用紙、ページ番号、ヘッダー、フッター、表セル、ガントバーのいずれも、同じ階層では個別の辺、軸、一括指定の順に優先する。子の指定は対象の辺だけを上書きする。

`ratio` は [表の列幅](cerudew-user-manual.md#表の列幅と揃え方を変える) または [レイアウトの各枠の幅・高さ](cerudew-user-manual.md#画像や表を比率で並べる) をコロン区切りで指定する。旧文書のカンマ区切りも使える。`ratio` は表の直前、配置範囲の開始行、またはその直前の単独行に書く。範囲に `ratio` だけを書くと横並びになる。`layout:col` は [用紙の残りを上下に分ける](cerudew-user-manual.md#用紙の残りを上下に分ける) 場合に使える。

`ratio` で分けた領域内では、段落の幅と高さは既定で内容に合う。[ブロックごとの寸法指定](cerudew-user-manual.md#枠ごとにブロックの位置を変える) が優先され、`%` は各領域を基準にする。ブロックを上下左右の中央に置くには `layout:row(align:center valign:center) ratio:1:1` と書く。`layout_align`・`layout_valign` はブロック全体、`align`・`valign` はその中の内容に作用する。

表の直前や配置範囲の開始行で `ratio` の候補を確定するか、`ratio:` と入力すると、列数や直下のブロック数に合わせて `1` が入る。空行なしで続く見出し・本文・画像・表などは合わせて1枠。同じ行に並べた画像や連続する画像を別の枠にするには、画像の間に空行を入れる。新しい列や項目には `1` を追加し、移動・削除時は対応する比率も更新する。`wrap:true` の繰り返し、共有定義、変更前から個数が合わない指定は維持する。

| 種類 | 形式と例 |
| --- | --- |
| 比率 | 単位なしは正の整数。固定長は正の数に `px` `pt` `pc` `mm` `cm` `in` を付ける。`ratio:1:1:1` は3等分、`ratio:10.5mm:1:2` は固定長と間隔を引いた残りを1対2で配分 |
| 長さ | `px` `%` `em` `rem` `vw` `vh` `vmin` `vmax` `mm` `cm` `in` `pt` `pc` の付いた非負値。単位のない整数は px |
| 物理長 | `px` `mm` `cm` `in` `pt` `pc` の付いた非負値。`page_margin:12mm` |
| 寸法 | 長さ、`auto`、内容に合わせる `fit`、用紙の残り領域を使う `page_fit`、縦横比を保って収める `page_fit_contain` |
| 余白 | 1値で全辺、2値で上下・左右、3値で上・左右・下、4値で上・右・下・左。表セルは2値まで、用紙余白は1値。ページ番号とガントバーは方向指定のみ |
| 色 | HEX、CSS 色名、`transparent`、[数値による色指定](#色の指定形式)、`currentColor`、変数名だけを渡す `var(--name)` |
| 角度 | 数値のみなら度数。`deg` `rad` `turn` も指定可 |
| 影 | `none` `false` で解除。`sm` `md` `lg` の3段階。`true` は `md`。`shadow:0 2px 8px #0003` も可 |
| 文字列 | 空白やコロンを含む場合は `"Yu Gothic"` のように引用符で囲む。`toc_title:""` は目次タイトルを非表示 |
| 識別子 | 半角英数字、`_`、`-`。例 `define:photo_large` |
| 動画の時刻 | `5s` `01:23.5` `01:02:03`。画像指定 `video_poster` があれば画像優先 |
| 数値 | 有限数。補完される候補は入力例。たとえば `3d_fov:42` も有効 |

### 色の指定形式

文字色、背景色、罫線、影などで共通の書式を使う。関数名と色名は大文字・小文字を区別しない。

| 形式 | 例 |
| --- | --- |
| HEX（3・4・6・8桁） | `#abc` `#abcd` `#112233` `#11223380`。4・8桁の末尾は不透明度 |
| 色名 | `red` `rebeccapurple` `transparent` |
| RGB・RGBA | `rgb(255, 0, 0)` `rgba(255, 0, 0, .5)` `rgb(100% 0% 0% / 50%)` |
| HSL・HSLA・HWB | `hsl(210deg 80% 50%)` `hsla(.5turn, 80%, 50%, .5)` `hwb(210 10% 20% / .8)` |
| Lab・LCH | `lab(60% 20 -30)` `lch(60% 40 270)` |
| OKLab・OKLCH | `oklab(70% .1 -.1)` `oklch(70% .2 250 / 80%)` |
| 色空間の指定 | `color(display-p3 1 .2 0)` `color(srgb-linear .2 .5 .8 / .7)` |

`color()` の色空間には `srgb`、`srgb-linear`、`display-p3`、`a98-rgb`、`prophoto-rgb`、`rec2020`、`xyz`（D65）、`xyz-d50`、`xyz-d65` を指定できる。色相は単位なしの度数、`deg`、`grad`、`rad`、`turn` に対応する。空白区切りでは不透明度の前に `/` を置く。影の例は `shadow:0 2px 8px oklch(40% .1 250 / 30%)`。

`currentColor` と `var(--name)` には色見本が付かない。式を含む値や `color-mix()` は Cerudew の色指定に使えない。

## 旧記法からの移行

旧文書を開くだけでは本文を書き換えない。**詳細 → 文書の旧記法を変換** で識別できる箇所を更新し、プレビューを確認して保存する。変換はまとめて元に戻せる。複数の解釈が可能な箇所は直接編集する。

| 旧表記 | 新しい指定 |
| --- | --- |
| `w` / `h` | `width` / `height` |
| `bg` / `background` | ブロックでは `block_background`、文字範囲では `text_background` |
| `background_color` | `text_background` |
| `3d_bg` | `3d_background` |
| `orientation` / `page_orientation` | `page_direction`。`portrait` は `vertical`、`landscape` は `horizontal` |

次の変更は自動変換の対象外。

- 旧 `text_align` と `text(align:値)` は廃止。ブロック内では横揃えに `align`、縦揃えに `valign` を使う。レイアウト内でも同じ。
- `object_position`・`pos`・`object(position:…)` は廃止。画像・動画の `pos:top_right` は `align:right valign:top` に書き換える。旧指定は警告して無視し、原稿は自動変更しない。
- `block_align`、`block_valign` と `block(align:… valign:…)` は廃止。分割領域内の配置には `layout_align` と `layout_valign` を使う。用紙内の縦位置は `page_valign` で決める。
- `layout_ratio`、`table_ratio`、`layout(ratio:…)`、`layout:row(ratio:…)`、`table(ratio:…)` は廃止。通常の `ratio:1:2` を使う。旧指定は警告して無視する。
- レイアウト全体の寸法・余白・装飾は開始行の直前に書く。開始行に書いた寸法・余白・装飾は直下の子に適用される。`layout_align` と `layout_valign` は下位にも引き継がれ、指定した軸だけを上書きできる。段落を各領域いっぱいに広げるには `width:100% height:100%` を指定する。[配置の指定例](cerudew-user-manual.md#枠ごとにブロックの位置を変える) を参照。

旧キー `3d_poster` と `3d_shadow` には描画機能がない。公開項目から除外し、入力時は警告する。文字色や下線だけの指定では段落幅は変わらない。内容幅に合わせる場合は `width:fit` を指定する。

## 全項目

先頭列の上段は正規名。下段がある項目はグループ記法でも指定できる。`値` は許容値に置き換える。既存の正規名を括弧付きの表記へ変換する必要はない。

「表示」は通常・用紙プレビュー、「印刷」は該当する表示モードからの印刷。用紙専用項目は用紙表示と用紙印刷に反映する。既定値の「—」は対象や継承元によって決まる項目、または指定がなければ動作しない項目。

<!-- generated-parameters -->

定義バージョン 34　公開パラメータ 150 件　グループ 52 件

### 文字

| 正規名・グループ記法 | 操作 | 許容値 | 既定値 | 指定方法 → 対象 | 反映先 | 条件 |
| --- | --- | --- | --- | --- | --- | --- |
| `color` | 文字色 | 色 | — | 単発・範囲・定義・文字 → 本文・見出し・表・目次 | 表示・印刷 | — |
| `text_background`<br>`text(background:値)` | 文字の背景色 | 色 | — | 単発・範囲・定義・文字 → 本文・見出し・表・目次 | 表示・印刷 | — |
| `font_weight`<br>`font(weight:値)` | 文字の太さ | `normal` `bold` `bolder` `lighter` `100` `200` `300` `400` `500` `600` `700` `800` `900` | — | 単発・範囲・定義・文字 → 本文・見出し・表・目次 | 表示・印刷 | — |
| `font_family`<br>`font(family:値)` | フォント | フォント名 | — | 単発・範囲・定義・文字 → 本文・見出し・表・目次 | 表示・印刷 | — |
| `font_style`<br>`font(style:値)` | 字体 | `normal` `italic` `oblique` | — | 単発・範囲・定義・文字 → 本文・見出し・表・目次 | 表示・印刷 | — |
| `underline` | 下線 | `true` / `false` | `false` | 単発・範囲・定義・文字 → 本文・見出し・表・目次 | 表示・印刷 | — |
| `strike` | 取り消し線 | `true` / `false` | `false` | 単発・範囲・定義・文字 → 本文・見出し・表・目次 | 表示・印刷 | — |
| `ruby` | ルビ | 読み仮名 | — | 文字・定義 → 本文 | 表示・印刷 | — |
| `letter_spacing`<br>`letter(spacing:値)` | 文字間隔 | 長さ | — | 単発・範囲・定義・文字 → 本文・見出し・表・目次 | 表示・印刷 | — |
| `font_size`<br>`font(size:値)` | 文字サイズ | 長さ | — | 単発・範囲・定義・文字 → 本文・見出し・表・目次 | 表示・印刷 | — |

### 段落・枠・寸法

| 正規名・グループ記法 | 操作 | 許容値 | 既定値 | 指定方法 → 対象 | 反映先 | 条件 |
| --- | --- | --- | --- | --- | --- | --- |
| `align` | ブロック内の横揃え | `left` `center` `right` `inside` `outside` | — | 単発・範囲・定義 → 本文・見出し・表・目次・画像・動画 | 表示・印刷 | — |
| `valign` | ブロック内の縦揃え | `top` `center` `bottom` `stretch` | — | 単発・範囲・定義 → 本文・見出し・表・目次・画像・動画 | 表示・印刷 | ブロック内に高さの余裕がある場合に有効 |
| `page_valign`<br>`page(valign:値)` | 用紙内の縦配置 | `top` `center` `bottom` | — | 単発・範囲・定義 → 全ブロック | 用紙表示・印刷 | 現在の用紙の本文領域内で配置 |
| `width` | 幅 | 寸法 | — | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `height` | 高さ | 寸法 | — | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `border_size`<br>`border(size:値)` | 枠線の太さ | 長さ | — | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `border_color`<br>`border(color:値)` | 枠線の色 | 色 | — | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `border_style`<br>`border(style:値)` | 枠線の種類 | `solid` `dashed` `dotted` `double` `none` | — | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `radius` | 角の丸み | 長さ | — | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `block_background`<br>`block(background:値)` | ブロックの背景色 | 色 | — | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `opacity` | 不透明度 | 数値 0〜1 | `1` | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `rotate` | 回転角 | 角度 | `0` | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `shadow` | 影 | 影 | `none` | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `margin` | 外側の余白 | 長さまたは `auto` を1〜4個 | — | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `margin_top`<br>`margin(top:値)` | 上の外側余白 | 長さまたは `auto` | — | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `margin_right`<br>`margin(right:値)` | 右の外側余白 | 長さまたは `auto` | — | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `margin_bottom`<br>`margin(bottom:値)` | 下の外側余白 | 長さまたは `auto` | — | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `margin_left`<br>`margin(left:値)` | 左の外側余白 | 長さまたは `auto` | — | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `margin_x`<br>`margin(x:値)` | 左右の外側余白 | 長さまたは `auto` | — | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `margin_y`<br>`margin(y:値)` | 上下の外側余白 | 長さまたは `auto` | — | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `padding` | 内側の余白 | 長さを1〜4個 | — | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `padding_top`<br>`padding(top:値)` | 上の内側余白 | 長さ | — | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `padding_right`<br>`padding(right:値)` | 右の内側余白 | 長さ | — | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `padding_bottom`<br>`padding(bottom:値)` | 下の内側余白 | 長さ | — | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `padding_left`<br>`padding(left:値)` | 左の内側余白 | 長さ | — | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `padding_x`<br>`padding(x:値)` | 左右の内側余白 | 長さ | — | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `padding_y`<br>`padding(y:値)` | 上下の内側余白 | 長さ | — | 単発・範囲・定義 → 全ブロック | 表示・印刷 | — |
| `line_height`<br>`line(height:値)` | 行間 | `normal`・倍率・長さ | — | 単発・範囲・定義 → 本文・見出し・表・目次 | 表示・印刷 | — |
| `layout_align`<br>`layout(align:値)` | 分割領域内の横配置 | `left` `center` `right` `inside` `outside` | — | 単発・範囲・定義 → 全ブロック | 表示・印刷 | ratio で分割した領域内で有効 |
| `layout_valign`<br>`layout(valign:値)` | 分割領域内の縦配置 | `top` `center` `bottom` | — | 単発・範囲・定義 → 全ブロック | 表示・印刷 | ratio で分割した領域内で有効 |

### レイアウト

| 正規名・グループ記法 | 操作 | 許容値 | 既定値 | 指定方法 → 対象 | 反映先 | 条件 |
| --- | --- | --- | --- | --- | --- | --- |
| `layout` | 並べ方 | `row` `column` `col` | — | 範囲・定義 | 表示・印刷 | スコープ全体に適用 |
| `ratio` | 分割比率 | 正の整数または固定長をコロン区切り | — | 単発・範囲・定義 → 表の列・配置範囲直下のブロック | 表示・印刷 | 正整数または固定寸法をコロン区切りで指定 |
| `gap` | 要素間の余白 | 長さ | — | 範囲・定義 | 表示・印刷 | スコープ内の要素間隔 |
| `wrap` | 折り返し | `true` / `false` | `false` | 範囲・定義 | 表示・印刷 | レイアウトの折り返し |

### 見出し番号

| 正規名・グループ記法 | 操作 | 許容値 | 既定値 | 指定方法 → 対象 | 反映先 | 条件 |
| --- | --- | --- | --- | --- | --- | --- |
| `heading_number`<br>`heading(number:値)` | 見出し番号 | `true` / `false` | `false` | 単発・範囲 → 見出し | 表示・印刷 | — |
| `heading_number_from`<br>`heading(number(from:値))` | 番号を付ける開始レベル | 整数 1〜6 | `1` | 単発・範囲 → 見出し | 表示・印刷 | — |
| `heading_number_depth`<br>`heading(number(depth:値))` | 番号を付ける階層数 | 整数 1〜6 | `3` | 単発・範囲 → 見出し | 表示・印刷 | — |
| `heading_number_pattern`<br>`heading(number(pattern:値))` | 番号形式 | `dot` `dot_trailing` `hyphen` `chapter` | `dot` | 単発・範囲 → 見出し | 表示・印刷 | — |

### 目次

| 正規名・グループ記法 | 操作 | 許容値 | 既定値 | 指定方法 → 対象 | 反映先 | 条件 |
| --- | --- | --- | --- | --- | --- | --- |
| `toc` | 目次の挿入 | `true` / `false` | `false` | 単発 → 目次 | 表示・印刷 | 指定位置より後の見出しが対象 |
| `toc_depth`<br>`toc(depth:値)` | 最終見出しレベル | 整数 1〜6 | `6` | 単発 → 目次 | 表示・印刷 | toc_min_depth 以上 |
| `toc_min_depth`<br>`toc(min(depth:値))` | 開始見出しレベル | 整数 1〜6 | `1` | 単発 → 目次 | 表示・印刷 | toc_depth 以下 |
| `toc_title`<br>`toc(title:値)` | 目次のタイトル | 文字列（空も可） | `目次` | 単発 → 目次 | 表示・印刷 | 空文字でタイトルを非表示 |
| `toc_ordered`<br>`toc(ordered:値)` | 番号付きリスト | `true` / `false` | `false` | 単発 → 目次 | 表示・印刷 | — |
| `toc_links`<br>`toc(links:値)` | 見出しへのリンク | `true` / `false` | `true` | 単発 → 目次 | 表示・印刷 | — |

### 表

| 正規名・グループ記法 | 操作 | 許容値 | 既定値 | 指定方法 → 対象 | 反映先 | 条件 |
| --- | --- | --- | --- | --- | --- | --- |
| `table_cell_padding`<br>`table(cell(padding:値))` | セルの余白 | 長さを1〜2個 | — | 単発・範囲・定義 → 表 | 表示・印刷 | — |
| `table_cell_padding_x`<br>`table(cell(padding(x:値)))` | セルの左右余白 | 長さ | — | 単発・範囲・定義 → 表 | 表示・印刷 | — |
| `table_cell_padding_y`<br>`table(cell(padding(y:値)))` | セルの上下余白 | 長さ | — | 単発・範囲・定義 → 表 | 表示・印刷 | — |
| `table_cell_padding_top`<br>`table(cell(padding(top:値)))` | セル内の上余白 | 長さ | — | 単発・範囲・定義 → 表 | 表示・印刷 | — |
| `table_cell_padding_right`<br>`table(cell(padding(right:値)))` | セル内の右余白 | 長さ | — | 単発・範囲・定義 → 表 | 表示・印刷 | — |
| `table_cell_padding_bottom`<br>`table(cell(padding(bottom:値)))` | セル内の下余白 | 長さ | — | 単発・範囲・定義 → 表 | 表示・印刷 | — |
| `table_cell_padding_left`<br>`table(cell(padding(left:値)))` | セル内の左余白 | 長さ | — | 単発・範囲・定義 → 表 | 表示・印刷 | — |
| `calc` | 文書の関数方式 | `excel` `google` | — | 単発 → 表 | 表示・印刷 | — |
| `table_calc`<br>`table(calc:値)` | 表の関数方式 | `excel` `google` | — | 単発 → 表 | 表示・印刷 | — |
| `table_name`<br>`table(name:値)` | 表名 | 文字列 | — | 単発 → 表 | 表示・印刷 | — |
| `table_number_format`<br>`table(number(format:値))` | 数値の表示書式 | 文字列 | — | 単発 → 表 | 表示・印刷 | — |
| `table_fit`<br>`table(fit:値)` | 表の自動縮小 | `auto` `off` `shrink` | `auto` | 単発・範囲・定義 → 表 | 表示・印刷 | — |
| `table_layout`<br>`table(layout:値)` | 列幅の計算 | `auto` `fixed` | `auto` | 単発・範囲・定義 → 表 | 表示・印刷 | — |

### 画像

| 正規名・グループ記法 | 操作 | 許容値 | 既定値 | 指定方法 → 対象 | 反映先 | 条件 |
| --- | --- | --- | --- | --- | --- | --- |

### 動画

| 正規名・グループ記法 | 操作 | 許容値 | 既定値 | 指定方法 → 対象 | 反映先 | 条件 |
| --- | --- | --- | --- | --- | --- | --- |
| `video_autoplay`<br>`video(autoplay:値)` | 自動再生 | `true` / `false` | `false` | 単発・範囲・定義 → 動画 | 表示 | ブラウザによってはミュートが必要 |
| `video_muted`<br>`video(muted:値)` | ミュート | `true` / `false` | `false` | 単発・範囲・定義 → 動画 | 表示 | — |
| `video_loop`<br>`video(loop:値)` | 繰り返し再生 | `true` / `false` | `false` | 単発・範囲・定義 → 動画 | 表示 | — |
| `video_poster`<br>`video(poster:値)` | ポスター画像 | 画像パス | — | 単発・範囲・定義 → 動画 | 表示・印刷 | — |
| `video_poster_time`<br>`video(poster(time:値))` | ポスターの再生位置 | 秒数または時刻 | — | 単発・範囲・定義 → 動画 | 表示・印刷 | video_poster の指定が優先 |

### 3D モデル

| 正規名・グループ記法 | 操作 | 許容値 | 既定値 | 指定方法 → 対象 | 反映先 | 条件 |
| --- | --- | --- | --- | --- | --- | --- |
| `3d_view`<br>`3d(view:値)` | 視点 | `front` `back` `left` `right` `top` `bottom` `iso` | `iso` | 単発・範囲・定義 → 3D | 表示・印刷 | — |
| `3d_projection`<br>`3d(projection:値)` | 投影方式 | `perspective` `orthographic` | `perspective` | 単発・範囲・定義 → 3D | 表示・印刷 | — |
| `3d_fov`<br>`3d(fov:値)` | 視野角 | 数値 25〜60 | `45` | 単発・範囲・定義 → 3D | 表示・印刷 | 透視投影で有効 |
| `3d_camera_yaw`<br>`3d(camera(yaw:値))` | カメラの水平角 | 数値 | — | 単発・範囲・定義 → 3D | 表示・印刷 | — |
| `3d_camera_pitch`<br>`3d(camera(pitch:値))` | カメラの上下角 | 数値 | — | 単発・範囲・定義 → 3D | 表示・印刷 | — |
| `3d_camera_distance`<br>`3d(camera(distance:値))` | カメラの距離 | 数値 > 0 | — | 単発・範囲・定義 → 3D | 表示・印刷 | — |
| `3d_camera_position`<br>`3d(camera(position:値))` | カメラの位置 | `x,y,z` | — | 単発・範囲・定義 → 3D | 表示・印刷 | 方向、角度、距離より優先 |
| `3d_camera_target`<br>`3d(camera(target:値))` | カメラの注視点 | `x,y,z` | `0,0,0` | 単発・範囲・定義 → 3D | 表示・印刷 | — |
| `3d_camera_zoom`<br>`3d(camera(zoom:値))` | カメラの倍率 | 数値 > 0 | `1` | 単発・範囲・定義 → 3D | 表示・印刷 | — |
| `3d_light_preset`<br>`3d(light(preset:値))` | 照明 | `default` `studio` `flat` `product` `none` | `default` | 単発・範囲・定義 → 3D | 表示・印刷 | — |
| `3d_controls`<br>`3d(controls:値)` | 操作を許可 | `true` / `false` | `true` | 単発・範囲・定義 → 3D | 表示 | — |
| `3d_rotate`<br>`3d(rotate:値)` | 回転を許可 | `true` / `false` | `true` | 単発・範囲・定義 → 3D | 表示 | — |
| `3d_zoom`<br>`3d(zoom:値)` | 拡大・縮小を許可 | `true` / `false` | `true` | 単発・範囲・定義 → 3D | 表示 | — |
| `3d_pan`<br>`3d(pan:値)` | 平行移動を許可 | `true` / `false` | `true` | 単発・範囲・定義 → 3D | 表示 | — |
| `3d_auto_rotate_speed`<br>`3d(auto(rotate(speed:値)))` | カメラの自動回転速度 | 数値 > 0 | `1` | 単発・範囲・定義 → 3D | 表示・印刷 | 3d_auto_rotate が true のとき有効 |
| `3d_grid`<br>`3d(grid:値)` | グリッドを表示 | `true` / `false` | `false` | 単発・範囲・定義 → 3D | 表示・印刷 | — |
| `3d_axes`<br>`3d(axes:値)` | 座標軸を表示 | `true` / `false` | `false` | 単発・範囲・定義 → 3D | 表示・印刷 | — |
| `3d_auto_rotate`<br>`3d(auto(rotate:値))` | カメラの自動回転 | `true` / `false` | `false` | 単発・範囲・定義 → 3D | 表示・印刷 | — |
| `3d_turn_table`<br>`3d(turn(table:値))` | モデルの自動回転 | `true` / `false` | `false` | 単発・範囲・定義 → 3D | 表示・印刷 | — |
| `3d_turn_table_speed`<br>`3d(turn(table(speed:値)))` | モデルの回転速度 | 数値 > 0 | `0.5` | 単発・範囲・定義 → 3D | 表示・印刷 | 3d_turn_table が true のとき有効 |
| `3d_turn_table_axis`<br>`3d(turn(table(axis:値)))` | モデルの回転軸 | `z` `x` `y` `-x` `-y` `-z` | `z` | 単発・範囲・定義 → 3D | 表示・印刷 | 3d_turn_table が true のとき有効 |
| `3d_background`<br>`3d(background:値)` | 3D表示の背景色 | 色 `transparent` | `transparent` | 単発・範囲・定義 → 3D | 表示・印刷 | — |
| `3d_loading`<br>`3d(loading:値)` | 読み込み方式 | `lazy` `eager` | `lazy` | 単発・範囲・定義 → 3D | 表示 | — |
| `3d_convert`<br>`3d(convert:値)` | 変換方式 | `auto` `never` `force` | `auto` | 単発・範囲・定義 → 3D | 変換・表示・印刷 | GLB は変換不要。never で自動変換を停止 |
| `3d_convert_force`<br>`3d(convert(force:値))` | 再変換を強制 | `true` / `false` | `false` | 単発・範囲・定義 → 3D | 変換・表示・印刷 | 3d_convert:never が優先 |
| `3d_convert_scale`<br>`3d(convert(scale:値))` | 変換倍率 | 数値 > 0 | `1` | 単発・範囲・定義 → 3D | 変換・表示・印刷 | OBJ・STL のみ。正の有限な単精度数値 |
| `3d_convert_up`<br>`3d(convert(up:値))` | 元データの上方向 | `z` `auto` `x` `y` `-x` `-y` `-z` | `z` | 単発・範囲・定義 → 3D | 変換・表示・印刷 | OBJ・STL のみ |
| `3d_convert_center`<br>`3d(convert(center:値))` | 変換時に中央揃え | `true` / `false` | `true` | 単発・範囲・定義 → 3D | 変換・表示・印刷 | OBJ・STL のみ |

### Mermaid

| 正規名・グループ記法 | 操作 | 許容値 | 既定値 | 指定方法 → 対象 | 反映先 | 条件 |
| --- | --- | --- | --- | --- | --- | --- |
| `mermaid_font_size`<br>`mermaid(font(size:値))` | 図の文字サイズ | 長さ | — | 単発・範囲・定義 → Mermaid | 表示・印刷 | — |
| `mermaid_gantt_font_size`<br>`mermaid(gantt(font(size:値)))` | タスク・軸の文字サイズ | 長さ | — | 単発・範囲・定義 → Mermaid | 表示・印刷 | — |
| `mermaid_gantt_section_font_size`<br>`mermaid(gantt(section(font(size:値))))` | 区分名の文字サイズ | 長さ | — | 単発・範囲・定義 → Mermaid | 表示・印刷 | — |
| `mermaid_gantt_auto_bar_size`<br>`mermaid(gantt(auto(bar(size:値))))` | バーの高さを自動調整 | `true` / `false` | — | 単発・範囲・定義 → Mermaid | 表示・印刷 | — |
| `mermaid_gantt_bar_height`<br>`mermaid(gantt(bar(height:値)))` | バーの高さ | 数値 > 0 または `auto` | — | 単発・範囲・定義 → Mermaid | 表示・印刷 | — |
| `mermaid_gantt_bar_gap`<br>`mermaid(gantt(bar(gap:値)))` | バーの間隔 | 数値 ≥ 0 または `auto` | — | 単発・範囲・定義 → Mermaid | 表示・印刷 | — |
| `mermaid_gantt_text_line_height`<br>`mermaid(gantt(text(line(height:値))))` | バー内の行間 | 数値 > 0 | — | 単発・範囲・定義 → Mermaid | 表示・印刷 | — |
| `mermaid_gantt_bar_padding_y`<br>`mermaid(gantt(bar(padding(y:値))))` | バー内の上下余白 | 数値 ≥ 0 | — | 単発・範囲・定義 → Mermaid | 表示・印刷 | — |
| `mermaid_gantt_bar_padding_top`<br>`mermaid(gantt(bar(padding(top:値))))` | バー内の上余白 | 数値 ≥ 0 | — | 単発・範囲・定義 → Mermaid | 表示・印刷 | — |
| `mermaid_gantt_bar_padding_right`<br>`mermaid(gantt(bar(padding(right:値))))` | バー内の右余白 | 数値 ≥ 0 | — | 単発・範囲・定義 → Mermaid | 表示・印刷 | — |
| `mermaid_gantt_bar_padding_bottom`<br>`mermaid(gantt(bar(padding(bottom:値))))` | バー内の下余白 | 数値 ≥ 0 | — | 単発・範囲・定義 → Mermaid | 表示・印刷 | — |
| `mermaid_gantt_bar_padding_left`<br>`mermaid(gantt(bar(padding(left:値))))` | バー内の左余白 | 数値 ≥ 0 | — | 単発・範囲・定義 → Mermaid | 表示・印刷 | — |
| `mermaid_gantt_bar_padding_x`<br>`mermaid(gantt(bar(padding(x:値))))` | バー内の左右余白 | 数値 ≥ 0 | — | 単発・範囲・定義 → Mermaid | 表示・印刷 | — |
| `mermaid_gantt_min_bar_height`<br>`mermaid(gantt(min(bar(height:値))))` | バーの最小高さ | 数値 > 0 | — | 単発・範囲・定義 → Mermaid | 表示・印刷 | — |
| `mermaid_gantt_max_bar_height`<br>`mermaid(gantt(max(bar(height:値))))` | バーの最大高さ | 数値 > 0 | — | 単発・範囲・定義 → Mermaid | 表示・印刷 | — |
| `mermaid_theme`<br>`mermaid(theme:値)` | Mermaid のテーマ | 識別子 | — | 単発・範囲・定義 → Mermaid | 表示・印刷 | 半角英数字、ハイフン、下線の1〜64文字 |
| `mermaid_background`<br>`mermaid(background:値)` | 図の背景色 | 色 `paper` `transparent` `none` | — | 単発・範囲・定義 → Mermaid | 表示・印刷 | block_background より優先 |
| `mermaid_init_merge`<br>`mermaid(init(merge:値))` | 初期設定の優先順位 | `merge` `replace` `user-first` `cerudew-first` | — | 単発・範囲・定義 → Mermaid | 表示・印刷 | — |

### 用紙・印刷

| 正規名・グループ記法 | 操作 | 許容値 | 既定値 | 指定方法 → 対象 | 反映先 | 条件 |
| --- | --- | --- | --- | --- | --- | --- |
| `page_size`<br>`page(size:値)` | 用紙サイズ | `A3` `A4` `A5` `B4` `B5` `Letter` `Legal` `16:9` `4:3` `1:1` `custom` | `A4` | 用紙・範囲 | 用紙表示・印刷 | custom は幅と高さを両方指定。比率指定は横向きが初期値 |
| `page_direction`<br>`page(direction:値)` | 用紙の向き | `vertical` `horizontal` | `vertical` | 用紙・範囲 | 用紙表示・印刷 | vertical は縦、horizontal は横 |
| `page_width`<br>`page(width:値)` | 用紙の幅 | 物理長 | — | 用紙・範囲 | 用紙表示・印刷 | page_height と組で指定 |
| `page_height`<br>`page(height:値)` | 用紙の高さ | 物理長 | — | 用紙・範囲 | 用紙表示・印刷 | page_width と組で指定 |
| `page_font_size`<br>`page(font(size:値))` | 本文の基準サイズ | 物理長 | `10.5pt` | 用紙・範囲 | 用紙表示・印刷 | — |
| `page_font_family`<br>`page(font(family:値))` | 本文フォント | フォント名 | `BIZ UDPGothic` | 用紙・範囲 | 用紙表示・印刷 | — |
| `page_heading_font_family`<br>`page(heading(font(family:値)))` | 見出しフォント | フォント名 | — | 用紙・範囲 | 用紙表示・印刷 | — |
| `page_margin`<br>`page(margin:値)` | 用紙の余白 | 物理長 | — | 用紙・範囲 | 用紙表示・印刷 | — |
| `page_margin_top`<br>`page(margin(top:値))` | 用紙の上余白 | 物理長 | `16mm` | 用紙・範囲 | 用紙表示・印刷 | — |
| `page_margin_right`<br>`page(margin(right:値))` | 用紙の右余白 | 物理長 | `16mm` | 用紙・範囲 | 用紙表示・印刷 | — |
| `page_margin_bottom`<br>`page(margin(bottom:値))` | 用紙の下余白 | 物理長 | `18mm` | 用紙・範囲 | 用紙表示・印刷 | — |
| `page_margin_left`<br>`page(margin(left:値))` | 用紙の左余白 | 物理長 | `16mm` | 用紙・範囲 | 用紙表示・印刷 | — |
| `page_margin_x`<br>`page(margin(x:値))` | 用紙の左右余白 | 物理長 | — | 用紙・範囲 | 用紙表示・印刷 | — |
| `page_margin_y`<br>`page(margin(y:値))` | 用紙の上下余白 | 物理長 | — | 用紙・範囲 | 用紙表示・印刷 | — |
| `page_layout`<br>`page(layout:値)` | ページレイアウト | `single` `spread` | `single` | 用紙・範囲 | 用紙表示・印刷 | — |
| `page_binding`<br>`page(binding:値)` | 綴じ方向 | `left` `right` | `left` | 用紙・範囲 | 用紙表示・印刷 | — |
| `page_cover`<br>`page(cover:値)` | 表紙ページ | `true` / `false` | `false` | 用紙・範囲 | 用紙表示・印刷 | — |
| `page_role`<br>`page(role:値)` | ページ内の役割 | `header` `footer` | — | 用紙・範囲 | 用紙表示・印刷 | — |
| `page_side`<br>`page(side:値)` | 対象ページ | `both` `left` `right` | `both` | 用紙・範囲 | 用紙表示・印刷 | — |
| `page_margin_inside`<br>`page(margin(inside:値))` | 用紙の内側余白 | 物理長 | — | 用紙・範囲 | 用紙表示・印刷 | — |
| `page_margin_outside`<br>`page(margin(outside:値))` | 用紙の外側余白 | 物理長 | — | 用紙・範囲 | 用紙表示・印刷 | — |
| `page_number_start`<br>`page(number(start:値))` | 開始番号 | 整数 1〜4294967295 | `1` | 用紙・範囲 | 用紙表示・印刷 | 文書先頭または page_number_reset:true の区間で使用 |
| `page_number_reset`<br>`page(number(reset:値))` | 番号を振り直す | `true` / `false` | `false` | 用紙・範囲 | 用紙表示・印刷 | 範囲の先頭で一度だけ適用 |
| `page_number_count`<br>`page(number(count:値))` | ページ数に含める | `true` / `false` | `true` | 用紙・範囲 | 用紙表示・印刷 | — |
| `page_number_style`<br>`page(number(style:値))` | ページ番号の種類 | `decimal` `lower-roman` `upper-roman` `lower-alpha` `upper-alpha` | `decimal` | 用紙・範囲 | 用紙表示・印刷 | — |

### スタイル

| 正規名・グループ記法 | 操作 | 許容値 | 既定値 | 指定方法 → 対象 | 反映先 | 条件 |
| --- | --- | --- | --- | --- | --- | --- |
| `define` | スタイルの定義 | 識別子 | — | 単発 | 定義・表示・印刷・変換 | 単独のコメントで定義。再定義は以後に適用 |
| `use` | スタイルの適用 | 識別子 | — | 単発・範囲・文字・定義 | 定義・表示・印刷・変換 | 前方参照不可。直接指定が優先 |

### ダミー

| 正規名・グループ記法 | 操作 | 許容値 | 既定値 | 指定方法 → 対象 | 反映先 | 条件 |
| --- | --- | --- | --- | --- | --- | --- |
| `dummy_text`<br>`dummy(text:値)` | ダミーテキスト | 整数 1〜100000 | — | 単発・文字 → 本文 | 表示・印刷 | 1～100000文字。言語省略時は表示言語に従う |
| `dummy_text_lang`<br>`dummy(text(lang:値))` | ダミーテキストの言語 | `ja` `en` `zh-Hans` `zh-Hant` `ko` `vi` | — | 単発・文字 → 本文 | 表示・印刷 | dummy_text と組み合わせて指定 |
| `dummy_image`<br>`dummy(image:値)` | ダミー画像 | `true` / `false` | — | 単発・文字 → 画像 | 表示・印刷 | — |
| `dummy_movie`<br>`dummy(movie:値)` | ダミー動画 | `true` / `false` | — | 単発・文字 → 動画 | 表示・印刷 | — |
| `dummy_3d`<br>`dummy(3d:値)` | ダミー3Dモデル | `true` / `false` | — | 単発・文字 → 3D | 表示・印刷 | — |

<!-- /generated-parameters -->

## 操作例

### 用紙・ページ番号

```markdown
<!-- cerudew page_binding:left page_cover:true -->
<!-- cerudew { page(size:A4 direction:horizontal layout:spread margin:12mm(inside:18mm outside:10mm)) -->
<!-- cerudew { page_role:header layout:row ratio:2:1 font_size:10pt -->
横向き資料

<!-- cerudew align:right -->
{{date}}
<!-- cerudew } -->
<!-- cerudew { page_role:footer align:outside -->
{{page}} / {{total}}
<!-- cerudew } -->

# 第1章
本文
<!-- cerudew } -->
```

- `page_layout:single` では物理的な左右の余白を使う。`spread` では内側を綴じ側、外側を小口側に置く。`page_binding` と `page_cover` は文書全体に作用する。
- `page_role:header` と `page_role:footer` で指定した直後の1ブロックまたは囲んだ範囲は定義の後から親の囲みの終わりまで繰り返す。左右別の定義は見開きで共通の定義より優先する。
- `{{page}}` と `{{total}}` は採番区間の現在値と合計。`{{abs_page}}` と `{{abs_total}}` は文書全体の物理ページ番号と合計。`page_number_reset:true` は区間を開始し、`page_number_count:false` は枚数から除外する。
- `{{date}}`、`{{time}}`、`{{datetime}}` と各成分 `{{year}}`、`{{month}}`、`{{day}}`、`{{hour}}`、`{{minute}}`、`{{second}}` は端末の日時を表示する。
- 目次は指定位置より後の見出しを対象にする。自動改ページ後のページ番号を表示し、`toc_links:false` でリンクのみ無効にする。

### スタイルと画像

```markdown
<!-- cerudew define:photo width:60mm radius:2mm shadow:sm -->

<!-- cerudew { use:photo layout:row gap:6mm -->
![A](a.png)
![B](b.png)
<!-- cerudew } -->
```

### 表の幅

```markdown
<!-- cerudew table_cell_padding:0.3mm 1mm line_height:1.05 font_size:8.5pt table_fit:shrink table_layout:fixed -->
| No | Name | Note |
| ---: | --- | --- |
| 1 | COM | common |
```

`table_cell_padding_left` などの個別の辺は、`table_cell_padding_x`・`table_cell_padding_y` より優先する。軸の指定は `table_cell_padding` より後に書いても前に書いても有効。`table_fit:auto` は幅を超えた場合だけ余白、文字の順に縮める。`shrink` は最小余白から始める。`off` は指定値を保持する。

### 図と3Dモデル

````markdown
<!-- cerudew width:120mm margin:0 auto mermaid_theme:cerudew_clean mermaid_background:paper -->
```mermaid
flowchart TD
  A --> B
```

<!-- cerudew 3d_projection:perspective 3d_fov:42 3d_grid:true -->
![部品](part.glb)
````

- Mermaid・PlantUMLはコードフェンス直前で寸法や枠を指定。`mermaid_` 系は Mermaid 専用。
- ブラウザでは変換済みの GLB を用意する。デスクトップ版はローカルの GLTF・OBJ・STL・FBX を変換可能。生成先は文書フォルダ内の `cerudew-cache/models/`。
- 同じ素材でも変換条件が異なると別の結果を使用。`3d_convert:never` を指定した参照は変換しない。
