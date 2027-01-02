// Giao diện & logic độc lập cho ứng dụng Windows Desktop Aoi Minato Dịch
// Giao tiếp trực tiếp với backend Python cục bộ (/_aoi/*) — không phụ thuộc extension/ hay chrome.*
const BOOT = window.__AOI_BOOT__ || {};
const TOKEN = BOOT.token || '';
const storageCache = { ...(BOOT.storage || {}) };

let autoWatchEnabled = Boolean(BOOT.autoWatch);
let onTopEnabled = Boolean(BOOT.onTop);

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
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

// Kho lưu trữ cục bộ đồng bộ trực tiếp với %APPDATA%\AoiMinatoTranslator\storage.json
const store = {
  get(keys) {
    if (keys === null || keys === undefined) return { ...storageCache };
    if (typeof keys === 'string') {
      return keys in storageCache ? { [keys]: storageCache[keys] } : {};
    }
    if (Array.isArray(keys)) {
      const out = {};
      for (const k of keys) {
        if (k in storageCache) out[k] = storageCache[k];
      }
      return out;
    }
    if (typeof keys === 'object') {
      const out = {};
      for (const [k, defVal] of Object.entries(keys)) {
        out[k] = k in storageCache ? storageCache[k] : defVal;
      }
      return out;
    }
    return {};
  },
  async set(items) {
    if (!items || typeof items !== 'object') return;
    Object.assign(storageCache, items);
    await apiPost('/_aoi/storage/set', { items }).catch(() => {});
  },
  async remove(keys) {
    const list = Array.isArray(keys) ? keys : [keys];
    for (const k of list) delete storageCache[k];
    await apiPost('/_aoi/storage/remove', { keys: list }).catch(() => {});
  },
};

const mainModeBar = document.getElementById('main-mode-bar');
const tabTranslateBtn = document.getElementById('tab-translate');
const tabRecordBtn = document.getElementById('tab-record');
const modeTabButtons = [tabTranslateBtn, tabRecordBtn].filter(Boolean);

const translateView = document.getElementById('translate-view');
const recordView = document.getElementById('record-view');
const settingsView = document.getElementById('settings-view');
const testView = document.getElementById('test-view');
const editorView = document.getElementById('editor-view');
let lastPrimaryView = 'translate';

const sourceLangEl = document.getElementById('source-lang');
const targetLangEl = document.getElementById('target-lang');
const swapBtn = document.getElementById('swap-btn');
const captureBtn = document.getElementById('capture-btn');
const pasteBtn = document.getElementById('paste-btn');
const autoWatchBtn = document.getElementById('autowatch-btn');
const pinBtn = document.getElementById('pin-btn');
const clearBtn = document.getElementById('clear-btn');
const statusEl = document.getElementById('status');

const openSettingsBtn = document.getElementById('open-settings-btn');
const backBtn = document.getElementById('back-btn');
const keyDot = document.getElementById('key-dot');

const translatorCard = document.querySelector('.translator-card');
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
const analyzeBtn = document.getElementById('analyze-btn');
const studyCard = document.getElementById('study-card');
const studySpeedEl = document.getElementById('study-speed');
const studyStatusEl = document.getElementById('study-status');
const studyBodyEl = document.getElementById('study-body');
const closeStudyBtn = document.getElementById('close-study-btn');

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
const furiganaToggleEl = document.getElementById('furigana-toggle');
const saveSettingsBtn = document.getElementById('save-settings-btn');
const reloadAppBtn = document.getElementById('reload-app-btn');
const settingsStatusEl = document.getElementById('settings-status');

