// Làm sạch HTML tài liệu theo chuẩn Sanitizer API (Modern Web Guidance) + code-split DOMPurify cho Safari

export const DOC_ALLOWED_ELEMENTS = [
  'p',
  'div',
  'br',
  'hr',
  'h1',
  'h2',
  'h3',
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'del',
  'mark',
  'code',
  'pre',
  'blockquote',
  'ul',
  'ol',
  'li',
  'a',
  'span',
];

export const DOC_ALLOWED_ATTRS = ['class', 'href', 'target', 'rel'];

let domPurifyPromise;

function loadDOMPurify() {
  // Code-split: chỉ tải DOMPurify trên trình duyệt chưa hỗ trợ native Element.setHTML (như Safari)
  domPurifyPromise ??= import('dompurify').then((mod) => mod.default ?? mod);
  return domPurifyPromise;
}

export async function safeSetDocHTML(element, rawHtml) {
  if (!element) return;
  const html = String(rawHtml || '');

  if ('setHTML' in Element.prototype) {
    element.setHTML(html, {
      sanitizer: {
        elements: DOC_ALLOWED_ELEMENTS,
        attributes: DOC_ALLOWED_ATTRS,
      },
    });
    return;
  }

  const DOMPurify = await loadDOMPurify();
  element.innerHTML = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [...DOC_ALLOWED_ELEMENTS, '#text'],
    ALLOWED_ATTR: DOC_ALLOWED_ATTRS,
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false,
    KEEP_CONTENT: false,
  });
}

// Chuyển chuỗi ghi chú (cũ dạng văn bản thuần hoặc mới dạng HTML) thành HTML sạch cho trình soạn thảo
export function noteToEditorHtml(rawNote) {
  const text = String(rawNote || '');
  if (!text.trim()) return '';
  if (/<(?:p|div|h[1-3]|ul|ol|li|blockquote|pre|br|strong|em|b|i|u|s|mark|code|hr|a)\b/i.test(text)) {
    return text;
  }
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return escaped
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => (line ? `<p>${line}</p>` : '<p><br></p>'))
    .join('');
}

// Kiểm tra nội dung HTML có thực sự trống không (để không lưu chuỗi rỗng rác như "<p><br></p>")
export function isRichHtmlEmpty(rawHtml) {
  const plain = String(rawHtml || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .trim();
  return plain.length === 0;
}

// Tạo đoạn tóm tắt chữ thuần ngắn gọn từ HTML để hiện trong danh sách và màn hình Tổng quan
export function extractDocExcerpt(rawHtml, maxLen = 120) {
  const plain = String(rawHtml || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(?:p|div|li|h1|h2|h3|blockquote|pre)>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= maxLen) return plain;
  return `${plain.slice(0, maxLen).trimEnd()}…`;
}
