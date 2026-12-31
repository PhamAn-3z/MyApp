import { normalizeVietnamese } from '../shared/quickParser.js';
import { readXlsxRows } from './xlsxReader.js';

function toTitleCaseSimple(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .replace(/(^|[\s\-_/])(\p{L})/gu, (_, sep, ch) => sep + ch.toUpperCase());
}

// Chuyển chuỗi số tiền VNĐ (VD: "26.000", "543,333", "20000") thành số nguyên dương
function parseAbsVndNumber(raw) {
  if (raw === undefined || raw === null || raw === '') return 0;
  const cleaned = String(raw)
    .trim()
    .replace(/^[+\-−]+/, '')
    .replace(/\s+/g, '');
  if (!cleaned) return 0;
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(cleaned)) {
    return Number(cleaned.replace(/[.,]/g, '')) || 0;
  }
  const numeric = Number(cleaned.replace(/,/g, ''));
  return Number.isFinite(numeric) ? Math.round(Math.abs(numeric)) : 0;
}

// Phân tích cột số tiền có dấu (+/-) của mẫu Web iPay: trả về { sign: '-' | '+', amount }
function parseSignedVndNumber(raw) {
  if (raw === undefined || raw === null || raw === '') return { sign: '+', amount: 0 };
  const trimmed = String(raw).trim();
  const isNegative = trimmed.startsWith('-') || trimmed.startsWith('−');
  const amount = parseAbsVndNumber(trimmed);
  return { sign: isNegative ? '-' : '+', amount };
}

// Chuyển ngày DD-MM-YYYY [HH:mm:ss] hoặc DD/MM/YYYY [HH:mm:ss] sang { isoDate, createdAt, stamp }
function parseBankDate(raw) {
  const str = String(raw || '').trim();
  const match = str.match(
    /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/,
  );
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
    createdAt: Number.isFinite(ts) ? ts : Date.now(),
    stamp: `${yyyy}${mm}${dd}${hh}${mi}${ss}`,
  };
}

