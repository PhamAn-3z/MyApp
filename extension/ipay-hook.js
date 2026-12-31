// Chạy tạm trong MAIN world CHỈ khi người dùng chủ động bấm "Nhận Excel sang AM" trên trang lịch sử iPay.
// Tự gỡ sạch mọi hook ngay sau khi bắt được 1 file .xlsx (hoặc khi Hủy / hết 90 giây).
(() => {
  const ARM_TIMEOUT_MS = 90_000;

  if (window.__aoiIpayHookCtrl) {
    window.__aoiIpayHookCtrl.disarm();
  }

  let armed = false;
  let activeNonce = '';
  let timeoutId = null;
  const blobMap = new Map();

  let origCreateObjectURL = null;
  let origRevokeObjectURL = null;
  let origAnchorClick = null;
  let origDispatchEvent = null;

  function isZipMagic(bytes) {
    return (
      bytes.length >= 4 &&
      bytes[0] === 0x50 &&
      bytes[1] === 0x4b &&
      bytes[2] === 0x03 &&
      bytes[3] === 0x04
    );
  }

  function bytesToBase64(bytes) {
    const CHUNK = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += CHUNK) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(binary);
  }

  function postResult(payload) {
    if (!activeNonce) return;
    window.postMessage(
      {
        source: 'aoi-ipay-data',
        nonce: activeNonce,
        ...payload,
      },
      window.location.origin,
    );
  }

  function disarm() {
    if (!armed) return;
    armed = false;
    if (timeoutId) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
    if (origCreateObjectURL) URL.createObjectURL = origCreateObjectURL;
    if (origRevokeObjectURL) URL.revokeObjectURL = origRevokeObjectURL;
    if (origAnchorClick) HTMLAnchorElement.prototype.click = origAnchorClick;
    if (origDispatchEvent) EventTarget.prototype.dispatchEvent = origDispatchEvent;
    document.removeEventListener('click', onDocumentClick, true);

    origCreateObjectURL = null;
    origRevokeObjectURL = null;
    origAnchorClick = null;
    origDispatchEvent = null;
    blobMap.clear();
  }

  function isLikelyExcelAnchor(anchor) {
    if (!(anchor instanceof HTMLAnchorElement)) return false;
    const href = anchor.getAttribute('href') || anchor.href || '';
    if (!href || href === '#' || href.startsWith('javascript:')) return false;

    const downloadAttr = (anchor.getAttribute('download') || '').toLowerCase();
    if (downloadAttr.endsWith('.xlsx')) return true;

    if (href.startsWith('blob:')) {
      const tracked = blobMap.get(href);
      if (tracked) {
        const mime = (tracked.type || '').toLowerCase();
        if (
          !mime ||
          mime.includes('spreadsheet') ||
          mime.includes('excel') ||
          mime.includes('zip') ||
          mime.includes('octet-stream')
        ) {
          return true;
        }
      }
      if (anchor.hasAttribute('download')) return true;
    }

    if (
      href.startsWith('data:') &&
      (href.includes('base64,UEsDB') ||
        href.toLowerCase().includes('spreadsheet') ||
        href.toLowerCase().includes('excel'))
    ) {
      return true;
    }

    if (
      anchor.hasAttribute('download') &&
      href.startsWith(window.location.origin) &&
      /(?:excel|xlsx|export|saoke|statement)/i.test(href)
    ) {
      return true;
    }

    return false;
  }

  async function readAnchorBytes(anchor) {
    const href = anchor.href || anchor.getAttribute('href') || '';

    if (href.startsWith('blob:')) {
      const blob = blobMap.get(href) || (await fetch(href).then((r) => r.blob()));
      const buf = await blob.arrayBuffer();
      return new Uint8Array(buf);
    }

    if (href.startsWith('data:')) {
      const commaIdx = href.indexOf(',');
      if (commaIdx === -1) throw new Error('Data URL không hợp lệ');
      const b64 = href.slice(commaIdx + 1);
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      return bytes;
    }

    const res = await fetch(href, { credentials: 'include' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    return new Uint8Array(buf);
  }

  function handleInterceptedAnchor(anchor) {
    const filename = anchor.getAttribute('download') || 'vietinbank-ipay.xlsx';
    const savedOrigClick = origAnchorClick;

    readAnchorBytes(anchor)
      .then((bytes) => {
        if (!isZipMagic(bytes)) {
          // Không phải file .xlsx thực sự -> nhả về tải bình thường cho an toàn
          disarm();
          if (savedOrigClick) savedOrigClick.call(anchor);
          return;
        }
        const base64 = bytesToBase64(bytes);
        const nonce = activeNonce;
        disarm();
        window.postMessage(
          {
            source: 'aoi-ipay-data',
            nonce,
            ok: true,
            filename,
            base64,
          },
          window.location.origin,
        );
      })
      .catch((err) => {
        const nonce = activeNonce;
        disarm();
        window.postMessage(
          {
            source: 'aoi-ipay-data',
            nonce,
            ok: false,
            error: err?.message || 'Không đọc được gói Excel trong RAM.',
          },
          window.location.origin,
        );
      });
  }

  function onDocumentClick(e) {
    if (!armed) return;
    const anchor = e.target?.closest?.('a');
    if (!anchor || !isLikelyExcelAnchor(anchor)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    handleInterceptedAnchor(anchor);
  }

  function arm(nonce) {
    disarm();
    armed = true;
    activeNonce = nonce;

    origCreateObjectURL = URL.createObjectURL;
    origRevokeObjectURL = URL.revokeObjectURL;
    origAnchorClick = HTMLAnchorElement.prototype.click;
    origDispatchEvent = EventTarget.prototype.dispatchEvent;

    URL.createObjectURL = function wrappedCreateObjectURL(obj) {
      const url = origCreateObjectURL.call(URL, obj);
      if (armed && obj instanceof Blob) {
        blobMap.set(url, obj);
      }
      return url;
    };

    URL.revokeObjectURL = function wrappedRevokeObjectURL(url) {
      if (armed && blobMap.has(url)) {
        const revokeRef = origRevokeObjectURL;
        setTimeout(() => {
          blobMap.delete(url);
          if (revokeRef) revokeRef.call(URL, url);
        }, 2500);
        return;
      }
      return origRevokeObjectURL.call(URL, url);
    };

    HTMLAnchorElement.prototype.click = function wrappedAnchorClick() {
      if (armed && isLikelyExcelAnchor(this)) {
        handleInterceptedAnchor(this);
        return;
      }
      return origAnchorClick.call(this);
    };

    // Bắt luôn trường hợp thư viện (như FileSaver.js) dùng a.dispatchEvent(new MouseEvent('click'))
    EventTarget.prototype.dispatchEvent = function wrappedDispatchEvent(event) {
      if (
        armed &&
        this instanceof HTMLAnchorElement &&
        event?.type === 'click' &&
        isLikelyExcelAnchor(this)
      ) {
        handleInterceptedAnchor(this);
        return false;
      }
      return origDispatchEvent.call(this, event);
    };

    document.addEventListener('click', onDocumentClick, true);

    timeoutId = setTimeout(() => {
      if (!armed) return;
      const nonceCopy = activeNonce;
      disarm();
      window.postMessage(
        {
          source: 'aoi-ipay-data',
          nonce: nonceCopy,
          ok: false,
          timeout: true,
          error: 'Hết thời gian chờ (90 giây). Hãy bấm lại nút nhận Excel khi sẵn sàng.',
        },
        window.location.origin,
      );
    }, ARM_TIMEOUT_MS);
  }

  function onControlMessage(e) {
    if (e.source !== window || e.origin !== window.location.origin) return;
    const msg = e.data;
    if (!msg || msg.source !== 'aoi-ipay-ctrl') return;
    if (msg.action === 'arm' && msg.nonce) {
      arm(String(msg.nonce));
    } else if (msg.action === 'disarm') {
      disarm();
    }
  }

  window.addEventListener('message', onControlMessage);
  window.__aoiIpayHookCtrl = {
    disarm: () => {
      disarm();
      window.removeEventListener('message', onControlMessage);
    },
  };
})();
