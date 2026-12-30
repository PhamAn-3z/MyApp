import { normalizeVietnamese } from '../shared/quickParser.js';
import { readXlsxRows } from './xlsxReader.js';

// Cửa hàng / dịch vụ nhận diện rõ ràng (chỉ đưa các tên thương hiệu chắc chắn, không đoán bừa cá nhân)
const MERCHANT_RULES = [
  { test: /\bfamilymart\b/i, label: 'FamilyMart', category: 'Ăn uống' },
  { test: /\bcheers\b/i, label: 'Cheers', category: 'Ăn uống' },
  { test: /\bcircle\s*k\b/i, label: 'Circle K', category: 'Ăn uống' },
  { test: /\bgs25\b/i, label: 'GS25', category: 'Ăn uống' },
  { test: /\bministop\b/i, label: 'Ministop', category: 'Ăn uống' },
  { test: /\b7[-\s]?eleven\b/i, label: '7-Eleven', category: 'Ăn uống' },
  { test: /\bwincommerce|winmart\b/i, label: 'WinMart', category: 'Ăn uống' },
  { test: /\bbach hoa xanh\b/i, label: 'Bách Hóa Xanh', category: 'Ăn uống' },
  { test: /\bcoopmart|co\.opmart\b/i, label: 'Co.opmart', category: 'Ăn uống' },
  { test: /\bhighlands\b/i, label: 'Highlands Coffee', category: 'Ăn uống' },
  { test: /\bphuc long\b/i, label: 'Phúc Long', category: 'Ăn uống' },
  { test: /\bkatina|katinat\b/i, label: 'Katinat', category: 'Ăn uống' },
  { test: /\bstarbucks\b/i, label: 'Starbucks', category: 'Ăn uống' },
  { test: /\bgoogle\*?(?:google\s*\*?)?one\b/i, label: 'Google One', category: 'Học tập' },
  { test: /\banthropic|claude\b/i, label: 'Anthropic Claude', category: 'Học tập' },
  { test: /\bopenai|chatgpt\b/i, label: 'OpenAI ChatGPT', category: 'Học tập' },
  { test: /\bgithub\b/i, label: 'GitHub', category: 'Học tập' },
  { test: /\bcursor\b/i, label: 'Cursor AI', category: 'Học tập' },
  { test: /\bdai hoc fpt\b/i, label: 'Đại học FPT', category: 'Học tập' },
  { test: /\btruong dai hoc|hoc phi\b/i, label: '', category: 'Học tập' },
  { test: /\bgrab\b/i, label: 'Grab', category: 'Di chuyển' },
  { test: /\bxanh\s*sm\b/i, label: 'Xanh SM', category: 'Di chuyển' },
  { test: /\bshopee\b/i, label: 'Shopee', category: 'Mua sắm' },
  { test: /\blazada\b/i, label: 'Lazada', category: 'Mua sắm' },
  { test: /\btiktok\s*shop\b/i, label: 'TikTok Shop', category: 'Mua sắm' },
  { test: /\bcgv|lotte\s*cinema|galaxy\s*cinema\b/i, label: '', category: 'Giải trí' },
  { test: /\bspotify|netflix|steam\b/i, label: '', category: 'Giải trí' },
];

const FOOD_STORE_REGEX =
  /\b(com|pho|bun|banh|tra|ca phe|cafe|coffee|nuoc ep|quan|an vat|lau|nuong|oc|che|sua|kem|pizza|ga ran|sushi|thuc pham|mart|food|drink|tea)\b/i;

function toTitleCaseSimple(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .replace(/(^|[\s\-_/])(\p{L})/gu, (_, sep, ch) => sep + ch.toUpperCase());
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

function detectOwnerName(rows) {
  for (const row of rows.slice(0, 25)) {
    for (const val of Object.values(row.cells)) {
      const text = String(val || '');
      const m = text.match(/(?:Quý khách hàng|Customer)\s*:\s*(.+)$/i);
      if (m && m[1].trim()) {
        return normalizeVietnamese(m[1]);
      }
    }
  }
  return '';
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
    let counterBankCol = '';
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
        !counterBankCol &&
        (norm.includes('ngan hang doi ung') || norm.includes('corresponsive bank'))
      ) {
        counterBankCol = col;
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
        counterBankCol: counterBankCol || 'I',
        refCol: refCol || 'J',
      };
    }
  }
  return null;
}

