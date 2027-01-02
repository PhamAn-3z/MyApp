// Màn hình 4: Chỉnh sửa nhanh Video / GIF (Trim từng khung, Vòng lặp mượt, Crop, Speed, MP4 <-> GIF)
(() => {
  const BOOT = window.__AOI_BOOT__ || {};
  const TOKEN = BOOT.token || '';
  const MIN_CLIP_SEC = 0.05;
  const MIN_CROP_PX = 32;

  const editorViewEl = document.getElementById('editor-view');
  const backBtn = document.getElementById('editor-back-btn');
  const titleEl = document.getElementById('editor-title');
  const summaryBadgeEl = document.getElementById('editor-summary-badge');

  const mediaBox = document.getElementById('editor-media-box');
  const videoEl = document.getElementById('editor-video');
  const gifImgEl = document.getElementById('editor-gif-img');
  const cropOverlayEl = document.getElementById('editor-crop-overlay');
  const cropMaskEl = document.getElementById('editor-crop-mask');
  const cropBoxEl = document.getElementById('editor-crop-box');
  const cropHandles = [...cropBoxEl.querySelectorAll('[data-handle]')];

  const playBtn = document.getElementById('editor-play-btn');
  const playIconEl = document.getElementById('editor-play-icon');
  const playLabelEl = document.getElementById('editor-play-label');
  const timeReadoutEl = document.getElementById('editor-time-readout');
  const loopBtn = document.getElementById('editor-loop-btn');
  const loopHintEl = document.getElementById('editor-loop-hint');
  const loopTextEl = document.getElementById('editor-loop-text');
  const loopNavEl = document.getElementById('editor-loop-nav');
  const loopPrevBtn = document.getElementById('editor-loop-prev');
  const loopNextBtn = document.getElementById('editor-loop-next');
  const loopPosEl = document.getElementById('editor-loop-pos');
  const cropToggleBtn = document.getElementById('editor-crop-toggle');
  const cropBarEl = document.getElementById('editor-crop-bar');
  const cropRatioBtns = [...document.querySelectorAll('[data-crop-ratio]')];
  const cropResetBtn = document.getElementById('editor-crop-reset');
  const cropAutoBtn = document.getElementById('editor-crop-auto');

  const trimWindowEl = document.getElementById('editor-trim-window');
  const startRangeEl = document.getElementById('editor-start-range');
  const endRangeEl = document.getElementById('editor-end-range');
  const startPrevBtn = document.getElementById('editor-start-prev');
  const startNextBtn = document.getElementById('editor-start-next');
  const endPrevBtn = document.getElementById('editor-end-prev');
  const endNextBtn = document.getElementById('editor-end-next');
  const startValEl = document.getElementById('editor-start-val');
  const endValEl = document.getElementById('editor-end-val');

  const speedBtns = [...document.querySelectorAll('[data-speed]')];
  const outFmtBtns = [...document.querySelectorAll('[data-out-fmt]')];
  const fpsRowEl = document.getElementById('editor-fps-row');
  const fpsDefaultBtn = document.getElementById('editor-fps-default-btn');
  const fpsAutoBtn = document.getElementById('editor-fps-auto-btn');
  const fpsModeBtns = [fpsDefaultBtn, fpsAutoBtn].filter(Boolean);
  const fpsHintEl = document.getElementById('editor-fps-hint');

  const aiQuickBtns = [...document.querySelectorAll('[data-ai-quick]')];
  const aiGearBtn = document.getElementById('editor-ai-gear-btn');
  const aiHintEl = document.getElementById('editor-ai-hint');
  const aiInstallBox = document.getElementById('editor-ai-install-box');
  const aiInstallLabel = document.getElementById('editor-ai-install-label');
  const aiInstallBtn = document.getElementById('editor-ai-install-btn');
  const aiInstallCancelBtn = document.getElementById('editor-ai-install-cancel-btn');
  const aiDlTrack = document.getElementById('editor-ai-dl-track');
  const aiDlFill = document.getElementById('editor-ai-dl-fill');
  const aiPanelEl = document.getElementById('editor-ai-panel');
  const aiFactorBtns = [...document.querySelectorAll('[data-ai-factor]')];
  const aiModelSel = document.getElementById('editor-ai-model');
  const aiModelsDirBtn = document.getElementById('editor-ai-models-dir-btn');
  const aiGpuSel = document.getElementById('editor-ai-gpu');
  const aiDedupeEl = document.getElementById('editor-ai-dedupe');
  const aiSceneEl = document.getElementById('editor-ai-scene');
  const aiUhdEl = document.getElementById('editor-ai-uhd');
  const aiTtaEl = document.getElementById('editor-ai-tta');
  const aiAudioWrap = document.getElementById('editor-ai-audio-wrap');
  const aiAudioEl = document.getElementById('editor-ai-audio');
  const aiProgressBox = document.getElementById('editor-ai-progress-box');
  const aiProgressText = document.getElementById('editor-ai-progress-text');
  const aiProgressFill = document.getElementById('editor-ai-progress-fill');
  const aiCancelBtn = document.getElementById('editor-ai-cancel-btn');

  const saveNewBtn = document.getElementById('editor-save-new-btn');
  const saveOverwriteBtn = document.getElementById('editor-save-overwrite-btn');
  const statusEl = document.getElementById('editor-status');

  const state = {
    file: null,
    info: null, // { width, height, duration, fps, fmt, frameCount, frameTimes?, frameDurations? }
    start: 0,
    end: 1,
    startFrame: 0,
    endFrame: 0,
    speed: 1,
    outFmt: 'mp4',
    fpsMode: 'default', // 'default' | 'auto'
    fpsResult: null, // { effectiveFps, recommendedGifFps, containerFps, totalFrames, uniqueFrames, duplicateFrames, duplicateRatio, isStatic }
    detectingFps: false,
    aiStatus: BOOT.ai || {
      installed: false,
      models: [],
      defaultModel: 'rife-v4.6',
      gpus: [],
      defaultGpuId: 0,
      downloading: false,
      downloadPct: 0,
      downloadStage: '',
      downloadError: '',
      running: false,
      jobPct: 0,
      jobStage: '',
    },
    aiProbed: false,
    aiEnabled: false,
    aiPanelOpen: false,
    aiFactor: 2, // 2 | 3 | 4
    aiModel: 'rife-v4.6',
    aiGpuId: null,
    aiDedupe: true,
    aiSceneDetect: true,
    aiUhd: false,
    aiTta: false,
    aiKeepAudio: true,
    cropEnabled: false,
    cropRatio: 'free', // 'free' | '1:1'
    crop: { x: 0, y: 0, w: 1, h: 1 },
    playing: false,
    gifPlaying: true,
    gifNativePlaying: false,
    gifPlayFrame: 0,
    gifPlayTimer: null,
    gifPlaySession: 0,
    gifFrameBlobs: new Map(),
    gifFrameInflight: new Map(),
    saving: false,
    findingLoop: false,
    loopCandidates: [],
    loopIndex: -1,
    gifFrameTimer: null,
    overwriteConfirming: false,
    overwriteConfirmTimer: null,
  };

  function clearGifBlobCache() {
    for (const url of state.gifFrameBlobs.values()) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }
    state.gifFrameBlobs.clear();
    state.gifFrameInflight.clear();
  }

  function resetOverwriteConfirm() {
    if (state.overwriteConfirmTimer) {
      clearTimeout(state.overwriteConfirmTimer);
      state.overwriteConfirmTimer = null;
    }
    state.overwriteConfirming = false;
    saveOverwriteBtn.classList.remove('is-confirm');
    saveOverwriteBtn.textContent = 'Ghi đè';
  }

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

  function setLoopHint(text, isWarn = false, { posText = '', showNav = false } = {}) {
    if (!text) {
      loopTextEl.textContent = '';
      loopNavEl.classList.add('hidden');
      loopHintEl.classList.add('hidden');
      loopHintEl.classList.remove('is-warn');
      return;
    }
    loopTextEl.textContent = text;
    loopPosEl.textContent = posText;
    loopNavEl.classList.toggle('hidden', !showNav);
    loopHintEl.classList.remove('hidden');
    loopHintEl.classList.toggle('is-warn', isWarn);
  }

  function setFpsHint(text, isWarn = false) {
    if (!fpsHintEl) return;
    if (!text) {
      fpsHintEl.textContent = '';
      fpsHintEl.classList.add('hidden');
      fpsHintEl.classList.remove('is-warn');
      return;
    }
    fpsHintEl.textContent = text;
    fpsHintEl.classList.remove('hidden');
    fpsHintEl.classList.toggle('is-warn', isWarn);
  }

  function fmtFps(val) {
    const n = Number(val) || 0;
    return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, '');
  }

  function resetFpsDetection() {
    if (!state.fpsResult) return;
    state.fpsResult = null;
    setFpsHint('');
    renderOptionsUI();
    renderSummary();
  }

  function resetLoopCandidates() {
    resetOverwriteConfirm();
    state.loopCandidates = [];
    state.loopIndex = -1;
    setLoopHint('');
    resetFpsDetection();
  }

  function fmtSec(sec) {
    return `${Math.max(0, Number(sec) || 0).toFixed(2)}s`;
  }

  function isGifExactMode() {
    return Boolean(state.info?.fmt === 'gif' && Array.isArray(state.info.frameTimes) && state.info.frameTimes.length > 0);
  }

  function frameStepSec() {
    const fps = state.info?.fps || 15;
    return 1 / Math.max(1, fps);
  }

  function secToGifStartFrame(sec) {
    const times = state.info?.frameTimes || [0];
    let idx = 0;
    for (let i = 0; i < times.length; i++) {
      if (times[i] <= sec + 0.001) idx = i;
      else break;
    }
    return idx;
  }

  function secToGifEndFrame(sec, minIdx) {
    const times = state.info?.frameTimes || [0];
    const durs = state.info?.frameDurations || [0.067];
    let idx = minIdx;
    for (let i = minIdx; i < times.length; i++) {
      if (times[i] + durs[i] <= sec + 0.015) idx = i;
      else break;
    }
    return idx;
  }

  function gifFrameEndSec(idx) {
    const times = state.info?.frameTimes || [0];
    const durs = state.info?.frameDurations || [0.067];
    const clamped = Math.max(0, Math.min(times.length - 1, idx));
    return Number((times[clamped] + durs[clamped]).toFixed(3));
  }

  function mediaUrl(file) {
    return `/_aoi/record/media/${encodeURIComponent(file.name)}?token=${encodeURIComponent(TOKEN)}&v=${encodeURIComponent(file.mtime || 0)}`;
  }

  function gifFrameUrl(file, { tSec = 0, frameIndex = null } = {}) {
    const q =
      frameIndex !== null
        ? `frame=${encodeURIComponent(String(frameIndex))}`
        : `t=${encodeURIComponent(tSec.toFixed(3))}`;
    return `/_aoi/record/frame/${encodeURIComponent(file.name)}?${q}&token=${encodeURIComponent(TOKEN)}`;
  }

  function syncRangeCSS(input) {
    input.style.setProperty('--attr-min', input.min || '0');
    input.style.setProperty('--attr-max', input.max || '1');
    input.style.setProperty('--control-value', input.value);
    input.setAttribute('aria-valuetext', fmtSec(input.value));
  }

  function getActiveCropPayload() {
    if (!state.cropEnabled) return null;
    const isCropped =
      state.crop.x > 0.002 || state.crop.y > 0.002 || state.crop.w < 0.996 || state.crop.h < 0.996;
    return isCropped ? state.crop : null;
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
    const outDur = Math.max(0.05, (state.end - state.start) / state.speed);
    const dims = getOutputDimensions();
    const dimText = dims.w && dims.h ? ` · ${dims.w}×${dims.h}` : '';
    let midText = '';
    if (state.aiEnabled && state.info) {
      const cap = state.outFmt === 'gif' ? 30 : 120;
      const estFps = Math.max(1, Math.min(cap, Math.round(Number(state.info.fps || 30) * state.aiFactor * state.speed)));
      midText = ` · AI ${estFps}fps`;
    } else if (state.fpsMode === 'auto' && state.fpsResult) {
      const cap = state.outFmt === 'gif' ? 30 : 60;
      const outFps = Math.max(1, Math.min(cap, Number(state.fpsResult.effectiveFps || 15) * state.speed));
      midText = ` · ${fmtFps(Math.round(outFps * 10) / 10)}fps`;
    } else if (isGifExactMode()) {
      midText = ` · ${Math.max(1, state.endFrame - state.startFrame + 1)}f`;
    }
    summaryBadgeEl.textContent = `${outDur.toFixed(1)}s${midText}${dimText}`;
  }

  function renderTrimUI() {
    const dur = Math.max(MIN_CLIP_SEC, state.info?.duration || 1);
    const step = isGifExactMode() ? 0.01 : Number(Math.min(0.05, frameStepSec()).toFixed(3));
    startRangeEl.min = '0';
    startRangeEl.max = dur.toFixed(3);
    startRangeEl.step = String(step);
    endRangeEl.min = '0';
    endRangeEl.max = dur.toFixed(3);
    endRangeEl.step = String(step);

    startRangeEl.value = state.start.toFixed(3);
    endRangeEl.value = state.end.toFixed(3);
    startValEl.textContent = fmtSec(state.start);
    endValEl.textContent = fmtSec(state.end);
    syncRangeCSS(startRangeEl);
    syncRangeCSS(endRangeEl);

    const leftPct = (state.start / dur) * 100;
    const widthPct = Math.max(1, ((state.end - state.start) / dur) * 100);
    trimWindowEl.style.left = `${leftPct}%`;
    trimWindowEl.style.width = `${Math.min(100 - leftPct, widthPct)}%`;

    if (isGifExactMode()) {
      const totalF = state.info.frameTimes.length;
      timeReadoutEl.textContent = `#${state.startFrame + 1}–#${state.endFrame + 1} / ${totalF}`;
      startPrevBtn.disabled = state.saving || state.startFrame <= 0;
      startNextBtn.disabled = state.saving || state.startFrame >= state.endFrame;
      endPrevBtn.disabled = state.saving || state.endFrame <= state.startFrame;
      endNextBtn.disabled = state.saving || state.endFrame >= totalF - 1;
    } else {
      const cur = Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : state.start;
      timeReadoutEl.textContent = `${cur.toFixed(1)}s / ${dur.toFixed(1)}s`;
      startPrevBtn.disabled = state.saving || state.start <= 0.001;
      startNextBtn.disabled = state.saving || state.start + frameStepSec() >= state.end - 0.01;
      endPrevBtn.disabled = state.saving || state.end - frameStepSec() <= state.start + 0.01;
      endNextBtn.disabled = state.saving || state.end >= dur - 0.001;
    }
    renderSummary();
  }

  function renderCropUI() {
    cropToggleBtn.setAttribute('aria-pressed', String(state.cropEnabled));
    cropOverlayEl.classList.toggle('hidden', !state.cropEnabled);
    cropBarEl.classList.toggle('hidden', !state.cropEnabled);

    const leftPct = `${state.crop.x * 100}%`;
    const topPct = `${state.crop.y * 100}%`;
    const widthPct = `${state.crop.w * 100}%`;
    const heightPct = `${state.crop.h * 100}%`;

    cropBoxEl.style.left = leftPct;
    cropBoxEl.style.top = topPct;
    cropBoxEl.style.width = widthPct;
    cropBoxEl.style.height = heightPct;

    if (cropMaskEl) {
      cropMaskEl.style.left = leftPct;
      cropMaskEl.style.top = topPct;
      cropMaskEl.style.width = widthPct;
      cropMaskEl.style.height = heightPct;
    }

    for (const btn of cropRatioBtns) {
      btn.setAttribute('aria-checked', String(btn.dataset.cropRatio === state.cropRatio));
    }
    renderSummary();
  }

  function renderFpsUI(busy) {
    if (!fpsDefaultBtn || !fpsAutoBtn) return;
    const srcFmt = state.info?.fmt || state.file?.fmt || 'mp4';
    if (srcFmt === 'gif' && state.outFmt === 'gif') {
      const srcFps = state.info?.fps ? Math.round(Number(state.info.fps)) : 0;
      fpsDefaultBtn.textContent = srcFps ? `Gốc · ${srcFps}` : 'Gốc';
    } else if (state.outFmt === 'gif') {
      fpsDefaultBtn.textContent = '15 fps';
    } else {
      fpsDefaultBtn.textContent = '30 fps';
    }

    const cap = state.outFmt === 'gif' ? 30 : 60;
    const scaledOutFps = state.fpsResult
      ? Math.max(1, Math.min(cap, Math.round(Number(state.fpsResult.effectiveFps || 15) * state.speed * 10) / 10))
      : null;

    if (state.detectingFps) {
      fpsAutoBtn.textContent = 'Đang dò...';
    } else if (scaledOutFps !== null) {
      fpsAutoBtn.textContent = `Tự động · ${fmtFps(scaledOutFps)}`;
    } else {
      fpsAutoBtn.textContent = state.fpsMode === 'auto' ? 'Tự động ↻' : 'Tự động';
    }

    fpsDefaultBtn.setAttribute('aria-checked', String(state.fpsMode === 'default'));
    fpsAutoBtn.setAttribute('aria-checked', String(state.fpsMode === 'auto'));
    fpsDefaultBtn.disabled = busy || !state.info;
    fpsAutoBtn.disabled = busy || !state.info;

    if (state.fpsMode === 'auto' && state.fpsResult) {
      const r = state.fpsResult;
      const speedSuffix =
        !r.isStatic && Math.abs(state.speed - 1) > 0.01
          ? ` → xuất ${fmtFps(scaledOutFps)} fps (${state.speed}×)`
          : '';
      if (r.isStatic) {
        setFpsHint('Khung hình đứng yên · 1 fps', true);
      } else if (state.outFmt === 'gif' && Number(r.effectiveFps) * state.speed > 30) {
        setFpsHint(`Thực ${fmtFps(r.effectiveFps)} fps · xuất GIF tối đa 30 fps`);
      } else if (Number(r.duplicateRatio) >= 5) {
        setFpsHint(
          `Thực ${fmtFps(r.effectiveFps)} fps · bỏ ${Math.round(r.duplicateRatio)}% khung lặp (gốc ${fmtFps(r.containerFps)})${speedSuffix}`
        );
      } else {
        setFpsHint(`Thực ${fmtFps(r.effectiveFps)} fps · không có khung lặp${speedSuffix}`);
      }
    } else {
      setFpsHint('');
    }
  }

  function setAiHint(text, isWarn = false) {
    if (!aiHintEl) return;
    if (!text) {
      aiHintEl.textContent = '';
      aiHintEl.classList.add('hidden');
      aiHintEl.classList.remove('is-warn');
      return;
    }
    aiHintEl.textContent = text;
    aiHintEl.classList.remove('hidden');
    aiHintEl.classList.toggle('is-warn', isWarn);
  }

  function populateAiSelects() {
    const st = state.aiStatus || {};
    const models = Array.isArray(st.models) ? st.models : [];
    if (aiModelSel) {
      const prevVal = state.aiModel;
      aiModelSel.textContent = '';
      for (const m of models) {
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = m.label || m.id;
        aiModelSel.appendChild(opt);
      }
      if (models.some((m) => m.id === prevVal)) {
        state.aiModel = prevVal;
      } else if (models.length > 0) {
        state.aiModel = st.defaultModel || models[0].id;
      }
      aiModelSel.value = state.aiModel;
    }

    const gpus = Array.isArray(st.gpus) ? st.gpus : [];
    if (aiGpuSel) {
      aiGpuSel.textContent = '';
      for (const g of gpus) {
        const opt = document.createElement('option');
        opt.value = String(g.id);
        opt.textContent = g.name || `GPU ${g.id}`;
        aiGpuSel.appendChild(opt);
      }
      if (gpus.length > 0) {
        if (state.aiGpuId === null || !gpus.some((g) => Number(g.id) === Number(state.aiGpuId))) {
          state.aiGpuId = Number(st.defaultGpuId ?? gpus[0].id);
        }
        aiGpuSel.value = String(state.aiGpuId);
      }
    }
  }

  function renderAiUI(busy) {
    const st = state.aiStatus || {};
    const installed = Boolean(st.installed);
    const downloading = Boolean(st.downloading);

    // Ẩn hàng FPS thường khi AI FPS đang bật để tránh xung đột hai tùy chọn FPS
    if (fpsRowEl) fpsRowEl.classList.toggle('hidden', state.aiEnabled);
    if (state.aiEnabled) setFpsHint('');

    for (const btn of aiQuickBtns) {
      const val = Number(btn.dataset.aiQuick);
      const checked = val === 0 ? !state.aiEnabled : state.aiEnabled && state.aiFactor === val;
      btn.setAttribute('aria-checked', String(checked));
      btn.disabled = busy || downloading || !state.info;
    }
    if (aiGearBtn) {
      aiGearBtn.setAttribute('aria-expanded', String(state.aiPanelOpen));
      aiGearBtn.disabled = busy || !state.info;
    }

    // Khung tải lõi AI khi chưa cài (hiện nếu đang tải hoặc người dùng vừa bấm AI / ⚙)
    const showInstall = !installed && (downloading || state.aiPanelOpen || state.aiEnabled);
    if (aiInstallBox) {
      aiInstallBox.classList.toggle('hidden', !showInstall);
      if (showInstall) {
        if (downloading) {
          aiInstallLabel.textContent = st.downloadStage || 'Đang tải lõi AI RIFE...';
          aiInstallBtn.classList.add('hidden');
          aiInstallCancelBtn.classList.remove('hidden');
          aiDlTrack.classList.remove('hidden');
          aiDlFill.style.width = `${Math.max(4, Number(st.downloadPct) || 0)}%`;
        } else {
          aiInstallLabel.textContent = st.downloadError
            ? st.downloadError
            : 'Cần tải lõi AI RIFE 1 lần (~411 MB tải · chạy offline GPU)';
          aiInstallBtn.classList.remove('hidden');
          aiInstallBtn.disabled = busy;
          aiInstallCancelBtn.classList.add('hidden');
          aiDlTrack.classList.add('hidden');
        }
      }
    }

    // Bảng chuyên sâu ⚙ (chỉ bung khi đã có lõi AI)
    const showPanel = installed && state.aiPanelOpen;
    if (aiPanelEl) {
      aiPanelEl.classList.toggle('hidden', !showPanel);
      if (showPanel) {
        for (const btn of aiFactorBtns) {
          btn.setAttribute('aria-checked', String(Number(btn.dataset.aiFactor) === state.aiFactor));
          btn.disabled = busy;
        }
        if (aiModelSel) aiModelSel.disabled = busy;
        if (aiGpuSel) aiGpuSel.disabled = busy;
        if (aiModelsDirBtn) aiModelsDirBtn.disabled = busy;
        if (aiDedupeEl) {
          aiDedupeEl.checked = state.aiDedupe;
          aiDedupeEl.disabled = busy;
        }
        if (aiSceneEl) {
          aiSceneEl.checked = state.aiSceneDetect;
          aiSceneEl.disabled = busy;
        }
        if (aiUhdEl) {
          aiUhdEl.checked = state.aiUhd;
          aiUhdEl.disabled = busy;
        }
        if (aiTtaEl) {
          aiTtaEl.checked = state.aiTta;
          aiTtaEl.disabled = busy;
        }
        const canAudio = state.info?.fmt === 'mp4' && state.outFmt === 'mp4';
        if (aiAudioWrap) aiAudioWrap.classList.toggle('hidden', !canAudio);
        if (aiAudioEl) {
          aiAudioEl.checked = state.aiKeepAudio;
          aiAudioEl.disabled = busy || !canAudio;
        }
      }
    }

    // Gợi ý tóm tắt 1 dòng khi AI đang bật
    if (installed && state.aiEnabled && state.info) {
      const rawOutFps = Math.round(Number(state.info.fps || 30) * state.aiFactor * state.speed);
      const gpuObj = (st.gpus || []).find((g) => Number(g.id) === Number(state.aiGpuId));
      const gpuShort = gpuObj ? gpuObj.name.replace(/NVIDIA GeForce /i, '').replace(/ Laptop GPU/i, '') : 'GPU';
      if (state.outFmt === 'gif' && rawOutFps > 30) {
        setAiHint(`${state.aiModel} · ×${state.aiFactor} → GIF tối đa 30 fps (chọn MP4 để giữ ${Math.min(120, rawOutFps)} fps)`, true);
      } else {
        const cap = state.outFmt === 'gif' ? 30 : 120;
        const speedTag = Math.abs(state.speed - 1) > 0.01 ? ` (${state.speed}×)` : '';
        setAiHint(`${state.aiModel} · ×${state.aiFactor} → ${Math.min(cap, rawOutFps)} fps${speedTag} · ${gpuShort}`);
      }
    } else {
      setAiHint('');
    }

    // Thanh tiến độ trực tiếp + nút Hủy khi AI đang chạy
    const showJob = state.saving && state.aiEnabled;
    if (aiProgressBox) {
      aiProgressBox.classList.toggle('hidden', !showJob);
      if (showJob) {
        aiProgressText.textContent = st.jobStage || 'Đang chạy AI RIFE trên GPU...';
        aiProgressFill.style.width = `${Math.max(4, Number(st.jobPct) || 5)}%`;
      }
    }
  }

  function renderOptionsUI() {
    const busy = state.saving || state.findingLoop || state.detectingFps;
    for (const btn of speedBtns) {
      btn.setAttribute('aria-checked', String(Number(btn.dataset.speed) === state.speed));
      btn.disabled = busy;
    }
    for (const btn of outFmtBtns) {
      btn.setAttribute('aria-checked', String(btn.dataset.outFmt === state.outFmt));
      btn.disabled = busy;
    }
    renderFpsUI(busy);
    renderAiUI(busy);
    loopBtn.disabled = busy || !state.info;
    const aiBlocksSave = state.aiEnabled && (!state.aiStatus?.installed || state.aiStatus?.downloading);
    saveNewBtn.disabled = busy || !state.info || aiBlocksSave;
    saveOverwriteBtn.disabled = busy || !state.info || aiBlocksSave;
  }

  function renderPlayButton() {
    const isActive = state.info?.fmt === 'gif' ? state.gifPlaying : state.playing;
    playLabelEl.textContent = isActive ? 'Tạm dừng' : 'Phát thử';
    playIconEl.innerHTML = isActive
      ? '<rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect>'
      : '<path d="M8 5v14l11-7z"></path>';
  }

  function stopGifLoopTimer() {
    state.gifPlaySession += 1;
    if (state.gifPlayTimer) {
      clearTimeout(state.gifPlayTimer);
      state.gifPlayTimer = null;
    }
    state.gifNativePlaying = false;
  }

  function stopPlayback() {
    stopGifLoopTimer();
    if (state.gifFrameTimer) {
      clearTimeout(state.gifFrameTimer);
      state.gifFrameTimer = null;
    }
    if (!videoEl.paused) {
      videoEl.pause();
    }
    state.playing = false;
    state.gifPlaying = false;
    renderPlayButton();
  }

  function getGifFrameBlobUrl(idx) {
    const cached = state.gifFrameBlobs.get(idx);
    if (cached) return Promise.resolve(cached);
    const inflight = state.gifFrameInflight.get(idx);
    if (inflight) return inflight;
    const file = state.file;
    if (!file) return Promise.resolve('');
    const p = fetch(gifFrameUrl(file, { frameIndex: idx }))
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.blob();
      })
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        if (state.file !== file) {
          URL.revokeObjectURL(url);
          return '';
        }
        state.gifFrameBlobs.set(idx, url);
        return url;
      })
      .catch(() => '')
      .finally(() => state.gifFrameInflight.delete(idx));
    state.gifFrameInflight.set(idx, p);
    return p;
  }

  function startGifTrimmedPlayback() {
    if (!state.file || !isGifExactMode()) return;
    stopGifLoopTimer();
    if (state.gifFrameTimer) {
      clearTimeout(state.gifFrameTimer);
      state.gifFrameTimer = null;
    }
    const sessionId = state.gifPlaySession;
    state.gifPlaying = true;
    state.gifNativePlaying = false;
    renderPlayButton();

    const startIdx =
      state.gifPlayFrame >= state.startFrame && state.gifPlayFrame <= state.endFrame
        ? state.gifPlayFrame
        : state.startFrame;

    async function tick(frameIdx) {
      if (!state.gifPlaying || sessionId !== state.gifPlaySession || !state.file || !isGifExactMode()) return;
      const s = state.startFrame;
      const e = state.endFrame;
      const idx = frameIdx < s || frameIdx > e ? s : frameIdx;
      const span = Math.max(1, e - s + 1);

      // Nạp trước 4 khung tiếp theo trong RAM để vòng lặp phát mượt không giật
      for (let ahead = 1; ahead <= Math.min(4, span - 1); ahead++) {
        const nextPrefetch = s + ((idx - s + ahead) % span);
        getGifFrameBlobUrl(nextPrefetch);
      }

      const t0 = performance.now();
      const url = await getGifFrameBlobUrl(idx);
      if (!state.gifPlaying || sessionId !== state.gifPlaySession) return;
      if (url) {
        gifImgEl.src = url;
      }
      state.gifPlayFrame = idx;
      const totalF = state.info.frameTimes.length;
      timeReadoutEl.textContent = `#${idx + 1} (#${s + 1}–#${e + 1} / ${totalF})`;

      if (span <= 1) return;
      const rawDurMs = (state.info.frameDurations?.[idx] || 0.067) * 1000;
      const targetMs = Math.max(20, Math.round(rawDurMs / state.speed));
      const elapsed = performance.now() - t0;
      const waitMs = Math.max(8, Math.round(targetMs - elapsed));
      const nextIdx = idx >= e ? s : idx + 1;
      state.gifPlayTimer = setTimeout(() => tick(nextIdx), waitMs);
    }

    tick(startIdx);
  }

  function previewAtTime(tSec, { gifFrameIndex = null, immediate = false } = {}) {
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
      timeReadoutEl.textContent = `${tSec.toFixed(1)}s / ${state.info.duration.toFixed(1)}s`;
    } else {
      stopGifLoopTimer();
      state.gifPlaying = false;
      renderPlayButton();
      if (state.gifFrameTimer) clearTimeout(state.gifFrameTimer);
      const loadFrame = () => {
        if (!state.file) return;
        if (gifFrameIndex !== null) {
          state.gifPlayFrame = gifFrameIndex;
          getGifFrameBlobUrl(gifFrameIndex).then((url) => {
            if (url && !state.gifPlaying && state.gifPlayFrame === gifFrameIndex) {
              gifImgEl.src = url;
            }
          });
        } else {
          gifImgEl.src = gifFrameUrl(state.file, { tSec, frameIndex: null });
        }
      };
      if (immediate) loadFrame();
      else state.gifFrameTimer = setTimeout(loadFrame, 45);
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
    resetLoopCandidates();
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
      resetLoopCandidates();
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
    resetLoopCandidates();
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

  // Điều khiển Trim bằng thanh kéo
  startRangeEl.addEventListener('input', () => {
    const val = parseFloat(startRangeEl.value);
    resetLoopCandidates();
    if (isGifExactMode()) {
      const idx = Math.min(state.endFrame, secToGifStartFrame(val));
      state.startFrame = idx;
      state.start = state.info.frameTimes[idx];
      renderTrimUI();
      previewAtTime(state.start, { gifFrameIndex: idx });
    } else {
      state.start = Math.max(0, Math.min(val, state.end - MIN_CLIP_SEC));
      renderTrimUI();
      previewAtTime(state.start);
    }
  });

  endRangeEl.addEventListener('input', () => {
    const val = parseFloat(endRangeEl.value);
    const dur = state.info?.duration || 1;
    resetLoopCandidates();
    if (isGifExactMode()) {
      const idx = Math.max(state.startFrame, secToGifEndFrame(val, state.startFrame));
      state.endFrame = idx;
      state.end = gifFrameEndSec(idx);
      renderTrimUI();
      previewAtTime(state.info.frameTimes[idx], { gifFrameIndex: idx });
    } else {
      state.end = Math.min(dur, Math.max(val, state.start + MIN_CLIP_SEC));
      renderTrimUI();
      previewAtTime(Math.max(state.start, state.end - frameStepSec()));
    }
  });

  // Nhích chính xác từng khung hình (-1 / +1 frame) cho cả Đầu và Cuối
  function stepBoundary(which, delta) {
    if (!state.info || state.saving) return;
    resetLoopCandidates();

    if (isGifExactMode()) {
      const totalF = state.info.frameTimes.length;
      if (which === 'start') {
        const nextIdx = Math.max(0, Math.min(state.endFrame, state.startFrame + delta));
        state.startFrame = nextIdx;
        state.start = state.info.frameTimes[nextIdx];
        renderTrimUI();
        previewAtTime(state.start, { gifFrameIndex: nextIdx, immediate: true });
      } else {
        const nextIdx = Math.max(state.startFrame, Math.min(totalF - 1, state.endFrame + delta));
        state.endFrame = nextIdx;
        state.end = gifFrameEndSec(nextIdx);
        renderTrimUI();
        previewAtTime(state.info.frameTimes[nextIdx], { gifFrameIndex: nextIdx, immediate: true });
      }
      return;
    }

    const step = frameStepSec();
    const dur = state.info.duration;
    if (which === 'start') {
      state.start = Math.max(0, Math.min(state.end - step, Number((state.start + delta * step).toFixed(3))));
      renderTrimUI();
      previewAtTime(state.start, { immediate: true });
    } else {
      state.end = Math.min(dur, Math.max(state.start + step, Number((state.end + delta * step).toFixed(3))));
      renderTrimUI();
      previewAtTime(Math.max(state.start, state.end - step), { immediate: true });
    }
  }

  startPrevBtn.addEventListener('click', () => stepBoundary('start', -1));
  startNextBtn.addEventListener('click', () => stepBoundary('start', 1));
  endPrevBtn.addEventListener('click', () => stepBoundary('end', -1));
  endNextBtn.addEventListener('click', () => stepBoundary('end', 1));

  // Tự tìm vòng lặp mượt (Seamless Loop) — cắt dừng đúng ở khung B - 1 ngay trước khung trùng
  function applyLoopCandidate(index) {
    const cand = state.loopCandidates[index];
    if (!cand) return;
    state.loopIndex = index;

    if (isGifExactMode()) {
      const totalF = state.info.frameTimes.length;
      state.startFrame = Math.max(0, Math.min(totalF - 1, cand.startFrame));
      state.endFrame = Math.max(state.startFrame, Math.min(totalF - 1, cand.endFrame));
      state.start = state.info.frameTimes[state.startFrame];
      state.end = gifFrameEndSec(state.endFrame);
      renderTrimUI();
      previewAtTime(state.info.frameTimes[state.endFrame], {
        gifFrameIndex: state.endFrame,
        immediate: true,
      });
    } else {
      state.start = Math.max(0, cand.startSec);
      state.end = Math.min(state.info.duration, Math.max(state.start + MIN_CLIP_SEC, cand.endSec));
      renderTrimUI();
      previewAtTime(Math.max(state.start, state.end - frameStepSec()), { immediate: true });
    }

    const totalCands = state.loopCandidates.length;
    const isLow = cand.similarity < 80;
    resetFpsDetection();
    setLoopHint(`Khớp ${cand.similarity}% · ${cand.frameCount} khung`, isLow, {
      posText: `${index + 1}/${totalCands}`,
      showNav: totalCands > 1,
    });
  }

  loopPrevBtn.addEventListener('click', () => {
    const len = state.loopCandidates.length;
    if (len <= 1 || state.saving) return;
    applyLoopCandidate((state.loopIndex - 1 + len) % len);
  });

  loopNextBtn.addEventListener('click', () => {
    const len = state.loopCandidates.length;
    if (len <= 1 || state.saving) return;
    applyLoopCandidate((state.loopIndex + 1) % len);
  });

  loopBtn.addEventListener('click', async () => {
    if (!state.file || !state.info || state.findingLoop || state.saving) return;

    // Nếu đã có danh sách ứng viên từ vị trí Đầu hiện tại -> bấm tiếp để xoay vòng qua ứng viên kế
    if (state.loopCandidates.length > 1 && state.loopIndex >= 0) {
      const nextIndex = (state.loopIndex + 1) % state.loopCandidates.length;
      applyLoopCandidate(nextIndex);
      return;
    }

    state.findingLoop = true;
    renderOptionsUI();
    setStatus('Đang dò điểm vòng lặp mượt...');
    setLoopHint('');

    try {
      const res = await apiPost('/_aoi/record/find-loop', {
        name: state.file.name,
        start: Number(state.start.toFixed(3)),
        startFrame: isGifExactMode() ? state.startFrame : null,
        crop: getActiveCropPayload(),
      });
      const result = res?.result || {};
      const candidates = Array.isArray(result.candidates) ? result.candidates : [];
      setStatus('');

      if (candidates.length === 0) {
        setLoopHint(result.message || 'Chưa thấy điểm lặp khớp rõ ràng trong đoạn còn lại.', true);
      } else {
        state.loopCandidates = candidates;
        applyLoopCandidate(0);
      }
    } catch (err) {
      setStatus(err?.message || 'Không dò được vòng lặp.', true);
    } finally {
      state.findingLoop = false;
      renderOptionsUI();
    }
  });

  // Phát thử đoạn đã cắt theo đúng tốc độ (cả MP4 lẫn GIF)
  playBtn.addEventListener('click', () => {
    if (!state.file || !state.info) return;
    if (state.info.fmt === 'gif') {
      if (state.gifPlaying) {
        const stopIdx = isGifExactMode()
          ? Math.max(state.startFrame, Math.min(state.endFrame, state.gifPlayFrame))
          : null;
        previewAtTime(state.start, {
          gifFrameIndex: stopIdx,
          immediate: true,
        });
        renderTrimUI();
      } else if (isGifExactMode()) {
        startGifTrimmedPlayback();
      } else {
        state.gifPlaying = true;
        state.gifNativePlaying = true;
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
    timeReadoutEl.textContent = `${videoEl.currentTime.toFixed(1)}s / ${state.info.duration.toFixed(1)}s`;
  });

  videoEl.addEventListener('ended', () => {
    if (state.playing) {
      videoEl.currentTime = state.start;
      videoEl.play().catch(() => {});
    }
  });

  // Crop toggle & tỷ lệ (bắt đầu ở 100% ôm sát mép ảnh, không tự ý cắt bớt 12% nội dung)
  cropToggleBtn.addEventListener('click', () => {
    const prevCrop = getActiveCropPayload();
    state.cropEnabled = !state.cropEnabled;
    if (state.cropEnabled && state.cropRatio === '1:1') {
      applySquareRatioNow();
      return;
    }
    const nextCrop = getActiveCropPayload();
    if (Boolean(prevCrop) !== Boolean(nextCrop)) {
      resetLoopCandidates();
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
    resetLoopCandidates();
    renderCropUI();
  });

  // Tự cắt viền đen / viền 1 màu thừa quanh nội dung
  cropAutoBtn.addEventListener('click', async () => {
    if (!state.file || !state.info || state.saving || cropAutoBtn.disabled) return;
    cropAutoBtn.disabled = true;
    const prevText = cropAutoBtn.textContent;
    cropAutoBtn.textContent = 'Đang dò...';
    setStatus('');
    try {
      const res = await apiPost('/_aoi/record/detect-crop', {
        name: state.file.name,
        start: Number(state.start.toFixed(4)),
        end: Number(state.end.toFixed(4)),
        startFrame: isGifExactMode() ? state.startFrame : null,
        endFrame: isGifExactMode() ? state.endFrame : null,
      });
      const result = res?.result || {};
      if (result.found && result.crop) {
        state.cropRatio = 'free';
        state.crop = { ...result.crop };
        resetLoopCandidates();
        renderCropUI();
      } else {
        setStatus(result.reason || 'Không thấy viền thừa.');
      }
    } catch (err) {
      setStatus(err?.message || 'Không dò được viền.', true);
    } finally {
      cropAutoBtn.disabled = false;
      cropAutoBtn.textContent = prevText;
    }
  });

  // Tốc độ phát
  for (const btn of speedBtns) {
    btn.addEventListener('click', () => {
      if (state.saving) return;
      state.speed = Number(btn.dataset.speed) || 1;
      if (state.info?.fmt === 'mp4') {
        videoEl.playbackRate = state.speed;
      } else if (state.info?.fmt === 'gif' && state.gifPlaying && state.gifNativePlaying && isGifExactMode()) {
        // Chuyển sang phát từng khung trong RAM ngay khi đổi tốc độ lúc GIF gốc đang chạy
        startGifTrimmedPlayback();
      }
      renderOptionsUI();
      renderSummary();
    });
  }

  // Định dạng xuất MP4 / GIF
  for (const btn of outFmtBtns) {
    btn.addEventListener('click', () => {
      if (state.saving || state.detectingFps) return;
      state.outFmt = btn.dataset.outFmt || 'mp4';
      renderOptionsUI();
      renderSummary();
    });
  }

  // Tự dò FPS nội dung thực & bỏ khung hình lặp
  async function detectFps() {
    if (!state.file || !state.info || state.detectingFps || state.saving) return;
    state.detectingFps = true;
    renderOptionsUI();
    setStatus('');

    try {
      const res = await apiPost('/_aoi/record/detect-fps', {
        name: state.file.name,
        start: Number(state.start.toFixed(4)),
        end: Number(state.end.toFixed(4)),
        startFrame: isGifExactMode() ? state.startFrame : null,
        endFrame: isGifExactMode() ? state.endFrame : null,
        crop: getActiveCropPayload(),
      });
      state.fpsResult = res?.result || null;
      if (!state.fpsResult) {
        throw new Error('Không đọc được kết quả FPS.');
      }
    } catch (err) {
      state.fpsMode = 'default';
      state.fpsResult = null;
      setStatus(err?.message || 'Không dò được FPS.', true);
    } finally {
      state.detectingFps = false;
      renderOptionsUI();
      renderSummary();
    }
  }

  for (const btn of fpsModeBtns) {
    btn.addEventListener('click', () => {
      if (state.saving || state.findingLoop || state.detectingFps || !state.info) return;
      const mode = btn.dataset.fpsMode === 'auto' ? 'auto' : 'default';
      state.fpsMode = mode;
      if (mode === 'auto' && !state.fpsResult) {
        detectFps();
        return;
      }
      renderOptionsUI();
      renderSummary();
    });
  }

  async function refreshAiStatus() {
    try {
      const res = await fetch(`/_aoi/ai/status?token=${encodeURIComponent(TOKEN)}`);
      const data = await res.json();
      if (data?.ok && data.ai) {
        state.aiStatus = data.ai;
        state.aiProbed = true;
        populateAiSelects();
        renderOptionsUI();
        renderSummary();
      }
    } catch {
      // ignore
    }
  }

  for (const btn of aiQuickBtns) {
    btn.addEventListener('click', () => {
      if (state.saving || state.aiStatus?.downloading || !state.info) return;
      const val = Number(btn.dataset.aiQuick);
      if (val === 0) {
        state.aiEnabled = false;
      } else {
        state.aiEnabled = true;
        state.aiFactor = val;
        if (!state.aiStatus?.installed) {
          state.aiPanelOpen = false;
        }
      }
      renderOptionsUI();
      renderSummary();
    });
  }

  aiGearBtn?.addEventListener('click', () => {
    if (state.saving || !state.info) return;
    state.aiPanelOpen = !state.aiPanelOpen;
    if (state.aiPanelOpen && state.aiStatus?.installed && !state.aiEnabled) {
      state.aiEnabled = true;
    }
    if (state.aiPanelOpen && !state.aiProbed) {
      refreshAiStatus();
    }
    renderOptionsUI();
    renderSummary();
  });

  for (const btn of aiFactorBtns) {
    btn.addEventListener('click', () => {
      if (state.saving) return;
      state.aiEnabled = true;
      state.aiFactor = Number(btn.dataset.aiFactor) || 2;
      renderOptionsUI();
      renderSummary();
    });
  }

  aiModelSel?.addEventListener('change', () => {
    state.aiModel = aiModelSel.value || state.aiModel;
    renderOptionsUI();
  });

  aiGpuSel?.addEventListener('change', () => {
    state.aiGpuId = Number(aiGpuSel.value);
    renderOptionsUI();
  });

  aiModelsDirBtn?.addEventListener('click', () => {
    apiPost('/_aoi/ai/open-models-dir').catch(() => {});
  });

  aiDedupeEl?.addEventListener('change', () => {
    state.aiDedupe = Boolean(aiDedupeEl.checked);
  });
  aiSceneEl?.addEventListener('change', () => {
    state.aiSceneDetect = Boolean(aiSceneEl.checked);
  });
  aiUhdEl?.addEventListener('change', () => {
    state.aiUhd = Boolean(aiUhdEl.checked);
  });
  aiTtaEl?.addEventListener('change', () => {
    state.aiTta = Boolean(aiTtaEl.checked);
  });
  aiAudioEl?.addEventListener('change', () => {
    state.aiKeepAudio = Boolean(aiAudioEl.checked);
  });

  aiInstallBtn?.addEventListener('click', async () => {
    setStatus('');
    try {
      const res = await apiPost('/_aoi/ai/install');
      if (res?.ai) {
        state.aiStatus = res.ai;
        renderOptionsUI();
      }
    } catch (err) {
      setStatus(err?.message || 'Không bắt đầu tải được lõi AI.', true);
    }
  });

  aiInstallCancelBtn?.addEventListener('click', () => {
    apiPost('/_aoi/ai/cancel').catch(() => {});
  });

  aiCancelBtn?.addEventListener('click', () => {
    aiCancelBtn.disabled = true;
    aiProgressText.textContent = 'Đang hủy tác vụ AI...';
    apiPost('/_aoi/ai/cancel').catch(() => {});
  });

  async function saveEdit(overwrite) {
    if (!state.file || !state.info || state.saving) return;
    if (state.aiEnabled && !state.aiStatus?.installed) {
      setStatus('Chưa tải lõi AI RIFE. Bấm "Tải lõi AI" trước khi xuất.', true);
      return;
    }
    state.saving = true;
    if (aiCancelBtn) aiCancelBtn.disabled = false;
    stopPlayback();
    renderOptionsUI();
    setStatus(state.aiEnabled ? '' : state.outFmt === 'gif' ? 'Đang xuất GIF...' : 'Đang xuất MP4...');

    try {
      const isAutoFps = state.fpsMode === 'auto';
      const payload = {
        name: state.file.name,
        start: Number(state.start.toFixed(4)),
        end: Number(state.end.toFixed(4)),
        startFrame: isGifExactMode() ? state.startFrame : null,
        endFrame: isGifExactMode() ? state.endFrame : null,
        speed: state.speed,
        crop: getActiveCropPayload(),
        outputFmt: state.outFmt,
        overwrite: Boolean(overwrite),
        autoFps: isAutoFps,
        targetFps: isAutoFps && state.fpsResult ? Number(state.fpsResult.effectiveFps) : null,
      };
      if (state.aiEnabled) {
        payload.ai = {
          enabled: true,
          factor: state.aiFactor,
          model: state.aiModel,
          dedupe: state.aiDedupe,
          sceneDetect: state.aiSceneDetect,
          uhd: state.aiUhd,
          tta: state.aiTta,
          keepAudio: state.aiKeepAudio,
          gpuId: state.aiGpuId,
        };
      }
      const res = await apiPost('/_aoi/record/edit', payload);
      state.saving = false;
      renderOptionsUI();
      if (!res?.ok) {
        setStatus(res?.cancelled ? 'Đã hủy xuất AI.' : res?.error || 'Không thể lưu bản chỉnh sửa.', !res?.cancelled);
        return;
      }
      setStatus('');
      clearGifBlobCache();
      window.AoiRecorder?.applyEditedResult?.(res.file, res.files, res.status);
      window.AoiApp?.showView?.('record');
    } catch (err) {
      state.saving = false;
      renderOptionsUI();
      setStatus(err?.message || 'Không thể lưu bản chỉnh sửa.', true);
    }
  }

  saveNewBtn.addEventListener('click', () => {
    resetOverwriteConfirm();
    saveEdit(false);
  });

  // Ghi đè file gốc: yêu cầu xác nhận 2 chạm để tránh bấm nhầm mất file
  saveOverwriteBtn.addEventListener('click', () => {
    if (!state.file || !state.info || state.saving) return;
    if (!state.overwriteConfirming) {
      state.overwriteConfirming = true;
      saveOverwriteBtn.classList.add('is-confirm');
      saveOverwriteBtn.textContent = 'Chắc chắn ghi đè?';
      if (state.overwriteConfirmTimer) clearTimeout(state.overwriteConfirmTimer);
      state.overwriteConfirmTimer = setTimeout(resetOverwriteConfirm, 3500);
      return;
    }
    resetOverwriteConfirm();
    saveEdit(true);
  });

  backBtn.addEventListener('click', () => {
    if (state.saving) return;
    resetOverwriteConfirm();
    stopPlayback();
    clearGifBlobCache();
    window.AoiApp?.showView?.('record');
  });

  // Phím tắt Space phát/tạm dừng khi đang mở trình chỉnh sửa
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || !editorViewEl || editorViewEl.classList.contains('hidden')) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
    e.preventDefault();
    playBtn.click();
  });

  async function open(file) {
    if (!file) return;
    resetOverwriteConfirm();
    stopPlayback();
    clearGifBlobCache();
    state.file = file;
    state.info = null;
    state.speed = 1;
    state.outFmt = file.fmt === 'gif' ? 'gif' : 'mp4';
    state.fpsMode = 'default';
    state.fpsResult = null;
    state.detectingFps = false;
    state.aiEnabled = false;
    state.aiPanelOpen = false;
    state.cropEnabled = false;
    state.cropRatio = 'free';
    state.crop = { x: 0, y: 0, w: 1, h: 1 };
    state.gifPlayFrame = 0;
    state.saving = false;
    state.findingLoop = false;
    resetLoopCandidates();
    setFpsHint('');

    const displayName = file.displayName || file.name;
    titleEl.textContent = displayName.replace(/^AoiMinato_/, '');
    titleEl.title = file.path || displayName;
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
      state.gifNativePlaying = true;
      gifImgEl.src = mediaUrl(file);
    } else {
      gifImgEl.removeAttribute('src');
      state.gifPlaying = false;
      state.gifNativePlaying = false;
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
      if (isGifExactMode()) {
        state.startFrame = 0;
        state.endFrame = data.info.frameTimes.length - 1;
        state.start = data.info.frameTimes[0];
        state.end = gifFrameEndSec(state.endFrame);
      } else {
        state.startFrame = 0;
        state.endFrame = Math.max(0, (data.info.frameCount || 1) - 1);
        state.start = 0;
        state.end = data.info.duration;
      }
      setStatus('');
      renderTrimUI();
      renderCropUI();
      renderOptionsUI();
      renderPlayButton();
      if (!state.aiProbed) {
        refreshAiStatus();
      }
    } catch (err) {
      setStatus(err?.message || 'Không mở được trình chỉnh sửa.', true);
    }
  }

  function handleServerEvent(msg) {
    if (!msg || !msg.ai) return;
    if (
      msg.type === 'AI_STATUS' ||
      msg.type === 'AI_DOWNLOAD' ||
      msg.type === 'AI_DOWNLOAD_DONE' ||
      msg.type === 'AI_JOB_PROGRESS' ||
      msg.type === 'AI_JOB_DONE'
    ) {
      state.aiStatus = msg.ai;
      if (msg.type === 'AI_DOWNLOAD_DONE') {
        state.aiProbed = true;
        populateAiSelects();
        if (msg.error) {
          setStatus(msg.error, true);
        } else {
          setStatus('Đã cài xong lõi AI RIFE! Sẵn sàng dùng trên GPU.');
        }
      }
      renderOptionsUI();
      renderSummary();
    }
  }

  populateAiSelects();

  window.AoiEditor = {
    open,
    stopPlayback,
    handleServerEvent,
  };
})();
