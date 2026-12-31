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

export function deleteCloudTransaction(pin, id) {
  return apiRequest(`/api/transactions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    pin,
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

export function fetchCloudMindmaps(pin) {
  return apiRequest('/api/mindmaps', { pin });
}

export function saveCloudMindmap(pin, mindmap) {
  return apiRequest(`/api/mindmaps/${encodeURIComponent(mindmap.id)}`, {
    method: 'PUT',
    pin,
    body: mindmap,
  });
}

export function saveCloudMindmapsBatch(pin, mindmaps) {
  return apiRequest('/api/mindmaps', {
    method: 'POST',
    pin,
    body: { mindmaps },
  });
}

export function deleteCloudMindmap(pin, id) {
  return apiRequest(`/api/mindmaps/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    pin,
  });
}

export function saveCloudMindmapFolder(pin, folder) {
  return apiRequest(`/api/mindmap-folders/${encodeURIComponent(folder.id)}`, {
    method: 'PUT',
    pin,
    body: folder,
  });
}

export function saveCloudMindmapFoldersBatch(pin, folders) {
  return apiRequest('/api/mindmap-folders', {
    method: 'POST',
    pin,
    body: { folders },
  });
}

export function deleteCloudMindmapFolder(pin, id) {
  return apiRequest(`/api/mindmap-folders/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    pin,
  });
}

export function uploadCloudMedia(pin, payload) {
  return apiRequest('/api/media', {
    method: 'POST',
    pin,
    body: payload,
  });
}

export async function fetchCloudMediaBlob(pin, id) {
  const headers = {};
  if (pin) headers.Authorization = `Bearer ${pin}`;
  const res = await fetch(`/api/media/${encodeURIComponent(id)}`, {
    method: 'GET',
    headers,
  });
  if (!res.ok) {
    throw new Error(`Không tải được ảnh (HTTP ${res.status}).`);
  }
  return res.blob();
}

export function deleteCloudMedia(pin, id) {
  return apiRequest(`/api/media/${encodeURIComponent(id)}`, {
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
