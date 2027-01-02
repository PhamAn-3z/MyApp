"""Aoi Minato Dịch — Ứng dụng Windows độc lập 100% (Python + Edge WebView2).

Kiến trúc tách biệt hoàn toàn với extension/ (không dùng bridge giả lập chrome.*):
- Giao diện riêng trong desktop/ui/ (index.html, styles.css, app.js) gọi thẳng backend Python cục bộ
- Khung kéo chụp sạch 100% trong RAM (snip_overlay.py, không đụng Clipboard / ổ cứng) + phím tắt toàn cục Alt + Q
- Tùy chọn tự theo dõi ảnh mới từ Win + Shift + S (GetClipboardSequenceNumber, gần 0% CPU)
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
import subprocess
import sys
import threading
import time
import urllib.parse
import webbrowser
from ctypes import wintypes
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import webview
from PIL import Image, ImageGrab

from ai_interpolator import AiInterpolator, CancelledError
from recorder import ScreenRecorder
import video_editor

DESKTOP_DIR = Path(__file__).resolve().parent
UI_DIR = DESKTOP_DIR / 'ui'
ASSETS_DIR = DESKTOP_DIR / 'assets'
SNIP_OVERLAY_SCRIPT = DESKTOP_DIR / 'snip_overlay.py'
APPDATA_DIR = Path(os.environ.get('APPDATA', str(Path.home()))) / 'AoiMinatoTranslator'
STORAGE_FILE = APPDATA_DIR / 'storage.json'
WEBVIEW_CACHE_DIR = APPDATA_DIR / 'webview2'
ICO_FILE = DESKTOP_DIR / 'aoi-minato.ico'
PNG_ICON = ASSETS_DIR / 'icon-128.png'

MAX_IMAGE_SIDE = 1600
CLIPBOARD_POLL_SEC = 0.25
ALLOWED_IMAGE_EXTS = {'.png', '.jpg', '.jpeg', '.webp', '.bmp'}

# Phím tắt toàn cục: Alt + Q (chụp dịch trong RAM) và Alt + R (chọn vùng quay / dừng quay)
HOTKEY_ID = 1
HOTKEY_RECORD_ID = 2
MOD_ALT = 0x0001
MOD_NOREPEAT = 0x4000
VK_Q = 0x51
VK_R = 0x52
WM_HOTKEY = 0x0312
WM_QUIT = 0x0012
CREATE_NO_WINDOW = getattr(subprocess, 'CREATE_NO_WINDOW', 0x08000000)

# Cấu hình ctypes an toàn 64-bit cho Win32 Clipboard & Hotkey API
_user32 = ctypes.windll.user32
_kernel32 = ctypes.windll.kernel32
_user32.GetClipboardSequenceNumber.restype = ctypes.c_uint32
_user32.OpenClipboard.argtypes = [ctypes.c_void_p]
_user32.OpenClipboard.restype = ctypes.c_int
_user32.CloseClipboard.restype = ctypes.c_int
_user32.GetClipboardData.argtypes = [ctypes.c_uint]
_user32.GetClipboardData.restype = ctypes.c_void_p
_user32.RegisterHotKey.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_uint, ctypes.c_uint]
_user32.RegisterHotKey.restype = ctypes.c_int
_user32.UnregisterHotKey.argtypes = [ctypes.c_void_p, ctypes.c_int]
_user32.UnregisterHotKey.restype = ctypes.c_int
_user32.GetMessageW.argtypes = [ctypes.POINTER(wintypes.MSG), ctypes.c_void_p, ctypes.c_uint, ctypes.c_uint]
_user32.GetMessageW.restype = ctypes.c_int
_user32.PostThreadMessageW.argtypes = [wintypes.DWORD, ctypes.c_uint, wintypes.WPARAM, wintypes.LPARAM]
_user32.PostThreadMessageW.restype = ctypes.c_int
_kernel32.GetCurrentThreadId.restype = wintypes.DWORD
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

        self.capture_proc: subprocess.Popen[bytes] | None = None
        self.hotkey_thread_id: int | None = None
        self.hotkey_registered: bool = False
        self.last_clipboard_seq: int = get_clipboard_seq()
        self.last_image_digest: str = ''
        self.last_image_time: float = 0.0

        self._image_counter: int = 0
        self._images: dict[str, str] = {}
        self._sse_clients: set[queue.Queue[str]] = set()
        self.recorder = ScreenRecorder(
            on_event=self.broadcast_event,
            on_persist=self.set_storage_items,
            initial_storage=self.storage,
        )
        self.ai = AiInterpolator(on_event=self.broadcast_event)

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

    def start_ram_capture(self) -> bool:
        """Mở khung kéo chụp hoàn toàn trong RAM (không đụng Clipboard hay ổ cứng)."""
        with self.lock:
            if self.capture_proc is not None and self.capture_proc.poll() is None:
                return True

            proc = subprocess.Popen(
                [sys.executable, str(SNIP_OVERLAY_SCRIPT)],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                creationflags=CREATE_NO_WINDOW,
            )
            self.capture_proc = proc

        def wait_for_crop() -> None:
            try:
                jpeg_bytes, err_bytes = proc.communicate()
                code = proc.returncode
            except Exception:
                jpeg_bytes, err_bytes, code = b'', b'', 1
            finally:
                with self.lock:
                    if self.capture_proc is proc:
                        self.capture_proc = None

            if self.stop_event.is_set():
                return

            if jpeg_bytes:
                b64 = base64.b64encode(jpeg_bytes).decode('ascii')
                self.store_and_push_image(f'data:image/jpeg;base64,{b64}')
            elif code not in (0, None, -15, 1):
                err_msg = (err_bytes or b'').decode('utf-8', errors='replace').strip()
                self.broadcast_event({
                    'type': 'CAPTURE_ERROR',
                    'error': err_msg or 'Không chụp được màn hình lúc này (thử dùng Win + Shift + S).',
                })
            else:
                self.broadcast_event({'type': 'CAPTURE_CANCELLED'})

        threading.Thread(target=wait_for_crop, daemon=True).start()
        return True

    def cancel_ram_capture(self) -> None:
        with self.lock:
            proc = self.capture_proc
            self.capture_proc = None
        if proc is not None and proc.poll() is None:
            try:
                proc.terminate()
            except Exception:
                pass

    def hotkey_watch_loop(self) -> None:
        """Đăng ký phím tắt toàn cục Alt + Q (chụp dịch) và Alt + R (quay / dừng quay) với 0% CPU khi chờ."""
        tid = int(_kernel32.GetCurrentThreadId())
        with self.lock:
            self.hotkey_thread_id = tid

        ok_snip = bool(_user32.RegisterHotKey(None, HOTKEY_ID, MOD_ALT | MOD_NOREPEAT, VK_Q))
        ok_rec = bool(_user32.RegisterHotKey(None, HOTKEY_RECORD_ID, MOD_ALT | MOD_NOREPEAT, VK_R))
        with self.lock:
            self.hotkey_registered = ok_snip or ok_rec
        if not (ok_snip or ok_rec):
            return

        msg = wintypes.MSG()
        try:
            while not self.stop_event.is_set():
                ret = _user32.GetMessageW(ctypes.byref(msg), None, 0, 0)
                if ret <= 0:
                    break
                if msg.message == WM_HOTKEY:
                    if msg.wParam == HOTKEY_ID:
                        self.start_ram_capture()
                    elif msg.wParam == HOTKEY_RECORD_ID:
                        self.recorder.toggle_hotkey()
        finally:
            if ok_snip:
                try:
                    _user32.UnregisterHotKey(None, HOTKEY_ID)
                except Exception:
                    pass
            if ok_rec:
                try:
                    _user32.UnregisterHotKey(None, HOTKEY_RECORD_ID)
                except Exception:
                    pass

    def stop_background_threads(self) -> None:
        self.stop_event.set()
        self.cancel_ram_capture()
        self.recorder.shutdown()
        self.ai.cancel_download()
        self.ai.cancel_job()
        with self.lock:
            tid = self.hotkey_thread_id
        if tid:
            try:
                _user32.PostThreadMessageW(tid, WM_QUIT, 0, 0)
            except Exception:
                pass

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
                should_process = self.auto_watch

            if not should_process:
                continue

            # Chờ Windows Snipping Tool ghi xong ảnh vào Clipboard
            time.sleep(0.12)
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

        def _send_media_file(self, file_path: Path) -> None:
            ctype = 'video/mp4' if file_path.suffix.lower() == '.mp4' else 'image/gif'
            total = file_path.stat().st_size
            range_header = self.headers.get('Range', '').strip()
            start, end = 0, max(0, total - 1)
            partial = False

            if range_header.startswith('bytes=') and total > 0:
                spec = range_header[len('bytes='):].split(',')[0].strip()
                if '-' in spec:
                    s_str, e_str = spec.split('-', 1)
                    try:
                        if s_str:
                            start = int(s_str)
                            end = int(e_str) if e_str else total - 1
                        elif e_str:
                            suffix_len = int(e_str)
                            start = max(0, total - suffix_len)
                            end = total - 1
                        if start < 0 or start >= total or end < start:
                            self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                            self.send_header('Content-Range', f'bytes */{total}')
                            self.send_header('Content-Length', '0')
                            self.end_headers()
                            return
                        end = min(end, total - 1)
                        partial = True
                    except ValueError:
                        partial = False

            length = (end - start + 1) if total > 0 else 0
            self.send_response(HTTPStatus.PARTIAL_CONTENT if partial else HTTPStatus.OK)
            self.send_header('Content-Type', ctype)
            self.send_header('Accept-Ranges', 'bytes')
            self.send_header('Cache-Control', 'no-store')
            if partial:
                self.send_header('Content-Range', f'bytes {start}-{end}/{total}')
            self.send_header('Content-Length', str(length))
            self.end_headers()

            if length <= 0:
                return
            try:
                with file_path.open('rb') as fh:
                    fh.seek(start)
                    remaining = length
                    while remaining > 0:
                        chunk = fh.read(min(65536, remaining))
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        remaining -= len(chunk)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
                pass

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

            # 2b. Trạng thái & danh sách file quay màn hình
            if path == '/_aoi/record/status':
                if not self._is_authorized(parsed):
                    self._send_json({'ok': False, 'error': 'Unauthorized'}, HTTPStatus.UNAUTHORIZED)
                    return
                self._send_json({
                    'ok': True,
                    'status': state.recorder.get_status(),
                    'files': state.recorder.list_recordings(),
                })
                return

            if path == '/_aoi/record/files':
                if not self._is_authorized(parsed):
                    self._send_json({'ok': False, 'error': 'Unauthorized'}, HTTPStatus.UNAUTHORIZED)
                    return
                self._send_json({'ok': True, 'files': state.recorder.list_recordings()})
                return

            if path.startswith('/_aoi/record/media/'):
                if not self._is_authorized(parsed):
                    self._send_json({'ok': False, 'error': 'Unauthorized'}, HTTPStatus.UNAUTHORIZED)
                    return
                filename = urllib.parse.unquote(path[len('/_aoi/record/media/'):])
                target_media = state.recorder.resolve_safe_file(filename)
                if target_media is None:
                    self.send_error(HTTPStatus.NOT_FOUND)
                    return
                self._send_media_file(target_media)
                return

            if path.startswith('/_aoi/record/info/'):
                if not self._is_authorized(parsed):
                    self._send_json({'ok': False, 'error': 'Unauthorized'}, HTTPStatus.UNAUTHORIZED)
                    return
                filename = urllib.parse.unquote(path[len('/_aoi/record/info/'):])
                target_media = state.recorder.resolve_safe_file(filename)
                if target_media is None:
                    self._send_json({'ok': False, 'error': 'File không tồn tại.'}, HTTPStatus.NOT_FOUND)
                    return
                try:
                    info = video_editor.probe_media(target_media)
                    self._send_json({'ok': True, 'info': info})
                except Exception as err:
                    self._send_json({'ok': False, 'error': f'Không đọc được thông tin file: {err}'}, HTTPStatus.BAD_REQUEST)
                return

            if path.startswith('/_aoi/record/frame/'):
                if not self._is_authorized(parsed):
                    self._send_json({'ok': False, 'error': 'Unauthorized'}, HTTPStatus.UNAUTHORIZED)
                    return
                filename = urllib.parse.unquote(path[len('/_aoi/record/frame/'):])
                target_media = state.recorder.resolve_safe_file(filename)
                if target_media is None or target_media.suffix.lower() != '.gif':
                    self.send_error(HTTPStatus.NOT_FOUND)
                    return
                qs = urllib.parse.parse_qs(parsed.query)
                try:
                    frame_param = (qs.get('frame') or [''])[0].strip()
                    if frame_param != '':
                        jpeg = video_editor.extract_gif_frame_jpeg(target_media, frame_index=int(frame_param))
                    else:
                        t_sec = float((qs.get('t') or ['0'])[0])
                        jpeg = video_editor.extract_gif_frame_jpeg(target_media, t_sec)
                    self._send_bytes(jpeg, 'image/jpeg')
                except Exception as err:
                    self._send_json({'ok': False, 'error': str(err)}, HTTPStatus.BAD_REQUEST)
                return

            if path == '/_aoi/ai/status':
                if not self._is_authorized(parsed):
                    self._send_json({'ok': False, 'error': 'Unauthorized'}, HTTPStatus.UNAUTHORIZED)
                    return
                self._send_json({'ok': True, 'ai': state.ai.get_status(probe_gpus=True)})
                return

            # 3. Trang chính: đọc desktop/ui/index.html và truyền dữ liệu khởi tạo __AOI_BOOT__
            if path in ('/', '/index.html'):
                html = (UI_DIR / 'index.html').read_text(encoding='utf-8')
                with state.lock:
                    boot_payload = {
                        'token': state.token,
                        'storage': state.storage,
                        'autoWatch': state.auto_watch,
                        'onTop': state.on_top,
                        'recorder': state.recorder.get_status(),
                        'recordings': state.recorder.list_recordings(),
                        'ai': state.ai.get_status(probe_gpus=False),
                    }
                boot_json = json.dumps(boot_payload, ensure_ascii=False).replace('</', '<\\/')
                html = html.replace(
                    '<script src="app.js"></script>',
                    f'<script>window.__AOI_BOOT__ = {boot_json};</script>\n'
                    '    <script src="app.js"></script>',
                    1,
                )
                self._send_bytes(html.encode('utf-8'), 'text/html; charset=utf-8')
                return

            # 4. File tĩnh từ desktop/ui/ (chỉ phục vụ trong phạm vi thư mục ui)
            rel = path.lstrip('/')
            target = (UI_DIR / rel).resolve()
            if not str(target).startswith(str(UI_DIR)) or not target.is_file():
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
                    state.start_ram_capture()
                    self._send_json({
                        'ok': True,
                        'statusText': 'Kéo chọn vùng cần dịch (trong RAM · Esc hoặc Chuột phải để hủy)...',
                    })
                except Exception as err:
                    self._send_json({'ok': False, 'error': f'Không mở được khung chụp: {err}'})
                return

            if path == '/_aoi/cancel-snip':
                state.cancel_ram_capture()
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

            if path == '/_aoi/record/start':
                fmt = body.get('fmt')
                fps = body.get('fps')
                use_last = bool(body.get('useLastRegion', False))
                try:
                    ok = (
                        state.recorder.start_with_last_region(fmt=fmt, fps=fps)
                        if use_last
                        else state.recorder.pick_and_record(fmt=fmt, fps=fps)
                    )
                    if not ok:
                        self._send_json({
                            'ok': False,
                            'error': 'Đang trong phiên quay hoặc chưa có vùng cũ.',
                            'status': state.recorder.get_status(),
                        })
                        return
                    self._send_json({'ok': True, 'status': state.recorder.get_status()})
                except Exception as err:
                    self._send_json({'ok': False, 'error': f'Không bắt đầu quay được: {err}'})
                return

            if path == '/_aoi/record/stop':
                state.recorder.stop()
                self._send_json({'ok': True, 'status': state.recorder.get_status()})
                return

            if path == '/_aoi/record/config':
                fmt = body.get('fmt')
                fps = body.get('fps')
                try:
                    if fmt is not None:
                        state.recorder.set_format(str(fmt))
                    if fps is not None:
                        state.recorder.set_fps(fps, fmt=None if fmt is None else str(fmt))
                    self._send_json({'ok': True, 'status': state.recorder.get_status()})
                except ValueError as err:
                    self._send_json({'ok': False, 'error': str(err)}, HTTPStatus.BAD_REQUEST)
                return

            if path == '/_aoi/record/pick-folder':
                win = state.window
                if win is None:
                    self._send_json({'ok': False, 'error': 'Cửa sổ chưa sẵn sàng.'})
                    return
                try:
                    cur_dir = state.recorder.output_dir
                    cur_dir.mkdir(parents=True, exist_ok=True)
                    dialog_type = getattr(getattr(webview, 'FileDialog', None), 'FOLDER', webview.FOLDER_DIALOG)
                    selected = win.create_file_dialog(dialog_type, directory=str(cur_dir))
                    if selected and isinstance(selected, (list, tuple)) and selected[0]:
                        state.recorder.set_output_dir(str(selected[0]))
                    self._send_json({
                        'ok': True,
                        'status': state.recorder.get_status(),
                        'files': state.recorder.list_recordings(),
                    })
                except Exception as err:
                    self._send_json({'ok': False, 'error': f'Không chọn được thư mục: {err}'})
                return

            if path == '/_aoi/record/open-folder':
                try:
                    state.recorder.open_output_dir()
                    self._send_json({'ok': True})
                except Exception as err:
                    self._send_json({'ok': False, 'error': f'Không mở được thư mục: {err}'})
                return

            if path == '/_aoi/record/open':
                name = str(body.get('name', ''))
                if state.recorder.open_file(name):
                    self._send_json({'ok': True})
                else:
                    self._send_json({'ok': False, 'error': 'File không tồn tại.'}, HTTPStatus.NOT_FOUND)
                return

            if path == '/_aoi/record/reveal':
                name = str(body.get('name', ''))
                if state.recorder.reveal_file(name):
                    self._send_json({'ok': True})
                else:
                    self._send_json({'ok': False, 'error': 'File không tồn tại.'}, HTTPStatus.NOT_FOUND)
                return

            if path == '/_aoi/record/delete':
                name = str(body.get('name', ''))
                if state.recorder.delete_file(name):
                    self._send_json({
                        'ok': True,
                        'files': state.recorder.list_recordings(),
                        'status': state.recorder.get_status(),
                    })
                else:
                    self._send_json({'ok': False, 'error': 'File không tồn tại.'}, HTTPStatus.NOT_FOUND)
                return

            if path == '/_aoi/record/import-file':
                win = state.window
                if win is None:
                    self._send_json({'ok': False, 'error': 'Cửa sổ chưa sẵn sàng.'})
                    return
                try:
                    cur_dir = state.recorder.output_dir
                    cur_dir.mkdir(parents=True, exist_ok=True)
                    dialog_type = getattr(getattr(webview, 'FileDialog', None), 'OPEN', webview.OPEN_DIALOG)
                    selected = win.create_file_dialog(
                        dialog_type,
                        directory=str(cur_dir),
                        file_types=('Video & GIF (*.mp4;*.gif)', 'All files (*.*)'),
                    )
                    if not selected or not isinstance(selected, (list, tuple)) or not selected[0]:
                        self._send_json({'ok': True, 'cancelled': True})
                        return
                    file_meta = state.recorder.register_external_file(str(selected[0]))
                    self._send_json({
                        'ok': True,
                        'file': file_meta,
                        'files': state.recorder.list_recordings(),
                    })
                except ValueError as err:
                    self._send_json({'ok': False, 'error': str(err)}, HTTPStatus.BAD_REQUEST)
                except Exception as err:
                    self._send_json({'ok': False, 'error': f'Không mở được file: {err}'})
                return

            if path == '/_aoi/record/find-loop':
                name = str(body.get('name', ''))
                target_media = state.recorder.resolve_safe_file(name)
                if target_media is None:
                    self._send_json({'ok': False, 'error': 'File nguồn không tồn tại.'}, HTTPStatus.NOT_FOUND)
                    return
                try:
                    result = video_editor.find_seamless_loop(
                        target_media,
                        start_sec=float(body.get('start', 0.0)),
                        start_frame=None if body.get('startFrame') is None else int(body['startFrame']),
                        crop=body.get('crop'),
                    )
                    self._send_json({'ok': True, 'result': result})
                except Exception as err:
                    self._send_json({'ok': False, 'error': f'Không dò được vòng lặp: {err}'}, HTTPStatus.BAD_REQUEST)
                return

            if path == '/_aoi/record/detect-fps':
                name = str(body.get('name', ''))
                target_media = state.recorder.resolve_safe_file(name)
                if target_media is None:
                    self._send_json({'ok': False, 'error': 'File nguồn không tồn tại.'}, HTTPStatus.NOT_FOUND)
                    return
                try:
                    result = video_editor.detect_effective_fps(
                        target_media,
                        start_sec=float(body.get('start', 0.0)),
                        end_sec=None if body.get('end') is None else float(body['end']),
                        start_frame=None if body.get('startFrame') is None else int(body['startFrame']),
                        end_frame=None if body.get('endFrame') is None else int(body['endFrame']),
                        crop=body.get('crop'),
                    )
                    self._send_json({'ok': True, 'result': result})
                except Exception as err:
                    self._send_json({'ok': False, 'error': f'Không dò được FPS: {err}'}, HTTPStatus.BAD_REQUEST)
                return

            if path == '/_aoi/record/detect-crop':
                name = str(body.get('name', ''))
                target_media = state.recorder.resolve_safe_file(name)
                if target_media is None:
                    self._send_json({'ok': False, 'error': 'File nguồn không tồn tại.'}, HTTPStatus.NOT_FOUND)
                    return
                try:
                    result = video_editor.detect_border_crop(
                        target_media,
                        start_sec=float(body.get('start', 0.0)),
                        end_sec=None if body.get('end') is None else float(body['end']),
                        start_frame=None if body.get('startFrame') is None else int(body['startFrame']),
                        end_frame=None if body.get('endFrame') is None else int(body['endFrame']),
                    )
                    self._send_json({'ok': True, 'result': result})
                except Exception as err:
                    self._send_json({'ok': False, 'error': f'Không dò được viền: {err}'}, HTTPStatus.BAD_REQUEST)
                return

            if path == '/_aoi/ai/install':
                started = state.ai.start_download()
                self._send_json({
                    'ok': True,
                    'started': started,
                    'ai': state.ai.get_status(probe_gpus=False),
                })
                return

            if path == '/_aoi/ai/cancel':
                state.ai.cancel_download()
                state.ai.cancel_job()
                self._send_json({'ok': True, 'ai': state.ai.get_status(probe_gpus=False)})
                return

            if path == '/_aoi/ai/open-models-dir':
                try:
                    state.ai.open_models_dir()
                    self._send_json({'ok': True})
                except Exception as err:
                    self._send_json({'ok': False, 'error': f'Không mở được thư mục model: {err}'})
                return

            if path == '/_aoi/record/edit':
                name = str(body.get('name', ''))
                target_media = state.recorder.resolve_safe_file(name)
                if target_media is None:
                    self._send_json({'ok': False, 'error': 'File nguồn không tồn tại.'}, HTTPStatus.NOT_FOUND)
                    return
                try:
                    ai_cfg = body.get('ai') if isinstance(body.get('ai'), dict) else None
                    if ai_cfg and ai_cfg.get('enabled'):
                        raw_gpu = ai_cfg.get('gpuId')
                        out_path = state.ai.interpolate_media(
                            target_media,
                            start_sec=float(body.get('start', 0.0)),
                            end_sec=None if body.get('end') is None else float(body['end']),
                            start_frame=None if body.get('startFrame') is None else int(body['startFrame']),
                            end_frame=None if body.get('endFrame') is None else int(body['endFrame']),
                            speed=float(body.get('speed', 1.0)),
                            crop=body.get('crop'),
                            output_fmt=body.get('outputFmt'),
                            overwrite=bool(body.get('overwrite', False)),
                            factor=int(ai_cfg.get('factor', 2)),
                            model_id=ai_cfg.get('model'),
                            dedupe=bool(ai_cfg.get('dedupe', True)),
                            scene_detect=bool(ai_cfg.get('sceneDetect', True)),
                            uhd=bool(ai_cfg.get('uhd', False)),
                            tta=bool(ai_cfg.get('tta', False)),
                            keep_audio=bool(ai_cfg.get('keepAudio', True)),
                            gpu_id=None if raw_gpu is None else int(raw_gpu),
                        )
                    else:
                        raw_target_fps = body.get('targetFps')
                        out_path = video_editor.edit_media(
                            target_media,
                            start_sec=float(body.get('start', 0.0)),
                            end_sec=None if body.get('end') is None else float(body['end']),
                            start_frame=None if body.get('startFrame') is None else int(body['startFrame']),
                            end_frame=None if body.get('endFrame') is None else int(body['endFrame']),
                            speed=float(body.get('speed', 1.0)),
                            crop=body.get('crop'),
                            output_fmt=body.get('outputFmt'),
                            overwrite=bool(body.get('overwrite', False)),
                            target_fps=None if raw_target_fps is None else float(raw_target_fps),
                            auto_fps=bool(body.get('autoFps', False)),
                        )
                    file_meta = state.recorder.register_or_build_meta(out_path)
                    self._send_json({
                        'ok': True,
                        'file': file_meta,
                        'files': state.recorder.list_recordings(),
                        'status': state.recorder.get_status(),
                    })
                except CancelledError as err:
                    self._send_json({'ok': False, 'cancelled': True, 'error': str(err)})
                except ValueError as err:
                    self._send_json({'ok': False, 'error': str(err)}, HTTPStatus.BAD_REQUEST)
                except Exception as err:
                    self._send_json({'ok': False, 'error': f'Lỗi chỉnh sửa: {err}'}, HTTPStatus.INTERNAL_SERVER_ERROR)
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

    hotkey_thread = threading.Thread(target=state.hotkey_watch_loop, daemon=True)
    hotkey_thread.start()

    bounds = state.get_initial_bounds()
    window = webview.create_window(
        title='Aoi Minato — Dịch & Quay',
        url=f'http://127.0.0.1:{port}/index.html',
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
        state.stop_background_threads()

    window.events.closing += on_closing

    try:
        webview.start(
            gui='edgechromium',
            private_mode=False,
            storage_path=str(WEBVIEW_CACHE_DIR),
            icon=ico_path,
        )
    finally:
        state.stop_background_threads()
        server.shutdown()
        server.server_close()


if __name__ == '__main__':
    main()
