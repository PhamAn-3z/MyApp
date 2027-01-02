"""Lõi AI nội suy khung hình cục bộ (RIFE — rife-ncnn-vulkan) cho Aoi Minato Desktop (Windows).

Chạy 100% offline trên GPU (Vulkan — tự ưu tiên card rời NVIDIA RTX nếu có):
- Tự tải bản chính chủ nihui/rife-ncnn-vulkan vào %APPDATA%\\AoiMinatoTranslator\\ai\\rife-ncnn-vulkan
  (chỉ giữ file chạy + các model hữu ích, xóa ngay file .zip sau khi giải nén)
- Hỗ trợ tùy chỉnh chuyên sâu:
  + Hệ số nhân x2 / x3 / x4 (tự tính FPS đầu ra chuẩn khi kết hợp tua chậm 0.25x / 0.5x)
  + Chọn Model (rife-v4.6, rife-anime, rife-v4, rife-UHD + tự nhận mọi thư mục model đặt thêm)
  + Bỏ khung lặp trước khi nội suy (Dedupe giữ nguyên các đoạn đứng yên dài để không lệch nhịp)
  + Chống nhòe chuyển cảnh gắt (Scene-Cut Protection)
  + Chế độ nét nâng cao UHD (-u) và Spatial TTA (-x)
  + Giữ âm thanh gốc (kèm chỉnh tốc độ atempo khi xuất MP4)
  + Chọn GPU cụ thể (RTX 4050 / iGPU / CPU), báo tiến độ % trực tiếp và hỗ trợ Hủy tức thì
"""

from __future__ import annotations

import os
import re
import shutil
import statistics
import subprocess
import tempfile
import threading
import time
import urllib.request
import zipfile
from pathlib import Path
from typing import Any, Callable

import imageio_ffmpeg
from PIL import Image

import video_editor

CREATE_NO_WINDOW = getattr(subprocess, 'CREATE_NO_WINDOW', 0x08000000)
APPDATA_DIR = Path(os.environ.get('APPDATA', str(Path.home()))) / 'AoiMinatoTranslator'
AI_ROOT_DIR = APPDATA_DIR / 'ai' / 'rife-ncnn-vulkan'
RIFE_EXE_NAME = 'rife-ncnn-vulkan.exe'

RIFE_RELEASE_TAG = '20221029'
RIFE_RELEASE_URL = (
    'https://github.com/nihui/rife-ncnn-vulkan/releases/download/'
    f'{RIFE_RELEASE_TAG}/rife-ncnn-vulkan-{RIFE_RELEASE_TAG}-windows.zip'
)

CURATED_MODELS = ('rife-v4.6', 'rife-anime', 'rife-v4', 'rife-UHD')
MODEL_META: dict[str, dict[str, Any]] = {
    'rife-v4.6': {'label': 'RIFE v4.6 (Đa dụng · nhanh)', 'multiFactor': True},
    'rife-anime': {'label': 'RIFE Anime (Hoạt hình 2D · UI)', 'multiFactor': False},
    'rife-v4': {'label': 'RIFE v4 (Cân bằng)', 'multiFactor': True},
    'rife-UHD': {'label': 'RIFE UHD (Chuyển động lớn)', 'multiFactor': False},
}

SCENE_CUT_RMSE = 44.0
ALLOWED_FACTORS = (2, 3, 4)
_RE_GPU_LINE = re.compile(r'\[(\d+)\s+([^\]]+)\]')
_RE_AUDIO_STREAM = re.compile(r'Stream\s+#\d+:\d+.*?Audio:')


class CancelledError(RuntimeError):
    """Báo hiệu người dùng đã chủ động bấm Hủy tác vụ AI."""


def _is_multi_factor_model(model_name: str) -> bool:
    low = model_name.lower()
    if model_name in MODEL_META:
        return bool(MODEL_META[model_name]['multiFactor'])
    return 'v4' in low


