"""Viền khung quay màn hình trong suốt (xuyên chuột) + thanh điều khiển mini nổi.

Chạy dưới dạng tiến trình con ngắn hạn do desktop/recorder.py gọi trong lúc đang quay:
- Cửa sổ viền (root): nằm NGOÀI vùng quay 3px, bật WS_EX_TRANSPARENT (chuột bấm xuyên qua)
  và WDA_EXCLUDEFROMCAPTURE (Windows tự loại khỏi mọi lệnh chụp màn hình).
- Thanh điều khiển mini (hud): hiển thị chấm đỏ nhấp nháy + thời lượng + định dạng + nút Dừng.
  Bấm Dừng sẽ ghi "STOP\\n" ra stdout để recorder.py dừng quay và chốt file ngay lập tức.
"""

from __future__ import annotations

import argparse
import ctypes
import sys
import time
import tkinter as tk

TRANSPARENT_KEY = '#010203'
BORDER_PAD = 3
BORDER_WIDTH = 2
BORDER_COLOR = '#ef4444'

GWL_EXSTYLE = -20
WS_EX_TRANSPARENT = 0x00000020
WS_EX_TOOLWINDOW = 0x00000080
WS_EX_LAYERED = 0x00080000
WS_EX_NOACTIVATE = 0x08000000
WDA_EXCLUDEFROMCAPTURE = 0x00000011


def enable_dpi_awareness() -> None:
    try:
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
    vx = int(user32.GetSystemMetrics(76))
    vy = int(user32.GetSystemMetrics(77))
    vw = int(user32.GetSystemMetrics(78))
    vh = int(user32.GetSystemMetrics(79))
    if vw <= 0 or vh <= 0:
        vw = int(user32.GetSystemMetrics(0))
        vh = int(user32.GetSystemMetrics(1))
        vx, vy = 0, 0
    return vx, vy, vw, vh


def _get_top_hwnd(win: tk.Misc) -> int:
    user32 = ctypes.windll.user32
    hwnd = int(win.winfo_id())
    parent = int(user32.GetParent(hwnd))
    return parent or hwnd


def _apply_window_flags(win: tk.Misc, *, click_through: bool) -> None:
    """Đặt cờ Win32: ẩn khỏi taskbar, không cướp focus, tùy chọn xuyên chuột & ẩn khỏi video."""
    try:
        user32 = ctypes.windll.user32
        hwnd = _get_top_hwnd(win)

        get_wl = getattr(user32, 'GetWindowLongPtrW', user32.GetWindowLongW)
        set_wl = getattr(user32, 'SetWindowLongPtrW', user32.SetWindowLongW)
        get_wl.argtypes = [ctypes.c_void_p, ctypes.c_int]
        get_wl.restype = ctypes.c_ssize_t
        set_wl.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_ssize_t]
        set_wl.restype = ctypes.c_ssize_t

        ex_style = int(get_wl(hwnd, GWL_EXSTYLE))
        ex_style |= WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE
        if click_through:
            ex_style |= WS_EX_LAYERED | WS_EX_TRANSPARENT
        set_wl(hwnd, GWL_EXSTYLE, ex_style)

        # Windows 10 2004+ / Windows 11: loại hoàn toàn cửa sổ này khỏi mọi lệnh chụp màn hình
        user32.SetWindowDisplayAffinity.argtypes = [ctypes.c_void_p, ctypes.c_uint]
        user32.SetWindowDisplayAffinity.restype = ctypes.c_int
        user32.SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE)
    except Exception:
        pass


def compute_hud_position(
    left: int,
    top: int,
    width: int,
    height: int,
    hud_w: int,
    hud_h: int,
    vx: int,
    vy: int,
    vw: int,
    vh: int,
) -> tuple[int, int]:
    """Đặt thanh điều khiển mini ngay ngoài khung (ưu tiên mép trên-phải, tự tránh tràn màn hình)."""
    hud_x = left + width + BORDER_PAD - hud_w
    hud_x = max(vx + 6, min(vx + vw - hud_w - 6, hud_x))

    above_y = top - BORDER_PAD - hud_h - 6
    below_y = top + height + BORDER_PAD + 6
    if above_y >= vy + 4:
        hud_y = above_y
    elif below_y + hud_h <= vy + vh - 4:
        hud_y = below_y
    else:
        # Khung sát cả đỉnh lẫn đáy màn hình: đặt vào góc trên-phải (đã ẩn khỏi video nhờ WDA_EXCLUDEFROMCAPTURE)
        hud_y = max(vy + 8, top + 8)
    return int(hud_x), int(hud_y)


