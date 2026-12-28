const translateView = document.getElementById('translate-view');
const settingsView = document.getElementById('settings-view');

const sourceLangEl = document.getElementById('source-lang');
const targetLangEl = document.getElementById('target-lang');
const swapBtn = document.getElementById('swap-btn');
const captureBtn = document.getElementById('capture-btn');
const clearBtn = document.getElementById('clear-btn');
const statusEl = document.getElementById('status');

const openSettingsBtn = document.getElementById('open-settings-btn');
const backBtn = document.getElementById('back-btn');
const keyDot = document.getElementById('key-dot');

const sourcePane = document.getElementById('source-pane');
const originalTextEl = document.getElementById('original-text');
const previewImg = document.getElementById('preview-img');
const resultMeta = document.getElementById('result-meta');
const speedBadge = document.getElementById('speed-badge');
const translatedTextEl = document.getElementById('translated-text');
const bilingualListEl = document.getElementById('bilingual-list');
const readingBlock = document.getElementById('reading-block');
const copyBtn = document.getElementById('copy-btn');
const bilingualClearBtn = document.getElementById('bilingual-clear-btn');
const copyFeedback = document.getElementById('copy-feedback');

const activeModelNameEl = document.getElementById('active-model-name');
const rpmItem = document.getElementById('rpm-item');
const rpmVal = document.getElementById('rpm-val');
const rpmRing = document.getElementById('rpm-ring');
const tpmItem = document.getElementById('tpm-item');
const tpmVal = document.getElementById('tpm-val');
const tpmRing = document.getElementById('tpm-ring');
const rpdItem = document.getElementById('rpd-item');
const rpdVal = document.getElementById('rpd-val');
const rpdRing = document.getElementById('rpd-ring');
const chainCapEl = document.getElementById('chain-cap');
const syncChainBtn = document.getElementById('sync-chain-btn');
const chainListEl = document.getElementById('chain-list');

const apiKeyEl = document.getElementById('api-key');
const displayModeEl = document.getElementById('display-mode');
const saveSettingsBtn = document.getElementById('save-settings-btn');
const reloadExtBtn = document.getElementById('reload-ext-btn');
const settingsStatusEl = document.getElementById('settings-status');

// Chuỗi 5 model dự phòng với đúng hạn mức Free Tier thực tế của tài khoản
const DEFAULT_CHAIN = [
  { id: 'gemini-3.5-flash-lite', shortName: '3.5 Flash Lite', rpmLimit: 15, tpmLimit: 250000, rpdLimit: 500 },
  { id: 'gemini-3.1-flash-lite', shortName: '3.1 Flash Lite', rpmLimit: 15, tpmLimit: 250000, rpdLimit: 500 },
  { id: 'gemma-4-26b-a4b-it', shortName: 'Gemma 4 26B', rpmLimit: 30, tpmLimit: 16000, rpdLimit: 14400 },
  { id: 'gemma-4-31b-it', shortName: 'Gemma 4 31B', rpmLimit: 30, tpmLimit: 16000, rpdLimit: 14400 },
  { id: 'gemini-3.8-flash', shortName: '3.8 Flash', rpmLimit: 5, tpmLimit: 250000, rpdLimit: 20 },
];

const MODEL_TIMEOUT_MS = 15000;
const WINDOW_MS = 60000;
const CHAIN_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000;

let activeChain = [...DEFAULT_CHAIN];
let retiredModels = new Set();
let lastUsedModelId = activeChain[0].id;
let lastRendered = null;

function getModelMeta(id) {
  return activeChain.find((m) => m.id === id) || activeChain[0];
}

