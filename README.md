# Aoi Minato (MyApp)

Ứng dụng cá nhân (PWA) gom các tác vụ hằng ngày vào 1 nơi cho **Windows** & **iPhone**, đồng bộ thời gian thực qua **Cloudflare Workers + D1**, kèm **Chrome Extension** học & dịch nhanh tiếng Nhật.

- **Bản chạy trực tiếp (PWA):** https://aoi-minato.flugel.workers.dev/

## Tính năng hiện có

### 1. Tổng quan & Cài đặt chung (`⚙`)
- Màn hình mặc định tóm tắt nhanh **Hôm nay · TB/ngày · Tháng này** cùng các ngày chi tiêu gần nhất, ghi nhanh 1 dòng ngay tại màn hình chính, truy cập nhanh Tài liệu gần đây và Mindmap học tập.
- **Nút Cài đặt chung (`⚙`) ở góc phải thanh đầu trang** (kèm chấm trạng thái xanh/xám): mở hộp thoại `<dialog>` tập trung quản lý **Đồng bộ Cloud (Mã PIN `APP_SECRET`, trạng thái `D1 / PIN / AI`, nút `Đồng bộ tất cả ngay` cho cả Chi tiêu · Tài liệu · Mindmap)** thay vì ẩn riêng trong tab Chi tiêu.
- **Tự nhớ trang mở gần nhất trên từng thiết bị:** lưu cục bộ (0ms) đúng Tab, Tài liệu, Thư mục hoặc Sơ đồ Mindmap bạn đang mở dở để tải lại trang hay mở lại app trên iPhone/Windows quay về đúng chỗ cũ (vẫn ưu tiên tham số URL `?tab=...` nếu mở từ lối tắt).

### 2. Chi tiêu theo ngày
- **Tổng quan gọn tập trung theo ngày:** 3 thẻ **Hôm nay** (hoặc **Ngày cao nhất** khi xem tháng cũ) · **TB / ngày** · **Tổng chi tháng** — bỏ toàn bộ phần Thu tiền, Danh mục & Quy tắc kiểm toán rườm rà.
- **Ghi nhanh 1 dòng** (`45k phở`, `60k xăng`, `hôm qua 50k`, hoặc chỉ gõ `20k`): lưu ngay trong 0ms (0 token AI); tự chuyển sang Gemini Flash Lite nếu nhập nhiều món hoặc tải ảnh hóa đơn.
- **Nhập sao kê Excel (`.xlsx`) & lối tắt `iPay ↗`** hoàn toàn trên trình duyệt (không tải file gốc lên server):
  - Nút **`iPay ↗`** ngay thanh trên tab Chi tiêu mở thẳng trang Lịch sử giao dịch VietinBank iPay ở tab mới (kết hợp Chrome Extension nhận Excel trực tiếp trong RAM).
  - Tự động nhận diện cả 2 mẫu **VietinBank iPay Web (5 cột `Số tiền GD +/-`)** lẫn **Sao kê chi tiết (10 cột `Ghi Nợ / Ghi Có`)**.
  - Tự bỏ qua các khoản thu (`+`), trích mã giao dịch chung để **chống trùng chéo** giữa 2 mẫu file — chỉ cần chọn file → xem nhanh → bấm **Lưu**.
- **Biểu đồ cột xếp chồng theo từng giao dịch (CSS thuần, co vừa khít màn hình điện thoại, có lưới kẻ mốc phụ 100k/50k)** kèm **số lượt giao dịch** và **6 bậc màu nhiệt** (`≤25k`, `25–50k`, `50–100k`, `100–300k`, `300k–1tr`, `>1tr` — khoản lớn xếp dưới, khoản nhỏ xếp trên):
  - **Tháng:** từng ngày **1–31** trong tháng đang xem (mỗi cột tách lớp theo từng giao dịch, điều hướng `‹ ›`).
  - **Năm:** 12 tháng **T1–T12** trong năm đang xem (gom xếp chồng theo 6 bậc màu, bấm cột tháng để đổi tháng & khoan sâu `Xem ngày ›`).
  - **Tất cả:** tổng hợp theo từng năm có dữ liệu (bấm cột năm để khoan sâu `Xem tháng ›`).
