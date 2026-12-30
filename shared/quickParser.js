// Bộ phân tích câu nhập thu/chi nhanh bằng JS thuần (dùng chung cho cả Web App và Cloudflare Worker)
// Mục tiêu: câu đơn giản ("phở 45k", "đổ xăng 60k", "+lương 10tr") xử lý trong 0ms, không tốn token AI.

export const EXPENSE_CATEGORIES = [
  'Ăn uống',
  'Di chuyển',
  'Nhà cửa & Hóa đơn',
  'Mua sắm',
  'Học tập',
  'Giải trí',
  'Chuyển nội bộ',
  'Khác',
];

export const INCOME_CATEGORIES = [
  'Lương',
  'Thưởng',
  'Làm thêm',
  'Được tặng',
  'Chuyển nội bộ',
  'Khác',
];

const EXPENSE_KEYWORDS = [
  {
    category: 'Ăn uống',
    words: [
      'an', 'pho', 'bun', 'com', 'mi', 'my', 'banh', 'chao', 'lau', 'nuong',
      'tra', 'ca phe', 'cafe', 'coffee', 'cf', 'sua', 'nuoc', 'sinh to', 'bia',
      'nhau', 'kem', 'do an', 'an vat', 'sang', 'trua', 'toi', 'khuya', 'ga ran',
      'pizza', 'sushi', 'oc', 'che', 'trai cay', 'hoa qua', 'sieu thi', 'di cho', 'rau', 'thit',
    ],
  },
  {
    category: 'Di chuyển',
    words: [
      'xang', 'do xang', 'grab', 'be', 'xanh sm', 'taxi', 'xe om', 'gui xe',
      've xe', 've tau', 've may bay', 'sua xe', 'rua xe', 'thay nhot', 'bus', 'buyt', 'metro', 'cau duong',
    ],
  },
  {
    category: 'Nhà cửa & Hóa đơn',
    words: [
      'tien nha', 'thue nha', 'tien phong', 'phong tro', 'tro', 'tien dien', 'dien',
      'tien nuoc', 'tien mang', 'mang', 'wifi', 'internet',
      'dien thoai', 'nap the', '4g', '5g', 'gas', 'tien rac', 'chung cu', 'phi quan ly', 'hoa don', 'bill',
    ],
  },
  {
    category: 'Học tập',
    words: [
      'sach', 'vo', 'but', 'hoc phi', 'khoa hoc', 'udemy', 'coursera', 'chatgpt',
      'claude', 'gemini', 'ai', 'tieng anh', 'tieng nhat', 'tieng trung', 'in an', 'photocopy', 'hoc',
    ],
  },
  {
    category: 'Giải trí',
    words: [
      'phim', 'rap', 'cgv', 'lotte', 'game', 'steam', 'netflix', 'spotify', 'youtube',
      'du lich', 'karaoke', 'bi a', 'bida', 'bowling', 'concert', 've xem', 'truyen', 'manga',
    ],
  },
  {
    category: 'Mua sắm',
    words: [
      'mua', 'shopee', 'lazada', 'tiki', 'tiktok', 'ao', 'quan', 'giay', 'dep',
      'tui', 'balo', 'my pham', 'sua rua mat', 'dau goi', 'thuoc', 'do gia dung', 'phu kien', 'op lung',
    ],
  },
];

const INCOME_KEYWORDS = [
  { category: 'Lương', words: ['luong', 'salary'] },
  { category: 'Thưởng', words: ['thuong', 'bonus', 'kpi'] },
  { category: 'Làm thêm', words: ['lam them', 'freelance', 'part time', 'parttime', 'job', 'du an', 'ban do', 'hoa hong'] },
  { category: 'Được tặng', words: ['duoc tang', 'tang', 'li xi', 'cho tien', 'bo cho', 'me cho', 'hoan tien', 'cashback'] },
];

const INCOME_TRIGGER_WORDS = [
  'thu ', 'nhan tien', 'luong', 'thuong', 'duoc tang', 'li xi', 'lam them', 'freelance', 'hoan tien', 'cashback',
];

export function normalizeVietnamese(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();
}

