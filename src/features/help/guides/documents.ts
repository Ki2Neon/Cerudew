import type { HelpTopic } from "../types.ts";

export const documentsTopics: readonly HelpTopic[] = [
  {
    id: "start.sideMenu",
    parent: "start",
    title: {
      ja: "サイドメニューとライブラリを使う", en: "Use the side menu and Library",
      zh: "使用侧边菜单和资料库", ko: "사이드 메뉴와 라이브러리 사용하기", vi: "Dùng menu bên và Thư viện",
    },
    body: {
      ja: `デスクトップ版の左端には、初期状態で **ファイラー**、**履歴**、**メモ**、**テンプレート** のアイコンが並ぶ。アイコンにポインターを置くと、操作名と割り当てたキーが表示される。 **設定** の歯車は下端にある。

## アイコンを配置する
1. サイドメニューの空白を右クリックする。各項目の **上寄せ**、**下寄せ**、**非表示** を選ぶ。
2. 左端のつまみをドラッグして並べ替える。各行の右端にある **下に区切り線を追加** でグループを分ける。区切り線も移動・削除できる。
3. 続けて配置を変更し、メニューの外をクリックして閉じる。

全体の表示は **設定 → ワークスペース → サイドメニューを表示** で切り替える。非表示でもショートカットは使える。キーの割り当ては **ヘルプ → キーボードショートカット** で変更する。ファイラーは既定で \`Ctrl+Shift+E\`（macOS は \`⌘+Shift+E\`）で開閉する。

## 一覧で内容を確認する
**操作** の **ライブラリ** を押すと前回のタブに戻る。デスクトップ版では \`Tab\` で **履歴**、**メモ**、**テンプレート** の順に移動する。\`Shift+Tab\` で逆に移動する。一覧で \`↑\` と \`↓\` を押すと選択とプレビューが切り替わる。履歴やメモの文書を開くには、ダブルクリックするか、\`Enter\` または **開く** を押す。Web 版ではテンプレートだけを利用できる。`,
      en: `On desktop, the left edge shows icons for **Files**, **History**, **Memo** and **Templates** by default. Hover over an icon to see its name and assigned keys. The Settings gear sits at the bottom.

## Arrange the icons
1. Right-click an empty part of the side menu. Choose **Top**, **Bottom** or **Hide** for each item.
2. Drag the handle on the left to reorder items. Choose **Add divider below** on the right of a row to start a new group. You can move or delete dividers.
3. Make as many changes as you like, then click outside to close the menu.

Toggle the whole menu under **Settings → Workspace → Show side menu**. Shortcuts work even when the menu is hidden. Change them under **Help → Keyboard shortcuts**. The default shortcut for Files is \`Ctrl+Shift+E\` (\`⌘+Shift+E\` on macOS).

## Preview items in a list
Under **Actions**, choose **Library** to reopen the last tab. On desktop, press \`Tab\` to cycle through **History**, **Memo** and **Templates**. Use \`Shift+Tab\` to go back. In a list, press \`↑\` or \`↓\` to select and preview an item. To open a file from History or Memo, double-click it, press \`Enter\` or choose **Open**. The web edition offers Templates only.`,
      zh: `桌面版左侧默认显示 **文件**、**历史记录**、**备忘录** 和 **模板** 图标。将指针悬停在图标上可查看操作名称和快捷键。 **设置** 齿轮位于底部。

## 排列图标
1. 右键点击侧边菜单的空白处，为各项选择 **顶部**、**底部** 或 **隐藏**。
2. 拖动左侧手柄调整顺序。点击行右侧的 **在下方添加分隔线** 进行分组。分隔线也可以移动或删除。
3. 可连续调整多个项目，点击菜单外部即可关闭。

在 **设置 → 工作区 → 显示侧边菜单** 中切换整个菜单的显示状态。隐藏菜单后仍可使用快捷键。在 **帮助 → 键盘快捷键** 中更改按键。默认按 \`Ctrl+Shift+E\`（macOS 上为 \`⌘+Shift+E\`）打开或关闭文件窗格。

## 预览列表中的项目
在 **操作** 中点击 **资料库** 可返回上次使用的标签页。桌面版中，按 \`Tab\` 依次切换 **历史记录**、**备忘录** 和 **模板**，按 \`Shift+Tab\` 反向切换。在列表中按 \`↑\` 或 \`↓\` 切换选择和预览。双击、按 \`Enter\` 或选择 **打开** 可打开历史记录或备忘录中的文件。网页版仅提供模板。`,
      ko: `데스크톱 버전 왼쪽에는 기본적으로 **파일**, **기록**, **메모**, **템플릿** 아이콘이 표시된다. 아이콘 위에 포인터를 놓으면 작업 이름과 지정한 단축키가 나타난다. 아래쪽 톱니바퀴로 **설정**을 연다.

## 아이콘 배치하기
1. 사이드 메뉴의 빈 곳을 마우스 오른쪽 단추로 클릭한다. 항목마다 **위쪽**, **아래쪽**, **숨기기** 중에서 선택한다.
2. 왼쪽 손잡이를 끌어 순서를 바꾼다. 각 행 오른쪽의 **아래에 구분선 추가**로 그룹을 나눈다. 구분선도 이동하거나 삭제할 수 있다.
3. 여러 항목을 연이어 변경한 뒤 메뉴 밖을 클릭하여 닫는다.

**설정 → 작업 공간 → 사이드 메뉴 표시**에서 메뉴 전체를 표시하거나 숨긴다. 메뉴를 숨겨도 단축키를 사용할 수 있다. **도움말 → 키보드 단축키**에서 키를 바꾼다. 파일 창을 여닫는 기본 단축키는 \`Ctrl+Shift+E\`(macOS에서는 \`⌘+Shift+E\`)다.

## 목록에서 미리 보기
**작업**에서 **라이브러리**를 누르면 마지막 탭으로 돌아간다. 데스크톱에서 \`Tab\`을 누르면 **기록**, **메모**, **템플릿** 순으로 이동한다. \`Shift+Tab\`은 역순으로 이동한다. 목록에서 \`↑\` 또는 \`↓\`를 누르면 선택과 미리 보기가 바뀐다. 기록이나 메모의 문서는 두 번 클릭하거나 \`Enter\` 또는 **열기**를 눌러 연다. 웹 버전에서는 템플릿만 사용할 수 있다.`,
      vi: `Theo mặc định, ứng dụng máy tính hiển thị các biểu tượng **Tệp**, **Lịch sử**, **Ghi chú** và **Mẫu tài liệu** ở cạnh trái. Trỏ vào biểu tượng để xem tên thao tác và phím tắt. Biểu tượng bánh răng **Thiết lập** nằm ở dưới cùng.

## Sắp xếp biểu tượng
1. Nhấp chuột phải vào khoảng trống trên menu bên. Chọn **Trên**, **Dưới** hoặc **Ẩn** cho từng mục.
2. Kéo tay nắm ở bên trái để đổi thứ tự. Chọn **Thêm đường phân cách bên dưới** ở bên phải mỗi hàng để chia nhóm. Có thể di chuyển hoặc xóa đường phân cách.
3. Tiếp tục chỉnh các mục khác rồi nhấp ra ngoài để đóng menu.

Bật hoặc tắt toàn bộ menu trong **Thiết lập → Không gian làm việc → Hiện menu bên**. Phím tắt vẫn hoạt động khi ẩn menu. Đổi phím trong **Trợ giúp → Phím tắt bàn phím**. Phím mặc định để mở hoặc đóng ngăn Tệp là \`Ctrl+Shift+E\` (\`⌘+Shift+E\` trên macOS).

## Xem trước các mục trong danh sách
Trong **Thao tác**, chọn **Thư viện** để trở lại thẻ gần nhất. Trên máy tính, nhấn \`Tab\` để chuyển lần lượt qua **Lịch sử**, **Ghi chú**, **Mẫu tài liệu**. Nhấn \`Shift+Tab\` để đi ngược lại. Trong danh sách, nhấn \`↑\` hoặc \`↓\` để đổi mục đã chọn và xem trước. Để mở tệp trong Lịch sử hoặc Ghi chú, nhấp đúp, nhấn \`Enter\` hoặc chọn **Mở**. Bản web chỉ có mẫu tài liệu.`,
    },
    keywords: ["サイドメニュー", "区切り線", "ライブラリ", "Ctrl+Shift+E", "Shift+Tab", "side menu", "divider", "library", "侧边菜单", "사이드 메뉴", "menu bên"],
    related: ["start.fileWorkspace", "start.templates", "start.memo", "shortcuts"],
  },
  {
    id: "start.templates",
    parent: "start",
    title: { ja: "テンプレートで文書を作る", en: "Create documents from templates", zh: "使用模板创建文档", ko: "템플릿으로 문서 만들기", vi: "Tạo tài liệu từ mẫu" },
    body: {
      ja: `1. メニューの **操作** で **ライブラリ** の **テンプレート** を開く。デスクトップ版では[サイドメニュー](#start.sideMenu)からも開ける。
2. **見本** のスライド8種・印刷物28種を「A3 横」「16:9 営業」「ポスター」などで検索する。一覧に用紙のサイズ・向き・枚数が表示される。プレビューは編集画面の表示形式で始まる。**通常** と **用紙** の切替はライブラリを閉じるまで全タブで共通。**Markdown** で原文を確認できる。用紙表示では下の矢印でページを移動し、**幅に合わせる** で細部を確認する。自分で登録した文書は **ユーザーテンプレート** から選ぶ。
3. 別の文書として開くには **新規作成**、編集中の文書に追加するには **挿入** を選ぶ。見本の見出しや強調は Markdown で編集できる。見本の用紙設定は挿入した範囲だけに効く。

## 自分のテンプレートを作る
再利用したい文書を開き、**現在の文書から追加** を選ぶ。元の書式を残すには **複製** を使う。登録した項目には **名称変更**、**現在の文書で上書き**、**削除** が使える。上書き前に置き換える項目の名前を確認する。

## ZIPで移す
移したい項目にチェックを付け、**選択をZIPに書き出す** を選ぶ。チェックがなければ **すべてをZIPに書き出す** が表示される。移行先で **ZIPを読み込む** を選ぶ。同名の項目は \`議事録 (2)\` のように連番で追加される。

文書のフォルダー以下にある素材は \`images/logo.png\` のような相対パスで参照すると一緒に保存される。素材の保存先を求められたら文書と同じフォルダーを選ぶ。素材を用意せずに配置を確認するには [ダミー](#media.samples) を使う。`,
      en: `1. Choose **Actions**, then **Templates** under **Library**. On desktop you can also use the [side menu](#start.sideMenu).
2. Search **Samples** for “A3 landscape”, “16:9 Sales” or “poster”. The list shows size, orientation and page count for eight slide decks and 28 print designs. The library starts in the editor’s preview mode. Switch between **Standard** and **Paper** across library tabs until you close the library. Choose **Markdown** to see the source. In Paper mode, use the arrows below the preview to turn pages and **Fit width** to see details. Look under **My templates** for templates you saved.
3. Choose **New document** to start a separate file or **Insert** to add the content to your current document. Edit headings and emphasis in Markdown. The sample’s paper settings apply only to the inserted content.

## Create a template
Open a reusable document and choose **Add current document**. Use **Duplicate** to keep the original. For saved templates, use **Rename**, **Overwrite with current document** or **Delete**. Check the name before replacing a template.

## Transfer templates in a ZIP file
Check the entries you want and choose **Export selected to ZIP**. Leave all boxes unchecked to see **Export all to ZIP**. Choose **Import ZIP** on the other device. If a name is taken, Cerudew adds a number, as in \`Meeting minutes (2)\`.

Use a relative path such as \`images/logo.png\` to include media stored under the document folder. When asked where to put the media, choose the document folder. Use [built-in samples](#media.samples) to try a layout without external files.`,
      zh: `1. 在 **操作** 中打开 **资料库** 下的 **模板**。桌面版也可以从[侧边菜单](#start.sideMenu)打开。
2. 在 **示例** 中搜索“A3 横向”“16:9 销售”或“海报”。列表显示 8 套幻灯片和 28 种印刷品的尺寸、方向和页数。资料库初始使用编辑器的预览模式。可在**普通**和**纸张**间切换，选择在关闭资料库前对所有选项卡有效。选择 **Markdown** 查看源码。在纸张模式下用预览下方的箭头翻页，选择 **适合宽度** 查看细节。自己保存的模板在 **我的模板** 中。
3. 选择 **新建文档** 打开独立文档，或选择 **插入** 将内容添加到当前文档。用 Markdown 编辑示例的标题和强调文字。示例的纸张设置仅应用于插入的部分。

## 创建自己的模板
打开要重复使用的文档，选择 **从当前文档添加**。要保留原版，请使用 **复制副本**。已保存的模板支持 **重命名**、**用当前文档覆盖** 和 **删除**。覆盖前请确认模板名称。

## 用 ZIP 迁移
勾选所需的模板后，选择 **导出选中项为 ZIP**。未勾选时显示 **全部导出为 ZIP**。在另一台设备上选择 **导入 ZIP**。同名模板会自动添加序号，例如 \`会议纪要 (2)\`。

用 \`images/logo.png\` 等相对路径引用文档目录下的素材时，素材也会一起保存。提示选择素材保存位置时，请选择文档所在的文件夹。还可以用[示例素材](#media.samples)在没有外部文件的情况下检查布局。`,
      ko: `1. **작업**에서 **라이브러리** 아래의 **템플릿**을 연다. 데스크톱에서는 [사이드 메뉴](#start.sideMenu)로도 열 수 있다.
2. **예시**에서 ‘A3 가로’, ‘16:9 영업’, ‘포스터’ 등으로 검색한다. 목록에 슬라이드 8종과 인쇄물 28종의 크기, 방향, 쪽수가 표시된다. 라이브러리는 편집기의 미리보기 모드로 열린다. **일반**과 **용지** 설정은 라이브러리를 닫을 때까지 모든 탭에 적용된다. **Markdown**으로 원문을 확인한다. 용지 모드에서 미리보기 아래의 화살표로 페이지를 넘기고 **너비에 맞춤**으로 자세히 살펴본다. 직접 저장한 템플릿은 **내 템플릿**에서 찾는다.
3. 별도 문서로 열려면 **새 문서**를, 현재 문서에 추가하려면 **삽입**을 선택한다. 예시의 제목과 강조 표시는 Markdown으로 편집한다. 예시의 용지 설정은 삽입한 부분에만 적용된다.

## 내 템플릿 만들기
재사용할 문서를 열고 **현재 문서 추가**를 선택한다. 원본을 유지하려면 **복제**를 사용한다. 저장한 항목은 **이름 변경**, **현재 문서로 덮어쓰기**, **삭제**가 가능하다. 덮어쓰기 전에 템플릿 이름을 확인한다.

## ZIP으로 옮기기
필요한 항목에 체크한 뒤 **선택한 항목 ZIP 내보내기**를 선택한다. 아무 항목도 체크하지 않으면 **전체 ZIP 내보내기**가 표시된다. 다른 기기에서 **ZIP 가져오기**를 선택한다. 이름이 같으면 \`회의록 (2)\`처럼 번호가 붙는다.

문서 폴더 아래의 미디어를 \`images/logo.png\` 같은 상대 경로로 참조하면 함께 저장된다. 미디어 저장 위치를 물으면 문서가 있는 폴더를 선택한다. 외부 파일 없이 배치를 확인하려면 [예시 자료](#media.samples)를 사용한다.`,
      vi: `1. Trong **Thao tác**, mở **Mẫu tài liệu** ở phần **Thư viện**. Trên máy tính có thể mở từ [menu bên](#start.sideMenu).
2. Trong **Mẫu có sẵn**, tìm theo tên, khổ giấy hoặc mục đích. Thư viện mở theo chế độ xem trước của trình soạn thảo. Chuyển giữa **Tiêu chuẩn** và **Giấy** cho tất cả các thẻ đến khi đóng thư viện. Chọn **Markdown** để xem mã nguồn.
3. Chọn **Tài liệu mới** để tạo tài liệu riêng hoặc **Chèn** để đưa vào tài liệu hiện tại. Chỉnh sửa tiêu đề và phần nhấn mạnh bằng Markdown. Thiết lập giấy của mẫu chỉ áp dụng cho phần được chèn.

## Tạo mẫu riêng
Trong **Mẫu của tôi**, chọn **Thêm tài liệu hiện tại**. Dùng **Nhân bản**, **Đổi tên** hoặc **Ghi đè bằng tài liệu hiện tại** để quản lý mẫu.

## Chuyển mẫu
Dùng **Xuất mục đã chọn ra ZIP** hoặc **Xuất tất cả ra ZIP**. Trên thiết bị nhận, chọn **Nhập ZIP**. Xem thêm [Tài nguyên mẫu](#media.samples).`,
    },
    keywords: ["テンプレート", "見本", "スライド", "ポスター", "冊子", "Slides", "Poster", "幻灯片", "슬라이드", "雛形", "複製", "上書き", "相対パス", "ZIP", "templates", "samples", "import", "export", "模板", "导入", "导出", "템플릿", "가져오기", "내보내기"],
    related: ["start.files", "media.samples", "writing.insert", "recipes"],
  },
  {
    id: "start.changes",
    parent: "start",
    title: { ja: "別のアプリで更新された文書を扱う", en: "Resolve changes made outside Cerudew", zh: "处理其他应用保存的更改", ko: "다른 앱에서 변경한 문서 처리", vi: "Xử lý thay đổi từ bên ngoài" },
    body: {
      ja: `デスクトップ版で開いたファイルが別のアプリから更新されると、未保存の編集がない場合は自動で再読込する。未保存の編集がある場合は対象のファイル名を確認し、残す内容を選ぶ。

- **外部の内容を読み込む** は未保存の編集を破棄する。
- **現在の編集を保存** はファイルに書き込まれた外部の変更を上書きする。
- 両方を残すなら **キャンセル** を押し、現在の編集を **名前を付けて保存** で別のファイルに保存する。`,
      en: `On desktop, Cerudew reloads changes made in another app automatically when there are no unsaved edits. If you have local edits, check the file name and choose what to keep.

- **Load external version** discards your unsaved edits.
- **Save current edits** overwrites the changes on disk.
- To keep both versions, choose **Cancel** and use **Save As** to save your edits under a different name.`,
      zh: `在桌面版中，如果没有未保存的编辑，Cerudew 会自动重新加载其他应用保存的更改。如果有本地编辑，请检查文件名并选择要保留的内容。

- **加载外部版本** 会丢弃未保存的编辑。
- **保存当前更改** 会覆盖磁盘上的外部更改。
- 若要保留两个版本，请选择 **取消**，然后用 **另存为** 把当前编辑保存到另一个文件。`,
      ko: `데스크톱에서 저장하지 않은 편집 내용이 없으면 다른 앱이 저장한 변경 사항을 자동으로 다시 불러온다. 편집한 내용이 있으면 파일 이름을 확인하고 남길 내용을 선택한다.

- **외부 버전 불러오기**는 저장하지 않은 편집 내용을 버린다.
- **현재 편집 내용 저장**은 디스크에 있는 외부 변경 사항을 덮어쓴다.
- 두 버전을 모두 남기려면 **취소**를 누르고 **다른 이름으로 저장**을 선택해 현재 편집 내용을 다른 파일에 저장한다.`,
      vi: `Trên máy tính, Cerudew tự tải lại tệp đã được ứng dụng khác sửa nếu bạn không có thay đổi chưa lưu. Khi cả hai bản đều thay đổi, hãy so sánh trước khi chọn **Tải phiên bản bên ngoài** hoặc **Lưu nội dung đang sửa**. Lựa chọn đầu bỏ thay đổi chưa lưu, lựa chọn sau ghi đè thay đổi trên đĩa.`,
    },
    keywords: ["再読込", "上書き", "外部変更", "競合", "reload", "conflict", "冲突", "충돌"],
    related: ["start.files", "troubleshooting", "integration"],
  },
  {
    id: "start.memo",
    parent: "start",
    title: { ja: "起動時にメモを作る", en: "Start with a new memo", zh: "启动时新建备忘录", ko: "시작할 때 메모 만들기", vi: "Bắt đầu bằng ghi chú mới" },
    body: {
      ja: `1. デスクトップ版のメニューで **設定 → 起動と保存先 → 起動時の文書 → メモ** を選ぶ。**起動時の表示** ではスタートページか無地を選べる。
2. **メモ保存先** に書き込み可能なフォルダーを指定する。既定は実行ファイルと同じ階層の \`memo\`。
3. 起動時に専用フォルダーと空のメモを作る。ファイラーの開閉状態は変えず、そのメモを選択する。空白以外を入力するか画像を貼り付けると、約0.4秒後または手動保存時に保存する。未使用のメモは一覧や履歴に載せず、離れるときに削除する。

最初の Markdown 見出しがフォルダー名とファイル名になる。たとえば **会議** なら \`会議/会議.md\`。見出しを変えると添付ごと移動する。同名なら作成日時を付ける。見出しがなければ作成日時を使い、後で見出しを消したときは直前の名前を保つ。従来のメモは次の保存時に移行する。

**全消去した場合** は、別の文書への切り替えや終了が確定するとメモをゴミ箱に移し、履歴と空の専用フォルダーを削除する。同じフォルダーにほかのファイルやサブフォルダーがある場合は、本文だけを空にして履歴を残す。履歴とメモのファイル名の下には、フォルダー内とその配下の種類別ファイル数が表示される。

[ライブラリ](#start.sideMenu)の **メモ** から以前の文書を開ける。履歴は複数の Cerudew で共有する。保存件数は **設定 → ライブラリ → ファイル履歴の保存件数** で変更できる（初期値100件、1〜1,000件）。履歴はファイル名とパス、メモはファイル名と本文で検索できる。一覧で選択して内容を確認し、ダブルクリック、Enter または **開く** で開く。**保存先フォルダーを開く** で選択した文書の場所を表示する。**ライブラリ** の見出しを押すと前回のタブに戻る。空の新規文書から始めるには **untitled** に戻す。`,
      en: `1. In the desktop menu choose **Settings → Startup and storage → Startup document → Memo**. **Startup content** is a separate setting.
2. Choose a writable memo folder. The default is \`memo\` beside the executable.
3. On startup, Cerudew creates an empty memo in its own folder. Files selects the memo and stays open or closed as before. Enter text or paste an image to save after a pause of about 0.4 seconds, or save manually. Unused memos stay out of lists and history and are removed when you leave.

The first Markdown heading names both the folder and the file, such as \`Plan/Plan.md\`. Renaming the heading moves the attachments too. Duplicate names get a creation timestamp. A memo without a heading starts with its timestamp and keeps its last name if you remove the heading later. Older memos move to this layout on their next save.

**Clearing a memo** leaves the last saved text intact until you switch documents or close the memo. Then Cerudew moves the file to the trash and removes the empty folder and history entry. If the folder contains any other file or subfolder, Cerudew saves an empty body and keeps the history entry. Icons below names in History and Memo count files by type, including subfolders.

Select **Memo** in the [Library](#start.sideMenu) to revisit a document. All Cerudew instances share file history. Change the limit under **Settings → Library → File history limit** (1–1,000, default 100). Search history by filename or path and memos by filename or content. Select to preview, then double-click, press Enter or choose **Open**. Use **Open containing folder** to locate the file. The **Library** heading reopens the last tab. Select **untitled** as the startup document to start with an unnamed draft.`,
      zh: `1. 在桌面版菜单中选择 **设置 → 启动与存储 → 启动文档 → 备忘录**。启动内容可以单独设置。
2. 选择有写入权限的备忘录文件夹。默认为可执行文件旁的 \`memo\`。
3. 启动时在独立文件夹内创建空白备忘录。文件窗格会选中它并保持原来的开关状态。输入非空白字符或粘贴图片后，手动保存或暂停输入约 0.4 秒即可保存。未使用的备忘录不会列入列表或历史记录，离开时自动删除。

第一个 Markdown 标题决定文件夹和文件名，例如 \`计划/计划.md\`。修改标题时附件也会一起移动。重名时会附加创建时间。没有标题时使用创建时间，删除标题后保留原名称。旧备忘录会在下次保存时迁移。

**清空备忘录** 后，切换文档或关闭时才会将文件移入回收站，同时删除空文件夹和历史记录。如果同一文件夹内还有其他文件或子文件夹，则仅清空正文并保留历史记录。历史记录和备忘录中，文件名下方的图标按类型显示文件数量，包括子文件夹内的文件。

选择[资料库](#start.sideMenu)中的 **备忘录** 可重新打开以前的文档。多个 Cerudew 实例共享文件历史记录。可在 **设置 → 资料库 → 文件历史记录数量上限** 中调整保存数量（1 至 1,000，默认为 100）。历史记录可按文件名或路径搜索，备忘录可按文件名或正文搜索。选择文件进行预览，双击、按 Enter 或选择 **打开**。选择 **打开所在文件夹** 可查看文件位置。点击 **资料库** 标题可返回上次的标签页。若要从未命名的草稿开始，将启动文档改回 **untitled**。`,
      ko: `1. 데스크톱 메뉴에서 **설정 → 시작 및 저장 위치 → 시작 문서 → 메모**를 선택한다. 시작 화면은 별도로 설정할 수 있다.
2. 쓰기 가능한 메모 폴더를 지정한다. 기본 위치는 실행 파일 옆의 \`memo\` 폴더다.
3. 시작할 때 전용 폴더와 빈 메모를 만든다. 파일 창의 열림 상태를 유지하고 메모를 선택한다. 공백 이외의 문자를 입력하거나 이미지를 붙여 넣고 직접 저장하거나 약 0.4초 동안 입력을 멈추면 저장된다. 사용하지 않은 메모는 목록과 기록에 표시되지 않고 떠날 때 삭제된다.

첫 번째 Markdown 제목을 폴더와 파일 이름으로 사용한다. 예를 들어 제목이 계획이면 \`계획/계획.md\`로 저장한다. 제목을 바꾸면 첨부 파일도 함께 이동한다. 이름이 겹치면 생성 일시를 덧붙인다. 제목이 없으면 생성 일시를 사용하며 나중에 제목을 지우면 기존 이름을 유지한다. 이전 메모는 다음에 저장할 때 새 구조로 옮긴다.

**메모를 비우면** 다른 문서로 전환하거나 메모를 닫을 때 파일을 휴지통으로 보내고 빈 폴더와 기록을 삭제한다. 같은 폴더에 다른 파일이나 하위 폴더가 있으면 본문만 비우고 기록을 유지한다. 기록과 메모 목록의 파일 이름 아래에 하위 폴더까지 포함한 유형별 파일 수가 표시된다.

[라이브러리](#start.sideMenu)의 **메모**에서 이전 문서를 다시 열 수 있다. 실행 중인 모든 Cerudew가 파일 기록을 공유한다. **설정 → 라이브러리 → 파일 기록 보관 개수**에서 1~1,000개로 변경할 수 있다(기본값 100개). 기록은 파일 이름이나 경로로, 메모는 파일 이름이나 본문으로 검색한다. 파일을 선택하여 미리 보고 두 번 클릭하거나 Enter 또는 **열기**를 누른다. **저장 폴더 열기**로 파일의 위치를 확인한다. **라이브러리** 제목을 누르면 마지막 탭으로 돌아간다. 이름 없는 초안으로 시작하려면 시작 문서를 **untitled**로 되돌린다.`,
      vi: `Trên máy tính, mở **Thiết lập → Khởi động và lưu trữ → Tài liệu khi khởi động → Ghi chú**. Chọn **Thư mục ghi chú** để đặt nơi lưu. Khi khởi động, ứng dụng tạo ghi chú trống trong thư mục riêng và chọn ghi chú mà không thay đổi trạng thái mở hoặc đóng của ngăn Tệp. Ghi chú chưa dùng không xuất hiện trong danh sách hoặc lịch sử và sẽ bị xóa khi bạn rời đi. Sau khi nhập ký tự khác khoảng trắng hoặc dán ảnh, bạn có thể lưu thủ công hoặc ngừng gõ khoảng 0,4 giây để lưu tự động.

Tiêu đề Markdown đầu tiên đặt tên cho cả thư mục và tệp, chẳng hạn \`Kế hoạch/Kế hoạch.md\`. Đổi tiêu đề sẽ di chuyển cả tệp đính kèm. Nếu trùng tên, Cerudew thêm thời điểm tạo. Ghi chú chưa có tiêu đề dùng thời điểm tạo làm tên và giữ tên hiện tại nếu bạn xóa tiêu đề sau đó. Ghi chú cũ sẽ chuyển sang cấu trúc này khi lưu lần tiếp theo.

**Khi xóa hết nội dung**, tệp chỉ được chuyển vào thùng rác khi bạn đổi tài liệu hoặc đóng ghi chú. Lúc đó Cerudew xóa thư mục trống và mục lịch sử. Nếu thư mục có tệp khác hoặc thư mục con, Cerudew chỉ lưu nội dung trống và giữ mục lịch sử. Các biểu tượng dưới tên tệp trong lịch sử và ghi chú cho biết số tệp theo loại, tính cả thư mục con.

Chọn **Ghi chú** trong [Thư viện](#start.sideMenu) để mở lại tài liệu cũ. Các phiên Cerudew dùng chung lịch sử tệp. Đổi giới hạn trong **Thiết lập → Thư viện → Số tệp lưu trong lịch sử** (1–1.000, mặc định 100). Tìm trong lịch sử theo tên tệp hoặc đường dẫn, ghi chú theo tên tệp hoặc nội dung. Chọn để xem trước, rồi nhấp đúp, nhấn Enter hoặc chọn **Mở**. Chọn **Mở thư mục chứa tệp** để xem vị trí tệp. Nhấn tiêu đề **Thư viện** để trở lại thẻ trước.`,
    },
    keywords: ["メモ", "ライブラリ", "履歴", "library", "recent", "保存先", "startup", "memo", "untitled", "笔记", "메모"],
    related: ["start.files", "writing.search"],
  },
  {
    id: "writing.search",
    parent: "writing",
    title: { ja: "文書内を検索・置換する", en: "Find and replace in the source", zh: "在源文档中查找和替换", ko: "원문 찾기 및 바꾸기", vi: "Tìm và thay thế trong mã nguồn" },
    body: {
      ja: `1. \`Ctrl+F\` で検索、\`Ctrl+Shift+F\` で置換を開く。macOSでは \`Ctrl\` を \`⌘\` に読み替える。検索欄が空なら検索語から入力する。
2. **次へ** と **前へ** で移動する。大文字小文字の区別、単語単位、正規表現を切り替えられる。**すべて選択** で一致箇所をまとめて編集できる。
3. 置換後の文字列を入力し、まず **置換** で1件確認する。問題がなければ **すべて置換** を使う。\`Esc\` で閉じる。

検索対象は記法を含む原文全体。製品名 \`A-2\` を探すと画像のパスやコードにも一致する。\`A-2\` と \`A-20\` を区別する場合は単語単位で検索する。`,
      en: `1. Press \`Ctrl+F\` to find or \`Ctrl+Shift+F\` to replace. On macOS use \`⌘\` in place of Ctrl. If the search field is empty, enter a query first.
2. Use **Next** and **Previous** to move between matches. Toggle case sensitivity, whole words or regular expressions. **Select all** lets you edit every match together.
3. Enter the replacement. Try **Replace** once before using **Replace all**. Press \`Esc\` to close.

The search includes markup, paths and code. To change a product called \`A-2\` without matching \`A-20\`, enable whole words and check each path.`,
      zh: `1. 按 \`Ctrl+F\` 查找，按 \`Ctrl+Shift+F\` 替换。macOS 用 \`⌘\` 代替 Ctrl。若搜索框为空，先输入要查找的文本。
2. 用 **下一个** 和 **上一个** 跳转。可启用区分大小写、全字匹配或正则表达式。**全选** 可同时编辑所有匹配项。
3. 输入替换文本。先用 **替换** 检查一处，再执行 **全部替换**。按 \`Esc\` 关闭。

查找范围包含标记、路径和代码。要把产品名 \`A-2\` 与 \`A-20\` 区分开，请开启全字匹配并检查路径。`,
      ko: `1. \`Ctrl+F\`로 찾기, \`Ctrl+Shift+F\`로 바꾸기를 연다. macOS에서는 Ctrl 대신 \`⌘\`를 누른다. 검색란이 비어 있으면 검색어부터 입력한다.
2. **다음**과 **이전**으로 이동한다. 대소문자 구분, 단어 단위, 정규 표현식을 선택할 수 있다. **모두 선택**으로 일치 항목을 함께 편집한다.
3. 바꿀 내용을 입력한다. **바꾸기**로 한 곳을 먼저 확인한 뒤 **모두 바꾸기**를 사용한다. \`Esc\`로 닫는다.

검색 범위에 마크업, 경로, 코드도 포함된다. 제품명 \`A-2\`와 \`A-20\`을 구분하려면 단어 단위로 검색하고 경로를 확인한다.`,
      vi: `Nhấn \`Ctrl+F\` để tìm hoặc \`Ctrl+Shift+F\` để thay thế. Trên macOS dùng \`⌘\` thay \`Ctrl\`. Dùng các nút trước và sau để kiểm tra kết quả. Có thể phân biệt chữ hoa và chữ thường, tìm nguyên từ hoặc dùng biểu thức chính quy. Kiểm tra vùng khớp trước khi chọn **Thay thế tất cả**.`,
    },
    keywords: ["検索", "置換", "find", "replace", "regex", "Ctrl+F", "查找", "검색"],
    related: ["start.edit", "start.memo", "shortcuts"],
  },
];
