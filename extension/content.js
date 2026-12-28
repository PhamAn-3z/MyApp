(() => {
  // Ngăn chèn trùng overlay nếu bấm nhiều lần
  const EXISTING_ID = 'aoi-minato-capture-overlay';
  const old = document.getElementById(EXISTING_ID);
  if (old) old.remove();

  const overlay = document.createElement('div');
  overlay.id = EXISTING_ID;
  overlay.style.cssText = [
    'position: fixed',
    'inset: 0',
    'z-index: 2147483647',
    'cursor: crosshair',
    'background: rgba(15, 23, 42, 0.28)',
    'user-select: none',
  ].join(';');

  const hint = document.createElement('div');
  hint.textContent = 'Kéo chọn vùng · Esc để hủy';
  hint.style.cssText = [
    'position: fixed',
    'top: 16px',
    'left: 50%',
    'transform: translateX(-50%)',
    'padding: 8px 16px',
    'border-radius: 999px',
    'background: rgba(15, 23, 42, 0.88)',
    'color: #ffffff',
    'font: 600 13px/1.4 system-ui, sans-serif',
    'pointer-events: none',
    'box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25)',
  ].join(';');

  const box = document.createElement('div');
  box.style.cssText = [
    'position: fixed',
    'border: 2px solid #38bdf8',
    'background: rgba(56, 189, 248, 0.14)',
    'box-shadow: 0 0 0 9999px rgba(15, 23, 42, 0.35)',
    'display: none',
    'pointer-events: none',
  ].join(';');

  overlay.appendChild(box);
  overlay.appendChild(hint);
  document.documentElement.appendChild(overlay);

  let startX = 0;
  let startY = 0;
  let isDragging = false;

  function cleanup() {
    window.removeEventListener('keydown', onKeyDown, true);
    overlay.remove();
  }

  function onKeyDown(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      cleanup();
    }
  }

  overlay.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    isDragging = true;
    startX = e.clientX;
    startY = e.clientY;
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

    cleanup();

    // Bỏ qua nếu người dùng chỉ bấm nhầm (vùng quá nhỏ)
    if (width < 12 || height < 12) return;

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
