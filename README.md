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
  - Phân loại minh bạch 100% theo **Sổ quy tắc CRUD do bạn tự đặt** (`Số TK` → `Tên đối ứng` → `Từ khóa`, không tự đoán nội bộ hay nạp quy tắc đoán sẵn); dòng chưa có quy tắc vào tab `Cần phân loại` để bạn tự chọn và dạy 1 lần.
- **Biểu đồ cột dòng tiền (CSS thuần)** theo chuẩn **"Trong X"**:
  - **Ngày:** 4 buổi **Sáng (`5h–10h`) · Trưa (`10h–15h`) · Tối (`15h–22h30`) · Đêm (`22h30–5h`)**.
  - **Tuần:** 7 ngày **T2 → CN**.
  - **Tháng:** từng ngày **1–31**.
  - **Năm:** 12 tháng **T1–T12**.
  - Hỗ trợ điều hướng `‹ ›` và khoan sâu (`Xem buổi ›` / `Xem ngày ›`).
- **Quản lý chi tiết:** nút **`+ Chi tiết`** trên thanh nhập nhanh mở hộp thoại ghi/sửa giao dịch (chọn ngày & **giờ**); **CRUD Danh mục** tùy chỉnh (chỉ giữ duy nhất `Khác` làm mặc định hệ thống, thêm / đổi tên tự cập nhật giao dịch & quy tắc cũ / xóa an toàn, đồng bộ D1); bộ lọc Lịch sử tự rút gọn chỉ hiện các danh mục có trong tháng kèm số lượng; hoàn tác khi xóa (Undo toast).
- **Đồng bộ đám mây (Cloudflare D1):** bảo vệ bằng Mã PIN (`APP_SECRET`), hỗ trợ API `/api/quick` cho Apple Shortcuts.

### 3. Tài liệu (Docs — kiểu Notion / Google Docs)
- Danh sách gọn kiểu Notion (chỉ hiện **Tiêu đề + giờ cập nhật**), tìm kiếm được cả trong nội dung bài.
- Soạn thảo trực quan WYSIWYG: H1/H2, in đậm/nghiêng/gạch chân/gạch ngang, highlight, danh sách, **checklist tương tác**, trích dẫn, khối code, phím tắt markdown (`# `, `- `, `[] `, `> `).
- Chống XSS (`setHTML` / `DOMPurify` + lọc tầng server), tự động lưu và đồng bộ lên Cloudflare D1.

### 4. Mindmap học tập
- Tạo/xóa nhiều sơ đồ theo chủ đề, thêm/xóa nhánh con, thu gọn/mở rộng, ghi chú cho từng nút.

### 5. Chrome Extension (`extension/`)
- Side Panel chụp vùng màn hình hoặc dán ảnh từ Windows (`Win + Shift + S` → `Ctrl + V` / kéo thả) để OCR & dịch tiếng Nhật.
- Hỗ trợ hiển thị **Hiragana (Furigana)**, **phân tích Ngữ pháp & Kanji** theo yêu cầu, chuỗi model dự phòng tự động.

## Công nghệ sử dụng

- **Frontend (PWA):** React 19 + Vite 6 + CSS thuần (không phụ thuộc thư viện biểu đồ nặng).
- **Backend & Database:** Cloudflare Workers (`worker/index.js`) + Cloudflare D1 (`transactions`, `account_rules`, `categories`, `documents`).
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
├── extension/                  # Chrome Extension (Manifest V3) OCR & học tiếng Nhật
├── sample/                     # (Chỉ lưu cục bộ, bị chặn bởi .gitignore) File mẫu test sao kê / hóa đơn
└── src/
    ├── main.jsx                # Điểm khởi chạy React
    ├── App.jsx                 # Điều hướng 4 tab: Tổng quan · Tài liệu · Mindmap · Chi tiêu
    ├── api.js                  # Giao tiếp API đồng bộ Cloudflare D1
    ├── constants.js            # Danh mục mặc định và khóa lưu trữ
    ├── htmlSanitizer.js        # Làm sạch HTML an toàn cho trình soạn thảo Tài liệu
    ├── statementParser.js      # Phân tích sao kê VietinBank theo quy tắc CRUD
    ├── xlsxReader.js           # Đọc file .xlsx thuần JS trên trình duyệt
    ├── utils.js                # Định dạng tiền VNĐ, ngày giờ, chia 4 buổi trong ngày
    ├── index.css               # Giao diện responsive cho Windows & iPhone
    └── components/
        ├── HomeView.jsx                # Màn hình Tổng quan mặc định
        ├── ExpenseView.jsx             # Quản lý Thu / Chi & lịch sử
        ├── ExpenseChart.jsx            # Biểu đồ cột Ngày (4 buổi) / Tuần / Tháng / Năm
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

1. Cài đặt thư viện: `npm install`
2. Chạy thử giao diện trên máy: `npm run dev`
3. Build bản chính thức: `npm run build`
4. Deploy tự động: push lên nhánh `main` để Cloudflare Workers tự build và cập nhật (yêu cầu cấu hình Runtime Secrets `APP_SECRET` và `GEMINI_API_KEY` trên Cloudflare Dashboard).