def _probe_has_audio(file_path: Path) -> bool:
    if file_path.suffix.lower() == '.gif':
        return False
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    res = subprocess.run(
        [ffmpeg_exe, '-hide_banner', '-i', str(file_path)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        creationflags=CREATE_NO_WINDOW,
        timeout=15,
    )
    stderr_text = (res.stderr or b'').decode('utf-8', errors='replace')
    return bool(_RE_AUDIO_STREAM.search(stderr_text))


def _build_atempo_filter(speed: float) -> str:
    """Chuỗi bộ lọc atempo hợp lệ của ffmpeg (mỗi mắt xích trong khoảng [0.5 .. 2.0])."""
    parts: list[str] = []
    rem = float(speed)
    while rem < 0.5 - 1e-6:
        parts.append('atempo=0.5')
        rem /= 0.5
    while rem > 2.0 + 1e-6:
        parts.append('atempo=2.0')
        rem /= 2.0
    parts.append(f'atempo={rem:.4f}')
    return ','.join(parts)


class AiInterpolator:
    """Quản lý cài đặt, dò GPU Vulkan và điều phối tác vụ nội suy AI RIFE."""

    def __init__(self, *, on_event: Callable[[dict[str, Any]], None]) -> None:
        self._on_event = on_event
        self._lock = threading.RLock()
        self._gpu_cache: list[dict[str, Any]] | None = None

        self._downloading: bool = False
        self._download_pct: int = 0
        self._download_stage: str = ''
        self._download_error: str = ''
        self._download_cancel = threading.Event()

        self._job_running: bool = False
        self._job_pct: int = 0
        self._job_stage: str = ''
        self._job_cancel = threading.Event()
        self._active_proc: subprocess.Popen[bytes] | None = None

    def get_exe_path(self) -> Path:
        return AI_ROOT_DIR / RIFE_EXE_NAME

    def is_installed(self) -> bool:
        exe = self.get_exe_path()
        return exe.is_file() and len(self.list_models()) > 0

    def list_models(self) -> list[dict[str, Any]]:
        if not AI_ROOT_DIR.is_dir():
            return []
        found: list[str] = []
        for p in sorted(AI_ROOT_DIR.iterdir()):
            if not p.is_dir():
                continue
            if (p / 'flownet.bin').is_file() or any(p.glob('*.bin')):
                found.append(p.name)

        # Sắp xếp model chuẩn lên đầu theo thứ tự ưu tiên, các model người dùng thả thêm ở ngay sau
        order_map = {name: i for i, name in enumerate(CURATED_MODELS)}
        found.sort(key=lambda n: (0, order_map[n]) if n in order_map else (1, n.lower()))
        items: list[dict[str, Any]] = []
        for name in found:
            meta = MODEL_META.get(name)
            items.append({
                'id': name,
                'label': meta['label'] if meta else f'{name} (Tùy chỉnh)',
                'multiFactor': _is_multi_factor_model(name),
            })
        return items

    def _detect_vulkan_gpus(self) -> list[dict[str, Any]]:
        with self._lock:
            if self._gpu_cache is not None:
                return list(self._gpu_cache)

        exe = self.get_exe_path()
        models = self.list_models()
        if not exe.is_file() or not models:
            return []

        detected: list[dict[str, Any]] = []
        seen_ids: set[int] = set()
        try:
            with tempfile.TemporaryDirectory(prefix='aoi_gpu_probe_') as td:
                td_path = Path(td)
                p0 = td_path / 'a.png'
                p1 = td_path / 'b.png'
                po = td_path / 'o.png'
                im = Image.new('RGB', (32, 32), (16, 16, 16))
                im.save(p0)
                im.save(p1)
                im.close()
                res = subprocess.run(
                    [str(exe), '-0', str(p0), '-1', str(p1), '-o', str(po), '-m', str(AI_ROOT_DIR / models[0]['id'])],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    creationflags=CREATE_NO_WINDOW,
                    timeout=20,
                )
                text = (res.stdout or b'').decode('utf-8', errors='replace') + '\n' + (res.stderr or b'').decode('utf-8', errors='replace')
                for m in _RE_GPU_LINE.finditer(text):
                    gid = int(m.group(1))
                    gname = m.group(2).strip()
                    if gid in seen_ids or not gname:
                        continue
                    seen_ids.add(gid)
                    low = gname.lower()
                    is_discrete = any(k in low for k in ('nvidia', 'geforce', 'rtx', 'gtx', 'radeon rx', 'arc '))
                    detected.append({'id': gid, 'name': gname, 'discrete': is_discrete})
        except Exception:
            detected = []

        # Thêm lựa chọn CPU (-1) làm phương án dự phòng
        detected.append({'id': -1, 'name': 'CPU (chậm · dự phòng)', 'discrete': False})
        with self._lock:
            self._gpu_cache = detected
        return list(detected)

    def _pick_default_gpu(self, gpus: list[dict[str, Any]]) -> int:
        for g in gpus:
            if g.get('discrete'):
                return int(g['id'])
        for g in gpus:
            if int(g['id']) >= 0:
                return int(g['id'])
        return -1

    def get_status(self, *, probe_gpus: bool = True) -> dict[str, Any]:
        installed = self.is_installed()
        models = self.list_models() if installed else []
        gpus = self._detect_vulkan_gpus() if (installed and probe_gpus) else []
        with self._lock:
            return {
                'installed': installed,
                'modelsDir': str(AI_ROOT_DIR),
                'models': models,
                'defaultModel': models[0]['id'] if models else 'rife-v4.6',
                'gpus': gpus,
                'defaultGpuId': self._pick_default_gpu(gpus) if gpus else 0,
                'downloading': self._downloading,
                'downloadPct': self._download_pct,
                'downloadStage': self._download_stage,
                'downloadError': self._download_error,
                'running': self._job_running,
                'jobPct': self._job_pct,
                'jobStage': self._job_stage,
            }

    def open_models_dir(self) -> None:
        AI_ROOT_DIR.mkdir(parents=True, exist_ok=True)
        os.startfile(str(AI_ROOT_DIR))

    def _emit_status(self, event_type: str = 'AI_STATUS') -> None:
        self._on_event({
            'type': event_type,
            'ai': self.get_status(probe_gpus=False),
        })

    def start_download(self) -> bool:
        """Tải bản phát hành chính chủ nihui/rife-ncnn-vulkan trong luồng nền và báo tiến độ qua SSE."""
        with self._lock:
            if self._downloading or self._job_running:
                return False
            self._downloading = True
            self._download_pct = 0
            self._download_stage = 'Đang kết nối GitHub...'
            self._download_error = ''
            self._download_cancel.clear()

        self._emit_status('AI_DOWNLOAD')
        threading.Thread(target=self._download_worker, daemon=True).start()
        return True

    def cancel_download(self) -> None:
        self._download_cancel.set()

    def _download_worker(self) -> None:
        AI_ROOT_DIR.mkdir(parents=True, exist_ok=True)
        zip_part = AI_ROOT_DIR.parent / f'rife_{RIFE_RELEASE_TAG}.zip.part'
        error_msg = ''

        try:
            req = urllib.request.Request(
                RIFE_RELEASE_URL,
                headers={'User-Agent': 'AoiMinatoDesktop/1.0'},
            )
            with urllib.request.urlopen(req, timeout=60) as resp:
                total_bytes = int(resp.headers.get('Content-Length') or 0)
                downloaded = 0
                last_emit = 0.0
                with zip_part.open('wb') as fh:
                    while True:
                        if self._download_cancel.is_set():
                            raise CancelledError('Đã hủy tải lõi AI.')
                        chunk = resp.read(256 * 1024)
                        if not chunk:
                            break
                        fh.write(chunk)
                        downloaded += len(chunk)
                        now = time.monotonic()
                        if now - last_emit >= 0.25:
                            last_emit = now
                            pct = int(min(92, round((downloaded / float(total_bytes)) * 92))) if total_bytes > 0 else 10
                            mb_done = downloaded / (1024 * 1024)
                            mb_tot = total_bytes / (1024 * 1024) if total_bytes > 0 else 0
                            stage = (
                                f'Đang tải RIFE {mb_done:.0f}/{mb_tot:.0f} MB ({pct}%)'
                                if mb_tot > 0
                                else f'Đang tải RIFE {mb_done:.0f} MB...'
                            )
                            with self._lock:
                                self._download_pct = pct
                                self._download_stage = stage
                            self._emit_status('AI_DOWNLOAD')

            with self._lock:
                self._download_pct = 94
                self._download_stage = 'Đang giải nén file chạy & model AI...'
            self._emit_status('AI_DOWNLOAD')

            wanted_models = set(CURATED_MODELS)
            extracted_exe = False
            with zipfile.ZipFile(zip_part, 'r') as zf:
                for info in zf.infolist():
                    if self._download_cancel.is_set():
                        raise CancelledError('Đã hủy cài đặt lõi AI.')
                    if info.is_dir():
                        continue
                    parts = Path(info.filename).parts
                    # Bỏ thư mục gốc bên trong file zip (vd rife-ncnn-vulkan-20221029-windows/...)
                    rel_parts = parts[1:] if len(parts) > 1 else parts
                    if not rel_parts:
                        continue
                    top_name = rel_parts[0]
                    is_bin_file = len(rel_parts) == 1 and top_name.lower().endswith(('.exe', '.dll'))
                    is_wanted_model = len(rel_parts) >= 2 and top_name in wanted_models
                    if not (is_bin_file or is_wanted_model):
                        continue
                    dest = (AI_ROOT_DIR / Path(*rel_parts)).resolve()
                    if not str(dest).startswith(str(AI_ROOT_DIR.resolve())):
                        continue
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    with zf.open(info, 'r') as src_fh, dest.open('wb') as dst_fh:
                        shutil.copyfileobj(src_fh, dst_fh)
                    if dest.name.lower() == RIFE_EXE_NAME:
                        extracted_exe = True

            if not extracted_exe or not self.is_installed():
                raise RuntimeError('Gói tải về thiếu file chạy RIFE hoặc model.')

            with self._lock:
                self._gpu_cache = None
                self._download_pct = 100
                self._download_stage = 'Sẵn sàng!'
            # Dò sẵn GPU Vulkan để UI nhận ngay RTX 4050
            self._detect_vulkan_gpus()
        except CancelledError as err:
            error_msg = str(err)
        except Exception as err:
            error_msg = f'Không tải được lõi AI: {err}'
        finally:
            if zip_part.exists():
                try:
                    zip_part.unlink()
                except OSError:
                    pass
            with self._lock:
                self._downloading = False
                self._download_error = error_msg
                if error_msg:
                    self._download_stage = ''
            self._on_event({'type': 'AI_DOWNLOAD_DONE', 'ai': self.get_status(probe_gpus=True), 'error': error_msg})

    def cancel_job(self) -> None:
        self._job_cancel.set()
        with self._lock:
            proc = self._active_proc
        if proc is not None and proc.poll() is None:
            try:
                proc.terminate()
            except Exception:
                pass

    def _update_job(self, pct: int, stage: str) -> None:
        clamped = max(0, min(100, int(pct)))
        with self._lock:
            self._job_pct = clamped
            self._job_stage = stage
        self._emit_status('AI_JOB_PROGRESS')

    def _run_cancellable_cmd(
        self,
        cmd: list[str],
        *,
        timeout: int = 300,
        poll_dir: Path | None = None,
        expected_files: int = 0,
        pct_start: int = 0,
        pct_end: int = 0,
        stage_prefix: str = '',
    ) -> None:
        if self._job_cancel.is_set():
            raise CancelledError('Đã hủy xuất AI.')

        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            creationflags=CREATE_NO_WINDOW,
        )
        with self._lock:
            self._active_proc = proc

        deadline = time.monotonic() + timeout
        last_poll = 0.0
        try:
            while proc.poll() is None:
                if self._job_cancel.is_set():
                    proc.terminate()
                    try:
                        proc.wait(timeout=3)
                    except subprocess.TimeoutExpired:
                        proc.kill()
                    raise CancelledError('Đã hủy tác vụ AI.')
                now = time.monotonic()
                if now > deadline:
                    proc.kill()
                    raise RuntimeError('Tác vụ AI chạy quá thời gian chờ.')
                if poll_dir is not None and expected_files > 0 and now - last_poll >= 0.3:
                    last_poll = now
                    try:
                        done = sum(1 for _ in poll_dir.iterdir())
                    except OSError:
                        done = 0
                    frac = min(1.0, done / float(expected_files))
                    pct = int(round(pct_start + frac * (pct_end - pct_start)))
                    self._update_job(pct, f'{stage_prefix} ({min(done, expected_files)}/{expected_files} khung)')
                time.sleep(0.1)

            err_bytes = proc.stderr.read() if proc.stderr else b''
            if proc.returncode != 0:
                if self._job_cancel.is_set():
                    raise CancelledError('Đã hủy tác vụ AI.')
                err_text = err_bytes.decode('utf-8', errors='replace').strip()
                raise RuntimeError(err_text or 'Lỗi chạy tiến trình AI.')
        finally:
            with self._lock:
                if self._active_proc is proc:
                    self._active_proc = None

    def _run_rife_batch(
        self,
        in_dir: Path,
        out_dir: Path,
        *,
        in_count: int,
        target_count: int,
        model_id: str,
        gpu_id: int,
        uhd: bool,
        tta: bool,
        pct_start: int,
        pct_end: int,
    ) -> list[Path]:
        """Chạy rife-ncnn-vulkan trên cả thư mục 1 lần nạp model duy nhất (siêu nhanh trên GPU)."""
        exe = self.get_exe_path()
        model_dir = AI_ROOT_DIR / model_id
        if not model_dir.is_dir():
            raise ValueError(f'Không tìm thấy model AI "{model_id}".')

        out_dir.mkdir(parents=True, exist_ok=True)
        supports_multi = _is_multi_factor_model(model_id)

        def build_cmd(src_d: Path, dst_d: Path, n_out: int | None) -> list[str]:
            cmd = [
                str(exe),
                '-i', str(src_d),
                '-o', str(dst_d),
                '-m', str(model_dir),
                '-g', str(int(gpu_id)),
                '-j', '2:2:2',
                '-f', '%08d.png',
            ]
            if n_out is not None:
                cmd.extend(['-n', str(int(n_out))])
            if uhd:
                cmd.append('-u')
            if tta:
                cmd.append('-x')
            return cmd

        if supports_multi:
            cmd = build_cmd(in_dir, out_dir, target_count)
            self._run_cancellable_cmd(
                cmd,
                timeout=600,
                poll_dir=out_dir,
                expected_files=target_count,
                pct_start=pct_start,
                pct_end=pct_end,
                stage_prefix=f'AI {model_id}',
            )
            return sorted(out_dir.glob('*.png'))

        # Với model cổ điển chỉ hỗ trợ x2 mỗi lượt (VD rife-anime / rife-UHD): chạy 1 hoặc 2 lượt x2
        passes = 1 if target_count <= in_count * 2 else 2
        cur_in = in_dir
        cur_count = in_count
        for p_idx in range(passes):
            step_out = out_dir if p_idx == passes - 1 else out_dir.parent / f'{out_dir.name}_p{p_idx}'
            step_out.mkdir(parents=True, exist_ok=True)
            step_pct0 = pct_start + int((pct_end - pct_start) * (p_idx / float(passes)))
            step_pct1 = pct_start + int((pct_end - pct_start) * ((p_idx + 1) / float(passes)))
            cmd = build_cmd(cur_in, step_out, None)
            self._run_cancellable_cmd(
                cmd,
                timeout=600,
                poll_dir=step_out,
                expected_files=cur_count * 2,
                pct_start=step_pct0,
                pct_end=step_pct1,
                stage_prefix=f'AI {model_id} (lượt {p_idx + 1}/{passes})',
            )
            cur_in = step_out
            cur_count *= 2

        raw_files = sorted(out_dir.glob('*.png'))
        # Nếu cần hệ số x3 từ kết quả x4 (model không hỗ trợ -n): lấy mẫu đều đúng target_count khung
        if len(raw_files) > target_count and target_count > 1:
            picked = [
                raw_files[min(len(raw_files) - 1, int(round(i * (len(raw_files) - 1) / float(target_count - 1))))]
                for i in range(target_count)
            ]
            return picked
        return raw_files

    def interpolate_media(
        self,
        source_path: Path,
        *,
        start_sec: float = 0.0,
        end_sec: float | None = None,
        start_frame: int | None = None,
        end_frame: int | None = None,
        speed: float = 1.0,
        crop: dict[str, Any] | None = None,
        output_fmt: str | None = None,
        overwrite: bool = False,
        factor: int = 2,
        model_id: str | None = None,
        dedupe: bool = True,
        scene_detect: bool = True,
        uhd: bool = False,
        tta: bool = False,
        keep_audio: bool = True,
        gpu_id: int | None = None,
    ) -> Path:
        """Trích khung -> (tùy chọn bỏ khung lặp) -> chạy AI RIFE GPU -> chống nhòe chuyển cảnh -> xuất MP4/GIF."""
        if not self.is_installed():
            raise ValueError('Chưa tải lõi AI RIFE. Bấm nút "Tải lõi AI" trong mục AI FPS trước.')
        if not source_path.is_file():
            raise FileNotFoundError('File nguồn không tồn tại.')

        fac = int(factor)
        if fac not in ALLOWED_FACTORS:
            raise ValueError('Hệ số AI chỉ hỗ trợ ×2, ×3 hoặc ×4.')

        spd = float(speed)
        if spd < 0.25 or spd > 4.0:
            raise ValueError('Tốc độ phát không hợp lệ (0.25x – 4x).')

        meta = video_editor.probe_media(source_path)
        src_w, src_h = int(meta['width']), int(meta['height'])
        src_fmt = str(meta['fmt']).lower()
        duration = float(meta['duration'])
        fmt = str(output_fmt or src_fmt).strip().lower()
        if fmt not in video_editor.ALLOWED_FORMATS:
            raise ValueError('Định dạng xuất chỉ hỗ trợ MP4 hoặc GIF.')

        models = self.list_models()
        chosen_model = model_id if (model_id and any(m['id'] == model_id for m in models)) else models[0]['id']
        gpus = self._detect_vulkan_gpus()
        chosen_gpu = self._pick_default_gpu(gpus) if gpu_id is None else int(gpu_id)

        with self._lock:
            if self._job_running or self._downloading:
                raise RuntimeError('Đang có tác vụ AI khác chạy.')
            self._job_running = True
            self._job_pct = 1
            self._job_stage = 'Chuẩn bị tách khung hình...'
            self._job_cancel.clear()

        crop_box = video_editor.normalize_crop_pixels(crop, src_w, src_h)
        stamp = int(time.time() * 1000)
        tmp_out = source_path.with_name(f'.aoi_ai_tmp_{stamp}.{fmt}')
        ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()

        try:
            self._emit_status('AI_JOB_PROGRESS')
            with tempfile.TemporaryDirectory(prefix='aoi_rife_job_') as td:
                work = Path(td)
                src_dir = work / 'src'
                src_dir.mkdir()

                # Bước 1: Tách toàn bộ khung trong đoạn Trim + Crop thành PNG chuẩn
                self._update_job(5, 'Đang tách khung hình nguồn...')
                if src_fmt == 'gif':
                    s_idx, e_idx = video_editor._resolve_gif_frame_range(
                        meta,
                        start_sec=start_sec,
                        end_sec=end_sec,
                        start_frame=start_frame,
                        end_frame=end_frame,
                    )
                    frame_durs: list[float] = []
                    with Image.open(source_path) as im:
                        out_i = 0
                        for idx in range(s_idx, e_idx + 1):
                            if self._job_cancel.is_set():
                                raise CancelledError('Đã hủy tác vụ AI.')
                            im.seek(idx)
                            dur_ms = max(20, int(im.info.get('duration', 67) or 67))
                            frame_durs.append(dur_ms / 1000.0)
                            rgb = im.convert('RGB')
                            if crop_box is not None:
                                cx, cy, cw, ch = crop_box
                                cropped = rgb.crop((cx, cy, cx + cw, cy + ch))
                                rgb.close()
                                rgb = cropped
                            # Đảm bảo kích thước chẵn 2px cho H.264 & RIFE
                            ew = max(2, (rgb.width // 2) * 2)
                            eh = max(2, (rgb.height // 2) * 2)
                            if (ew, eh) != rgb.size:
                                cropped2 = rgb.crop((0, 0, ew, eh))
                                rgb.close()
                                rgb = cropped2
                            rgb.save(src_dir / f'{out_i:08d}.png', compress_level=1)
                            rgb.close()
                            out_i += 1
                    window_dur = max(0.05, sum(frame_durs))
                    src_fps = max(1.0, len(frame_durs) / window_dur)
                    trim_start = float((meta.get('frameTimes') or [0.0])[s_idx])
                    has_audio = False
                else:
                    start = max(0.0, min(float(start_sec), max(0.0, duration - video_editor.MIN_CLIP_DURATION)))
                    end = duration if end_sec is None else max(start + video_editor.MIN_CLIP_DURATION, min(float(end_sec), duration))
                    window_dur = max(video_editor.MIN_CLIP_DURATION, end - start)
                    trim_start = start
                    src_fps = max(1.0, min(120.0, float(meta.get('fps', 30.0))))
                    vf_parts: list[str] = []
                    if start > 0.01 or (duration - end) > 0.01:
                        vf_parts.append(f'trim=start={start:.4f}:end={end:.4f}')
                        vf_parts.append('setpts=PTS-STARTPTS')
                    if crop_box is not None:
                        cx, cy, cw, ch = crop_box
                        vf_parts.append(f'crop={cw}:{ch}:{cx}:{cy}')
                    vf_parts.append('scale=trunc(iw/2)*2:trunc(ih/2)*2')
                    extract_cmd = [
                        ffmpeg_exe,
                        '-y', '-hide_banner', '-loglevel', 'error',
                        '-i', str(source_path),
                        '-an',
                        '-vf', ','.join(vf_parts),
                        '-compression_level', '1',
                        str(src_dir / '%08d.png'),
                    ]
                    self._run_cancellable_cmd(
                        extract_cmd,
                        timeout=180,
                        poll_dir=src_dir,
                        expected_files=max(2, int(round(window_dur * src_fps))),
                        pct_start=5,
                        pct_end=18,
                        stage_prefix='Đang tách khung',
                    )
                    has_audio = bool(keep_audio and fmt == 'mp4' and _probe_has_audio(source_path))

                src_files = sorted(src_dir.glob('*.png'))
                n_src = len(src_files)
                if n_src < 2:
                    raise ValueError('Đoạn video cần ít nhất 2 khung hình để AI nội suy.')

                # Bước 2: Phân tích nhanh 64x64 để phục vụ Dedupe (bỏ khung lặp) & Scene-Cut (chống nhòe chuyển cảnh)
                self._update_job(20, 'Đang phân tích chuyển động & chuyển cảnh...')
                thumbs: list[Image.Image] = []
                try:
                    for p in src_files:
                        with Image.open(p) as im:
                            thumbs.append(
                                im.convert('L').resize(
                                    (video_editor.LOOP_THUMB_SIZE, video_editor.LOOP_THUMB_SIZE),
                                    Image.Resampling.BILINEAR,
                                )
                            )

                    adj_rmse = [video_editor._frame_rmse(thumbs[i], thumbs[i + 1]) for i in range(n_src - 1)]
                    kept_indices = list(range(n_src))
                    use_dedupe = False
                    if dedupe and n_src >= 4:
                        cand_kept, _thr, is_static = video_editor._select_unique_frames(
                            thumbs, is_gif=(src_fmt == 'gif')
                        )
                        dup_ratio = (n_src - len(cand_kept)) / float(n_src)
                        if not is_static and len(cand_kept) >= 2 and dup_ratio >= 0.15:
                            kept_indices = cand_kept
                            use_dedupe = True

                    # Phát hiện vị trí cắt cảnh gắt trên danh sách khung sẽ đưa vào AI
                    scene_cut_pairs: set[int] = set()
                    if scene_detect:
                        for j in range(len(kept_indices) - 1):
                            a_i = kept_indices[j]
                            b_i = kept_indices[j + 1]
                            if video_editor._frame_rmse(thumbs[a_i], thumbs[b_i]) >= SCENE_CUT_RMSE:
                                scene_cut_pairs.add(j)
                finally:
                    for t in thumbs:
                        try:
                            t.close()
                        except Exception:
                            pass

                # Bước 3: Chạy AI RIFE (tách đoạn đứng yên dài nếu bật Dedupe để giữ nguyên 100% đồng bộ thời gian)
                final_seq: list[Path] = []
                out_root = work / 'out'
                out_root.mkdir()

                if use_dedupe:
                    spans = [
                        (kept_indices[j + 1] - kept_indices[j]) if j + 1 < len(kept_indices) else (n_src - kept_indices[j])
                        for j in range(len(kept_indices))
                    ]
                    med_span = max(1.0, float(statistics.median(spans)))
                    pause_limit = max(6, int(round(med_span * 2.5)))

                    # Gom các khung liên tiếp không phải đoạn đứng yên thành từng cụm chuyển động liền mạch
                    segments: list[tuple[str, list[int], int]] = []  # ('pause'|'motion', src_indices, total_src_ticks)
                    cur_motion: list[int] = []
                    cur_ticks = 0
                    for j, k_idx in enumerate(kept_indices):
                        sp = spans[j]
                        if sp > pause_limit:
                            if cur_motion:
                                cur_motion.append(k_idx)
                                segments.append(('motion', cur_motion, cur_ticks))
                                cur_motion = []
                                cur_ticks = 0
                            segments.append(('pause', [k_idx], sp))
                        else:
                            cur_motion.append(k_idx)
                            cur_ticks += sp
                    if cur_motion:
                        segments.append(('motion', cur_motion, cur_ticks))

                    total_work_ticks = max(1, sum(t for _, _, t in segments))
                    done_ticks = 0
                    for seg_i, (kind, idx_list, seg_ticks) in enumerate(segments):
                        seg_target = max(1, seg_ticks * fac)
                        seg_pct0 = 24 + int(58 * (done_ticks / float(total_work_ticks)))
                        seg_pct1 = 24 + int(58 * ((done_ticks + seg_ticks) / float(total_work_ticks)))
                        if kind == 'pause' or len(idx_list) < 2:
                            hold_src = src_files[idx_list[0]]
                            final_seq.extend([hold_src] * seg_target)
                        else:
                            seg_in = work / f'seg_in_{seg_i}'
                            seg_out = out_root / f'seg_out_{seg_i}'
                            seg_in.mkdir()
                            for local_i, orig_idx in enumerate(idx_list):
                                shutil.copy2(src_files[orig_idx], seg_in / f'{local_i:08d}.png')
                            seg_frames = self._run_rife_batch(
                                seg_in,
                                seg_out,
                                in_count=len(idx_list),
                                target_count=seg_target,
                                model_id=chosen_model,
                                gpu_id=chosen_gpu,
                                uhd=uhd,
                                tta=tta,
                                pct_start=seg_pct0,
                                pct_end=seg_pct1,
                            )
                            # Chống nhòe tại các chuyển cảnh gắt bên trong cụm
                            if scene_detect and len(seg_frames) >= len(idx_list):
                                step_per_pair = len(seg_frames) / float(max(1, len(idx_list) - 1))
                                for local_j in range(len(idx_list) - 1):
                                    orig_a, orig_b = idx_list[local_j], idx_list[local_j + 1]
                                    # Kiểm tra lại trên cặp khung gốc liền kề trong cụm
                                    pos_in_kept = kept_indices.index(orig_a) if orig_a in kept_indices else -1
                                    if pos_in_kept in scene_cut_pairs:
                                        p0 = int(round(local_j * step_per_pair))
                                        p1 = min(len(seg_frames), int(round((local_j + 1) * step_per_pair)))
                                        mid = (p0 + p1) // 2
                                        for r_i in range(p0, mid):
                                            seg_frames[r_i] = src_files[orig_a]
                                        for r_i in range(mid, p1):
                                            seg_frames[r_i] = src_files[orig_b]
                            final_seq.extend(seg_frames)
                        done_ticks += seg_ticks
                else:
                    target_total = n_src * fac
                    rife_frames = self._run_rife_batch(
                        src_dir,
                        out_root,
                        in_count=n_src,
                        target_count=target_total,
                        model_id=chosen_model,
                        gpu_id=chosen_gpu,
                        uhd=uhd,
                        tta=tta,
                        pct_start=24,
                        pct_end=82,
                    )
                    # Thay khung trung gian tại các vị trí cắt cảnh gắt bằng khung gốc sắc nét (0 nhòe)
                    if scene_detect and scene_cut_pairs and len(rife_frames) >= n_src:
                        step_per_pair = len(rife_frames) / float(n_src)
                        for cut_i in scene_cut_pairs:
                            p0 = int(round(cut_i * step_per_pair))
                            p1 = min(len(rife_frames), int(round((cut_i + 1) * step_per_pair)))
                            mid = (p0 + p1) // 2
                            for r_i in range(p0, mid):
                                rife_frames[r_i] = src_files[cut_i]
                            for r_i in range(mid, p1):
                                rife_frames[r_i] = src_files[min(n_src - 1, cut_i + 1)]
                    final_seq = rife_frames

                if not final_seq:
                    raise RuntimeError('AI không tạo được khung hình đầu ra.')

                # Bước 4: Đóng gói thành chuỗi liên tục & nén MP4 / GIF bằng ffmpeg
                self._update_job(86, 'Đang đóng gói video đầu ra...')
                pack_dir = work / 'pack'
                pack_dir.mkdir()
                for idx, fp in enumerate(final_seq):
                    dst = pack_dir / f'{idx:08d}.png'
                    try:
                        os.link(fp, dst)
                    except OSError:
                        shutil.copy2(fp, dst)

                # Tính tốc độ khung hình đầu ra chuẩn xác theo tổng thời lượng thực + hệ số tốc độ phát
                base_out_fps = len(final_seq) / max(0.05, window_dur)
                target_out_fps = max(1.0, base_out_fps * spd)

                if fmt == 'mp4':
                    mp4_fps = min(120.0, target_out_fps)
                    cmd = [
                        ffmpeg_exe,
                        '-y', '-hide_banner', '-loglevel', 'error',
                        '-framerate', f'{mp4_fps:.4f}',
                        '-i', str(pack_dir / '%08d.png'),
                    ]
                    if has_audio:
                        cmd.extend(['-ss', f'{trim_start:.4f}', '-t', f'{window_dur:.4f}', '-i', str(source_path)])
                        cmd.extend(['-map', '0:v:0', '-map', '1:a:0?'])
                        if abs(spd - 1.0) > 0.001:
                            cmd.extend(['-af', _build_atempo_filter(spd)])
                        cmd.extend(['-c:a', 'aac', '-b:a', '192k', '-shortest'])
                    else:
                        cmd.append('-an')
                    cmd.extend([
                        '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
                        '-c:v', 'libx264',
                        '-preset', 'fast',
                        '-crf', '18',
                        '-pix_fmt', 'yuv420p',
                        '-movflags', '+faststart',
                        str(tmp_out),
                    ])
                else:
                    gif_fps = min(30.0, target_out_fps)
                    vf_gif = (
                        f'fps={gif_fps:.3f},scale=min(iw\\,{video_editor.GIF_MAX_WIDTH}):-2:flags=lanczos,'
                        'split[s0][s1];'
                        '[s0]palettegen=max_colors=256:stats_mode=diff[p];'
                        '[s1][p]paletteuse=dither=bayer:bayer_scale=3'
                    )
                    cmd = [
                        ffmpeg_exe,
                        '-y', '-hide_banner', '-loglevel', 'error',
                        '-framerate', f'{target_out_fps:.4f}',
                        '-i', str(pack_dir / '%08d.png'),
                        '-an',
                        '-vf', vf_gif,
                        '-loop', '0',
                        str(tmp_out),
                    ]

                self._run_cancellable_cmd(cmd, timeout=300)

            if not tmp_out.is_file() or tmp_out.stat().st_size == 0:
                raise RuntimeError('Không thể xuất file sau khi chạy AI.')

            self._update_job(98, 'Đang lưu file...')
            if overwrite:
                target_path = source_path.with_suffix(f'.{fmt}')
                os.replace(tmp_out, target_path)
                if target_path.resolve() != source_path.resolve() and source_path.exists():
                    try:
                        source_path.unlink()
                    except OSError:
                        pass
                return target_path

            target_path = video_editor.build_unique_edit_path(source_path, fmt)
            os.replace(tmp_out, target_path)
            return target_path
        except Exception:
            if tmp_out.exists():
                try:
                    tmp_out.unlink()
                except OSError:
                    pass
            raise
        finally:
            with self._lock:
                self._job_running = False
                self._job_pct = 0
                self._job_stage = ''
            self._emit_status('AI_JOB_DONE')
