"""Khung kéo chụp vùng màn hình độc lập hoàn toàn trong RAM (không đụng Clipboard / ổ cứng).

Chạy dưới dạng tiến trình con ngắn hạn do desktop/app.py gọi:
- Bật DPI Awareness Per-Monitor V2 để khớp tọa độ 1:1 trên màn hình 125% / 150% / 4K / đa màn hình
- Đóng băng ảnh màn hình vào RAM, cho kéo chọn vùng, cắt từ ảnh gốc sắc nét
- Xuất thẳng JPEG byte ra stdout (pipe trong RAM) rồi thoát ngay để Windows thu hồi 100% RAM
"""

from __future__ import annotations

import ctypes
import io
import sys
import tkinter as tk
from PIL import Image, ImageEnhance, ImageGrab, ImageTk

MAX_IMAGE_SIDE = 1600
MIN_CROP_PX = 8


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


def run_overlay() -> bytes | None:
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
    hint_cx = max(180, (-vx) + primary_w // 2)
    hint_y = max(28, (-vy) + 30)
    hint_bg = canvas.create_rectangle(
        hint_cx - 175,
        hint_y - 16,
        hint_cx + 175,
        hint_y + 16,
        fill='#0f172a',
        outline='#38bdf8',
        width=1,
    )
    hint_text = canvas.create_text(
        hint_cx,
        hint_y,
        text='Kéo chọn vùng cần dịch  ·  Esc / Chuột phải: Hủy',
        fill='#f8fafc',
        font=('Segoe UI', 10, 'bold'),
    )

    state = {
        'start_x': 0,
        'start_y': 0,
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

    def on_press(event) -> None:
        state['start_x'] = event.x
        state['start_y'] = event.y
        state['dragging'] = True
        canvas.itemconfigure(hint_bg, state='hidden')
        canvas.itemconfigure(hint_text, state='hidden')

        if state['glow_id']:
            canvas.delete(state['glow_id'])
        if state['rect_id']:
            canvas.delete(state['rect_id'])

        state['glow_id'] = canvas.create_rectangle(
            event.x, event.y, event.x, event.y, outline='#0284c7', width=4
        )
        state['rect_id'] = canvas.create_rectangle(
            event.x, event.y, event.x, event.y, outline='#ffffff', width=1.5
        )

    def on_drag(event) -> None:
        if not state['dragging']:
            return
        x0, y0 = state['start_x'], state['start_y']
        x1, y1 = event.x, event.y
        canvas.coords(state['glow_id'], x0, y0, x1, y1)
        canvas.coords(state['rect_id'], x0, y0, x1, y1)

        w_px = abs(x1 - x0)
        h_px = abs(y1 - y0)
        label = f'{w_px} × {h_px}'
        lx = min(x0, x1) + 4
        ly = max(14, min(y0, y1) - 16)
        if state['size_txt'] is None:
            state['size_bg'] = canvas.create_rectangle(
                lx - 4, ly - 9, lx + 74, ly + 9, fill='#0f172a', outline=''
            )
            state['size_txt'] = canvas.create_text(
                lx + 35, ly, text=label, fill='#e0f2fe', font=('Segoe UI', 8, 'bold')
            )
        else:
            canvas.coords(state['size_bg'], lx - 4, ly - 9, lx + 74, ly + 9)
            canvas.coords(state['size_txt'], lx + 35, ly)
            canvas.itemconfigure(state['size_txt'], text=label)

    def on_release(event) -> None:
        if not state['dragging']:
            return
        state['dragging'] = False
        x0, y0 = state['start_x'], state['start_y']
        x1, y1 = event.x, event.y

        left = max(0, min(x0, x1))
        top = max(0, min(y0, y1))
        right = min(vw, max(x0, x1))
        bottom = min(vh, max(y0, y1))

        if (right - left) < MIN_CROP_PX or (bottom - top) < MIN_CROP_PX:
            state['result'] = None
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
    jpeg_bytes = run_overlay()
    if jpeg_bytes:
        sys.stdout.buffer.write(jpeg_bytes)
        sys.stdout.buffer.flush()


if __name__ == '__main__':
    main()
