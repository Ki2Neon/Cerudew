# グループ記法の動作確認

上の段落と下の段落が同じ書式になることを確認する。

<!-- cerudew font_size:14pt font_weight:bold color:rgb(24, 58, 96) -->
文字サイズ 14 pt、太字、濃い青。

<!-- cerudew
  font(
    size:14pt
    weight:bold
    // style:italic
  )
  color:rgb(24, 58, 96)
  /* underline:true /* strike:true */ */
-->
文字サイズ 14 pt、太字、濃い青。

## 選択範囲

この行は<!-- c { font(weight:bold style:italic) text(background:#ffedb0) -->中央の語だけ<!-- } -->太字・斜体・黄色の背景。

## 表の余白

<!-- c
  table(cell(padding:1mm(x:3mm)) layout:fixed)
  font(size:10pt)
-->
| 確認項目 | 期待値 |
| --- | --- |
| 左右の余白 | 3 mm |
| 上下の余白 | 1 mm |

<!-- cerudew {
  page(
    size:A4 direction:horizontal
    margin:15mm(top:10mm bottom:20mm)
    layout:spread
  )
  font(size:12pt /* weight:bold */)
-->
<!-- cerudew { page_role:header font(size:10pt) color:#666 -->
資料 // 校正
<!-- cerudew } -->
<!-- cerudew page_role:footer align:outside font_size:9pt -->
{{page}} / {{total}}

## 横向きの用紙

用紙プレビューで横向き A4、左右 15 mm、上 10 mm、下 20 mm を確認する。

ヘッダーには「資料 // 校正」、下の小口側にはページ番号を表示する。

<!-- --- -->

## 明示改ページの後

横向きの用紙とヘッダー、ページ番号の設定が継続する。
<!-- cerudew } -->

## 範囲の外

文書の既定の用紙設定に戻る。