- **Danh sách gọn từng ngày:** mỗi ngày mặc định hiển thị 1 dòng (`Ngày · số lượt · Tổng chi`) dùng thẻ `<details>` chuẩn web, chạm vào mới bung các khoản nhỏ (kèm chấm & màu khớp 6 bậc trên biểu đồ, giờ, ghi chú, sửa/xóa và Undo toast); tìm kiếm theo ghi chú/số tiền tự động bung ngày khớp.
- **Đồng bộ đám mây (Cloudflare D1):** bảo vệ bằng Mã PIN (`APP_SECRET`), quản lý tập trung tại nút **Cài đặt (`⚙`)** trên thanh đầu trang.

### 3. Tài liệu (Docs — kiểu Notion / Google Docs)
- Danh sách gọn kiểu Notion (chỉ hiện **Tiêu đề + giờ cập nhật**), tìm kiếm được cả trong nội dung bài.
- Soạn thảo trực quan WYSIWYG: H1/H2, in đậm/nghiêng/gạch chân/gạch ngang, highlight, danh sách, **checklist tương tác**, trích dẫn, khối code, phím tắt markdown (`# `, `- `, `[] `, `> `).
- Chống XSS (`setHTML` / `DOMPurify` + lọc tầng server), tự động lưu & đồng bộ Cloudflare D1, tự hỏi xác nhận trước khi xóa tài liệu có nội dung (trang trống xóa ngay 1 chạm).
- **Quyền riêng tư với AI (Default-Deny, chặn cứng ở server):** mọi trang Tài liệu mặc định **Ẩn với AI** (`ai_visible = 0`); AI qua MCP chỉ thấy và đọc đúng những trang bạn chủ động bấm bật công tắc **`AI đọc được`** ngay đầu trang (trang được chia sẻ hiện nhãn nhỏ `AI` trong danh sách).