function formatShortBankName(rawBank) {
  const norm = normalizeVietnamese(rawBank);
  if (!norm) return '';
  if (norm.includes('agribank')) return 'Agribank';
  if (norm.includes('vietinbank') || norm.includes('cong thuong')) return 'VietinBank';
  if (norm.includes('vietcombank')) return 'Vietcombank';
  if (norm.includes('bidv')) return 'BIDV';
  if (norm.includes('techcombank') || norm.includes('ky thuong')) return 'Techcombank';
  if (norm.includes('quan doi') || norm.startsWith('mb')) return 'MB Bank';
  if (norm.includes('vpbank')) return 'VPBank';
  if (norm.includes('acb')) return 'ACB';
  if (norm.includes('tpbank')) return 'TPBank';
  return String(rawBank).split('_')[0].trim();
}

function isSelfTransferRow(ownerNorm, counterName, detail) {
  if (!ownerNorm) return false;
  const counterNorm = normalizeVietnamese(counterName);
  if (!counterNorm) return false;

  if (counterNorm === ownerNorm) return true;
  if (
    counterNorm.includes(ownerNorm) &&
    /(dnse|ssi|vndirect|tcbs|vps|mbs|hsc|chung khoan|jsc|securities)/i.test(counterNorm)
  ) {
    return true;
  }
  const detailNorm = normalizeVietnamese(detail);
  if (counterNorm.includes(ownerNorm) && detailNorm.includes(ownerNorm)) {
    return true;
  }
  return false;
}

// Tạo khóa tra cứu Sổ nhớ: ưu tiên Số TK đối ứng ổn định, dự phòng bằng tên đối ứng (cho mã QR 1 lần như PSP/CHR)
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

  // Với giao dịch thẻ quốc tế không có số TK đối ứng -> dùng tên dịch vụ
  let merchantKey = '';
  if (!acctKey && !nameKey) {
    const cardMatch = String(detail || '').match(/GD thanh toan tai\s+([^,;]+)/i);
    if (cardMatch) {
      const mNorm = normalizeVietnamese(cardMatch[1].replace(/\s*,\s*the\s+\d+.*$/i, ''));
      if (mNorm) merchantKey = `merchant:${mNorm}`;
    }
  }

  return {
    primaryKey: acctKey || nameKey || merchantKey,
    fallbackKey: acctKey && nameKey ? nameKey : '',
    acctSuffix: cleanAcct && !isEphemeralOrderCode ? cleanAcct.slice(-4) : '',
  };
}

