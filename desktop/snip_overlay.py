"""Khung kéo chọn vùng màn hình độc lập hoàn toàn trong RAM (không đụng Clipboard / ổ cứng).

Chạy dưới dạng tiến trình con ngắn hạn do desktop/app.py hoặc desktop/recorder.py gọi:
- Bật DPI Awareness Per-Monitor V2 để khớp tọa độ 1:1 trên màn hình 125% / 150% / 4K / đa màn hình
- Hỗ trợ 2 chế độ:
  * --mode snip (mặc định): Đóng băng ảnh, kéo chọn vùng (giữ Shift để khóa ô vuông 1:1), xuất thẳng JPEG byte ra stdout
  * --mode region: Kéo chọn vùng quay màn hình (giữ Shift để khóa ô vuông 1:1), xuất JSON tọa độ vật lý {left, top, width, height} ra stdout
"""

from __future__ import annotations

import argparse
import ctypes
import io
import json
import sys
import tkinter as tk
from PIL import Image, ImageEnhance, ImageGrab, ImageTk

MAX_IMAGE_SIDE = 1600
MIN_SNIP_PX = 8
MIN_REGION_PX = 32


def enable_dpi_awareness() -> None:
    try:
        # DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
        ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
    except Exception:
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except Exception:
            try:
                ctypes.windll.user32.SetProcessDPIAware()
            except Exception:
                pass


def get_virtual_screen_bounds() -> tuple[int, int, int, int]:
    user32 = ctypes.windll.user32
    vx = int(user32.GetSystemMetrics(76))  # SM_XVIRTUALSCREEN
    vy = int(user32.GetSystemMetrics(77))  # SM_YVIRTUALSCREEN
    vw = int(user32.GetSystemMetrics(78))  # SM_CXVIRTUALSCREEN
    vh = int(user32.GetSystemMetrics(79))  # SM_CYVIRTUALSCREEN
    if vw <= 0 or vh <= 0:
        vw = int(user32.GetSystemMetrics(0))
        vh = int(user32.GetSystemMetrics(1))
        vx, vy = 0, 0
    return vx, vy, vw, vh


def compute_selection_box(
    x0: int,
    y0: int,
    x1: int,
    y1: int,
    vw: int,
    vh: int,
    lock_square: bool = False,
) -> tuple[int, int, int, int]:
    """Tính khung chọn hợp lệ trong biên [0..vw] x [0..vh]. Nếu lock_square=True, khóa chính xác tỷ lệ 1:1."""
    sx0 = max(0, min(vw, int(x0)))
    sy0 = max(0, min(vh, int(y0)))
    sx1 = max(0, min(vw, int(x1)))
    sy1 = max(0, min(vh, int(y1)))

    if lock_square:
        dx = sx1 - sx0
        dy = sy1 - sy0
        dir_x = 1 if dx >= 0 else -1
        dir_y = 1 if dy >= 0 else -1
        max_x = (vw - sx0) if dir_x > 0 else sx0
        max_y = (vh - sy0) if dir_y > 0 else sy0
        side = min(max(abs(dx), abs(dy)), max_x, max_y)
        sx1 = sx0 + dir_x * side
        sy1 = sy0 + dir_y * side

    left = max(0, min(sx0, sx1))
    top = max(0, min(sy0, sy1))
    right = min(vw, max(sx0, sx1))
    bottom = min(vh, max(sy0, sy1))
    return left, top, right, bottom


def encode_crop_jpeg(img: Image.Image) -> bytes:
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
    return buf.getvalue()


