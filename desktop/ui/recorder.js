// Giao diện & điều khiển tab Quay màn hình vùng chọn (MP4 / GIF) — tách riêng khỏi logic Dịch
(() => {
  const BOOT = window.__AOI_BOOT__ || {};
  const TOKEN = BOOT.token || '';

  const tabRecordBtn = document.getElementById('tab-record');
  const recordTabDot = document.getElementById('record-tab-dot');
  const fmtButtons = [...document.querySelectorAll('.record-fmt-btn')];
  const fmtMp4FpsEl = document.getElementById('fmt-mp4-fps');
  const fmtGifFpsEl = document.getElementById('fmt-gif-fps');
  const fpsGroupEl = document.getElementById('record-fps-group');
  const liveBannerEl = document.getElementById('record-live-banner');
  const timerEl = document.getElementById('record-timer');
  const liveMetaEl = document.getElementById('record-live-meta');
  const actionBtn = document.getElementById('record-action-btn');
  const actionLabelEl = document.getElementById('record-action-label');
  const lastBtn = document.getElementById('record-last-btn');
  const lastSizeEl = document.getElementById('record-last-size');
  const statusEl = document.getElementById('record-status');

  const previewCard = document.getElementById('record-preview-card');
  const previewNameEl = document.getElementById('record-preview-name');
  const previewStage = document.getElementById('record-preview-stage');
  const previewEditBtn = document.getElementById('record-preview-edit-btn');
  const previewOpenBtn = document.getElementById('record-preview-open-btn');
  const previewRevealBtn = document.getElementById('record-preview-reveal-btn');
  const previewCloseBtn = document.getElementById('record-preview-close-btn');

  const folderLabelEl = document.getElementById('record-folder-label');
  const importFileBtn = document.getElementById('record-import-file-btn');
  const pickFolderBtn = document.getElementById('record-pick-folder-btn');
  const openFolderBtn = document.getElementById('record-open-folder-btn');
  const emptyEl = document.getElementById('record-empty');
  const fileListEl = document.getElementById('record-file-list');

  const DEFAULT_FPS_OPTIONS = {
    mp4: [15, 24, 30, 60],
    gif: [10, 15, 24, 30],
  };

  let recStatus = BOOT.recorder || {
    state: 'idle',
    fmt: 'mp4',
    activeFmt: 'mp4',
    fps: 30,
    activeFps: 30,
    fpsByFmt: { mp4: 30, gif: 15 },
    fpsOptions: DEFAULT_FPS_OPTIONS,
    elapsed: 0,
    region: null,
    lastRegion: null,
    outputDir: '',
    lastFile: null,
  };
  let recFiles = Array.isArray(BOOT.recordings) ? BOOT.recordings : [];
  let previewFile = null;
  let timerId = null;
  let localStartMs = 0;
  let confirmDeleteName = '';
  let confirmTimerId = null;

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

  function formatDuration(sec) {
    const total = Math.max(0, Math.floor(sec));
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 1024) return `${bytes || 0} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function formatShortTime(mtimeSec) {
    if (!mtimeSec) return '';
    const d = new Date(mtimeSec * 1000);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    return `${hh}:${mm} · ${dd}/${mo}`;
  }

  function shortenPath(fullPath) {
    if (!fullPath) return 'Videos\\AoiMinato';
    const parts = fullPath.split(/[\\/]+/).filter(Boolean);
    if (parts.length <= 2) return fullPath;
    return `${parts[parts.length - 2]}\\${parts[parts.length - 1]}`;
  }

  function setRecordStatus(text, isError = false) {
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

  function stopTimer() {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  function syncTimer() {
    stopTimer();
    if (recStatus.state !== 'recording') return;
    localStartMs = performance.now() - (recStatus.elapsed || 0) * 1000;
    const renderTick = () => {
      const sec = (performance.now() - localStartMs) / 1000;
      timerEl.textContent = formatDuration(sec);
    };
    renderTick();
    timerId = setInterval(renderTick, 250);
  }

  function renderStatus() {
    const st = recStatus.state || 'idle';
    const isBusy = st !== 'idle';

    // Chấm đỏ trên tab Quay khi đang quay (giúp nhận biết ngay cả khi đang ở tab Dịch)
    recordTabDot?.classList.toggle('hidden', st !== 'recording' && st !== 'processing');
    if (tabRecordBtn) {
      tabRecordBtn.title = st === 'recording' ? 'Đang quay màn hình (Alt+R để dừng)' : '';
    }

    // Nút chọn định dạng MP4 / GIF + hiển thị FPS đã nhớ cho từng định dạng
    const curFmt = recStatus.fmt === 'gif' ? 'gif' : 'mp4';
    const fpsByFmt = recStatus.fpsByFmt || { mp4: 30, gif: 15 };
    const mp4Fps = Number(fpsByFmt.mp4) || 30;
    const gifFps = Number(fpsByFmt.gif) || 15;
    if (fmtMp4FpsEl) fmtMp4FpsEl.textContent = `${mp4Fps} fps`;
    if (fmtGifFpsEl) fmtGifFpsEl.textContent = `${gifFps} fps`;

    for (const btn of fmtButtons) {
      const checked = btn.dataset.fmt === curFmt;
      btn.setAttribute('aria-checked', String(checked));
      btn.disabled = isBusy;
    }

    // Dải chọn FPS cho định dạng đang chọn (MP4: 15/24/30/60, GIF: 10/15/24/30)
    if (fpsGroupEl) {
      const opts = recStatus.fpsOptions?.[curFmt] || DEFAULT_FPS_OPTIONS[curFmt];
      const activeVal = Number(recStatus.fps) || (curFmt === 'gif' ? gifFps : mp4Fps);
      fpsGroupEl.textContent = '';
      for (const val of opts) {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'editor-pill-opt';
        pill.setAttribute('role', 'radio');
        pill.setAttribute('aria-checked', String(val === activeVal));
        pill.disabled = isBusy;
        pill.textContent = String(val);
        pill.title = `Quay ${curFmt.toUpperCase()} ở ${val} khung hình/giây`;
        pill.addEventListener('click', async () => {
          if (recStatus.state !== 'idle' || val === activeVal) return;
          try {
            const res = await apiPost('/_aoi/record/config', { fmt: curFmt, fps: val });
            if (res.status) recStatus = res.status;
            setRecordStatus('');
            renderStatus();
          } catch (err) {
            setRecordStatus(err?.message || 'Không đổi được FPS.', true);
          }
        });
        fpsGroupEl.appendChild(pill);
      }
    }

    // Banner đếm giờ khi đang quay
    if (st === 'recording') {
      liveBannerEl.classList.remove('hidden');
      const r = recStatus.region;
      const sizeText = r ? `${r.width} × ${r.height}` : '';
      const fmtText = (recStatus.activeFmt || curFmt).toUpperCase();
      const fpsText = `${Number(recStatus.activeFps || recStatus.fps) || 30} fps`;
      liveMetaEl.textContent = sizeText ? `${sizeText} · ${fmtText} · ${fpsText}` : `${fmtText} · ${fpsText}`;
      syncTimer();
    } else {
      liveBannerEl.classList.add('hidden');
      stopTimer();
    }

    // Nút chính
    actionBtn.classList.remove('is-cancel', 'is-recording');
    actionBtn.disabled = st === 'processing';
    if (st === 'selecting') {
      actionBtn.classList.add('is-cancel');
      actionLabelEl.textContent = '✕ Hủy chọn vùng';
    } else if (st === 'recording') {
      actionBtn.classList.add('is-recording');
      actionLabelEl.textContent = 'Dừng quay (Alt+R)';
    } else if (st === 'processing') {
      actionLabelEl.textContent = 'Đang tạo GIF...';
    } else {
      actionLabelEl.textContent = 'Chọn vùng & Quay (Alt+R)';
    }

    // Nút quay nhanh vùng cũ
    if (st === 'idle' && recStatus.lastRegion) {
      lastSizeEl.textContent = `${recStatus.lastRegion.width}×${recStatus.lastRegion.height}`;
      lastBtn.classList.remove('hidden');
      lastBtn.disabled = false;
    } else {
      lastBtn.classList.add('hidden');
    }

    // Thư mục lưu
    folderLabelEl.textContent = shortenPath(recStatus.outputDir);
    folderLabelEl.title = recStatus.outputDir || '';
  }

  function mediaUrlFor(file) {
    return `/_aoi/record/media/${encodeURIComponent(file.name)}?token=${encodeURIComponent(TOKEN)}&v=${encodeURIComponent(file.mtime || 0)}`;
  }

  function closePreview() {
    previewFile = null;
    previewCard.classList.add('hidden');
    previewStage.textContent = '';
    renderFiles();
  }

  function labelForFile(file) {
    const raw = file?.displayName || file?.name || '';
    return raw.replace(/^AoiMinato_/, '');
  }

  function openPreview(file) {
    if (!file) {
      closePreview();
      return;
    }
    previewFile = file;
    previewNameEl.textContent = `${file.displayName || file.name} · ${formatBytes(file.sizeBytes)}`;
    previewNameEl.title = file.path || file.name;
    previewStage.textContent = '';

    if (file.fmt === 'gif') {
      const img = document.createElement('img');
      img.className = 'record-preview-media';
      img.src = mediaUrlFor(file);
      img.alt = file.name;
      previewStage.appendChild(img);
    } else {
      const video = document.createElement('video');
      video.className = 'record-preview-media';
      video.src = mediaUrlFor(file);
      video.controls = true;
      video.muted = true;
      video.playsInline = true;
      video.preload = 'metadata';
      previewStage.appendChild(video);
    }

    previewCard.classList.remove('hidden');
    renderFiles();
  }

  function makeSvgIcon(pathD, filled = false) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', '13');
    svg.setAttribute('height', '13');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    if (filled) {
      svg.setAttribute('fill', 'currentColor');
    } else {
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '2');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
    }
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', pathD);
    svg.appendChild(p);
    return svg;
  }

  function resetConfirmDelete() {
    confirmDeleteName = '';
    if (confirmTimerId) {
      clearTimeout(confirmTimerId);
      confirmTimerId = null;
    }
  }

  function renderFiles() {
    fileListEl.textContent = '';
    emptyEl.classList.toggle('hidden', recFiles.length > 0);

    for (const file of recFiles) {
      const li = document.createElement('li');
      li.className = `record-file-item ${previewFile?.name === file.name ? 'is-selected' : ''}`.trim();

      const mainBtn = document.createElement('button');
      mainBtn.type = 'button';
      mainBtn.className = 'record-file-main';
      mainBtn.title = 'Xem nhanh trong ứng dụng';
      mainBtn.addEventListener('click', () => {
        if (previewFile?.name === file.name) {
          closePreview();
        } else {
          openPreview(file);
        }
      });

      const badge = document.createElement('span');
      badge.className = `record-fmt-badge ${file.fmt === 'gif' ? 'is-gif' : ''}`.trim();
      badge.textContent = (file.fmt || 'mp4').toUpperCase();

      const info = document.createElement('span');
      info.className = 'record-file-info';

      const nameEl = document.createElement('span');
      nameEl.className = 'record-file-name';
      nameEl.textContent = labelForFile(file);

      const metaEl = document.createElement('span');
      metaEl.className = 'record-file-meta';
      const extTag = file.isExternal ? ' · Ngoài' : '';
      metaEl.textContent = `${formatBytes(file.sizeBytes)} · ${formatShortTime(file.mtime)}${extTag}`;

      info.append(nameEl, metaEl);
      mainBtn.append(badge, info);

      const actions = document.createElement('div');
      actions.className = 'record-file-actions';
      const niceName = file.displayName || file.name;

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'icon-btn copy-btn';
      editBtn.setAttribute('aria-label', `Sửa ${niceName}`);
      editBtn.title = 'Cắt / Crop / Tốc độ / MP4↔GIF';
      editBtn.appendChild(makeSvgIcon('M12 20h9M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z'));
      editBtn.addEventListener('click', () => {
        window.AoiEditor?.open?.(file);
      });

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'icon-btn copy-btn';
      openBtn.setAttribute('aria-label', `Mở ${niceName}`);
      openBtn.title = 'Mở ngoài';
      openBtn.appendChild(makeSvgIcon('M8 5v14l11-7z', true));
      openBtn.addEventListener('click', () => {
        apiPost('/_aoi/record/open', { name: file.name }).catch((err) => {
          setRecordStatus(err?.message || 'Không mở được file.', true);
        });
      });

      const revealBtn = document.createElement('button');
      revealBtn.type = 'button';
      revealBtn.className = 'icon-btn copy-btn';
      revealBtn.setAttribute('aria-label', `Hiện ${niceName} trong thư mục`);
      revealBtn.title = 'Hiện trong thư mục';
      revealBtn.appendChild(makeSvgIcon('M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z'));
      revealBtn.addEventListener('click', () => {
        apiPost('/_aoi/record/reveal', { name: file.name }).catch((err) => {
          setRecordStatus(err?.message || 'Không mở được thư mục.', true);
        });
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      const isConfirm = confirmDeleteName === file.name;
      delBtn.className = `icon-btn copy-btn record-del-btn ${isConfirm ? 'is-confirm' : ''}`.trim();
      delBtn.setAttribute('aria-label', isConfirm ? `Xác nhận xóa ${niceName}` : `Xóa ${niceName}`);
      delBtn.title = isConfirm ? 'Bấm lần nữa để xóa' : 'Xóa file';
      if (isConfirm) {
        delBtn.textContent = 'Xóa?';
      } else {
        delBtn.appendChild(makeSvgIcon('M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14'));
      }
      delBtn.addEventListener('click', async () => {
        if (confirmDeleteName !== file.name) {
          resetConfirmDelete();
          confirmDeleteName = file.name;
          renderFiles();
          confirmTimerId = setTimeout(() => {
            confirmDeleteName = '';
            renderFiles();
          }, 3000);
          return;
        }
        resetConfirmDelete();
        try {
          const res = await apiPost('/_aoi/record/delete', { name: file.name });
          if (previewFile?.name === file.name) closePreview();
          if (Array.isArray(res.files)) recFiles = res.files;
          if (res.status) recStatus = res.status;
          renderStatus();
          renderFiles();
        } catch (err) {
          setRecordStatus(err?.message || 'Không xóa được file.', true);
        }
      });

      actions.append(editBtn, openBtn, revealBtn, delBtn);
      li.append(mainBtn, actions);
      fileListEl.appendChild(li);
    }
  }

  // Chọn định dạng MP4 / GIF
  for (const btn of fmtButtons) {
    btn.addEventListener('click', async () => {
      if (recStatus.state !== 'idle') return;
      const nextFmt = btn.dataset.fmt;
      if (!nextFmt || nextFmt === recStatus.fmt) return;
      try {
        const res = await apiPost('/_aoi/record/config', { fmt: nextFmt });
        if (res.status) recStatus = res.status;
        setRecordStatus('');
        renderStatus();
      } catch (err) {
        setRecordStatus(err?.message || 'Không đổi được định dạng.', true);
      }
    });
  }

  // Nút chính: Chọn vùng & Quay / Hủy chọn / Dừng quay
  actionBtn.addEventListener('click', async () => {
    const st = recStatus.state;
    setRecordStatus('');
    if (st === 'selecting' || st === 'recording') {
      try {
        const res = await apiPost('/_aoi/record/stop');
        if (res.status) recStatus = res.status;
        renderStatus();
      } catch (err) {
        setRecordStatus(err?.message || 'Không dừng được.', true);
      }
      return;
    }
    if (st !== 'idle') return;

    actionBtn.disabled = true;
    try {
      const res = await apiPost('/_aoi/record/start', { fmt: recStatus.fmt, fps: recStatus.fps });
      if (res.status) recStatus = res.status;
      if (!res.ok) {
        setRecordStatus(res.error || 'Không mở được khung chọn vùng.', true);
      }
      renderStatus();
    } catch (err) {
      setRecordStatus(err?.message || 'Lỗi kết nối backend cục bộ.', true);
    } finally {
      renderStatus();
    }
  });

  // Quay nhanh đúng vùng cũ
  lastBtn.addEventListener('click', async () => {
    if (recStatus.state !== 'idle' || !recStatus.lastRegion) return;
    setRecordStatus('');
    lastBtn.disabled = true;
    try {
      const res = await apiPost('/_aoi/record/start', {
        fmt: recStatus.fmt,
        fps: recStatus.fps,
        useLastRegion: true,
      });
      if (res.status) recStatus = res.status;
      if (!res.ok) {
        setRecordStatus(res.error || 'Không quay lại được vùng cũ.', true);
      }
    } catch (err) {
      setRecordStatus(err?.message || 'Lỗi bắt đầu quay.', true);
    } finally {
      renderStatus();
    }
  });

  importFileBtn?.addEventListener('click', async () => {
    importFileBtn.disabled = true;
    setRecordStatus('');
    try {
      const res = await apiPost('/_aoi/record/import-file');
      if (res?.cancelled) return;
      if (Array.isArray(res.files)) {
        recFiles = res.files;
        renderFiles();
      }
      if (res?.file) {
        window.AoiEditor?.open?.(res.file);
      }
    } catch (err) {
      setRecordStatus(err?.message || 'Không mở được file.', true);
    } finally {
      importFileBtn.disabled = false;
    }
  });

  pickFolderBtn.addEventListener('click', async () => {
    pickFolderBtn.disabled = true;
    try {
      const res = await apiPost('/_aoi/record/pick-folder');
      if (res.status) recStatus = res.status;
      if (Array.isArray(res.files)) {
        recFiles = res.files;
        if (previewFile && !recFiles.some((f) => f.name === previewFile.name)) {
          closePreview();
        }
      }
      renderStatus();
      renderFiles();
    } catch (err) {
      setRecordStatus(err?.message || 'Không đổi được thư mục.', true);
    } finally {
      pickFolderBtn.disabled = false;
    }
  });

  openFolderBtn.addEventListener('click', () => {
    apiPost('/_aoi/record/open-folder').catch((err) => {
      setRecordStatus(err?.message || 'Không mở được thư mục.', true);
    });
  });

  previewEditBtn?.addEventListener('click', () => {
    if (!previewFile) return;
    window.AoiEditor?.open?.(previewFile);
  });

  previewOpenBtn.addEventListener('click', () => {
    if (!previewFile) return;
    apiPost('/_aoi/record/open', { name: previewFile.name }).catch(() => {});
  });

  previewRevealBtn.addEventListener('click', () => {
    if (!previewFile) return;
    apiPost('/_aoi/record/reveal', { name: previewFile.name }).catch(() => {});
  });

  previewCloseBtn.addEventListener('click', closePreview);

  // Nhận sự kiện SSE đẩy từ app.js
  function handleServerEvent(msg) {
    if (!msg) return;
    if (msg.type === 'RECORD_STATE') {
      if (msg.status) recStatus = msg.status;
      if (msg.error) {
        setRecordStatus(msg.error, true);
      } else if (recStatus.state === 'processing') {
        setRecordStatus('Đang tối ưu bảng màu GIF...');
      } else if (recStatus.state === 'idle') {
        setRecordStatus('');
      }
      renderStatus();
      return;
    }
    if (msg.type === 'RECORD_SAVED') {
      if (msg.status) recStatus = msg.status;
      if (Array.isArray(msg.files)) recFiles = msg.files;
      setRecordStatus(msg.file ? `Đã lưu ${msg.file.name} (${formatBytes(msg.file.sizeBytes)})` : '');
      renderStatus();
      if (msg.file) {
        openPreview(msg.file);
      } else {
        renderFiles();
      }
    }
  }

  async function refresh() {
    try {
      const res = await fetch(`/_aoi/record/status?token=${encodeURIComponent(TOKEN)}`);
      const data = await res.json();
      if (data?.ok) {
        if (data.status) recStatus = data.status;
        if (Array.isArray(data.files)) recFiles = data.files;
        renderStatus();
        renderFiles();
      }
    } catch {
      // ignore
    }
  }

  function applyEditedResult(file, files, status) {
    if (status) recStatus = status;
    if (Array.isArray(files)) recFiles = files;
    setRecordStatus(file ? `Đã lưu ${file.displayName || file.name} (${formatBytes(file.sizeBytes)})` : '');
    renderStatus();
    if (file) {
      openPreview(file);
    } else {
      renderFiles();
    }
  }

  // Khởi tạo giao diện tức thì từ __AOI_BOOT__
  renderStatus();
  renderFiles();

  window.AoiRecorder = {
    handleServerEvent,
    refresh,
    applyEditedResult,
    isSelecting: () => recStatus.state === 'selecting',
    cancelSelecting: () => apiPost('/_aoi/record/stop').catch(() => {}),
  };
})();
