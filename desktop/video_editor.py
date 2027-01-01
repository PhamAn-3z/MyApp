"""Bộ chỉnh sửa Video / GIF gọn nhẹ cho Aoi Minato Desktop (Windows).

Tách độc lập khỏi recorder.py (High Cohesion / Low Coupling):
- probe_media(): đọc kích thước, thời lượng, FPS và mốc thời gian từng khung hình của MP4/GIF
- extract_gif_frame_jpeg(): trích nhanh 1 khung hình GIF tại giây t hoặc chỉ số frame bằng Pillow trong RAM
- find_seamless_loop(): so sánh cửa sổ 2–3 khung liên tiếp (có xét vùng Crop) để tìm điểm khớp vòng lặp
  và dừng chính xác ở khung (B - 1) ngay trước khung trùng — đảm bảo không có khung hình nào bị lặp đôi
- edit_media(): kết hợp Trim (chính xác từng khung) + Crop + Speed + MP4 <-> GIF, ghi tạm rồi os.replace nguyên tử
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
from PIL import Image, ImageChops, ImageStat

CREATE_NO_WINDOW = getattr(subprocess, 'CREATE_NO_WINDOW', 0x08000000)
ALLOWED_FORMATS = ('mp4', 'gif')
MIN_CLIP_DURATION = 0.1
MIN_CROP_PX = 32
GIF_MAX_WIDTH = 960
LOOP_THUMB_SIZE = 64
MAX_LOOP_SCAN_FRAMES = 600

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
    safe_fps = round(max(1.0, min(60.0, fps)), 2)
    return {
        'width': width,
        'height': height,
        'duration': safe_dur,
        'fps': safe_fps,
        'frameCount': max(1, int(round(safe_dur * safe_fps))),
        'fmt': suffix if suffix in ALLOWED_FORMATS else 'mp4',
        'sizeBytes': int(file_path.stat().st_size),
    }


def extract_gif_frame_jpeg(
    file_path: Path,
    time_sec: float = 0.0,
    *,
    frame_index: int | None = None,
) -> bytes:
    """Trích 1 khung hình GIF theo chỉ số frame hoặc giây t trong RAM để kéo Trim / nhích khung mượt."""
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

    Dùng cửa sổ 2–3 khung liên tiếp để phân biệt đúng chiều chuyển động (tránh nhận nhầm lúc vật đi ngược chiều).
    """
    if not file_path.is_file():
        raise FileNotFoundError('File nguồn không tồn tại.')

    meta = probe_media(file_path)
    crop_box = normalize_crop_pixels(crop, int(meta['width']), int(meta['height']))
    thumbs, times, durs, sample_fps = _extract_loop_thumbnails(file_path, meta, crop_box)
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

    # Tính điểm sai khác cho từng ứng viên khung lặp B (cửa sổ 3 khung để khớp cả hướng chuyển động)
    scores: list[tuple[int, float]] = []
    for b in range(start_idx + min_gap, n):
        diffs: list[float] = []
        win = min(3, n - b, b - start_idx)
        for k in range(max(1, win)):
            diffs.append(_frame_mae(thumbs[start_idx + k], thumbs[b + k]))
        # Nếu B sát cuối file (win == 1), đối chiếu thêm khung liền trước để vẫn giữ đúng chiều chuyển động
        if len(diffs) == 1 and start_idx > 0 and b - 1 > start_idx:
            diffs.append(_frame_mae(thumbs[start_idx - 1], thumbs[b - 1]))
        mean_err = sum(diffs) / float(len(diffs))
        scores.append((b, mean_err))

    # Ưu tiên các cực tiểu cục bộ (local minima) để lấy mỗi chu kỳ 1 đại diện sạch nhất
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
        end_frame = b - 1
        end_sec = round(times[end_frame] + durs[end_frame], 3)
        start_t = round(times[start_idx], 3)
        similarity = round(max(0.0, min(100.0, (1.0 - err / 255.0) * 100.0)), 1)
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

    return {
        'startFrame': int(start_idx),
        'totalFrames': int(n),
        'fps': round(sample_fps, 2),
        'candidates': picked,
    }


def build_unique_edit_path(source_path: Path, output_fmt: str) -> Path:
    """Tạo tên file bản sao mới (..._edit.mp4, ..._edit2.mp4) không bao giờ ghi đè file có sẵn."""
    base_stem = re.sub(r'_edit\d*$', '', source_path.stem)
    candidate = source_path.with_name(f'{base_stem}_edit.{output_fmt}')
    idx = 2
    while candidate.exists():
        candidate = source_path.with_name(f'{base_stem}_edit{idx}.{output_fmt}')
        idx += 1
    return candidate


def _export_gif_exact_frames(
    source_path: Path,
    tmp_path: Path,
    *,
    start_idx: int,
    end_idx: int,
    speed: float,
    crop_box: tuple[int, int, int, int] | None,
) -> None:
    """Cắt GIF theo đúng chỉ số khung [start_idx..end_idx] bằng Pillow — đảm bảo 0 khung hình bị nhân đôi."""
    frames: list[Image.Image] = []
    durations_ms: list[int] = []
    with Image.open(source_path) as im:
        n_frames = max(1, int(getattr(im, 'n_frames', 1)))
        s_idx = max(0, min(n_frames - 1, int(start_idx)))
        e_idx = max(s_idx, min(n_frames - 1, int(end_idx)))

        for idx in range(s_idx, e_idx + 1):
            im.seek(idx)
            dur_ms = max(20, int(im.info.get('duration', 67) or 67))
            durations_ms.append(max(20, int(round(dur_ms / speed))))

            rgba = im.convert('RGBA')
            if crop_box is not None:
                cx, cy, cw, ch = crop_box
                rgba = rgba.crop((cx, cy, cx + cw, cy + ch))
            if rgba.width > GIF_MAX_WIDTH:
                new_h = max(2, (round(rgba.height * (GIF_MAX_WIDTH / float(rgba.width))) // 2) * 2)
                rgba = rgba.resize((GIF_MAX_WIDTH, new_h), Image.Resampling.LANCZOS)
            # Nén bảng màu 256 sắc nét chuẩn GIF từ RGB
            pal = rgba.convert('RGB').quantize(colors=256, method=Image.Quantize.MEDIANCUT)
            rgba.close()
            frames.append(pal)

    if not frames:
        raise ValueError('Không có khung hình nào trong đoạn đã chọn.')

    try:
        frames[0].save(
            tmp_path,
            format='GIF',
            save_all=True,
            append_images=frames[1:],
            duration=durations_ms,
            loop=0,
            optimize=True,
            disposal=2,
        )
    finally:
        for f in frames:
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
) -> Path:
    """Xuất bản chỉnh sửa (Trim + Crop + Speed + MP4/GIF) an toàn nguyên tử."""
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
        # Nguồn GIF -> Xuất GIF: cắt trực tiếp theo đúng chỉ số frame để 100% không bị nhân đôi khung do resample FPS
        if src_fmt == 'gif' and fmt == 'gif':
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

            _export_gif_exact_frames(
                source_path,
                tmp_path,
                start_idx=s_idx,
                end_idx=e_idx,
                speed=spd,
                crop_box=crop_box,
            )
        else:
            start = max(0.0, min(float(start_sec), max(0.0, duration - MIN_CLIP_DURATION)))
            end = duration if end_sec is None else max(start + MIN_CLIP_DURATION, min(float(end_sec), duration))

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