// Tạo thông tin ngắn gọn & hạn mức ước tính cho các model mới tự phát hiện từ API
function buildModelMeta(id) {
  const known = DEFAULT_CHAIN.find((m) => m.id === id);
  if (known) return { ...known };

  const lower = id.toLowerCase();
  if (lower.startsWith('gemma-')) {
    const shortName = id
      .replace(/^gemma-/, 'Gemma ')
      .replace(/-a\d+b-it$/i, '')
      .replace(/-it$/i, '')
      .replace(/-/g, ' ')
      .replace(/\b(\d+b)\b/i, (m) => m.toUpperCase());
    return { id, shortName, rpmLimit: 30, tpmLimit: 16000, rpdLimit: 14400 };
  }

  const isLite = lower.includes('flash-lite');
  const shortName = id
    .replace(/^gemini-/, '')
    .replace(/-latest$/, ' Latest')
    .replace(/-/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
  return {
    id,
    shortName,
    rpmLimit: isLite ? 15 : 5,
    tpmLimit: 250000,
    rpdLimit: isLite ? 500 : 20,
  };
}

// Tự quét /v1beta/models (0 token) để phát hiện model bị Google thu hồi & thay thế bằng bản mới nhất
async function syncModelChain(apiKey, { force = false } = {}) {
  if (!apiKey) return;

  const { lastChainSyncTs = 0 } = await chrome.storage.local.get('lastChainSyncTs');
  if (!force && Date.now() - lastChainSyncTs < CHAIN_SYNC_INTERVAL_MS) return;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
    );
    if (!res.ok) return;

    const data = await res.json();
    const liveIds = (data.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => (m.name || '').replace(/^models\//, ''));
    const liveSet = new Set(liveIds);

    const eligible = liveIds.filter((id) => {
      const lower = id.toLowerCase();
      return (
        (lower.startsWith('gemini-') || lower.startsWith('gemma-')) &&
        !lower.includes('embedding') &&
        !lower.includes('tts') &&
        !lower.includes('imagen') &&
        !lower.includes('image') &&
        !lower.includes('audio') &&
        !lower.includes('video') &&
        !lower.includes('omni') &&
        !lower.includes('robotics') &&
        !lower.includes('computer-use') &&
        !lower.includes('preview') &&
        !lower.includes('exp') &&
        !lower.includes('thinking') &&
        !lower.includes('pro') &&
        !lower.includes('ultra') &&
        !lower.includes('hydrogen') &&
        !lower.includes('2.0') &&
        !lower.includes('2.5')
      );
    });

    const sortNewest = (arr) => [...arr].sort((a, b) => b.localeCompare(a));
    // Tách bản có số phiên bản cụ thể khỏi alias -latest để tránh trùng 2 dòng cùng trỏ về 1 model (cùng quota RPM)
    const numberedFlashLites = sortNewest(
      eligible.filter((id) => id.includes('flash-lite') && !id.endsWith('-latest'))
    );
    // Ưu tiên Gemma 26B (MoE nhanh hơn) trước 31B (Dense)
    const gemmas = sortNewest(eligible.filter((id) => id.startsWith('gemma-'))).sort((a, b) => {
      if (a.includes('26b') && !b.includes('26b')) return -1;
      if (!a.includes('26b') && b.includes('26b')) return 1;
      return b.localeCompare(a);
    });
    const numberedFlashes = sortNewest(
      eligible.filter((id) => id.includes('flash') && !id.includes('flash-lite') && !id.endsWith('-latest'))
    );

    const nextIds = [];
    const addIfLive = (id) => {
      if (id && liveSet.has(id) && !retiredModels.has(id) && !nextIds.includes(id)) {
        nextIds.push(id);
      }
    };

    // 1. Lấy 2 bản Flash Lite khác phiên bản (vd 3.5 + 3.1 = 2 bình RPM riêng biệt 15 + 15)
    for (const id of numberedFlashLites) {
      if (nextIds.length >= 2) break;
      addIfLive(id);
    }
    if (nextIds.length === 0) {
      addIfLive('gemini-flash-lite-latest');
    }

    // 2. Thêm tối đa 2 Gemma khác nhau (30 + 30 RPM)
    let gemmaCount = 0;
    for (const id of gemmas) {
      if (gemmaCount >= 2) break;
      if (liveSet.has(id) && !retiredModels.has(id) && !nextIds.includes(id)) {
        nextIds.push(id);
        gemmaCount += 1;
      }
    }

    // 3. Thêm 1 bản Flash dự phòng cuối (5 RPM)
    addIfLive(numberedFlashes[0] || 'gemini-flash-latest');

    if (nextIds.length > 0) {
      activeChain = nextIds.map(buildModelMeta);
      // Nếu model đang hiển thị đã bị thay, trỏ sang đầu chuỗi
      if (!activeChain.some((m) => m.id === lastUsedModelId)) {
        lastUsedModelId = activeChain[0].id;
      }
      await chrome.storage.local.set({
        activeChain,
        lastChainSyncTs: Date.now(),
      });
      await refreshQuotaDisplay();
    }
  } catch {
    // Giữ nguyên chuỗi hiện có nếu mất mạng
  }
}

async function markModelRetired(modelId) {
  retiredModels.add(modelId);
  await chrome.storage.local.set({ retiredModels: [...retiredModels] });
  await refreshQuotaDisplay();
}

function formatCompactTokens(num) {
  if (num >= 1000) {
    const k = num / 1000;
    return `${k >= 100 || Number.isInteger(k) ? Math.round(k) : k.toFixed(1)}K`;
  }
  return String(num);
}

function getLevelClass(used, limit) {
  const ratio = used / limit;
  if (ratio >= 1) return 'is-full';
  if (ratio >= 0.75) return 'is-warn';
  return '';
}

// Ngày hiện tại theo múi giờ Mỹ (America/Los_Angeles) — khớp đúng mốc reset RPD 0h PT của Google
function getPacificDateKey() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());
}

