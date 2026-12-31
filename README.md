# Aoi Minato (MyApp)

Ứng dụng cá nhân (PWA) gom các tác vụ hằng ngày vào 1 nơi cho **Windows** & **iPhone**, đồng bộ thời gian thực qua **Cloudflare Workers + D1**, kèm **Chrome Extension** học & dịch nhanh tiếng Nhật.

- **Bản chạy trực tiếp (PWA):** https://aoi-minato.flugel.workers.dev/

## Tính năng hiện có

### 1. Tổng quan (Home Dashboard — màn hình mặc định)
- Tóm tắt nhanh thu/chi tháng hiện tại, nhập nhanh 1 dòng ngay tại màn hình chính.
- Truy cập nhanh Tài liệu gần đây và Mindmap học tập.

### 2. Dòng tiền & Chi tiêu
- **Nhập nhanh 1 dòng** (`phở 45k`, `+10tr lương`, `hôm qua...`): tách chính xác số tiền, loại Thu/Chi theo dấu `+`, ngày & ghi chú (không đoán mò danh mục — mặc định `Khác` và cho chọn nhanh danh mục ngay dòng xem trước); tự chuyển sang Gemini Flash Lite nếu nhập nhiều món hoặc tải ảnh hóa đơn.
- **Nhập sao kê Excel (`.xlsx` VietinBank)** hoàn toàn trên trình duyệt (không tải file gốc lên server):
  - Đọc `.xlsx` thuần JS (`DecompressionStream`), tự chống trùng 2 lớp.
  - Phân loại minh bạch 100% theo **Sổ quy tắc CRUD do bạn tự đặt** dạng **`NẾU gặp ... → THÌ xếp vào ...`** (`Số TK` → `Tên đối ứng` → `Từ khóa`): tự liệt kê các nhóm ghi chú thực tế đang nằm ở `"Khác"` (kèm số giao dịch & tổng tiền) để bấm chọn xếp danh mục trực tiếp không cần nhớ gõ tay, hỗ trợ áp dụng hàng loạt cho giao dịch cũ.
- **Biểu đồ cột dòng tiền (CSS thuần)** với 3 mức gọn gàng:
  - **Tháng:** từng ngày **1–31** trong tháng đang xem (điều hướng `‹ ›`).
  - **Năm:** 12 tháng **T1–T12** trong năm đang xem (bấm cột tháng để đổi tháng & khoan sâu `Xem ngày ›`).
  - **Tất cả:** tổng hợp theo từng năm có dữ liệu (bấm cột năm để khoan sâu `Xem tháng ›`).
- **Quản lý chi tiết:** nút **`+ Chi tiết`** trên thanh nhập nhanh mở hộp thoại ghi/sửa giao dịch (chọn ngày & **giờ**); **CRUD Danh mục** tùy chỉnh (chỉ giữ duy nhất `Khác` làm mặc định hệ thống, thêm / đổi tên tự cập nhật giao dịch & quy tắc cũ / xóa an toàn, đồng bộ D1); bộ lọc Lịch sử tự rút gọn chỉ hiện các danh mục có trong tháng kèm số lượng; hoàn tác khi xóa (Undo toast).
- **Đồng bộ đám mây (Cloudflare D1):** bảo vệ bằng Mã PIN (`APP_SECRET`), hỗ trợ API `/api/quick` cho Apple Shortcuts.

### 3. Tài liệu (Docs — kiểu Notion / Google Docs)
- Danh sách gọn kiểu Notion (chỉ hiện **Tiêu đề + giờ cập nhật**), tìm kiếm được cả trong nội dung bài.
- Soạn thảo trực quan WYSIWYG: H1/H2, in đậm/nghiêng/gạch chân/gạch ngang, highlight, danh sách, **checklist tương tác**, trích dẫn, khối code, phím tắt markdown (`# `, `- `, `[] `, `> `).
- Chống XSS (`setHTML` / `DOMPurify` + lọc tầng server), tự động lưu & đồng bộ Cloudflare D1, tự hỏi xác nhận trước khi xóa tài liệu có nội dung (trang trống xóa ngay 1 chạm).

### 4. Mindmap học tập
- Tạo/xóa nhiều sơ đồ theo chủ đề, thêm/xóa nhánh con, thu gọn/mở rộng, ghi chú cho từng nút.

### 5. App Windows độc lập (`desktop/`) & Chrome Extension (`extension/`)
- **App Windows (`desktop/`, Python 3.12 + Edge WebView2):** mã nguồn độc lập 100% (không phụ thuộc `extension/`, không giả lập `chrome.*`), tự do phát triển riêng cho Windows:
  - **Chụp sạch 100% trong RAM (`Alt + Q` hoặc nút `Chụp & Dịch`):** khung kéo chụp độc lập (`snip_overlay.py`, hỗ trợ DPI 125%/150%/4K và đa màn hình), cắt ảnh trực tiếp trong RAM rồi giải phóng ngay — **không đè Clipboard, không sinh file rác trong `Pictures\Screenshots`**.
  - **Tự động dịch từ `Win + Shift + S` (song song):** theo dõi Win32 Clipboard siêu nhẹ (có nút bật/tắt ngay trên giao diện), kèm dán thủ công `📋` / `Ctrl + V` / kéo thả file ảnh.
  - Nút **Ghim** giữ cửa sổ luôn nổi trên cùng (Always on Top), lưu API Key & cài đặt tại `%APPDATA%\AoiMinatoTranslator\storage.json`.
  - Hỗ trợ hiển thị **Hiragana (Furigana)**, **phân tích Ngữ pháp & Kanji** theo yêu cầu, chuỗi 5 model dự phòng tự động.
