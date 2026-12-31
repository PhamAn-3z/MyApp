import { useEffect, useId, useRef, useState } from 'react';
import {
  createCloudTransactions,
  fetchCloudDocs,
  fetchCloudMindmaps,
  fetchCloudTransactions,
  fetchHealth,
  loadSavedPin,
  saveCloudDocsBatch,
  saveCloudMindmapFoldersBatch,
  saveCloudMindmapsBatch,
  savePin,
} from '../api.js';
import { DOCS_STORAGE_KEY, STORAGE_KEY } from '../constants.js';
import {
  loadStoredMindmapFolders,
  loadStoredMindmaps,
  mergeMindmapFoldersByTimestamp,
  mergeMindmapsByTimestamp,
  saveStoredMindmapFolders,
  saveStoredMindmaps,
} from '../mindmapGraph.js';

function loadJsonList(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveJsonList(key, list) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // Bỏ qua nếu trình duyệt chặn lưu trữ
  }
}

function mergeDocsByTimestamp(localDocs, cloudDocs) {
  const byId = new Map();
  for (const d of localDocs) {
    if (d?.id) byId.set(d.id, d);
  }
  for (const d of cloudDocs) {
    if (!d?.id) continue;
    const prev = byId.get(d.id);
    if (!prev || (d.updatedAt || 0) >= (prev.updatedAt || 0)) {
      byId.set(d.id, d);
    }
  }
  return Array.from(byId.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export default function SettingsDialog({ open, onClose, onSyncChanged }) {
  const dialogRef = useRef(null);
  const pinInputRef = useRef(null);
  const titleId = useId();
  const pinInputId = useId();

  const [savedPin, setSavedPin] = useState(loadSavedPin);
  const [draftPin, setDraftPin] = useState(loadSavedPin);
  const [health, setHealth] = useState(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      const current = loadSavedPin();
      setSavedPin(current);
      setDraftPin(current);
      setErrorMsg('');
      setStatusMsg('');
      if (!dialog.open) dialog.showModal();
      fetchHealth()
        .then((res) => setHealth(res))
        .catch(() => setHealth({ offline: true }));
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Fallback click/tap ra ngoài backdrop để đóng trên Safari (Modern Web Guidance)
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return undefined;

    const isOutside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };

    let pressedOutside = false;
    const onDown = (e) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e) => {
      if (pressedOutside && isOutside(e)) dialog.close();
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, []);

  function handleNativeClose() {
    if (dialogRef.current) dialogRef.current.returnValue = '';
    onClose();
  }

  // Đồng bộ toàn bộ 3 mảng (Chi tiêu · Tài liệu · Mindmap) với Cloudflare D1
  async function syncAllWithPin(pinToUse) {
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');

    try {
      const [txRes, docRes, mapRes] = await Promise.all([
        fetchCloudTransactions(pinToUse),
        fetchCloudDocs(pinToUse),
        fetchCloudMindmaps(pinToUse),
      ]);

      // 1. Chi tiêu: hợp nhất các khoản cục bộ chưa có trên Cloud
      const cloudTxs = Array.isArray(txRes.transactions) ? txRes.transactions : [];
      const localTxs = loadJsonList(STORAGE_KEY);
      const cloudTxIds = new Set(cloudTxs.map((t) => t.id));
      const onlyLocalTxs = localTxs.filter((t) => t?.id && !cloudTxIds.has(t.id));
      let finalTxs = cloudTxs;
      if (onlyLocalTxs.length > 0) {
        await createCloudTransactions(pinToUse, onlyLocalTxs);
        finalTxs = [...onlyLocalTxs, ...cloudTxs];
      }
      saveJsonList(STORAGE_KEY, finalTxs);

      // 2. Tài liệu: gộp theo updatedAt, đẩy bản mới hơn trên máy lên Cloud nếu cần
      const cloudDocs = Array.isArray(docRes.docs) ? docRes.docs : [];
      const localDocs = loadJsonList(DOCS_STORAGE_KEY);
      const mergedDocs = mergeDocsByTimestamp(localDocs, cloudDocs);
      const cloudDocById = new Map(cloudDocs.map((d) => [d.id, d]));
      const docsToPush = mergedDocs.filter((d) => {
        const c = cloudDocById.get(d.id);
        return !c || (d.updatedAt || 0) > (c.updatedAt || 0);
      });
      if (docsToPush.length > 0) {
        await saveCloudDocsBatch(pinToUse, docsToPush);
      }
      if (mergedDocs.length > 0) {
        saveJsonList(DOCS_STORAGE_KEY, mergedDocs);
      }

      // 3. Mindmap & Thư mục: gộp theo updatedAt, đẩy bản mới hơn trên máy lên Cloud nếu cần
      const cloudFolders = Array.isArray(mapRes.folders) ? mapRes.folders : [];
      const localFolders = loadStoredMindmapFolders();
      const mergedFolders = mergeMindmapFoldersByTimestamp(localFolders, cloudFolders);
      const cloudFolderById = new Map(cloudFolders.map((f) => [f.id, f]));
      const foldersToPush = mergedFolders.filter((f) => {
        const c = cloudFolderById.get(f.id);
        return !c || (f.updatedAt || 0) > (c.updatedAt || 0);
      });
      if (foldersToPush.length > 0) {
        await saveCloudMindmapFoldersBatch(pinToUse, foldersToPush);
      }
      if (mergedFolders.length > 0 || cloudFolders.length > 0) {
        saveStoredMindmapFolders(mergedFolders);
      }

      const cloudMaps = Array.isArray(mapRes.mindmaps) ? mapRes.mindmaps : [];
      const localMaps = loadStoredMindmaps();
      const meaningfulLocalMaps =
        cloudMaps.length > 0
          ? localMaps.filter((m) => m.nodes.length > 0 || cloudMaps.some((c) => c.id === m.id))
          : localMaps.filter((m) => m.nodes.length > 0 || m.name !== 'Sơ đồ mới');
      const mergedMaps = mergeMindmapsByTimestamp(meaningfulLocalMaps, cloudMaps);
      const cloudMapById = new Map(cloudMaps.map((m) => [m.id, m]));
      const mapsToPush = mergedMaps.filter((m) => {
        const c = cloudMapById.get(m.id);
        return !c || (m.updatedAt || 0) > (c.updatedAt || 0);
      });
      if (mapsToPush.length > 0) {
        await saveCloudMindmapsBatch(pinToUse, mapsToPush);
      }
      if (mergedMaps.length > 0) {
        saveStoredMindmaps(mergedMaps);
      }

      savePin(pinToUse);
      setSavedPin(pinToUse);
      const expenseCount = finalTxs.filter((t) => t.type !== 'income').length;
      setStatusMsg(
        `Đã đồng bộ: ${expenseCount} khoản chi · ${mergedDocs.length} tài liệu · ${mergedMaps.length} mindmap`,
      );
      onSyncChanged?.(true);
    } catch (err) {
      setErrorMsg(err.message || 'Không thể kết nối Cloud.');
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    const clean = draftPin.trim();
    if (!clean) {
      pinInputRef.current?.focus();
      return;
    }
    syncAllWithPin(clean);
  }

  function handleDisconnect() {
    savePin('');
    setSavedPin('');
    setDraftPin('');
    setErrorMsg('');
    setStatusMsg('Đã ngắt đồng bộ Cloud (chỉ lưu trên máy).');
    onSyncChanged?.(false);
  }

  const isConnected = Boolean(savedPin);

  return (
    <dialog
      ref={dialogRef}
      className="tx-dialog sync-dialog settings-dialog"
      aria-labelledby={titleId}
      closedby="any"
      onClose={handleNativeClose}
    >
      <div className="dialog-head">
        <h2 id={titleId} className="dialog-title">
          Cài đặt
        </h2>
        <button
          type="button"
          className="dialog-close-btn"
          onClick={() => dialogRef.current?.close()}
          aria-label="Đóng cài đặt"
        >
          ✕
        </button>
      </div>

      <section className="settings-section" aria-labelledby="settings-cloud-heading">
        <div className="settings-section-head">
          <h3 id="settings-cloud-heading" className="settings-section-title">
            Đồng bộ Cloud
          </h3>

          {/* Trạng thái hạ tầng Cloudflare */}
          <div className="health-pills" aria-label="Trạng thái máy chủ">
            {health?.offline ? (
              <span className="health-pill is-off">API offline</span>
            ) : (
              <>
                <span className={`health-pill ${health?.hasDb ? 'is-ok' : 'is-off'}`}>
                  {health?.hasDb ? '●' : '○'} D1
                </span>
                <span className={`health-pill ${health?.hasSecret ? 'is-ok' : 'is-off'}`}>
                  {health?.hasSecret ? '●' : '○'} PIN
                </span>
                <span className={`health-pill ${health?.hasAi ? 'is-ok' : 'is-off'}`}>
                  {health?.hasAi ? '●' : '○'} AI
                </span>
              </>
            )}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="sync-form">
          <div className="field">
            <label htmlFor={pinInputId}>Mã PIN cá nhân</label>
            <input
              ref={pinInputRef}
              id={pinInputId}
              type="password"
              autoComplete="current-password"
              placeholder="Nhập APP_SECRET trên Cloudflare"
              value={draftPin}
              onChange={(e) => setDraftPin(e.target.value)}
            />
          </div>

          {errorMsg && (
            <p className="field-error sync-error" role="alert">
              {errorMsg}
            </p>
          )}

          {statusMsg && !errorMsg && (
            <p className="settings-status-ok" role="status">
              {statusMsg}
            </p>
          )}

          <div className="sync-btn-row">
            <button type="submit" className="btn-primary" disabled={busy}>
              {busy ? 'Đang đồng bộ...' : isConnected ? 'Lưu & Đồng bộ' : 'Kết nối'}
            </button>

            {isConnected && (
              <button
                type="button"
                className="btn-secondary"
                onClick={handleDisconnect}
                disabled={busy}
              >
                Ngắt
              </button>
            )}
          </div>
        </form>

        {isConnected && (
          <div className="sync-tools">
            <button
              type="button"
              className="btn-secondary-sm settings-sync-all-btn"
              onClick={() => syncAllWithPin(savedPin)}
              disabled={busy}
            >
              ↻ Đồng bộ tất cả ngay
            </button>
          </div>
        )}
      </section>
    </dialog>
  );
}
