"""Aoi Minato Dịch — Ứng dụng Windows độc lập (Python + Edge WebView2).

Tái sử dụng trực tiếp giao diện & bộ não dịch AI từ thư mục extension/,
đồng thời mở khóa công cụ gốc của Windows:
- Tự theo dõi ảnh mới từ Win + Shift + S (GetClipboardSequenceNumber, gần 0% CPU)
- Gọi trực tiếp Snipping Tool của Windows (ms-screenclip:)
- Ghim cửa sổ nổi trên cùng (Always on Top) và nhớ vị trí/kích thước cửa sổ
- Lưu cấu hình & API key an toàn tại %APPDATA%\\AoiMinatoTranslator\\storage.json
"""

from __future__ import annotations

import base64
import ctypes
import hashlib
import io
import json
import mimetypes
import os
import queue
import secrets
import threading
import time
import urllib.parse
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import webview
from PIL import Image, ImageGrab

DESKTOP_DIR = Path(__file__).resolve().parent
ROOT_DIR = DESKTOP_DIR.parent
EXT_DIR = ROOT_DIR / 'extension'
APPDATA_DIR = Path(os.environ.get('APPDATA', str(Path.home()))) / 'AoiMinatoTranslator'
STORAGE_FILE = APPDATA_DIR / 'storage.json'
WEBVIEW_CACHE_DIR = APPDATA_DIR / 'webview2'
ICO_FILE = DESKTOP_DIR / 'aoi-minato.ico'
PNG_ICON = EXT_DIR / 'icons' / 'icon-128.png'

MAX_IMAGE_SIDE = 1600
CLIPBOARD_POLL_SEC = 0.25
SNIP_WAIT_TIMEOUT_SEC = 90.0
ALLOWED_IMAGE_EXTS = {'.png', '.jpg', '.jpeg', '.webp', '.bmp'}

# Cấu hình ctypes an toàn 64-bit cho Win32 Clipboard API
_user32 = ctypes.windll.user32
_kernel32 = ctypes.windll.kernel32
_user32.GetClipboardSequenceNumber.restype = ctypes.c_uint32
_user32.OpenClipboard.argtypes = [ctypes.c_void_p]
_user32.OpenClipboard.restype = ctypes.c_int
_user32.CloseClipboard.restype = ctypes.c_int
_user32.GetClipboardData.argtypes = [ctypes.c_uint]
_user32.GetClipboardData.restype = ctypes.c_void_p
_kernel32.GlobalLock.argtypes = [ctypes.c_void_p]
_kernel32.GlobalLock.restype = ctypes.c_void_p
_kernel32.GlobalUnlock.argtypes = [ctypes.c_void_p]
_kernel32.GlobalUnlock.restype = ctypes.c_int
CF_UNICODETEXT = 13


def set_windows_app_id() -> None:
    try:
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(
            'AoiMinato.Translator.Desktop'
        )
    except Exception:
        pass


def ensure_ico() -> str | None:
    if ICO_FILE.exists():
        return str(ICO_FILE)
    if PNG_ICON.exists():
        try:
            img = Image.open(PNG_ICON).convert('RGBA')
            img.save(
                ICO_FILE,
                format='ICO',
                sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128)],
            )
            return str(ICO_FILE)
        except Exception:
            return None
    return None


def get_clipboard_seq() -> int:
    try:
        return int(_user32.GetClipboardSequenceNumber())
    except Exception:
        return 0


def read_clipboard_text() -> str:
    for _ in range(3):
        if _user32.OpenClipboard(None):
            try:
                handle = _user32.GetClipboardData(CF_UNICODETEXT)
                if not handle:
                    return ''
                ptr = _kernel32.GlobalLock(handle)
                if not ptr:
                    return ''
                try:
                    return ctypes.wstring_at(ptr).strip()
                finally:
                    _kernel32.GlobalUnlock(handle)
            finally:
                _user32.CloseClipboard()
        time.sleep(0.03)
    return ''


