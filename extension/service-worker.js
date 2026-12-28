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

        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'Lỗi khi bắt đầu chụp màn hình.' });
      }
    })();
    return true;
  }

  return false;
});