function classifyBuiltInRow({ type, detail, counterName }) {
  const detailStr = String(detail || '').trim();
  const counterStr = String(counterName || '').trim();
  const combinedNorm = normalizeVietnamese(`${counterStr} ${detailStr}`);

  // 1. Lãi ngân hàng, ATM, phí ngân hàng -> chắc chắn
  if (/\btra lai tai khoan\b/i.test(combinedNorm)) {
    return { category: 'Khác', note: 'Lãi tài khoản ngân hàng', tag: 'Lãi NH', certain: true };
  }
  if (/\bphi rut tien mat\b/i.test(combinedNorm)) {
    return { category: 'Nhà cửa & Hóa đơn', note: 'Phí rút ATM', tag: 'Phí NH', certain: true };
  }
  if (/\brut tien mat tai atm\b/i.test(combinedNorm)) {
    return { category: 'Khác', note: 'Rút tiền mặt ATM', tag: 'ATM', certain: true };
  }
  if (/\bphi thuong nien\b/i.test(combinedNorm)) {
    return { category: 'Nhà cửa & Hóa đơn', note: 'Phí thường niên thẻ', tag: 'Phí NH', certain: true };
  }

  // 2. Thương hiệu / dịch vụ lớn rõ ràng
  const isCardFee = /^phi gd thanh toan tai\b/i.test(normalizeVietnamese(detailStr));
  const cardMerchantMatch = detailStr.match(/GD thanh toan tai\s+([^,;]+)/i);

  for (const rule of MERCHANT_RULES) {
    if (rule.test.test(combinedNorm)) {
      let note =
        rule.label ||
        (cardMerchantMatch ? cardMerchantMatch[1].trim() : toTitleCaseSimple(counterStr));
      if (isCardFee) note = `Phí ngoại tệ · ${note}`;
      return {
        category: type === 'income' ? 'Khác' : rule.category,
        note,
        tag: isCardFee ? 'Phí thẻ' : '',
        certain: true,
      };
    }
  }

  // Giao dịch thẻ quốc tế lạ -> đánh dấu chưa chắc để người dùng xem lại
  if (cardMerchantMatch) {
    const merchant = cardMerchantMatch[1].replace(/\s*,\s*the\s+\d+.*$/i, '').trim();
    return {
      category: 'Khác',
      note: isCardFee ? `Phí ngoại tệ · ${merchant}` : merchant,
      tag: isCardFee ? 'Phí thẻ' : '',
      certain: false,
    };
  }

  // 3. Đối ứng có tên cửa hàng / quán ăn hoặc cá nhân
  if (counterStr) {
    let cleanCounter = counterStr
      .replace(/^MOMO[_\s]+/i, '')
      .replace(/_[^_]+$/, '')
      .trim();
    if (!cleanCounter) cleanCounter = counterStr;

    const cleanCounterNorm = normalizeVietnamese(cleanCounter);
    const isFood = FOOD_STORE_REGEX.test(cleanCounterNorm);
    const viaZalo = /\bqua zalo\b/i.test(combinedNorm);
    const viaMomo = /\bqua momo\b/i.test(combinedNorm);

    if (/dich vu di dong truc\s*tuyen/i.test(cleanCounterNorm)) {
      const momoPerson = detailStr.match(/\d+-([A-Z\s]+?)\s+chuyen tien/i);
      if (momoPerson) cleanCounter = momoPerson[1].trim();
    }

    let note = toTitleCaseSimple(cleanCounter);
    if (viaZalo && !note.toLowerCase().includes('zalo')) note += ' (Zalo)';
    else if (viaMomo && !note.toLowerCase().includes('momo')) note += ' (MoMo)';

    if (type === 'expense' && isFood) {
      return { category: 'Ăn uống', note, tag: '', certain: true };
    }

    // Chuyển khoản cá nhân / công ty lạ chưa nằm trong Sổ nhớ -> KHÔNG đoán bừa, đưa vào tab Cần phân loại!
    return { category: 'Khác', note, tag: '', certain: false };
  }

  const shortDetail = detailStr
    .replace(/;\s*thoi gian GD:.*$/i, '')
    .replace(/^(?:CT\s+(?:DI|DEN):\S+\s*)/i, '')
    .trim();

  return {
    category: 'Khác',
    note: shortDetail.slice(0, 80) || 'Giao dịch ngân hàng',
    tag: '',
    certain: false,
  };
}

/**
 * Phân tích file sao kê .xlsx (VietinBank):
 * - Ưu tiên 1: Sổ nhớ cá nhân theo Số TK đối ứng (100% chắc chắn do bạn dạy)
 * - Ưu tiên 2: Thương hiệu / ngân hàng rõ ràng & Nội bộ
 * - Còn lại: Gắn cờ needsReview = true để bạn rà nhanh trong tab "Cần phân loại"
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

  const ownerNorm = detectOwnerName(rows);

  // Map Sổ nhớ cá nhân tra cứu O(1)
  const rulesMap = new Map();
  for (const r of accountRules) {
    if (r?.ruleKey) rulesMap.set(r.ruleKey, r);
  }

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
    const counterBank = formatShortBankName(cells[colMap.counterBankCol] || '');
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

    // Kiểm tra Sổ nhớ cá nhân trước (100% chắc chắn)
    const matchedRule =
      (primaryKey && rulesMap.get(primaryKey)) ||
      (fallbackKey && rulesMap.get(fallbackKey)) ||
      null;

    let category;
    let finalNote;
    let tag;
    let isSelfTransfer;
    let needsReview;
    let matchedByRule = false;

    if (matchedRule) {
      matchedByRule = true;
      category = matchedRule.category;
      isSelfTransfer = matchedRule.category === 'Chuyển nội bộ';
      const builtIn = classifyBuiltInRow({ type, detail, counterName });
      finalNote = matchedRule.label || builtIn.note;
      tag = isSelfTransfer ? 'Nội bộ' : 'Đã nhớ';
      needsReview = false;
    } else {
      isSelfTransfer = isSelfTransferRow(ownerNorm, counterName, detail);
      const builtIn = classifyBuiltInRow({ type, detail, counterName });

      if (isSelfTransfer) {
        category = 'Chuyển nội bộ';
        finalNote = counterBank
          ? type === 'income'
            ? `Từ ${counterBank}`
            : `Sang ${counterBank}`
          : builtIn.note;
        tag = 'Nội bộ';
        needsReview = false;
      } else {
        category = builtIn.category;
        finalNote = builtIn.note;
        tag = builtIn.tag;
        needsReview = !builtIn.certain;
      }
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
      isSelfTransfer,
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