// Đọc & dọn lịch sử dùng 60 giây gần nhất + bộ đếm RPD trong ngày
async function getUsageState() {
  const cutoff = Date.now() - WINDOW_MS;
  const todayPT = getPacificDateKey();
  const { usageLog = [], dailyUsage = { date: todayPT, counts: {} } } =
    await chrome.storage.local.get(['usageLog', 'dailyUsage']);

  const recent = usageLog.filter((entry) => entry.ts > cutoff);
  const normalizedDaily =
    dailyUsage.date === todayPT ? dailyUsage : { date: todayPT, counts: {} };

  if (recent.length !== usageLog.length || dailyUsage.date !== todayPT) {
    await chrome.storage.local.set({ usageLog: recent, dailyUsage: normalizedDaily });
  }

  return { recent, dailyCounts: normalizedDaily.counts };
}

// Ghi nhận 1 lượt gọi (kèm số token thật từ usageMetadata + tăng RPD ngày)
async function recordUsage(modelId, tokens = 0) {
  const cutoff = Date.now() - WINDOW_MS;
  const todayPT = getPacificDateKey();
  const { usageLog = [], dailyUsage = { date: todayPT, counts: {} } } =
    await chrome.storage.local.get(['usageLog', 'dailyUsage']);

  const recent = usageLog.filter((entry) => entry.ts > cutoff);
  recent.push({ modelId, ts: Date.now(), tokens });

  const normalizedDaily =
    dailyUsage.date === todayPT ? dailyUsage : { date: todayPT, counts: {} };
  normalizedDaily.counts[modelId] = (normalizedDaily.counts[modelId] || 0) + 1;

  await chrome.storage.local.set({
    usageLog: recent,
    dailyUsage: normalizedDaily,
    lastUsedModelId: modelId,
  });
  lastUsedModelId = modelId;
  renderQuotaUI(recent, normalizedDaily.counts, modelId);
}

function summarizeByModel(usageLog, dailyCounts) {
  const stats = {};
  for (const m of activeChain) {
    stats[m.id] = { rpm: 0, tpm: 0, rpd: dailyCounts[m.id] || 0 };
  }
  for (const entry of usageLog) {
    if (!stats[entry.modelId]) continue;
    stats[entry.modelId].rpm += 1;
    stats[entry.modelId].tpm += entry.tokens || 0;
  }
  return stats;
}

function getRemainingPct(used, limit) {
  return Math.max(0, Math.min(100, Math.round(((limit - used) / limit) * 100)));
}

function applyRing(ringEl, valEl, wrapEl, used, limit, tooltipText) {
  const leftPct = getRemainingPct(used, limit);
  const level = getLevelClass(used, limit);
  ringEl.className = `quota-ring ${level}`.trim();
  ringEl.style.setProperty('--pct', `${leftPct}%`);
  if (valEl) valEl.textContent = `${leftPct}%`;
  if (wrapEl) {
    wrapEl.dataset.tip = tooltipText;
    wrapEl.removeAttribute('title');
  }
}