### 4. Mindmap dạng đồ thị kiểu Neo4j & Thư mục theo môn
- **Màn hình Thư mục & Sơ đồ kiểu Google Drive (`MindmapLibrary`):** chia Mindmap theo từng **Thư mục môn học** (1 cấp, tự tạo/đổi tên/đổi màu/xóa thư mục — xóa thư mục tự đưa sơ đồ ra ngoài, không làm mất dữ liệu); thẻ thư mục & thẻ sơ đồ hiện thanh tiến độ 4 màu thu gọn, chuyển thư mục trong 1 chạm, tìm kiếm xuyên suốt mọi môn; bấm vào sơ đồ mở khung đồ thị toàn màn hình kèm nút quay lại đúng thư mục.
- **Đồ thị mạng (Nodes & Relationships):** Mỗi **Nút** tách 2 lớp màu trực quan — **viền ngoài dày** chỉ **Nội dung / Chủ đề** (8 màu, khớp màu chip `:Label` trên thanh lọc mà không lặp chữ thừa dưới nút trên đồ thị), **màu nền bên trong** theo dõi **4 mức Tiến độ học dựa trên bằng chứng hành động** (`Chưa học` trắng → `Đã hiểu` vàng → `Làm được` xanh dương → `Đã vững` xanh lá đậm; nút có ảnh đại diện tròn hiển thị chấm tiến độ kèm dấu tích ở góc dưới phải); kèm thanh tiến độ xếp chồng 4 màu và bộ lọc theo mức tiến độ trong Tổng quan. Mỗi nút và Node `Question` dùng chung **trình soạn thảo giàu định dạng (`RichTextEditor`)** như Tài liệu: ô **Ghi chú tự giãn chiều cao** ngay trong bảng chi tiết (hỗ trợ gõ Markdown nhanh, **tham chiếu nút trực tiếp `[[Tên nút]]`** hiện thành thẻ bấm được màu khớp nút để nhảy thẳng sang nội dung nút đó, kèm menu gợi ý nhanh khi gõ `[[` và nút `← Question` quay lại lời giải, checklist, in đậm, code, dán ảnh `Ctrl + V`) kèm nút **`⤢ Mở rộng`** bật hộp soạn thảo lớn `<dialog>` có thanh công cụ đầy đủ & dải **Ảnh nội dung** mà không rời khỏi sơ đồ (đồng bộ Markdown `[[Tên nút]]` ↔ HTML gọn với MCP AI). Các **Quan hệ** là mũi tên có hướng kèm tên quan hệ (VD `FILTERS`, `COMPUTES`, `USES`) và **Ghi chú quan hệ** (giải thích ngắn *tại sao A nối với B*), nối nhiều-nhiều, tự uốn cong khi có nhiều quan hệ giữa cùng 2 nút hoặc tự nối chính mình, tách rõ nút sửa quan hệ và nhảy nút kề.
- **Quy tắc hiển thị thống nhất F0 → F1 & Thẻ `Question` màu vàng (ẩn mặc định):** toàn bộ đồ thị chỉ dùng **1 quy tắc trực quan duy nhất** — bấm chọn bất kỳ đối tượng nào làm **F0** (thẻ `? Question` hoặc bất kỳ nút thuật ngữ nào) thì **chỉ hiện rõ F0, các nút F1 nối trực tiếp 2 chiều với nó và dây nối giữa chúng**, còn tất cả nút/dây khác mờ xuống **12%** (vẫn giữ bóng mờ bố cục và bấm vào bất kỳ nút mờ nào để chuyển F0 ngay; bấm nền trống sẽ sáng lại toàn bộ sơ đồ). Khi duyệt sâu nhiều tầng (`Question → F1 → F2 → F3`), thanh **Breadcrumb + nút `←`** (kèm phím tắt `Alt + ←` và nút `←` nổi ngay trên đồ thị) giúp lùi từng bước `F3 → F2 → F1` hoặc bấm nhảy thẳng về bất kỳ nút nào đã đi qua (dùng chung trong cả bảng Chi tiết lẫn hộp `⤢ Mở rộng`). Danh sách Câu hỏi ở cả phía trên đồ thị (thu gọn được) lẫn trong thẻ chi tiết Nút đều xếp **từng dòng dọc** để câu hỏi dài hiện trọn vẹn, không bị cắt chữ như dạng pill. Thẻ **`? Question` màu vàng dạng viên thuốc** mặc định ẩn; khi bấm mở 1 câu hỏi, thẻ hiện ra kèm bảng **Giải thích** bên phải (soạn thảo giàu định dạng + `⤢ Mở rộng`) và mũi tên vàng F0 → F1, đồng bộ đầy đủ qua Cloudflare D1 & AI MCP (`upsertQuestions` hỗ trợ `note`, `x`, `y`).
- **Lực vật lý & Tự sắp xếp phân tầng / chữ S (`shared/mindmapLayout.js`):** Kéo thả nút tự chọn và làm các nút liên kết nhún giãn tự nhiên rồi ghim tại vị trí đặt; nút **Tự sắp xếp** và **AI tạo sơ đồ qua MCP** dùng chung thuật toán phân tầng có hướng (tự gập chữ S 2 hàng cho sơ đồ luồng dài, xếp trái → phải giảm cắt chéo cho sơ đồ cây/nhánh) giúp sơ đồ mở lên to rõ, 0 cắt chéo ngay từ đầu; hỗ trợ kéo nền (pan), cuộn chuột/chụm 2 ngón (zoom trên iPhone), tự căn vừa khung theo kích thước màn hình, dải chip Nhãn 1 hàng vuốt ngang và tìm kiếm nhanh kèm xóa lọc.
- **Đồng bộ Cloudflare D1 & kho ảnh tách biệt (`/api/media`):** Tự động lưu & đồng bộ cả thư mục (`mindmap_folders`, `/api/mindmap-folders`) lẫn đồ thị (`/api/mindmaps`) giữa Windows, iPhone và cổng AI MCP; ảnh được nén WebP/JPEG ngay trên trình duyệt (hoặc giữ nguyên vector cho sơ đồ **SVG** đã lọc XSS tầng server + CSP sandbox, tự gán kích thước chuẩn `≥960px` để phóng to rõ nét trong Lightbox), hỗ trợ **Ảnh nội dung** & phóng to Lightbox cho cả **Nút thuật ngữ** lẫn **Node `Question`**, lưu đệm cục bộ bằng **IndexedDB** (0 làm đầy `localStorage`) và đồng bộ qua bảng `media_blobs` trong D1 (có sẵn cổng `env.MEDIA_BUCKET` để chuyển sang Cloudflare R2 10 GB bất cứ lúc nào mà không cần sửa frontend).

