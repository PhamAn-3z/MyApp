"""Bộ chỉnh sửa Video / GIF gọn nhẹ cho Aoi Minato Desktop (Windows).

Tách độc lập khỏi recorder.py (High Cohesion / Low Coupling):
- probe_media(): đọc kích thước, thời lượng, FPS của MP4/GIF (không cần ffprobe)
- extract_gif_frame_jpeg(): trích nhanh 1 khung hình GIF tại giây t bằng Pillow trong RAM để kéo Trim mượt
- edit_media(): kết hợp Trim (đầu/cuối) + Crop (cắt khung) + Speed (0.5x..2x) + chuyển MP4 <-> GIF
  qua ffmpeg trong desktop/.venv, ghi file tạm rồi os.replace nguyên tử để không bao giờ làm hỏng file gốc.
"""

from __future__ import annotations

import io
import os
import re
import subprocess
import time
from pathlib import Path
from typing import Any

import imageio_ffmpeg
from PIL import Image

CREATE_NO_WINDOW = getattr(subprocess, 'CREATE_NO_WINDOW', 0x08000000)
ALLOWED_FORMATS = ('mp4', 'gif')
MIN_CLIP_DURATION = 0.1
MIN_CROP_PX = 32
GIF_MAX_WIDTH = 960

_RE_DURATION = re.compile(r'Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)')
_RE_VIDEO_SIZE = re.compile(r'Video:.*?,\s*(\d{2,5})x(\d{2,5})(?:\s|\[|,|$)')
_RE_FPS = re.compile(r'(\d+(?:\.\d+)?)\s*fps')


def _probe_gif_pillow(file_path: Path) -> dict[str, Any]:
    with Image.open(file_path) as im:
        width, height = im.size
        n_frames = max(1, int(getattr(im, 'n_frames', 1)))
        total_ms = 0
        for idx in range(n_frames):
            im.seek(idx)
            dur = int(im.info.get('duration', 67) or 67)
            total_ms += max(20, dur)
        duration = max(0.1, total_ms / 1000.0)
        fps = round(n_frames / duration, 2) if duration > 0 else 15.0
        return {
            'width': int(width),
            'height': int(height),
            'duration': round(duration, 3),
            'fps': max(1.0, min(60.0, fps)),
            'frames': n_frames,
            'fmt': 'gif',
            'sizeBytes': int(file_path.stat().st_size),
        }


def probe_media(file_path: Path) -> dict[str, Any]:
    """Đọc thông số video/GIF (width, height, duration, fps) dùng Pillow cho GIF và ffmpeg cho MP4."""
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
    for line in stderr_text.splitlines():
        if 'Video:' in line:
            m_size = _RE_VIDEO_SIZE.search(line)
            if m_size:
                width, height = int(m_size.group(1)), int(m_size.group(2))
            m_fps = _RE_FPS.search(line)
            fps = float(m_fps.group(1)) if m_fps else (15.0 if suffix == 'gif' else 30.0)
            break
    else:
        fps = 15.0 if suffix == 'gif' else 30.0

    if width <= 0 or height <= 0:
        raise ValueError('Không đọc được kích thước video.')

    return {
        'width': width,
        'height': height,
        'duration': round(max(0.1, duration), 3),
        'fps': round(max(1.0, min(60.0, fps)), 2),
        'fmt': suffix if suffix in ALLOWED_FORMATS else 'mp4',
        'sizeBytes': int(file_path.stat().st_size),
    }