function renderQuotaUI(usageLog, dailyCounts, currentModelId = lastUsedModelId) {
  const stats = summarizeByModel(usageLog, dailyCounts);
  const activeMeta = getModelMeta(currentModelId);
  const activeStat = stats[activeMeta.id] || { rpm: 0, tpm: 0, rpd: 0 };

  activeModelNameEl.textContent = activeMeta.shortName;

  applyRing(
    rpmRing,
    rpmVal,
    rpmItem,
    activeStat.rpm,
    activeMeta.rpmLimit,
    `${activeStat.rpm} / ${activeMeta.rpmLimit}`
  );
  applyRing(
    tpmRing,
    tpmVal,
    tpmItem,
    activeStat.tpm,
    activeMeta.tpmLimit,
    `${formatCompactTokens(activeStat.tpm)} / ${formatCompactTokens(activeMeta.tpmLimit)}`
  );
  applyRing(
    rpdRing,
    rpdVal,
    rpdItem,
    activeStat.rpd,
    activeMeta.rpdLimit,
    `${activeStat.rpd} / ${formatCompactTokens(activeMeta.rpdLimit)}`
  );

  // Tính tổng RPM của các model còn hoạt động
  const totalRpm = activeChain
    .filter((m) => !retiredModels.has(m.id))
    .reduce((sum, m) => sum + m.rpmLimit, 0);
  chainCapEl.textContent = `${totalRpm} RPM`;

  // Cập nhật danh sách chuỗi model bằng vòng tròn gọn trong trang Cài đặt
  chainListEl.textContent = '';
  for (const m of activeChain) {
    const s = stats[m.id] || { rpm: 0, tpm: 0, rpd: 0 };
    const isRetired = retiredModels.has(m.id);
    const li = document.createElement('li');
    li.className = `chain-item ${isRetired ? 'is-retired' : ''}`.trim();

    const nameSpan = document.createElement('span');
    nameSpan.className = `chain-name ${m.id === activeMeta.id && !isRetired ? 'is-active' : ''}`.trim();
    nameSpan.textContent = m.shortName;
    nameSpan.title = m.id;
    li.appendChild(nameSpan);

    if (isRetired) {
      const tag = document.createElement('span');
      tag.className = 'retired-tag';
      tag.textContent = '404 · Ngưng hỗ trợ';
      li.appendChild(tag);
      chainListEl.appendChild(li);
      continue;
    }

    const metrics = [
      { used: s.rpm, limit: m.rpmLimit, tip: `${s.rpm} / ${m.rpmLimit}` },
      {
        used: s.tpm,
        limit: m.tpmLimit,
        tip: `${formatCompactTokens(s.tpm)} / ${formatCompactTokens(m.tpmLimit)}`,
      },
      {
        used: s.rpd,
        limit: m.rpdLimit,
        tip: `${s.rpd} / ${formatCompactTokens(m.rpdLimit)}`,
      },
    ];

    for (const metric of metrics) {
      const wrap = document.createElement('span');
      wrap.className = 'chain-mini-ring';

      const pctSpan = document.createElement('span');
      const ring = document.createElement('span');
      applyRing(ring, pctSpan, wrap, metric.used, metric.limit, metric.tip);

      wrap.append(pctSpan, ring);
      li.appendChild(wrap);
    }

    chainListEl.appendChild(li);
  }
}

async function refreshQuotaDisplay() {
  const { recent, dailyCounts } = await getUsageState();
  renderQuotaUI(recent, dailyCounts, lastUsedModelId);
}

// Tự làm mới cửa sổ 60s mỗi 5 giây để số RPM/TPM tự giảm về 0 theo thời gian thực
setInterval(() => {
  refreshQuotaDisplay();
}, 5000);