### 5. App Windows độc lập (`desktop/`) & Chrome Extension (`extension/`)
- **App Windows (`desktop/`, Python 3.12 + Edge WebView2):** mã nguồn độc lập 100% (không phụ thuộc `extension/`, không giả lập `chrome.*`), tích hợp 2 chế độ **Dịch** & **Quay** ngay trên thanh đầu trang:
  - **Chụp dịch sạch 100% trong RAM (`Alt + Q` hoặc nút `Chụp & Dịch`):** khung kéo chụp độc lập (`snip_overlay.py`, hỗ trợ DPI 125%/150%/4K, đa màn hình và giữ `Shift` khóa 1:1), cắt ảnh trực tiếp trong RAM rồi giải phóng ngay — **không đè Clipboard, không sinh file rác trong `Pictures\Screenshots`**.
  - **Quay & Chỉnh sửa nhanh màn hình vùng chọn — MP4 / GIF (`Alt + R` hoặc tab `Quay`):**
    - Tái sử dụng lớp phủ chọn vùng DPI-aware (`snip_overlay.py --mode region`), hỗ trợ kéo vùng tự do hoặc **giữ `Shift` để khóa ô vuông 1:1**, ghi nhớ vị trí gần nhất (`↻ Ô cũ`) để quay lại 1 chạm.
    - Viền khung đỏ mảnh (`record_frame.py`) nằm bên ngoài vùng quay, bật xuyên chuột (`WS_EX_TRANSPARENT`) và ẩn khỏi màn hình ghi (`WDA_EXCLUDEFROMCAPTURE`) kèm thanh đếm giờ + nút **■ Dừng** nổi — **không bao giờ dính viền vào video**.
    - Bộ quay tách biệt (`recorder.py`): cho chọn **FPS trước khi quay** nhớ riêng từng định dạng (**MP4: `15 / 24 / 30 / 60 fps`**, **GIF: `10 / 15 / 24 / 30 fps`**, tự nâng độ mịn đồng hồ Windows lên `1ms` trong lúc quay để 30/60 fps đều nhịp), chụp nhanh bằng `mss`, vẽ con trỏ chuột nhẹ không rò rỉ GDI, nén thẳng **MP4 (H.264 `yuv420p +faststart`)** hoặc **GIF (2-pass `palettegen/paletteuse`)** qua `ffmpeg` đóng gói gọn trong `.venv` (không tràn RAM), mặc định lưu vào `Videos\AoiMinato` (cho đổi thư mục, xem preview trực tiếp, mở ngoài, hiện trong Explorer hoặc xóa 2 chạm).
    - **Trình chỉnh sửa Video / GIF & AI tăng FPS cục bộ (`video_editor.py`, `ai_interpolator.py` & `ui/editor.js`):** bấm **`Sửa` (`✎`)** trên bản quay hoặc bấm **`+ Mở file`** để nạp file `.mp4` / `.gif` bất kỳ từ máy tính (VD clip quay bằng Snipping Tool của Windows) vào chỉnh: **Phát thử thật đúng đoạn đã cắt & đúng tốc độ cho cả MP4 lẫn GIF** (cache giải mã 1 lượt O(N) trong RAM + phím tắt `Space`), **Cắt đầu/cuối (Trim)** kèm **nút nhích từng khung hình (`‹` / `›`)** và thanh trượt tô xanh đúng phần giữ lại, **tự dò vòng lặp mượt (`∞ Vòng lặp`)** theo mặt nạ vùng chuyển động (tránh báo khớp ảo trên nền tĩnh & đoạn đứng yên, chuyển điểm lặp `‹ 1/3 ›` ngay trên dải kết quả), **tự dò FPS thực & bỏ khung lặp (`FPS · Tự động`)** đồng bộ theo tốc độ phát (gộp khung trùng cộng dồn thời lượng + bảng màu chung nén delta giữ nguyên nền trong suốt cho GIF→GIF, xuất đúng FPS thực cho MP4), **AI nội suy tăng FPS 100% offline trên GPU (`AI FPS · ×2 / ×3 / ×4` + bảng chuyên sâu `⚙`)** dùng lõi `rife-ncnn-vulkan` lưu tại `%APPDATA%\AoiMinatoTranslator\ai\` (tự dò và ưu tiên card rời NVIDIA RTX, hỗ trợ `RIFE v4.6` / `RIFE Anime` / `RIFE v4` / `RIFE UHD` + thả thêm model tùy chỉnh, bỏ khung lặp trước AI giữ nguyên đoạn đứng yên, chống nhòe chuyển cảnh, `UHD`, `TTA`, giữ âm thanh `atempo`, thanh tiến độ `%` & nút Hủy), **Cắt khung hình (Crop)** bắt đầu ở 100% ôm sát mép kèm lưới 1/3 và 4 tay nắm góc không bị xén (Tự do, **1:1**, hoặc **`Tự động`** quét độc lập từng cạnh bằng RGB cắt viền đen/trắng/xám tối thừa), **Đổi tốc độ (`0.25× · 0.5× · 1× · 1.5× · 2×`)**, **Chuyển đổi `MP4 ↔ GIF`**, và xuất an toàn nguyên tử bằng **`Lưu mới`** (nút chính) hoặc **`Ghi đè`** (xác nhận 2 chạm tránh mất file gốc).
  - **Tự động dịch từ `Win + Shift + S` (song song):** theo dõi Win32 Clipboard siêu nhẹ (có nút bật/tắt ngay trên giao diện), kèm dán thủ công `📋` / `Ctrl + V` / kéo thả file ảnh.
  - Nút **Ghim** giữ cửa sổ luôn nổi trên cùng (Always on Top), lưu API Key & cài đặt tại `%APPDATA%\AoiMinatoTranslator\storage.json`.
  - Hỗ trợ hiển thị **Hiragana (Furigana)**, **phân tích Ngữ pháp & Kanji** theo yêu cầu, chuỗi 5 model dự phòng tự động.
- **Chrome Extension (`extension/`):** bản Side Panel thuần Chrome độc lập (Load unpacked chạy thẳng):
  - Dịch & OCR tiếng Nhật/Trung trực tiếp trong trình duyệt.
  - **Đồng bộ sao kê VietinBank iPay trực tiếp trong RAM (0 file rác):** có sẵn nút lối tắt **`iPay ↗`** & **`AM ↗`** ngay thanh dưới Side Panel; thẻ `iPay → Aoi Minato` tự hiện khi bạn mở trang `ipay.vietinbank.vn` (chỉ cho phép kích hoạt tại mục `Lịch sử giao dịch`, tuyệt đối không chạy ở trang đăng nhập/chuyển tiền); bấm **Nhận Excel sang AM** rồi bấm **Xuất Excel** trên iPay → Extension bắt gói `.xlsx` trong RAM trước khi Chrome lưu xuống ổ cứng, lọc khoản chi & chống trùng rồi đẩy thẳng lên Cloudflare D1.

### 6. Cổng MCP cho AI (`/mcp` & `mcp/stdio-bridge.mjs`)
- **AI-native & tiết kiệm token:** Thay vì để AI chụp ảnh/bấm UI, Aoi Minato mở sẵn **Remote MCP Server** chuẩn Streamable HTTP (JSON-RPC 2.0) ngay tại `https://aoi-minato.flugel.workers.dev/mcp` (bảo vệ bằng `Authorization: Bearer <PIN>`), kèm REST `PATCH /api/mindmaps/:id` để cập nhật tăng dần từng nút/cạnh/tiến độ.
- **15 công cụ tinh gọn (gắn cờ chuẩn MCP `annotations`) + Resource `am://context`:**
  - *Ngữ cảnh chung:* `get_workspace_overview` (và MCP Resource `am://context`) — 1 lần gọi (~300–500 token) nạp trang Tài liệu tên **`AI Context`** (do bạn tự tạo/sửa trong tab Tài liệu), danh sách Mindmap kèm tiến độ 4 mức, 5 Tài liệu gần nhất và tổng chi tiêu tháng hiện tại để mọi AI mới hiểu bạn ngay lập tức.
  - *Mindmap & Hình minh họa:* `list_mindmaps`, `get_mindmap`, `create_mindmap`, `patch_mindmap` (tự xếp tọa độ, chấm tiến độ `0..3`, gắn ảnh `addNoteImages` không ghi đè dữ liệu cũ), `delete_mindmap` (bắt buộc khớp `confirmName`, tự dọn ảnh mồ côi không ảnh hưởng sơ đồ khác), và `upload_media` (AI tự tạo sơ đồ **SVG** nét hoặc tải ảnh **PNG/WebP** lên kho `/api/media` rồi gắn trực tiếp vào Nút hoặc Node `Question` khi giải thích bằng hình dễ hiểu hơn).
  - *Tài liệu:* `list_docs`, `get_doc`, `save_doc`, `delete_doc` (chặn cứng tầng server việc đọc/sửa/xóa các trang đang **Ẩn với AI**; hỗ trợ Markdown gọn → HTML sạch, nối thêm cuối bài `mode: "append"`, và khóa xác nhận `confirmTitle` khi xóa).
  - *Chi tiêu:* `get_spending_summary` (tính sẵn tổng & theo ngày trên server), `list_expenses`, `add_expense`, `delete_expense` (khóa xác nhận `confirmAmount` khi xóa, không cho xóa khoản thu).
  - *An toàn 3 lớp cho lệnh xóa:* gắn cờ chuẩn MCP `destructiveHint: true` trên cả 3 công cụ `delete_*` + luật bắt buộc hỏi người dùng trước trong `SERVER_INSTRUCTIONS` & `AI Context` + khóa khớp đúng tên/số tiền phía máy chủ.
