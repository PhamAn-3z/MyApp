(() => {
  const EXISTING_ID = 'aoi-minato-capture-overlay';
  const old = document.getElementById(EXISTING_ID);
  if (old) old.remove();

  // Tránh đăng ký trùng listener khi inject nhiều lần
  if (window.__aoiMinatoCancelListener) {
    chrome.runtime.onMessage.removeListener(window.__aoiMinatoCancelListener);
  }

  const overlay = document.createElement('div');
  overlay.id = EXISTING_ID;
  overlay.tabIndex = -1;
  overlay.style.cssText = [
    'position: fixed',
    'inset: 0',
    'z-index: 2147483647',
    'cursor: crosshair',
    'background: rgba(15, 23, 42, 0.28)',
    'user-select: none',
    'outline: none',
  ].join(';');

  // Thanh điều khiển nổi có nút Hủy trực tiếp — tự ẩn ngay khi bắt đầu kéo chuột để không che chữ
  const toolbar = document.createElement('div');
  toolbar.style.cssText = [
    'position: fixed',
    'top: 16px',
    'left: 50%',
    'transform: translateX(-50%)',
    'display: inline-flex',
    'align-items: center',
    'gap: 10px',
    'padding: 6px 8px 6px 14px',
    'border-radius: 999px',
    'background: rgba(15, 23, 42, 0.9)',
    'color: #ffffff',
    'font: 600 13px/1.4 system-ui, sans-serif',
    'box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25)',
    'cursor: default',
  ].join(';');

  const hintText = document.createElement('span');
  hintText.textContent = 'Kéo chọn vùng · Chuột phải / Esc để hủy';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.textContent = '✕ Hủy';
  cancelBtn.style.cssText = [
    'border: 0',
    'border-radius: 999px',
    'padding: 4px 10px',
    'background: rgba(255, 255, 255, 0.16)',
    'color: #ffffff',
    'font: 600 12px/1.2 system-ui, sans-serif',
    'cursor: pointer',
  ].join(';');

  toolbar.append(hintText, cancelBtn);

  const box = document.createElement('div');
  box.style.cssText = [
    'position: fixed',
    'border: 2px solid #38bdf8',
    'background: rgba(56, 189, 248, 0.14)',
    'box-shadow: 0 0 0 9999px rgba(15, 23, 42, 0.35)',
    'display: none',
    'pointer-events: none',
  ].join(';');

  overlay.append(box, toolbar);
  document.documentElement.appendChild(overlay);
  overlay.focus();

  let startX = 0;
  let startY = 0;
  let isDragging = false;

  function cleanup(notifyCancel = false) {
    window.removeEventListener('keydown', onKeyDown, true);
    if (window.__aoiMinatoCancelListener) {
      chrome.runtime.onMessage.removeListener(window.__aoiMinatoCancelListener);
      window.__aoiMinatoCancelListener = null;
    }
    overlay.remove();
    if (notifyCancel) {
      chrome.runtime.sendMessage({ type: 'CAPTURE_CANCELLED' }).catch(() => {});
    }
  }

  function onKeyDown(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cleanup(true);
    }
  }

  // Cho phép Side Panel ra lệnh hủy (khi người dùng nhấn Esc hoặc nút Hủy trong Side Panel)
  window.__aoiMinatoCancelListener = (msg) => {
    if (msg?.type === 'CLOSE_CAPTURE_OVERLAY') {
      cleanup(false);
    }
    return false;
  };
  chrome.runtime.onMessage.addListener(window.__aoiMinatoCancelListener);

  cancelBtn.addEventListener('mousedown', (e) => {
    e.stopPropagation();
  });
  cancelBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    cleanup(true);
  });

  // Click chuột phải bất kỳ đâu trên lớp phủ để thoát nhanh
  overlay.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    cleanup(true);
  });

  overlay.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    isDragging = true;
    startX = e.clientX;
    startY = e.clientY;
    // Ẩn thanh thông báo ngay khi bắt đầu kéo để không che chữ trên màn hình
    toolbar.style.display = 'none';
    box.style.left = `${startX}px`;
    box.style.top = `${startY}px`;
    box.style.width = '0px';
    box.style.height = '0px';
    box.style.display = 'block';
    overlay.style.background = 'transparent';
  });

  overlay.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    const x = Math.min(startX, e.clientX);
    const y = Math.min(startY, e.clientY);
    const w = Math.abs(e.clientX - startX);
    const h = Math.abs(e.clientY - startY);
    box.style.left = `${x}px`;
    box.style.top = `${y}px`;
    box.style.width = `${w}px`;
    box.style.height = `${h}px`;
  });

  overlay.addEventListener('mouseup', async (e) => {
    if (!isDragging) return;
    isDragging = false;

    const x = Math.min(startX, e.clientX);
    const y = Math.min(startY, e.clientY);
    const width = Math.abs(e.clientX - startX);
    const height = Math.abs(e.clientY - startY);

    // Nếu bấm nhầm (vùng quá nhỏ), coi như hủy chụp
    if (width < 12 || height < 12) {
      cleanup(true);
      return;
    }

    cleanup(false);

    await chrome.runtime.sendMessage({
      type: 'REGION_SELECTED',
      region: {
        x,
        y,
        width,
        height,
        devicePixelRatio: window.devicePixelRatio || 1,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      },
    });
  });

  window.addEventListener('keydown', onKeyDown, true);
})();
