<!-- cerudew { -->
<!-- cerudew { page_role:footer align:center font_size:10pt -->
{{page}}
<!-- cerudew } -->

# ページ番号フォントサイズテスト 1

このページのページ番号は10pt。

本文サイズは変わらないこと。

<!-- --- -->

# ページ番号フォントサイズテスト 2

このページも設定継続により、ページ番号は10pt。

<!-- --- -->

<!-- cerudew { page_role:footer align:center font_size:18pt -->
{{page}}
<!-- cerudew } -->

# ページ番号フォントサイズテスト 3

このページからページ番号は18pt。

本文は大きくならないこと。

<!-- --- -->

<!-- cerudew { page_role:footer align:center font_size:8pt -->
Page {{page}} / {{total}}
<!-- cerudew } -->

# ページ番号フォントサイズテスト 4

このページからページ番号は8pt。

表示形式は `Page {{page}} / {{total}}`。

<!-- --- -->

<!-- cerudew { -->
<!-- cerudew { page_role:footer align:center -->
<!-- cerudew } -->

# ページ番号非表示テスト

このページにはページ番号を表示しない。

この囲みの終了後は、元のフッターに戻る。
<!-- cerudew } -->

<!-- --- -->

# ページ番号再表示テスト

ページ番号を再表示する。

期待:
- ページ番号が表示される
- フォントサイズは直前の有効設定に従う
- 本文サイズは変わらない

<!-- --- -->

<!-- cerudew { page_role:footer align:center font_size:12px -->
{{page}}
<!-- cerudew } -->

# px指定テスト

このページのページ番号は12px。

<!-- --- -->

<!-- cerudew { page_role:footer align:center font_size:3mm -->
{{page}}
<!-- cerudew } -->

# mm指定テスト

このページのページ番号は3mm。

<!-- --- -->

<!-- cerudew { page_role:footer align:center font_size:abc -->
{{page}}
<!-- cerudew } -->

# 無効値テスト

無効値を指定している。

期待
- 編集欄に無効値の警告が出る
- 無効な文字サイズは無視し、番号は本文の基準サイズになる

<!-- cerudew } -->
