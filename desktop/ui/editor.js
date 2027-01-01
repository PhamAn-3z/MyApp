// Màn hình 4: Chỉnh sửa nhanh Video / GIF (Trim, Crop, Speed, MP4 <-> GIF)
(() => {
  const BOOT = window.__AOI_BOOT__ || {};
  const TOKEN = BOOT.token || '';
  const MIN_CLIP_SEC = 0.1;
  const MIN_CROP_PX = 32;

  const backBtn = document.getElementById('editor-back-btn');
  const titleEl = document.getElementById('editor-title');
  const summaryBadgeEl = document.getElementById('editor-summary-badge');

  const mediaBox = document.getElementById('editor-media-box');
  const videoEl = document.getElementById('editor-video');
  const gifImgEl = document.getElementById('editor-gif-img');
  const cropOverlayEl = document.getElementById('editor-crop-overlay');
  const cropBoxEl = document.getElementById('editor-crop-box');
  const cropHandles = [...cropBoxEl.querySelectorAll('[data-handle]')];

  const playBtn = document.getElementById('editor-play-btn');
  const playIconEl = document.getElementById('editor-play-icon');
  const playLabelEl = document.getElementById('editor-play-label');
  const timeReadoutEl = document.getElementById('editor-time-readout');
  const cropToggleBtn = document.getElementById('editor-crop-toggle');
  const cropBarEl = document.getElementById('editor-crop-bar');
  const cropRatioBtns = [...document.querySelectorAll('[data-crop-ratio]')];
  const cropDimsEl = document.getElementById('editor-crop-dims');
  const cropResetBtn = document.getElementById('editor-crop-reset');

  const trimWindowEl = document.getElementById('editor-trim-window');
  const startRangeEl = document.getElementById('editor-start-range');
  const endRangeEl = document.getElementById('editor-end-range');
  const startValEl = document.getElementById('editor-start-val');
  const endValEl = document.getElementById('editor-end-val');

  const speedBtns = [...document.querySelectorAll('[data-speed]')];
  const outFmtBtns = [...document.querySelectorAll('[data-out-fmt]')];
  const saveNewBtn = document.getElementById('editor-save-new-btn');
  const saveOverwriteBtn = document.getElementById('editor-save-overwrite-btn');
  const statusEl = document.getElementById('editor-status');

  const state = {
    file: null,
    info: null, // { width, height, duration, fps, fmt }
    start: 0,
    end: 1,
    speed: 1,
    outFmt: 'mp4',
    cropEnabled: false,
    cropRatio: 'free', // 'free' | '1:1'
    crop: { x: 0, y: 0, w: 1, h: 1 },
    playing: false,
    gifPlaying: true,
    saving: false,
    gifFrameTimer: null,
  };

  async function apiPost(path, body = {}) {
    const res = await fetch(path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Aoi-Token': TOKEN,
      },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({ ok: false, error: 'Phản hồi lỗi' }));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function setStatus(text, isError = false) {
    if (!text) {
      statusEl.textContent = '';
      statusEl.classList.add('hidden');
      statusEl.classList.remove('is-error');
      return;
    }
    statusEl.textContent = text;
    statusEl.classList.remove('hidden');
    statusEl.classList.toggle('is-error', isError);
  }

  function fmtSec(sec) {
    return `${Math.max(0, Number(sec) || 0).toFixed(1)}s`;
  }

  function mediaUrl(file) {
    return `/_aoi/record/media/${encodeURIComponent(file.name)}?token=${encodeURIComponent(TOKEN)}&v=${encodeURIComponent(file.mtime || 0)}`;
  }

  function gifFrameUrl(file, tSec) {
    return `/_aoi/record/frame/${encodeURIComponent(file.name)}?t=${encodeURIComponent(tSec.toFixed(2))}&token=${encodeURIComponent(TOKEN)}`;
  }

  function syncRangeCSS(input) {
    input.style.setProperty('--attr-min', input.min || '0');
    input.style.setProperty('--attr-max', input.max || '1');
    input.style.setProperty('--control-value', input.value);
    input.setAttribute('aria-valuetext', fmtSec(input.value));
  }

  function getOutputDimensions() {
    const srcW = state.info?.width || 0;
    const srcH = state.info?.height || 0;
    if (!srcW || !srcH) return { w: 0, h: 0 };
    if (!state.cropEnabled) {
      return { w: Math.floor(srcW / 2) * 2, h: Math.floor(srcH / 2) * 2 };
    }
    const w = Math.max(MIN_CROP_PX, Math.floor(Math.round(state.crop.w * srcW) / 2) * 2);
    const h = Math.max(MIN_CROP_PX, Math.floor(Math.round(state.crop.h * srcH) / 2) * 2);
    return { w: Math.min(w, Math.floor(srcW / 2) * 2), h: Math.min(h, Math.floor(srcH / 2) * 2) };
  }

  function renderSummary() {
    const outDur = Math.max(0.1, (state.end - state.start) / state.speed);
    const dims = getOutputDimensions();
    const dimText = dims.w && dims.h ? ` · ${dims.w}×${dims.h}` : '';
    summaryBadgeEl.textContent = `${outDur.toFixed(1)}s${dimText}`;
    if (dims.w && dims.h) {
      cropDimsEl.textContent = `${dims.w} × ${dims.h}`;
    }
  }

  function renderTrimUI() {
    const dur = Math.max(MIN_CLIP_SEC, state.info?.duration || 1);
    startRangeEl.min = '0';
    startRangeEl.max = dur.toFixed(2);
    endRangeEl.min = '0';
    endRangeEl.max = dur.toFixed(2);

    startRangeEl.value = state.start.toFixed(2);
    endRangeEl.value = state.end.toFixed(2);
    startValEl.textContent = fmtSec(state.start);
    endValEl.textContent = fmtSec(state.end);
    syncRangeCSS(startRangeEl);
    syncRangeCSS(endRangeEl);

    const leftPct = (state.start / dur) * 100;
    const widthPct = Math.max(1, ((state.end - state.start) / dur) * 100);
    trimWindowEl.style.left = `${leftPct}%`;
    trimWindowEl.style.width = `${Math.min(100 - leftPct, widthPct)}%`;

    if (state.info?.fmt === 'gif') {
      timeReadoutEl.textContent = `${fmtSec(state.start)} – ${fmtSec(state.end)}`;
    } else {
      const cur = Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : state.start;
      timeReadoutEl.textContent = `${fmtSec(cur)} / ${fmtSec(dur)}`;
    }
    renderSummary();
  }

  function renderCropUI() {
    cropToggleBtn.setAttribute('aria-pressed', String(state.cropEnabled));
    cropOverlayEl.classList.toggle('hidden', !state.cropEnabled);
    cropBarEl.classList.toggle('hidden', !state.cropEnabled);

    cropBoxEl.style.left = `${state.crop.x * 100}%`;
    cropBoxEl.style.top = `${state.crop.y * 100}%`;
    cropBoxEl.style.width = `${state.crop.w * 100}%`;
    cropBoxEl.style.height = `${state.crop.h * 100}%`;

    for (const btn of cropRatioBtns) {
      btn.setAttribute('aria-checked', String(btn.dataset.cropRatio === state.cropRatio));
    }
    renderSummary();
  }

  function renderOptionsUI() {
    for (const btn of speedBtns) {
      btn.setAttribute('aria-checked', String(Number(btn.dataset.speed) === state.speed));
      btn.disabled = state.saving;
    }
    for (const btn of outFmtBtns) {
      btn.setAttribute('aria-checked', String(btn.dataset.outFmt === state.outFmt));
      btn.disabled = state.saving;
    }
    saveNewBtn.disabled = state.saving;
    saveOverwriteBtn.disabled = state.saving;
  }

  function renderPlayButton() {
    const isActive = state.info?.fmt === 'gif' ? state.gifPlaying : state.playing;
    playLabelEl.textContent = isActive ? 'Tạm dừng' : 'Phát thử';
    playIconEl.innerHTML = isActive
      ? '<rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect>'
      : '<path d="M8 5v14l11-7z"></path>';
  }

  function stopPlayback() {
    if (state.gifFrameTimer) {
      clearTimeout(state.gifFrameTimer);
      state.gifFrameTimer = null;
    }
    if (!videoEl.paused) {
      videoEl.pause();
    }
    state.playing = false;
    renderPlayButton();
  }

  function previewAtTime(tSec) {
    if (!state.file || !state.info) return;
    if (state.info.fmt === 'mp4') {
      if (!videoEl.paused) {
        videoEl.pause();
        state.playing = false;
        renderPlayButton();
      }
      try {
        videoEl.currentTime = Math.max(0, Math.min(tSec, state.info.duration));
      } catch {
        // ignore if metadata not ready yet
      }
      timeReadoutEl.textContent = `${fmtSec(tSec)} / ${fmtSec(state.info.duration)}`;
    } else {
      state.gifPlaying = false;
      renderPlayButton();
      if (state.gifFrameTimer) clearTimeout(state.gifFrameTimer);
      state.gifFrameTimer = setTimeout(() => {
        if (!state.file) return;
        gifImgEl.src = gifFrameUrl(state.file, tSec);
      }, 60);
    }
  }

  function applySquareRatioNow() {
    const srcW = state.info?.width || 1;
    const srcH = state.info?.height || 1;
    const curW = state.crop.w * srcW;
    const curH = state.crop.h * srcH;
    const cx = (state.crop.x + state.crop.w / 2) * srcW;
    const cy = (state.crop.y + state.crop.h / 2) * srcH;
    const side = Math.max(MIN_CROP_PX, Math.min(curW, curH, srcW, srcH));
    const nx = Math.max(0, Math.min(srcW - side, cx - side / 2));
    const ny = Math.max(0, Math.min(srcH - side, cy - side / 2));
    state.crop = {
      x: nx / srcW,
      y: ny / srcH,
      w: side / srcW,
      h: side / srcH,
    };
    renderCropUI();
  }

  // Kéo khung cắt Crop bằng Pointer Events (setPointerCapture) + hỗ trợ phím mũi tên
  let dragCtx = null;

  function applyCropResize(handle, dxNorm, dyNorm, startCrop) {
    const srcW = state.info?.width || 100;
    const srcH = state.info?.height || 100;
    const minW = Math.min(1, MIN_CROP_PX / srcW);
    const minH = Math.min(1, MIN_CROP_PX / srcH);

    if (handle === 'move') {
      const nx = Math.max(0, Math.min(1 - startCrop.w, startCrop.x + dxNorm));
      const ny = Math.max(0, Math.min(1 - startCrop.h, startCrop.y + dyNorm));
      state.crop = { x: nx, y: ny, w: startCrop.w, h: startCrop.h };
      renderCropUI();
      return;
    }

    let left = startCrop.x * srcW;
    let top = startCrop.y * srcH;
    let right = (startCrop.x + startCrop.w) * srcW;
    let bottom = (startCrop.y + startCrop.h) * srcH;
    const dxPx = dxNorm * srcW;
    const dyPx = dyNorm * srcH;

    if (handle.includes('w')) left = Math.max(0, Math.min(right - MIN_CROP_PX, left + dxPx));
    if (handle.includes('e')) right = Math.min(srcW, Math.max(left + MIN_CROP_PX, right + dxPx));
    if (handle.includes('n')) top = Math.max(0, Math.min(bottom - MIN_CROP_PX, top + dyPx));
    if (handle.includes('s')) bottom = Math.min(srcH, Math.max(top + MIN_CROP_PX, bottom + dyPx));

    if (state.cropRatio === '1:1') {
      const anchorX = handle.includes('w') ? right : left;
      const anchorY = handle.includes('n') ? bottom : top;
      const maxX = handle.includes('w') ? anchorX : srcW - anchorX;
      const maxY = handle.includes('n') ? anchorY : srcH - anchorY;
      const desired = Math.max(right - left, bottom - top);
      const side = Math.max(MIN_CROP_PX, Math.min(desired, maxX, maxY));

      if (handle.includes('w')) left = anchorX - side;
      else right = anchorX + side;

      if (handle.includes('n')) top = anchorY - side;
      else bottom = anchorY + side;
    }

    state.crop = {
      x: Math.max(0, left / srcW),
      y: Math.max(0, top / srcH),
      w: Math.max(minW, (right - left) / srcW),
      h: Math.max(minH, (bottom - top) / srcH),
    };
    renderCropUI();
  }

  for (const el of cropHandles) {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !state.cropEnabled) return;
      const rect = mediaBox.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      if (el.dataset.handle === 'move') el.classList.add('is-dragging');
      dragCtx = {
        handle: el.dataset.handle,
        startX: e.clientX,
        startY: e.clientY,
        boxW: rect.width,
        boxH: rect.height,
        startCrop: { ...state.crop },
      };
    });

    el.addEventListener('pointermove', (e) => {
      if (!dragCtx || !el.hasPointerCapture(e.pointerId)) return;
      const dxNorm = (e.clientX - dragCtx.startX) / dragCtx.boxW;
      const dyNorm = (e.clientY - dragCtx.startY) / dragCtx.boxH;
      applyCropResize(dragCtx.handle, dxNorm, dyNorm, dragCtx.startCrop);
    });

    el.addEventListener('lostpointercapture', () => {
      el.classList.remove('is-dragging');
      dragCtx = null;
    });

    // Hỗ trợ di chuyển khung cắt bằng phím mũi tên (chuẩn Accessibility)
    el.addEventListener('keydown', (e) => {
      if (!state.cropEnabled) return;
      const stepPx = e.shiftKey ? 2 : 12;
      const srcW = state.info?.width || 100;
      const srcH = state.info?.height || 100;
      const dx = (e.key === 'ArrowRight' ? stepPx : e.key === 'ArrowLeft' ? -stepPx : 0) / srcW;
      const dy = (e.key === 'ArrowDown' ? stepPx : e.key === 'ArrowUp' ? -stepPx : 0) / srcH;
      if (dx === 0 && dy === 0) return;
      e.preventDefault();
      applyCropResize(el.dataset.handle, dx, dy, { ...state.crop });
    });
  }

  // Điều khiển Trim
  startRangeEl.addEventListener('input', () => {
    const val = parseFloat(startRangeEl.value);
    state.start = Math.max(0, Math.min(val, state.end - MIN_CLIP_SEC));
    renderTrimUI();
    previewAtTime(state.start);
  });

  endRangeEl.addEventListener('input', () => {
    const val = parseFloat(endRangeEl.value);
    const dur = state.info?.duration || 1;
    state.end = Math.min(dur, Math.max(val, state.start + MIN_CLIP_SEC));
    renderTrimUI();
    previewAtTime(state.end);
  });

  // Phát thử đoạn đã cắt theo đúng tốc độ
  playBtn.addEventListener('click', () => {
    if (!state.file || !state.info) return;
    if (state.info.fmt === 'gif') {
      if (state.gifPlaying) {
        previewAtTime(state.start);
      } else {
        state.gifPlaying = true;
        gifImgEl.src = mediaUrl(state.file);
        renderPlayButton();
      }
      return;
    }

    if (state.playing) {
      videoEl.pause();
      state.playing = false;
      renderPlayButton();
      return;
    }

    videoEl.playbackRate = state.speed;
    if (videoEl.currentTime < state.start || videoEl.currentTime >= state.end - 0.04) {
      videoEl.currentTime = state.start;
    }
    videoEl
      .play()
      .then(() => {
        state.playing = true;
        renderPlayButton();
      })
      .catch(() => {});
  });

  videoEl.addEventListener('timeupdate', () => {
    if (!state.info || state.info.fmt !== 'mp4') return;
    if (state.playing && videoEl.currentTime >= state.end) {
      videoEl.currentTime = state.start;
    }
    timeReadoutEl.textContent = `${fmtSec(videoEl.currentTime)} / ${fmtSec(state.info.duration)}`;
  });

  videoEl.addEventListener('ended', () => {
    if (state.playing) {
      videoEl.currentTime = state.start;
      videoEl.play().catch(() => {});
    }
  });

  // Crop toggle & tỷ lệ
  cropToggleBtn.addEventListener('click', () => {
    state.cropEnabled = !state.cropEnabled;
    if (state.cropEnabled && state.crop.w >= 0.999 && state.crop.h >= 0.999) {
      // Thu nhẹ 6% mỗi cạnh khi bật lần đầu để người dùng nhìn rõ khung kéo ngay lập tức
      state.crop = { x: 0.06, y: 0.06, w: 0.88, h: 0.88 };
      if (state.cropRatio === '1:1') {
        applySquareRatioNow();
        return;
      }
    }
    renderCropUI();
  });

  for (const btn of cropRatioBtns) {
    btn.addEventListener('click', () => {
      state.cropRatio = btn.dataset.cropRatio || 'free';
      if (state.cropRatio === '1:1') {
        applySquareRatioNow();
      } else {
        renderCropUI();
      }
    });
  }

  cropResetBtn.addEventListener('click', () => {
    state.cropRatio = 'free';
    state.crop = { x: 0, y: 0, w: 1, h: 1 };
    renderCropUI();
  });

  // Tốc độ phát
  for (const btn of speedBtns) {
    btn.addEventListener('click', () => {
      if (state.saving) return;
      state.speed = Number(btn.dataset.speed) || 1;
      if (state.info?.fmt === 'mp4') {
        videoEl.playbackRate = state.speed;
      }
      renderOptionsUI();
      renderSummary();
    });
  }

  // Định dạng xuất MP4 / GIF
  for (const btn of outFmtBtns) {
    btn.addEventListener('click', () => {
      if (state.saving) return;
      state.outFmt = btn.dataset.outFmt || 'mp4';
      renderOptionsUI();
    });
  }

  async function saveEdit(overwrite) {
    if (!state.file || !state.info || state.saving) return;
    state.saving = true;
    stopPlayback();
    renderOptionsUI();
    setStatus(state.outFmt === 'gif' ? 'Đang xuất GIF...' : 'Đang xuất MP4...');

    const isCropped =
      state.cropEnabled &&
      (state.crop.x > 0.002 || state.crop.y > 0.002 || state.crop.w < 0.996 || state.crop.h < 0.996);

    try {
      const res = await apiPost('/_aoi/record/edit', {
        name: state.file.name,
        start: Number(state.start.toFixed(3)),
        end: Number(state.end.toFixed(3)),
        speed: state.speed,
        crop: isCropped ? state.crop : null,
        outputFmt: state.outFmt,
        overwrite: Boolean(overwrite),
      });
      state.saving = false;
      renderOptionsUI();
      setStatus('');
      window.AoiRecorder?.applyEditedResult?.(res.file, res.files, res.status);
      window.AoiApp?.showView?.('record');
    } catch (err) {
      state.saving = false;
      renderOptionsUI();
      setStatus(err?.message || 'Không thể lưu bản chỉnh sửa.', true);
    }
  }

  saveNewBtn.addEventListener('click', () => saveEdit(false));
  saveOverwriteBtn.addEventListener('click', () => saveEdit(true));

  backBtn.addEventListener('click', () => {
    if (state.saving) return;
    stopPlayback();
    window.AoiApp?.showView?.('record');
  });

  async function open(file) {
    if (!file) return;
    stopPlayback();
    state.file = file;
    state.info = null;
    state.speed = 1;
    state.outFmt = file.fmt === 'gif' ? 'gif' : 'mp4';
    state.cropEnabled = false;
    state.cropRatio = 'free';
    state.crop = { x: 0, y: 0, w: 1, h: 1 };
    state.saving = false;

    titleEl.textContent = file.name.replace(/^AoiMinato_/, '');
    titleEl.title = file.name;
    summaryBadgeEl.textContent = '...';
    setStatus('Đang đọc thông tin file...');
    renderCropUI();
    renderOptionsUI();

    const isGif = file.fmt === 'gif';
    videoEl.classList.toggle('hidden', isGif);
    gifImgEl.classList.toggle('hidden', !isGif);
    if (isGif) {
      videoEl.removeAttribute('src');
      state.gifPlaying = true;
      gifImgEl.src = mediaUrl(file);
    } else {
      gifImgEl.removeAttribute('src');
      videoEl.src = mediaUrl(file);
      videoEl.playbackRate = 1;
    }
    renderPlayButton();

    window.AoiApp?.showView?.('editor');

    try {
      const res = await fetch(
        `/_aoi/record/info/${encodeURIComponent(file.name)}?token=${encodeURIComponent(TOKEN)}`
      );
      const data = await res.json();
      if (!res.ok || !data?.ok || !data.info) {
        throw new Error(data?.error || 'Không đọc được file.');
      }
      state.info = data.info;
      state.start = 0;
      state.end = data.info.duration;
      setStatus('');
      renderTrimUI();
      renderCropUI();
      renderOptionsUI();
      renderPlayButton();
    } catch (err) {
      setStatus(err?.message || 'Không mở được trình chỉnh sửa.', true);
    }
  }

  window.AoiEditor = {
    open,
    stopPlayback,
  };
})();
