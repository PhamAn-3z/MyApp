# Aoi Minato — Extension Chụp & Dịch Trung/Nhật

Extension Chrome/Edge (chuẩn **Manifest V3**) giúp chụp nhanh một vùng chữ **tiếng Trung hoặc tiếng Nhật** trên trang web và dịch thẳng sang **tiếng Việt hoặc tiếng Anh** trong Side Panel — chạy tự động theo chuỗi dự phòng 4 model (**`gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → `gemma-4-26b-a4b-it` → `gemma-4-31b-it`**, tổng **90 RPM miễn phí**).

## Cấu trúc thư mục
- `manifest.json` — Khai báo quyền, Side Panel và service worker.
- `service-worker.js` — Mở Side Panel, chụp màn hình tab hiện tại và chèn khung kéo chọn.
- `content.js` — Khung kéo chuột chọn vùng chữ trên trang web (`Esc` để hủy).
- `sidepanel.html` / `sidepanel.css` / `sidepanel.js` — Giao diện, cắt nén ảnh JPEG và gọi API Gemini dịch 1 bước.

## Cách cài thử (1 phút)
1. Mở Chrome hoặc Edge → truy cập `chrome://extensions` (hoặc `edge://extensions`).
2. Bật **Developer mode** (Chế độ nhà phát triển) ở góc trên bên phải.
3. Bấm **Load unpacked** (Tải tiện ích đã giải nén) → chọn thư mục **`D:\MyApp\extension`**.
4. Bấm icon extension trên thanh công cụ để mở **Side Panel** → mở mục **Cài đặt API Key** → dán Gemini API Key miễn phí (từ `aistudio.google.com`) → bấm **Lưu cài đặt**.
5. Chọn ngôn ngữ đích (**Tiếng Việt / Tiếng Anh**) → bấm **Chụp vùng chữ cần dịch** → kéo chuột khoanh vùng chữ!