// Tự nhận diện cả 2 mẫu: Sao kê chi tiết (Ghi Nợ / Ghi Có) và Web iPay (1 cột Số tiền GD +/-)
function detectColumnMap(rows) {
  for (let i = 0; i < Math.min(rows.length, 35); i += 1) {
    const cells = rows[i].cells;
    let dateCol = '';
    let detailCol = '';
    let debitCol = '';
    let creditCol = '';
    let amountCol = '';
    let counterNameCol = '';
    let refCol = '';

    for (const [col, rawVal] of Object.entries(cells)) {
      const norm = normalizeVietnamese(rawVal);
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
      } else if (
        !amountCol &&
        (norm.includes('so tien gd') || norm === 'so tien' || norm === 'amount')
      ) {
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

// Trích mã giao dịch từ cột Nội dung khi file không có cột Mã GD riêng -> chống trùng chéo giữa 2 mẫu file
function extractRefFromDetail(detail) {
  const str = String(detail || '').trim();
  if (!str) return '';

  const ctMatch = str.match(/^CT\s+(?:DI|DEN):\s*([A-Za-z0-9_-]{8,24})\b/i);
  if (ctMatch) return ctMatch[1];

  const qrMatch = str.match(/^([0-9A-Z]{12,20})\s+[0-9A-Z]{10,24}\b/);
  if (qrMatch) return qrMatch[1];

  return '';
}

// Làm gọn ghi chú để nhìn rõ món/cửa hàng (không đoán mò danh mục)
function extractCleanNote(detail, counterName) {
  const detailStr = String(detail || '').trim();
  const counterStr = String(counterName || '').trim();
  const combinedNorm = normalizeVietnamese(`${counterStr} ${detailStr}`);

  const isCardFee = /^phi gd thanh toan tai\b/i.test(normalizeVietnamese(detailStr));
  const cardMerchantMatch = detailStr.match(/GD thanh toan tai\s+([^,;]+)/i);
  if (cardMerchantMatch) {
    const merchant = cardMerchantMatch[1].replace(/\s*,\s*the\s+\d+.*$/i, '').trim();
    return isCardFee ? `Phí ngoại tệ · ${merchant}` : merchant;
  }

  if (counterStr) {
    let cleanCounter = counterStr
      .replace(/^MOMO[_\s]+/i, '')
      .replace(/_[^_]+$/, '')
      .trim();
    if (!cleanCounter) cleanCounter = counterStr;

    if (/dich vu di dong truc\s*tuyen/i.test(normalizeVietnamese(cleanCounter))) {
      const momoPerson = detailStr.match(/\d+-([A-Z\s]+?)\s+chuyen tien/i);
      if (momoPerson) cleanCounter = momoPerson[1].trim();
    }

    let note = toTitleCaseSimple(cleanCounter);
    if (/\bqua zalo\b/i.test(combinedNorm) && !note.toLowerCase().includes('zalo')) {
      note += ' (Zalo)';
    } else if (/\bqua momo\b/i.test(combinedNorm) && !note.toLowerCase().includes('momo')) {
      note += ' (MoMo)';
    }
    return note;
  }

  const cleanedDetail = detailStr
    .replace(/;\s*thoi gian GD:.*$/i, '')
    .replace(/^CT\s+(?:DI|DEN):\S+\s*/i, '')
    .replace(/^[0-9A-Z]{12,20}\s+[0-9A-Z]{10,24}\s+/i, '')
    .replace(/^QR\s*-\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  return cleanedDetail.slice(0, 80) || 'Chi tiêu ngân hàng';
}

function detectBankLabel(rows, mode) {
  const topText = rows
    .slice(0, 12)
    .map((r) => Object.values(r.cells).join(' '))
    .join(' ');
  const norm = normalizeVietnamese(topText);
  if (norm.includes('vietinbank') || norm.includes('cong thuong viet nam')) {
    return mode === 'signed' ? 'VietinBank iPay' : 'VietinBank';
  }
  return 'Excel';
}

/**
 * Đọc file Excel sao kê (.xlsx) và chỉ lấy các khoản CHI TIÊU (tự bỏ qua các khoản thu).
 * Hỗ trợ cả 2 mẫu:
 * - Sao kê chi tiết 10 cột (Ghi Nợ / Ghi Có)
 * - Lịch sử Web VietinBank iPay 5 cột (Số tiền GD có dấu +/-)
 */
export async function parseBankStatementXlsx(arrayBuffer, existingTransactions = []) {
  const rows = await readXlsxRows(arrayBuffer);
  const colMap = detectColumnMap(rows);

  if (!colMap) {
    throw new Error(
      'Không nhận diện được bảng sao kê (cần cột Ngày và Ghi Nợ/Ghi Có hoặc Số tiền GD).',
    );
  }

  // Bảng đối chiếu chống trùng 2 lớp (chỉ so với các khoản chi đã lưu)
  const existingExpenses = existingTransactions.filter((tx) => tx.type !== 'income');
  const existingIds = new Set(existingExpenses.map((tx) => tx.id));
  const existingFuzzyCounts = Object.create(null);
  for (const tx of existingExpenses) {
    const key = `${tx.date}|${tx.amount}`;
    existingFuzzyCounts[key] = (existingFuzzyCounts[key] || 0) + 1;
  }

  const seenIdCount = Object.create(null);
  const parsedItems = [];
  let skippedIncomeCount = 0;

  for (let i = colMap.headerRowIndex + 1; i < rows.length; i += 1) {
    const cells = rows[i].cells;
    const dateInfo = parseBankDate(cells[colMap.dateCol]);
    if (!dateInfo) continue;

    let amount = 0;
    if (colMap.mode === 'signed') {
      const parsed = parseSignedVndNumber(cells[colMap.amountCol]);
      if (parsed.amount <= 0) continue;
      if (parsed.sign !== '-') {
        skippedIncomeCount += 1;
        continue;
      }
      amount = parsed.amount;
    } else {
      const debit = parseAbsVndNumber(cells[colMap.debitCol]);
      const credit = parseAbsVndNumber(cells[colMap.creditCol]);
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

    const note = extractCleanNote(detail, counterName);

    const fuzzyKey = `${dateInfo.isoDate}|${amount}`;
    let isDuplicate = existingIds.has(id);
    if (!isDuplicate && existingFuzzyCounts[fuzzyKey] > 0) {
      isDuplicate = true;
      existingFuzzyCounts[fuzzyKey] -= 1;
    }

    parsedItems.push({
      id,
      type: 'expense',
      amount,
      category: 'Khác',
      date: dateInfo.isoDate,
      note,
      createdAt: dateInfo.createdAt,
      isDuplicate,
      selected: !isDuplicate,
    });
  }

  if (parsedItems.length === 0) {
    throw new Error('Không tìm thấy khoản chi nào trong file Excel này.');
  }

  return {
    bankName: detectBankLabel(rows, colMap.mode),
    skippedIncomeCount,
    items: parsedItems,
  };
}
