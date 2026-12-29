// Dùng chung danh mục giữa giao diện Web, bộ phân tích nhanh và Cloudflare Worker
export { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '../shared/quickParser.js';

export const STORAGE_KEY = 'myapp_transactions_v1';
export const SYNC_PIN_KEY = 'myapp_sync_pin_v1';