function showView(viewName) {
  const isSettings = viewName === 'settings';
  translateView.classList.toggle('hidden', isSettings);
  settingsView.classList.toggle('hidden', !isSettings);
  if (isSettings) {
    settingsStatusEl.classList.add('hidden');
    refreshQuotaDisplay();
  } else if (!sourcePane.classList.contains('hidden')) {
    // Tính lại chiều cao ô chữ gốc sau khi màn hình Dịch đã hiển thị thật (tránh scrollHeight = 0 lúc bị display:none)
    autoResizeSource();
    originalTextEl.scrollTop = 0;
  }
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

function setSettingsStatus(text) {
  if (!text) {
    settingsStatusEl.textContent = '';
    settingsStatusEl.classList.add('hidden');
    return;
  }
  settingsStatusEl.textContent = text;
  settingsStatusEl.classList.remove('hidden');
}

function updateClearVisibility() {
  const hasContent = Boolean(
    originalTextEl.value.trim() ||
      translatedTextEl.textContent.trim() ||
      !previewImg.classList.contains('hidden')
  );
  clearBtn.classList.toggle('hidden', !hasContent);
}

function updateKeyIndicator(hasKey) {
  keyDot.classList.toggle('is-ready', Boolean(hasKey));
  openSettingsBtn.title = hasKey ? 'Cài đặt (đã có API Key)' : 'Cần nhập API Key';
}

openSettingsBtn.addEventListener('click', () => showView('settings'));
backBtn.addEventListener('click', () => showView('translate'));
reloadExtBtn.addEventListener('click', () => chrome.runtime.reload());
syncChainBtn.addEventListener('click', async () => {
  const key = apiKeyEl.value.trim();
  if (!key) {
    setSettingsStatus('Nhập API Key trước.');
    return;
  }
  syncChainBtn.disabled = true;
  try {
    retiredModels = new Set();
    await chrome.storage.local.set({ retiredModels: [] });
    await syncModelChain(key, { force: true });
    setSettingsStatus('Đã đồng bộ danh sách model mới nhất.');
  } finally {
    syncChainBtn.disabled = false;
  }
});

async function loadSettings() {
  const data = await chrome.storage.local.get([
    'geminiApiKey',
    'sourceLang',
    'targetLang',
    'lastUsedModelId',
    'displayMode',
    'activeChain',
    'retiredModels',
  ]);
  if (Array.isArray(data.activeChain) && data.activeChain.length > 0) {
    // Luôn đồng bộ lại hạn mức chuẩn (RPM/TPM/RPD) mới nhất cho các model đã lưu
    activeChain = data.activeChain.map((m) => buildModelMeta(m.id));
  }
  if (Array.isArray(data.retiredModels)) {
    retiredModels = new Set(data.retiredModels);
  }
  if (data.geminiApiKey) apiKeyEl.value = data.geminiApiKey;
  if (data.sourceLang && [...sourceLangEl.options].some((o) => o.value === data.sourceLang)) {
    sourceLangEl.value = data.sourceLang;
  }
  if (data.targetLang && [...targetLangEl.options].some((o) => o.value === data.targetLang)) {
    targetLangEl.value = data.targetLang;
  }
  if (data.displayMode && [...displayModeEl.options].some((o) => o.value === data.displayMode)) {
    displayModeEl.value = data.displayMode;
  }
  if (data.lastUsedModelId && activeChain.some((m) => m.id === data.lastUsedModelId)) {
    lastUsedModelId = data.lastUsedModelId;
  } else {
    lastUsedModelId = activeChain[0].id;
  }

  updateKeyIndicator(Boolean(data.geminiApiKey));
  await refreshQuotaDisplay();
  showView(data.geminiApiKey ? 'translate' : 'settings');

  // Tự kiểm tra danh sách model còn sống 1 lần mỗi 24 giờ (0 token)
  if (data.geminiApiKey) {
    syncModelChain(data.geminiApiKey);
  }
}

loadSettings();

sourceLangEl.addEventListener('change', async () => {
  await chrome.storage.local.set({ sourceLang: sourceLangEl.value });
});

targetLangEl.addEventListener('change', async () => {
  await chrome.storage.local.set({ targetLang: targetLangEl.value });
  if (originalTextEl.value.trim()) {
    await runTextTranslation(originalTextEl.value.trim());
  }
});

swapBtn.addEventListener('click', async () => {
  const prevTarget = targetLangEl.value;
  const prevSource = sourceLangEl.value;
  const targetValues = [...targetLangEl.options].map((o) => o.value);
  const sourceValues = [...sourceLangEl.options].map((o) => o.value);

  if (sourceValues.includes(prevTarget) && targetValues.includes(prevSource)) {
    sourceLangEl.value = prevTarget;
    targetLangEl.value = prevSource;
  } else {
    targetLangEl.value = prevTarget === 'Tiếng Việt' ? 'Tiếng Anh' : 'Tiếng Việt';
  }

  await chrome.storage.local.set({
    sourceLang: sourceLangEl.value,
    targetLang: targetLangEl.value,
  });

  if (originalTextEl.value.trim()) {
    await runTextTranslation(originalTextEl.value.trim());
  }
});

displayModeEl.addEventListener('change', async () => {
  await chrome.storage.local.set({ displayMode: displayModeEl.value });
  if (lastRendered) {
    applyResultDisplay(lastRendered);
  }
});

saveSettingsBtn.addEventListener('click', async () => {
  const key = apiKeyEl.value.trim();
  await chrome.storage.local.set({
    geminiApiKey: key,
    displayMode: displayModeEl.value,
  });
  updateKeyIndicator(Boolean(key));

  if (!key) {
    setSettingsStatus('Đã xóa API Key.');
    return;
  }

  syncModelChain(key, { force: true });
  if (lastRendered) {
    applyResultDisplay(lastRendered);
  }
  setStatus('');
  showView('translate');
});

function autoResizeSource() {
  if (translateView.classList.contains('hidden') || sourcePane.classList.contains('hidden')) {
    return;
  }
  originalTextEl.style.height = 'auto';
  if (originalTextEl.scrollHeight > 0) {
    originalTextEl.style.height = `${Math.min(originalTextEl.scrollHeight, 180)}px`;
  }
}

function clearAll() {
  lastRendered = null;
  sourcePane.classList.remove('hidden');
  originalTextEl.value = '';
  autoResizeSource();
  previewImg.src = '';
  previewImg.classList.add('hidden');
  previewImg.classList.remove('is-expanded');
  translatedTextEl.textContent = '';
  translatedTextEl.classList.remove('hidden');
  bilingualListEl.textContent = '';
  bilingualListEl.classList.add('hidden');
  readingBlock.textContent = '';
  readingBlock.classList.add('hidden');
  resultMeta.classList.add('hidden');
  copyBtn.classList.add('hidden');
  bilingualClearBtn.classList.add('hidden');
  setStatus('');
  updateClearVisibility();
  originalTextEl.focus();
}

clearBtn.addEventListener('click', clearAll);
bilingualClearBtn.addEventListener('click', clearAll);

previewImg.addEventListener('click', () => {
  previewImg.classList.toggle('is-expanded');
});

copyBtn.addEventListener('click', async () => {
  try {
    const textToCopy = lastRendered?.translation || translatedTextEl.textContent || '';
    await navigator.clipboard.writeText(textToCopy);
    copyFeedback.classList.remove('hidden');
    setTimeout(() => {
      copyFeedback.classList.add('hidden');
    }, 1200);
  } catch {
    setStatus('Không chép được.', true);
  }
});

originalTextEl.addEventListener('input', () => {
  autoResizeSource();
  updateClearVisibility();
});
originalTextEl.addEventListener('keydown', async (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    const text = originalTextEl.value.trim();
    if (text) {
      previewImg.classList.add('hidden');
      await runTextTranslation(text);
    }
  }
});

