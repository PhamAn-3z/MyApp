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
