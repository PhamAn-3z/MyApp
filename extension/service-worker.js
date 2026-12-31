// Mở Side Panel ngay khi bấm icon extension trên thanh công cụ
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((err) => console.error('Không thể bật sidePanel behavior:', err));

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'START_CAPTURE') {
    (async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab || !tab.id) {
          sendResponse({ ok: false, error: 'Không tìm thấy tab đang mở.' });
          return;
        }

        if (!tab.url || tab.url.startsWith('chrome://') || tab.url.startsWith('edge://')) {
          sendResponse({
            ok: false,
            error: 'Không thể chụp trên trang nội bộ của trình duyệt. Hãy mở một trang web bình thường.',
          });
          return;
        }

        // Chụp nhanh màn hình hiện tại dưới dạng ảnh PNG tạm trong bộ nhớ
        const screenshotDataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
          format: 'png',
        });

        await chrome.storage.local.set({
          pendingScreenshot: screenshotDataUrl,
        });

        // Chèn lớp chọn vùng kéo thả lên tab đang xem
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['content.js'],
        });

        await chrome.storage.local.set({ activeCaptureTabId: tab.id });
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'Lỗi khi bắt đầu chụp màn hình.' });
      }
    })();
    return true;
  }

  if (message.type === 'CANCEL_CAPTURE') {
    (async () => {
      try {
        const { activeCaptureTabId } = await chrome.storage.local.get('activeCaptureTabId');
        const targetTabId =
          activeCaptureTabId || (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
        if (targetTabId) {
          await chrome.tabs.sendMessage(targetTabId, { type: 'CLOSE_CAPTURE_OVERLAY' }).catch(() => {});
        }
        await chrome.storage.local.remove(['pendingScreenshot', 'activeCaptureTabId']);
      } finally {
        sendResponse({ ok: true });
      }
    })();
    return true;
  }

  if (message.type === 'START_IPAY_CAPTURE') {
    (async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab || !tab.id) {
          sendResponse({ ok: false, error: 'Không tìm thấy tab đang mở.' });
          return;
        }

        const url = tab.url || '';
        // Nguyên tắc quyền tối thiểu: CHỈ chạy trên trang lịch sử giao dịch, tuyệt đối không chạy ở trang đăng nhập/chuyển tiền
        if (!/^https:\/\/ipay\.vietinbank\.vn\/payment-history/i.test(url)) {
          const hint = /^https:\/\/ipay\.vietinbank\.vn/i.test(url)
            ? 'Hãy đăng nhập và mở mục Lịch sử giao dịch trên iPay trước.'
            : 'Hãy mở tab VietinBank iPay (mục Lịch sử giao dịch).';
          sendResponse({ ok: false, error: hint });
          return;
        }

        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          world: 'MAIN',
          files: ['ipay-hook.js'],
        });

        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          world: 'ISOLATED',
          files: ['ipay-bridge.js'],
        });

        await chrome.storage.local.set({ activeIpayTabId: tab.id });
        sendResponse({ ok: true, tabId: tab.id });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err?.message || 'Không thể bật chế độ nhận Excel trên tab iPay.',
        });
      }
    })();
    return true;
  }

  if (message.type === 'CANCEL_IPAY_CAPTURE') {
    (async () => {
      try {
        const { activeIpayTabId } = await chrome.storage.local.get('activeIpayTabId');
        const targetTabId =
          activeIpayTabId || (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
        if (targetTabId) {
          await chrome.tabs.sendMessage(targetTabId, { type: 'DISARM_IPAY_CAPTURE' }).catch(() => {});
        }
        await chrome.storage.local.remove('activeIpayTabId');
      } finally {
        sendResponse({ ok: true });
      }
    })();
    return true;
  }

  return false;
});