captureBtn.addEventListener('click', async () => {
  const { geminiApiKey } = await chrome.storage.local.get('geminiApiKey');
  if (!geminiApiKey) {
    showView('settings');
    apiKeyEl.focus();
    setSettingsStatus('Nhập Gemini API Key trước.');
    return;
  }

  captureBtn.disabled = true;
  setStatus('Kéo chọn vùng chữ trên trang...');

  try {
    const res = await chrome.runtime.sendMessage({ type: 'START_CAPTURE' });
    if (!res?.ok) {
      setStatus(res?.error || 'Không chụp được trang này.', true);
    }
  } catch (err) {
    setStatus(err?.message || 'Lỗi kết nối.', true);
  } finally {
    captureBtn.disabled = false;
  }
});

function cropImageToJpeg(dataUrl, region) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scaleX = img.naturalWidth / region.viewportWidth;
      const scaleY = img.naturalHeight / region.viewportHeight;

      const sx = Math.max(0, Math.round(region.x * scaleX));
      const sy = Math.max(0, Math.round(region.y * scaleY));
      const sw = Math.max(1, Math.min(img.naturalWidth - sx, Math.round(region.width * scaleX)));
      const sh = Math.max(1, Math.min(img.naturalHeight - sy, Math.round(region.height * scaleY)));

      const MAX_SIDE = 1600;
      const downscale = Math.min(1, MAX_SIDE / Math.max(sw, sh));
      const outW = Math.max(1, Math.round(sw * downscale));
      const outH = Math.max(1, Math.round(sh * downscale));

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);

      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => reject(new Error('Không đọc được ảnh.'));
    img.src = dataUrl;
  });
}

function extractApiError(status, rawText) {
  try {
    const parsed = JSON.parse(rawText);
    if (parsed?.error?.message) return `Lỗi ${status}: ${parsed.error.message}`;
  } catch {
    // ignore
  }
  return `Lỗi API (${status}).`;
}

function parseModelJson(rawText) {
  const cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) return JSON.parse(match[0]);
    throw new Error('Dữ liệu trả về không đúng định dạng JSON.');
  }
}

function getDefaultThinkingConfigs(modelId) {
  if (modelId.startsWith('gemma-')) return [null];
  return [{ thinkingLevel: 'minimal' }, { thinkingLevel: 'low' }, null];
}

async function getOrderedThinkingConfigs(modelId) {
  const defaults = getDefaultThinkingConfigs(modelId);
  const { thinkingConfigCache = {} } = await chrome.storage.local.get('thinkingConfigCache');
  if (!(modelId in thinkingConfigCache)) return defaults;

  const cached = thinkingConfigCache[modelId];
  const cachedKey = JSON.stringify(cached);
  return [cached, ...defaults.filter((cfg) => JSON.stringify(cfg) !== cachedKey)];
}

async function saveThinkingConfigCache(modelId, cfg) {
  const { thinkingConfigCache = {} } = await chrome.storage.local.get('thinkingConfigCache');
  if (JSON.stringify(thinkingConfigCache[modelId]) === JSON.stringify(cfg)) return;
  thinkingConfigCache[modelId] = cfg;
  await chrome.storage.local.set({ thinkingConfigCache });
}

// Nới mức lọc về BLOCK_ONLY_HIGH để tránh chặn nhầm câu thoại truyện tranh/anime bình thường
const SAFETY_SETTINGS = [
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_ONLY_HIGH' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_ONLY_HIGH' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_ONLY_HIGH' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_ONLY_HIGH' },
];

