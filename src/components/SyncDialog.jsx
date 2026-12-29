import { useEffect, useId, useRef, useState } from 'react';
import { fetchHealth } from '../api.js';

export default function SyncDialog({
  open,
  pin,
  syncStatus,
  syncError,
  localCount,
  onConnect,
  onDisconnect,
  onSyncNow,
  onUploadLocal,
  onClose,
}) {
  const dialogRef = useRef(null);
  const pinInputRef = useRef(null);
  const titleId = useId();
  const pinInputId = useId();

  const [draftPin, setDraftPin] = useState(pin || '');
  const [health, setHealth] = useState(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const quickEndpoint =
    typeof window !== 'undefined' ? `${window.location.origin}/api/quick` : '/api/quick';

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      setDraftPin(pin || '');
      setCopiedUrl(false);
      if (!dialog.open) dialog.showModal();
      fetchHealth()
        .then((res) => setHealth(res))
        .catch(() => setHealth({ offline: true }));
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, pin]);

  // Fallback click/tap ra ngoài để đóng trên Safari
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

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

  function handleSubmit(e) {
    e.preventDefault();
    const clean = draftPin.trim();
    if (!clean) {
      pinInputRef.current?.focus();
      return;
    }
    onConnect(clean);
  }

  async function handleCopyUrl() {
    try {
      await navigator.clipboard.writeText(quickEndpoint);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Bỏ qua nếu trình duyệt chặn clipboard
    }
  }

  const isConnected = syncStatus === 'connected';
  const isBusy = syncStatus === 'syncing';

  return (
    <dialog
      ref={dialogRef}
      className="tx-dialog sync-dialog"
      aria-labelledby={titleId}
      closedby="any"
      onClose={handleNativeClose}
    >
      <div className="dialog-head">
        <h1 id={titleId} className="dialog-title">
          Đồng bộ Cloud &amp; iPhone
        </h1>
        <button
          type="button"
          className="dialog-close-btn"
          onClick={() => dialogRef.current?.close()}
          aria-label="Đóng"
        >
          ✕
        </button>
      </div>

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

        {syncError && (
          <p className="field-error sync-error" role="alert">
            {syncError}
          </p>
        )}

        <div className="sync-btn-row">
          <button type="submit" className="btn-primary" disabled={isBusy}>
            {isBusy ? 'Đang đồng bộ...' : isConnected ? 'Lưu & Đồng bộ' : 'Kết nối'}
          </button>

          {pin && (
            <button
              type="button"
              className="btn-secondary"
              onClick={onDisconnect}
              disabled={isBusy}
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
            className="btn-secondary-sm"
            onClick={onSyncNow}
            disabled={isBusy}
          >
            ↻ Tải mới từ Cloud
          </button>
          {localCount > 0 && (
            <button
              type="button"
              className="btn-secondary-sm"
              onClick={onUploadLocal}
              disabled={isBusy}
            >
              ↑ Đẩy {localCount} mục lên Cloud
            </button>
          )}
        </div>
      )}

      <details className="shortcut-details">
        <summary>Cài Apple Shortcuts (iPhone)</summary>
        <div className="shortcut-body">
          <div className="copy-row">
            <code className="copy-url">{quickEndpoint}</code>
            <button type="button" className="btn-copy-sm" onClick={handleCopyUrl}>
              {copiedUrl ? 'Đã chép' : 'Chép'}
            </button>
          </div>
          <ol className="shortcut-steps">
            <li>
              <strong>Hỏi đầu vào</strong> (Văn bản) hoặc <strong>Đọc chính tả</strong>
            </li>
            <li>
              <strong>Lấy nội dung của URL</strong> → <code>POST</code> · Header{' '}
              <code>X-App-Pin</code> · Nội dung: Văn bản vừa nhập
            </li>
            <li>
              <strong>Lấy giá trị cho</strong> <code>message</code> →{' '}
              <strong>Hiển thị thông báo</strong>
            </li>
          </ol>
        </div>
      </details>
    </dialog>
  );
}
