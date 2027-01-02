"""Bộ quay màn hình vùng chọn độc lập cho Aoi Minato Desktop (Windows).

Kiến trúc gọn, ít phụ thuộc (High Cohesion / Low Coupling):
- Chọn vùng: tái sử dụng desktop/snip_overlay.py --mode region (DPI-aware, giữ Shift khóa 1:1)
- Viền khung & thanh Dừng nổi: chạy desktop/record_frame.py (xuyên chuột + ẩn khỏi video)
- Chụp khung hình: mss.MSS() tốc độ cao (đã bật DPI Awareness Per-Monitor V2) + vẽ con trỏ chuột nhẹ lên BGRA
- Xuất MP4 (30 FPS): đẩy rawvideo BGRA thẳng vào ffmpeg (libx264 ultrafast yuv420p +faststart), không ngốn RAM
- Xuất GIF (15 FPS): ghi tạm MP4 nhẹ lúc quay rồi chuyển 2-pass palettegen/paletteuse sắc nét và xóa file tạm ngay
"""

from __future__ import annotations

import ctypes
import hashlib
import json
import os
import subprocess
import sys
import threading
import time
from ctypes import wintypes
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

import imageio_ffmpeg
import mss

DESKTOP_DIR = Path(__file__).resolve().parent
SNIP_OVERLAY_SCRIPT = DESKTOP_DIR / 'snip_overlay.py'
RECORD_FRAME_SCRIPT = DESKTOP_DIR / 'record_frame.py'
CREATE_NO_WINDOW = getattr(subprocess, 'CREATE_NO_WINDOW', 0x08000000)

DEFAULT_OUTPUT_DIR = Path.home() / 'Videos' / 'AoiMinato'
ALLOWED_FORMATS = ('mp4', 'gif')
FORMAT_FPS = {'mp4': 30, 'gif': 15}
FORMAT_FPS_OPTIONS: dict[str, tuple[int, ...]] = {
    'mp4': (15, 24, 30, 60),
    'gif': (10, 15, 24, 30),
}
GIF_MAX_WIDTH = 960
MIN_REGION_PX = 32

# Mũi tên con trỏ chuột 11x16px (0: trong suốt, 1: viền tối, 2: ruột trắng) — 0 GDI leak
_CURSOR_SHAPE = (
    '1..........',
    '11.........',
    '121........',
    '1221.......',
    '12221......',
    '122221.....',
    '1222221....',
    '12222221...',
    '122222221..',
    '1222211111.',
    '122121.....',
    '121.121....',
    '11..121....',
    '1....121...',
    '.....121...',
    '......11...',
)

_CURSOR_PIXELS: tuple[tuple[int, int, bytes], ...] = tuple(
    (x, y, b'\x17\x17\x0f\xff' if ch == '1' else b'\xff\xff\xff\xff')
    for y, row in enumerate(_CURSOR_SHAPE)
    for x, ch in enumerate(row)
    if ch in ('1', '2')
)

_user32 = ctypes.windll.user32
_user32.GetCursorPos.argtypes = [ctypes.POINTER(wintypes.POINT)]
_user32.GetCursorPos.restype = ctypes.c_int


def enable_dpi_awareness() -> None:
    try:
        _user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
    except Exception:
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except Exception:
            try:
                _user32.SetProcessDPIAware()
            except Exception:
                pass


def get_cursor_pos() -> tuple[int, int] | None:
    pt = wintypes.POINT()
    if _user32.GetCursorPos(ctypes.byref(pt)):
        return int(pt.x), int(pt.y)
    return None


def overlay_cursor_bgra(
    bgra: bytes,
    width: int,
    height: int,
    rel_x: int,
    rel_y: int,
) -> bytes | bytearray:
    """Vẽ con trỏ mũi tên sắc nét lên khung hình BGRA nếu nằm trong vùng quay (không cấp phát nếu ở ngoài)."""
    if rel_x < -12 or rel_y < -16 or rel_x >= width or rel_y >= height:
        return bgra

    buf = bytearray(bgra)
    stride = width * 4
    for dx, dy, color in _CURSOR_PIXELS:
        px = rel_x + dx
        py = rel_y + dy
        if 0 <= px < width and 0 <= py < height:
            idx = py * stride + px * 4
            buf[idx : idx + 4] = color
    return buf