function shiftISODate(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasKeyword(normalizedText, keyword) {
  const pattern = new RegExp(`(^|\\s|[,.;:!?/+-])${escapeRegExp(keyword)}($|\\s|[,.;:!?/+-])`);
  return pattern.test(normalizedText);
}

// Tìm tất cả cụm số tiền có thể có trong chuỗi
function extractAmountMatches(rawText) {
  // Mask tạm các chuỗi ngày (29/12) và giờ (12:30) bằng khoảng trắng cùng độ dài để giữ đúng vị trí index
  const masked = rawText.replace(/\b\d{1,2}[/:]\d{1,2}(?:[/:]\d{2,4})?\b/g, (m) => ' '.repeat(m.length));

  // Biểu thức tìm 3 dạng số tiền phổ biến tại Việt Nam:
  // 1) Dạng tắt kèm phần lẻ sau đơn vị: 25k5 (25.500), 1tr2 (1.200.000), 1tr25 (1.250.000)
  // 2) Số có đơn vị tiền: 45k, 1.5tr, 1,5 triệu, 70 nghìn, 50.000đ, 5 lít, 2 củ
  // 3) Số nguyên >= 1000 hoặc có dấu chấm/phẩy hàng nghìn: 50000, 50.000, 1,200,000
  const regex =
    /(?:^|[^\p{L}\d])([+-]?\s*(?:(?:\d+(?:[.,]\d+)?\s*(?:triệu|trieu|nghìn|nghin|ngàn|ngan|ng|tr|củ|cu|lít|lit|k|m|đ|vnd|vnđ|d)(?:\d{1,2})?)|(?:\d{1,3}(?:[.,]\d{3})+)|(?:\d{4,})))(?=$|[^\p{L}\d])/giu;

  const matches = [];
  let match;
  while ((match = regex.exec(masked)) !== null) {
    const token = match[1].trim();
    const start = match.index + match[0].indexOf(match[1]);
    const end = start + match[1].length;
    const parsed = parseAmountToken(token);
    if (parsed && parsed.amount > 0) {
      matches.push({
        token,
        start,
        end,
        amount: parsed.amount,
        explicitSign: parsed.sign,
      });
    }
  }
  return matches;
}

function parseAmountToken(token) {
  let clean = token.trim();
  let sign = null;
  if (clean.startsWith('+')) {
    sign = '+';
    clean = clean.slice(1).trim();
  } else if (clean.startsWith('-') || clean.startsWith('−')) {
    sign = '-';
    clean = clean.slice(1).trim();
  }

  const norm = normalizeVietnamese(clean).replace(/\s+/g, '');

  // Dạng 25k5, 1tr2, 1tr25
  const shortFrac = norm.match(/^(\d+)(tr|trieu|cu|k|nghin|ngan|ng|m)(\d{1,2})$/);
  if (shortFrac) {
    const whole = Number(shortFrac[1]);
    const unit = shortFrac[2];
    const fracStr = shortFrac[3];
    const frac = Number(fracStr) / Math.pow(10, fracStr.length);
    const mult = unit === 'k' || unit === 'nghin' || unit === 'ngan' || unit === 'ng' ? 1_000 : 1_000_000;
    return { amount: Math.round((whole + frac) * mult), sign };
  }

  // Dạng có đơn vị phía sau
  const withUnit = norm.match(/^(\d+(?:[.,]\d+)*)(trieu|tr|cu|m|lit|nghin|ngan|ng|k|vnd|d)$/);
  if (withUnit) {
    const numStr = withUnit[1];
    const unit = withUnit[2];
    const multMap = {
      trieu: 1_000_000,
      tr: 1_000_000,
      cu: 1_000_000,
      m: 1_000_000,
      lit: 100_000,
      nghin: 1_000,
      ngan: 1_000,
      ng: 1_000,
      k: 1_000,
      vnd: 1,
      d: 1,
    };
    const mult = multMap[unit] ?? 1;

    // Nếu phân cách hàng nghìn (VD 50.000đ) thì bỏ dấu chấm/phẩy; nếu thập phân (VD 1.5tr, 2,5k) thì đổi dấu thành "."
    let value;
    if (/^\d{1,3}(?:[.,]\d{3})+$/.test(numStr) && mult === 1) {
      value = Number(numStr.replace(/[.,]/g, ''));
    } else if (/^\d+[.,]\d{1,2}$/.test(numStr) && mult > 1) {
      value = Number(numStr.replace(',', '.'));
    } else {
      value = Number(numStr.replace(/[.,]/g, ''));
    }

    if (!Number.isFinite(value) || value <= 0) return null;
    return { amount: Math.round(value * mult), sign };
  }

  // Dạng số trần không đơn vị (50.000 hoặc 50000)
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(norm) || /^\d{4,}$/.test(norm)) {
    const value = Number(norm.replace(/[.,]/g, ''));
    if (Number.isFinite(value) && value >= 1000) {
      return { amount: Math.round(value), sign };
    }
  }

  return null;
}

