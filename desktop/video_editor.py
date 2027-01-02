"""Bộ chỉnh sửa Video / GIF gọn nhẹ cho Aoi Minato Desktop (Windows).

Tách độc lập khỏi recorder.py (High Cohesion / Low Coupling):
- probe_media(): đọc kích thước, thời lượng, FPS và mốc thời gian từng khung hình của MP4/GIF
- extract_gif_frame_jpeg(): trích nhanh 1 khung hình GIF tại giây t hoặc chỉ số frame bằng Pillow trong RAM
- find_seamless_loop(): so sánh cửa sổ 2–3 khung liên tiếp (có xét vùng Crop) để tìm điểm khớp vòng lặp
  và dừng chính xác ở khung (B - 1) ngay trước khung trùng — đảm bảo không có khung hình nào bị lặp đôi
- detect_effective_fps(): đo FPS nội dung thực tế trong đoạn Trim + Crop bằng cách so RMSE từng cặp khung
  để loại khung hình trùng lặp do ghi ở 30/60 fps
- edit_media(): kết hợp Trim (chính xác từng khung) + Crop + Speed + Auto-FPS / bỏ khung lặp + MP4 <-> GIF,
  ghi tạm rồi os.replace nguyên tử
"""

from __future__ import annotations

import io
import os
import re
import statistics
import subprocess
import threading
import time
from pathlib import Path
from typing import Any

import imageio_ffmpeg
from PIL import Image, ImageChops, ImageStat

CREATE_NO_WINDOW = getattr(subprocess, 'CREATE_NO_WINDOW', 0x08000000)
ALLOWED_FORMATS = ('mp4', 'gif')
MIN_CLIP_DURATION = 0.1
MIN_CROP_PX = 32
GIF_MAX_WIDTH = 960
GIF_PREVIEW_MAX_WIDTH = 640
GIF_PREVIEW_CACHE_MAX_FRAMES = 300
LOOP_THUMB_SIZE = 64
MAX_LOOP_SCAN_FRAMES = 600
MAX_FPS_SCAN_FRAMES = 450
GIF_DIFF_BASE_RMS = 0.6
MP4_DIFF_BASE_RMS = 1.6
BORDER_SCAN_SAMPLES = 8
BORDER_SCAN_MAX_WIDTH = 640
BORDER_TOL_GIF = 8
BORDER_TOL_MP4 = 12
BORDER_DARK_MAX = 36
BORDER_LIGHT_MIN = 235
BORDER_CHROMA_MAX = 20

_GIF_CACHE_LOCK = threading.Lock()
_GIF_CACHE_KEY: tuple[str, int, int] | None = None
_GIF_CACHE_FRAMES: list[bytes] = []
_GIF_CACHE_DURS_MS: list[int] = []

_RE_DURATION = re.compile(r'Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)')
_RE_VIDEO_SIZE = re.compile(r'Video:.*?,\s*(\d{2,5})x(\d{2,5})(?:\s|\[|,|$)')
_RE_FPS = re.compile(r'(\d+(?:\.\d+)?)\s*fps')


def _read_gif_timeline(file_path: Path) -> tuple[int, int, list[float], list[float]]:
    """Đọc kích thước, danh sách mốc giây bắt đầu và thời lượng từng khung của GIF."""
    with Image.open(file_path) as im:
        width, height = im.size
        n_frames = max(1, int(getattr(im, 'n_frames', 1)))
        frame_times: list[float] = []
        frame_durations: list[float] = []
        acc_ms = 0
        for idx in range(n_frames):
            im.seek(idx)
            frame_times.append(round(acc_ms / 1000.0, 4))
            dur_ms = max(20, int(im.info.get('duration', 67) or 67))
            frame_durations.append(round(dur_ms / 1000.0, 4))
            acc_ms += dur_ms
        return int(width), int(height), frame_times, frame_durations


def _probe_gif_pillow(file_path: Path) -> dict[str, Any]:
    width, height, frame_times, frame_durations = _read_gif_timeline(file_path)
    n_frames = len(frame_times)
    duration = max(0.1, sum(frame_durations))
    fps = round(n_frames / duration, 2) if duration > 0 else 15.0
    return {
        'width': width,
        'height': height,
        'duration': round(duration, 3),
        'fps': max(1.0, min(60.0, fps)),
        'frameCount': n_frames,
        'frameTimes': frame_times,
        'frameDurations': frame_durations,
        'fmt': 'gif',
        'sizeBytes': int(file_path.stat().st_size),
    }