def normalize_region(region: dict[str, Any] | None) -> dict[str, int] | None:
    """Chuẩn hóa tọa độ vùng quay và đảm bảo kích thước chia hết cho 2 (chuẩn H.264 yuv420p)."""
    if not isinstance(region, dict):
        return None
    try:
        left = int(region['left'])
        top = int(region['top'])
        width = int(region['width'])
        height = int(region['height'])
    except (KeyError, TypeError, ValueError):
        return None

    width = (width // 2) * 2
    height = (height // 2) * 2
    if width < MIN_REGION_PX or height < MIN_REGION_PX:
        return None

    return {'left': left, 'top': top, 'width': width, 'height': height}


def build_mp4_ffmpeg_cmd(
    ffmpeg_exe: str,
    width: int,
    height: int,
    fps: int,
    output_path: Path,
    *,
    crf: int = 20,
) -> list[str]:
    return [
        ffmpeg_exe,
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'bgra',
        '-s',
        f'{width}x{height}',
        '-r',
        str(fps),
        '-i',
        '-',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        str(crf),
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        str(output_path),
    ]


def convert_mp4_to_gif(ffmpeg_exe: str, input_mp4: Path, output_gif: Path, fps: int = 15) -> None:
    """Chuyển MP4 tạm sang GIF bằng bảng màu tối ưu 2-pass (giữ chữ sắc nét & dung lượng gọn)."""
    vf = (
        f'fps={fps},scale=min(iw\\,{GIF_MAX_WIDTH}):-2:flags=lanczos,'
        'split[s0][s1];'
        '[s0]palettegen=max_colors=256:stats_mode=diff[p];'
        '[s1][p]paletteuse=dither=bayer:bayer_scale=3'
    )
    cmd = [
        ffmpeg_exe,
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        str(input_mp4),
        '-vf',
        vf,
        '-loop',
        '0',
        str(output_gif),
    ]
    res = subprocess.run(
        cmd,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        creationflags=CREATE_NO_WINDOW,
        timeout=120,
    )
    if res.returncode != 0:
        err = (res.stderr or b'').decode('utf-8', errors='replace').strip()
        raise RuntimeError(err or 'Không thể xuất file GIF.')


class ScreenRecorder:
    """Quản lý trọn vòng đời chọn vùng, quay màn hình, xuất MP4/GIF và quản lý file đã quay."""

    def __init__(
        self,
        *,
        on_event: Callable[[dict[str, Any]], None],
        on_persist: Callable[[dict[str, Any]], None],
        initial_storage: dict[str, Any] | None = None,
    ) -> None:
        self._on_event = on_event
        self._on_persist = on_persist
        self._lock = threading.RLock()

        storage = initial_storage or {}
        saved_fmt = str(storage.get('recordFormat', 'mp4')).lower()
        self.fmt: str = saved_fmt if saved_fmt in ALLOWED_FORMATS else 'mp4'
        self.fps_by_fmt: dict[str, int] = {
            'mp4': self._sanitize_fps('mp4', storage.get('recordFpsMp4')),
            'gif': self._sanitize_fps('gif', storage.get('recordFpsGif')),
        }

        saved_dir = str(storage.get('recordOutputDir', '')).strip()
        self.output_dir: Path = Path(saved_dir) if saved_dir else DEFAULT_OUTPUT_DIR
        self.last_region: dict[str, int] | None = normalize_region(storage.get('lastRecordRegion'))

        self.state: str = 'idle'  # idle | selecting | recording | processing
        self.active_region: dict[str, int] | None = None
        self.active_fmt: str = self.fmt
        self.active_fps: int = self.fps_by_fmt[self.fmt]
        self.started_at: float = 0.0
        self.last_file: dict[str, Any] | None = None

        self._select_proc: subprocess.Popen[bytes] | None = None
        self._frame_proc: subprocess.Popen[bytes] | None = None
        self._record_stop = threading.Event()
        self._record_thread: threading.Thread | None = None
        self._shutting_down = False
        self._external_files: dict[str, Path] = {}

    @staticmethod
    def _sanitize_fps(fmt: str, value: Any) -> int:
        allowed = FORMAT_FPS_OPTIONS.get(fmt, (30,))
        default = FORMAT_FPS.get(fmt, 30)
        try:
            n = int(value)
        except (TypeError, ValueError):
            return default
        return n if n in allowed else default

    def get_status(self) -> dict[str, Any]:
        with self._lock:
            elapsed = 0.0
            if self.state == 'recording' and self.started_at > 0:
                elapsed = max(0.0, time.monotonic() - self.started_at)
            return {
                'state': self.state,
                'fmt': self.fmt,
                'activeFmt': self.active_fmt,
                'fps': self.fps_by_fmt.get(self.fmt, FORMAT_FPS.get(self.fmt, 30)),
                'activeFps': self.active_fps,
                'fpsByFmt': dict(self.fps_by_fmt),
                'fpsOptions': {k: list(v) for k, v in FORMAT_FPS_OPTIONS.items()},
                'elapsed': round(elapsed, 1),
                'region': dict(self.active_region) if self.active_region else None,
                'lastRegion': dict(self.last_region) if self.last_region else None,
                'outputDir': str(self.output_dir),
                'lastFile': dict(self.last_file) if self.last_file else None,
            }

    def _emit_state(self, extra: dict[str, Any] | None = None) -> None:
        payload = {'type': 'RECORD_STATE', 'status': self.get_status()}
        if extra:
            payload.update(extra)
        self._on_event(payload)

    def set_format(self, fmt: str) -> dict[str, Any]:
        normalized = str(fmt).strip().lower()
        if normalized not in ALLOWED_FORMATS:
            raise ValueError('Định dạng chỉ hỗ trợ MP4 hoặc GIF.')
        with self._lock:
            self.fmt = normalized
        self._on_persist({'recordFormat': normalized})
        self._emit_state()
        return self.get_status()

    def set_fps(self, fps: Any, fmt: str | None = None) -> dict[str, Any]:
        with self._lock:
            target_fmt = str(fmt or self.fmt).strip().lower()
        if target_fmt not in ALLOWED_FORMATS:
            raise ValueError('Định dạng chỉ hỗ trợ MP4 hoặc GIF.')
        allowed = FORMAT_FPS_OPTIONS[target_fmt]
        try:
            fps_int = int(fps)
        except (TypeError, ValueError):
            raise ValueError('Giá trị FPS không hợp lệ.')
        if fps_int not in allowed:
            raise ValueError(f'FPS cho {target_fmt.upper()} chỉ hỗ trợ: {", ".join(map(str, allowed))}.')
        with self._lock:
            self.fps_by_fmt[target_fmt] = fps_int
        persist_key = 'recordFpsMp4' if target_fmt == 'mp4' else 'recordFpsGif'
        self._on_persist({persist_key: fps_int})
        self._emit_state()
        return self.get_status()

    def set_output_dir(self, path_str: str) -> dict[str, Any]:
        target = Path(path_str).expanduser().resolve()
        target.mkdir(parents=True, exist_ok=True)
        with self._lock:
            self.output_dir = target
        self._on_persist({'recordOutputDir': str(target)})
        self._emit_state()
        return self.get_status()

    def toggle_hotkey(self) -> None:
        """Phím tắt toàn cục Alt + R: Idle -> Chọn vùng & quay, Đang chọn/Đang quay -> Dừng."""
        with self._lock:
            current = self.state
        if current == 'idle':
            self.pick_and_record()
        elif current in ('selecting', 'recording'):
            self.stop()

    def _apply_start_overrides_locked(self, fmt: str | None, fps: Any) -> None:
        persist: dict[str, Any] = {}
        if fmt and str(fmt).lower() in ALLOWED_FORMATS:
            self.fmt = str(fmt).lower()
            persist['recordFormat'] = self.fmt
        if fps is not None:
            clean_fps = self._sanitize_fps(self.fmt, fps)
            self.fps_by_fmt[self.fmt] = clean_fps
            persist['recordFpsMp4' if self.fmt == 'mp4' else 'recordFpsGif'] = clean_fps
        if persist:
            self._on_persist(persist)

    def pick_and_record(self, fmt: str | None = None, fps: Any = None) -> bool:
        with self._lock:
            if self._shutting_down or self.state != 'idle':
                return False
            self._apply_start_overrides_locked(fmt, fps)
            self.state = 'selecting'
            self.active_fmt = self.fmt
            self.active_fps = self.fps_by_fmt[self.fmt]
            proc = subprocess.Popen(
                [sys.executable, str(SNIP_OVERLAY_SCRIPT), '--mode', 'region'],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                creationflags=CREATE_NO_WINDOW,
            )
            self._select_proc = proc

        self._emit_state()

        def wait_selection() -> None:
            try:
                out_bytes, err_bytes = proc.communicate()
                code = proc.returncode
            except Exception:
                out_bytes, err_bytes, code = b'', b'', 1
            finally:
                with self._lock:
                    if self._select_proc is proc:
                        self._select_proc = None

            if self._shutting_down:
                return

            region: dict[str, int] | None = None
            if out_bytes:
                try:
                    region = normalize_region(json.loads(out_bytes.decode('utf-8')))
                except Exception:
                    region = None

            if region is not None:
                self._begin_recording(region)
                return

            with self._lock:
                if self.state == 'selecting':
                    self.state = 'idle'

            if code not in (0, None, -15, 1):
                err_msg = (err_bytes or b'').decode('utf-8', errors='replace').strip()
                self._emit_state({'error': err_msg or 'Không mở được khung chọn vùng quay.'})
            else:
                self._emit_state()

        threading.Thread(target=wait_selection, daemon=True).start()
        return True

    def start_with_last_region(self, fmt: str | None = None, fps: Any = None) -> bool:
        with self._lock:
            if self._shutting_down or self.state != 'idle':
                return False
            if not self.last_region:
                return False
            self._apply_start_overrides_locked(fmt, fps)
            region = dict(self.last_region)
            self.active_fmt = self.fmt
            self.active_fps = self.fps_by_fmt[self.fmt]
        self._begin_recording(region)
        return True

    def _begin_recording(self, region: dict[str, int]) -> None:
        with self._lock:
            if self._shutting_down:
                return
            self.last_region = dict(region)
            self.active_region = dict(region)
            self.active_fmt = self.fmt
            self.active_fps = self.fps_by_fmt.get(self.fmt, FORMAT_FPS.get(self.fmt, 30))
            self.state = 'recording'
            self.started_at = time.monotonic()
            self._record_stop.clear()
            fmt = self.active_fmt
            fps = self.active_fps

        self._on_persist({'lastRecordRegion': dict(region)})

        # Khởi chạy cửa sổ viền mảnh + thanh Dừng nổi bên ngoài vùng quay
        self._start_frame_overlay(region, fmt)
        self._emit_state()

        thread = threading.Thread(
            target=self._record_worker,
            args=(dict(region), fmt, fps),
            daemon=True,
        )
        with self._lock:
            self._record_thread = thread
        thread.start()

    def _start_frame_overlay(self, region: dict[str, int], fmt: str) -> None:
        self._stop_frame_overlay()
        try:
            proc = subprocess.Popen(
                [
                    sys.executable,
                    str(RECORD_FRAME_SCRIPT),
                    '--left',
                    str(region['left']),
                    '--top',
                    str(region['top']),
                    '--width',
                    str(region['width']),
                    '--height',
                    str(region['height']),
                    '--fmt',
                    fmt,
                ],
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                creationflags=CREATE_NO_WINDOW,
            )
        except Exception:
            return

        with self._lock:
            self._frame_proc = proc

        def watch_hud_stop() -> None:
            try:
                if proc.stdout is None:
                    return
                for line in proc.stdout:
                    if b'STOP' in line:
                        self.stop()
                        break
            except Exception:
                pass

        threading.Thread(target=watch_hud_stop, daemon=True).start()

    def _stop_frame_overlay(self) -> None:
        with self._lock:
            proc = self._frame_proc
            self._frame_proc = None
        if proc is not None and proc.poll() is None:
            try:
                proc.terminate()
                proc.wait(timeout=1.5)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass

    def stop(self) -> None:
        with self._lock:
            current = self.state
            select_proc = self._select_proc
            if current == 'selecting':
                self._select_proc = None
                self.state = 'idle'

        if current == 'selecting':
            if select_proc is not None and select_proc.poll() is None:
                try:
                    select_proc.terminate()
                except Exception:
                    pass
            self._emit_state()
            return

        if current == 'recording':
            self._record_stop.set()
            self._stop_frame_overlay()

    def _record_worker(self, region: dict[str, int], fmt: str, fps: int) -> None:
        enable_dpi_awareness()
        fps = self._sanitize_fps(fmt, fps)
        frame_interval = 1.0 / float(fps)
        width = region['width']
        height = region['height']
        left = region['left']
        top = region['top']

        out_dir = self.output_dir
        out_dir.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now().strftime('%Y%m%d_%H%M%S')
        final_path = out_dir / f'AoiMinato_{stamp}.{fmt}'
        capture_path = out_dir / f'.aoi_tmp_{stamp}.mp4' if fmt == 'gif' else final_path

        ffmpeg_proc: subprocess.Popen[bytes] | None = None
        frames_written = 0
        error_msg = ''
        timer_boosted = False

        try:
            # Tăng độ mịn đồng hồ Windows lên 1ms trong lúc quay để 30/60 FPS không bị lệch nhịp 15.6ms
            try:
                ctypes.windll.winmm.timeBeginPeriod(1)
                timer_boosted = True
            except Exception:
                timer_boosted = False

            ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
            cmd = build_mp4_ffmpeg_cmd(
                ffmpeg_exe,
                width,
                height,
                fps,
                capture_path,
                crf=18 if fmt == 'gif' else 20,
            )
            ffmpeg_proc = subprocess.Popen(
                cmd,
                stdin=subprocess.PIPE,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
                creationflags=CREATE_NO_WINDOW,
            )

            monitor = {'left': left, 'top': top, 'width': width, 'height': height}
            t0 = time.perf_counter()
            last_raw: bytes | bytearray | None = None
            consecutive_grab_errors = 0

            with mss.MSS() as sct:
                while not self._record_stop.is_set() and not self._shutting_down:
                    try:
                        shot = sct.grab(monitor)
                        raw_frame: bytes | bytearray = shot.bgra
                        cursor = get_cursor_pos()
                        if cursor is not None:
                            raw_frame = overlay_cursor_bgra(
                                raw_frame,
                                width,
                                height,
                                cursor[0] - left,
                                cursor[1] - top,
                            )
                        last_raw = raw_frame
                        consecutive_grab_errors = 0
                    except Exception as grab_err:
                        consecutive_grab_errors += 1
                        if last_raw is None:
                            if consecutive_grab_errors >= 15:
                                error_msg = f'Không chụp được vùng màn hình: {grab_err}'
                                break
                            self._record_stop.wait(0.05)
                            continue
                        raw_frame = last_raw

                    elapsed = time.perf_counter() - t0
                    expected_frames = max(frames_written + 1, int(elapsed * fps) + 1)
                    # Giới hạn số khung bù mỗi nhịp để tránh dồn đột ngột nếu hệ thống khựng nhẹ
                    repeat = min(expected_frames - frames_written, fps)
                    try:
                        assert ffmpeg_proc.stdin is not None
                        for _ in range(repeat):
                            ffmpeg_proc.stdin.write(raw_frame)
                            frames_written += 1
                    except (BrokenPipeError, OSError):
                        error_msg = 'Bộ nén video bị ngắt đột ngột.'
                        break

                    next_t = t0 + frames_written * frame_interval
                    sleep_s = next_t - time.perf_counter()
                    if sleep_s > 0.001:
                        self._record_stop.wait(sleep_s)

            # Đóng stdin để ffmpeg chốt moov atom chuẩn cho MP4
            err_tail = b''
            if ffmpeg_proc is not None:
                try:
                    if ffmpeg_proc.stdin:
                        ffmpeg_proc.stdin.close()
                except Exception:
                    pass
                try:
                    _, err_tail = ffmpeg_proc.communicate(timeout=30)
                except subprocess.TimeoutExpired:
                    ffmpeg_proc.kill()
                    _, err_tail = ffmpeg_proc.communicate()

                if not error_msg and ffmpeg_proc.returncode not in (0, None):
                    detail = (err_tail or b'').decode('utf-8', errors='replace').strip()
                    error_msg = detail or 'Lỗi nén video MP4.'

            if not error_msg and frames_written == 0:
                error_msg = 'Không ghi được khung hình nào.'

            if not error_msg and fmt == 'gif':
                with self._lock:
                    self.state = 'processing'
                self._stop_frame_overlay()
                self._emit_state()
                convert_mp4_to_gif(ffmpeg_exe, capture_path, final_path, fps=fps)

        except Exception as exc:
            error_msg = str(exc) or 'Lỗi quay màn hình.'
        finally:
            if timer_boosted:
                try:
                    ctypes.windll.winmm.timeEndPeriod(1)
                except Exception:
                    pass
            self._stop_frame_overlay()
            if fmt == 'gif' and capture_path.exists():
                try:
                    capture_path.unlink()
                except Exception:
                    pass
            if error_msg and final_path.exists():
                try:
                    final_path.unlink()
                except Exception:
                    pass

        saved_meta: dict[str, Any] | None = None
        if not error_msg and final_path.is_file():
            saved_meta = self.build_file_meta(final_path)

        with self._lock:
            self.state = 'idle'
            self.active_region = None
            self.started_at = 0.0
            if saved_meta:
                self.last_file = saved_meta

        if self._shutting_down:
            return

        if saved_meta:
            self._on_event({
                'type': 'RECORD_SAVED',
                'file': saved_meta,
                'status': self.get_status(),
                'files': self.list_recordings(),
            })
        else:
            self._emit_state({'error': error_msg or 'Đã hủy quay.'})

    def build_file_meta(
        self,
        file_path: Path,
        *,
        key: str | None = None,
        is_external: bool = False,
    ) -> dict[str, Any]:
        stat = file_path.stat()
        return {
            'name': key or file_path.name,
            'displayName': file_path.name,
            'path': str(file_path),
            'fmt': file_path.suffix.lstrip('.').lower(),
            'sizeBytes': int(stat.st_size),
            'mtime': float(stat.st_mtime),
            'isExternal': is_external,
        }

    def register_external_file(self, path_str: str) -> dict[str, Any]:
        """Đăng ký an toàn 1 file .mp4 / .gif người dùng chọn qua hộp thoại Windows (allowlist trong RAM)."""
        target = Path(path_str).expanduser().resolve()
        if not target.is_file() or target.suffix.lower() not in ('.mp4', '.gif'):
            raise ValueError('Chỉ hỗ trợ file định dạng .mp4 hoặc .gif.')

        base = self.output_dir.resolve()
        if target.parent == base:
            return self.build_file_meta(target)

        digest = hashlib.sha1(str(target).lower().encode('utf-8')).hexdigest()[:8]
        key = f'ext_{digest}_{target.name}'
        with self._lock:
            # Dọn key cũ không còn tồn tại trên ổ cứng
            stale = [k for k, p in self._external_files.items() if not p.is_file()]
            for k in stale:
                del self._external_files[k]
            self._external_files[key] = target
        return self.build_file_meta(target, key=key, is_external=True)

    def register_or_build_meta(self, target: Path) -> dict[str, Any]:
        resolved = target.resolve()
        base = self.output_dir.resolve()
        with self._lock:
            stale = [k for k, p in self._external_files.items() if not p.is_file()]
            for k in stale:
                del self._external_files[k]
        if resolved.parent == base:
            return self.build_file_meta(resolved)
        return self.register_external_file(str(resolved))

    def list_recordings(self, limit: int = 12) -> list[dict[str, Any]]:
        entries: list[tuple[float, dict[str, Any]]] = []
        seen_paths: set[str] = set()

        out_dir = self.output_dir
        if out_dir.is_dir():
            try:
                for p in out_dir.iterdir():
                    if not p.is_file() or p.name.startswith('.'):
                        continue
                    if p.suffix.lower() not in ('.mp4', '.gif'):
                        continue
                    try:
                        meta = self.build_file_meta(p)
                        entries.append((meta['mtime'], meta))
                        seen_paths.add(str(p.resolve()).lower())
                    except OSError:
                        continue
            except OSError:
                pass

        with self._lock:
            ext_items = list(self._external_files.items())
        for key, p in ext_items:
            if not p.is_file():
                with self._lock:
                    self._external_files.pop(key, None)
                continue
            low = str(p.resolve()).lower()
            if low in seen_paths:
                continue
            try:
                meta = self.build_file_meta(p, key=key, is_external=True)
                entries.append((meta['mtime'], meta))
                seen_paths.add(low)
            except OSError:
                continue

        entries.sort(key=lambda item: item[0], reverse=True)
        return [meta for _, meta in entries[:limit]]

    def resolve_safe_file(self, filename: str) -> Path | None:
        name = str(filename or '').strip()
        if not name or '/' in name or '\\' in name or '..' in name or name.startswith('.'):
            return None
        with self._lock:
            ext_target = self._external_files.get(name)
        if ext_target is not None:
            if ext_target.is_file() and ext_target.suffix.lower() in ('.mp4', '.gif'):
                return ext_target
            with self._lock:
                self._external_files.pop(name, None)
            return None
        base = self.output_dir.resolve()
        target = (base / name).resolve()
        if target.parent != base or not target.is_file():
            return None
        if target.suffix.lower() not in ('.mp4', '.gif'):
            return None
        return target

    def open_output_dir(self) -> None:
        self.output_dir.mkdir(parents=True, exist_ok=True)
        os.startfile(str(self.output_dir))

    def open_file(self, filename: str) -> bool:
        target = self.resolve_safe_file(filename)
        if target is None:
            return False
        os.startfile(str(target))
        return True

    def reveal_file(self, filename: str) -> bool:
        target = self.resolve_safe_file(filename)
        if target is None:
            return False
        subprocess.Popen(['explorer', '/select,', str(target)])
        return True

    def delete_file(self, filename: str) -> bool:
        target = self.resolve_safe_file(filename)
        if target is None:
            return False
        target.unlink()
        with self._lock:
            self._external_files.pop(filename, None)
            if self.last_file and self.last_file.get('name') == filename:
                self.last_file = None
        return True

    def shutdown(self) -> None:
        self._shutting_down = True
        self._record_stop.set()
        self._stop_frame_overlay()
        with self._lock:
            select_proc = self._select_proc
            self._select_proc = None
            thread = self._record_thread
        if select_proc is not None and select_proc.poll() is None:
            try:
                select_proc.terminate()
            except Exception:
                pass
        if thread is not None and thread.is_alive():
            thread.join(timeout=4.0)
