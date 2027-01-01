import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { isRichHtmlEmpty, noteToEditorHtml, safeSetDocHTML } from '../htmlSanitizer.js';
import { normalizeText } from '../utils.js';

const EMPTY_FORMATS = {
  block: 'p',
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  highlight: false,
  ul: false,
  ol: false,
  checklist: false,
  quote: false,
  code: false,
};

// Trình soạn thảo văn bản giàu định dạng dùng chung cho tab Tài liệu và Ghi chú Mindmap (inline + mở rộng)
const RichTextEditor = forwardRef(function RichTextEditor(
  {
    value = '',
    syncKey = '',
    onChange,
    onPasteImages,
    onAnnouncement,
    nodeRefs = null,
    onNavigateNodeRef = null,
    showToolbar = true,
    headerSlot = null,
    emptyOutput = '',
    placeholder = 'Bắt đầu viết...',
    ariaLabel = 'Nội dung ghi chú',
    toolbarLabel = 'Định dạng nội dung',
    className = '',
    editorClassName = '',
    autoFocus = false,
  },
  ref,
) {
  const [formats, setFormats] = useState(EMPTY_FORMATS);
  const [refPicker, setRefPicker] = useState(null); // null | { query, activeIdx, top, left }
  const wrapRef = useRef(null);
  const editorRef = useRef(null);
  const toolbarRef = useRef(null);
  const editorId = useId();

  // Tránh nạp đè DOM trong lúc người dùng đang gõ (chống nhảy con trỏ caret)
  const lastLoadedKeyRef = useRef('');
  const lastEmittedValueRef = useRef(null);

  const hasNodeRefs = Array.isArray(nodeRefs) && nodeRefs.length > 0;

  const filteredNodeRefs = useMemo(() => {
    if (!refPicker || !hasNodeRefs) return [];
    const q = normalizeText(refPicker.query);
    const list = q
      ? nodeRefs.filter((item) => normalizeText(item.title).includes(q))
      : nodeRefs;
    return list.slice(0, 8);
  }, [refPicker, hasNodeRefs, nodeRefs]);

  const decorateNodeRefLinks = useCallback(
    (container) => {
      if (!container || !hasNodeRefs) return;
      const byId = new Map(nodeRefs.map((n) => [n.id, n]));
      const byTitle = new Map(
        nodeRefs.map((n) => [String(n.title || '').trim().toLowerCase(), n]),
      );
      container.querySelectorAll('a.mm-node-ref').forEach((link) => {
        const href = link.getAttribute('href') || '';
        let match = null;
        if (href.startsWith('#node:')) {
          try {
            match = byId.get(decodeURIComponent(href.slice('#node:'.length))) || null;
          } catch {
            match = null;
          }
        }
        if (!match) {
          const txt = String(link.textContent || '').trim().toLowerCase();
          match = byTitle.get(txt) || null;
        }
        if (match?.color) {
          link.style.setProperty('--ref-color', match.color);
        }
        if (match?.title) {
          link.title = `Nhảy tới nút ${match.title}`;
        }
      });
    },
    [hasNodeRefs, nodeRefs],
  );

  useImperativeHandle(ref, () => ({
    focus() {
      editorRef.current?.focus();
    },
    getElement() {
      return editorRef.current;
    },
  }));

  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;

    const normalized = String(value || '');
    const isSameKey = lastLoadedKeyRef.current === syncKey && syncKey !== '';
    const isOwnEcho = lastEmittedValueRef.current === normalized;

    if (isSameKey && (isOwnEcho || document.activeElement === el)) {
      return;
    }

    lastLoadedKeyRef.current = syncKey;
    lastEmittedValueRef.current = normalized;
    setRefPicker(null);

    const html = noteToEditorHtml(normalized);
    Promise.resolve(safeSetDocHTML(el, html || (emptyOutput || ''))).then(() => {
      decorateNodeRefLinks(el);
    });
  }, [value, syncKey, emptyOutput, decorateNodeRefLinks]);

  useEffect(() => {
    if (!autoFocus) return;
    const timer = window.setTimeout(() => {
      editorRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [autoFocus, syncKey]);

  // Roving-tabindex fallback cho toolbar trên trình duyệt chưa hỗ trợ focusgroup (như Safari)
  useEffect(() => {
    if (!showToolbar) return undefined;
    const bar = toolbarRef.current;
    if (!bar || 'focusGroup' in HTMLElement.prototype) return undefined;

    const getItems = () => Array.from(bar.querySelectorAll('button'));
    const initItems = getItems();
    initItems.forEach((btn, idx) => {
      btn.tabIndex = idx === 0 ? 0 : -1;
    });

    const onFocusIn = (e) => {
      const items = getItems();
      if (!items.includes(e.target)) return;
      items.forEach((btn) => {
        btn.tabIndex = btn === e.target ? 0 : -1;
      });
    };

    const onKeyDown = (e) => {
      const items = getItems();
      const currentIdx = items.indexOf(document.activeElement);
      if (currentIdx === -1) return;

      const rtl = getComputedStyle(bar).direction === 'rtl';
      let nextIdx = -1;
      if (e.key === 'ArrowRight') nextIdx = (currentIdx + (rtl ? -1 : 1) + items.length) % items.length;
      else if (e.key === 'ArrowLeft') nextIdx = (currentIdx + (rtl ? 1 : -1) + items.length) % items.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = items.length - 1;

      if (nextIdx >= 0) {
        e.preventDefault();
        items[nextIdx].focus();
      }
    };

    bar.addEventListener('focusin', onFocusIn);
    bar.addEventListener('keydown', onKeyDown);
    return () => {
      bar.removeEventListener('focusin', onFocusIn);
      bar.removeEventListener('keydown', onKeyDown);
    };
  }, [showToolbar]);

  // Cập nhật trạng thái aria-pressed của các nút định dạng theo vị trí con trỏ
  const refreshToolbarState = useCallback(() => {
    if (!showToolbar) return;
    const editor = editorRef.current;
    const sel = window.getSelection();
    if (!editor || !sel || sel.rangeCount === 0 || !editor.contains(sel.anchorNode)) return;

    const node = sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode;
    const blockEl = node?.closest?.('h1, h2, h3, blockquote, pre, p, div');
    const tag = blockEl && blockEl !== editor ? blockEl.tagName.toLowerCase() : 'p';
    const inChecklist = Boolean(node?.closest?.('ul.doc-checklist'));
    const inMark = Boolean(node?.closest?.('mark'));

    let bold = false;
    let italic = false;
    let underline = false;
    let strike = false;
    let ul = false;
    let ol = false;
    try {
      bold = document.queryCommandState('bold');
      italic = document.queryCommandState('italic');
      underline = document.queryCommandState('underline');
      strike = document.queryCommandState('strikeThrough');
      ul = !inChecklist && document.queryCommandState('insertUnorderedList');
      ol = document.queryCommandState('insertOrderedList');
    } catch {
      // ignore
    }

    setFormats({
      block: tag === 'h1' || tag === 'h2' ? tag : 'p',
      bold,
      italic,
      underline,
      strike,
      highlight: inMark,
      ul,
      ol,
      checklist: inChecklist,
      quote: tag === 'blockquote',
      code: tag === 'pre',
    });
  }, [showToolbar]);

  useEffect(() => {
    if (!showToolbar) return undefined;
    document.addEventListener('selectionchange', refreshToolbarState);
    return () => document.removeEventListener('selectionchange', refreshToolbarState);
  }, [showToolbar, refreshToolbarState]);

  const emitInput = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const rawHtml = el.innerHTML;
    const nextValue = isRichHtmlEmpty(rawHtml) ? emptyOutput : rawHtml;
    lastEmittedValueRef.current = nextValue;
    onChange?.(nextValue);
    refreshToolbarState();
  }, [emptyOutput, onChange, refreshToolbarState]);

  // Chèn thẻ liên kết nút (reference pill) thay thế cho đoạn [[... đang gõ tại vị trí con trỏ
  const insertNodeRefAtRange = useCallback(
    (range, item, displayLabel = '') => {
      const el = editorRef.current;
      if (!el || !range || !item) return;
      range.deleteContents();

      const link = document.createElement('a');
      link.className = 'mm-node-ref';
      link.setAttribute('href', `#node:${encodeURIComponent(item.id)}`);
      if (item.color) link.style.setProperty('--ref-color', item.color);
      link.title = `Nhảy tới nút ${item.title}`;
      link.textContent = displayLabel || item.title;

      const spacer = document.createTextNode('\u00A0');
      const frag = document.createDocumentFragment();
      frag.appendChild(link);
      frag.appendChild(spacer);
      range.insertNode(frag);

      const sel = window.getSelection();
      if (sel) {
        const nextRange = document.createRange();
        nextRange.setStart(spacer, spacer.textContent.length);
        nextRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(nextRange);
      }

      setRefPicker(null);
      emitInput();
    },
    [emitInput],
  );

  const selectNodeRefFromPicker = useCallback(
    (item) => {
      const el = editorRef.current;
      const sel = window.getSelection();
      if (!el || !sel || sel.rangeCount === 0 || !item) return;
      const curRange = sel.getRangeAt(0);
      if (curRange.startContainer.nodeType !== 3) return;
      const text = curRange.startContainer.textContent || '';
      const before = text.slice(0, curRange.startOffset);
      const openIdx = before.lastIndexOf('[[');
      if (openIdx < 0) return;

      const replaceRange = document.createRange();
      replaceRange.setStart(curRange.startContainer, openIdx);
      replaceRange.setEnd(curRange.startContainer, curRange.startOffset);
      insertNodeRefAtRange(replaceRange, item);
    },
    [insertNodeRefAtRange],
  );

  // Phát hiện cú pháp [[ đang gõ để hiện danh sách chọn nhanh nút hoặc tự đóng [[Tên nút]]
  const syncRefPicker = useCallback(() => {
    if (!hasNodeRefs) return;
    const el = editorRef.current;
    const wrap = wrapRef.current;
    const sel = window.getSelection();
    if (!el || !wrap || !sel || !sel.isCollapsed || sel.rangeCount === 0) {
      setRefPicker(null);
      return;
    }
    const range = sel.getRangeAt(0);
    if (range.startContainer.nodeType !== 3 || !el.contains(range.startContainer)) {
      setRefPicker(null);
      return;
    }
    if (range.startContainer.parentElement?.closest?.('a.mm-node-ref')) {
      setRefPicker(null);
      return;
    }

    const before = (range.startContainer.textContent || '').slice(0, range.startOffset);

    // Nếu người dùng tự gõ xong [[Tên nút]] -> tự biến ngay thành thẻ bấm được
    const closedMatch = before.match(/\[\[([^[\]|]+?)(?:\|([^[\]]+?))?\]\]$/);
    if (closedMatch) {
      const targetStr = closedMatch[1].trim();
      const aliasStr = closedMatch[2]?.trim() || '';
      const found =
        nodeRefs.find((n) => n.id === targetStr) ||
        nodeRefs.find((n) => String(n.title || '').trim().toLowerCase() === targetStr.toLowerCase());
      if (found) {
        const replaceRange = document.createRange();
        replaceRange.setStart(range.startContainer, range.startOffset - closedMatch[0].length);
        replaceRange.setEnd(range.startContainer, range.startOffset);
        insertNodeRefAtRange(replaceRange, found, aliasStr || found.title);
        return;
      }
    }

    const openMatch = before.match(/\[\[([^[\]\n]{0,40})$/);
    if (!openMatch) {
      setRefPicker(null);
      return;
    }

    const wrapRect = wrap.getBoundingClientRect();
    const caretRect = range.getBoundingClientRect();
    const top = Math.max(32, caretRect.bottom - wrapRect.top + 6);
    const left = Math.max(4, Math.min(caretRect.left - wrapRect.left, Math.max(4, wrapRect.width - 224)));
    setRefPicker((prev) => ({
      query: openMatch[1],
      activeIdx: prev && prev.query === openMatch[1] ? prev.activeIdx : 0,
      top,
      left,
    }));
  }, [hasNodeRefs, nodeRefs, insertNodeRefAtRange]);

  const handleEditorInput = useCallback(() => {
    emitInput();
    syncRefPicker();
  }, [emitInput, syncRefPicker]);

  function focusEditorAndExec(cmd, cmdVal = null) {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    try {
      document.execCommand(cmd, false, cmdVal);
    } catch {
      // ignore
    }
    emitInput();
  }

  function handleBlockFormat(tagName) {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const isSame =
      formats.block === tagName ||
      (tagName === 'blockquote' && formats.quote) ||
      (tagName === 'pre' && formats.code);
    const nextTag = isSame ? 'p' : tagName;
    try {
      document.execCommand('formatBlock', false, `<${nextTag}>`);
    } catch {
      // ignore
    }
    emitInput();
  }

  function handleToggleHighlight() {
    const el = editorRef.current;
    const sel = window.getSelection();
    if (!el || !sel || sel.rangeCount === 0) return;
    el.focus();

    const anchorEl = sel.anchorNode?.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode;
    const existingMark = anchorEl?.closest?.('mark');
    if (existingMark && el.contains(existingMark)) {
      const parent = existingMark.parentNode;
      while (existingMark.firstChild) {
        parent.insertBefore(existingMark.firstChild, existingMark);
      }
      parent.removeChild(existingMark);
      emitInput();
      return;
    }

    const range = sel.getRangeAt(0);
    if (range.collapsed) return;
    const mark = document.createElement('mark');
    try {
      range.surroundContents(mark);
    } catch {
      const frag = range.extractContents();
      mark.appendChild(frag);
      range.insertNode(mark);
    }
    sel.collapseToEnd();
    emitInput();
  }

  function handleToggleChecklist() {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    const anchorEl = sel?.anchorNode?.nodeType === 3 ? sel.anchorNode.parentElement : sel?.anchorNode;
    const existingChecklist = anchorEl?.closest?.('ul.doc-checklist');

    if (existingChecklist && el.contains(existingChecklist)) {
      existingChecklist.classList.remove('doc-checklist');
      existingChecklist.querySelectorAll('li').forEach((li) => {
        li.classList.remove('doc-check-item', 'is-checked');
      });
      try {
        document.execCommand('insertUnorderedList');
      } catch {
        // ignore
      }
      emitInput();
      return;
    }

    try {
      document.execCommand('insertUnorderedList');
    } catch {
      // ignore
    }
    const afterSel = window.getSelection();
    const afterNode = afterSel?.anchorNode?.nodeType === 3 ? afterSel.anchorNode.parentElement : afterSel?.anchorNode;
    const ul = afterNode?.closest?.('ul');
    if (ul && el.contains(ul)) {
      ul.classList.add('doc-checklist');
      ul.querySelectorAll('li').forEach((li) => li.classList.add('doc-check-item'));
    }
    emitInput();
  }

  // Click thẻ liên kết nút (a.mm-node-ref) để nhảy thẳng tới nút, hoặc click ô vuông Checklist để tick
  function handleEditorClick(e) {
    const refLink = e.target?.closest?.('a.mm-node-ref');
    if (refLink && editorRef.current?.contains(refLink)) {
      e.preventDefault();
      e.stopPropagation();
      if (onNavigateNodeRef) {
        const href = refLink.getAttribute('href') || '';
        let id = '';
        let title = String(refLink.textContent || '').trim();
        if (href.startsWith('#node:')) {
          try {
            id = decodeURIComponent(href.slice('#node:'.length));
          } catch {
            id = href.slice('#node:'.length);
          }
        } else if (href.startsWith('#node-title:')) {
          try {
            title = decodeURIComponent(href.slice('#node-title:'.length));
          } catch {
            // giữ textContent
          }
        }
        onNavigateNodeRef({ id, title });
      }
      return;
    }

    const li = e.target?.closest?.('li.doc-check-item');
    if (!li || !editorRef.current?.contains(li)) return;

    const rect = li.getBoundingClientRect();
    if (e.clientX - rect.left <= 30) {
      e.preventDefault();
      li.classList.toggle('is-checked');
      emitInput();
    }
  }

  // Phím tắt chọn nút từ popup [[ và gõ nhanh kiểu Notion ngay khi bấm phím Cách (# , ## , - , 1. , [] , > )
  function handleEditorKeyDown(e) {
    if (refPicker) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setRefPicker(null);
        return;
      }
      if (filteredNodeRefs.length > 0) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setRefPicker((prev) =>
            prev ? { ...prev, activeIdx: (prev.activeIdx + 1) % filteredNodeRefs.length } : null,
          );
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setRefPicker((prev) =>
            prev
              ? {
                  ...prev,
                  activeIdx: (prev.activeIdx - 1 + filteredNodeRefs.length) % filteredNodeRefs.length,
                }
              : null,
          );
          return;
        }
        if (e.key === 'Enter' || e.key === 'Tab') {
          e.preventDefault();
          const chosen = filteredNodeRefs[refPicker.activeIdx] || filteredNodeRefs[0];
          if (chosen) selectNodeRefFromPicker(chosen);
          return;
        }
      }
    }

    if (e.key === 'Enter') {
      const sel = window.getSelection();
      const node = sel?.anchorNode?.nodeType === 3 ? sel.anchorNode.parentElement : sel?.anchorNode;
      const li = node?.closest?.('li.doc-check-item');
      if (li && editorRef.current?.contains(li)) {
        requestAnimationFrame(() => {
          const curSel = window.getSelection();
          const curNode =
            curSel?.anchorNode?.nodeType === 3 ? curSel.anchorNode.parentElement : curSel?.anchorNode;
          const newLi = curNode?.closest?.('li');
          if (newLi && newLi.closest('ul.doc-checklist')) {
            newLi.classList.add('doc-check-item');
            if (!newLi.textContent.trim()) {
              newLi.classList.remove('is-checked');
            }
          }
        });
      }
      return;
    }

    if (e.key !== ' ') return;
    const sel = window.getSelection();
    if (!sel || !sel.isCollapsed || sel.rangeCount === 0) return;

    const range = sel.getRangeAt(0);
    if (range.startContainer.nodeType !== 3) return;
    const prefix = range.startContainer.textContent.slice(0, range.startOffset);
    const triggers = {
      '#': () => handleBlockFormat('h1'),
      '##': () => handleBlockFormat('h2'),
      '-': () => focusEditorAndExec('insertUnorderedList'),
      '*': () => focusEditorAndExec('insertUnorderedList'),
      '1.': () => focusEditorAndExec('insertOrderedList'),
      '[]': () => handleToggleChecklist(),
      '>': () => handleBlockFormat('blockquote'),
    };

    const action = triggers[prefix];
    if (!action) return;

    const parentBlock = range.startContainer.parentElement?.closest('p, div, li');
    if (parentBlock && parentBlock.textContent.slice(0, prefix.length) !== prefix) return;

    e.preventDefault();
    range.setStart(range.startContainer, 0);
    range.deleteContents();
    action();
  }

  // Hỗ trợ dán ảnh (nếu có callback) hoặc dán văn bản sạch không dính định dạng rác
  function handleEditorPaste(e) {
    if (onPasteImages) {
      const items = Array.from(e.clipboardData?.items || []);
      const pastedImages = items
        .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
        .map((item) => item.getAsFile())
        .filter(Boolean);
      if (pastedImages.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        onPasteImages(pastedImages);
        return;
      }
    }

    const plain = e.clipboardData?.getData('text/plain');
    if (plain === undefined) return;
    e.preventDefault();
    try {
      document.execCommand('insertText', false, plain);
    } catch {
      // ignore
    }
    emitInput();
  }

  const keepSelection = (e) => e.preventDefault();

  return (
    <div ref={wrapRef} className={`rte-wrap ${className}`.trim()}>
      {showToolbar && (
        <div
          ref={toolbarRef}
          role="toolbar"
          focusgroup="toolbar wrap"
          aria-label={toolbarLabel}
          aria-controls={editorId}
          className="doc-toolbar"
        >
          <div role="group" aria-label="Tiêu đề" className="doc-tool-group">
            <button
              type="button"
              className="doc-tool-btn"
              aria-pressed={formats.block === 'h1'}
              title="Tiêu đề lớn (# )"
              onMouseDown={keepSelection}
              onClick={() => handleBlockFormat('h1')}
            >
              H1
            </button>
            <button
              type="button"
              className="doc-tool-btn"
              aria-pressed={formats.block === 'h2'}
              title="Tiêu đề vừa (## )"
              onMouseDown={keepSelection}
              onClick={() => handleBlockFormat('h2')}
            >
              H2
            </button>
          </div>

          <span role="separator" aria-orientation="vertical" className="doc-tool-sep" />

          <div role="group" aria-label="Kiểu chữ" className="doc-tool-group">
            <button
              type="button"
              className="doc-tool-btn"
              aria-pressed={formats.bold}
              aria-label="In đậm"
              title="In đậm (Ctrl+B)"
              onMouseDown={keepSelection}
              onClick={() => focusEditorAndExec('bold')}
            >
              <strong>B</strong>
            </button>
            <button
              type="button"
              className="doc-tool-btn"
              aria-pressed={formats.italic}
              aria-label="In nghiêng"
              title="In nghiêng (Ctrl+I)"
              onMouseDown={keepSelection}
              onClick={() => focusEditorAndExec('italic')}
            >
              <em>I</em>
            </button>
            <button
              type="button"
              className="doc-tool-btn"
              aria-pressed={formats.underline}
              aria-label="Gạch chân"
              title="Gạch chân (Ctrl+U)"
              onMouseDown={keepSelection}
              onClick={() => focusEditorAndExec('underline')}
            >
              <span className="tool-u">U</span>
            </button>
            <button
              type="button"
              className="doc-tool-btn"
              aria-pressed={formats.strike}
              aria-label="Gạch ngang"
              title="Gạch ngang"
              onMouseDown={keepSelection}
              onClick={() => focusEditorAndExec('strikeThrough')}
            >
              <s>S</s>
            </button>
            <button
              type="button"
              className="doc-tool-btn"
              aria-pressed={formats.highlight}
              aria-label="Đánh dấu nổi bật"
              title="Đánh dấu nổi bật"
              onMouseDown={keepSelection}
              onClick={handleToggleHighlight}
            >
              <span className="tool-mark">A</span>
            </button>
          </div>

          <span role="separator" aria-orientation="vertical" className="doc-tool-sep" />

          <div role="group" aria-label="Danh sách và khối" className="doc-tool-group">
            <button
              type="button"
              className="doc-tool-btn"
              aria-pressed={formats.ul}
              aria-label="Danh sách chấm"
              title="Danh sách chấm (- )"
              onMouseDown={keepSelection}
              onClick={() => focusEditorAndExec('insertUnorderedList')}
            >
              •≡
            </button>
            <button
              type="button"
              className="doc-tool-btn"
              aria-pressed={formats.ol}
              aria-label="Danh sách số"
              title="Danh sách đánh số (1. )"
              onMouseDown={keepSelection}
              onClick={() => focusEditorAndExec('insertOrderedList')}
            >
              1.
            </button>
            <button
              type="button"
              className="doc-tool-btn"
              aria-pressed={formats.checklist}
              aria-label="Checklist việc cần làm"
              title="Checklist ([] )"
              onMouseDown={keepSelection}
              onClick={handleToggleChecklist}
            >
              ☑
            </button>
            <button
              type="button"
              className="doc-tool-btn"
              aria-pressed={formats.quote}
              aria-label="Trích dẫn"
              title="Trích dẫn (> )"
              onMouseDown={keepSelection}
              onClick={() => handleBlockFormat('blockquote')}
            >
              “”
            </button>
            <button
              type="button"
              className="doc-tool-btn"
              aria-pressed={formats.code}
              aria-label="Khối code"
              title="Khối code"
              onMouseDown={keepSelection}
              onClick={() => handleBlockFormat('pre')}
            >
              {'</>'}
            </button>
            <button
              type="button"
              className="doc-tool-btn"
              aria-label="Đường kẻ ngang"
              title="Đường kẻ ngang"
              onMouseDown={keepSelection}
              onClick={() => focusEditorAndExec('insertHorizontalRule')}
            >
              —
            </button>
            {hasNodeRefs && (
              <button
                type="button"
                className="doc-tool-btn rte-tool-ref-btn"
                aria-label="Chèn liên kết tới nút trong sơ đồ"
                title="Chèn tham chiếu tới 1 nút (hoặc gõ [[ )"
                onMouseDown={keepSelection}
                onClick={() => {
                  focusEditorAndExec('insertText', '[[');
                  syncRefPicker();
                }}
              >
                [[ ]]
              </button>
            )}
          </div>

          <span role="separator" aria-orientation="vertical" className="doc-tool-sep" />

          <div role="group" aria-label="Thao tác" className="doc-tool-group">
            <button
              type="button"
              className="doc-tool-btn"
              aria-label="Hoàn tác"
              title="Hoàn tác (Ctrl+Z)"
              onMouseDown={keepSelection}
              onClick={() => focusEditorAndExec('undo')}
            >
              ↩
            </button>
            <button
              type="button"
              className="doc-tool-btn"
              aria-label="Làm lại"
              title="Làm lại (Ctrl+Y)"
              onMouseDown={keepSelection}
              onClick={() => focusEditorAndExec('redo')}
            >
              ↪
            </button>
            <button
              type="button"
              className="doc-tool-btn"
              aria-label="Xóa định dạng"
              title="Xóa định dạng"
              onMouseDown={keepSelection}
              onClick={() => {
                focusEditorAndExec('removeFormat');
                onAnnouncement?.('Đã xóa định dạng');
              }}
            >
              Tx
            </button>
          </div>
        </div>
      )}

      {headerSlot}

      <div
        ref={editorRef}
        id={editorId}
        className={`doc-editor ${editorClassName}`.trim()}
        contentEditable
        suppressContentEditableWarning
        spellCheck={false}
        role="textbox"
        aria-multiline="true"
        aria-label={ariaLabel}
        data-placeholder={placeholder}
        onInput={handleEditorInput}
        onClick={handleEditorClick}
        onKeyDown={handleEditorKeyDown}
        onPaste={handleEditorPaste}
        onBlur={() => setRefPicker(null)}
      />

      {refPicker && (
        <div
          className="rte-ref-picker"
          role="listbox"
          aria-label="Chọn nút để chèn liên kết"
          style={{ top: `${refPicker.top}px`, left: `${refPicker.left}px` }}
        >
          {filteredNodeRefs.length > 0 ? (
            filteredNodeRefs.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={idx === refPicker.activeIdx}
                className={`rte-ref-option ${idx === refPicker.activeIdx ? 'is-active' : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  selectNodeRefFromPicker(item);
                }}
              >
                <span
                  className="rte-ref-dot"
                  style={{ background: item.color || '#2563eb' }}
                  aria-hidden="true"
                />
                <span className="rte-ref-title">{item.title || 'Chưa đặt tên'}</span>
              </button>
            ))
          ) : (
            <div className="rte-ref-empty">Không thấy nút khớp</div>
          )}
        </div>
      )}
    </div>
  );
});

export default RichTextEditor;
