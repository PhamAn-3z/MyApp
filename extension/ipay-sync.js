// Module độc lập: nhận file Excel (.xlsx) từ VietinBank iPay ngay trong RAM và đẩy các khoản chi lên Aoi Minato.
// Tách riêng hoàn toàn khỏi sidepanel.js (dịch tiếng Nhật/Trung) để dễ bảo trì.
(() => {
  const DEFAULT_AM_URL = 'https://aoi-minato.flugel.workers.dev';
  const EOCD_SIG = 0x06054b50;
  const CD_SIG = 0x02014b50;
  const LFH_SIG = 0x04034b50;
  const textDecoder = new TextDecoder('utf-8');

  // --- Phần tử giao diện ---
  const ipayCard = document.getElementById('ipay-card');
  const ipayHintEl = document.getElementById('ipay-hint');
  const ipayArmBtn = document.getElementById('ipay-arm-btn');
  const ipayCancelBtn = document.getElementById('ipay-cancel-btn');
  const ipayPinBtn = document.getElementById('ipay-pin-btn');
  const ipayStatusEl = document.getElementById('ipay-status');
  const ipayPreviewEl = document.getElementById('ipay-preview');
  const ipayPreviewMetaEl = document.getElementById('ipay-preview-meta');
  const ipayPreviewListEl = document.getElementById('ipay-preview-list');
  const ipaySaveBtn = document.getElementById('ipay-save-btn');
  const ipayDiscardBtn = document.getElementById('ipay-discard-btn');
  const ipayOpenAmLink = document.getElementById('ipay-open-am');
  const footerOpenAmLink = document.getElementById('footer-open-am');

  const amPinEl = document.getElementById('am-pin');
  const amUrlEl = document.getElementById('am-url');
  const amSaveBtn = document.getElementById('am-save-btn');
  const amSettingsStatusEl = document.getElementById('am-settings-status');
  const openSettingsBtn = document.getElementById('open-settings-btn');

  if (!ipayCard) return;

  let amPin = '';
  let amUrl = DEFAULT_AM_URL;
  let currentTabUrl = '';
  let isArmed = false;
  let isBusy = false;
  let pendingItems = [];

  // ========================
  // 1. Bộ đọc .xlsx thuần JS
  // ========================
  function base64ToArrayBuffer(base64) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes.buffer;
  }

  function findEocd(view, length) {
    const minOffset = Math.max(0, length - 65557);
    for (let offset = length - 22; offset >= minOffset; offset -= 1) {
      if (view.getUint32(offset, true) === EOCD_SIG) return offset;
    }
    throw new Error('Dữ liệu không đúng định dạng .xlsx.');
  }

  async function inflateRaw(compressedBytes) {
    const stream = new Blob([compressedBytes])
      .stream()
      .pipeThrough(new DecompressionStream('deflate-raw'));
    const buffer = await new Response(stream).arrayBuffer();
    return new Uint8Array(buffer);
  }

  async function extractZipEntryText(bytes, view, entry) {
    if (view.getUint32(entry.localHeaderOffset, true) !== LFH_SIG) {
      throw new Error('Cấu trúc file .xlsx bị lỗi.');
    }
    const nameLen = view.getUint16(entry.localHeaderOffset + 26, true);
    const extraLen = view.getUint16(entry.localHeaderOffset + 28, true);
    const dataStart = entry.localHeaderOffset + 30 + nameLen + extraLen;
    const slice = bytes.subarray(dataStart, dataStart + entry.compressedSize);

    let rawBytes;
    if (entry.compression === 0) rawBytes = slice;
    else if (entry.compression === 8) rawBytes = await inflateRaw(slice);
    else throw new Error(`Không hỗ trợ kiểu nén ZIP (${entry.compression}).`);
    return textDecoder.decode(rawBytes);
  }

  async function readXlsxRows(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer);
    const eocdOffset = findEocd(view, bytes.length);

    const totalEntries = view.getUint16(eocdOffset + 10, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);

    const wanted = new Set(['xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml']);
    const entries = Object.create(null);
    let firstWorksheet = null;

    let cursor = cdOffset;
    for (let i = 0; i < totalEntries; i += 1) {
      if (view.getUint32(cursor, true) !== CD_SIG) break;
      const compression = view.getUint16(cursor + 10, true);
      const compressedSize = view.getUint32(cursor + 20, true);
      const nameLen = view.getUint16(cursor + 28, true);
      const extraLen = view.getUint16(cursor + 30, true);
      const commentLen = view.getUint16(cursor + 32, true);
      const localHeaderOffset = view.getUint32(cursor + 42, true);

      const name = textDecoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
      cursor += 46 + nameLen + extraLen + commentLen;

      if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(name) && !firstWorksheet) {
        firstWorksheet = { compression, compressedSize, localHeaderOffset };
      }
      if (!wanted.has(name)) continue;
      entries[name] = await extractZipEntryText(bytes, view, {
        compression,
        compressedSize,
        localHeaderOffset,
      });
    }

    if (!entries['xl/worksheets/sheet1.xml'] && firstWorksheet) {
      entries['xl/worksheets/sheet1.xml'] = await extractZipEntryText(bytes, view, firstWorksheet);
    }

    const sheetXml = entries['xl/worksheets/sheet1.xml'];
    if (!sheetXml) throw new Error('Không tìm thấy sheet dữ liệu trong file Excel.');

    // Parse sharedStrings.xml
    const sharedStrings = [];
    if (entries['xl/sharedStrings.xml']) {
      const ssDoc = new DOMParser().parseFromString(
        entries['xl/sharedStrings.xml'],
        'application/xml',
      );
      const siNodes = ssDoc.getElementsByTagName('si');
      for (let i = 0; i < siNodes.length; i += 1) {
        const tNodes = siNodes[i].getElementsByTagName('t');
        let text = '';
        for (let j = 0; j < tNodes.length; j += 1) text += tNodes[j].textContent || '';
        sharedStrings.push(text);
      }
    }

    // Parse sheet1.xml
    const doc = new DOMParser().parseFromString(sheetXml, 'application/xml');
    const rowNodes = doc.getElementsByTagName('row');
    const rows = [];

    for (let i = 0; i < rowNodes.length; i += 1) {
      const rowEl = rowNodes[i];
      const cells = Object.create(null);
      const cellNodes = rowEl.getElementsByTagName('c');

      for (let j = 0; j < cellNodes.length; j += 1) {
        const cell = cellNodes[j];
        const ref = cell.getAttribute('r') || '';
        const col = ref.replace(/\d+/g, '');
        if (!col) continue;

        const type = cell.getAttribute('t');
        let value = '';
        if (type === 's') {
          const vNode = cell.getElementsByTagName('v')[0];
          const idx = vNode ? Number(vNode.textContent) : NaN;
          value = Number.isInteger(idx) ? (sharedStrings[idx] ?? '') : '';
        } else if (type === 'inlineStr') {
          const tNodes = cell.getElementsByTagName('t');
          for (let k = 0; k < tNodes.length; k += 1) value += tNodes[k].textContent || '';
        } else {
          const vNode = cell.getElementsByTagName('v')[0];
          value = vNode ? vNode.textContent || '' : '';
        }
        if (value !== '') cells[col] = value;
      }
      if (Object.keys(cells).length > 0) rows.push({ cells });
    }
    return rows;
  }

  // ========================
  // 2. Phân tích sao kê VietinBank (5 cột Web iPay & 10 cột cũ — chỉ lấy khoản chi)
  // ========================
  function normalizeVi(text) {
    return String(text || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseAbsVnd(raw) {
    if (raw === undefined || raw === null || raw === '') return 0;
    const cleaned = String(raw)
      .trim()
      .replace(/^[+\-−]+/, '')
      .replace(/\s+/g, '');
    if (!cleaned) return 0;
    if (/^\d{1,3}(?:[.,]\d{3})+$/.test(cleaned)) {
      return Number(cleaned.replace(/[.,]/g, '')) || 0;
    }
    const num = Number(cleaned.replace(/,/g, ''));
    return Number.isFinite(num) ? Math.round(Math.abs(num)) : 0;
  }

  function parseSignedVnd(raw) {
    const trimmed = String(raw ?? '').trim();
    const isNegative = trimmed.startsWith('-') || trimmed.startsWith('−');
    return { sign: isNegative ? '-' : '+', amount: parseAbsVnd(trimmed) };
  }

  function parseBankDate(raw) {
    const match = String(raw || '')
      .trim()
      .match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (!match) return null;
    const dd = match[1].padStart(2, '0');
    const mm = match[2].padStart(2, '0');
    const yyyy = match[3];
    const hh = (match[4] || '00').padStart(2, '0');
    const mi = (match[5] || '00').padStart(2, '0');
    const ss = (match[6] || '00').padStart(2, '0');
    const isoDate = `${yyyy}-${mm}-${dd}`;
    const ts = Date.parse(`${isoDate}T${hh}:${mi}:${ss}+07:00`);
    return {
      isoDate,
      shortDate: `${dd}/${mm}`,
      hhmm: match[4] ? `${hh}:${mi}` : '',
      createdAt: Number.isFinite(ts) ? ts : Date.now(),
      stamp: `${yyyy}${mm}${dd}${hh}${mi}${ss}`,
    };
  }

  function detectColumns(rows) {
    for (let i = 0; i < Math.min(rows.length, 35); i += 1) {
      const cells = rows[i].cells;
      let dateCol = '';
      let detailCol = '';
      let debitCol = '';
      let creditCol = '';
      let amountCol = '';
      let counterNameCol = '';
      let refCol = '';

      for (const [col, val] of Object.entries(cells)) {
        const norm = normalizeVi(val);
        if (
          !dateCol &&
          (norm === 'ngay' ||
            norm.includes('ngay giao dich') ||
            norm.includes('ngay gd') ||
            norm.includes('transaction date'))
        ) {
          dateCol = col;
        } else if (
          !detailCol &&
          (norm.includes('noi dung') ||
            norm.includes('transaction details') ||
            norm.includes('dien giai'))
        ) {
          detailCol = col;
        } else if (!debitCol && (norm === 'ghi no' || norm.includes('phat sinh no') || norm === 'debit')) {
          debitCol = col;
        } else if (!creditCol && (norm === 'ghi co' || norm.includes('phat sinh co') || norm === 'credit')) {
          creditCol = col;
        } else if (!amountCol && (norm.includes('so tien gd') || norm === 'so tien' || norm === 'amount')) {
          amountCol = col;
        } else if (
          !counterNameCol &&
          (norm.includes('ten tai khoan doi ung') || norm.includes('corresponsive name'))
        ) {
          counterNameCol = col;
        } else if (
          !refCol &&
          (norm.includes('ma giao dich') || norm.includes('reference no') || norm.includes('so tham chieu'))
        ) {
          refCol = col;
        }
      }

      if (dateCol && (debitCol || creditCol)) {
        return {
          mode: 'split',
          headerRowIndex: i,
          dateCol,
          detailCol: detailCol || 'C',
          debitCol: debitCol || 'D',
          creditCol: creditCol || 'E',
          amountCol: '',
          counterNameCol,
          refCol,
        };
      }
      if (dateCol && amountCol) {
        return {
          mode: 'signed',
          headerRowIndex: i,
          dateCol,
          detailCol: detailCol || 'C',
          debitCol: '',
          creditCol: '',
          amountCol,
          counterNameCol: '',
          refCol: '',
        };
      }
    }
    return null;
  }

  function extractRefFromDetail(detail) {
    const str = String(detail || '').trim();
    const ctMatch = str.match(/^CT\s+(?:DI|DEN):\s*([A-Za-z0-9_-]{8,24})\b/i);
    if (ctMatch) return ctMatch[1];
    const qrMatch = str.match(/^([0-9A-Z]{12,20})\s+[0-9A-Z]{10,24}\b/);
    if (qrMatch) return qrMatch[1];
    return '';
  }

  function extractCleanNote(detail, counterName) {
    const detailStr = String(detail || '').trim();
    const counterStr = String(counterName || '').trim();

    const isCardFee = /^phi gd thanh toan tai\b/i.test(normalizeVi(detailStr));
    const cardMatch = detailStr.match(/GD thanh toan tai\s+([^,;]+)/i);
    if (cardMatch) {
      const merchant = cardMatch[1].replace(/\s*,\s*the\s+\d+.*$/i, '').trim();
      return isCardFee ? `Phí ngoại tệ · ${merchant}` : merchant;
    }

    if (counterStr) {
      return counterStr.slice(0, 80);
    }

    const cleaned = detailStr
      .replace(/;\s*thoi gian GD:.*$/i, '')
      .replace(/^CT\s+(?:DI|DEN):\S+\s*/i, '')
      .replace(/^[0-9A-Z]{12,20}\s+[0-9A-Z]{10,24}\s+/i, '')
      .replace(/^QR\s*-\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim();

    return cleaned.slice(0, 80) || 'Chi tiêu ngân hàng';
  }

  async function parseVietinBankExpenses(arrayBuffer, existingTransactions = []) {
    const rows = await readXlsxRows(arrayBuffer);
    const colMap = detectColumns(rows);
    if (!colMap) {
      throw new Error('Không nhận diện được bảng sao kê trong file Excel.');
    }

    const existingExpenses = existingTransactions.filter((tx) => tx.type !== 'income');
    const existingIds = new Set(existingExpenses.map((tx) => tx.id));
    const fuzzyCounts = Object.create(null);
    for (const tx of existingExpenses) {
      const k = `${tx.date}|${tx.amount}`;
      fuzzyCounts[k] = (fuzzyCounts[k] || 0) + 1;
    }

    const seenIdCount = Object.create(null);
    const freshItems = [];
    let dupeCount = 0;
    let skippedIncomeCount = 0;

    for (let i = colMap.headerRowIndex + 1; i < rows.length; i += 1) {
      const cells = rows[i].cells;
      const dateInfo = parseBankDate(cells[colMap.dateCol]);
      if (!dateInfo) continue;

      let amount = 0;
      if (colMap.mode === 'signed') {
        const parsed = parseSignedVnd(cells[colMap.amountCol]);
        if (parsed.amount <= 0) continue;
        if (parsed.sign !== '-') {
          skippedIncomeCount += 1;
          continue;
        }
        amount = parsed.amount;
      } else {
        const debit = parseAbsVnd(cells[colMap.debitCol]);
        const credit = parseAbsVnd(cells[colMap.creditCol]);
        if (debit <= 0) {
          if (credit > 0) skippedIncomeCount += 1;
          continue;
        }
        amount = debit;
      }

      const detail = cells[colMap.detailCol] || '';
      const counterName = colMap.counterNameCol ? cells[colMap.counterNameCol] || '' : '';
      const rawRef = colMap.refCol ? cells[colMap.refCol] || '' : extractRefFromDetail(detail);
      const refNo = String(rawRef)
        .trim()
        .replace(/[^a-zA-Z0-9_-]/g, '');

      const baseId = refNo
        ? `vtb_${refNo}_expense_${amount}`
        : `vtb_${dateInfo.stamp}_expense_${amount}`;
      seenIdCount[baseId] = (seenIdCount[baseId] || 0) + 1;
      const id = seenIdCount[baseId] > 1 ? `${baseId}_${seenIdCount[baseId]}` : baseId;

      const fuzzyKey = `${dateInfo.isoDate}|${amount}`;
      let isDuplicate = existingIds.has(id);
      if (!isDuplicate && fuzzyCounts[fuzzyKey] > 0) {
        isDuplicate = true;
        fuzzyCounts[fuzzyKey] -= 1;
      }

      if (isDuplicate) {
        dupeCount += 1;
        continue;
      }

      freshItems.push({
        id,
        type: 'expense',
        amount,
        category: 'Khác',
        date: dateInfo.isoDate,
        shortDate: dateInfo.shortDate,
        hhmm: dateInfo.hhmm,
        note: extractCleanNote(detail, counterName),
        createdAt: dateInfo.createdAt,
        selected: true,
      });
    }

    return { freshItems, dupeCount, skippedIncomeCount };
  }

  // ========================
  // 3. Giao tiếp API Aoi Minato Cloud
  // ========================
  function getCleanBaseUrl() {
    return String(amUrl || DEFAULT_AM_URL)
      .trim()
      .replace(/\/+$/, '');
  }

  async function amApiRequest(path, { method = 'GET', pin = amPin, body } = {}) {
    const base = getCleanBaseUrl();
    const headers = {};
    if (pin) headers.Authorization = `Bearer ${pin}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const res = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(15_000) : undefined,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || data?.ok === false) {
      throw new Error(data?.error || `Lỗi kết nối AM (HTTP ${res.status})`);
    }
    return data;
  }

  async function pushExpensesToAm(items) {
    const CHUNK = 40;
    for (let i = 0; i < items.length; i += CHUNK) {
      const chunk = items.slice(i, i + CHUNK).map(({ id, amount, date, note, createdAt }) => ({
        id,
        type: 'expense',
        amount,
        category: 'Khác',
        date,
        note: String(note || '').trim(),
        createdAt,
      }));
      await amApiRequest('/api/transactions', {
        method: 'POST',
        body: { items: chunk },
      });
    }
  }

  function formatVnd(amount) {
    return `${Math.round(amount).toLocaleString('vi-VN')} ₫`;
  }

  // ========================
  // 4. Quản lý giao diện thẻ iPay trong Side Panel
  // ========================
  function setIpayStatus(text, kind = '') {
    if (!text) {
      ipayStatusEl.textContent = '';
      ipayStatusEl.className = 'ipay-status hidden';
      return;
    }
    ipayStatusEl.textContent = text;
    ipayStatusEl.className = `ipay-status${kind ? ` is-${kind}` : ''}`;
  }

  function isOnIpayHost(url) {
    return /^https:\/\/ipay\.vietinbank\.vn\b/i.test(url || '');
  }

  function isOnIpayHistory(url) {
    return /^https:\/\/ipay\.vietinbank\.vn\/payment-history/i.test(url || '');
  }

  function renderCardState() {
    const onIpay = isOnIpayHost(currentTabUrl);
    const onHistory = isOnIpayHistory(currentTabUrl);

    if (ipayOpenAmLink) {
      ipayOpenAmLink.href = `${getCleanBaseUrl()}/?tab=expense`;
    }
    if (footerOpenAmLink) {
      footerOpenAmLink.href = `${getCleanBaseUrl()}/`;
    }

    // Chỉ hiện thẻ iPay khi đang mở trang VietinBank iPay (hoặc đang có danh sách xem trước chưa lưu)
    if (!onIpay && pendingItems.length === 0) {
      ipayCard.classList.add('hidden');
      return;
    }
    ipayCard.classList.remove('hidden');

    const hasPreview = pendingItems.length > 0;
    ipayPreviewEl.classList.toggle('hidden', !hasPreview);

    if (hasPreview) {
      const selectedCount = pendingItems.filter((it) => it.selected).length;
      ipayHintEl.classList.add('hidden');
      ipayPinBtn.classList.add('hidden');
      ipayArmBtn.classList.add('hidden');
      ipayCancelBtn.classList.add('hidden');
      ipayDiscardBtn.disabled = isBusy;
      ipaySaveBtn.disabled = isBusy || selectedCount === 0;
      ipaySaveBtn.textContent = isBusy ? 'Đang lưu...' : `Lưu ${selectedCount} khoản vào AM`;
      return;
    }

    if (!amPin) {
      ipayHintEl.textContent = 'Nhập Mã PIN Cloud của Aoi Minato để đồng bộ.';
      ipayHintEl.classList.remove('hidden');
      ipayPinBtn.classList.remove('hidden');
      ipayArmBtn.classList.add('hidden');
      ipayCancelBtn.classList.add('hidden');
      return;
    }

    ipayPinBtn.classList.add('hidden');

    if (isArmed) {
      ipayHintEl.textContent = 'Bấm nút "Xuất Excel" trên iPay — dữ liệu sẽ vào thẳng AM (0 file rác).';
      ipayHintEl.classList.remove('hidden');
      ipayArmBtn.classList.add('hidden');
      ipayCancelBtn.classList.remove('hidden');
      return;
    }

    ipayCancelBtn.classList.add('hidden');
    ipayArmBtn.classList.remove('hidden');
    ipayArmBtn.disabled = isBusy || !onHistory;

    if (!onHistory) {
      ipayHintEl.textContent = 'Đăng nhập iPay và vào mục Lịch sử giao dịch để bật đồng bộ.';
      ipayHintEl.classList.remove('hidden');
    } else {
      ipayHintEl.classList.add('hidden');
    }
  }

  function renderPreviewList(dupeCount, skippedIncomeCount) {
    ipayPreviewListEl.textContent = '';

    const updateTotals = () => {
      const selected = pendingItems.filter((it) => it.selected);
      const sum = selected.reduce((acc, it) => acc + it.amount, 0);
      const extras = [];
      if (dupeCount > 0) extras.push(`bỏ ${dupeCount} trùng`);
      if (skippedIncomeCount > 0) extras.push(`bỏ ${skippedIncomeCount} thu`);
      const extraText = extras.length > 0 ? ` (${extras.join(', ')})` : '';
      ipayPreviewMetaEl.textContent = `${selected.length} khoản mới · ${formatVnd(sum)}${extraText}`;
      ipaySaveBtn.disabled = isBusy || selected.length === 0;
      ipaySaveBtn.textContent = isBusy ? 'Đang lưu...' : `Lưu ${selected.length} khoản vào AM`;
    };

    for (const item of pendingItems) {
      const li = document.createElement('li');
      li.className = 'ipay-row';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'ipay-check';
      cb.checked = item.selected;
      cb.addEventListener('change', () => {
        item.selected = cb.checked;
        li.classList.toggle('is-off', !item.selected);
        updateTotals();
      });

      const info = document.createElement('div');
      info.className = 'ipay-row-info';

      const noteEl = document.createElement('span');
      noteEl.className = 'ipay-row-note';
      noteEl.textContent = item.note;

      const dateEl = document.createElement('span');
      dateEl.className = 'ipay-row-date';
      dateEl.textContent = item.hhmm ? `${item.shortDate} · ${item.hhmm}` : item.shortDate;

      info.appendChild(noteEl);
      info.appendChild(dateEl);

      const amtEl = document.createElement('span');
      amtEl.className = 'ipay-row-amt';
      amtEl.textContent = formatVnd(item.amount);

      li.appendChild(cb);
      li.appendChild(info);
      li.appendChild(amtEl);
      ipayPreviewListEl.appendChild(li);
    }

    updateTotals();
    renderCardState();
  }

  async function refreshActiveTab() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      currentTabUrl = tab?.url || '';
      if (isArmed && !isOnIpayHistory(currentTabUrl)) {
        isArmed = false;
        await chrome.runtime.sendMessage({ type: 'CANCEL_IPAY_CAPTURE' }).catch(() => {});
      }
      renderCardState();
    } catch {
      // Bỏ qua nếu không đọc được tab
    }
  }

  async function initAmSettings() {
    const data = await chrome.storage.local.get(['amPin', 'amUrl']);
    amPin = String(data.amPin || '').trim();
    amUrl = String(data.amUrl || DEFAULT_AM_URL).trim() || DEFAULT_AM_URL;
    if (amPinEl) amPinEl.value = amPin;
    if (amUrlEl) amUrlEl.value = amUrl;
    await refreshActiveTab();
  }

  // --- Sự kiện nút bấm ---
  ipayPinBtn.addEventListener('click', () => {
    openSettingsBtn?.click();
    requestAnimationFrame(() => amPinEl?.focus());
  });

  ipayArmBtn.addEventListener('click', async () => {
    if (isBusy) return;
    setIpayStatus('');
    isBusy = true;
    renderCardState();

    try {
      const res = await chrome.runtime.sendMessage({ type: 'START_IPAY_CAPTURE' });
      if (!res?.ok) {
        setIpayStatus(res?.error || 'Không bật được chế độ nhận Excel.', 'err');
      } else {
        isArmed = true;
        setIpayStatus('Đang chờ bạn bấm "Xuất Excel" trên iPay...', 'wait');
      }
    } catch (err) {
      setIpayStatus(err?.message || 'Lỗi kết nối Extension.', 'err');
    } finally {
      isBusy = false;
      renderCardState();
    }
  });

  ipayCancelBtn.addEventListener('click', async () => {
    isArmed = false;
    setIpayStatus('');
    await chrome.runtime.sendMessage({ type: 'CANCEL_IPAY_CAPTURE' }).catch(() => {});
    renderCardState();
  });

  ipayDiscardBtn.addEventListener('click', () => {
    pendingItems = [];
    setIpayStatus('');
    renderCardState();
  });

  ipaySaveBtn.addEventListener('click', async () => {
    const chosen = pendingItems.filter((it) => it.selected);
    if (chosen.length === 0 || isBusy) return;

    isBusy = true;
    ipaySaveBtn.disabled = true;
    ipaySaveBtn.textContent = 'Đang đẩy lên AM...';
    setIpayStatus('');

    try {
      await pushExpensesToAm(chosen);
      const savedCount = chosen.length;
      pendingItems = [];
      setIpayStatus(`✓ Đã lưu ${savedCount} khoản chi lên Aoi Minato (0 file rác).`, 'ok');
    } catch (err) {
      setIpayStatus(err?.message || 'Lỗi lưu dữ liệu lên Aoi Minato.', 'err');
    } finally {
      isBusy = false;
      renderCardState();
    }
  });

  if (amSaveBtn) {
    amSaveBtn.addEventListener('click', async () => {
      const nextPin = String(amPinEl?.value || '').trim();
      const nextUrl = String(amUrlEl?.value || DEFAULT_AM_URL).trim() || DEFAULT_AM_URL;

      amSettingsStatusEl.textContent = '';
      amSettingsStatusEl.className = 'status hidden';

      if (!nextPin) {
        amPin = '';
        amUrl = nextUrl;
        await chrome.storage.local.set({ amPin: '', amUrl: nextUrl });
        amSettingsStatusEl.textContent = 'Đã xóa Mã PIN Aoi Minato.';
        amSettingsStatusEl.className = 'status';
        renderCardState();
        return;
      }

      amSaveBtn.disabled = true;
      amSaveBtn.textContent = 'Đang kiểm tra...';
      try {
        amUrl = nextUrl;
        await amApiRequest('/api/transactions', { pin: nextPin });
        amPin = nextPin;
        await chrome.storage.local.set({ amPin: nextPin, amUrl: nextUrl });
        amSettingsStatusEl.textContent = '✓ Đã kết nối Aoi Minato Cloud.';
        amSettingsStatusEl.className = 'status is-ok';
        renderCardState();
      } catch (err) {
        amSettingsStatusEl.textContent = err?.message || 'Sai Mã PIN hoặc không kết nối được.';
        amSettingsStatusEl.className = 'status is-error';
      } finally {
        amSaveBtn.disabled = false;
        amSaveBtn.textContent = 'Kiểm tra & Lưu PIN AM';
      }
    });
  }

  // Nhận gói .xlsx trong RAM từ ipay-bridge.js
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type !== 'IPAY_EXCEL_CAPTURED') return false;

    isArmed = false;
    chrome.storage.local.remove('activeIpayTabId').catch(() => {});

    if (!message.ok) {
      setIpayStatus(message.error || 'Không bắt được file Excel.', message.timeout ? '' : 'err');
      renderCardState();
      return false;
    }

    (async () => {
      isBusy = true;
      setIpayStatus('Đã bắt được Excel trong RAM — đang đối chiếu Cloud...', 'wait');
      renderCardState();

      try {
        const buffer = base64ToArrayBuffer(message.base64);
        const cloudRes = await amApiRequest('/api/transactions');
        const existing = Array.isArray(cloudRes?.transactions) ? cloudRes.transactions : [];
        const { freshItems, dupeCount, skippedIncomeCount } = await parseVietinBankExpenses(
          buffer,
          existing,
        );

        if (freshItems.length === 0) {
          pendingItems = [];
          const note =
            dupeCount > 0
              ? `✓ Đã đồng bộ đủ — ${dupeCount} khoản chi đều đã có trên AM.`
              : 'Không tìm thấy khoản chi mới nào trong file Excel.';
          setIpayStatus(note, 'ok');
          return;
        }

        pendingItems = freshItems;
        isBusy = false;
        setIpayStatus('');
        renderPreviewList(dupeCount, skippedIncomeCount);
      } catch (err) {
        pendingItems = [];
        setIpayStatus(err?.message || 'Lỗi phân tích file Excel.', 'err');
      } finally {
        isBusy = false;
        renderCardState();
      }
    })();

    return false;
  });

  chrome.tabs.onActivated.addListener(() => {
    refreshActiveTab();
  });

  chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
    if (tab?.active && (changeInfo.url || changeInfo.status === 'complete')) {
      refreshActiveTab();
    }
  });

  initAmSettings();
})();