const openTestBtn = document.getElementById('open-test-btn');
const testBackBtn = document.getElementById('test-back-btn');
const runTestBtn = document.getElementById('run-test-btn');
const testSampleImg = document.getElementById('test-sample-img');
const testRaceListEl = document.getElementById('test-race-list');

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
let lastAnalysis = null;
let isAnalyzing = false;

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

  const { lastChainSyncTs = 0 } = store.get('lastChainSyncTs');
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
      await store.set({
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
  await store.set({ retiredModels: [...retiredModels] });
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
    store.get(['usageLog', 'dailyUsage']);

  const recent = usageLog.filter((entry) => entry.ts > cutoff);
  const normalizedDaily =
    dailyUsage.date === todayPT ? dailyUsage : { date: todayPT, counts: {} };

  if (recent.length !== usageLog.length || dailyUsage.date !== todayPT) {
    await store.set({ usageLog: recent, dailyUsage: normalizedDaily });
  }

  return { recent, dailyCounts: normalizedDaily.counts };
}

// Ghi nhận 1 lượt gọi (kèm số token thật từ usageMetadata + tăng RPD ngày)
async function recordUsage(modelId, tokens = 0) {
  const cutoff = Date.now() - WINDOW_MS;
  const todayPT = getPacificDateKey();
  const { usageLog = [], dailyUsage = { date: todayPT, counts: {} } } =
    store.get(['usageLog', 'dailyUsage']);

  const recent = usageLog.filter((entry) => entry.ts > cutoff);
  recent.push({ modelId, ts: Date.now(), tokens });

  const normalizedDaily =
    dailyUsage.date === todayPT ? dailyUsage : { date: todayPT, counts: {} };
  normalizedDaily.counts[modelId] = (normalizedDaily.counts[modelId] || 0) + 1;

  await store.set({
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

function showView(viewName, { persistTab = false } = {}) {
  const isPrimary = viewName === 'translate' || viewName === 'record';
  if (isPrimary) {
    lastPrimaryView = viewName;
    if (persistTab) {
      store.set({ desktopLastTab: viewName });
    }
  }

  mainModeBar?.classList.toggle('hidden', !isPrimary);

  const views = [
    ['translate', translateView],
    ['record', recordView],
    ['settings', settingsView],
    ['test', testView],
    ['editor', editorView],
  ];
  for (const [name, el] of views) {
    if (!el) continue;
    const active = name === viewName;
    el.classList.toggle('hidden', !active);
    el.hidden = !active;
  }

  if (tabTranslateBtn && tabRecordBtn) {
    const onTranslate = lastPrimaryView === 'translate';
    tabTranslateBtn.setAttribute('aria-selected', String(onTranslate));
    tabTranslateBtn.tabIndex = onTranslate ? 0 : -1;
    tabRecordBtn.setAttribute('aria-selected', String(!onTranslate));
    tabRecordBtn.tabIndex = !onTranslate ? 0 : -1;
  }

  if (viewName !== 'editor') {
    window.AoiEditor?.stopPlayback?.();
  }

  if (viewName === 'settings') {
    settingsStatusEl.classList.add('hidden');
    refreshQuotaDisplay();
  } else if (viewName === 'test') {
    prepareTestScreen();
  } else if (viewName === 'record') {
    window.AoiRecorder?.refresh?.();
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

window.AoiApp = { showView };

openSettingsBtn.addEventListener('click', () => showView('settings'));
backBtn.addEventListener('click', () => showView(lastPrimaryView));
openTestBtn.addEventListener('click', () => showView('test'));
testBackBtn.addEventListener('click', () => {
  stopTestTicker();
  showView('settings');
});
reloadAppBtn.addEventListener('click', () => window.location.reload());

tabTranslateBtn?.addEventListener('click', () => showView('translate', { persistTab: true }));
tabRecordBtn?.addEventListener('click', () => showView('record', { persistTab: true }));

// Hỗ trợ phím mũi tên trái/phải chuẩn ARIA tablist (selection follows focus)
for (let i = 0; i < modeTabButtons.length; i++) {
  modeTabButtons[i].addEventListener('keydown', (e) => {
    let nextIdx = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      nextIdx = (i + (e.key === 'ArrowRight' ? 1 : -1) + modeTabButtons.length) % modeTabButtons.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = modeTabButtons.length - 1;
    }
    if (nextIdx >= 0) {
      e.preventDefault();
      const targetBtn = modeTabButtons[nextIdx];
      targetBtn.focus();
      showView(targetBtn === tabRecordBtn ? 'record' : 'translate', { persistTab: true });
    }
  });
}

// Mở liên kết ngoài (VD "Lấy key ↗") bằng trình duyệt mặc định của Windows
document.addEventListener('click', (e) => {
  const link = e.target.closest('a[href^="https://"], a[href^="http://"]');
  if (!link) return;
  e.preventDefault();
  apiPost('/_aoi/open-url', { url: link.href }).catch(() => {});
});

// Đồng bộ trạng thái 2 nút Windows gốc: Tự dịch Win+Shift+S & Ghim nổi
function syncDesktopControlButtons() {
  autoWatchBtn.classList.toggle('is-active', autoWatchEnabled);
  autoWatchBtn.setAttribute('aria-pressed', String(autoWatchEnabled));
  pinBtn.classList.toggle('is-active', onTopEnabled);
  pinBtn.setAttribute('aria-pressed', String(onTopEnabled));
}
syncDesktopControlButtons();

autoWatchBtn.addEventListener('click', async () => {
  const next = !autoWatchEnabled;
  try {
    await apiPost('/_aoi/autowatch', { enabled: next });
    autoWatchEnabled = next;
    syncDesktopControlButtons();
  } catch {
    // ignore
  }
});

pinBtn.addEventListener('click', async () => {
  const next = !onTopEnabled;
  try {
    await apiPost('/_aoi/ontop', { enabled: next });
    onTopEnabled = next;
    syncDesktopControlButtons();
  } catch {
    // ignore
  }
});

syncChainBtn.addEventListener('click', async () => {
  const key = apiKeyEl.value.trim();
  if (!key) {
    setSettingsStatus('Nhập API Key trước.');
    return;
  }
  syncChainBtn.disabled = true;
  try {
    retiredModels = new Set();
    await store.set({ retiredModels: [] });
    await syncModelChain(key, { force: true });
    setSettingsStatus('Đã đồng bộ danh sách model mới nhất.');
  } finally {
    syncChainBtn.disabled = false;
  }
});

async function loadSettings() {
  const data = store.get([
    'geminiApiKey',
    'sourceLang',
    'targetLang',
    'lastUsedModelId',
    'displayMode',
    'showFurigana',
    'activeChain',
    'retiredModels',
    'desktopLastTab',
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
  furiganaToggleEl.checked = data.showFurigana !== false;
  if (data.lastUsedModelId && activeChain.some((m) => m.id === data.lastUsedModelId)) {
    lastUsedModelId = data.lastUsedModelId;
  } else {
    lastUsedModelId = activeChain[0].id;
  }

  updateKeyIndicator(Boolean(data.geminiApiKey));
  await refreshQuotaDisplay();
  const savedTab = data.desktopLastTab === 'record' ? 'record' : 'translate';
  if (savedTab === 'record') {
    showView('record');
  } else {
    showView(data.geminiApiKey ? 'translate' : 'settings');
  }

  // Tự kiểm tra danh sách model còn sống 1 lần mỗi 24 giờ (0 token)
  if (data.geminiApiKey) {
    syncModelChain(data.geminiApiKey);
  }
}

loadSettings();

sourceLangEl.addEventListener('change', async () => {
  await store.set({ sourceLang: sourceLangEl.value });
});

targetLangEl.addEventListener('change', async () => {
  await store.set({ targetLang: targetLangEl.value });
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

  await store.set({
    sourceLang: sourceLangEl.value,
    targetLang: targetLangEl.value,
  });

  if (originalTextEl.value.trim()) {
    await runTextTranslation(originalTextEl.value.trim());
  }
});

displayModeEl.addEventListener('change', async () => {
  await store.set({ displayMode: displayModeEl.value });
  if (lastRendered) {
    applyResultDisplay(lastRendered);
  }
});

furiganaToggleEl.addEventListener('change', async () => {
  await store.set({ showFurigana: furiganaToggleEl.checked });
  if (lastRendered) {
    applyResultDisplay(lastRendered);
  }
});

saveSettingsBtn.addEventListener('click', async () => {
  const key = apiKeyEl.value.trim();
  await store.set({
    geminiApiKey: key,
    displayMode: displayModeEl.value,
    showFurigana: furiganaToggleEl.checked,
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

function resetStudyPanel() {
  lastAnalysis = null;
  studyCard.classList.add('hidden');
  studyBodyEl.textContent = '';
  studyStatusEl.textContent = '';
  studyStatusEl.classList.add('hidden');
  studyStatusEl.classList.remove('is-error');
  studySpeedEl.textContent = '';
  studySpeedEl.classList.add('hidden');
  analyzeBtn.classList.remove('is-active');
}

function clearAll() {
  lastRendered = null;
  resetStudyPanel();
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
  analyzeBtn.classList.add('hidden');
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

let isCapturing = false;
const captureBtnLabel = captureBtn.querySelector('span');

function setCapturingState(active) {
  isCapturing = active;
  captureBtn.classList.toggle('is-cancel', active);
  if (captureBtnLabel) {
    captureBtnLabel.textContent = active ? '✕ Hủy chụp' : 'Chụp & Dịch (Alt+Q)';
  }
}

async function cancelActiveCapture() {
  if (!isCapturing) return;
  setCapturingState(false);
  setStatus('');
  await apiPost('/_aoi/cancel-snip').catch(() => {});
}

// Bắt phím Esc nếu người dùng bấm hủy khi tiêu điểm nằm trong cửa sổ chính
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && isCapturing) {
    e.preventDefault();
    cancelActiveCapture();
  } else if (e.key === 'Escape' && window.AoiRecorder?.isSelecting?.()) {
    e.preventDefault();
    window.AoiRecorder.cancelSelecting();
  }
});

captureBtn.addEventListener('click', async () => {
  if (isCapturing) {
    await cancelActiveCapture();
    return;
  }

  const { geminiApiKey } = store.get('geminiApiKey');
  if (!geminiApiKey) {
    showView('settings');
    apiKeyEl.focus();
    setSettingsStatus('Nhập Gemini API Key trước.');
    return;
  }

  captureBtn.disabled = true;
  setStatus('Kéo chọn vùng cần dịch (trong RAM · Esc hoặc Chuột phải để hủy)...');

  try {
    const res = await apiPost('/_aoi/snip');
    if (res?.ok) {
      setCapturingState(true);
      if (res.statusText) setStatus(res.statusText);
    } else {
      setStatus(res?.error || 'Không mở được khung chụp.', true);
    }
  } catch (err) {
    setStatus(err?.message || 'Lỗi kết nối backend cục bộ.', true);
  } finally {
    captureBtn.disabled = false;
  }
});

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
  const { thinkingConfigCache = {} } = store.get('thinkingConfigCache');
  if (!(modelId in thinkingConfigCache)) return defaults;

  const cached = thinkingConfigCache[modelId];
  const cachedKey = JSON.stringify(cached);
  return [cached, ...defaults.filter((cfg) => JSON.stringify(cfg) !== cachedKey)];
}

async function saveThinkingConfigCache(modelId, cfg) {
  const { thinkingConfigCache = {} } = store.get('thinkingConfigCache');
  if (JSON.stringify(thinkingConfigCache[modelId]) === JSON.stringify(cfg)) return;
  thinkingConfigCache[modelId] = cfg;
  await store.set({ thinkingConfigCache });
}

// Tắt bộ lọc cấu hình tầng ngoài (BLOCK_NONE) để dịch trung thực truyện hư cấu/báo chí, tránh chặn nhầm
const SAFETY_SETTINGS = [
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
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
  const { geminiApiKey } = store.get('geminiApiKey');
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

// Biến cú pháp ngắn "続編[ぞくへん]制作[せいさく]" thành thẻ <ruby><rt> an toàn (không dùng innerHTML)
function renderFuriganaInto(container, furiText, fallbackSrc) {
  container.textContent = '';
  const source = furiText || fallbackSrc || '';
  if (!furiText) {
    container.textContent = source;
    return;
  }

  const pattern = /([\u4E00-\u9FFF々ヶ]+)\[([^\]]+)\]/g;
  let lastIndex = 0;
  let match;

  while ((match = pattern.exec(furiText)) !== null) {
    if (match.index > lastIndex) {
      container.appendChild(document.createTextNode(furiText.slice(lastIndex, match.index)));
    }
    const ruby = document.createElement('ruby');
    ruby.appendChild(document.createTextNode(match[1]));
    const rt = document.createElement('rt');
    rt.textContent = match[2];
    ruby.appendChild(rt);
    container.appendChild(ruby);
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < furiText.length) {
    container.appendChild(document.createTextNode(furiText.slice(lastIndex)));
  }
}

function stripFuriBrackets(text) {
  return String(text || '').replace(/([\u4E00-\u9FFF々ヶ]+)\[[^\]]+\]/g, '$1');
}

function normalizeResult(raw, fallbackOriginal = '') {
  const pairs = Array.isArray(raw.pairs)
    ? raw.pairs
        .filter((p) => p && (p.src || p.furi || p.dst))
        .map((p) => {
          const furi = String(p.furi || '').trim();
          const src = String(p.src || stripFuriBrackets(furi)).trim();
          return {
            src,
            furi,
            dst: String(p.dst || '').trim(),
          };
        })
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
  const furi = raw.furi ? String(raw.furi).trim() : '';
  return {
    pairs: original || translation ? [{ src: original, furi, dst: translation }] : [],
    original,
    translation,
    reading: raw.reading ? String(raw.reading).trim() : '',
  };
}

function applyResultDisplay(entry) {
  const mode = displayModeEl.value;
  const showFuri = furiganaToggleEl.checked;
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

      if (pair.src || pair.furi) {
        const srcEl = document.createElement('p');
        srcEl.className = 'pair-src';
        if (showFuri && pair.furi) {
          renderFuriganaInto(srcEl, pair.furi, pair.src);
        } else {
          srcEl.textContent = pair.src;
        }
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

    const singleFuri = entry.pairs.length === 1 ? entry.pairs[0].furi : '';
    if (showFuri && singleFuri) {
      renderFuriganaInto(readingBlock, singleFuri, entry.pairs[0].src);
      readingBlock.classList.remove('hidden');
    } else if (entry.reading) {
      readingBlock.textContent = entry.reading;
      readingBlock.classList.remove('hidden');
    } else {
      readingBlock.classList.add('hidden');
    }
  }

  speedBadge.textContent = `${entry.elapsedSec}s`;
  resultMeta.classList.remove('hidden');
  analyzeBtn.classList.toggle('hidden', !entry.original);
  copyBtn.classList.toggle('hidden', !entry.translation);
  updateClearVisibility();
}

function renderResult(raw, elapsedSec, fallbackOriginal = '') {
  const normalized = normalizeResult(raw, fallbackOriginal);
  lastRendered = { ...normalized, elapsedSec };
  resetStudyPanel();
  applyResultDisplay(lastRendered);
}

function setStudyStatus(text, isError = false) {
  if (!text) {
    studyStatusEl.textContent = '';
    studyStatusEl.classList.add('hidden');
    studyStatusEl.classList.remove('is-error');
    return;
  }
  studyStatusEl.textContent = text;
  studyStatusEl.classList.remove('hidden');
  studyStatusEl.classList.toggle('is-error', isError);
}

function renderStudyAnalysis(data) {
  studyBodyEl.textContent = '';
  const grammar = Array.isArray(data.grammar)
    ? data.grammar.filter((g) => g && (g.pattern || g.meaning || g.note))
    : [];
  const kanji = Array.isArray(data.kanji)
    ? data.kanji.filter((k) => k && (k.word || k.meaning))
    : [];

  if (grammar.length > 0) {
    const sec = document.createElement('div');
    sec.className = 'study-section';

    const label = document.createElement('span');
    label.className = 'study-section-label';
    label.textContent = 'Ngữ pháp';
    sec.appendChild(label);

    const ul = document.createElement('ul');
    ul.className = 'grammar-list';

    for (const item of grammar) {
      const li = document.createElement('li');
      li.className = 'grammar-item';

      const top = document.createElement('div');
      top.className = 'grammar-top';

      if (item.pattern) {
        const pat = document.createElement('span');
        pat.className = 'grammar-pattern';
        pat.textContent = String(item.pattern).trim();
        top.appendChild(pat);
      }
      if (item.meaning) {
        const mean = document.createElement('span');
        mean.className = 'grammar-meaning';
        mean.textContent = String(item.meaning).trim();
        top.appendChild(mean);
      }
      li.appendChild(top);

      if (item.note) {
        const note = document.createElement('p');
        note.className = 'grammar-note';
        note.textContent = String(item.note).trim();
        li.appendChild(note);
      }

      ul.appendChild(li);
    }

    sec.appendChild(ul);
    studyBodyEl.appendChild(sec);
  }

  if (kanji.length > 0) {
    const sec = document.createElement('div');
    sec.className = 'study-section';

    const label = document.createElement('span');
    label.className = 'study-section-label';
    label.textContent = 'Từ vựng & Kanji';
    sec.appendChild(label);

    const ul = document.createElement('ul');
    ul.className = 'kanji-list';

    for (const item of kanji) {
      const li = document.createElement('li');
      li.className = 'kanji-item';

      const top = document.createElement('div');
      top.className = 'kanji-top';

      if (item.word) {
        const w = document.createElement('span');
        w.className = 'kanji-word';
        w.textContent = String(item.word).trim();
        top.appendChild(w);
      }
      if (item.reading) {
        const r = document.createElement('span');
        r.className = 'kanji-reading';
        r.textContent = String(item.reading).trim();
        top.appendChild(r);
      }
      if (item.hanViet) {
        const hv = document.createElement('span');
        hv.className = 'kanji-hv';
        hv.textContent = String(item.hanViet).trim().toUpperCase();
        top.appendChild(hv);
      }
      li.appendChild(top);

      if (item.meaning) {
        const m = document.createElement('p');
        m.className = 'kanji-meaning';
        m.textContent = String(item.meaning).trim();
        li.appendChild(m);
      }

      ul.appendChild(li);
    }

    sec.appendChild(ul);
    studyBodyEl.appendChild(sec);
  }

  if (grammar.length === 0 && kanji.length === 0) {
    setStudyStatus('Không có điểm ngữ pháp hay Kanji nổi bật.');
  }

  if (data.elapsedSec) {
    studySpeedEl.textContent = `${data.elapsedSec}s`;
    studySpeedEl.classList.remove('hidden');
  }
}

closeStudyBtn.addEventListener('click', () => {
  studyCard.classList.add('hidden');
  analyzeBtn.classList.remove('is-active');
});

analyzeBtn.addEventListener('click', async () => {
  const sourceText = (lastRendered?.original || originalTextEl.value || '').trim();
  if (!sourceText || isAnalyzing) return;

  // Nếu đoạn này đã phân tích rồi -> chỉ bật/tắt khung (0 tốn token)
  if (lastAnalysis && lastAnalysis.key === sourceText) {
    const willShow = studyCard.classList.contains('hidden');
    studyCard.classList.toggle('hidden', !willShow);
    analyzeBtn.classList.toggle('is-active', willShow);
    if (willShow) {
      studyCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    return;
  }

  isAnalyzing = true;
  analyzeBtn.disabled = true;
  analyzeBtn.classList.add('is-active');
  studyCard.classList.remove('hidden');
  studyBodyEl.textContent = '';
  studySpeedEl.classList.add('hidden');
  setStudyStatus('Đang phân tích...');
  studyCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  const startTime = performance.now();
  try {
    const prompt = [
      'Bạn là giáo viên ngôn ngữ ngắn gọn, chính xác. Phân tích đoạn văn bản sau cho người Việt học ngoại ngữ:',
      sourceText,
      lastRendered?.translation ? `Bản dịch tham khảo: ${lastRendered.translation}` : '',
      'Yêu cầu:',
      '- "grammar": chọn 2 đến 5 mẫu ngữ pháp/cấu trúc đáng học nhất. "pattern" là mẫu gốc, "meaning" là nghĩa ngắn, "note" giải thích tối đa 1 câu ngắn theo đúng ngữ cảnh đoạn trên.',
      '- "kanji": chọn 3 đến 8 từ vựng/chữ Hán (Kanji) quan trọng nhất. "word" là từ gốc, "reading" là Hiragana/Pinyin, "hanViet" là âm Hán-Việt chuẩn (chỉ điền nếu chắc chắn là chữ Hán, ngược lại để ""), "meaning" là nghĩa ngắn sát ngữ cảnh (KHÔNG bịa chiết tự bộ thủ hay nét vẽ).',
      'Chỉ trả về JSON hợp lệ (không giải thích thừa): {"grammar":[{"pattern":"","meaning":"","note":""}],"kanji":[{"word":"","reading":"","hanViet":"","meaning":""}]}',
    ]
      .filter(Boolean)
      .join('\n');

    const result = await callModelChain([{ text: prompt }]);
    const elapsedSec = ((performance.now() - startTime) / 1000).toFixed(1);
    lastAnalysis = {
      key: sourceText,
      grammar: result.grammar || [],
      kanji: result.kanji || [],
      elapsedSec,
    };
    setStudyStatus('');
    renderStudyAnalysis(lastAnalysis);
  } catch (err) {
    setStudyStatus(err?.message || 'Lỗi phân tích.', true);
  } finally {
    isAnalyzing = false;
    analyzeBtn.disabled = false;
  }
});

function buildFuriganaInstruction() {
  if (!furiganaToggleEl.checked) {
    return {
      rule: 'Chỉ điền "reading" (pinyin/romaji) nếu chỉ có 1 câu ngắn; nếu >= 2 câu để "".',
      schema: '{"pairs":[{"src":"","dst":""}],"reading":""}',
    };
  }
  return {
    rule: 'Nếu câu gốc là tiếng Nhật có chữ Hán (Kanji), điền thêm "furi" gắn Hiragana ngay sau từng cụm Kanji theo mẫu "続編[ぞくへん]制作[せいさく]" (giữ nguyên Kana/số); nếu không có Kanji để "furi": "". Chỉ điền "reading" (pinyin/romaji) nếu chỉ có 1 câu ngắn không dùng furi.',
    schema: '{"pairs":[{"src":"","furi":"","dst":""}],"reading":""}',
  };
}

async function runTextTranslation(text) {
  const startTime = performance.now();
  setStatus('Đang dịch...');
  try {
    const furiSpec = buildFuriganaInstruction();
    const prompt = [
      `Bạn là công cụ dịch thuật khách quan cho tài liệu, báo chí và truyện hư cấu. Hãy tách thành từng câu/ý tự nhiên rồi dịch sát nghĩa nguyên văn (${sourceLangEl.value}) sang ${targetLangEl.value}:`,
      text,
      `Trả về mảng "pairs" khớp 1-1 từng câu gốc (src) với câu dịch (dst). ${furiSpec.rule}`,
      `Chỉ trả về JSON hợp lệ (không giải thích): ${furiSpec.schema}`,
    ].join('\n');

    const result = await callModelChain([{ text: prompt }]);
    const elapsedSec = ((performance.now() - startTime) / 1000).toFixed(1);
    renderResult(result, elapsedSec, text);
    setStatus('');
  } catch (err) {
    setStatus(err?.message || 'Lỗi dịch.', true);
  }
}

// Chuyển Blob ảnh (từ Clipboard Windows Win+Shift+S hoặc kéo-thả) sang JPEG gọn tối đa 1600px
function blobToJpegDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      try {
        const MAX_SIDE = 1600;
        const downscale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
        const outW = Math.max(1, Math.round(img.naturalWidth * downscale));
        const outH = Math.max(1, Math.round(img.naturalHeight * downscale));

        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, outW, outH);
        ctx.drawImage(img, 0, 0, outW, outH);

        resolve(canvas.toDataURL('image/jpeg', 0.85));
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Không đọc được ảnh.'));
    };
    img.src = objectUrl;
  });
}

// Hàm dịch ảnh dùng chung cho Chụp trong RAM (Alt+Q), Win+Shift+S, Dán Clipboard và Kéo-thả
async function translateImageDataUrl(jpegDataUrl) {
  const { geminiApiKey } = store.get('geminiApiKey');
  if (!geminiApiKey) {
    showView('settings');
    apiKeyEl.focus();
    setSettingsStatus('Nhập Gemini API Key trước.');
    return;
  }

  const startTime = performance.now();
  setStatus('Đang dịch...');
  previewImg.src = jpegDataUrl;
  previewImg.classList.remove('hidden');
  updateClearVisibility();

  try {
    const furiSpec = buildFuriganaInstruction();
    const prompt = [
      `Bạn là công cụ dịch thuật khách quan cho tài liệu, báo chí và truyện hư cấu. Đọc đầy đủ toàn bộ chữ trong ảnh (${sourceLangEl.value}), kể cả chữ nhỏ và nhiều bong bóng thoại, rồi dịch sát nghĩa nguyên văn sang ${targetLangEl.value}.`,
      'Sắp theo đúng thứ tự đọc (truyện Nhật từ phải sang trái, trên xuống dưới) và tách thành mảng "pairs" khớp 1-1 từng câu hoặc từng bong bóng thoại (src: chữ gốc, dst: câu dịch).',
      furiSpec.rule,
      `Chỉ trả về JSON hợp lệ (không giải thích): ${furiSpec.schema}`,
    ].join('\n');

    const result = await callModelChain([
      { text: prompt },
      { inline_data: { mime_type: 'image/jpeg', data: jpegDataUrl.split(',')[1] } },
    ]);

    const elapsedSec = ((performance.now() - startTime) / 1000).toFixed(1);
    renderResult(result, elapsedSec);
    setStatus('');
  } catch (err) {
    setStatus(err?.message || 'Lỗi dịch ảnh.', true);
  }
}

async function translateImageBlob(blob) {
  try {
    setStatus('Đang xử lý ảnh...');
    const jpegDataUrl = await blobToJpegDataUrl(blob);
    await translateImageDataUrl(jpegDataUrl);
  } catch (err) {
    setStatus(err?.message || 'Không đọc được ảnh.', true);
  }
}

// Bấm nút 📋 để đọc thẳng ảnh/chữ từ Win32 Clipboard (không hiện hộp xin quyền)
pasteBtn.addEventListener('click', async () => {
  if (isCapturing) await cancelActiveCapture();
  pasteBtn.disabled = true;
  try {
    const clip = await apiPost('/_aoi/clipboard');
    if (clip?.ok && clip.kind === 'image' && clip.dataUrl) {
      await translateImageDataUrl(clip.dataUrl);
      return;
    }
    if (clip?.ok && clip.kind === 'text' && clip.text) {
      previewImg.classList.add('hidden');
      originalTextEl.value = clip.text;
      autoResizeSource();
      updateClearVisibility();
      await runTextTranslation(clip.text);
      return;
    }
    setStatus(clip?.error || 'Chưa có ảnh trong Clipboard (chụp bằng Win + Shift + S trước).', true);
  } catch (err) {
    setStatus(err?.message || 'Không đọc được Clipboard.', true);
  } finally {
    pasteBtn.disabled = false;
  }
});

// Nhấn Ctrl + V ở bất kỳ đâu trong Side Panel để dán ảnh từ Win + Shift + S và dịch ngay
window.addEventListener('paste', async (e) => {
  if (translateView.classList.contains('hidden')) return;

  const items = e.clipboardData?.items;
  if (!items) return;

  for (const item of items) {
    if (item.type.startsWith('image/')) {
      e.preventDefault();
      const file = item.getAsFile();
      if (file) {
        if (isCapturing) await cancelActiveCapture();
        await translateImageBlob(file);
      }
      return;
    }
  }

  // Nếu dán chữ khi không focus vào ô nhập liệu -> tự điền và dịch luôn
  if (document.activeElement !== originalTextEl) {
    const text = e.clipboardData.getData('text/plain').trim();
    if (text) {
      e.preventDefault();
      previewImg.classList.add('hidden');
      originalTextEl.value = text;
      autoResizeSource();
      updateClearVisibility();
      await runTextTranslation(text);
    }
  }
});

// Hỗ trợ kéo-thả file ảnh từ máy tính vào khung dịch
translateView.addEventListener('dragover', (e) => {
  if ([...(e.dataTransfer?.items || [])].some((it) => it.type.startsWith('image/'))) {
    e.preventDefault();
    translatorCard?.classList.add('is-drop-active');
  }
});

translateView.addEventListener('dragleave', (e) => {
  if (!translateView.contains(e.relatedTarget)) {
    translatorCard?.classList.remove('is-drop-active');
  }
});

translateView.addEventListener('drop', async (e) => {
  translatorCard?.classList.remove('is-drop-active');
  const file = [...(e.dataTransfer?.files || [])].find((f) => f.type.startsWith('image/'));
  if (!file) return;
  e.preventDefault();
  if (isCapturing) await cancelActiveCapture();
  await translateImageBlob(file);
});

// Luồng SSE nhận ảnh chụp trong RAM (Alt+Q / Chụp & Dịch) hoặc ảnh Win+Shift+S từ backend Python
function connectDesktopEvents() {
  if (!TOKEN) return;
  const evtSource = new EventSource(`/_aoi/events?token=${encodeURIComponent(TOKEN)}`);
  evtSource.onmessage = async (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'DESKTOP_IMAGE_READY' && msg.imageId) {
        setCapturingState(false);
        if (translateView.classList.contains('hidden')) showView('translate');
        const imgRes = await fetch(
          `/_aoi/image/${encodeURIComponent(msg.imageId)}?token=${encodeURIComponent(TOKEN)}`,
        );
        const payload = await imgRes.json();
        if (payload?.ok && payload.dataUrl) {
          await translateImageDataUrl(payload.dataUrl);
        }
      } else if (msg.type === 'CAPTURE_CANCELLED') {
        setCapturingState(false);
        setStatus('');
      } else if (msg.type === 'CAPTURE_ERROR') {
        setCapturingState(false);
        setStatus(msg.error || 'Không chụp được màn hình.', true);
      } else if (msg.type === 'RECORD_STATE' || msg.type === 'RECORD_SAVED') {
        if (msg.type === 'RECORD_SAVED' || msg.status?.state === 'recording') {
          if (recordView?.classList.contains('hidden')) {
            showView('record', { persistTab: true });
          }
        }
        window.AoiRecorder?.handleServerEvent?.(msg);
        window.AoiEditor?.handleServerEvent?.(msg);
      }
    } catch (err) {
      setCapturingState(false);
      setStatus(err?.message || 'Lỗi nhận ảnh từ Windows.', true);
    }
  };
}
connectDesktopEvents();

// --- Màn hình 3: Test trực tiếp & so sánh sống động các model ---
let testTickerId = null;
let cachedTestSampleUrl = '';

function stopTestTicker() {
  if (testTickerId) {
    clearInterval(testTickerId);
    testTickerId = null;
  }
}

// Dựng ảnh mẫu gồm 1 câu tiếng Nhật (Kanji + Kana) và 1 câu tiếng Trung để so chất lượng đọc & dịch
function getTestSampleDataUrl() {
  if (cachedTestSampleUrl) return cachedTestSampleUrl;

  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 148;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Khung viền nhẹ chia 2 câu rõ ràng
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(14, 14, canvas.width - 28, 54);
  ctx.fillRect(14, 80, canvas.width - 28, 54);

  ctx.fillStyle = '#0f172a';
  ctx.font = '600 24px "Yu Gothic", "Meiryo", system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText('夢を追いかけることを諦めないで。', 28, 41);

  ctx.font = '600 24px "Microsoft YaHei", system-ui, sans-serif';
  ctx.fillText('保持好奇心，每天进步一点点。', 28, 107);

  cachedTestSampleUrl = canvas.toDataURL('image/jpeg', 0.9);
  return cachedTestSampleUrl;
}

function createRaceCard(model) {
  const card = document.createElement('article');
  card.className = 'card race-card';

  const head = document.createElement('div');
  head.className = 'race-head';

  const left = document.createElement('div');
  left.className = 'race-left';

  const rankEl = document.createElement('span');
  rankEl.className = 'race-rank hidden';

  const spinnerEl = document.createElement('span');
  spinnerEl.className = 'race-spinner hidden';

  const nameEl = document.createElement('span');
  nameEl.className = 'race-name';
  nameEl.textContent = model.shortName;
  nameEl.title = model.id;

  left.append(rankEl, spinnerEl, nameEl);

  const badges = document.createElement('div');
  badges.className = 'race-badges';

  const tokEl = document.createElement('span');
  tokEl.className = 'race-tok hidden';

  const timeEl = document.createElement('span');
  timeEl.className = 'race-time';
  timeEl.textContent = 'Sẵn sàng';

  badges.append(tokEl, timeEl);
  head.append(left, badges);

  const barTrack = document.createElement('div');
  barTrack.className = 'race-bar-track';
  const barFill = document.createElement('div');
  barFill.className = 'race-bar-fill';
  barTrack.appendChild(barFill);

  const outputEl = document.createElement('div');
  outputEl.className = 'race-output hidden';

  card.append(head, barTrack, outputEl);

  return { card, rankEl, spinnerEl, tokEl, timeEl, barFill, outputEl };
}

function prepareTestScreen() {
  testSampleImg.src = getTestSampleDataUrl();
  if (testRaceListEl.children.length === 0) {
    for (const model of activeChain) {
      const ui = createRaceCard(model);
      testRaceListEl.appendChild(ui.card);
    }
  }
}

runTestBtn.addEventListener('click', async () => {
  const apiKey = apiKeyEl.value.trim();
  if (!apiKey) {
    showView('settings');
    apiKeyEl.focus();
    setSettingsStatus('Nhập API Key trước.');
    return;
  }

  stopTestTicker();
  runTestBtn.disabled = true;
  runTestBtn.textContent = 'Đang chạy...';

  const sampleUrl = getTestSampleDataUrl();
  testSampleImg.src = sampleUrl;
  const sampleBase64 = sampleUrl.split(',')[1];

  const prompt = [
    `Bạn là công cụ dịch thuật khách quan. Đọc toàn bộ 2 câu trong ảnh (tiếng Nhật và tiếng Trung) rồi dịch tự nhiên sang ${targetLangEl.value}.`,
    'Tách thành mảng "pairs" khớp 1-1 từng câu (src: chữ gốc, dst: câu dịch).',
    'Chỉ trả về JSON hợp lệ (không giải thích): {"pairs":[{"src":"","dst":""}]}',
  ].join('\n');

  const parts = [
    { text: prompt },
    { inline_data: { mime_type: 'image/jpeg', data: sampleBase64 } },
  ];

  // Dựng thẻ mới cho từng model và bắt đầu cuộc đua trực tiếp
  testRaceListEl.textContent = '';
  const startAll = performance.now();
  let finishRank = 0;

  const entries = activeChain.map((model) => {
    const ui = createRaceCard(model);
    ui.spinnerEl.classList.remove('hidden');
    ui.timeEl.textContent = '0.0s';
    testRaceListEl.appendChild(ui.card);
    return { model, ui, done: false, ok: false, ms: Infinity };
  });

  // Đồng hồ đếm từng 0.1s sống động cho các model đang chạy
  testTickerId = setInterval(() => {
    const elapsed = performance.now() - startAll;
    const pct = Math.min(96, (elapsed / MODEL_TIMEOUT_MS) * 100);
    for (const item of entries) {
      if (item.done) continue;
      item.ui.timeEl.textContent = `${(elapsed / 1000).toFixed(1)}s`;
      item.ui.barFill.style.width = `${pct}%`;
    }
  }, 100);

  await Promise.all(
    entries.map(async (item) => {
      const started = performance.now();
      try {
        const res = await fetchSingleModel(apiKey, item.model.id, parts);
        const ms = performance.now() - started;

        if (!res.ok) {
          await recordUsage(item.model.id, 0);
          if (res.status === 404) await markModelRetired(item.model.id);
          throw new Error(`Lỗi ${res.status}`);
        }

        const json = await res.json();
        const usage = json?.usageMetadata || {};
        const tokens =
          usage.totalTokenCount ||
          (usage.promptTokenCount || 0) + (usage.candidatesTokenCount || 0);
        await recordUsage(item.model.id, tokens);

        const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const normalized = normalizeResult(parseModelJson(rawText));

        finishRank += 1;
        item.done = true;
        item.ok = true;
        item.ms = ms;

        item.ui.spinnerEl.classList.add('hidden');
        item.ui.rankEl.textContent = `#${finishRank}`;
        item.ui.rankEl.classList.remove('hidden');
        if (finishRank === 1) {
          item.ui.rankEl.classList.add('is-first');
          item.ui.card.classList.add('is-winner');
        }

        item.ui.timeEl.textContent = `${(ms / 1000).toFixed(2)}s`;
        item.ui.timeEl.classList.add('is-ok');

        if (tokens > 0) {
          item.ui.tokEl.textContent = `${tokens} tok`;
          item.ui.tokEl.classList.remove('hidden');
        }

        item.ui.outputEl.textContent = '';
        for (const pair of normalized.pairs) {
          if (pair.src) {
            const pSrc = document.createElement('p');
            pSrc.className = 'race-line-src';
            pSrc.textContent = pair.src;
            item.ui.outputEl.appendChild(pSrc);
          }
          if (pair.dst) {
            const pDst = document.createElement('p');
            pDst.className = 'race-line-dst';
            pDst.textContent = pair.dst;
            item.ui.outputEl.appendChild(pDst);
          }
        }
        item.ui.outputEl.classList.remove('hidden');
      } catch (err) {
        const ms = performance.now() - started;
        const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
        item.done = true;
        item.ok = false;
        item.ms = Infinity;

        item.ui.spinnerEl.classList.add('hidden');
        item.ui.card.classList.add('is-fail');
        item.ui.timeEl.textContent = isTimeout ? '> 15s' : err?.message || 'Lỗi';
        item.ui.timeEl.classList.add('is-fail');
        item.ui.barFill.style.width = '100%';

        const pErr = document.createElement('p');
        pErr.className = 'race-err-msg';
        pErr.textContent = isTimeout
          ? `Quá thời gian 15s (${(ms / 1000).toFixed(1)}s)`
          : err?.message || 'Không phản hồi';
        item.ui.outputEl.textContent = '';
        item.ui.outputEl.appendChild(pErr);
        item.ui.outputEl.classList.remove('hidden');
      }
    })
  );

  stopTestTicker();

  // Xếp lại thứ tự từ nhanh nhất -> chậm nhất -> lỗi và căn tỷ lệ thanh tốc độ trực quan
  const okEntries = entries.filter((e) => e.ok);
  const maxOkMs = okEntries.length > 0 ? Math.max(...okEntries.map((e) => e.ms)) : MODEL_TIMEOUT_MS;

  entries.sort((a, b) => {
    if (a.ok && b.ok) return a.ms - b.ms;
    if (a.ok) return -1;
    if (b.ok) return 1;
    return 0;
  });

  for (const item of entries) {
    if (item.ok) {
      const ratio = Math.max(12, Math.round((item.ms / maxOkMs) * 100));
      item.ui.barFill.style.width = `${ratio}%`;
    }
    testRaceListEl.appendChild(item.ui.card);
  }

  runTestBtn.disabled = false;
  runTestBtn.textContent = '⚡ Chạy lại';
});
