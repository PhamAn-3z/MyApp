import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  deleteCloudDoc,
  fetchCloudDocs,
  loadSavedPin,
  saveCloudDoc,
  saveCloudDocsBatch,
} from '../api.js';
import { DOCS_STORAGE_KEY } from '../constants.js';
import { extractDocExcerpt } from '../htmlSanitizer.js';
import {
  formatDateVN,
  getTodayISO,
  loadLastRoute,
  normalizeText,
  saveLastRoute,
} from '../utils.js';
import RichTextEditor from './RichTextEditor.jsx';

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
  const [remoteSyncRev, setRemoteSyncRev] = useState(0);

  const editorRef = useRef(null);
  const titleInputRef = useRef(null);
  const docsRef = useRef(docs);
  const activeDocIdRef = useRef(activeDocId);
  const autosaveTimerRef = useRef(null);
  const isEditingLocallyRef = useRef(false);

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
        await saveCloudDocsBatch(pin, localDocs);
        setSaveState('synced');
        return;
      }

      const merged = mergeDocsByTimestamp(localDocs, cloudDocs);
      if (merged.length > 0) {
        setDocs(merged);
        setRemoteSyncRev((r) => r + 1);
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

  function handleEditorChange(nextHtml) {
    if (!activeDoc) return;
    commitActiveDocPatch({ content: nextHtml });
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
    const el = editorRef.current?.getElement?.();
    const liveHtml = el ? el.innerHTML : activeDoc.content;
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
    if (!hasActiveDocContent()) {
      performDeleteActiveDoc();
      return;
    }
    setConfirmDeleteId(activeDoc.id);
  }

  const filteredDocs = useMemo(() => {
    const q = normalizeText(searchQuery);
    if (!q) return docs;
    return docs.filter(
      (d) =>
        normalizeText(d.title).includes(q) || normalizeText(d.excerpt).includes(q),
    );
  }, [docs, searchQuery]);

  const titleInputEl = (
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
  );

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

        <p role="status" className="visually-hidden">
          {toolbarAnnouncement}
        </p>

        <RichTextEditor
          ref={editorRef}
          value={activeDoc?.content || '<p><br></p>'}
          syncKey={`${activeDoc?.id || ''}:${remoteSyncRev}`}
          onChange={handleEditorChange}
          onAnnouncement={setToolbarAnnouncement}
          showToolbar
          emptyOutput="<p><br></p>"
          headerSlot={titleInputEl}
          placeholder="Bắt đầu viết..."
          ariaLabel="Nội dung tài liệu"
          toolbarLabel="Định dạng tài liệu"
        />
      </section>
    </div>
  );
}
