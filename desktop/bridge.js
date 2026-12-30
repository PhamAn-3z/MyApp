// Cầu nối Desktop Adapter: ánh xạ các lệnh chrome.* sang backend Windows Python cục bộ
// Giúp tái sử dụng 100% giao diện & bộ não dịch AI của extension/ mà không nhân bản code.
(function initAoiDesktopBridge() {
  const boot = window.__AOI_BOOT__;
  if (!boot) return;

  const TOKEN = boot.token;
  const storageCache = { ...(boot.storage || {}) };
  const messageListeners = new Set();

  let autoWatchEnabled = Boolean(boot.autoWatch);
  let onTopEnabled = Boolean(boot.onTop);

  async function apiPost(path, body = {}) {
    const res = await fetch(path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Aoi-Token': TOKEN,
      },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({ ok: false, error: 'Phản hồi lỗi' }));
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    return data;
  }

  function dispatchRuntimeMessage(message) {
    for (const fn of messageListeners) {
      try {
        fn(message, {}, () => {});
      } catch (err) {
        console.error('Desktop message listener error:', err);
      }
    }
  }

  // Giả lập tối giản đúng 2 API mà sidepanel.js sử dụng: chrome.storage.local & chrome.runtime
  window.chrome = {
    storage: {
      local: {
        async get(keys) {
          if (keys === null || keys === undefined) {
            return { ...storageCache };
          }
          if (typeof keys === 'string') {
            return keys in storageCache ? { [keys]: storageCache[keys] } : {};
          }
          if (Array.isArray(keys)) {
            const out = {};
            for (const k of keys) {
              if (k in storageCache) out[k] = storageCache[k];
            }
            return out;
          }
          if (typeof keys === 'object') {
            const out = {};
            for (const [k, defVal] of Object.entries(keys)) {
              out[k] = k in storageCache ? storageCache[k] : defVal;
            }
            return out;
          }
          return {};
        },

        async set(items) {
          if (!items || typeof items !== 'object') return;
          Object.assign(storageCache, items);
          await apiPost('/_aoi/storage/set', { items }).catch(() => {});
        },

        async remove(keys) {
          const list = Array.isArray(keys) ? keys : [keys];
          for (const k of list) delete storageCache[k];
          await apiPost('/_aoi/storage/remove', { keys: list }).catch(() => {});
        },
      },
    },

    runtime: {
      async sendMessage(message) {
        if (!message || typeof message !== 'object') return { ok: false };
        if (message.type === 'START_CAPTURE') {
          return apiPost('/_aoi/snip');
        }
        if (message.type === 'CANCEL_CAPTURE') {
          return apiPost('/_aoi/cancel-snip');
        }
        return { ok: true };
      },

      onMessage: {
        addListener(fn) {
          if (typeof fn === 'function') messageListeners.add(fn);
        },
        removeListener(fn) {
          messageListeners.delete(fn);
        },
      },

      reload() {
        window.location.reload();
      },
    },
  };

  window.__AOI_DESKTOP__ = {
    isDesktop: true,
    async readClipboard() {
      return apiPost('/_aoi/clipboard');
    },
  };

  // Kết nối luồng sự kiện SSE để nhận ảnh ngay lập tức khi người dùng chụp bằng Win + Shift + S
  let evtSource = null;
  function connectEvents() {
    if (evtSource) {
      try {
        evtSource.close();
      } catch {
        // ignore
      }
    }
    evtSource = new EventSource(`/_aoi/events?token=${encodeURIComponent(TOKEN)}`);
    evtSource.onmessage = async (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'DESKTOP_IMAGE_READY' && msg.imageId) {
          const imgRes = await fetch(
            `/_aoi/image/${encodeURIComponent(msg.imageId)}?token=${encodeURIComponent(TOKEN)}`,
          );
          const payload = await imgRes.json();
          if (payload?.ok && payload.dataUrl) {
            dispatchRuntimeMessage({ type: 'DESKTOP_IMAGE', dataUrl: payload.dataUrl });
          }
        } else if (msg.type === 'CAPTURE_CANCELLED') {
          dispatchRuntimeMessage({ type: 'CAPTURE_CANCELLED' });
        } else if (msg.type === 'CAPTURE_ERROR') {
          dispatchRuntimeMessage({ type: 'CAPTURE_ERROR', error: msg.error });
        }
      } catch (err) {
        console.error('SSE event error:', err);
      }
    };
  }

  // Gắn thanh công cụ Windows gọn gàng (Tự dịch Win+Shift+S & Ghim nổi) sau khi DOM sẵn sàng
  document.addEventListener('DOMContentLoaded', () => {
    document.body.classList.add('is-desktop');

    // Đổi nhãn nút "Tải lại extension" -> "Tải lại ứng dụng" và gợi ý phím tắt Alt+Q trên nút Chụp
    const reloadBtn = document.getElementById('reload-ext-btn');
    if (reloadBtn) reloadBtn.textContent = '↻ Tải lại ứng dụng';

    const captureBtn = document.getElementById('capture-btn');
    if (captureBtn) {
      captureBtn.title = 'Chụp sạch trong RAM (Alt + Q) — không ghi vào Clipboard hay ổ cứng';
      const labelSpan = captureBtn.querySelector('span');
      if (labelSpan) labelSpan.textContent = 'Chụp & Dịch (Alt+Q)';
    }

    // Mở liên kết ngoài (VD "Lấy key ↗") bằng trình duyệt mặc định của Windows
    document.addEventListener('click', (e) => {
      const link = e.target.closest('a[href^="https://"], a[href^="http://"]');
      if (!link) return;
      e.preventDefault();
      apiPost('/_aoi/open-url', { url: link.href }).catch(() => {});
    });

    // Chèn thanh điều khiển Windows ngay dưới hàng nút Chụp & Dán
    const controlsCard = document.querySelector('.controls-card');
    const statusEl = document.getElementById('status');
    if (controlsCard) {
      const bar = document.createElement('div');
      bar.className = 'desktop-bar';

      const autoBtn = document.createElement('button');
      autoBtn.type = 'button';
      autoBtn.className = `desktop-toggle-pill ${autoWatchEnabled ? 'is-active' : ''}`;
      autoBtn.setAttribute('aria-pressed', String(autoWatchEnabled));
      autoBtn.title = 'Tự động dịch ngay khi bạn chụp màn hình bằng Win + Shift + S ở bất kỳ app nào';
      autoBtn.innerHTML =
        '<span class="desktop-live-dot" aria-hidden="true"></span>' +
        '<span>Tự dịch</span>' +
        '<span class="desktop-shortcut-hint">Win+Shift+S</span>';

      autoBtn.addEventListener('click', async () => {
        const next = !autoWatchEnabled;
        try {
          await apiPost('/_aoi/autowatch', { enabled: next });
          autoWatchEnabled = next;
          autoBtn.classList.toggle('is-active', next);
          autoBtn.setAttribute('aria-pressed', String(next));
        } catch {
          // ignore
        }
      });

      const pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = `desktop-toggle-pill is-pin ${onTopEnabled ? 'is-active' : ''}`;
      pinBtn.setAttribute('aria-pressed', String(onTopEnabled));
      pinBtn.title = 'Ghim cửa sổ nổi trên cùng các ứng dụng khác';
      pinBtn.innerHTML =
        '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M12 17v5" />' +
        '<path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />' +
        '</svg>' +
        '<span>Ghim</span>';

      pinBtn.addEventListener('click', async () => {
        const next = !onTopEnabled;
        try {
          await apiPost('/_aoi/ontop', { enabled: next });
          onTopEnabled = next;
          pinBtn.classList.toggle('is-active', next);
          pinBtn.setAttribute('aria-pressed', String(next));
        } catch {
          // ignore
        }
      });

      bar.appendChild(autoBtn);
      bar.appendChild(pinBtn);

      if (statusEl) {
        controlsCard.insertBefore(bar, statusEl);
      } else {
        controlsCard.appendChild(bar);
      }
    }

    connectEvents();
  });
})();
