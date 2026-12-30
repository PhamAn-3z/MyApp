// Dùng chung danh mục mặc định giữa giao diện Web, bộ phân tích nhanh và Cloudflare Worker
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '../shared/quickParser.js';

export { EXPENSE_CATEGORIES, INCOME_CATEGORIES };

export const STORAGE_KEY = 'myapp_transactions_v1';
export const RULES_STORAGE_KEY = 'myapp_account_rules_v1';
export const RULES_SEEDED_KEY = 'myapp_rules_seeded_v1';
export const CATEGORIES_STORAGE_KEY = 'myapp_categories_v1';
export const SYNC_PIN_KEY = 'myapp_sync_pin_v1';
export const MINDMAP_STORAGE_KEY = 'myapp_mindmaps_v1';
export const DOCS_STORAGE_KEY = 'myapp_docs_v1';

// 2 danh mục hệ thống cố định (khóa đổi tên / xóa để không hỏng biểu đồ & fallback)
export const SYSTEM_CATEGORY_NAMES = new Set(['Chuyển nội bộ', 'Khác']);

export function isSystemCategory(name) {
  return SYSTEM_CATEGORY_NAMES.has(String(name || '').trim());
}

export function buildDefaultCategories() {
  const now = Date.now();
  const expense = EXPENSE_CATEGORIES.map((name, idx) => ({
    id: `exp-default-${idx}`,
    name,
    type: 'expense',
    sortOrder: name === 'Chuyển nội bộ' ? 998 : name === 'Khác' ? 999 : idx,
    updatedAt: now,
  }));
  const income = INCOME_CATEGORIES.map((name, idx) => ({
    id: `inc-default-${idx}`,
    name,
    type: 'income',
    sortOrder: name === 'Chuyển nội bộ' ? 998 : name === 'Khác' ? 999 : idx,
    updatedAt: now,
  }));
  return [...expense, ...income];
}

// Chuẩn hóa danh sách danh mục: chống trùng (type + name), đảm bảo luôn có 'Chuyển nội bộ' & 'Khác' ở cuối
export function normalizeCategoryList(rawList) {
  const byPair = new Map();
  const list = Array.isArray(rawList) ? rawList : [];

  for (const item of list) {
    const type = item?.type === 'income' ? 'income' : item?.type === 'expense' ? 'expense' : '';
    const name = String(item?.name || '').trim().slice(0, 40);
    if (!type || !name) continue;
    const key = `${type}::${name.toLowerCase()}`;
    if (byPair.has(key)) continue;
    byPair.set(key, {
      id: String(item.id || '').trim() || `${type}-${Date.now()}-${byPair.size}`,
      name,
      type,
      sortOrder: Number.isFinite(Number(item.sortOrder))
        ? Number(item.sortOrder)
        : name === 'Chuyển nội bộ'
          ? 998
          : name === 'Khác'
            ? 999
            : byPair.size,
      updatedAt: Number.isFinite(Number(item.updatedAt)) ? Number(item.updatedAt) : Date.now(),
    });
  }

  for (const type of ['expense', 'income']) {
    for (const [sysName, order] of [
      ['Chuyển nội bộ', 998],
      ['Khác', 999],
    ]) {
      const key = `${type}::${sysName.toLowerCase()}`;
      if (!byPair.has(key)) {
        byPair.set(key, {
          id: `${type}-sys-${order}`,
          name: sysName,
          type,
          sortOrder: order,
          updatedAt: Date.now(),
        });
      }
    }
  }

  return Array.from(byPair.values()).sort((a, b) => {
    if (a.type !== b.type) return a.type === 'expense' ? -1 : 1;
    const aRank = a.name === 'Khác' ? 2 : a.name === 'Chuyển nội bộ' ? 1 : 0;
    const bRank = b.name === 'Khác' ? 2 : b.name === 'Chuyển nội bộ' ? 1 : 0;
    if (aRank !== bRank) return aRank - bRank;
    return (a.sortOrder || 0) - (b.sortOrder || 0) || a.name.localeCompare(b.name, 'vi');
  });
}