- **Chrome Extension (`extension/`):** bản Side Panel thuần Chrome độc lập (Load unpacked chạy thẳng).

## Công nghệ sử dụng

- **Frontend (PWA):** React 19 + Vite 6 + CSS thuần (không phụ thuộc thư viện biểu đồ nặng).
- **Backend & Database:** Cloudflare Workers (`worker/index.js`) + Cloudflare D1 (`transactions`, `account_rules`, `categories`, `documents`).
- **Windows Desktop App:** Python 3.12 + `pywebview` (dùng nhân Edge WebView2 có sẵn của Windows) + `Pillow`.
- **AI (tùy chọn):** Gemini API (chuỗi dự phòng Flash Lite / Flash) dùng qua biến bí mật trên Worker.

## Cấu trúc thư mục

```text
MyApp/
├── AGENTS.md                   # Quy tắc & bối cảnh làm việc cho AI
├── README.md                   # Tổng quan dự án và hướng dẫn chạy
├── index.html                  # HTML gốc (meta cho iPhone & PWA)
├── wrangler.jsonc              # Cấu hình Cloudflare Workers & D1 binding
├── public/
│   ├── manifest.json           # Khai báo PWA để cài ra màn hình chính iPhone
│   └── icon.svg                # Biểu tượng app
├── shared/
│   └── quickParser.js          # Bộ tách câu nhập nhanh dùng chung Frontend & Worker
├── worker/
│   └── index.js                # API Cloudflare Worker + D1 + Gemini fallback
├── desktop/                    # App Windows độc lập 100% (Python + Edge WebView2)
│   ├── app.py                  # Backend Windows: phím tắt Alt+Q, Win32 Clipboard watcher, Always-on-Top
│   ├── snip_overlay.py         # Khung kéo chụp độc lập 100% trong RAM (hỗ trợ DPI/đa màn hình)
│   ├── assets/                 # Biểu tượng app riêng của bản Windows
│   ├── ui/                     # Giao diện & logic JS riêng (index.html, styles.css, app.js — 0% chrome.*)
│   ├── launch.vbs              # Mở app ẩn cửa sổ dòng lệnh đen
│   ├── create-shortcut.ps1     # Tạo shortcut "Aoi Minato Dịch" ra màn hình Desktop Windows
│   └── requirements.txt        # Thư viện Python (pywebview, Pillow)
├── extension/                  # Chrome Extension (Manifest V3) độc lập OCR & học tiếng Nhật
├── sample/                     # (Chỉ lưu cục bộ, bị chặn bởi .gitignore) File mẫu test sao kê / hóa đơn
└── src/
    ├── main.jsx                # Điểm khởi chạy React
    ├── App.jsx                 # Điều hướng 4 tab: Tổng quan · Tài liệu · Mindmap · Chi tiêu
    ├── api.js                  # Giao tiếp API đồng bộ Cloudflare D1
    ├── constants.js            # Danh mục mặc định và khóa lưu trữ
    ├── htmlSanitizer.js        # Làm sạch HTML an toàn cho trình soạn thảo Tài liệu
    ├── statementParser.js      # Phân tích sao kê VietinBank theo quy tắc CRUD
    ├── xlsxReader.js           # Đọc file .xlsx thuần JS trên trình duyệt
    ├── utils.js                # Định dạng tiền VNĐ, ngày giờ và tìm kiếm không dấu
    ├── index.css               # Giao diện responsive cho Windows & iPhone
    └── components/
        ├── HomeView.jsx                # Màn hình Tổng quan mặc định
        ├── ExpenseView.jsx             # Quản lý Thu / Chi & lịch sử
        ├── ExpenseChart.jsx            # Biểu đồ cột Tháng / Năm / Tất cả
        ├── EditTransactionDialog.jsx   # Modal thêm chi tiết & sửa giao dịch (kèm ngày & giờ)
        ├── CategoriesDialog.jsx        # Quản lý CRUD Danh mục Thu / Chi tùy chỉnh
        ├── ImportStatementDialog.jsx   # Xem trước & nhập sao kê Excel
        ├── RulesDialog.jsx             # Quản lý CRUD Sổ quy tắc phân loại
        ├── SyncDialog.jsx              # Kết nối Cloud (PIN) & đồng bộ D1
        ├── DocsView.jsx                # Trình soạn thảo Tài liệu WYSIWYG
        ├── MindmapView.jsx             # Sơ đồ tư duy học tập
        └── HarborLogo.jsx              # Logo SVG động Aoi Minato
```

## Cách cài đặt & Chạy thử

### Web App (PWA)
1. Cài đặt thư viện: `npm install`
2. Chạy thử giao diện trên máy: `npm run dev`
3. Build bản chính thức: `npm run build`
4. Deploy tự động: push lên nhánh `main` để Cloudflare Workers tự build và cập nhật (yêu cầu cấu hình Runtime Secrets `APP_SECRET` và `GEMINI_API_KEY` trên Cloudflare Dashboard).

### App Windows độc lập (`desktop/`)
1. Tạo môi trường & cài thư viện nhẹ (~10 MB):
   ```powershell
   python -m venv desktop\.venv
   .\desktop\.venv\Scripts\python.exe -m pip install -r desktop\requirements.txt
   ```
2. Tạo shortcut ngoài Desktop: `.\desktop\create-shortcut.ps1`
3. Mở app bằng shortcut **Aoi Minato Dịch** trên Desktop (hoặc chạy `desktop\launch.vbs`).
