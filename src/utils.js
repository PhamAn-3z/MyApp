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

// Chia 24h thành 4 buổi: Sáng (5h–10h), Trưa (10h–15h), Tối (15h–22h30), Đêm (22h30–5h)
export function getDaySessionId(createdAt) {
  const ts = Number(createdAt);
  if (!Number.isFinite(ts) || ts <= 0) return 'sang';
  const dt = new Date(ts);
  if (Number.isNaN(dt.getTime())) return 'sang';
  const mins = dt.getHours() * 60 + dt.getMinutes();
  if (mins >= 300 && mins < 600) return 'sang';
  if (mins >= 600 && mins < 900) return 'trua';
  if (mins >= 900 && mins < 1350) return 'toi';
  return 'dem';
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