- **Cầu nối Stdio 0 thư viện ngoài (`mcp/stdio-bridge.mjs`):** Gắn trực tiếp vào Antigravity (`~/.gemini/config/mcp_config.json`) hoặc Claude Desktop bằng Node.js sẵn có trên Windows (Mã PIN chỉ lưu trong biến môi trường cục bộ, không đưa lên GitHub).

## Công nghệ sử dụng

- **Frontend (PWA):** React 19 + Vite 6 + CSS thuần (không phụ thuộc thư viện biểu đồ nặng).
- **Backend & Database:** Cloudflare Workers (`worker/index.js`) + Cloudflare D1 (`transactions`, `account_rules`, `categories`, `documents`, `mindmaps`, `mindmap_folders`, `media_blobs` — sẵn sàng cổng Cloudflare R2 `MEDIA_BUCKET`).
- **Windows Desktop App:** Python 3.12 + `pywebview` (dùng nhân Edge WebView2 có sẵn của Windows) + `Pillow` + `mss` + `imageio-ffmpeg`.
- **AI (tùy chọn):** Gemini API (chuỗi dự phòng Flash Lite / Flash) dùng qua biến bí mật trên Worker.

## Cấu trúc thư mục

```text
MyApp/
├── AGENTS.md                   # Quy tắc & bối cảnh làm việc cho AI
├── README.md                   # Tổng quan dự án và hướng dẫn chạy
├── index.html                  # HTML gốc (meta cho iPhone & PWA)
├── wrangler.jsonc              # Cấu hình Cloudflare Workers (run_worker_first: /api/*, /mcp) & D1 binding
├── public/
│   ├── manifest.json           # Khai báo PWA để cài ra màn hình chính iPhone
│   └── icon.svg                # Biểu tượng app
├── shared/
│   ├── mindmapLayout.js        # Thuật toán xếp tọa độ phân tầng / chữ S chống cắt chéo dùng chung Frontend & Worker MCP
│   └── quickParser.js          # Bộ tách câu nhập nhanh dùng chung Frontend & Worker
├── worker/
│   ├── index.js                # API Cloudflare Worker + D1 + Gemini fallback + định tuyến /mcp
│   └── mcp.js                  # MCP Server (Streamable HTTP, 15 tools + annotations + resource am://context)
├── mcp/
│   └── stdio-bridge.mjs        # Cầu nối Stdio <-> Streamable HTTP (0 thư viện ngoài) cho Antigravity/Claude
├── desktop/                    # App Windows độc lập 100% (Python + Edge WebView2)
│   ├── app.py                  # Backend Windows: phím tắt Alt+Q / Alt+R, Win32 Clipboard watcher, HTTP/SSE
│   ├── snip_overlay.py         # Khung kéo chọn vùng DPI-aware trong RAM (chụp dịch & chọn ô quay, giữ Shift khóa 1:1)
│   ├── recorder.py             # Bộ quay màn hình vùng chọn (mss + ffmpeg MP4 30fps / GIF 15fps 2-pass palette)
│   ├── record_frame.py         # Viền khung quay xuyên chuột (ẩn khỏi video) + thanh đếm giờ & nút Dừng nổi
│   ├── video_editor.py         # Chỉnh sửa nhanh Video/GIF (Trim từng khung, vòng lặp mượt, tự dò FPS thực, Crop, Speed, MP4↔GIF)
│   ├── ai_interpolator.py      # AI nội suy tăng FPS cục bộ trên GPU (RIFE ncnn-vulkan: ×2/×3/×4, Dedupe, Scene Cut, UHD/TTA)
│   ├── assets/                 # Biểu tượng app riêng của bản Windows
│   ├── ui/                     # Giao diện & logic JS riêng (index.html, styles.css, app.js, recorder.js, editor.js)
│   ├── launch.vbs              # Mở app ẩn cửa sổ dòng lệnh đen
│   ├── create-shortcut.ps1     # Tạo shortcut "Aoi Minato Dịch" ra màn hình Desktop Windows
│   └── requirements.txt        # Thư viện Python (pywebview, Pillow, mss, imageio-ffmpeg)
├── extension/                  # Chrome Extension (Manifest V3) độc lập: OCR tiếng Nhật + nhận Excel iPay trong RAM
│   ├── ipay-hook.js            # Bắt tạm file .xlsx trong RAM (MAIN world, tự gỡ ngay sau 1 lần bắt)
│   ├── ipay-bridge.js          # Cầu nối xác thực nonce (ISOLATED world) gửi dữ liệu về Side Panel
│   └── ipay-sync.js            # Đọc .xlsx, lọc khoản chi & chống trùng rồi đẩy lên Aoi Minato Cloud
├── sample/                     # (Chỉ lưu cục bộ, bị chặn bởi .gitignore) File mẫu test sao kê / hóa đơn
└── src/
    ├── main.jsx                # Điểm khởi chạy React
    ├── App.jsx                 # Điều hướng 4 tab + nút Cài đặt chung (⚙) trên đầu trang
    ├── api.js                  # Giao tiếp API đồng bộ Cloudflare D1
    ├── constants.js            # Các khóa lưu trữ cục bộ
    ├── htmlSanitizer.js        # Làm sạch HTML an toàn cho trình soạn thảo Tài liệu
    ├── mediaStore.js           # Nén ảnh WebP/JPEG, đệm IndexedDB & đồng bộ /api/media (D1/R2)
    ├── mindmapGraph.js         # Logic đồ thị Neo4j: migrate cây cũ, lực vật lý, hình học mũi tên cong
    ├── statementParser.js      # Đọc sao kê Excel VietinBank (mẫu 5 cột iPay & 10 cột cũ, chỉ lấy khoản chi)
    ├── xlsxReader.js           # Đọc file .xlsx thuần JS trên trình duyệt
    ├── utils.js                # Định dạng tiền VNĐ, ngày giờ và tìm kiếm không dấu
    ├── index.css               # Giao diện responsive cho Windows & iPhone
    └── components/
        ├── HomeView.jsx                # Màn hình Tổng quan mặc định
        ├── ExpenseView.jsx             # Theo dõi Chi tiêu theo ngày & lịch sử thu gọn
        ├── ExpenseChart.jsx            # Biểu đồ cột chi tiêu Tháng / Năm / Tất cả
        ├── EditTransactionDialog.jsx   # Modal ghi & sửa khoản chi (số tiền, ngày, giờ, ghi chú)
        ├── ImportStatementDialog.jsx   # Xem trước & nhập khoản chi từ Excel
        ├── SettingsDialog.jsx          # Modal Cài đặt chung: kết nối Cloud (PIN) & đồng bộ toàn bộ D1
        ├── DocsView.jsx                # Trình soạn thảo Tài liệu WYSIWYG (dùng chung RichTextEditor)
        ├── RichTextEditor.jsx          # Trình soạn thảo giàu định dạng dùng chung cho Tài liệu & Ghi chú Mindmap
        ├── MindmapLibrary.jsx          # Màn hình Thư mục môn học & Sơ đồ kiểu Google Drive
        ├── MindmapNoteDialog.jsx       # Modal <dialog> mở rộng soạn thảo Ghi chú nút hoặc Giải thích Node Question kiểu Tài liệu ngay trên Mindmap
        ├── MindmapQuestionDialog.jsx   # Modal tạo / sửa Câu hỏi & chọn danh sách nút liên quan
        ├── MindmapView.jsx             # Đồ thị Mindmap kiểu Neo4j (SVG + lực vật lý + lọc Câu hỏi + đồng bộ D1)
        └── HarborLogo.jsx              # Logo SVG động Aoi Minato
```

