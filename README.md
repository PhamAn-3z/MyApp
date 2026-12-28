# Aoi Minato (MyApp)

Ứng dụng cá nhân (PWA) giúp gom mọi tác vụ cần làm vào 1 nơi, cá nhân hóa cao — đồng thời là dự án thực hành để học sâu lập trình và cách dùng AI hiệu quả.

## Mục tiêu & Phạm vi

### Sẽ làm (Phiên bản đầu - MVP)
- [x] **Mindmap học tập (màn hình mặc định):** tạo/xóa nhiều sơ đồ theo chủ đề, thêm/xóa nhánh con, thu gọn/mở rộng, ghi chú cho từng nút.
- [x] **Dòng tiền & chi tiêu (tab phụ):** ghi thu/chi, tổng hợp theo tháng, thống kê theo danh mục, lịch sử giao dịch.
- [ ] Lưu tạm cục bộ bằng `localStorage` (bước sau sẽ gắn **Supabase / Cloudflare D1** miễn phí để đồng bộ iPhone ↔ Windows).

### Chưa làm (Để sau)
- Việc cần làm (To-do) tích hợp chung.
- Đồng bộ dữ liệu đám mây (Supabase) và đăng nhập.
- Liên kết ngân hàng tự động, quét hóa đơn.

## Thiết bị & Công nghệ

- **Thiết bị sử dụng:** Máy tính Windows, điện thoại iPhone (dùng dưới dạng **PWA** — cài ra màn hình chính miễn phí).
- **Công nghệ chính:**
  - Giao diện (Frontend): **React + Vite** + CSS thuần.
  - Lưu trữ tạm thời: `localStorage` trên trình duyệt.

## Cấu trúc thư mục

```text
MyApp/
├── AGENTS.md           # Quy tắc & bối cảnh ngắn gọn cho AI
├── README.md           # Tổng quan dự án và hướng dẫn chạy
├── index.html          # File HTML gốc (có meta cho iPhone & PWA)
├── public/
│   ├── manifest.json   # Khai báo thông tin PWA để cài ra màn hình chính
│   └── icon.svg        # Biểu tượng app
└── src/
    ├── main.jsx        # Điểm khởi chạy React
    ├── App.jsx         # Giao diện & logic chính của dòng tiền/chi tiêu
    ├── constants.js    # Danh sách danh mục Thu / Chi
    ├── utils.js        # Hàm định dạng tiền VNĐ và ngày tháng
    └── index.css       # Giao diện đáp ứng cả iPhone & Windows
```

## Cách cài đặt & Chạy thử

1. Cài đặt thư viện: `npm install`
2. Chạy thử trên máy: `npm run dev`
3. Build bản chính thức: `npm run build`

## Tiến độ & Học được gì

- [x] Tạo file `AGENTS.md` và khung sườn `README.md`.
- [x] Chốt tính năng phiên bản đầu (MVP): Dòng tiền & Chi tiêu.
- [x] Chọn công nghệ phù hợp với Windows & iPhone: React + Vite (PWA).
- [x] Dựng bộ khung MVP đầu tiên.
- [ ] Dùng thử trên máy và đưa lên mạng miễn phí (Vercel / GitHub Pages) để cài thử lên iPhone.

