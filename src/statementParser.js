import { normalizeVietnamese } from '../shared/quickParser.js';
import { readXlsxRows } from './xlsxReader.js';

function toTitleCaseSimple(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .replace(/(^|[\s\-_/])(\p{L})/gu, (_, sep, ch) => sep + ch.toUpperCase());
}

// Chuẩn hóa chuỗi để khớp từ khóa ổn định (đổi dấu *, _, -, / thành khoảng trắng)
export function normalizeMatchText(str) {
  return normalizeVietnamese(String(str || '').replace(/[*_\-/.,;:]+/g, ' '));
}

function parseVndNumber(raw) {
  if (raw === undefined || raw === null || raw === '') return 0;
  const cleaned = String(raw).trim().replace(/\s+/g, '');
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(cleaned)) {
    return Number(cleaned.replace(/[.,]/g, '')) || 0;
  }
  const numeric = Number(cleaned.replace(/,/g, ''));
  return Number.isFinite(numeric) ? Math.round(Math.abs(numeric)) : 0;
}

// Chuyển ngày DD-MM-YYYY [HH:mm:ss] hoặc DD/MM/YYYY sang { isoDate, createdAt, stamp }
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

function detectColumnMap(rows) {
  for (let i = 0; i < Math.min(rows.length, 35); i += 1) {
    const cells = rows[i].cells;
    let dateCol = '';
    let detailCol = '';
    let debitCol = '';
    let creditCol = '';
    let counterAccountCol = '';
    let counterNameCol = '';
    let refCol = '';

    for (const [col, rawVal] of Object.entries(cells)) {
      const norm = normalizeVietnamese(rawVal);
      if (!dateCol && (norm.includes('ngay giao dich') || norm.includes('transaction date'))) {
        dateCol = col;
      } else if (
        !detailCol &&
        (norm.includes('noi dung') || norm.includes('transaction details') || norm.includes('dien giai'))
      ) {
        detailCol = col;
      } else if (!debitCol && (norm === 'ghi no' || norm.includes('phat sinh no') || norm === 'debit')) {
        debitCol = col;
      } else if (!creditCol && (norm === 'ghi co' || norm.includes('phat sinh co') || norm === 'credit')) {
        creditCol = col;
      } else if (
        !counterAccountCol &&
        (norm.includes('so tai khoan doi ung') || norm.includes('corresponsive account'))
      ) {
        counterAccountCol = col;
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
        headerRowIndex: i,
        dateCol,
        detailCol: detailCol || 'C',
        debitCol: debitCol || 'D',
        creditCol: creditCol || 'E',
        counterAccountCol: counterAccountCol || 'G',
        counterNameCol: counterNameCol || 'H',
        refCol: refCol || 'J',
      };
    }
  }
  return null;
}

// Tạo khóa tra cứu Sổ nhớ: ưu tiên Số TK đối ứng ổn định, dự phòng bằng tên đối ứng (cho mã đơn 1 lần như PSP/CHR)
function buildRuleKeys(counterAccount, counterName, detail) {
  const cleanAcct = String(counterAccount || '').trim().replace(/\s+/g, '');
  const isEphemeralOrderCode = /^(PSP|CHR)\d/i.test(cleanAcct);
  const acctKey = cleanAcct && !isEphemeralOrderCode ? `acct:${cleanAcct}` : '';

  let cleanName = String(counterName || '').trim();
  if (/dich vu di dong truc\s*tuyen/i.test(normalizeVietnamese(cleanName))) {
    const momoPerson = String(detail || '').match(/\d+-([A-Z\s]+?)\s+chuyen tien/i);
    if (momoPerson) cleanName = momoPerson[1].trim();
  }
  const nameNorm = normalizeVietnamese(cleanName);
  const nameKey = nameNorm ? `name:${nameNorm}` : '';

  let merchantKey = '';
  if (!acctKey && !nameKey) {
    const cardMatch = String(detail || '').match(/GD thanh toan tai\s+([^,;]+)/i);
    if (cardMatch) {
      const mNorm = normalizeMatchText(cardMatch[1].replace(/\s*,\s*the\s+\d+.*$/i, ''));
      if (mNorm) merchantKey = `kw:${mNorm}`;
    }
  }

  return {
    primaryKey: acctKey || nameKey || merchantKey,
    fallbackKey: acctKey && nameKey ? nameKey : '',
    acctSuffix: cleanAcct && !isEphemeralOrderCode ? cleanAcct.slice(-4) : '',
  };
}