## Cách cài đặt & Chạy thử

### Web App (PWA)
1. Cài đặt thư viện: `npm install`
2. Chạy thử giao diện trên máy: `npm run dev`
3. Build bản chính thức: `npm run build`
4. Deploy tự động: push lên nhánh `main` để Cloudflare Workers tự build và cập nhật (yêu cầu cấu hình Runtime Secrets `APP_SECRET` và `GEMINI_API_KEY` trên Cloudflare Dashboard).

### App Windows độc lập (`desktop/`)
1. Tạo môi trường & cài thư viện (đã gồm sẵn `ffmpeg` gọn trong `.venv`):
   ```powershell
   python -m venv desktop\.venv
   .\desktop\.venv\Scripts\python.exe -m pip install -r desktop\requirements.txt
   ```
2. Tạo shortcut ngoài Desktop: `.\desktop\create-shortcut.ps1`
3. Mở app bằng shortcut **Aoi Minato Dịch** trên Desktop (hoặc chạy `desktop\launch.vbs`).

### Kết nối AI qua MCP (Antigravity / Claude Desktop)
Thêm đoạn sau vào `~/.gemini/config/mcp_config.json` (Windows: `C:\Users\<TenMay>\.gemini\config\mcp_config.json`) và thay `<MÃ_PIN_CỦA_BẠN>`:

```json
{
  "mcpServers": {
    "aoi-minato": {
      "command": "node",
      "args": ["d:/MyApp/mcp/stdio-bridge.mjs"],
      "env": {
        "AM_URL": "https://aoi-minato.flugel.workers.dev/mcp",
        "AM_PIN": "<MÃ_PIN_CỦA_BẠN>"
      }
    }
  }
}
```

Với các MCP client hỗ trợ trực tiếp **Streamable HTTP + Bearer Header**, chỉ cần trỏ thẳng tới `https://aoi-minato.flugel.workers.dev/mcp` kèm header `Authorization: Bearer <MÃ_PIN_CỦA_BẠN>`.
