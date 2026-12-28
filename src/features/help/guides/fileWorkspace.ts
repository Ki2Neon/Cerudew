import type { HelpTopic } from "../types.ts";

export const fileWorkspaceTopic: HelpTopic = {
  id: "start.fileWorkspace",
  parent: "start",
  title: {
    ja: "ファイラーで文書と素材を管理する",
    en: "Manage documents and assets in Files",
    zh: "在文件窗格中管理文档和素材",
    ko: "파일 창에서 문서와 자료 관리하기",
    vi: "Quản lý tài liệu và tư liệu trong ngăn Tệp",
  },
  body: {
    ja: `デスクトップ版で左端の **ファイラー** または Ctrl+Shift+E で開閉する。Markdown を開くと、その文書がツリーで選択される。登録したフォルダーの外にある場合は、親フォルダーがそのウィンドウの一時ルートになる。ファイラーを同時に表示するには **設定 → ワークスペース → Markdown ファイルを開いたときにファイラーを開く** をオンにする。

## フォルダーと検索
1. ツリーの空白を右クリックし、**ルートを追加** で作業フォルダーを登録する。**現在の文書をツリーで表示** と **すべて折りたたむ** もここから選べる。
2. ルートをドラッグして並べ替える。登録ルートの順序は保存される。一時ルートの位置は同じウィンドウで親フォルダーが変わるまで保たれる。別の一時ルートは末尾に表示される。登録ルートの表示名を変更したり登録を解除したりしても、実際のフォルダー名や中身は変わらない。
3. 各ルートの矢印でその下の階層を1段ずつ開閉する。上部で並べ替えの基準を選び、隣の矢印で昇順・降順を切り替える。外部の変更は自動で反映される。
4. ファイラーで Ctrl+F または検索ボタンを使い、**名前** や **本文** と検索範囲を選ぶ。結果を選ぶと該当行や PDF のページに移動する。画像だけのページは本文検索の対象外。Esc で検索を閉じる。

## プレビュー
ファイルを選ぶと下部にプレビューが出る。右端で幅、プレビューの上端で高さを調整する。上部のボタンでプレビュー枠を表示・非表示にする。

プレビューをクリックするか Space で拡大表示する。どちらの表示でも Ctrl+ホイールで拡大・縮小できる。PDF のページ送りと Markdown の表示切り替えは拡大表示で行う。動画はミュート・停止状態で開き、下部のボタンで再生・一時停止する。ファイルを開くにはツリーで Enter またはダブルクリック。

## 整理と挿入
フォルダーを右クリックし、**新規ファイル** または **新規フォルダー** を選ぶ。ファイルを右クリックした場合は同じ階層に作成する。F2 で改名し、Ctrl+Shift+N でフォルダーを作成できる。ツリー上で名前を入力し、Enter または外側のクリックで確定する。Esc または空欄で取り消す。作成後は新しい項目が選択され、編集中の文書は変わらない。

Ctrl+クリックで個別に、Shift+クリックで範囲を選択する。Delete で確認後にごみ箱へ移動する。同じルート内へのドラッグで移動、別ルートへはコピーする。Ctrl でコピー、Shift で移動を指定できる。

保存済み文書の編集欄にドロップすると相対リンクを挿入する。複製するには右クリックして **コピーして挿入** を選ぶ。ファイラーで改名・移動すると、登録ルートとそのウィンドウの一時ルート内の Markdown も相対リンクが更新される。外部での改名は通知のパスを確認し、**リンクを修正** を選ぶ。`,
    en: `On desktop, click **Files** on the left or press Ctrl+Shift+E to toggle the pane. Opening a Markdown document selects it in the tree. If it is outside your registered folders, its parent folder becomes a temporary root in that window. To open the pane at the same time, enable **Settings → Workspace → Show the files pane when opening a Markdown file**.

## Folders and search
1. Right-click an empty area in the tree and select **Add root folder**. The same menu offers **Show current document in tree** and **Collapse all**.
2. Drag roots to reorder them. The order of registered roots is saved. A temporary root keeps its position in this window while the parent folder stays the same. A new temporary root appears at the end. Changing a registered root’s label or removing its registration leaves the folder and its contents intact.
3. Use the arrows on each root to expand or collapse its branches one level at a time. Choose a sort field at the top and click the adjacent arrow to reverse the order. The tree updates automatically when files change.
4. With focus in Files, press Ctrl+F or click Search. Choose **Name** or **Content** and a search scope. Select a match to jump to the line or PDF page. Only pages with a text layer support text search. Press Esc to close search.

## Preview
Select a file to preview it below. Drag the right edge to adjust the pane width or the divider above the preview to adjust its height. The preview button at the top shows or hides the entire preview area.

Click the preview or press Space to enlarge it. Hold Ctrl and scroll to zoom in either view. The large view includes PDF page controls and Markdown display modes. Videos start paused and muted. Use the controls below the video to play or pause it. To open a file, press Enter or double-click it in the tree.

## Organize files and insert assets
Right-click a folder and choose **New file** or **New folder**. Right-clicking a file creates the item alongside it. F2 renames an item and Ctrl+Shift+N creates a folder. Type the name in the tree. Press Enter or click away to confirm. Press Esc or leave the field empty to cancel. Creating an item selects it and keeps your current document open.

Ctrl-click to select individual items or Shift-click for a range. Delete moves the selection to the trash after confirmation. Drag to move items within a root or copy them across roots. Hold Ctrl to copy or Shift to move.

Drop a file into a saved document to insert a relative link. To duplicate it, right-click and choose **Copy and insert**. Moving or renaming an item in Files updates relative links in Markdown across your registered roots and the window’s temporary root. For external renames, check the paths in the notification before choosing **Update links**.`,
    zh: `在桌面版中，点击左侧的 **文件** 或按 Ctrl+Shift+E 可显示或隐藏文件窗格。打开 Markdown 文档后，树中会自动选中该文档。如果文档不在已注册的文件夹内，其上一级文件夹会成为当前窗口的临时根文件夹。要同时打开窗格，请启用 **设置 → 工作区 → 打开 Markdown 文件时显示文件窗格**。

## 文件夹和搜索
1. 右键点击文件树的空白处，选择 **添加根文件夹**。也可在此选择 **在树中显示当前文档** 或 **全部折叠**。
2. 拖动根文件夹可调整顺序。已注册的根文件夹顺序会保存。只要父文件夹不变，临时根文件夹就会在当前窗口中保持原位。新的临时根文件夹会出现在末尾。更改已注册根文件夹的显示名称或取消注册不会影响实际文件夹及其内容。
3. 点击各根文件夹上的箭头，可逐层展开或折叠各个分支。在顶部选择排序依据，点击旁边的箭头可切换升序和降序。文件变化会自动反映在树中。
4. 在文件窗格内按 Ctrl+F 或点击搜索按钮，选择 **名称** 或 **正文** 及搜索范围。点击结果可跳转到对应行或 PDF 页面。仅含图片的页面不支持正文搜索。按 Esc 关闭搜索。

## 预览
选中文件后可在下方预览。拖动窗格右边缘调整宽度，拖动预览上边缘调整高度。顶部的预览按钮可显示或隐藏整个预览区。

点击预览或按空格键可放大显示。两种视图均可按住 Ctrl 滚动鼠标滚轮进行缩放。在放大视图中可以为 PDF 翻页或切换 Markdown 显示模式。视频默认静音并暂停，使用下方控件播放或暂停。要打开文件，在树中按 Enter 或双击文件。

## 整理文件和插入素材
右键点击文件夹，选择 **新建文件** 或 **新建文件夹**。右键点击文件时，新项目建在同一层级。按 F2 重命名，按 Ctrl+Shift+N 新建文件夹。直接在树中输入名称，按 Enter 或点击其他位置确认。按 Esc 或留空可取消。新建后自动选中新项目，当前文档保持打开。

按住 Ctrl 点击可逐项选择，按住 Shift 点击可选择范围。按 Delete 并确认后移入回收站。在同一根文件夹内拖动可移动文件，拖到其他根文件夹会复制文件。按住 Ctrl 复制，按住 Shift 移动。

将文件拖到已保存的文档中可插入相对链接。要复制素材，右键选择 **复制并插入**。在文件窗格中重命名或移动文件时，Cerudew 会更新已注册根文件夹和当前窗口临时根文件夹内 Markdown 文档的相对链接。在外部重命名后，请先核对通知中的路径，再选择 **更新链接**。`,
    ko: `데스크톱 앱 왼쪽의 **파일**을 클릭하거나 Ctrl+Shift+E를 눌러 파일 창을 열고 닫는다. Markdown 문서를 열면 트리에서 해당 문서가 선택된다. 등록한 폴더 밖에 있는 문서는 상위 폴더가 해당 창의 임시 루트가 된다. 문서와 함께 파일 창을 열려면 **설정 → 작업 공간 → Markdown 파일을 열 때 파일 창 표시**를 켠다.

## 폴더 및 검색
1. 트리의 빈 곳을 오른쪽 클릭하고 **루트 폴더 추가**를 선택한다. 여기서 **트리에 현재 문서 표시**와 **모두 접기**도 선택할 수 있다.
2. 루트를 끌어 순서를 바꾼다. 등록한 루트의 순서는 저장된다. 상위 폴더가 같으면 현재 창에서 임시 루트의 위치가 유지된다. 새 임시 루트는 맨 아래에 표시된다. 등록한 루트의 표시 이름을 바꾸거나 등록을 해제해도 실제 폴더와 파일은 그대로 남는다.
3. 각 루트의 화살표로 하위 폴더를 한 단계씩 펼치거나 접는다. 위에서 정렬 기준을 고르고 옆의 화살표로 오름차순과 내림차순을 전환한다. 외부 변경 사항은 자동으로 반영된다.
4. 파일 창에서 Ctrl+F를 누르거나 검색 버튼을 클릭하고 **이름** 또는 **본문**과 검색 범위를 선택한다. 결과를 선택하면 해당 줄이나 PDF 페이지로 이동한다. 이미지만 있는 페이지는 본문 검색에서 제외된다. Esc로 검색을 닫는다.

## 미리 보기
파일을 선택하면 아래에 미리 보기가 나타난다. 오른쪽 가장자리를 끌어 너비를 조절하고 미리 보기 위쪽 경계선을 끌어 높이를 조절한다. 상단의 미리 보기 버튼으로 미리 보기 영역 전체를 표시하거나 숨긴다.

미리 보기를 클릭하거나 스페이스바를 누르면 크게 볼 수 있다. 두 화면 모두 Ctrl을 누른 채 마우스 휠을 돌려 확대하거나 축소한다. 큰 화면에서 PDF 페이지를 넘기거나 Markdown 보기 모드를 바꾼다. 동영상은 음소거 및 일시 정지 상태로 열리며 아래쪽 버튼으로 재생하거나 일시 정지한다. 트리에서 Enter를 누르거나 파일을 두 번 클릭하면 열린다.

## 파일 정리와 자료 삽입
폴더를 오른쪽 클릭하고 **새 파일** 또는 **새 폴더**를 선택한다. 파일을 오른쪽 클릭하면 같은 위치에 새 항목을 만든다. F2로 이름을 바꾸고 Ctrl+Shift+N으로 폴더를 만든다. 트리에서 이름을 입력하고 Enter를 누르거나 바깥을 클릭해 확정한다. Esc를 누르거나 빈칸으로 두면 취소된다. 만든 항목이 선택되고 편집 중인 문서는 유지된다.

Ctrl을 누른 채 클릭하면 개별 항목을 선택하고 Shift를 누른 채 클릭하면 범위를 선택한다. Delete를 누르고 확인하면 휴지통으로 이동한다. 같은 루트 안으로 끌면 이동하고 다른 루트로 끌면 복사한다. Ctrl로 복사, Shift로 이동을 지정한다.

저장한 문서의 편집기로 파일을 끌면 상대 링크가 삽입된다. 복사본이 필요하면 오른쪽 클릭하고 **복사하여 삽입**을 선택한다. 파일 창에서 항목을 옮기거나 이름을 바꾸면 등록된 루트와 해당 창의 임시 루트에 있는 Markdown 문서의 상대 링크가 갱신된다. 외부에서 이름을 바꾸면 알림의 경로를 확인하고 **링크 수정**을 선택한다.`,
    vi: `Trong ứng dụng máy tính, nhấp **Tệp** ở bên trái hoặc nhấn Ctrl+Shift+E để mở hay đóng ngăn tệp. Khi mở một tài liệu Markdown, ứng dụng chọn tài liệu đó trong cây. Nếu tài liệu nằm ngoài các thư mục đã đăng ký, thư mục chứa nó trở thành thư mục gốc tạm thời của cửa sổ hiện tại. Để mở cả ngăn tệp, bật **Thiết lập → Không gian làm việc → Hiện ngăn tệp khi mở tệp Markdown**.

## Thư mục và tìm kiếm
1. Nhấp chuột phải vào khoảng trống trong cây rồi chọn **Thêm thư mục gốc**. Tại đây cũng có **Hiện tài liệu hiện tại trong cây** và **Thu gọn tất cả**.
2. Kéo các thư mục gốc để đổi thứ tự. Thứ tự của các thư mục gốc đã đăng ký được lưu lại. Thư mục gốc tạm thời giữ nguyên vị trí trong cửa sổ này khi thư mục mẹ không đổi. Thư mục gốc tạm thời mới xuất hiện ở cuối danh sách. Đổi tên hiển thị hoặc bỏ đăng ký vẫn giữ nguyên thư mục và nội dung bên trong.
3. Dùng các mũi tên trên từng thư mục gốc để mở rộng hoặc thu gọn từng cấp. Chọn tiêu chí sắp xếp ở trên và nhấp mũi tên bên cạnh để đảo thứ tự. Cây tự cập nhật khi tệp thay đổi.
4. Trong ngăn tệp, nhấn Ctrl+F hoặc nhấp nút tìm kiếm. Chọn **Tên** hoặc **Nội dung** và phạm vi tìm kiếm. Chọn kết quả để đến dòng hoặc trang PDF tương ứng. Trang chỉ có hình ảnh không hỗ trợ tìm kiếm nội dung. Nhấn Esc để đóng tìm kiếm.

## Xem trước
Chọn tệp để xem trước ở phía dưới. Kéo cạnh phải để chỉnh chiều rộng hoặc đường phân cách phía trên bản xem trước để chỉnh chiều cao. Nút xem trước ở trên cùng cho phép hiện hoặc ẩn cả khung.

Nhấp vào bản xem trước hoặc nhấn phím cách để mở rộng. Trong cả hai chế độ, giữ Ctrl và cuộn chuột để phóng to hoặc thu nhỏ. Ở chế độ mở rộng, bạn có thể chuyển trang PDF hoặc đổi chế độ hiển thị Markdown. Video mở ở trạng thái tạm dừng và tắt tiếng. Dùng các nút bên dưới để phát hoặc tạm dừng. Để mở tệp, nhấn Enter hoặc nhấp đúp vào tệp trong cây.

## Sắp xếp và chèn tệp
Nhấp chuột phải vào thư mục, chọn **Tệp mới** hoặc **Thư mục mới**. Nếu nhấp chuột phải vào tệp, mục mới nằm cùng cấp với tệp đó. F2 đổi tên và Ctrl+Shift+N tạo thư mục. Nhập tên ngay trong cây rồi nhấn Enter hoặc nhấp ra ngoài để xác nhận. Nhấn Esc hoặc để trống để hủy. Mục vừa tạo được chọn và tài liệu hiện tại vẫn mở.

Giữ Ctrl khi nhấp để chọn từng mục hoặc Shift để chọn một dải. Nhấn Delete và xác nhận để chuyển vào thùng rác. Kéo trong cùng thư mục gốc để di chuyển, kéo sang thư mục gốc khác để sao chép. Giữ Ctrl để sao chép hoặc Shift để di chuyển.

Kéo tệp vào tài liệu đã lưu để chèn liên kết tương đối. Để tạo bản sao, nhấp chuột phải rồi chọn **Sao chép và chèn**. Khi bạn đổi tên hoặc di chuyển tệp ở đây, Cerudew cập nhật liên kết tương đối trong tài liệu Markdown thuộc các thư mục gốc đã đăng ký và thư mục gốc tạm thời của cửa sổ. Khi đổi tên bên ngoài ứng dụng, kiểm tra đường dẫn trong thông báo trước khi chọn **Cập nhật liên kết**.`,
  },
  keywords: ["ファイラー", "ルート", "相対リンク", "PDF", "Files", "Explorer", "folder", "drag", "drop", "Ctrl+Shift+E", "Ctrl+F", "F2"],
  related: ["start.files", "start.workspace", "start.sideMenu", "media", "shortcuts"],
};
