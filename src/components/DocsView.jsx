import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  deleteCloudDoc,
  fetchCloudDocs,
  loadSavedPin,
  saveCloudDoc,
  saveCloudDocsBatch,
} from '../api.js';
import { DOCS_STORAGE_KEY } from '../constants.js';
import { extractDocExcerpt, safeSetDocHTML } from '../htmlSanitizer.js';
import {
  formatDateVN,
  getTodayISO,
  loadLastRoute,
  normalizeText,
  saveLastRoute,
} from '../utils.js';

const AUTOSAVE_DELAY_MS = 900;

function createDocId() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : `doc-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function createStarterDocs() {
  const now = Date.now();
  const content =
    '<h2>Ghi chú cá nhân</h2>' +
    '<p>Chọn chữ rồi bấm thanh công cụ phía trên để <strong>in đậm</strong>, <em>in nghiêng</em>, <mark>đánh dấu</mark>, hoặc tạo danh sách.</p>' +
    '<ul class="doc-checklist">' +
    '<li class="doc-check-item">Chạm vào ô vuông bên trái để đánh dấu hoàn thành</li>' +
    '<li class="doc-check-item is-checked">Tự động lưu &amp; đồng bộ giữa Windows và iPhone</li>' +
    '</ul>';
  return [
    {
      id: createDocId(),
      title: 'Ghi chú đầu tiên',
      content,
      excerpt: extractDocExcerpt(content),
      aiVisible: false,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function loadStoredDocs() {
  try {
    const raw = localStorage.getItem(DOCS_STORAGE_KEY);
    if (!raw) return createStarterDocs();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : createStarterDocs();
  } catch {
    return createStarterDocs();
  }
}

function mergeDocsByTimestamp(localDocs, cloudDocs) {
  const byId = new Map();
  for (const d of localDocs) {
    if (d?.id) byId.set(d.id, d);
  }
  for (const d of cloudDocs) {
    if (!d?.id) continue;
    const prev = byId.get(d.id);
    if (!prev || (d.updatedAt || 0) >= (prev.updatedAt || 0)) {
      byId.set(d.id, d);
    }
  }
  return Array.from(byId.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

function formatShortUpdated(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (iso === getTodayISO()) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  return formatDateVN(iso).slice(0, 5);
}

export default function DocsView({ initialDocId = '' }) {
  const [docs, setDocs] = useState(loadStoredDocs);
  const [activeDocId, setActiveDocId] = useState(() => {
    const loaded = loadStoredDocs();
    if (initialDocId && loaded.some((d) => d.id === initialDocId)) return initialDocId;
    const savedDocId = loadLastRoute().docId;
    if (savedDocId && loaded.some((d) => d.id === savedDocId)) return savedDocId;
    return loaded[0]?.id || '';
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState('');
  const [saveState, setSaveState] = useState(() => (loadSavedPin() ? 'synced' : 'local')); // 'saving' | 'synced' | 'local' | 'error'
  const [toolbarAnnouncement, setToolbarAnnouncement] = useState('');
  const [formats, setFormats] = useState({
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
  });

  const editorRef = useRef(null);
  const toolbarRef = useRef(null);
  const titleInputRef = useRef(null);
  const docsRef = useRef(docs);
  const activeDocIdRef = useRef(activeDocId);
  const autosaveTimerRef = useRef(null);
  const loadedDocVersionRef = useRef('');
  const isEditingLocallyRef = useRef(false);

  const editorId = useId();
  const searchId = useId();

  useEffect(() => {
    docsRef.current = docs;
    try {
      localStorage.setItem(DOCS_STORAGE_KEY, JSON.stringify(docs));
    } catch {
      // Bỏ qua nếu trình duyệt chặn lưu trữ
    }
  }, [docs]);

  useEffect(() => {
    activeDocIdRef.current = activeDocId;
    if (activeDocId) {
      saveLastRoute({ docId: activeDocId });
    }
  }, [activeDocId]);

  useEffect(() => {
    if (initialDocId && docsRef.current.some((d) => d.id === initialDocId)) {
      setActiveDocId(initialDocId);
    }
  }, [initialDocId]);

  const activeDoc = useMemo(
    () => docs.find((d) => d.id === activeDocId) || docs[0] || null,
    [docs, activeDocId],
  );

  // Nạp HTML sạch vào trình soạn thảo khi đổi tài liệu hoặc khi nhận bản mới hơn từ Cloud
  useEffect(() => {
    const el = editorRef.current;
    if (!el || !activeDoc) return;

    const versionKey = `${activeDoc.id}:${activeDoc.updatedAt}`;
    if (loadedDocVersionRef.current === versionKey) return;
    if (isEditingLocallyRef.current && loadedDocVersionRef.current.startsWith(`${activeDoc.id}:`)) {
      loadedDocVersionRef.current = versionKey;
      return;
    }

    loadedDocVersionRef.current = versionKey;
    safeSetDocHTML(el, activeDoc.content || '<p><br></p>');
  }, [activeDoc]);

  // Đồng bộ Cloud D1 khi mở tab Tài liệu hoặc quay lại tab
  const syncDocsFromCloud = useCallback(async () => {
    const pin = loadSavedPin();
    if (!pin) {
      setSaveState('local');
      return;
    }

    try {
      const res = await fetchCloudDocs(pin);
      const cloudDocs = Array.isArray(res.docs) ? res.docs : [];
      const localDocs = docsRef.current;

      if (cloudDocs.length === 0 && localDocs.length > 0) {
        // Cloud chưa có tài liệu -> đẩy tài liệu hiện có trên máy lên D1
        await saveCloudDocsBatch(pin, localDocs);
        setSaveState('synced');
        return;
      }

      const merged = mergeDocsByTimestamp(localDocs, cloudDocs);
      if (merged.length > 0) {
        setDocs(merged);
        if (!merged.some((d) => d.id === activeDocIdRef.current)) {
          setActiveDocId(merged[0].id);
        }
      }
      setSaveState('synced');
    } catch {
      setSaveState('error');
    }
  }, []);

  useEffect(() => {
    syncDocsFromCloud();
  }, [syncDocsFromCloud]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && !isEditingLocallyRef.current) {
        syncDocsFromCloud();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [syncDocsFromCloud]);

  // Roving-tabindex fallback cho toolbar trên trình duyệt chưa hỗ trợ focusgroup (như Safari)
  useEffect(() => {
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
  }, []);

  // Cập nhật trạng thái aria-pressed của các nút định dạng theo vị trí con trỏ
  const refreshToolbarState = useCallback(() => {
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
  }, []);

  useEffect(() => {
    document.addEventListener('selectionchange', refreshToolbarState);
    return () => document.removeEventListener('selectionchange', refreshToolbarState);
  }, [refreshToolbarState]);

  // Đẩy bản lưu lên Cloud D1 (debounce 900ms để không spam request khi đang gõ)
  const scheduleCloudSave = useCallback((docToSave) => {
    const pin = loadSavedPin();
    if (!pin) {
      setSaveState('local');
      isEditingLocallyRef.current = false;
      return;
    }

    setSaveState('saving');
    if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);

    autosaveTimerRef.current = window.setTimeout(async () => {
      try {
        await saveCloudDoc(pin, docToSave);
        setSaveState('synced');
      } catch {
        setSaveState('error');
      } finally {
        isEditingLocallyRef.current = false;
      }
    }, AUTOSAVE_DELAY_MS);
  }, []);

  useEffect(() => {
    return () => {
      if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
    };
  }, []);

  function commitActiveDocPatch(patch) {
    if (!activeDoc) return;
    if (confirmDeleteId) setConfirmDeleteId('');
    isEditingLocallyRef.current = true;
    const now = Date.now();
    const updated = {
      ...activeDoc,
      ...patch,
      updatedAt: now,
    };
    if (patch.content !== undefined) {
      updated.excerpt = extractDocExcerpt(patch.content);
    }

    loadedDocVersionRef.current = `${updated.id}:${updated.updatedAt}`;
    setDocs((prev) =>
      prev
        .map((d) => (d.id === updated.id ? updated : d))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
    );
    scheduleCloudSave(updated);
  }

  function handleTitleChange(e) {
    commitActiveDocPatch({ title: e.target.value });
  }

  function handleEditorInput() {
    const el = editorRef.current;
    if (!el || !activeDoc) return;
    commitActiveDocPatch({ content: el.innerHTML });
    refreshToolbarState();
  }

  function handleToggleAiVisible() {
    if (!activeDoc) return;
    if (confirmDeleteId) setConfirmDeleteId('');
    if (autosaveTimerRef.current) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }

    const nextVisible = !activeDoc.aiVisible;
    const now = Date.now();
    const updated = {
      ...activeDoc,
      aiVisible: nextVisible,
      updatedAt: now,
    };

    isEditingLocallyRef.current = false;
    loadedDocVersionRef.current = `${updated.id}:${updated.updatedAt}`;
    setDocs((prev) =>
      prev
        .map((d) => (d.id === updated.id ? updated : d))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
    );

    const pin = loadSavedPin();
    if (pin) {
      setSaveState('saving');
      saveCloudDoc(pin, updated)
        .then(() => setSaveState('synced'))
        .catch(() => setSaveState('error'));
    }
    setToolbarAnnouncement(nextVisible ? 'Đã cho AI đọc trang này' : 'Đã ẩn trang này với AI');
  }

  function handleCreateDoc() {
    const now = Date.now();
    const newDoc = {
      id: createDocId(),
      title: '',
      content: '<p><br></p>',
      excerpt: '',
      aiVisible: false,
      createdAt: now,
      updatedAt: now,
    };
    setConfirmDeleteId('');
    isEditingLocallyRef.current = false;
    setDocs((prev) => [newDoc, ...prev]);
    setActiveDocId(newDoc.id);
    setSearchQuery('');

    const pin = loadSavedPin();
    if (pin) {
      setSaveState('saving');
      saveCloudDoc(pin, newDoc)
        .then(() => setSaveState('synced'))
        .catch(() => setSaveState('error'));
    }

    requestAnimationFrame(() => titleInputRef.current?.focus());
  }

  function hasActiveDocContent() {
    if (!activeDoc) return false;
    if (String(activeDoc.title || '').trim().length > 0) return true;
    const liveHtml = editorRef.current ? editorRef.current.innerHTML : activeDoc.content;
    return extractDocExcerpt(liveHtml, 10).length > 0;
  }

  function performDeleteActiveDoc() {
    if (!activeDoc) return;
    if (autosaveTimerRef.current) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }

    const targetId = activeDoc.id;
    const remaining = docs.filter((d) => d.id !== targetId);

    setConfirmDeleteId('');
    isEditingLocallyRef.current = false;
    if (remaining.length === 0) {
      const fresh = {
        id: createDocId(),
        title: '',
        content: '<p><br></p>',
        excerpt: '',
        aiVisible: false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      setDocs([fresh]);
      setActiveDocId(fresh.id);
    } else {
      setDocs(remaining);
      setActiveDocId(remaining[0].id);
    }

    const pin = loadSavedPin();
    if (pin) {
      deleteCloudDoc(pin, targetId).catch(() => setSaveState('error'));
    }
    setToolbarAnnouncement('Đã xóa tài liệu');
  }

  function handleDeleteActiveDoc() {
    if (!activeDoc) return;
    // Trang trống (chưa có tiêu đề và chưa có chữ) -> xóa ngay 1 chạm; có nội dung -> hỏi xác nhận
    if (!hasActiveDocContent()) {
      performDeleteActiveDoc();
      return;
    }
    setConfirmDeleteId(activeDoc.id);
  }

  function focusEditorAndExec(cmd, value = null) {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    try {
      document.execCommand(cmd, false, value);
    } catch {
      // ignore
    }
    handleEditorInput();
  }

  function handleBlockFormat(tagName) {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const nextTag = formats.block === tagName || (tagName === 'blockquote' && formats.quote) || (tagName === 'pre' && formats.code)
      ? 'p'
      : tagName;
    try {
      document.execCommand('formatBlock', false, `<${nextTag}>`);
    } catch {
      // ignore
    }
    handleEditorInput();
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
      handleEditorInput();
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
    handleEditorInput();
  }

  function handleToggleChecklist() {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    const anchorEl = sel?.anchorNode?.nodeType === 3 ? sel.anchorNode.parentElement : sel?.anchorNode;
    const existingChecklist = anchorEl?.closest?.('ul.doc-checklist');

    if (existingChecklist && el.contains(existingChecklist)) {
      // Tắt checklist -> trả về đoạn thường
      existingChecklist.classList.remove('doc-checklist');
      existingChecklist.querySelectorAll('li').forEach((li) => {
        li.classList.remove('doc-check-item', 'is-checked');
      });
      try {
        document.execCommand('insertUnorderedList');
      } catch {
        // ignore
      }
      handleEditorInput();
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
    handleEditorInput();
  }

  // Click vào ô vuông bên trái dòng Checklist để tick / bỏ tick trực tiếp
  function handleEditorClick(e) {
    const li = e.target?.closest?.('li.doc-check-item');
    if (!li || !editorRef.current?.contains(li)) return;

    const rect = li.getBoundingClientRect();
    if (e.clientX - rect.left <= 30) {
      e.preventDefault();
      li.classList.toggle('is-checked');
      handleEditorInput();
    }
  }

  // Phím tắt gõ nhanh kiểu Notion ngay khi bấm phím Cách (# , ## , - , 1. , [] , > )
  function handleEditorKeyDown(e) {
    if (e.key === 'Enter') {
      const sel = window.getSelection();
      const node = sel?.anchorNode?.nodeType === 3 ? sel.anchorNode.parentElement : sel?.anchorNode;
      const li = node?.closest?.('li.doc-check-item');
      if (li && editorRef.current?.contains(li)) {
        // Sau khi Enter tạo dòng checklist mới, đảm bảo dòng mới chưa bị dính is-checked của dòng trên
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

    // Chỉ kích hoạt khi nằm ở đầu khối
    const parentBlock = range.startContainer.parentElement?.closest('p, div, li');
    if (parentBlock && parentBlock.textContent.slice(0, prefix.length) !== prefix) return;

    e.preventDefault();
    range.setStart(range.startContainer, 0);
    range.deleteContents();
    action();
  }

  // Dán văn bản sạch để không kéo theo font chữ / màu nền xấu từ trang web ngoài
  function handleEditorPaste(e) {
    const plain = e.clipboardData?.getData('text/plain');
    if (plain === undefined) return;
    e.preventDefault();
    try {
      document.execCommand('insertText', false, plain);
    } catch {
      // ignore
    }
    handleEditorInput();
  }

  const filteredDocs = useMemo(() => {
    const q = normalizeText(searchQuery);
    if (!q) return docs;
    return docs.filter(
      (d) =>
        normalizeText(d.title).includes(q) || normalizeText(d.excerpt).includes(q),
    );
  }, [docs, searchQuery]);

  const keepSelection = (e) => e.preventDefault();

  return (
    <div className="docs-view">
      {/* Cột trái: Danh sách tài liệu */}
      <aside className="panel docs-sidebar" aria-label="Danh sách tài liệu">
        <div className="docs-sidebar-top">
          <div className="search-box docs-search-box">
            <svg className="search-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <circle cx="9" cy="9" r="6" stroke="currentColor" strokeWidth="1.8" />
              <path
                d="M13.5 13.5L17 17"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
            <label htmlFor={searchId} className="visually-hidden">
              Tìm tài liệu
            </label>
            <input
              id={searchId}
              type="search"
              className="search-input docs-search-input"
              placeholder="Tìm tài liệu..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <button type="button" className="btn-primary docs-new-btn" onClick={handleCreateDoc}>
            + Mới
          </button>
        </div>

        <ul className="docs-list">
          {filteredDocs.map((doc) => {
            const isSelected = activeDoc?.id === doc.id;
            return (
              <li key={doc.id}>
                <button
                  type="button"
                  className={`docs-list-item ${isSelected ? 'is-active' : ''}`}
                  aria-current={isSelected ? 'page' : undefined}
                  onClick={() => {
                    isEditingLocallyRef.current = false;
                    setConfirmDeleteId('');
                    setActiveDocId(doc.id);
                  }}
                >
                  <div className="docs-item-head">
                    <span className="docs-item-title">{doc.title || 'Chưa có tiêu đề'}</span>
                    <div className="docs-item-right">
                      {doc.aiVisible && (
                        <span className="docs-ai-pill" title="AI có thể đọc trang này">
                          AI
                        </span>
                      )}
                      <span className="docs-item-time">{formatShortUpdated(doc.updatedAt)}</span>
                    </div>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      </aside>

      {/* Cột phải: Trang soạn thảo trực quan kiểu Google Docs / Notion */}
      <section className="panel docs-paper" aria-label="Trình soạn thảo tài liệu">
        <div className="docs-paper-meta">
          <span className={`docs-save-badge is-${saveState}`}>
            {saveState === 'saving'
              ? 'Đang lưu...'
              : saveState === 'synced'
                ? '● Đã lưu Cloud'
                : saveState === 'error'
                  ? 'Lỗi Cloud (đã lưu máy)'
                  : 'Đã lưu trên máy'}
          </span>

          <div className="docs-meta-actions">
            {activeDoc && !(confirmDeleteId && confirmDeleteId === activeDoc.id) && (
              <button
                type="button"
                className={`doc-ai-toggle ${activeDoc.aiVisible ? 'is-visible' : ''}`}
                aria-pressed={Boolean(activeDoc.aiVisible)}
                onClick={handleToggleAiVisible}
                title={
                  activeDoc.aiVisible
                    ? 'AI qua MCP có thể đọc trang này — bấm để ẩn lại'
                    : 'Đang ẩn với AI (chặn ở server) — bấm để cho AI đọc'
                }
              >
                {activeDoc.aiVisible ? (
                  <svg viewBox="0 0 20 20" width="14" height="14" fill="none" aria-hidden="true">
                    <path
                      d="M10 3l1.6 4.4L16 9l-4.4 1.6L10 15l-1.6-4.4L4 9l4.4-1.6L10 3z"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinejoin="round"
                    />
                  </svg>
                ) : (
                  <svg viewBox="0 0 20 20" width="14" height="14" fill="none" aria-hidden="true">
                    <rect
                      x="4.5"
                      y="9"
                      width="11"
                      height="7.5"
                      rx="2"
                      stroke="currentColor"
                      strokeWidth="1.6"
                    />
                    <path
                      d="M7 9V6.8a3 3 0 016 0V9"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    />
                  </svg>
                )}
                <span>{activeDoc.aiVisible ? 'AI đọc được' : 'Ẩn với AI'}</span>
              </button>
            )}

            {confirmDeleteId && confirmDeleteId === activeDoc?.id ? (
              <div className="doc-delete-confirm" role="alert">
                <span className="doc-delete-confirm-text">Xóa trang này?</span>
                <button
                  type="button"
                  className="btn-danger-sm doc-confirm-btn"
                  onClick={performDeleteActiveDoc}
                >
                  Xóa
                </button>
                <button
                  type="button"
                  className="btn-secondary-sm doc-confirm-btn"
                  onClick={() => setConfirmDeleteId('')}
                >
                  Hủy
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="tx-icon-btn is-delete"
                onClick={handleDeleteActiveDoc}
                aria-label="Xóa tài liệu hiện tại"
                title="Xóa trang này"
              >
                <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <path
                    d="M4.5 6h11M8 6V4.5h4V6m-5.5 0l.7 9.5a1 1 0 001 .9h3.6a1 1 0 001-.9L13.5 6"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            )}
          </div>
        </div>

        {/* Thanh công cụ định dạng chuẩn ARIA toolbar + focusgroup */}
        <div
          ref={toolbarRef}
          role="toolbar"
          focusgroup="toolbar wrap"
          aria-label="Định dạng tài liệu"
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
                setToolbarAnnouncement('Đã xóa định dạng');
              }}
            >
              Tx
            </button>
          </div>
        </div>

        <p role="status" className="visually-hidden">
          {toolbarAnnouncement}
        </p>

        <input
          ref={titleInputRef}
          type="text"
          className="doc-title-input"
          placeholder="Tiêu đề trang..."
          aria-label="Tiêu đề tài liệu"
          spellCheck={false}
          value={activeDoc?.title || ''}
          onChange={handleTitleChange}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              editorRef.current?.focus();
            }
          }}
        />

        <div
          ref={editorRef}
          id={editorId}
          className="doc-editor"
          contentEditable
          suppressContentEditableWarning
          spellCheck={false}
          role="textbox"
          aria-multiline="true"
          aria-label="Nội dung tài liệu"
          data-placeholder="Bắt đầu viết..."
          onInput={handleEditorInput}
          onClick={handleEditorClick}
          onKeyDown={handleEditorKeyDown}
          onPaste={handleEditorPaste}
        />
      </section>
    </div>
  );
}
