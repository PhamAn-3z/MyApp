// Cầu nối ISOLATED world trên tab lịch sử iPay: phát nonce ngẫu nhiên, kích hoạt ipay-hook.js
// và chuyển gói Excel (base64 trong RAM) về Side Panel của Aoi Minato.
(() => {
  if (typeof window.__aoiIpayBridgeCleanup === 'function') {
    window.__aoiIpayBridgeCleanup();
  }

  const nonce =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

  let finished = false;

  function cleanup({ sendDisarm = false } = {}) {
    if (finished) return;
    finished = true;
    window.removeEventListener('message', onWindowMessage);
    chrome.runtime.onMessage.removeListener(onRuntimeMessage);
    if (sendDisarm) {
      window.postMessage(
        { source: 'aoi-ipay-ctrl', action: 'disarm' },
        window.location.origin,
      );
    }
    window.__aoiIpayBridgeCleanup = null;
  }

  function onWindowMessage(e) {
    if (e.source !== window || e.origin !== window.location.origin) return;
    const msg = e.data;
    if (!msg || msg.source !== 'aoi-ipay-data' || msg.nonce !== nonce) return;

    cleanup({ sendDisarm: false });
    chrome.runtime
      .sendMessage({
        type: 'IPAY_EXCEL_CAPTURED',
        ok: Boolean(msg.ok),
        timeout: Boolean(msg.timeout),
        filename: msg.filename || '',
        base64: msg.base64 || '',
        error: msg.error || '',
      })
      .catch(() => {});
  }

  function onRuntimeMessage(message, _sender, sendResponse) {
    if (message?.type === 'DISARM_IPAY_CAPTURE') {
      cleanup({ sendDisarm: true });
      sendResponse({ ok: true });
    }
    return false;
  }

  window.addEventListener('message', onWindowMessage);
  chrome.runtime.onMessage.addListener(onRuntimeMessage);
  window.__aoiIpayBridgeCleanup = () => cleanup({ sendDisarm: true });

  // Gửi lệnh bắt đầu chờ bắt Excel cho ipay-hook.js (MAIN world)
  window.postMessage(
    { source: 'aoi-ipay-ctrl', action: 'arm', nonce },
    window.location.origin,
  );
})();
