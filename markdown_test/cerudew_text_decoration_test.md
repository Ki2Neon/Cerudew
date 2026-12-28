# cerudew text decoration test

裸paramが直下Markdown blockへ作用する確認。

## paragraph

<!-- cerudew color:#c00 font_size:14pt font_weight:bold -->
重要本文

通常本文。直前styleが漏れないこと。

## text width fit

<!-- cerudew color:#900 block_background:#fff3f3 border_size:2px border_color:#c00 radius:4px padding:2mm -->
この枠線と背景は文字幅に合うこと。

<!-- cerudew color:#036 block_background:#eef8ff border_size:2px border_color:#58a radius:4px padding:2mm margin:0 0 0 auto -->
右寄せ時も文字幅に合うこと。

<!-- cerudew color:#650 block_background:#fff8d8 border_size:2px border_color:#ca0 radius:4px padding:2mm margin:0 auto -->
中央寄せ時も文字幅に合うこと。

<!-- cerudew width:45mm color:#333 block_background:#f4f4f4 border_size:1px border_color:#999 padding:2mm margin:0 auto -->
width指定時は明示幅を優先すること。

## block placement and content alignment

3等分した領域で A は上、B は中央、C は下。C の枠は右の領域の左右中央に置き、文字だけを枠内の右端・上下中央に揃える。

<!-- c height:60mm -->
<!-- c { layout:row(align:center valign:center) ratio:1:1:1 gap:4mm -->
<!-- c layout_valign:top -->
A

B

<!-- c width:30mm height:20mm layout_valign:bottom align:right valign:center border_size:1px padding:2mm -->
C
<!-- } -->

## 空行で分けた2枠

左は見出し・本文・表、右は見出し・ダミー画像・説明を1つの枠に収める。左の本文だけ青く、見出しと表は赤くなる。

<!-- c { layout:row ratio:1:1 gap:4mm border_size:1px padding:2mm -->
<!-- c color:red -->
### 製品A
<!-- c color:blue -->
説明A
| 項目 | 値 |
| --- | --- |
| 重量 | 100g |

### 製品B
<!-- c dummy_image:true width:100% -->
説明B
<!-- } -->

## ratio and block size

横分割では A の枠線は文字の幅に合う。B は右枠の半分の幅で右端に寄る。

<!-- c { layout:row ratio:1:1 gap:4mm -->
<!-- c border_size:1px -->
A

<!-- c width:50% layout_align:right border_size:1px -->
B
<!-- } -->

縦分割では A の枠線は高さ 30 mm で文字が上下中央。B は文字に合わせた高さで下の領域の中央に置かれる。

<!-- c height:60mm -->
<!-- c { layout:col ratio:1:1 -->
<!-- c height:100% border_size:1px valign:center -->
A

<!-- c layout(align:center valign:center) border_size:1px -->
B
<!-- } -->

## heading visual

<!-- cerudew width:40mm height:12mm color:#c00 font_size:12pt font_weight:bold font_family:"Yu Gothic" font_style:normal letter_spacing:0.08em line_height:1.2 border_size:2px border_color:red border_style:solid radius:4px block_background:#fff0f0 opacity:0.8 rotate:-10 shadow:true padding:2mm 4mm margin:2mm 2mm 2mm auto -->
# 社外秘

次の本文。右寄せが漏れないこと。

## list

<!-- cerudew color:#064 font_weight:700 block_background:#f0fff8 border_size:1px border_color:#8ac padding:2mm -->
- 承認済
- 回覧済

## blockquote

<!-- cerudew color:#805 block_background:#fff0f8 border_size:2px border_color:#c7a radius:4px padding:2mm -->
> 関係者外秘
> 共有範囲を確認する。

## table

<!-- cerudew color:#036 font_size:11pt border_size:1px border_color:#8ab block_background:#f3fbff padding:1mm -->
| 区分 | 状態 |
| --- | --- |
| CONFIDENTIAL | active |
| DRAFT | pending |

## code

<!-- cerudew color:#eee block_background:#222 padding:2mm radius:4px -->
```text
CONFIDENTIAL=true
DRAFT=false
```

## scope

<!-- cerudew { color:#900 border_size:1px border_color:#c88 radius:3px padding:1mm -->
scope内本文。

## scope内見出し

<!-- cerudew } -->

## align leak guard

<!-- cerudew align:right color:red -->
# 右寄せ見出し

# 通常見出し

## background alias

<!-- cerudew background:#fff0f0 border_color:#c00 border_size:2px radius:3px -->
CONFIDENTIAL

<!-- cerudew bg:#eef background:#fee border_size:1px border_color:#99f -->
bg/background優先確認

## shadow variants

<!-- cerudew shadow:sm border_size:1px border_color:#999 padding:2mm -->
DRAFT

<!-- cerudew shadow:0 2px 8px #0003 border_size:1px border_color:#999 padding:2mm -->
APPROVED

## blank line guard

<!-- cerudew color:red -->

この本文は赤くならないこと。

## legacy ignored

<!-- cerudew text:社外秘 -->
text keyは表示文字を生成しないこと。

<!-- cerudew stamp:社外秘 -->
stamp keyは表示文字を生成しないこと。
