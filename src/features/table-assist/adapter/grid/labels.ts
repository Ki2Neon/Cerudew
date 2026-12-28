import { getUiLanguage, t } from "../../../../i18n";

const labels: Record<string, [string, string, string, string]> = {
  "参照元を先に保存": ["Save the current document first", "请先保存当前文档", "현재 문서부터 저장", "Lưu tài liệu hiện tại trước"],
  "参照先を先に保存": ["Save the linked document first", "请先保存被引用的文档", "참조 문서부터 저장", "Lưu tài liệu liên kết trước"],
  "参照先が見つからない": ["Linked file unavailable", "找不到引用文件", "참조 파일을 찾을 수 없음", "Không tìm thấy tệp liên kết"],
  "フォルダーの読み書き権限が必要": ["Allow read and write access to the folder", "需要文件夹的读写权限", "폴더 읽기 및 쓰기 권한 필요", "Cần quyền đọc và ghi thư mục"],
  "見出し行は移動・削除・結合不可": ["The header cannot be moved, deleted or merged", "标题行不能移动、删除或合并", "머리글 이동, 삭제 및 병합 불가", "Không thể di chuyển, xoá hoặc gộp tiêu đề"],
  "表名": ["Table name", "表名", "표 이름", "Tên bảng"],
  "表のパラメータを追加": ["Add table parameters", "添加表格参数", "표 매개변수 추가", "Thêm tham số bảng"],
  "関数方式": ["Formula syntax", "公式模式", "수식 방식", "Cú pháp hàm"],
  "再計算": ["Recalculate", "重新计算", "다시 계산", "Tính lại"],
  "別表を参照": ["Reference a table", "引用其他表", "다른 표 참조", "Tham chiếu bảng"],
  "入力を確定": ["Confirm input", "确认输入", "입력 확인", "Xác nhận"],
  "式として貼り付け": ["Paste formulas", "粘贴公式", "수식 붙여넣기", "Dán công thức"],
  "値を貼り付け": ["Paste values", "粘贴值", "값 붙여넣기", "Dán giá trị"],
  "書式": ["Number format", "数字格式", "표시 형식", "Định dạng số"],
  "標準": ["General", "常规", "일반", "Chung"],
  "数値": ["Number", "数值", "숫자", "Số"],
  "桁区切り": ["Thousands", "千位分隔", "천 단위", "Phân tách hàng nghìn"],
  "百分率": ["Percent", "百分比", "백분율", "Phần trăm"],
  "円": ["Yen", "日元", "엔", "Yên"],
  "ドル": ["Dollar", "美元", "달러", "Đô la"],
  "ユーロ": ["Euro", "欧元", "유로", "Euro"],
  "小数桁": ["Decimal places", "小数位", "소수 자릿수", "Số thập phân"],
  "日付": ["Date", "日期", "날짜", "Ngày"],
  "時刻": ["Time", "时间", "시간", "Giờ"],
  "日時": ["Date and time", "日期和时间", "날짜와 시간", "Ngày giờ"],
  "文字列": ["Text", "文本", "텍스트", "Văn bản"],
  "無名の表を参照するため、次の表名を保存する": ["Save this name to reference the unnamed table", "保存表名以引用该表", "참조할 표 이름 저장", "Lưu tên để tham chiếu bảng"],
  "この文書": ["This document", "本文档", "현재 문서", "Tài liệu này"],
  "フォルダーを選択": ["Choose folder", "选择文件夹", "폴더 선택", "Chọn thư mục"],
  "上書きする？": ["Overwrite existing cells?", "覆盖原有单元格？", "기존 셀을 덮어쓸까요?", "Ghi đè ô đã có?"],
  "前回値を表示中": ["Showing last known value", "显示上次的值", "이전 값 표시 중", "Đang hiện giá trị cũ"],
  "式の結果が変わるセル": ["Cells with changed results", "结果更改的单元格", "결과가 바뀌는 셀", "Ô đổi kết quả"],
  "変更を適用": ["Apply changes", "应用更改", "변경 적용", "Áp dụng thay đổi"],
  "表の操作": ["Table actions", "表格操作", "표 작업", "Thao tác bảng"],
  "矢印キーで選択　Enterで実行　Escで閉じる": [
    "Arrows to move   Enter to run   Esc to close", "方向键选择　Enter 执行　Esc 关闭",
    "방향키로 선택　Enter 실행　Esc 닫기", "Mũi tên chọn   Enter thực hiện   Esc đóng",
  ],
  "内容消去": ["Clear contents", "清除内容", "내용 지우기", "Xóa nội dung"],
  "行全体": ["Entire row", "整行", "행 전체", "Cả hàng"],
  "列全体": ["Entire column", "整列", "열 전체", "Cả cột"],
  "式を維持してコピー": ["Copy with formulas", "复制公式", "수식 포함 복사", "Sao chép cả công thức"],
  "値だけコピー": ["Copy values", "仅复制值", "값만 복사", "Chỉ sao chép giá trị"],
  "元のセルに戻る": ["Return to edited cell", "返回编辑的单元格", "편집 셀로 돌아가기", "Trở lại ô đang sửa"],
  "更新待ち": ["Pending updates", "等待更新", "업데이트 대기 중", "Chờ cập nhật"],
  "再試行": ["Retry", "重试", "다시 시도", "Thử lại"],
  "関数を挿入": ["Insert function", "插入函数", "함수 삽입", "Chèn hàm"],
  "数式を入力": ["Enter formula", "输入公式", "수식 입력", "Nhập công thức"],
  "列幅を調整": ["Resize column", "调整列宽", "열 너비 조정", "Chỉnh chiều rộng"],
  "連続入力": ["Fill series", "填充序列", "연속 채우기", "Điền chuỗi"],
  "表の選択を解除": ["Exit table", "退出表格", "표 나가기", "Rời bảng"],
  "行または列の変更が曖昧なため参照位置を維持した": ["Ambiguous movement. References retained.", "移动不明确，保留原引用", "모호한 변경으로 참조 유지", "Không rõ vị trí, giữ tham chiếu"],
  "他の変更と競合するため停止した": ["Stopped due to conflicting changes", "因更改冲突而停止", "변경 충돌로 중지", "Dừng do xung đột"],
  "展開元のセルを編集": ["Edit the array's first cell", "请编辑数组首个单元格", "배열 첫 셀에서 편집", "Sửa ô đầu mảng"],
  "表名が無効または重複": ["Invalid or duplicate name", "名称无效或重复", "잘못되거나 중복된 이름", "Tên không hợp lệ hoặc trùng"],
  "先にセルの結合を解除": ["Unmerge cells first", "请先取消合并", "먼저 셀 병합 해제", "Bỏ gộp ô trước"],
  "表が見つからない": ["Table not found", "找不到表格", "표를 찾을 수 없음", "Không tìm thấy bảng"],
  "表の大きさの上限を超えた": ["Table size limit exceeded", "表格超出大小限制", "표 크기 제한 초과", "Bảng vượt quá giới hạn kích thước"],
  "表の範囲外": ["Outside the table", "超出表格范围", "표 범위 밖", "Ngoài phạm vi bảng"],
  "セルの書式が無効": ["Invalid cell format", "单元格格式无效", "잘못된 셀 서식", "Định dạng ô không hợp lệ"],
  "参照先の更新待ち": ["Waiting for the linked file to update", "等待引用文件更新", "참조 파일 업데이트 대기 중", "Đang chờ tệp liên kết cập nhật"],
  "ファイル間で参照が循環している": ["Circular reference between files", "文件间存在循环引用", "파일 간 순환 참조", "Tham chiếu vòng giữa các tệp"],
  "編集の完了後に再試行": ["Retry after editing is complete", "完成编辑后重试", "편집 완료 후 다시 시도", "Thử lại sau khi chỉnh sửa xong"],
  "数式を計算できない": ["Cannot evaluate the formula", "无法计算公式", "수식을 계산할 수 없음", "Không thể tính công thức"],
  "入力済みのセルは結合できない": ["Cannot merge occupied cells", "不能合并非空单元格", "값이 있는 셀은 병합 불가", "Không thể gộp ô đã có giá trị"],
};
export function label(key: string) {
  const lang = getUiLanguage();
  const entry = labels[key];
  if (!entry) return t(key, lang);
  return lang === "ja" ? key : entry[lang === "zh" ? 1 : lang === "ko" ? 2 : lang === "vi" ? 3 : 0];
}
export function dialectLabel(mode: string | null) {
  const current = mode === "google" ? "Google" : "Excel";
  const next = mode === "google" ? "Excel" : "Google";
  return { current, tooltip: label("関数方式") + "  " + current + " → " + next };
}
export function warning(code: unknown): string {
  const text = String(code);
  const split = text.lastIndexOf(" · ");
  const reason = split < 0 ? text : text.slice(split + 3);
  const message = label(({
    grid_limit: "表の大きさの上限を超えた", missing_table: "表が見つからない", out_of_bounds: "表の範囲外",
    invalid_format: "セルの書式が無効", file_cycle: "ファイル間で参照が循環している", upstream_pending: "参照先の更新待ち",
    editor_busy: "編集の完了後に再試行", stale_session: "編集の完了後に再試行", calculation_error: "数式を計算できない",
    invalid_patch: "他の変更と競合するため停止した", invalid_transform: "他の変更と競合するため停止した",
    invalid_axis: "見出し行は移動・削除・結合不可", header_merge: "見出し行は移動・削除・結合不可",
    missing_file: "参照先が見つからない", invalid_path: "参照先が見つからない",
    folder_permission: "フォルダーの読み書き権限が必要", save_document_first: "参照元を先に保存",
    save_reference_first: "参照先を先に保存", external_document_changed: "他の変更と競合するため停止した",
    history_conflict: "他の変更と競合するため停止した", invalid_name: "表名が無効または重複",
    partial_merge: "先にセルの結合を解除", spill_child: "展開元のセルを編集", ambiguous_axis: "行または列の変更が曖昧なため参照位置を維持した",
    stale_reference: "前回値を表示中", occupied: "入力済みのセルは結合できない",
  } as Record<string, string>)[reason] ?? reason);
  return split < 0 ? message : text.slice(0, split + 3) + message;
}