def extract_gif_frame_jpeg(file_path: Path, time_sec: float) -> bytes:
    """Trích 1 khung hình tại giây t từ file GIF trong RAM để kéo Trim trực quan."""
    target_ms = max(0.0, float(time_sec) * 1000.0)
    with Image.open(file_path) as im:
        n_frames = max(1, int(getattr(im, 'n_frames', 1)))
        acc_ms = 0.0
        chosen_idx = n_frames - 1
        for idx in range(n_frames):
            im.seek(idx)
            dur = float(max(20, int(im.info.get('duration', 67) or 67)))
            if target_ms <= acc_ms + dur:
                chosen_idx = idx
                break
            acc_ms += dur
        im.seek(chosen_idx)
        frame = im.convert('RGB')
        buf = io.BytesIO()
        frame.save(buf, format='JPEG', quality=85)
        frame.close()
        return buf.getvalue()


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

    # Nếu gần như giữ nguyên 100% khung gốc thì bỏ qua filter crop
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


def build_unique_edit_path(source_path: Path, output_fmt: str) -> Path:
    """Tạo tên file bản sao mới (..._edit.mp4, ..._edit2.mp4) không bao giờ ghi đè file có sẵn."""
    base_stem = re.sub(r'_edit\d*$', '', source_path.stem)
    candidate = source_path.with_name(f'{base_stem}_edit.{output_fmt}')
    idx = 2
    while candidate.exists():
        candidate = source_path.with_name(f'{base_stem}_edit{idx}.{output_fmt}')
        idx += 1
    return candidate


def edit_media(
    source_path: Path,
    *,
    start_sec: float = 0.0,
    end_sec: float | None = None,
    speed: float = 1.0,
    crop: dict[str, Any] | None = None,
    output_fmt: str | None = None,
    overwrite: bool = False,
) -> Path:
    """Xuất bản chỉnh sửa (Trim + Crop + Speed + MP4/GIF) an toàn nguyên tử."""
    if not source_path.is_file():
        raise FileNotFoundError('File nguồn không tồn tại.')

    meta = probe_media(source_path)
    duration = float(meta['duration'])
    src_w = int(meta['width'])
    src_h = int(meta['height'])

    fmt = str(output_fmt or meta['fmt']).strip().lower()
    if fmt not in ALLOWED_FORMATS:
        raise ValueError('Định dạng xuất chỉ hỗ trợ MP4 hoặc GIF.')

    spd = float(speed)
    if spd < 0.25 or spd > 4.0:
        raise ValueError('Tốc độ phát không hợp lệ (chỉ từ 0.25x đến 4x).')

    start = max(0.0, min(float(start_sec), max(0.0, duration - MIN_CLIP_DURATION)))
    end = duration if end_sec is None else max(start + MIN_CLIP_DURATION, min(float(end_sec), duration))

    # Xây dựng chuỗi filter chuẩn xác từng khung hình cho cả nguồn MP4 lẫn GIF
    vf_parts: list[str] = []
    is_trimmed = start > 0.02 or (duration - end) > 0.02
    if is_trimmed:
        vf_parts.append(f'trim=start={start:.3f}:end={end:.3f}')
        vf_parts.append(f'setpts=(PTS-STARTPTS)/{spd:.4f}')
    elif abs(spd - 1.0) > 0.001:
        vf_parts.append(f'setpts=(PTS-STARTPTS)/{spd:.4f}')

    crop_box = normalize_crop_pixels(crop, src_w, src_h)
    if crop_box is not None:
        cx, cy, cw, ch = crop_box
        vf_parts.append(f'crop={cw}:{ch}:{cx}:{cy}')

    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    stamp = int(time.time() * 1000)
    tmp_path = source_path.with_name(f'.aoi_edit_tmp_{stamp}.{fmt}')

    if fmt == 'mp4':
        # Luôn đảm bảo kích thước chẵn 2px cho H.264 yuv420p (kể cả nguồn là GIF lẻ pixel)
        vf_parts.append('scale=trunc(iw/2)*2:trunc(ih/2)*2')
        vf_str = ','.join(vf_parts)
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
            vf_str,
            '-r',
            '30',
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
        base_prefix = (','.join(vf_parts) + ',') if vf_parts else ''
        vf_gif = (
            f'{base_prefix}fps=15,scale=min(iw\\,{GIF_MAX_WIDTH}):-2:flags=lanczos,'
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

    try:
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
