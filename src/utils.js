import { LAST_ROUTE_STORAGE_KEY } from './constants.js';

// Định dạng số sang tiền Việt Nam (VD: 150000 -> "150.000 ₫")
export function formatVND(amount) {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
  }).format(amount);
}

// Lấy ngày hôm nay dạng YYYY-MM-DD (theo giờ máy người dùng)
export function getTodayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// Lấy tháng hiện tại dạng YYYY-MM
export function getCurrentMonth() {
  return getTodayISO().slice(0, 7);
}

// Lấy giờ hiện tại dạng HH:MM (theo giờ máy người dùng)
export function getCurrentTimeHHMM() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mi = String(now.getMinutes()).padStart(2, '0');
  return `${hh}:${mi}`;
}

// Trích xuất HH:MM từ timestamp createdAt (trả về '' nếu không hợp lệ)
export function getTimeHHMM(createdAt) {
  const ts = Number(createdAt);
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const dt = new Date(ts);
  if (Number.isNaN(dt.getTime())) return '';
  const hh = String(dt.getHours()).padStart(2, '0');
  const mi = String(dt.getMinutes()).padStart(2, '0');
  return `${hh}:${mi}`;
}

// Ghép ngày YYYY-MM-DD và giờ HH:MM thành timestamp mili-giây theo giờ địa phương
export function combineDateTimeToTimestamp(isoDate, hhmm) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return Date.now();
  const [y, m, d] = isoDate.split('-').map(Number);
  const now = new Date();
  let hh = now.getHours();
  let mi = now.getMinutes();
  if (typeof hhmm === 'string' && /^\d{2}:\d{2}$/.test(hhmm)) {
    const [parsedH, parsedM] = hhmm.split(':').map(Number);
    if (parsedH >= 0 && parsedH <= 23 && parsedM >= 0 && parsedM <= 59) {
      hh = parsedH;
      mi = parsedM;
    }
  }
  const dt = new Date(y, m - 1, d, hh, mi, 0, 0);
  return Number.isNaN(dt.getTime()) ? Date.now() : dt.getTime();
}

// Đổi YYYY-MM-DD -> DD/MM/YYYY cho dễ đọc
export function formatDateVN(isoDate) {
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

// Tạo nhãn nhóm ngày thân thiện: "Hôm nay · 29/12", "Hôm qua · 28/12", hoặc "Th 2 · 28/12"
const weekdayFormatter = new Intl.DateTimeFormat('vi-VN', { weekday: 'short' });

export function formatDayGroupLabel(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const shortDate = `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
  const today = getTodayISO();

  if (isoDate === today) return `Hôm nay · ${shortDate}`;

  const [ty, tm, td] = today.split('-').map(Number);
  const yesterdayDate = new Date(ty, tm - 1, td - 1);
  const yesterdayISO = `${yesterdayDate.getFullYear()}-${String(yesterdayDate.getMonth() + 1).padStart(2, '0')}-${String(yesterdayDate.getDate()).padStart(2, '0')}`;

  if (isoDate === yesterdayISO) return `Hôm qua · ${shortDate}`;

  const targetDate = new Date(y, m - 1, d);
  const weekday = weekdayFormatter.format(targetDate);
  return `${weekday} · ${shortDate}`;
}

// Chuẩn hóa chuỗi tiếng Việt không dấu để tìm kiếm linh hoạt ("an sang" khớp "Ăn sáng")
export function normalizeText(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
}

// Gom danh sách theo khóa bằng chuẩn hiện đại Object.groupBy (kèm fallback cho trình duyệt cũ)
export function groupItemsBy(items, getKey) {
  if (typeof Object.groupBy === 'function') {
    return Object.groupBy(items, getKey);
  }
  const groups = Object.create(null);
  for (const item of items) {
    const key = getKey(item);
    (groups[key] ??= []).push(item);
  }
  return groups;
}

// 6 bậc màu theo giá trị từng giao dịch (nhỏ -> lớn: mát -> nóng)
export const EXPENSE_TIERS = [
  { id: 1, max: 25_000, label: '≤25k' },
  { id: 2, max: 50_000, label: '25–50k' },
  { id: 3, max: 100_000, label: '50–100k' },
  { id: 4, max: 300_000, label: '100–300k' },
  { id: 5, max: 1_000_000, label: '300k–1tr' },
  { id: 6, max: Infinity, label: '>1tr' },
];

export function getExpenseTier(amount) {
  const num = Number(amount) || 0;
  for (const tier of EXPENSE_TIERS) {
    if (num <= tier.max) return tier;
  }
  return EXPENSE_TIERS[EXPENSE_TIERS.length - 1];
}

// Ghi nhớ vị trí trang mở gần nhất riêng trên từng thiết bị (tab, tài liệu, thư mục & sơ đồ mindmap)
export function loadLastRoute() {
  try {
    const raw = localStorage.getItem(LAST_ROUTE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveLastRoute(patch) {
  if (!patch || typeof patch !== 'object') return;
  try {
    const prev = loadLastRoute();
    localStorage.setItem(LAST_ROUTE_STORAGE_KEY, JSON.stringify({ ...prev, ...patch }));
  } catch {
    // Bỏ qua nếu trình duyệt chặn lưu trữ
  }
}
