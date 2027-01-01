import {
  deleteCloudMedia,
  fetchCloudMediaBlob,
  loadSavedPin,
  uploadCloudMedia,
} from './api.js';

const IDB_NAME = 'aoi_minato_media_v1';
const IDB_STORE = 'blobs';
const MAX_UPLOAD_BYTES = 600_000;

const objectUrlCache = new Map();
const inFlightLoads = new Map();
let dbPromise = null;

function openMediaDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

async function idbGet(id) {
  const db = await openMediaDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(record) {
  const db = await openMediaDb();
  if (!db) return;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbDelete(id) {
  const db = await openMediaDb();
  if (!db) return;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function createMediaId(kind) {
  const raw =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${kind === 'node' ? 'nd' : 'nt'}_${raw}`;
}

function canvasToBlob(canvas, mimeType, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Không đọc được dữ liệu ảnh.'));
    reader.onload = () => {
      const str = String(reader.result || '');
      resolve(str.includes(',') ? str.split(',')[1] : str);
    };
    reader.readAsDataURL(blob);
  });
}

function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('File không phải ảnh hợp lệ.'));
    };
    img.src = url;
  });
}

// Nén ảnh ngay trên trình duyệt:
// - kind = 'node': cắt vuông giữa 192x192px (~6-12 KB, nét 3x trên màn Retina iPhone)
// - kind = 'note': giữ tỷ lệ gốc, cạnh dài tối đa 1100px (~50-95 KB, chữ chụp màn hình vẫn rõ)
async function compressImageFile(file, kind) {
  const img = await loadImageElement(file);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH) throw new Error('Kích thước ảnh không hợp lệ.');

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Trình duyệt không hỗ trợ xử lý ảnh.');

  if (kind === 'node') {
    const target = 192;
    canvas.width = target;
    canvas.height = target;
    const cropSize = Math.min(srcW, srcH);
    const sx = (srcW - cropSize) / 2;
    const sy = (srcH - cropSize) / 2;
    ctx.drawImage(img, sx, sy, cropSize, cropSize, 0, 0, target, target);
  } else {
    const maxEdge = 1100;
    const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
    canvas.width = Math.max(1, Math.round(srcW * scale));
    canvas.height = Math.max(1, Math.round(srcH * scale));
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  }

  // Ưu tiên WebP cho dung lượng nhẹ nhất, fallback JPEG nếu trình duyệt không hỗ trợ encode WebP
  let blob = await canvasToBlob(canvas, 'image/webp', 0.82);
  if (!blob || blob.type !== 'image/webp') {
    blob = await canvasToBlob(canvas, 'image/jpeg', 0.84);
  }
  if (blob && blob.size > MAX_UPLOAD_BYTES) {
    const retryMime = blob.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
    blob = await canvasToBlob(canvas, retryMime, 0.66);
  }
  if (!blob) throw new Error('Không thể nén ảnh.');
  if (blob.size > MAX_UPLOAD_BYTES) {
    throw new Error('Ảnh vẫn quá nặng sau khi nén (> 600 KB).');
  }

  return blob;
}

// Lưu ảnh mới (giữ nguyên vector nếu là SVG, nén WebP/JPEG với ảnh chụp -> IndexedDB -> Cloud D1/R2)
export async function saveMediaFile(file, { kind = 'note' } = {}) {
  const isSvg = kind !== 'node' && String(file?.type || '').toLowerCase() === 'image/svg+xml';
  let blob;
  if (isSvg) {
    if (file.size > 120_000) {
      throw new Error('Ảnh SVG quá lớn (tối đa 120 KB).');
    }
    blob = file;
  } else {
    blob = await compressImageFile(file, kind);
  }
  const id = createMediaId(kind);
  const mimeType = blob.type || 'image/jpeg';
  const url = URL.createObjectURL(blob);
  objectUrlCache.set(id, url);

  const pin = loadSavedPin();
  let synced = false;

  await idbPut({
    id,
    blob,
    mimeType,
    synced: false,
    createdAt: Date.now(),
  });

  if (pin) {
    try {
      const dataBase64 = await blobToBase64(blob);
      await uploadCloudMedia(pin, { id, mimeType, dataBase64 });
      synced = true;
      await idbPut({
        id,
        blob,
        mimeType,
        synced: true,
        createdAt: Date.now(),
      });
    } catch {
      // Giữ ảnh cục bộ trong IndexedDB, lần mở sau có mạng + PIN sẽ tự đồng bộ lại
    }
  }

  return { id, url, sizeBytes: blob.size, synced };
}

// Lấy URL hiển thị cho 1 mã ảnh: RAM -> IndexedDB -> Cloud (/api/media/:id)
export async function resolveMediaUrl(id) {
  if (!id) return '';
  if (objectUrlCache.has(id)) return objectUrlCache.get(id);
  if (inFlightLoads.has(id)) return inFlightLoads.get(id);

  const task = (async () => {
    try {
      const localRecord = await idbGet(id);
      if (localRecord?.blob) {
        const url = URL.createObjectURL(localRecord.blob);
        objectUrlCache.set(id, url);

        // Nếu ảnh tạo lúc offline/chưa nhập PIN và nay đã có PIN -> tự đồng bộ ngầm lên Cloud
        const pin = loadSavedPin();
        if (pin && !localRecord.synced) {
          blobToBase64(localRecord.blob)
            .then((dataBase64) =>
              uploadCloudMedia(pin, {
                id,
                mimeType: localRecord.mimeType || localRecord.blob.type || 'image/webp',
                dataBase64,
              }),
            )
            .then(() => idbPut({ ...localRecord, synced: true }))
            .catch(() => {});
        }
        return url;
      }

      const pin = loadSavedPin();
      if (!pin) return '';

      const blob = await fetchCloudMediaBlob(pin, id);
      const url = URL.createObjectURL(blob);
      objectUrlCache.set(id, url);
      await idbPut({
        id,
        blob,
        mimeType: blob.type || 'image/webp',
        synced: true,
        createdAt: Date.now(),
      });
      return url;
    } catch {
      return '';
    } finally {
      inFlightLoads.delete(id);
    }
  })();

  inFlightLoads.set(id, task);
  return task;
}

// Xóa ảnh khỏi RAM, IndexedDB và Cloud D1/R2 để không sinh ảnh mồ côi
export async function removeMedia(id) {
  if (!id) return;
  const cachedUrl = objectUrlCache.get(id);
  if (cachedUrl) {
    URL.revokeObjectURL(cachedUrl);
    objectUrlCache.delete(id);
  }
  await idbDelete(id);
  const pin = loadSavedPin();
  if (pin) {
    deleteCloudMedia(pin, id).catch(() => {});
  }
}