async function fetchSingleModel(apiKey, modelId, parts) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const isGemma = modelId.startsWith('gemma-');
  const configs = await getOrderedThinkingConfigs(modelId);
  const signal = AbortSignal.timeout(MODEL_TIMEOUT_MS);
  let lastRes = null;

  for (const cfg of configs) {
    const generationConfig = {
      temperature: 0.1,
      maxOutputTokens: 2048,
    };
    if (!isGemma) {
      generationConfig.responseMimeType = 'application/json';
    }
    if (cfg) {
      generationConfig.thinkingConfig = cfg;
    }

    const payload = {
      contents: [{ parts }],
      generationConfig,
    };
    if (!isGemma) {
      payload.safetySettings = SAFETY_SETTINGS;
    }

    lastRes = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify(payload),
    });

    if (lastRes.ok) {
      await saveThinkingConfigCache(modelId, cfg);
      return lastRes;
    }
    if (lastRes.status !== 400) return lastRes;
  }

  return lastRes;
}

// Chạy lần lượt chuỗi model: bỏ qua model 404, tự đánh dấu & đồng bộ nếu Google thu hồi model
async function callModelChain(parts) {
  const { geminiApiKey } = await chrome.storage.local.get('geminiApiKey');
  if (!geminiApiKey) throw new Error('Cần nhập API Key.');

  const runnable = activeChain.filter((m) => !retiredModels.has(m.id));
  const candidates = runnable.length > 0 ? runnable : activeChain;
  const attempts = [];
  let sawRetired = false;

  for (let i = 0; i < candidates.length; i++) {
    const { id: modelId, shortName } = candidates[i];
    activeModelNameEl.textContent = shortName;
    if (i > 0) {
      setStatus(`Đang chuyển sang ${shortName}...`);
    }

    try {
      const response = await fetchSingleModel(geminiApiKey, modelId, parts);

      if (response.ok) {
        const json = await response.json();
        const usage = json?.usageMetadata || {};
        const tokens =
          usage.totalTokenCount ||
          (usage.promptTokenCount || 0) + (usage.candidatesTokenCount || 0);

        await recordUsage(modelId, tokens);

        const candidate = json?.candidates?.[0];
        const blockReason = json?.promptFeedback?.blockReason;
        if (blockReason || candidate?.finishReason === 'SAFETY') {
          throw new Error('Nội dung bị bộ lọc an toàn của Google chặn.');
        }

        const rawText = candidate?.content?.parts?.[0]?.text || '';
        const parsed = parseModelJson(rawText);
        if (sawRetired) {
          syncModelChain(geminiApiKey, { force: true });
        }
        return { ...parsed, modelUsed: shortName, tokensUsed: tokens };
      }

      // Lượt gọi bị lỗi vẫn tính RPM để phản ánh sát thực tế
      await recordUsage(modelId, 0);

      if (response.status === 401 || response.status === 403) {
        throw new Error('API Key không hợp lệ. Kiểm tra lại trong Cài đặt.');
      }

      if (response.status === 404) {
        sawRetired = true;
        await markModelRetired(modelId);
      }

      attempts.push(`${shortName} (${response.status})`);
    } catch (err) {
      if (
        err?.message?.includes('API Key không hợp lệ') ||
        err?.message?.includes('bộ lọc an toàn')
      ) {
        throw err;
      }
      const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
      attempts.push(`${shortName} (${isTimeout ? '>15s' : 'lỗi'})`);
    }
  }

  if (sawRetired) {
    await syncModelChain(geminiApiKey, { force: true });
  }

  throw new Error(`Tất cả model đều bận: ${attempts.join(' · ')}`);
}

function normalizeResult(raw, fallbackOriginal = '') {
  const pairs = Array.isArray(raw.pairs)
    ? raw.pairs
        .filter((p) => p && (p.src || p.dst))
        .map((p) => ({
          src: String(p.src || '').trim(),
          dst: String(p.dst || '').trim(),
        }))
    : [];

  if (pairs.length > 0) {
    return {
      pairs,
      original: pairs.map((p) => p.src).filter(Boolean).join('\n'),
      translation: pairs.map((p) => p.dst).filter(Boolean).join('\n'),
      reading: raw.reading ? String(raw.reading).trim() : '',
    };
  }

  const original = (raw.original || fallbackOriginal || '').trim();
  const translation = (raw.translation || '').trim();
  return {
    pairs: original || translation ? [{ src: original, dst: translation }] : [],
    original,
    translation,
    reading: raw.reading ? String(raw.reading).trim() : '',
  };
}