// Làm gọn chuỗi ghi chú gốc từ sao kê (chỉ hiển thị rõ tên đối tác, không tự đoán danh mục)
function extractCleanFallbackNote(detail, counterName) {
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

  return (
    detailStr
      .replace(/;\s*thoi gian GD:.*$/i, '')
      .replace(/^(?:CT\s+(?:DI|DEN):\S+\s*)/i, '')
      .trim()
      .slice(0, 80) || 'Giao dịch ngân hàng'
  );
}

// Khớp quy tắc từ khóa do người dùng tự cấu hình (ưu tiên từ khóa dài hơn)
function findKeywordRule(keywordRules, type, searchableNorm) {
  for (const entry of keywordRules) {
    if (entry.rule.type !== 'any' && entry.rule.type !== type) continue;
    if (searchableNorm.includes(entry.needle)) {
      return entry.rule;
    }
  }
  return null;
}

/**
 * Tìm các giao dịch cũ đang ở danh mục 'Khác' khớp với quy tắc (Từ khóa / Tên đối ứng) của người dùng.
 * An toàn tuyệt đối: không bao giờ ghi đè các giao dịch bạn đã phân loại vào danh mục cụ thể.
 */
export function findMatchingTransactionsForRules(transactions = [], rules = []) {
  const matchers = [];
  for (const rule of rules) {
    if (!rule?.ruleKey) continue;
    let rawNeedle = '';
    if (rule.ruleKey.startsWith('kw:')) rawNeedle = rule.ruleKey.slice(3);
    else if (rule.ruleKey.startsWith('name:')) rawNeedle = rule.ruleKey.slice(5);
    else continue;

    const needle = normalizeMatchText(rawNeedle);
    if (needle) matchers.push({ needle, rule });
  }
  if (matchers.length === 0) return [];
  matchers.sort((a, b) => b.needle.length - a.needle.length);

  const updates = [];
  for (const tx of transactions) {
    if (tx.category !== 'Khác' || !tx.note) continue;
    const noteNorm = normalizeMatchText(tx.note);
    const matched = findKeywordRule(matchers, tx.type, noteNorm);
    if (!matched) continue;

    const nextCategory = matched.category || 'Khác';
    const nextNote = matched.label ? matched.label : tx.note;
    if (nextCategory === tx.category && nextNote === tx.note) continue;

    updates.push({
      ...tx,
      category: nextCategory,
      note: nextNote,
    });
  }
  return updates;
}

/**
 * Gom nhóm các ghi chú thực tế đang ở danh mục 'Khác' trong dữ liệu của người dùng
 * để liệt kê cho người dùng bấm chọn tạo quy tắc (không phải tự nhớ chữ/số để gõ tay).
 */
export function groupUncategorizedNotes(transactions = [], rules = []) {
  const existingRuleKeys = new Set(rules.map((r) => r.ruleKey));
  const byGroup = new Map();

  for (const tx of transactions) {
    if (tx.category !== 'Khác') continue;
    const rawNote = String(tx.note || '').trim();
    if (!rawNote) continue;

    const norm = normalizeMatchText(rawNote);
    if (!norm) continue;

    const groupKey = `${tx.type}::${norm}`;
    let entry = byGroup.get(groupKey);
    if (!entry) {
      entry = {
        groupKey,
        type: tx.type,
        note: rawNote,
        keyword: norm,
        count: 0,
        totalAmount: 0,
        hasRule: existingRuleKeys.has(`kw:${norm}`) || existingRuleKeys.has(`name:${norm}`),
      };
      byGroup.set(groupKey, entry);
    }
    entry.count += 1;
    entry.totalAmount += Number(tx.amount) || 0;
  }

  return Array.from(byGroup.values()).sort(
    (a, b) => b.count - a.count || b.totalAmount - a.totalAmount,
  );
}

/**
 * Phân tích file sao kê .xlsx (VietinBank) 100% minh bạch theo bảng Quy tắc do người dùng tự đặt:
 * 1) Khớp chính xác theo Số TK đối ứng (acct:...)
 * 2) Khớp theo Tên đối ứng (name:...)
 * 3) Khớp theo Từ khóa do người dùng cấu hình (kw:...)
 * 4) Còn lại -> giữ danh mục 'Khác' và gắn needsReview = true (KHÔNG tự đoán mò!)
 */