def encode_image_to_jpeg_data_url(img: Image.Image) -> tuple[str, str]:
    # Chuyển nền trong suốt (RGBA/P) sang nền trắng trước khi nén JPEG
    if img.mode in ('RGBA', 'LA') or (img.mode == 'P' and 'transparency' in img.info):
        bg = Image.new('RGB', img.size, (255, 255, 255))
        rgba = img.convert('RGBA')
        bg.paste(rgba, mask=rgba.split()[-1])
        rgb = bg
    else:
        rgb = img.convert('RGB')

    w, h = rgb.size
    longest = max(w, h)
    if longest > MAX_IMAGE_SIDE:
        scale = MAX_IMAGE_SIDE / float(longest)
        rgb = rgb.resize(
            (max(1, round(w * scale)), max(1, round(h * scale))),
            Image.Resampling.LANCZOS,
        )

    buf = io.BytesIO()
    rgb.save(buf, format='JPEG', quality=88, optimize=True)
    raw_bytes = buf.getvalue()
    digest = hashlib.sha256(raw_bytes).hexdigest()[:16]
    b64 = base64.b64encode(raw_bytes).decode('ascii')
    return f'data:image/jpeg;base64,{b64}', digest


def grab_clipboard_image() -> tuple[str, str] | None:
    try:
        clip = ImageGrab.grabclipboard()
    except Exception:
        return None

    if isinstance(clip, Image.Image):
        try:
            return encode_image_to_jpeg_data_url(clip)
        finally:
            try:
                clip.close()
            except Exception:
                pass

    if isinstance(clip, list) and clip:
        first_path = Path(str(clip[0]))
        if first_path.is_file() and first_path.suffix.lower() in ALLOWED_IMAGE_EXTS:
            try:
                with Image.open(first_path) as img:
                    return encode_image_to_jpeg_data_url(img)
            except Exception:
                return None

    return None