function applyResultDisplay(entry) {
  const mode = displayModeEl.value;
  const useBilingual =
    entry.pairs.length > 0 &&
    (mode === 'bilingual' || (mode === 'auto' && entry.pairs.length >= 2));

  if (entry.original) {
    originalTextEl.value = entry.original;
  }

  if (useBilingual) {
    sourcePane.classList.add('hidden');
    translatedTextEl.classList.add('hidden');
    bilingualListEl.textContent = '';

    for (const pair of entry.pairs) {
      const row = document.createElement('div');
      row.className = 'bilingual-pair';

      if (pair.src) {
        const srcEl = document.createElement('p');
        srcEl.className = 'pair-src';
        srcEl.textContent = pair.src;
        row.appendChild(srcEl);
      }

      if (pair.dst) {
        const dstEl = document.createElement('p');
        dstEl.className = 'pair-dst';
        dstEl.textContent = pair.dst;
        row.appendChild(dstEl);
      }

      bilingualListEl.appendChild(row);
    }

    bilingualListEl.classList.remove('hidden');
    bilingualClearBtn.classList.remove('hidden');
  } else {
    sourcePane.classList.remove('hidden');
    autoResizeSource();
    bilingualListEl.classList.add('hidden');
    bilingualClearBtn.classList.add('hidden');
    translatedTextEl.textContent = entry.translation;
    translatedTextEl.classList.remove('hidden');

    if (entry.reading) {
      readingBlock.textContent = entry.reading;
      readingBlock.classList.remove('hidden');
    } else {
      readingBlock.classList.add('hidden');
    }
  }

  speedBadge.textContent = `${entry.elapsedSec}s`;
  resultMeta.classList.remove('hidden');
  copyBtn.classList.toggle('hidden', !entry.translation);
  updateClearVisibility();
}

function renderResult(raw, elapsedSec, fallbackOriginal = '') {
  const normalized = normalizeResult(raw, fallbackOriginal);
  lastRendered = { ...normalized, elapsedSec };
  applyResultDisplay(lastRendered);
}

async function runTextTranslation(text) {
  const startTime = performance.now();
  setStatus('Đang dịch...');
  try {
    const prompt = [
      `Bạn là công cụ dịch thuật khách quan cho tài liệu, báo chí và truyện hư cấu. Hãy tách thành từng câu/ý tự nhiên rồi dịch sát nghĩa nguyên văn (${sourceLangEl.value}) sang ${targetLangEl.value}:`,
      text,
      'Trả về mảng "pairs" khớp 1-1 từng câu gốc (src) với câu dịch (dst). Chỉ điền "reading" (pinyin/romaji) nếu chỉ có 1 câu ngắn, ngược lại để "".',
      'Chỉ trả về JSON hợp lệ (không giải thích): {"pairs":[{"src":"","dst":""}],"reading":""}',
    ].join('\n');

    const result = await callModelChain([{ text: prompt }]);
    const elapsedSec = ((performance.now() - startTime) / 1000).toFixed(1);
    renderResult(result, elapsedSec, text);
    setStatus('');
  } catch (err) {
    setStatus(err?.message || 'Lỗi dịch.', true);
  }
}

chrome.runtime.onMessage.addListener((message) => {
  if (message.type !== 'REGION_SELECTED') return false;

  (async () => {
    const startTime = performance.now();
    try {
      const { pendingScreenshot } = await chrome.storage.local.get('pendingScreenshot');
      if (!pendingScreenshot) {
        setStatus('Thử chụp lại.', true);
        return;
      }

      setStatus('Đang dịch...');
      const croppedJpeg = await cropImageToJpeg(pendingScreenshot, message.region);
      previewImg.src = croppedJpeg;
      previewImg.classList.remove('hidden');

      await chrome.storage.local.remove('pendingScreenshot');

      const prompt = [
        `Bạn là công cụ dịch thuật khách quan cho tài liệu, báo chí và truyện hư cấu. Đọc đầy đủ toàn bộ chữ trong ảnh (${sourceLangEl.value}), kể cả chữ nhỏ và nhiều bong bóng thoại, rồi dịch sát nghĩa nguyên văn sang ${targetLangEl.value}.`,
        'Sắp theo đúng thứ tự đọc (truyện Nhật từ phải sang trái, trên xuống dưới) và tách thành mảng "pairs" khớp 1-1 từng câu hoặc từng bong bóng thoại (src: chữ gốc, dst: câu dịch).',
        'Chỉ điền "reading" (pinyin/romaji) nếu chỉ có 1 câu ngắn; nếu có từ 2 câu trở lên thì để "reading": "".',
        'Chỉ trả về JSON hợp lệ (không giải thích): {"pairs":[{"src":"","dst":""}],"reading":""}',
      ].join('\n');

      const result = await callModelChain([
        { text: prompt },
        { inline_data: { mime_type: 'image/jpeg', data: croppedJpeg.split(',')[1] } },
      ]);

      const elapsedSec = ((performance.now() - startTime) / 1000).toFixed(1);
      renderResult(result, elapsedSec);
      setStatus('');
    } catch (err) {
      setStatus(err?.message || 'Lỗi dịch ảnh.', true);
    }
  })();

  return false;
});
