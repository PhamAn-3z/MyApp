import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import { isRichHtmlEmpty, noteToEditorHtml, safeSetDocHTML } from '../htmlSanitizer.js';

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
  const editorRef = useRef(null);
  const toolbarRef = useRef(null);
  const editorId = useId();

  // Tránh nạp đè DOM trong lúc người dùng đang gõ (chống nhảy con trỏ caret)
  const lastLoadedKeyRef = useRef('');
  const lastEmittedValueRef = useRef(null);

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

    const html = noteToEditorHtml(normalized);
    safeSetDocHTML(el, html || (emptyOutput || ''));
  }, [value, syncKey, emptyOutput]);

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

  // Click vào ô vuông bên trái dòng Checklist để tick / bỏ tick trực tiếp
  function handleEditorClick(e) {
    const li = e.target?.closest?.('li.doc-check-item');
    if (!li || !editorRef.current?.contains(li)) return;

    const rect = li.getBoundingClientRect();
    if (e.clientX - rect.left <= 30) {
      e.preventDefault();
      li.classList.toggle('is-checked');
      emitInput();
    }
  }

  // Phím tắt gõ nhanh kiểu Notion ngay khi bấm phím Cách (# , ## , - , 1. , [] , > )
  function handleEditorKeyDown(e) {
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
    <div className={`rte-wrap ${className}`.trim()}>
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
        onInput={emitInput}
        onClick={handleEditorClick}
        onKeyDown={handleEditorKeyDown}
        onPaste={handleEditorPaste}
      />
    </div>
  );
});

export default RichTextEditor;
