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