def run_frame(left: int, top: int, width: int, height: int, fmt: str) -> None:
    enable_dpi_awareness()
    vx, vy, vw, vh = get_virtual_screen_bounds()

    # 1. Cửa sổ viền mảnh bao bên ngoài vùng quay (xuyên chuột 100%)
    bx = left - BORDER_PAD
    by = top - BORDER_PAD
    bw = width + BORDER_PAD * 2
    bh = height + BORDER_PAD * 2

    root = tk.Tk()
    root.overrideredirect(True)
    root.attributes('-topmost', True)
    root.configure(bg=TRANSPARENT_KEY)
    root.attributes('-transparentcolor', TRANSPARENT_KEY)
    root.geometry(f'{bw}x{bh}+{bx}+{by}')

    canvas = tk.Canvas(
        root,
        width=bw,
        height=bh,
        bg=TRANSPARENT_KEY,
        highlightthickness=0,
        bd=0,
    )
    canvas.pack(fill=tk.BOTH, expand=True)
    canvas.create_rectangle(
        1,
        1,
        bw - 1,
        bh - 1,
        outline=BORDER_COLOR,
        width=BORDER_WIDTH,
    )

    # 2. Thanh điều khiển nổi mini (bấm được nút Dừng, ẩn khỏi video)
    hud = tk.Toplevel(root)
    hud.overrideredirect(True)
    hud.attributes('-topmost', True)
    hud.configure(bg='#0f172a')

    bar = tk.Frame(hud, bg='#0f172a', padx=10, pady=5, highlightbackground='#334155', highlightthickness=1)
    bar.pack(fill=tk.BOTH, expand=True)

    dot_label = tk.Label(bar, text='●', fg='#ef4444', bg='#0f172a', font=('Segoe UI', 10, 'bold'))
    dot_label.pack(side=tk.LEFT, padx=(0, 5))

    timer_label = tk.Label(
        bar,
        text='00:00',
        fg='#f8fafc',
        bg='#0f172a',
        font=('Consolas', 10, 'bold'),
    )
    timer_label.pack(side=tk.LEFT, padx=(0, 6))

    fmt_label = tk.Label(
        bar,
        text=fmt.upper(),
        fg='#cbd5e1',
        bg='#1e293b',
        font=('Segoe UI', 8, 'bold'),
        padx=5,
        pady=1,
    )
    fmt_label.pack(side=tk.LEFT, padx=(0, 8))

    stopped = {'done': False}

    def request_stop() -> None:
        if stopped['done']:
            return
        stopped['done'] = True
        try:
            sys.stdout.write('STOP\n')
            sys.stdout.flush()
        except Exception:
            pass
        root.quit()

    stop_btn = tk.Button(
        bar,
        text='■ Dừng',
        command=request_stop,
        fg='#ffffff',
        bg='#e11d48',
        activeforeground='#ffffff',
        activebackground='#be123c',
        relief=tk.FLAT,
        bd=0,
        padx=8,
        pady=2,
        cursor='hand2',
        font=('Segoe UI', 9, 'bold'),
    )
    stop_btn.pack(side=tk.LEFT)

    root.update_idletasks()
    hud.update_idletasks()
    hud_w = max(180, hud.winfo_reqwidth())
    hud_h = max(32, hud.winfo_reqheight())
    hud_x, hud_y = compute_hud_position(left, top, width, height, hud_w, hud_h, vx, vy, vw, vh)
    hud.geometry(f'{hud_w}x{hud_h}+{hud_x}+{hud_y}')

    root.update()
    hud.update()
    _apply_window_flags(root, click_through=True)
    _apply_window_flags(hud, click_through=False)

    started_at = time.monotonic()

    def tick() -> None:
        if stopped['done']:
            return
        elapsed = int(time.monotonic() - started_at)
        mins, secs = divmod(elapsed, 60)
        timer_label.configure(text=f'{mins:02d}:{secs:02d}')
        dot_color = '#ef4444' if (int(time.monotonic() * 2) % 2 == 0) else '#7f1d1d'
        dot_label.configure(fg=dot_color)
        root.after(250, tick)

    tick()

    try:
        root.mainloop()
    finally:
        try:
            root.destroy()
        except Exception:
            pass


def main() -> None:
    parser = argparse.ArgumentParser(description='Aoi Minato recording frame border & mini HUD')
    parser.add_argument('--left', type=int, required=True)
    parser.add_argument('--top', type=int, required=True)
    parser.add_argument('--width', type=int, required=True)
    parser.add_argument('--height', type=int, required=True)
    parser.add_argument('--fmt', choices=('mp4', 'gif'), default='mp4')
    args = parser.parse_args()
    run_frame(args.left, args.top, args.width, args.height, args.fmt)


if __name__ == '__main__':
    main()