def run_overlay(mode: str = 'snip') -> bytes | None:
    is_region = mode == 'region'
    min_px = MIN_REGION_PX if is_region else MIN_SNIP_PX
    glow_color = '#f43f5e' if is_region else '#0284c7'
    hint_label = (
        'Kéo chọn vùng quay  ·  Giữ Shift: Ô vuông 1:1  ·  Esc: Hủy'
        if is_region
        else 'Kéo chọn vùng cần dịch  ·  Giữ Shift: Vuông 1:1  ·  Esc: Hủy'
    )

    enable_dpi_awareness()
    vx, vy, vw, vh = get_virtual_screen_bounds()

    # Chụp toàn bộ màn hình ảo vào RAM trước khi hiện lớp phủ
    try:
        raw_screen = ImageGrab.grab(bbox=(vx, vy, vx + vw, vy + vh), all_screens=True)
    except OSError:
        try:
            raw_screen = ImageGrab.grab()
            vx, vy = 0, 0
            vw, vh = raw_screen.size
        except OSError as err:
            sys.stderr.write(f'Không chụp được màn hình: {err}\n')
            sys.exit(2)
    dim_screen = ImageEnhance.Brightness(raw_screen).enhance(0.58)

    # Tỷ lệ bảo vệ nếu ảnh trả về khác kích thước logic (hiếm gặp)
    scale_x = raw_screen.width / float(vw)
    scale_y = raw_screen.height / float(vh)

    root = tk.Tk()
    root.overrideredirect(True)
    root.attributes('-topmost', True)
    root.geometry(f'{vw}x{vh}+{vx}+{vy}')
    root.configure(bg='#000000', cursor='crosshair')

    canvas = tk.Canvas(
        root,
        width=vw,
        height=vh,
        highlightthickness=0,
        bd=0,
        cursor='crosshair',
    )
    canvas.pack(fill=tk.BOTH, expand=True)

    bg_photo = ImageTk.PhotoImage(dim_screen)
    canvas.create_image(0, 0, anchor=tk.NW, image=bg_photo)

    # Dải hướng dẫn nhỏ trên đỉnh màn hình chính (tự biến mất khi bắt đầu kéo)
    primary_w = int(ctypes.windll.user32.GetSystemMetrics(0)) or vw
    hint_cx = max(230, (-vx) + primary_w // 2)
    hint_y = max(28, (-vy) + 30)
    hint_text = canvas.create_text(
        hint_cx,
        hint_y,
        text=hint_label,
        fill='#f8fafc',
        font=('Segoe UI', 10, 'bold'),
    )
    tb = canvas.bbox(hint_text) or (hint_cx - 210, hint_y - 10, hint_cx + 210, hint_y + 10)
    hint_bg = canvas.create_rectangle(
        tb[0] - 16,
        tb[1] - 8,
        tb[2] + 16,
        tb[3] + 8,
        fill='#0f172a',
        outline=glow_color,
        width=1.5,
    )
    canvas.tag_raise(hint_text, hint_bg)

    state = {
        'start_x': 0,
        'start_y': 0,
        'cur_x': 0,
        'cur_y': 0,
        'shift_held': False,
        'dragging': False,
        'rect_id': None,
        'glow_id': None,
        'size_bg': None,
        'size_txt': None,
        'result': None,
    }

    def cancel(_event=None) -> None:
        state['result'] = None
        root.quit()

    def redraw_selection() -> None:
        if not state['dragging']:
            return
        left, top, right, bottom = compute_selection_box(
            state['start_x'],
            state['start_y'],
            state['cur_x'],
            state['cur_y'],
            vw,
            vh,
            lock_square=state['shift_held'],
        )
        canvas.coords(state['glow_id'], left, top, right, bottom)
        canvas.coords(state['rect_id'], left, top, right, bottom)

        w_px = max(0, right - left)
        h_px = max(0, bottom - top)
        label = f'{w_px} × {h_px}  ·  1:1' if state['shift_held'] else f'{w_px} × {h_px}'
        lx = left + 4
        ly = max(14, top - 16)
        if state['size_txt'] is None:
            state['size_txt'] = canvas.create_text(
                lx,
                ly,
                text=label,
                anchor=tk.W,
                fill='#ffe4e6' if is_region else '#e0f2fe',
                font=('Segoe UI', 8, 'bold'),
            )
            sb = canvas.bbox(state['size_txt']) or (lx, ly - 8, lx + 72, ly + 8)
            state['size_bg'] = canvas.create_rectangle(
                sb[0] - 5, sb[1] - 3, sb[2] + 5, sb[3] + 3, fill='#0f172a', outline=''
            )
            canvas.tag_raise(state['size_txt'], state['size_bg'])
        else:
            canvas.coords(state['size_txt'], lx, ly)
            canvas.itemconfigure(state['size_txt'], text=label)
            sb = canvas.bbox(state['size_txt']) or (lx, ly - 8, lx + 72, ly + 8)
            canvas.coords(state['size_bg'], sb[0] - 5, sb[1] - 3, sb[2] + 5, sb[3] + 3)

    def on_press(event) -> None:
        state['start_x'] = event.x
        state['start_y'] = event.y
        state['cur_x'] = event.x
        state['cur_y'] = event.y
        state['shift_held'] = bool(event.state & 0x0001)
        state['dragging'] = True
        canvas.itemconfigure(hint_bg, state='hidden')
        canvas.itemconfigure(hint_text, state='hidden')

        if state['glow_id']:
            canvas.delete(state['glow_id'])
        if state['rect_id']:
            canvas.delete(state['rect_id'])

        state['glow_id'] = canvas.create_rectangle(
            event.x, event.y, event.x, event.y, outline=glow_color, width=4
        )
        state['rect_id'] = canvas.create_rectangle(
            event.x, event.y, event.x, event.y, outline='#ffffff', width=1.5
        )

    def on_drag(event) -> None:
        if not state['dragging']:
            return
        state['cur_x'] = event.x
        state['cur_y'] = event.y
        state['shift_held'] = bool(event.state & 0x0001)
        redraw_selection()

    def on_shift_press(_event) -> None:
        if not state['shift_held']:
            state['shift_held'] = True
            redraw_selection()

    def on_shift_release(_event) -> None:
        if state['shift_held']:
            state['shift_held'] = False
            redraw_selection()

    def on_release(event) -> None:
        if not state['dragging']:
            return
        state['dragging'] = False
        shift_held = state['shift_held'] or bool(event.state & 0x0001)
        left, top, right, bottom = compute_selection_box(
            state['start_x'],
            state['start_y'],
            event.x,
            event.y,
            vw,
            vh,
            lock_square=shift_held,
        )

        if (right - left) < min_px or (bottom - top) < min_px:
            state['result'] = None
        elif is_region:
            abs_left = vx + round(left * scale_x)
            abs_top = vy + round(top * scale_y)
            abs_w = round((right - left) * scale_x)
            abs_h = round((bottom - top) * scale_y)
            # Làm chẵn 2px để tương thích 100% chuẩn H.264 yuv420p (không thêm viền đen pad)
            even_w = max(MIN_REGION_PX, (abs_w // 2) * 2)
            even_h = max(MIN_REGION_PX, (abs_h // 2) * 2)
            payload = {
                'left': int(abs_left),
                'top': int(abs_top),
                'width': int(even_w),
                'height': int(even_h),
            }
            state['result'] = json.dumps(payload).encode('utf-8')
        else:
            crop_box = (
                round(left * scale_x),
                round(top * scale_y),
                round(right * scale_x),
                round(bottom * scale_y),
            )
            cropped = raw_screen.crop(crop_box)
            state['result'] = encode_crop_jpeg(cropped)
            cropped.close()

        root.quit()

    root.bind('<Escape>', cancel)
    root.bind('<KeyPress-Shift_L>', on_shift_press)
    root.bind('<KeyPress-Shift_R>', on_shift_press)
    root.bind('<KeyRelease-Shift_L>', on_shift_release)
    root.bind('<KeyRelease-Shift_R>', on_shift_release)
    canvas.bind('<ButtonPress-1>', on_press)
    canvas.bind('<B1-Motion>', on_drag)
    canvas.bind('<ButtonRelease-1>', on_release)
    canvas.bind('<ButtonPress-3>', cancel)

    root.lift()
    root.focus_force()
    try:
        root.mainloop()
    finally:
        try:
            root.destroy()
        except Exception:
            pass
        try:
            dim_screen.close()
            raw_screen.close()
        except Exception:
            pass

    return state['result']


def main() -> None:
    parser = argparse.ArgumentParser(description='Aoi Minato screen selection overlay')
    parser.add_argument('--mode', choices=('snip', 'region'), default='snip')
    args = parser.parse_args()

    output = run_overlay(mode=args.mode)
    if output:
        sys.stdout.buffer.write(output)
        sys.stdout.buffer.flush()


if __name__ == '__main__':
    main()
