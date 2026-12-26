# AutoRIS - Chrome Extension: PACS Lung-RADS v2026 Translator & RIS Auto-Fill

Tiện ích mở rộng Google Chrome (Manifest V3) chuyên dụng cho Bác sĩ Chẩn đoán Hình ảnh: **Dịch và chuẩn hoá báo cáo CLVT lồng ngực từ PACS theo chuẩn ACR Lung-RADS v2026, sau đó tự động điền chính xác vào dòng Phổi phải, Phổi trái và Kết luận trên hệ thống RIS.**

Hỗ trợ đồng thời:
- **Phòng đọc nội bộ / Lab**: `http://192.168.50.105/ris/study/reading`
- **Bệnh viện Đại học Y Hà Nội**: `https://pacs.benhviendaihocyhanoi.com/ris/study/reading`
- **Trang PACS**: `http://192.168.50.110:30979/*`

---

## Tính Năng Chính (v2.5.0)

1. **Tuỳ Chọn Mô Tả Kích Thước Nốt Ngắn Gọn (`"kích thước 3×3 mm"`)**:
   - Bật/tắt đồng bộ ở 3 nơi: **Popup Cài đặt**, **thanh công cụ PACS** (`📏 Gọn (3×3 mm)`) và **thanh nổi RIS** (`📏 Mô tả gọn (3×3 mm)`).
   - Mặc định tắt để giữ nguyên `"kích thước 3×3 mm (đường kính trung bình 3 mm)"`. Khi bật, extension chỉ ẩn phần `(đường kính trung bình ... mm)` ở bước xuất cuối sau khi đã tính toán & kiểm định đầy đủ phân độ ACR Lung-RADS v2026; đổi chế độ rồi bấm **`F8`** là áp dụng lại ngay không cần gọi AI.

2. **Mở Thẳng Cửa Sổ Tìm Nốt Phổi uAI Từ RIS (Phím tắt `F10` hoặc `Alt+U`)**:
   - Đọc tự động PID (cùng `accessionNumber` / `StudyUID` nếu có) của ca đang mở trên RIS qua bộ quét đa tầng (`selection` → URL → selector → label kề cạnh → regex → dòng bảng chọn → clipboard/hộp nhập tay dự phòng).
   - Tra cứu trực tiếp API nội bộ uAI (`http://192.168.50.110:30979/api/pa/new_study_list` & `get_first_image_info`) và mở thẳng cửa sổ **CT Pulmonary Nodules (`app=3`)**, tự động tái sử dụng tab `/index` đang mở để không đẻ thêm hàng chục tab.

2. **Dịch & Chuẩn Hoá ACR Lung-RADS v2026 (Phím tắt `F9` trên PACS)**:
   - Làm tròn trục dài, trục ngắn và đường kính trung bình đến **số nguyên mm gần nhất**.
   - Áp dụng đầy đủ tiêu chuẩn mới ACR Lung-RADS v2026: nốt kính mờ thuần tuý `< 6 mm` và nốt đặc tiếp giáp màng phổi/rãnh liên thuỳ `< 10 mm` (không co kéo) xếp **Lung-RADS 1**, ngưỡng tăng trưởng `>= 2 mm/12 tháng`, cập nhật nang phổi không điển hình và nốt đường thở.
   - Tích hợp 9Router (`https://9router.hoang.qzz.io/v1`) với model mặc định **`gemini-4-hydrogen`**, fast-fallback **`gemini-3.5-flash-lite`** (fail-fast 12s) và dự phòng trực tiếp Google Gemini API (luân phiên 3 key).

3. **Tự Động Điền Phẫu Thuật Sang RIS**:
   - Chỉ cập nhật **Phổi phải**, **Phổi trái** và **Kết luận** — giữ nguyên toàn bộ các cơ quan khác trong mẫu RIS.
   - Kiểm tra dấu vân tay ca bệnh (chống ghi nhầm sang ca khác khi mở nhiều tab RIS).
   - Đồng bộ 2 chiều nốt rãnh liên thuỳ và nốt vôi hoá, chống bịa nốt vôi hoá từ mạch vành.

4. **Thanh Điều Khiển Nổi Trên RIS**:
   - Nút **Mở uAI tìm nốt** (`F10` / `Alt+U`) tự động tick chọn tab RIS hiện tại.
   - Xem trước kết quả dịch PACS Lung-RADS v2026 gần nhất.
   - Nút **Điền lại** (`F8` / `Alt+D`), **Hoàn tác** và **Báo lỗi / Lưu ca sửa** (`Ctrl+Shift+S` / `Alt+S`).
   - Tự động cập nhật luật `ClinicalSynthesizer` (OTA) từ VPS.

---

## Hướng Dẫn Cài Đặt Lên Google Chrome

1. Mở trình duyệt Google Chrome và truy cập: `chrome://extensions/`
2. Bật công tắc **Developer mode (Chế độ dành cho nhà phát triển)**.
3. Bấm **Load unpacked (Tải tiện ích đã giải nén)** và chọn thư mục extension đã giải nén.
4. **Quy trình 2 phím trên ca CT ngực**: Đứng ở trang đọc RIS nhấn **`F10`** (hoặc **`Alt+U`**) để mở thẳng cửa sổ tìm nốt uAI → xem nốt xong nhấn **`F9`** để dịch Lung-RADS v2026 và tự động điền ngược về đúng tab RIS.