class DesktopState:
    def __init__(self) -> None:
        self.token = secrets.token_urlsafe(24)
        self.lock = threading.RLock()
        self.stop_event = threading.Event()
        self.window: webview.Window | None = None

        self.storage: dict = self._load_storage()
        self.auto_watch: bool = bool(self.storage.get('desktopAutoWatch', True))
        self.on_top: bool = bool(self.storage.get('desktopOnTop', True))

        self.pending_snip_until: float = 0.0
        self.last_clipboard_seq: int = get_clipboard_seq()
        self.last_image_digest: str = ''
        self.last_image_time: float = 0.0

        self._image_counter: int = 0
        self._images: dict[str, str] = {}
        self._sse_clients: set[queue.Queue[str]] = set()

    def _load_storage(self) -> dict:
        try:
            if STORAGE_FILE.exists():
                data = json.loads(STORAGE_FILE.read_text(encoding='utf-8'))
                if isinstance(data, dict):
                    return data
        except Exception:
            pass
        return {}

    def _save_storage_locked(self) -> None:
        APPDATA_DIR.mkdir(parents=True, exist_ok=True)
        tmp = STORAGE_FILE.with_suffix('.tmp')
        tmp.write_text(json.dumps(self.storage, ensure_ascii=False, indent=2), encoding='utf-8')
        os.replace(tmp, STORAGE_FILE)

    def set_storage_items(self, items: dict) -> None:
        with self.lock:
            self.storage.update(items)
            self._save_storage_locked()

    def remove_storage_keys(self, keys: list[str]) -> None:
        with self.lock:
            changed = False
            for k in keys:
                if k in self.storage:
                    del self.storage[k]
                    changed = True
            if changed:
                self._save_storage_locked()

    def set_auto_watch(self, enabled: bool) -> None:
        with self.lock:
            self.auto_watch = bool(enabled)
            self.last_clipboard_seq = get_clipboard_seq()
            self.storage['desktopAutoWatch'] = self.auto_watch
            self._save_storage_locked()

    def set_on_top(self, enabled: bool) -> None:
        with self.lock:
            self.on_top = bool(enabled)
            self.storage['desktopOnTop'] = self.on_top
            self._save_storage_locked()
            win = self.window
        if win is not None:
            try:
                win.on_top = self.on_top
            except Exception:
                pass

    def save_window_bounds(self) -> None:
        win = self.window
        if win is None:
            return
        try:
            w = int(win.width)
            h = int(win.height)
            x = int(win.x)
            y = int(win.y)
            if w >= 320 and h >= 420:
                self.set_storage_items({'desktopWindow': {'x': x, 'y': y, 'w': w, 'h': h}})
        except Exception:
            pass

    def get_initial_bounds(self) -> dict[str, int | None]:
        saved = self.storage.get('desktopWindow')
        if isinstance(saved, dict):
            w = max(360, min(1200, int(saved.get('w', 420))))
            h = max(480, min(1200, int(saved.get('h', 720))))
            x = saved.get('x')
            y = saved.get('y')
            if isinstance(x, int) and isinstance(y, int) and -200 <= x <= 3800 and -100 <= y <= 2100:
                return {'w': w, 'h': h, 'x': x, 'y': y}
            return {'w': w, 'h': h, 'x': None, 'y': None}
        return {'w': 420, 'h': 720, 'x': None, 'y': None}

    def start_snip(self) -> None:
        with self.lock:
            self.last_clipboard_seq = get_clipboard_seq()
            self.pending_snip_until = time.monotonic() + SNIP_WAIT_TIMEOUT_SEC
            # Xóa dấu ảnh cũ để chụp lại cùng vùng vẫn dịch được ngay
            self.last_image_digest = ''
        os.startfile('ms-screenclip:')

    def cancel_snip(self) -> None:
        with self.lock:
            self.pending_snip_until = 0.0

    def register_sse(self) -> queue.Queue[str]:
        q: queue.Queue[str] = queue.Queue(maxsize=32)
        with self.lock:
            self._sse_clients.add(q)
        return q

    def unregister_sse(self, q: queue.Queue[str]) -> None:
        with self.lock:
            self._sse_clients.discard(q)

    def broadcast_event(self, payload: dict) -> None:
        encoded = json.dumps(payload, ensure_ascii=False)
        with self.lock:
            clients = list(self._sse_clients)
        for q in clients:
            try:
                q.put_nowait(encoded)
            except queue.Full:
                pass

    def store_and_push_image(self, data_url: str) -> None:
        with self.lock:
            self._image_counter += 1
            image_id = f'img_{self._image_counter}'
            # Chỉ giữ tối đa 3 ảnh gần nhất trong RAM
            if len(self._images) >= 3:
                oldest = next(iter(self._images))
                del self._images[oldest]
            self._images[image_id] = data_url

        self.broadcast_event({'type': 'DESKTOP_IMAGE_READY', 'imageId': image_id})

    def get_image(self, image_id: str) -> str | None:
        with self.lock:
            return self._images.get(image_id)

    def clipboard_watch_loop(self) -> None:
        while not self.stop_event.wait(CLIPBOARD_POLL_SEC):
            seq = get_clipboard_seq()
            with self.lock:
                if seq == self.last_clipboard_seq:
                    continue
                self.last_clipboard_seq = seq
                now = time.monotonic()
                snip_active = now < self.pending_snip_until
                should_process = self.auto_watch or snip_active

            if not should_process:
                continue

            # Chờ Windows Snipping Tool ghi xong ảnh vào Clipboard
            time.sleep(0.12)
            grabbed = grab_clipboard_image()
            if grabbed is None and snip_active:
                time.sleep(0.18)
                grabbed = grab_clipboard_image()

            if grabbed is None:
                continue

            data_url, digest = grabbed
            now = time.monotonic()
            with self.lock:
                # Chống dịch lặp 2 lần cùng 1 ảnh trong vòng 2 giây
                if digest == self.last_image_digest and (now - self.last_image_time) < 2.0:
                    continue
                self.last_image_digest = digest
                self.last_image_time = now
                self.pending_snip_until = 0.0

            self.store_and_push_image(data_url)


