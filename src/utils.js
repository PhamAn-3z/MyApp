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