def probe_media(file_path: Path) -> dict[str, Any]:
    """Đọc thông số video/GIF (width, height, duration, fps, frameCount)."""
    suffix = file_path.suffix.lstrip('.').lower()
    if suffix == 'gif':
        try:
            return _probe_gif_pillow(file_path)
        except Exception:
            pass

    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    res = subprocess.run(
        [ffmpeg_exe, '-hide_banner', '-i', str(file_path)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        creationflags=CREATE_NO_WINDOW,
        timeout=15,
    )
    stderr_text = (res.stderr or b'').decode('utf-8', errors='replace')

    duration = 0.0
    m_dur = _RE_DURATION.search(stderr_text)
    if m_dur:
        hh, mm, ss = int(m_dur.group(1)), int(m_dur.group(2)), float(m_dur.group(3))
        duration = hh * 3600.0 + mm * 60.0 + ss

    width, height = 0, 0
    fps = 15.0 if suffix == 'gif' else 30.0
    for line in stderr_text.splitlines():
        if 'Video:' in line:
            m_size = _RE_VIDEO_SIZE.search(line)
            if m_size:
                width, height = int(m_size.group(1)), int(m_size.group(2))
            m_fps = _RE_FPS.search(line)
            if m_fps:
                fps = float(m_fps.group(1))
            break

    if width <= 0 or height <= 0:
        raise ValueError('Không đọc được kích thước video.')

    safe_dur = round(max(0.1, duration), 3)
    safe_fps = round(max(1.0, min(240.0, fps)), 2)
    return {
        'width': width,
        'height': height,
        'duration': safe_dur,
        'fps': safe_fps,
        'frameCount': max(1, int(round(safe_dur * safe_fps))),
        'fmt': suffix if suffix in ALLOWED_FORMATS else 'mp4',
        'sizeBytes': int(file_path.stat().st_size),
    }


def _encode_preview_jpeg(rgb: Image.Image) -> bytes:
    w, h = rgb.size
    if w > GIF_PREVIEW_MAX_WIDTH:
        nh = max(2, int(round(h * (GIF_PREVIEW_MAX_WIDTH / float(w)))))
        work = rgb.resize((GIF_PREVIEW_MAX_WIDTH, nh), Image.Resampling.BILINEAR)
    else:
        work = rgb
    buf = io.BytesIO()
    work.save(buf, format='JPEG', quality=82)
    if work is not rgb:
        work.close()
    return buf.getvalue()


def _get_cached_gif_preview(file_path: Path) -> tuple[list[bytes], list[int]] | None:
    """Giải mã toàn bộ GIF 1 lượt duy nhất O(N) vào RAM (tối đa 300 khung) để kéo Trim & phát thử 0ms."""
    global _GIF_CACHE_KEY, _GIF_CACHE_FRAMES, _GIF_CACHE_DURS_MS
    st = file_path.stat()
    key = (str(file_path.resolve()), int(st.st_mtime_ns), int(st.st_size))
    with _GIF_CACHE_LOCK:
        if _GIF_CACHE_KEY == key and _GIF_CACHE_FRAMES:
            return _GIF_CACHE_FRAMES, _GIF_CACHE_DURS_MS

    with Image.open(file_path) as im:
        n_frames = max(1, int(getattr(im, 'n_frames', 1)))
        if n_frames > GIF_PREVIEW_CACHE_MAX_FRAMES:
            return None
        frames_jpg: list[bytes] = []
        durs_ms: list[int] = []
        for idx in range(n_frames):
            im.seek(idx)
            durs_ms.append(max(20, int(im.info.get('duration', 67) or 67)))
            rgb = im.convert('RGB')
            frames_jpg.append(_encode_preview_jpeg(rgb))
            rgb.close()

    with _GIF_CACHE_LOCK:
        _GIF_CACHE_KEY = key
        _GIF_CACHE_FRAMES = frames_jpg
        _GIF_CACHE_DURS_MS = durs_ms
        return _GIF_CACHE_FRAMES, _GIF_CACHE_DURS_MS


def extract_gif_frame_jpeg(
    file_path: Path,
    time_sec: float = 0.0,
    *,
    frame_index: int | None = None,
) -> bytes:
    """Trích 1 khung hình GIF theo chỉ số frame hoặc giây t (đọc từ cache RAM nếu <= 300 khung)."""
    cached = _get_cached_gif_preview(file_path)
    if cached is not None:
        frames_jpg, durs_ms = cached
        n_frames = len(frames_jpg)
        if frame_index is not None:
            chosen_idx = max(0, min(n_frames - 1, int(frame_index)))
        else:
            target_ms = max(0.0, float(time_sec) * 1000.0)
            acc_ms = 0.0
            chosen_idx = n_frames - 1
            for idx, dur in enumerate(durs_ms):
                if target_ms < acc_ms + float(dur) - 1e-3:
                    chosen_idx = idx
                    break
                acc_ms += float(dur)
        return frames_jpg[chosen_idx]

    with Image.open(file_path) as im:
        n_frames = max(1, int(getattr(im, 'n_frames', 1)))
        if frame_index is not None:
            chosen_idx = max(0, min(n_frames - 1, int(frame_index)))
        else:
            target_ms = max(0.0, float(time_sec) * 1000.0)
            acc_ms = 0.0
            chosen_idx = n_frames - 1
            for idx in range(n_frames):
                im.seek(idx)
                dur = float(max(20, int(im.info.get('duration', 67) or 67)))
                if target_ms < acc_ms + dur - 1e-3:
                    chosen_idx = idx
                    break
                acc_ms += dur
        im.seek(chosen_idx)
        frame = im.convert('RGB')
        try:
            return _encode_preview_jpeg(frame)
        finally:
            frame.close()


def normalize_crop_pixels(
    crop: dict[str, Any] | None,
    src_w: int,
    src_h: int,
) -> tuple[int, int, int, int] | None:
    """Chuyển vùng crop chuẩn hóa (0..1) sang tọa độ pixel chẵn 2px an toàn trong biên ảnh."""
    if not isinstance(crop, dict):
        return None
    try:
        x_norm = float(crop['x'])
        y_norm = float(crop['y'])
        w_norm = float(crop['w'])
        h_norm = float(crop['h'])
    except (KeyError, TypeError, ValueError):
        return None

    x_norm = max(0.0, min(1.0, x_norm))
    y_norm = max(0.0, min(1.0, y_norm))
    w_norm = max(0.0, min(1.0 - x_norm, w_norm))
    h_norm = max(0.0, min(1.0 - y_norm, h_norm))

    if x_norm <= 0.002 and y_norm <= 0.002 and w_norm >= 0.996 and h_norm >= 0.996:
        return None

    cw = max(MIN_CROP_PX, (round(w_norm * src_w) // 2) * 2)
    ch = max(MIN_CROP_PX, (round(h_norm * src_h) // 2) * 2)
    cw = min(cw, (src_w // 2) * 2)
    ch = min(ch, (src_h // 2) * 2)
    if cw < MIN_CROP_PX or ch < MIN_CROP_PX:
        return None

    cx = max(0, min(src_w - cw, round(x_norm * src_w)))
    cy = max(0, min(src_h - ch, round(y_norm * src_h)))
    if cx == 0 and cy == 0 and cw == src_w and ch == src_h:
        return None
    return int(cx), int(cy), int(cw), int(ch)


def _frame_mae(img_a: Image.Image, img_b: Image.Image) -> float:
    """Sai khác trung bình tuyệt đối (MAE, thang 0..255) bằng mã C của Pillow."""
    diff = ImageChops.difference(img_a, img_b)
    return float(ImageStat.Stat(diff).mean[0])


def _frame_rmse(img_a: Image.Image, img_b: Image.Image) -> float:
    """Sai khác căn bậc hai trung bình (RMSE, thang 0..255) — nhạy với chuyển động cục bộ nhỏ."""
    diff = ImageChops.difference(img_a, img_b)
    return float(ImageStat.Stat(diff).rms[0])


def _compute_change_threshold(diffs: list[float], *, is_gif: bool) -> float:
    """Ngưỡng phân biệt khung đổi thật với nhiễu nén H.264/dither (tự thích nghi theo biên độ chuyển động)."""
    base = GIF_DIFF_BASE_RMS if is_gif else MP4_DIFF_BASE_RMS
    high = [d for d in diffs if d >= base]
    if not high:
        return base
    ref_motion = float(statistics.median(high))
    if is_gif:
        return max(base, min(1.5, ref_motion * 0.08))
    return max(base, min(3.0, ref_motion * 0.10))


def _select_unique_frames(
    thumbs: list[Image.Image],
    *,
    is_gif: bool,
) -> tuple[list[int], float, bool]:
    """Lọc danh sách chỉ số khung hình thực sự thay đổi (so với khung được giữ gần nhất)."""
    n = len(thumbs)
    base = GIF_DIFF_BASE_RMS if is_gif else MP4_DIFF_BASE_RMS
    if n <= 1:
        return list(range(n)), base, False

    adj_diffs = [_frame_rmse(thumbs[i], thumbs[i + 1]) for i in range(n - 1)]
    if max(adj_diffs) < base and _frame_rmse(thumbs[0], thumbs[-1]) < base:
        return [0], base, True

    threshold = _compute_change_threshold(adj_diffs, is_gif=is_gif)
    kept = [0]
    last_thumb = thumbs[0]
    for i in range(1, n):
        if _frame_rmse(last_thumb, thumbs[i]) > threshold:
            kept.append(i)
            last_thumb = thumbs[i]
    return kept, threshold, len(kept) <= 1


def _resolve_gif_frame_range(
    meta: dict[str, Any],
    *,
    start_sec: float = 0.0,
    end_sec: float | None = None,
    start_frame: int | None = None,
    end_frame: int | None = None,
) -> tuple[int, int]:
    """Ánh xạ mốc giây hoặc chỉ số khung sang khoảng [start_idx..end_idx] hợp lệ của GIF."""
    duration = float(meta['duration'])
    frame_times: list[float] = meta.get('frameTimes') or [0.0]
    frame_durs: list[float] = meta.get('frameDurations') or [duration]
    n_frames = len(frame_times)

    if start_frame is not None:
        s_idx = max(0, min(n_frames - 1, int(start_frame)))
    else:
        s_idx = 0
        for i, t in enumerate(frame_times):
            if t <= float(start_sec) + 1e-3:
                s_idx = i
            else:
                break

    if end_frame is not None:
        e_idx = max(s_idx, min(n_frames - 1, int(end_frame)))
    elif end_sec is None:
        e_idx = n_frames - 1
    else:
        e_idx = s_idx
        target_end = float(end_sec)
        for i in range(s_idx, n_frames):
            frame_end = frame_times[i] + frame_durs[i]
            if frame_end <= target_end + 0.015:
                e_idx = i
            else:
                break

    return s_idx, e_idx


def _extract_loop_thumbnails(
    file_path: Path,
    meta: dict[str, Any],
    crop_box: tuple[int, int, int, int] | None,
) -> tuple[list[Image.Image], list[float], list[float], float]:
    """Đọc danh sách khung hình 64x64 ảnh xám + mốc thời gian để dò chu kỳ vòng lặp."""
    if meta['fmt'] == 'gif':
        thumbs: list[Image.Image] = []
        times: list[float] = []
        durs: list[float] = []
        acc_ms = 0
        with Image.open(file_path) as im:
            n_frames = max(1, int(getattr(im, 'n_frames', 1)))
            for idx in range(n_frames):
                im.seek(idx)
                times.append(round(acc_ms / 1000.0, 4))
                dur_ms = max(20, int(im.info.get('duration', 67) or 67))
                durs.append(round(dur_ms / 1000.0, 4))
                acc_ms += dur_ms

                rgb = im.convert('RGB')
                if crop_box is not None:
                    cx, cy, cw, ch = crop_box
                    rgb = rgb.crop((cx, cy, cx + cw, cy + ch))
                thumb = rgb.convert('L').resize(
                    (LOOP_THUMB_SIZE, LOOP_THUMB_SIZE),
                    Image.Resampling.BILINEAR,
                )
                rgb.close()
                thumbs.append(thumb)
        fps = float(meta.get('fps', 15.0))
        return thumbs, times, durs, fps

    # Với MP4: trích chuỗi ảnh xám 64x64 siêu nhanh bằng 1 lệnh ffmpeg pipe
    duration = float(meta['duration'])
    src_fps = float(meta.get('fps', 30.0))
    sample_fps = min(30.0, max(10.0, round(src_fps)))
    if duration * sample_fps > MAX_LOOP_SCAN_FRAMES:
        sample_fps = max(5.0, MAX_LOOP_SCAN_FRAMES / max(1.0, duration))

    vf_parts: list[str] = []
    if crop_box is not None:
        cx, cy, cw, ch = crop_box
        vf_parts.append(f'crop={cw}:{ch}:{cx}:{cy}')
    vf_parts.append(f'fps={sample_fps:.4f}')
    vf_parts.append(f'scale={LOOP_THUMB_SIZE}:{LOOP_THUMB_SIZE}:flags=bilinear')

    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [
        ffmpeg_exe,
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        str(file_path),
        '-an',
        '-vf',
        ','.join(vf_parts),
        '-f',
        'rawvideo',
        '-pix_fmt',
        'gray',
        '-',
    ]
    res = subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        creationflags=CREATE_NO_WINDOW,
        timeout=30,
    )
    if res.returncode != 0:
        err = (res.stderr or b'').decode('utf-8', errors='replace').strip()
        raise RuntimeError(err or 'Không đọc được khung hình để dò vòng lặp.')

    raw = res.stdout or b''
    frame_size = LOOP_THUMB_SIZE * LOOP_THUMB_SIZE
    count = len(raw) // frame_size
    if count <= 0:
        raise ValueError('Video quá ngắn để dò vòng lặp.')

    step_sec = 1.0 / sample_fps
    thumbs = [
        Image.frombytes('L', (LOOP_THUMB_SIZE, LOOP_THUMB_SIZE), raw[i * frame_size : (i + 1) * frame_size])
        for i in range(count)
    ]
    times = [round(i * step_sec, 4) for i in range(count)]
    durs = [round(step_sec, 4) for _ in range(count)]
    return thumbs, times, durs, sample_fps


def find_seamless_loop(
    file_path: Path,
    *,
    start_sec: float = 0.0,
    start_frame: int | None = None,
    crop: dict[str, Any] | None = None,
    max_candidates: int = 3,
) -> dict[str, Any]:
    """Dò điểm lặp mượt (Seamless Loop) tính từ khung đầu A -> tìm khung trùng B và cắt dừng ở B - 1.

    Chỉ chấm sai khác trên mặt nạ vùng có chuyển động (tránh nền tĩnh 90% tạo điểm 99% giả),
    đồng thời yêu cầu hình phải thật sự đi khỏi trạng thái A rồi mới quay lại (tránh khớp nhầm đoạn đứng yên).
    """
    if not file_path.is_file():
        raise FileNotFoundError('File nguồn không tồn tại.')

    meta = probe_media(file_path)
    crop_box = normalize_crop_pixels(crop, int(meta['width']), int(meta['height']))
    thumbs, times, durs, sample_fps = _extract_loop_thumbnails(file_path, meta, crop_box)

    try:
        n = len(thumbs)
        if start_frame is not None:
            start_idx = max(0, min(n - 1, int(start_frame)))
        else:
            start_idx = 0
            target_t = max(0.0, float(start_sec))
            for i, t in enumerate(times):
                if t <= target_t + 1e-4:
                    start_idx = i
                else:
                    break

        min_gap = max(4, int(round(0.25 * sample_fps)))
        if start_idx + min_gap >= n:
            return {
                'startFrame': start_idx,
                'totalFrames': n,
                'fps': round(sample_fps, 2),
                'candidates': [],
                'message': 'Đoạn còn lại quá ngắn để dò vòng lặp.',
            }

        # Xây mặt nạ vùng thật sự có chuyển động (bỏ qua 90% nền tĩnh để không bị báo khớp 99% ảo)
        min_img = thumbs[start_idx].copy()
        max_img = thumbs[start_idx].copy()
        for img in thumbs[start_idx + 1 :]:
            nxt_min = ImageChops.darker(min_img, img)
            nxt_max = ImageChops.lighter(max_img, img)
            min_img.close()
            max_img.close()
            min_img, max_img = nxt_min, nxt_max
        motion_map = ImageChops.subtract(max_img, min_img)
        min_img.close()
        max_img.close()
        active_mask = motion_map.point(lambda v: 255 if v > 8 else 0)
        motion_map.close()

        try:
            active_pixels = active_mask.histogram()[255]
            if active_pixels < 8:
                return {
                    'startFrame': int(start_idx),
                    'totalFrames': int(n),
                    'fps': round(sample_fps, 2),
                    'candidates': [],
                    'message': 'Đoạn hình gần như đứng yên, không có chuyển động để lặp.',
                }

            def active_mae(img_a: Image.Image, img_b: Image.Image) -> float:
                diff = ImageChops.difference(img_a, img_b)
                val = float(ImageStat.Stat(diff, mask=active_mask).mean[0])
                diff.close()
                return val

            # Đo độ lệch khỏi khung đầu A tại từng thời điểm để đảm bảo có chuyển động thật trước khi quay về
            away = [0.0] * n
            for k in range(start_idx + 1, n):
                away[k] = active_mae(thumbs[start_idx], thumbs[k])

            max_away = max(away[start_idx + 1 :], default=0.0)
            if max_away < 5.0:
                return {
                    'startFrame': int(start_idx),
                    'totalFrames': int(n),
                    'fps': round(sample_fps, 2),
                    'candidates': [],
                    'message': 'Đoạn hình gần như đứng yên, không có chuyển động để lặp.',
                }

            active_baseline = max(12.0, max_away)
            min_excursion = max(5.0, max_away * 0.30)

            # running_peak[b] = mức độ rời xa khung A lớn nhất đã xảy ra trong (start_idx .. b-1)
            running_peak = [0.0] * n
            cur_peak = 0.0
            for k in range(start_idx + 1, n):
                running_peak[k] = cur_peak
                if away[k] > cur_peak:
                    cur_peak = away[k]

            # Tính điểm sai khác cửa sổ 3 khung trên vùng chuyển động cho từng ứng viên B đã có đủ chuyển động
            scores: list[tuple[int, float]] = []
            for b in range(start_idx + min_gap, n):
                if running_peak[b] < min_excursion:
                    continue
                diffs: list[float] = []
                win = min(3, n - b, b - start_idx)
                for k in range(max(1, win)):
                    diffs.append(active_mae(thumbs[start_idx + k], thumbs[b + k]))
                if len(diffs) == 1 and start_idx > 0 and b - 1 > start_idx:
                    diffs.append(active_mae(thumbs[start_idx - 1], thumbs[b - 1]))
                mean_err = sum(diffs) / float(len(diffs))
                scores.append((b, mean_err))

            if not scores:
                return {
                    'startFrame': int(start_idx),
                    'totalFrames': int(n),
                    'fps': round(sample_fps, 2),
                    'candidates': [],
                    'message': 'Không tìm thấy chu kỳ lặp rõ ràng trong đoạn này.',
                }

            # Ưu tiên các cực tiểu cục bộ (local minima)
            local_mins: list[tuple[int, float]] = []
            for idx, (b, err) in enumerate(scores):
                prev_err = scores[idx - 1][1] if idx > 0 else float('inf')
                next_err = scores[idx + 1][1] if idx + 1 < len(scores) else float('inf')
                if err <= prev_err and err <= next_err:
                    local_mins.append((b, err))

            pool = local_mins if local_mins else scores
            pool.sort(key=lambda item: item[1])

            picked: list[dict[str, Any]] = []
            min_sep = max(3, min_gap // 2)
            for b, err in pool:
                if any(abs(b - item['matchFrame']) < min_sep for item in picked):
                    continue
                similarity = round(max(0.0, min(100.0, (1.0 - err / active_baseline) * 100.0)), 1)
                if similarity < 55.0:
                    continue
                end_frame = b - 1
                end_sec = round(times[end_frame] + durs[end_frame], 3)
                start_t = round(times[start_idx], 3)
                picked.append({
                    'matchFrame': int(b),
                    'endFrame': int(end_frame),
                    'startFrame': int(start_idx),
                    'startSec': start_t,
                    'endSec': end_sec,
                    'frameCount': int(b - start_idx),
                    'similarity': similarity,
                })
                if len(picked) >= max_candidates:
                    break

            if not picked:
                return {
                    'startFrame': int(start_idx),
                    'totalFrames': int(n),
                    'fps': round(sample_fps, 2),
                    'candidates': [],
                    'message': 'Không tìm thấy chu kỳ lặp rõ ràng trong đoạn này.',
                }

            return {
                'startFrame': int(start_idx),
                'totalFrames': int(n),
                'fps': round(sample_fps, 2),
                'candidates': picked,
            }
        finally:
            active_mask.close()
    finally:
        for img in thumbs:
            try:
                img.close()
            except Exception:
                pass


def _snap_clean_fps(raw_fps: float, container_fps: float) -> float:
    """Làm tròn FPS gọn về số nguyên gần nhất (VD 9.94 -> 10, 23.97 -> 24, 29.97 -> 30)."""
    cap = float(round(container_fps)) if abs(container_fps - round(container_fps)) <= 0.15 else float(container_fps)
    clamped = max(1.0, min(max(1.0, cap), float(raw_fps)))
    nearest = float(round(clamped))
    if abs(clamped - nearest) <= 0.35:
        return max(1.0, nearest)
    return round(clamped, 1)


def _extract_fps_scan_thumbnails(
    file_path: Path,
    meta: dict[str, Any],
    crop_box: tuple[int, int, int, int] | None,
    *,
    start_sec: float = 0.0,
    end_sec: float | None = None,
    start_frame: int | None = None,
    end_frame: int | None = None,
) -> tuple[list[Image.Image], list[float], float]:
    """Trích chuỗi ảnh xám 64x64 ở tốc độ khung gốc trong đúng đoạn Trim + Crop để đo FPS thực."""
    if meta['fmt'] == 'gif':
        s_idx, e_idx = _resolve_gif_frame_range(
            meta,
            start_sec=start_sec,
            end_sec=end_sec,
            start_frame=start_frame,
            end_frame=end_frame,
        )
        scan_end = min(e_idx, s_idx + MAX_FPS_SCAN_FRAMES - 1)
        thumbs: list[Image.Image] = []
        durs: list[float] = []
        with Image.open(file_path) as im:
            for idx in range(s_idx, scan_end + 1):
                im.seek(idx)
                dur_ms = max(20, int(im.info.get('duration', 67) or 67))
                durs.append(dur_ms / 1000.0)
                rgb = im.convert('RGB')
                if crop_box is not None:
                    cx, cy, cw, ch = crop_box
                    rgb = rgb.crop((cx, cy, cx + cw, cy + ch))
                thumb = rgb.convert('L').resize(
                    (LOOP_THUMB_SIZE, LOOP_THUMB_SIZE),
                    Image.Resampling.BILINEAR,
                )
                rgb.close()
                thumbs.append(thumb)
        total_dur = max(0.02, sum(durs))
        container_fps = max(1.0, min(60.0, len(durs) / total_dur))
        return thumbs, durs, container_fps

    # Với MP4: giữ nguyên tốc độ khung gốc (không gắn filter fps=) để đo chính xác khung đổi vs khung lặp
    duration = float(meta['duration'])
    src_fps = max(1.0, min(60.0, float(meta.get('fps', 30.0))))
    start = max(0.0, min(float(start_sec), max(0.0, duration - MIN_CLIP_DURATION)))
    end = duration if end_sec is None else max(start + MIN_CLIP_DURATION, min(float(end_sec), duration))
    window_dur = max(MIN_CLIP_DURATION, end - start)
    scan_dur = min(window_dur, MAX_FPS_SCAN_FRAMES / src_fps)

    vf_parts: list[str] = []
    if crop_box is not None:
        cx, cy, cw, ch = crop_box
        vf_parts.append(f'crop={cw}:{ch}:{cx}:{cy}')
    vf_parts.append(f'scale={LOOP_THUMB_SIZE}:{LOOP_THUMB_SIZE}:flags=bilinear')

    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [ffmpeg_exe, '-hide_banner', '-loglevel', 'error']
    if start > 0.005:
        cmd.extend(['-ss', f'{start:.4f}'])
    cmd.extend([
        '-i',
        str(file_path),
        '-t',
        f'{scan_dur:.4f}',
        '-an',
        '-vf',
        ','.join(vf_parts),
        '-frames:v',
        str(MAX_FPS_SCAN_FRAMES),
        '-f',
        'rawvideo',
        '-pix_fmt',
        'gray',
        '-',
    ])
    res = subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        creationflags=CREATE_NO_WINDOW,
        timeout=30,
    )
    if res.returncode != 0:
        err = (res.stderr or b'').decode('utf-8', errors='replace').strip()
        raise RuntimeError(err or 'Không đọc được khung hình để dò FPS.')

    raw = res.stdout or b''
    frame_size = LOOP_THUMB_SIZE * LOOP_THUMB_SIZE
    count = len(raw) // frame_size
    if count <= 0:
        raise ValueError('Đoạn video quá ngắn để dò FPS.')

    step_sec = 1.0 / src_fps
    thumbs = [
        Image.frombytes('L', (LOOP_THUMB_SIZE, LOOP_THUMB_SIZE), raw[i * frame_size : (i + 1) * frame_size])
        for i in range(count)
    ]
    durs = [step_sec] * count
    return thumbs, durs, src_fps


def detect_effective_fps(
    file_path: Path,
    *,
    start_sec: float = 0.0,
    end_sec: float | None = None,
    start_frame: int | None = None,
    end_frame: int | None = None,
    crop: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Đo FPS nội dung thực tế trong đoạn Trim + Crop bằng cách so sánh từng cặp khung hình."""
    if not file_path.is_file():
        raise FileNotFoundError('File nguồn không tồn tại.')

    meta = probe_media(file_path)
    is_gif = str(meta.get('fmt', '')).lower() == 'gif'
    crop_box = normalize_crop_pixels(crop, int(meta['width']), int(meta['height']))
    thumbs, durs, container_fps = _extract_fps_scan_thumbnails(
        file_path,
        meta,
        crop_box,
        start_sec=start_sec,
        end_sec=end_sec,
        start_frame=start_frame,
        end_frame=end_frame,
    )

    try:
        n = len(thumbs)
        clean_container = _snap_clean_fps(container_fps, container_fps)
        if n <= 1:
            return {
                'effectiveFps': clean_container,
                'recommendedGifFps': min(30.0, clean_container),
                'containerFps': clean_container,
                'totalFrames': int(n),
                'uniqueFrames': int(n),
                'duplicateFrames': 0,
                'duplicateRatio': 0.0,
                'isStatic': False,
            }

        kept, _threshold, is_static = _select_unique_frames(thumbs, is_gif=is_gif)
        unique_count = len(kept)
        dup_count = max(0, n - unique_count)
        dup_ratio = round((dup_count / float(n)) * 100.0, 1)

        if is_static or unique_count <= 1:
            return {
                'effectiveFps': 1.0,
                'recommendedGifFps': 1.0,
                'containerFps': clean_container,
                'totalFrames': int(n),
                'uniqueFrames': 1,
                'duplicateFrames': int(max(0, n - 1)),
                'duplicateRatio': round((max(0, n - 1) / float(n)) * 100.0, 1),
                'isStatic': True,
            }

        if dup_count == 0:
            effective_fps = clean_container
        else:
            # Tính khoảng thời gian giữa các lần khung hình thực sự thay đổi
            intervals = [sum(durs[kept[j] : kept[j + 1]]) for j in range(unique_count - 1)]
            # Bỏ khoảng đầu tiên nếu có đủ mẫu (tránh lệch nhịp nếu điểm Trim rơi giữa chu kỳ khung lặp)
            sample_dts = intervals[1:] if len(intervals) >= 3 else intervals
            med_dt = float(statistics.median(sample_dts))
            # Loại bỏ các khoảng đứng yên dài bất thường (> 0.5s và > 4x nhịp chính) để không kéo tụt FPS lúc hoạt ảnh đang chạy
            pause_cutoff = max(0.5, 4.0 * med_dt)
            active_dts = [dt for dt in sample_dts if dt <= pause_cutoff]
            if not active_dts:
                active_dts = sample_dts
            total_active = sum(active_dts)
            raw_fps = (len(active_dts) / total_active) if total_active > 0 else container_fps
            effective_fps = _snap_clean_fps(raw_fps, container_fps)

        return {
            'effectiveFps': effective_fps,
            'recommendedGifFps': min(30.0, effective_fps),
            'containerFps': clean_container,
            'totalFrames': int(n),
            'uniqueFrames': int(unique_count),
            'duplicateFrames': int(dup_count),
            'duplicateRatio': dup_ratio,
            'isStatic': False,
        }
    finally:
        for img in thumbs:
            try:
                img.close()
            except Exception:
                pass


def _sample_rgb_frames(
    file_path: Path,
    meta: dict[str, Any],
    *,
    start_sec: float = 0.0,
    end_sec: float | None = None,
    start_frame: int | None = None,
    end_frame: int | None = None,
    max_samples: int = BORDER_SCAN_SAMPLES,
) -> tuple[list[Image.Image], int, int]:
    """Lấy tối đa vài khung ảnh RGB (thu gọn <= 640px chiều ngang) rải đều trong đoạn Trim để dò viền."""
    src_w, src_h = int(meta['width']), int(meta['height'])
    if src_w > BORDER_SCAN_MAX_WIDTH:
        scan_w = BORDER_SCAN_MAX_WIDTH
        scan_h = max(2, int(round(src_h * (scan_w / float(src_w)))))
    else:
        scan_w, scan_h = src_w, src_h

    if meta['fmt'] == 'gif':
        s_idx, e_idx = _resolve_gif_frame_range(
            meta,
            start_sec=start_sec,
            end_sec=end_sec,
            start_frame=start_frame,
            end_frame=end_frame,
        )
        total = e_idx - s_idx + 1
        count = max(1, min(max_samples, total))
        picks = sorted({s_idx + round(i * (total - 1) / max(1, count - 1)) for i in range(count)})
        frames: list[Image.Image] = []
        with Image.open(file_path) as im:
            for idx in picks:
                im.seek(idx)
                rgb = im.convert('RGB')
                if (scan_w, scan_h) != (src_w, src_h):
                    resized = rgb.resize((scan_w, scan_h), Image.Resampling.BILINEAR)
                    rgb.close()
                    rgb = resized
                frames.append(rgb)
        return frames, scan_w, scan_h

    duration = float(meta['duration'])
    start = max(0.0, min(float(start_sec), max(0.0, duration - MIN_CLIP_DURATION)))
    end = duration if end_sec is None else max(start + MIN_CLIP_DURATION, min(float(end_sec), duration))
    window = max(MIN_CLIP_DURATION, end - start)
    sample_fps = max(0.5, max_samples / window)

    vf_parts = [f'fps={sample_fps:.4f}']
    if (scan_w, scan_h) != (src_w, src_h):
        vf_parts.append(f'scale={scan_w}:{scan_h}:flags=bilinear')

    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [ffmpeg_exe, '-hide_banner', '-loglevel', 'error']
    if start > 0.005:
        cmd.extend(['-ss', f'{start:.4f}'])
    cmd.extend([
        '-i', str(file_path),
        '-t', f'{window:.4f}',
        '-an',
        '-vf', ','.join(vf_parts),
        '-frames:v', str(max_samples),
        '-f', 'rawvideo',
        '-pix_fmt', 'rgb24',
        '-',
    ])
    res = subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        creationflags=CREATE_NO_WINDOW,
        timeout=30,
    )
    if res.returncode != 0:
        err = (res.stderr or b'').decode('utf-8', errors='replace').strip()
        raise RuntimeError(err or 'Không đọc được khung hình để dò viền.')
    raw = res.stdout or b''
    frame_size = scan_w * scan_h * 3
    count = len(raw) // frame_size
    if count <= 0:
        raise ValueError('Đoạn video quá ngắn để dò viền.')
    frames = [
        Image.frombytes('RGB', (scan_w, scan_h), raw[i * frame_size : (i + 1) * frame_size])
        for i in range(count)
    ]
    return frames, scan_w, scan_h


def _edge_median_rgb(img: Image.Image, edge: str) -> tuple[int, int, int]:
    w, h = img.size
    samples = 32
    rs: list[int] = []
    gs: list[int] = []
    bs: list[int] = []
    if edge in ('top', 'bottom'):
        y = 0 if edge == 'top' else h - 1
        for i in range(samples):
            x = min(w - 1, int(round(i * (w - 1) / max(1, samples - 1))))
            r, g, b = img.getpixel((x, y))
            rs.append(r)
            gs.append(g)
            bs.append(b)
    else:
        x = 0 if edge == 'left' else w - 1
        for i in range(samples):
            y = min(h - 1, int(round(i * (h - 1) / max(1, samples - 1))))
            r, g, b = img.getpixel((x, y))
            rs.append(r)
            gs.append(g)
            bs.append(b)
    return int(statistics.median(rs)), int(statistics.median(gs)), int(statistics.median(bs))


def _is_neutral_border_rgb(rgb: tuple[int, int, int]) -> tuple[bool, bool]:
    """Kiểm tra màu RGB có phải viền trung tính (đen / xám đen / trắng) không. Trả về (hợp_lệ, là_xám_tối)."""
    r, g, b = rgb
    chroma = max(r, g, b) - min(r, g, b)
    if chroma > BORDER_CHROMA_MAX:
        return False, False
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    if luma <= BORDER_DARK_MAX:
        return True, luma > 18.0
    if luma >= BORDER_LIGHT_MIN:
        return True, False
    return False, False


def detect_border_crop(
    file_path: Path,
    *,
    start_sec: float = 0.0,
    end_sec: float | None = None,
    start_frame: int | None = None,
    end_frame: int | None = None,
) -> dict[str, Any]:
    """Dò độc lập từng cạnh (trên/dưới/trái/phải) bằng RGB để cắt viền đen/trắng/xám tối thừa quanh nội dung."""
    if not file_path.is_file():
        raise FileNotFoundError('File nguồn không tồn tại.')

    meta = probe_media(file_path)
    src_w, src_h = int(meta['width']), int(meta['height'])
    is_gif = str(meta.get('fmt', '')).lower() == 'gif'
    tol = BORDER_TOL_GIF if is_gif else BORDER_TOL_MP4
    frames, w, h = _sample_rgb_frames(
        file_path,
        meta,
        start_sec=start_sec,
        end_sec=end_sec,
        start_frame=start_frame,
        end_frame=end_frame,
    )

    try:
        mask_cache: dict[tuple[int, int, int], bytes] = {}

        def get_diff_bytes(bg_rgb: tuple[int, int, int]) -> bytes:
            cached = mask_cache.get(bg_rgb)
            if cached is not None:
                return cached
            solid = Image.new('RGB', (w, h), bg_rgb)
            combined: Image.Image | None = None
            try:
                for fr in frames:
                    diff = ImageChops.difference(fr, solid)
                    r_ch, g_ch, b_ch = diff.split()
                    diff.close()
                    rg = ImageChops.lighter(r_ch, g_ch)
                    r_ch.close()
                    g_ch.close()
                    mx = ImageChops.lighter(rg, b_ch)
                    rg.close()
                    b_ch.close()
                    bin_mask = mx.point(lambda v: 255 if v > tol else 0)
                    mx.close()
                    if combined is None:
                        combined = bin_mask
                    else:
                        nxt = ImageChops.lighter(combined, bin_mask)
                        combined.close()
                        bin_mask.close()
                        combined = nxt
                raw_bytes = combined.tobytes() if combined is not None else b'\x00' * (w * h)
                mask_cache[bg_rgb] = raw_bytes
                return raw_bytes
            finally:
                solid.close()
                if combined is not None:
                    combined.close()

        def row_diff_ratio(buf: bytes, y: int, x0: int, x1: int) -> float:
            span = max(1, x1 - x0)
            row = buf[y * w + x0 : y * w + x1]
            return row.count(255) / float(span)

        def col_diff_ratio(buf: bytes, x: int, y0: int, y1: int) -> float:
            span = max(1, y1 - y0)
            col = buf[y0 * w + x : y1 * w + x : w]
            return col.count(255) / float(span)

        # Pass 1: quét độc lập từng cạnh (trên / dưới / trái / phải) tìm dải đồng nhất màu viền
        top, bottom, left, right = 0, h, 0, w
        max_border_ratio = 0.04
        min_bar_h = max(4, int(h * 0.01))
        min_bar_w = max(4, int(w * 0.01))

        top_info: tuple[bytes, bool] | None = None
        top_rgb = _edge_median_rgb(frames[0], 'top')
        ok_top, gray_top = _is_neutral_border_rgb(top_rgb)
        if ok_top:
            buf = get_diff_bytes(top_rgb)
            pos = 0
            while pos < h // 2 and row_diff_ratio(buf, pos, 0, w) <= max_border_ratio:
                pos += 1
            if pos >= min_bar_h:
                top = pos
                top_info = (buf, gray_top)

        bot_info: tuple[bytes, bool] | None = None
        bot_rgb = _edge_median_rgb(frames[0], 'bottom')
        ok_bot, gray_bot = _is_neutral_border_rgb(bot_rgb)
        if ok_bot:
            buf = get_diff_bytes(bot_rgb)
            pos = h
            while pos > max(top + MIN_CROP_PX, h // 2) and row_diff_ratio(buf, pos - 1, 0, w) <= max_border_ratio:
                pos -= 1
            if (h - pos) >= min_bar_h:
                bottom = pos
                bot_info = (buf, gray_bot)

        left_info: tuple[bytes, bool] | None = None
        left_rgb = _edge_median_rgb(frames[0], 'left')
        ok_left, gray_left = _is_neutral_border_rgb(left_rgb)
        if ok_left:
            buf = get_diff_bytes(left_rgb)
            pos = 0
            while pos < w // 2 and col_diff_ratio(buf, pos, top, bottom) <= max_border_ratio:
                pos += 1
            if pos >= min_bar_w:
                left = pos
                left_info = (buf, gray_left)

        right_info: tuple[bytes, bool] | None = None
        right_rgb = _edge_median_rgb(frames[0], 'right')
        ok_right, gray_right = _is_neutral_border_rgb(right_rgb)
        if ok_right:
            buf = get_diff_bytes(right_rgb)
            pos = w
            while pos > max(left + MIN_CROP_PX, w // 2) and col_diff_ratio(buf, pos - 1, top, bottom) <= max_border_ratio:
                pos -= 1
            if (w - pos) >= min_bar_w:
                right = pos
                right_info = (buf, gray_right)

        # Pass 2: kiểm chứng độ "cứng" của từng cạnh trên đúng khoảng nội dung [left..right] / [top..bottom]
        if top_info is not None:
            buf, is_gray = top_info
            req = 0.50 if is_gray else 0.35
            inner_max = max((row_diff_ratio(buf, r, left, right) for r in range(top, min(h, top + 4))), default=0.0)
            if inner_max < req:
                top = 0
        if bot_info is not None:
            buf, is_gray = bot_info
            req = 0.50 if is_gray else 0.35
            inner_max = max((row_diff_ratio(buf, r, left, right) for r in range(max(top, bottom - 4), bottom)), default=0.0)
            if inner_max < req:
                bottom = h
        if left_info is not None:
            buf, is_gray = left_info
            req = 0.50 if is_gray else 0.35
            inner_max = max((col_diff_ratio(buf, c, top, bottom) for c in range(left, min(w, left + 4))), default=0.0)
            if inner_max < req:
                left = 0
        if right_info is not None:
            buf, is_gray = right_info
            req = 0.50 if is_gray else 0.35
            inner_max = max((col_diff_ratio(buf, c, top, bottom) for c in range(max(left, right - 4), right)), default=0.0)
            if inner_max < req:
                right = w

        if left == 0 and top == 0 and right == w and bottom == h:
            return {'found': False, 'reason': 'Không thấy viền thừa.'}

        # Quy đổi lại đúng tọa độ pixel trên ảnh gốc
        sx = src_w / float(w)
        sy = src_h / float(h)
        ox = int(round(left * sx))
        oy = int(round(top * sy))
        oright = int(round(right * sx))
        obottom = int(round(bottom * sy))

        cw = max(MIN_CROP_PX, min(src_w, oright - ox))
        ch = max(MIN_CROP_PX, min(src_h, obottom - oy))
        ox = max(0, min(src_w - cw, ox))
        oy = max(0, min(src_h - ch, oy))

        if ox <= src_w * 0.01 and oy <= src_h * 0.01 and (ox + cw) >= src_w * 0.99 and (oy + ch) >= src_h * 0.99:
            return {'found': False, 'reason': 'Không thấy viền thừa.'}

        return {
            'found': True,
            'crop': {
                'x': round(ox / src_w, 5),
                'y': round(oy / src_h, 5),
                'w': round(cw / src_w, 5),
                'h': round(ch / src_h, 5),
            },
            'px': {'x': int(ox), 'y': int(oy), 'w': int(cw), 'h': int(ch)},
        }
    finally:
        for fr in frames:
            try:
                fr.close()
            except Exception:
                pass


def build_unique_edit_path(source_path: Path, output_fmt: str) -> Path:
    """Tạo tên file bản sao mới (..._edit.mp4, ..._edit2.mp4) không bao giờ ghi đè file có sẵn."""
    base_stem = re.sub(r'_edit\d*$', '', source_path.stem)
    candidate = source_path.with_name(f'{base_stem}_edit.{output_fmt}')
    idx = 2
    while candidate.exists():
        candidate = source_path.with_name(f'{base_stem}_edit{idx}.{output_fmt}')
        idx += 1
    return candidate


def _build_shared_palette(rgb_frames: list[Image.Image], max_colors: int = 256) -> Image.Image:
    """Xây 1 bảng màu dùng chung từ tối đa 12 khung đại diện để GIF giữ nguyên nén delta (nhẹ gấp 2–4 lần)."""
    n = len(rgb_frames)
    sample_count = min(12, n)
    indices = sorted({int(round(i * (n - 1) / max(1, sample_count - 1))) for i in range(sample_count)})
    thumbs: list[Image.Image] = []
    try:
        for idx in indices:
            fr = rgb_frames[idx]
            w, h = fr.size
            if w > 240:
                nh = max(2, int(round(h * (240.0 / float(w)))))
                thumbs.append(fr.resize((240, nh), Image.Resampling.BILINEAR))
            else:
                thumbs.append(fr.copy())
        total_w = sum(t.width for t in thumbs)
        max_h = max(t.height for t in thumbs)
        sheet = Image.new('RGB', (total_w, max_h))
        x = 0
        for t in thumbs:
            sheet.paste(t, (x, 0))
            x += t.width
        try:
            return sheet.quantize(colors=max_colors, method=Image.Quantize.MEDIANCUT)
        finally:
            sheet.close()
    finally:
        for t in thumbs:
            try:
                t.close()
            except Exception:
                pass


def _export_gif_exact_frames(
    source_path: Path,
    tmp_path: Path,
    *,
    start_idx: int,
    end_idx: int,
    speed: float,
    crop_box: tuple[int, int, int, int] | None,
    dedupe: bool = False,
) -> None:
    """Cắt GIF theo đúng chỉ số khung [start_idx..end_idx] với bảng màu dùng chung & giữ nén delta + nền trong suốt."""
    rgba_frames: list[Image.Image] = []
    durations_ms: list[int] = []
    with Image.open(source_path) as im:
        n_frames = max(1, int(getattr(im, 'n_frames', 1)))
        s_idx = max(0, min(n_frames - 1, int(start_idx)))
        e_idx = max(s_idx, min(n_frames - 1, int(end_idx)))

        if dedupe and e_idx > s_idx:
            thumbs: list[Image.Image] = []
            raw_durs: list[int] = []
            try:
                for idx in range(s_idx, e_idx + 1):
                    im.seek(idx)
                    raw_durs.append(max(20, int(im.info.get('duration', 67) or 67)))
                    rgb = im.convert('RGB')
                    if crop_box is not None:
                        cx, cy, cw, ch = crop_box
                        rgb = rgb.crop((cx, cy, cx + cw, cy + ch))
                    thumb = rgb.convert('L').resize(
                        (LOOP_THUMB_SIZE, LOOP_THUMB_SIZE),
                        Image.Resampling.BILINEAR,
                    )
                    rgb.close()
                    thumbs.append(thumb)

                kept_offsets, _threshold, _is_static = _select_unique_frames(thumbs, is_gif=True)
            finally:
                for t in thumbs:
                    try:
                        t.close()
                    except Exception:
                        pass

            selected_pairs: list[tuple[int, int]] = []
            total_span = len(raw_durs)
            for j, off in enumerate(kept_offsets):
                next_off = kept_offsets[j + 1] if j + 1 < len(kept_offsets) else total_span
                merged_ms = sum(raw_durs[off:next_off])
                selected_pairs.append((s_idx + off, max(20, min(60000, int(round(merged_ms / speed))))))
        else:
            selected_pairs = []
            for idx in range(s_idx, e_idx + 1):
                im.seek(idx)
                dur_ms = max(20, int(im.info.get('duration', 67) or 67))
                selected_pairs.append((idx, max(20, int(round(dur_ms / speed)))))

        for idx, out_dur_ms in selected_pairs:
            im.seek(idx)
            durations_ms.append(out_dur_ms)
            rgba = im.convert('RGBA')
            if crop_box is not None:
                cx, cy, cw, ch = crop_box
                cropped = rgba.crop((cx, cy, cx + cw, cy + ch))
                rgba.close()
                rgba = cropped
            if rgba.width > GIF_MAX_WIDTH:
                new_h = max(2, (round(rgba.height * (GIF_MAX_WIDTH / float(rgba.width))) // 2) * 2)
                resized = rgba.resize((GIF_MAX_WIDTH, new_h), Image.Resampling.LANCZOS)
                rgba.close()
                rgba = resized
            rgba_frames.append(rgba)

    if not rgba_frames:
        raise ValueError('Không có khung hình nào trong đoạn đã chọn.')

    pal_frames: list[Image.Image] = []
    rgb_frames: list[Image.Image] = []
    global_pal: Image.Image | None = None
    try:
        has_alpha = any(fr.getchannel('A').getextrema()[0] < 250 for fr in rgba_frames)
        rgb_frames = [fr.convert('RGB') for fr in rgba_frames]
        max_colors = 255 if has_alpha else 256
        global_pal = _build_shared_palette(rgb_frames, max_colors=max_colors)

        if has_alpha:
            trans_idx = 255
            for rgba, rgb in zip(rgba_frames, rgb_frames):
                pal = rgb.quantize(palette=global_pal, dither=Image.Dither.FLOYDSTEINBERG)
                alpha = rgba.getchannel('A')
                mask = alpha.point(lambda a: 255 if a < 128 else 0)
                pal.paste(trans_idx, mask=mask)
                mask.close()
                alpha.close()
                pal_frames.append(pal)
            pal_frames[0].save(
                tmp_path,
                format='GIF',
                save_all=True,
                append_images=pal_frames[1:],
                duration=durations_ms,
                loop=0,
                optimize=True,
                transparency=trans_idx,
                disposal=2,
            )
        else:
            for rgb in rgb_frames:
                pal = rgb.quantize(palette=global_pal, dither=Image.Dither.FLOYDSTEINBERG)
                pal_frames.append(pal)
            # Dùng chung 1 bảng màu + disposal=1 giúp Pillow optimize=True chỉ ghi vùng pixel thay đổi (nén delta)
            pal_frames[0].save(
                tmp_path,
                format='GIF',
                save_all=True,
                append_images=pal_frames[1:],
                duration=durations_ms,
                loop=0,
                optimize=True,
                disposal=1,
            )
    finally:
        if global_pal is not None:
            try:
                global_pal.close()
            except Exception:
                pass
        for seq in (rgba_frames, rgb_frames, pal_frames):
            for f in seq:
                try:
                    f.close()
                except Exception:
                    pass


def edit_media(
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
    target_fps: float | None = None,
    auto_fps: bool = False,
) -> Path:
    """Xuất bản chỉnh sửa (Trim + Crop + Speed + Auto-FPS + MP4/GIF) an toàn nguyên tử."""
    if not source_path.is_file():
        raise FileNotFoundError('File nguồn không tồn tại.')

    meta = probe_media(source_path)
    duration = float(meta['duration'])
    src_w = int(meta['width'])
    src_h = int(meta['height'])
    src_fmt = str(meta['fmt']).lower()

    fmt = str(output_fmt or src_fmt).strip().lower()
    if fmt not in ALLOWED_FORMATS:
        raise ValueError('Định dạng xuất chỉ hỗ trợ MP4 hoặc GIF.')

    spd = float(speed)
    if spd < 0.25 or spd > 4.0:
        raise ValueError('Tốc độ phát không hợp lệ (chỉ từ 0.25x đến 4x).')

    crop_box = normalize_crop_pixels(crop, src_w, src_h)
    stamp = int(time.time() * 1000)
    tmp_path = source_path.with_name(f'.aoi_edit_tmp_{stamp}.{fmt}')

    try:
        # Nguồn GIF -> Xuất GIF: cắt trực tiếp theo đúng chỉ số frame (tùy chọn gộp khung lặp giữ nguyên thời lượng)
        if src_fmt == 'gif' and fmt == 'gif':
            s_idx, e_idx = _resolve_gif_frame_range(
                meta,
                start_sec=start_sec,
                end_sec=end_sec,
                start_frame=start_frame,
                end_frame=end_frame,
            )
            _export_gif_exact_frames(
                source_path,
                tmp_path,
                start_idx=s_idx,
                end_idx=e_idx,
                speed=spd,
                crop_box=crop_box,
                dedupe=bool(auto_fps),
            )
        else:
            start = max(0.0, min(float(start_sec), max(0.0, duration - MIN_CLIP_DURATION)))
            end = duration if end_sec is None else max(start + MIN_CLIP_DURATION, min(float(end_sec), duration))

            resolved_fps: float | None = None
            if target_fps is not None:
                resolved_fps = float(target_fps)
            elif auto_fps:
                detected = detect_effective_fps(
                    source_path,
                    start_sec=start,
                    end_sec=end,
                    start_frame=start_frame,
                    end_frame=end_frame,
                    crop=crop,
                )
                resolved_fps = float(detected['effectiveFps'])

            vf_parts: list[str] = []
            is_trimmed = start > 0.01 or (duration - end) > 0.01
            if is_trimmed:
                vf_parts.append(f'trim=start={start:.4f}:end={end:.4f}')
                vf_parts.append(f'setpts=(PTS-STARTPTS)/{spd:.4f}')
            elif abs(spd - 1.0) > 0.001:
                vf_parts.append(f'setpts=(PTS-STARTPTS)/{spd:.4f}')

            if crop_box is not None:
                cx, cy, cw, ch = crop_box
                vf_parts.append(f'crop={cw}:{ch}:{cx}:{cy}')

            ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
            if fmt == 'mp4':
                out_mp4_fps = (
                    max(1.0, min(60.0, resolved_fps * spd))
                    if (auto_fps or target_fps is not None) and resolved_fps is not None
                    else 30.0
                )
                vf_parts.append('scale=trunc(iw/2)*2:trunc(ih/2)*2')
                cmd = [
                    ffmpeg_exe,
                    '-y',
                    '-hide_banner',
                    '-loglevel',
                    'error',
                    '-i',
                    str(source_path),
                    '-an',
                    '-vf',
                    ','.join(vf_parts),
                    '-r',
                    f'{out_mp4_fps:.3f}',
                    '-c:v',
                    'libx264',
                    '-preset',
                    'fast',
                    '-crf',
                    '19',
                    '-pix_fmt',
                    'yuv420p',
                    '-movflags',
                    '+faststart',
                    str(tmp_path),
                ]
            else:
                out_gif_fps = (
                    max(1.0, min(30.0, resolved_fps * spd))
                    if (auto_fps or target_fps is not None) and resolved_fps is not None
                    else 15.0
                )
                base_prefix = (','.join(vf_parts) + ',') if vf_parts else ''
                vf_gif = (
                    f'{base_prefix}fps={out_gif_fps:.3f},scale=min(iw\\,{GIF_MAX_WIDTH}):-2:flags=lanczos,'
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
                    str(source_path),
                    '-an',
                    '-vf',
                    vf_gif,
                    '-loop',
                    '0',
                    str(tmp_path),
                ]

            res = subprocess.run(
                cmd,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
                creationflags=CREATE_NO_WINDOW,
                timeout=180,
            )
            if res.returncode != 0 or not tmp_path.is_file() or tmp_path.stat().st_size == 0:
                err = (res.stderr or b'').decode('utf-8', errors='replace').strip()
                raise RuntimeError(err or 'Không thể xuất file sau khi chỉnh sửa.')

        if not tmp_path.is_file() or tmp_path.stat().st_size == 0:
            raise RuntimeError('Không thể xuất file sau khi chỉnh sửa.')

        if overwrite:
            target_path = source_path.with_suffix(f'.{fmt}')
            os.replace(tmp_path, target_path)
            if target_path.resolve() != source_path.resolve() and source_path.exists():
                try:
                    source_path.unlink()
                except OSError:
                    pass
            return target_path

        target_path = build_unique_edit_path(source_path, fmt)
        os.replace(tmp_path, target_path)
        return target_path
    except Exception:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass
        raise