def make_handler(state: DesktopState):
    class AoiRequestHandler(BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'

        def log_message(self, format: str, *args) -> None:
            # Không in log ồn ra console
            return

        def _is_authorized(self, parsed_url: urllib.parse.ParseResult) -> bool:
            header_token = self.headers.get('X-Aoi-Token', '')
            if header_token and secrets.compare_digest(header_token, state.token):
                return True
            qs = urllib.parse.parse_qs(parsed_url.query)
            query_token = (qs.get('token') or [''])[0]
            return bool(query_token and secrets.compare_digest(query_token, state.token))

        def _send_json(self, data: dict, status: int = HTTPStatus.OK) -> None:
            raw = json.dumps(data, ensure_ascii=False).encode('utf-8')
            self.send_response(status)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def _send_bytes(self, content: bytes, content_type: str) -> None:
            self.send_response(HTTPStatus.OK)
            self.send_header('Content-Type', content_type)
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(content)))
            self.end_headers()
            self.wfile.write(content)

        def _read_json_body(self) -> dict:
            try:
                length = int(self.headers.get('Content-Length', '0'))
            except ValueError:
                length = 0
            if length <= 0 or length > 20 * 1024 * 1024:
                return {}
            raw = self.rfile.read(length)
            try:
                parsed = json.loads(raw.decode('utf-8'))
                return parsed if isinstance(parsed, dict) else {}
            except Exception:
                return {}

        def do_GET(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path

            # 1. Luồng SSE đẩy ảnh chụp Win+Shift+S xuống giao diện
            if path == '/_aoi/events':
                if not self._is_authorized(parsed):
                    self._send_json({'ok': False, 'error': 'Unauthorized'}, HTTPStatus.UNAUTHORIZED)
                    return

                self.send_response(HTTPStatus.OK)
                self.send_header('Content-Type', 'text/event-stream; charset=utf-8')
                self.send_header('Cache-Control', 'no-cache')
                self.send_header('Connection', 'keep-alive')
                self.end_headers()

                q = state.register_sse()
                try:
                    self.wfile.write(b': connected\n\n')
                    self.wfile.flush()
                    while not state.stop_event.is_set():
                        try:
                            msg = q.get(timeout=15.0)
                            chunk = f'data: {msg}\n\n'.encode('utf-8')
                        except queue.Empty:
                            chunk = b': keepalive\n\n'
                        self.wfile.write(chunk)
                        self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
                    pass
                finally:
                    state.unregister_sse(q)
                return

            # 2. Lấy ảnh JPEG đã chụp theo imageId
            if path.startswith('/_aoi/image/'):
                if not self._is_authorized(parsed):
                    self._send_json({'ok': False, 'error': 'Unauthorized'}, HTTPStatus.UNAUTHORIZED)
                    return
                image_id = path[len('/_aoi/image/'):]
                data_url = state.get_image(image_id)
                if not data_url:
                    self._send_json({'ok': False, 'error': 'Ảnh không tồn tại'}, HTTPStatus.NOT_FOUND)
                    return
                self._send_json({'ok': True, 'dataUrl': data_url})
                return

            # 3. Trang chính: đọc extension/sidepanel.html và tiêm cầu nối Desktop Adapter
            if path in ('/', '/sidepanel.html'):
                html = (EXT_DIR / 'sidepanel.html').read_text(encoding='utf-8')
                with state.lock:
                    boot_payload = {
                        'token': state.token,
                        'storage': state.storage,
                        'autoWatch': state.auto_watch,
                        'onTop': state.on_top,
                    }
                boot_json = json.dumps(boot_payload, ensure_ascii=False).replace('</', '<\\/')
                html = html.replace(
                    '</head>',
                    '  <link rel="stylesheet" href="/desktop/desktop.css" />\n  </head>',
                    1,
                )
                html = html.replace(
                    '<script src="sidepanel.js"></script>',
                    f'<script>window.__AOI_BOOT__ = {boot_json};</script>\n'
                    '    <script src="/desktop/bridge.js"></script>\n'
                    '    <script src="sidepanel.js"></script>',
                    1,
                )
                self._send_bytes(html.encode('utf-8'), 'text/html; charset=utf-8')
                return

            # 4. File tĩnh từ desktop/ hoặc extension/
            if path.startswith('/desktop/'):
                rel = path[len('/desktop/'):]
                target = (DESKTOP_DIR / rel).resolve()
                if not str(target).startswith(str(DESKTOP_DIR)) or target.suffix not in ('.js', '.css'):
                    self.send_error(HTTPStatus.NOT_FOUND)
                    return
            else:
                rel = path.lstrip('/')
                target = (EXT_DIR / rel).resolve()
                if not str(target).startswith(str(EXT_DIR)):
                    self.send_error(HTTPStatus.NOT_FOUND)
                    return

            if not target.is_file():
                self.send_error(HTTPStatus.NOT_FOUND)
                return

            ctype, _ = mimetypes.guess_type(str(target))
            if target.suffix == '.js':
                ctype = 'application/javascript; charset=utf-8'
            elif target.suffix == '.css':
                ctype = 'text/css; charset=utf-8'
            self._send_bytes(target.read_bytes(), ctype or 'application/octet-stream')

        def do_POST(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            if not self._is_authorized(parsed):
                self._send_json({'ok': False, 'error': 'Unauthorized'}, HTTPStatus.UNAUTHORIZED)
                return

            path = parsed.path
            body = self._read_json_body()

            if path == '/_aoi/storage/set':
                items = body.get('items')
                if isinstance(items, dict):
                    state.set_storage_items(items)
                self._send_json({'ok': True})
                return

            if path == '/_aoi/storage/remove':
                keys = body.get('keys')
                if isinstance(keys, list):
                    state.remove_storage_keys([str(k) for k in keys])
                self._send_json({'ok': True})
                return

            if path == '/_aoi/snip':
                try:
                    state.start_snip()
                    self._send_json({
                        'ok': True,
                        'statusText': 'Kéo chọn vùng bất kỳ trên màn hình Windows (Esc để hủy)...',
                    })
                except Exception as err:
                    self._send_json({'ok': False, 'error': f'Không mở được Snipping Tool: {err}'})
                return

            if path == '/_aoi/cancel-snip':
                state.cancel_snip()
                self._send_json({'ok': True})
                return

            if path == '/_aoi/clipboard':
                grabbed = grab_clipboard_image()
                if grabbed is not None:
                    data_url, _ = grabbed
                    self._send_json({'ok': True, 'kind': 'image', 'dataUrl': data_url})
                    return
                text = read_clipboard_text()
                if text:
                    self._send_json({'ok': True, 'kind': 'text', 'text': text})
                    return
                self._send_json({
                    'ok': False,
                    'error': 'Chưa có ảnh hoặc chữ trong Clipboard (chụp bằng Win + Shift + S trước).',
                })
                return

            if path == '/_aoi/autowatch':
                state.set_auto_watch(bool(body.get('enabled', True)))
                self._send_json({'ok': True, 'enabled': state.auto_watch})
                return

            if path == '/_aoi/ontop':
                state.set_on_top(bool(body.get('enabled', True)))
                self._send_json({'ok': True, 'enabled': state.on_top})
                return

            if path == '/_aoi/open-url':
                url = str(body.get('url', '')).strip()
                if url.startswith(('https://', 'http://')):
                    webbrowser.open(url)
                self._send_json({'ok': True})
                return

            self._send_json({'ok': False, 'error': 'Không tìm thấy lệnh.'}, HTTPStatus.NOT_FOUND)

    return AoiRequestHandler


def main() -> None:
    set_windows_app_id()
    APPDATA_DIR.mkdir(parents=True, exist_ok=True)
    WEBVIEW_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    ico_path = ensure_ico()

    state = DesktopState()
    server = ThreadingHTTPServer(('127.0.0.1', 0), make_handler(state))
    port = server.server_address[1]

    server_thread = threading.Thread(target=server.serve_forever, daemon=True)
    server_thread.start()

    watch_thread = threading.Thread(target=state.clipboard_watch_loop, daemon=True)
    watch_thread.start()

    bounds = state.get_initial_bounds()
    window = webview.create_window(
        title='Aoi Minato — Dịch nhanh',
        url=f'http://127.0.0.1:{port}/sidepanel.html',
        width=bounds['w'],
        height=bounds['h'],
        x=bounds['x'],
        y=bounds['y'],
        min_size=(340, 480),
        resizable=True,
        on_top=state.on_top,
        text_select=True,
        background_color='#F4F6F9',
    )
    state.window = window

    def on_closing() -> None:
        state.save_window_bounds()
        state.stop_event.set()

    window.events.closing += on_closing

    try:
        webview.start(
            gui='edgechromium',
            private_mode=False,
            storage_path=str(WEBVIEW_CACHE_DIR),
            icon=ico_path,
        )
    finally:
        state.stop_event.set()
        server.shutdown()
        server.server_close()


if __name__ == '__main__':
    main()