function detectDate(rawText, todayISO) {
  const norm = normalizeVietnamese(rawText);
  if (hasKeyword(norm, 'hom kia')) {
    return {
      date: shiftISODate(todayISO, -2),
      cleanedText: rawText.replace(/\bhôm\s+kia\b|\bhom\s+kia\b/giu, ' '),
    };
  }
  if (hasKeyword(norm, 'hom qua')) {
    return {
      date: shiftISODate(todayISO, -1),
      cleanedText: rawText.replace(/\bhôm\s+qua\b|\bhom\s+qua\b/giu, ' '),
    };
  }
  if (hasKeyword(norm, 'hom nay')) {
    return {
      date: todayISO,
      cleanedText: rawText.replace(/\bhôm\s+nay\b|\bhom\s+nay\b/giu, ' '),
    };
  }
  return { date: todayISO, cleanedText: rawText };
}

function detectTypeAndCategory(rawText, explicitSign) {
  const trimmed = rawText.trim();
  const norm = normalizeVietnamese(trimmed);

  let type = 'expense';
  if (explicitSign === '+' || trimmed.startsWith('+')) {
    type = 'income';
  } else if (explicitSign === '-' || trimmed.startsWith('-') || trimmed.startsWith('−')) {
    type = 'expense';
  } else if (INCOME_TRIGGER_WORDS.some((w) => hasKeyword(norm, w.trim()))) {
    type = 'income';
  }

  if (type === 'income') {
    return { type, category: findBestCategory(norm, INCOME_KEYWORDS) };
  }

  return { type, category: findBestCategory(norm, EXPENSE_KEYWORDS) };
}

// Ưu tiên từ khóa dài hơn (VD: "tiền nước" -> Nhà cửa & Hóa đơn thay vì "nước" -> Ăn uống)
function findBestCategory(normalizedText, groups) {
  let bestCategory = 'Khác';
  let bestLength = 0;

  for (const group of groups) {
    for (const word of group.words) {
      if (word.length > bestLength && hasKeyword(normalizedText, word)) {
        bestLength = word.length;
        bestCategory = group.category;
      }
    }
  }
  return bestCategory;
}

function cleanNote(text, amountMatch) {
  const withoutAmount =
    text.slice(0, amountMatch.start) + ' ' + text.slice(amountMatch.end);

  const cleaned = withoutAmount
    .replace(/^[+\-−]\s*/, '')
    .replace(/^(chi|thu)\s+/iu, '')
    .replace(/\s+(het|hết|mat|mất|gia|giá)\s*$/iu, '')
    .replace(/^[\s,;:-]+|[\s,;:-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

/**
 * Phân tích 1 chuỗi nhập nhanh (VD: "phở 45k", "+lương 10tr", "sáng phở 45k, trưa trà sữa 35k").
 * Trả về:
 * - { ok: true, needsAI: false, item } nếu JS tách chắc chắn 1 giao dịch đơn.
 * - { ok: false, needsAI: true, reason } nếu câu có nhiều món, chữ số viết bằng chữ, hoặc câu dài nên gửi AI.
 */
export function parseQuickInput(rawInput, todayISO) {
  const raw = String(rawInput ?? '').trim();
  if (!raw) {
    return { ok: false, needsAI: false, reason: 'empty' };
  }

  const { date, cleanedText } = detectDate(raw, todayISO);
  const amountMatches = extractAmountMatches(cleanedText);

  // Nhiều dòng hoặc nhiều khoản tiền trong 1 câu -> đẩy sang AI tách thành danh sách
  if (amountMatches.length > 1 || raw.includes('\n')) {
    return { ok: false, needsAI: true, reason: 'multiple_items' };
  }

  // Không thấy chữ số hợp lệ (VD giọng nói đọc "ba mươi lăm nghìn") -> đẩy sang AI
  if (amountMatches.length === 0) {
    return { ok: false, needsAI: true, reason: 'no_amount_found' };
  }

  const chosen = amountMatches[0];
  const { type, category } = detectTypeAndCategory(cleanedText, chosen.explicitSign);
  const note = cleanNote(cleanedText, chosen);

  return {
    ok: true,
    needsAI: false,
    item: {
      type,
      amount: chosen.amount,
      category,
      date,
      note,
    },
  };
}
