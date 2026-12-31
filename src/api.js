import { SYNC_PIN_KEY } from './constants.js';

export function loadSavedPin() {
  try {
    return localStorage.getItem(SYNC_PIN_KEY) || '';
  } catch {
    return '';
  }
}

export function savePin(pin) {
  try {
    const clean = String(pin || '').trim();
    if (clean) localStorage.setItem(SYNC_PIN_KEY, clean);
    else localStorage.removeItem(SYNC_PIN_KEY);
  } catch {
    // Bỏ qua nếu trình duyệt chặn lưu trữ
  }
}

async function apiRequest(path, { method = 'GET', pin = '', body } = {}) {
  const headers = {};
  if (pin) headers.Authorization = `Bearer ${pin}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error('Server API chưa sẵn sàng (đang chạy chế độ chỉ có giao diện tĩnh).');
  }

  const data = await res.json();
  if (!res.ok || data?.ok === false) {
    const err = new Error(data?.error || `Lỗi HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export function fetchHealth() {
  return apiRequest('/api/health');
}

export function fetchCloudTransactions(pin) {
  return apiRequest('/api/transactions', { pin });
}

export async function createCloudTransactions(pin, items) {
  const CHUNK_SIZE = 40;
  let lastRes = null;
  for (let i = 0; i < items.length; i += CHUNK_SIZE) {
    const chunk = items.slice(i, i + CHUNK_SIZE);
    lastRes = await apiRequest('/api/transactions', {
      method: 'POST',
      pin,
      body: { items: chunk },
    });
  }
  return lastRes;
}

export function updateCloudTransaction(pin, item) {
  return apiRequest(`/api/transactions/${encodeURIComponent(item.id)}`, {
    method: 'PUT',
    pin,
    body: item,
  });
}

export async function batchUpdateCloudTransactions(pin, items) {
  const CHUNK_SIZE = 40;
  let lastRes = null;
  for (let i = 0; i < items.length; i += CHUNK_SIZE) {
    const chunk = items.slice(i, i + CHUNK_SIZE).map(({ id, category, note }) => ({
      id,
      category,
      note,
    }));
    lastRes = await apiRequest('/api/transactions/batch-update', {
      method: 'POST',
      pin,
      body: { items: chunk },
    });
  }
  return lastRes;
}

export function deleteCloudTransaction(pin, id) {
  return apiRequest(`/api/transactions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    pin,
  });
}

export function fetchCloudRules(pin) {
  return apiRequest('/api/rules', { pin });
}

export async function saveCloudRules(pin, rules) {
  const CHUNK_SIZE = 40;
  let lastRes = null;
  for (let i = 0; i < rules.length; i += CHUNK_SIZE) {
    const chunk = rules.slice(i, i + CHUNK_SIZE);
    lastRes = await apiRequest('/api/rules', {
      method: 'POST',
      pin,
      body: { rules: chunk },
    });
  }
  return lastRes;
}

export function deleteCloudRule(pin, ruleKey) {
  return apiRequest(`/api/rules/${encodeURIComponent(ruleKey)}`, {
    method: 'DELETE',
    pin,
  });
}

export function fetchCloudCategories(pin) {
  return apiRequest('/api/categories', { pin });
}

export function saveCloudCategories(pin, categories) {
  return apiRequest('/api/categories', {
    method: 'POST',
    pin,
    body: { categories },
  });
}

export function renameCloudCategory(pin, { type, oldName, newName }) {
  return apiRequest('/api/categories/rename', {
    method: 'POST',
    pin,
    body: { type, oldName, newName },
  });
}

export function deleteCloudCategory(pin, { type, name }) {
  return apiRequest('/api/categories/delete', {
    method: 'POST',
    pin,
    body: { type, name },
  });
}

export function fetchCloudDocs(pin) {
  return apiRequest('/api/docs', { pin });
}

export function saveCloudDoc(pin, doc) {
  return apiRequest(`/api/docs/${encodeURIComponent(doc.id)}`, {
    method: 'PUT',
    pin,
    body: doc,
  });
}

export function saveCloudDocsBatch(pin, docs) {
  return apiRequest('/api/docs', {
    method: 'POST',
    pin,
    body: { docs },
  });
}

export function deleteCloudDoc(pin, id) {
  return apiRequest(`/api/docs/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    pin,
  });
}

export function submitQuickCloud(pin, payload) {
  return apiRequest('/api/quick', {
    method: 'POST',
    pin,
    body: payload,
  });
}

// Nén ảnh hóa đơn / ảnh chụp màn hình trên trình duyệt để gửi nhanh và tiết kiệm token
export function compressImageToBase64(file, maxEdge = 1280) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Không đọc được file ảnh.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('File không phải ảnh hợp lệ.'));
      img.onload = () => {
        const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        resolve({
          imageBase64: dataUrl.split(',')[1],
          mimeType: 'image/jpeg',
        });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