export async function parseBankStatementXlsx(
  arrayBuffer,
  existingTransactions = [],
  accountRules = [],
) {
  const rows = await readXlsxRows(arrayBuffer);
  const colMap = detectColumnMap(rows);

  if (!colMap) {
    throw new Error('Không nhận diện được bảng sao kê (cần cột Ngày giao dịch & Ghi Nợ/Ghi Có).');
  }

  // Tách bảng quy tắc thành 2 chỉ mục: tra cứu chính xác (acct/name) và danh sách từ khóa (kw) xếp dài -> ngắn
  const exactRulesMap = new Map();
  const keywordRules = [];
  for (const rule of accountRules) {
    if (!rule?.ruleKey) continue;
    if (rule.ruleKey.startsWith('kw:')) {
      const needle = normalizeMatchText(rule.ruleKey.slice(3));
      if (needle) keywordRules.push({ needle, rule });
    } else {
      exactRulesMap.set(rule.ruleKey, rule);
    }
  }
  keywordRules.sort((a, b) => b.needle.length - a.needle.length);

  // Bảng đối chiếu chống trùng 2 lớp
  const existingIds = new Set(existingTransactions.map((tx) => tx.id));
  const existingFuzzyCounts = Object.create(null);
  for (const tx of existingTransactions) {
    const key = `${tx.date}|${tx.type}|${tx.amount}`;
    existingFuzzyCounts[key] = (existingFuzzyCounts[key] || 0) + 1;
  }

  const seenIdCount = Object.create(null);
  const parsedItems = [];

  for (let i = colMap.headerRowIndex + 1; i < rows.length; i += 1) {
    const cells = rows[i].cells;
    const dateInfo = parseBankDate(cells[colMap.dateCol]);
    if (!dateInfo) continue;

    const debit = parseVndNumber(cells[colMap.debitCol]);
    const credit = parseVndNumber(cells[colMap.creditCol]);
    if (debit <= 0 && credit <= 0) continue;

    const type = debit > 0 ? 'expense' : 'income';
    const amount = debit > 0 ? debit : credit;
    const detail = cells[colMap.detailCol] || '';
    const counterAccount = cells[colMap.counterAccountCol] || '';
    const counterName = cells[colMap.counterNameCol] || '';
    const refNo = String(cells[colMap.refCol] || '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '');

    const baseId = refNo
      ? `vtb_${refNo}_${type}_${amount}`
      : `vtb_${dateInfo.stamp}_${type}_${amount}`;
    seenIdCount[baseId] = (seenIdCount[baseId] || 0) + 1;
    const id = seenIdCount[baseId] > 1 ? `${baseId}_${seenIdCount[baseId]}` : baseId;

    const { primaryKey, fallbackKey, acctSuffix } = buildRuleKeys(
      counterAccount,
      counterName,
      detail,
    );

    const fallbackNote = extractCleanFallbackNote(detail, counterName);
    const searchableNorm = normalizeMatchText(`${counterName} ${detail}`);
    const isCardFee = /^phi gd thanh toan tai\b/i.test(normalizeVietnamese(detail));

    // Chỉ áp đúng quy tắc do người dùng tự đặt: 1. Số TK / Tên đối ứng -> 2. Từ khóa của bạn -> 3. Cần phân loại
    const exactMatch =
      (primaryKey && exactRulesMap.get(primaryKey)) ||
      (fallbackKey && exactRulesMap.get(fallbackKey)) ||
      null;
    const kwMatch = !exactMatch ? findKeywordRule(keywordRules, type, searchableNorm) : null;
    const matchedRule = exactMatch || kwMatch;

    let category = 'Khác';
    let finalNote = fallbackNote;
    let tag = '';
    let needsReview = true;
    let matchedByRule = false;

    if (matchedRule) {
      matchedByRule = true;
      category = matchedRule.category;
      const baseLabel = matchedRule.label || fallbackNote;
      finalNote = isCardFee && kwMatch ? `Phí ngoại tệ · ${baseLabel}` : baseLabel;
      tag = exactMatch ? 'Theo TK' : 'Từ khóa';
      needsReview = false;
    }

    // Chống trùng
    const fuzzyKey = `${dateInfo.isoDate}|${type}|${amount}`;
    let isDuplicate = existingIds.has(id);
    if (!isDuplicate && existingFuzzyCounts[fuzzyKey] > 0) {
      isDuplicate = true;
      existingFuzzyCounts[fuzzyKey] -= 1;
    }

    parsedItems.push({
      id,
      type,
      amount,
      category,
      date: dateInfo.isoDate,
      note: finalNote,
      createdAt: dateInfo.createdAt,
      ruleKey: primaryKey,
      fallbackRuleKey: fallbackKey,
      acctSuffix,
      isDuplicate,
      needsReview: needsReview && !isDuplicate,
      matchedByRule,
      saveRule: false,
      tag,
      selected: !isDuplicate,
    });
  }

  if (parsedItems.length === 0) {
    throw new Error('Không tìm thấy giao dịch nào trong file Excel này.');
  }

  parsedItems.sort((a, b) => b.createdAt - a.createdAt);

  return {
    bankName: 'VietinBank',
    items: parsedItems,
  };
}
