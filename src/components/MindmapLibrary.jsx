import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_NODE_COLOR,
  GRAPH_PALETTE,
  PROGRESS_LEVELS,
  summarizeMapProgress,
} from '../mindmapGraph.js';
import { formatDateVN, getTodayISO, normalizeText } from '../utils.js';

function formatShortUpdated(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (iso === getTodayISO()) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  return formatDateVN(iso).slice(0, 5);
}

// Fallback click/tap ra ngoài backdrop để đóng <dialog> trên Safari (Modern Web Guidance)
function useDialogBackdropFallback(dialogRef) {
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return undefined;

    const isOutside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };

    let pressedOutside = false;
    const onDown = (e) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e) => {
      if (pressedOutside && isOutside(e)) dialog.close();
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, [dialogRef]);
}

function MiniProgressBar({ counts, total }) {
  if (!total) return null;
  return (
    <div className="mm-mini-bar" aria-hidden="true">
      {PROGRESS_LEVELS.map((meta, idx) => {
        const count = counts[idx] || 0;
        if (count === 0) return null;
        return (
          <span
            key={meta.level}
            className="mm-mini-seg"
            style={{
              flexGrow: count,
              backgroundColor: meta.level === 0 ? '#e2e8f0' : meta.dot,
            }}
          />
        );
      })}
    </div>
  );
}

function FolderIcon({ color }) {
  return (
    <svg
      className="mm-folder-svg"
      aria-hidden="true"
      width="26"
      height="26"
      viewBox="0 0 24 24"
      fill={color}
      fillOpacity="0.18"
      stroke={color}
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
    </svg>
  );
}

export default function MindmapLibrary({
  maps,
  folders,
  activeFolderId,
  saveState,
  saveLabel,
  saveShortLabel,
  onSelectFolder,
  onOpenMap,
  onCreateMap,
  onMoveMap,
  onDeleteMap,
  onSaveFolder,
  onDeleteFolder,
}) {
  const [query, setQuery] = useState('');
  const [rootScope, setRootScope] = useState('auto'); // 'auto' | 'loose' | 'all'
  const [confirmDeleteMapId, setConfirmDeleteMapId] = useState('');
  const [confirmDeleteFolderId, setConfirmDeleteFolderId] = useState('');

  // Modal tạo / sửa thư mục
  const [folderDialog, setFolderDialog] = useState(null); // { mode: 'create' | 'edit', id?, name, color } | null
  const folderDialogRef = useRef(null);
  const folderNameRef = useRef(null);

  // Modal tạo sơ đồ mới
  const [mapDialog, setMapDialog] = useState(null); // { name, folderId } | null
  const mapDialogRef = useRef(null);
  const mapNameRef = useRef(null);

  const searchId = useId();
  const folderTitleId = useId();
  const folderInputId = useId();
  const mapTitleId = useId();
  const mapInputId = useId();
  const mapFolderSelectId = useId();

  useDialogBackdropFallback(folderDialogRef);
  useDialogBackdropFallback(mapDialogRef);

  useEffect(() => {
    const dlg = folderDialogRef.current;
    if (!dlg) return;
    if (folderDialog) {
      if (!dlg.open) dlg.showModal();
      requestAnimationFrame(() => folderNameRef.current?.focus());
    } else if (dlg.open) {
      dlg.close();
    }
  }, [folderDialog]);

  useEffect(() => {
    const dlg = mapDialogRef.current;
    if (!dlg) return;
    if (mapDialog) {
      if (!dlg.open) dlg.showModal();
      requestAnimationFrame(() => mapNameRef.current?.focus());
    } else if (dlg.open) {
      dlg.close();
    }
  }, [mapDialog]);

  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);
  const activeFolder = activeFolderId ? folderById.get(activeFolderId) || null : null;

  // Tổng hợp số sơ đồ & tiến độ cho từng thư mục
  const folderStatsById = useMemo(() => {
    const stats = new Map();
    for (const f of folders) {
      stats.set(f.id, { mapCount: 0, nodeTotal: 0, counts: PROGRESS_LEVELS.map(() => 0) });
    }
    for (const m of maps) {
      if (!m.folderId || !stats.has(m.folderId)) continue;
      const entry = stats.get(m.folderId);
      entry.mapCount += 1;
      const p = summarizeMapProgress(m);
      entry.nodeTotal += p.total;
      for (let i = 0; i < entry.counts.length; i += 1) {
        entry.counts[i] += p.counts[i];
      }
    }
    return stats;
  }, [folders, maps]);

  const looseMaps = useMemo(
    () => maps.filter((m) => !m.folderId || !folderById.has(m.folderId)),
    [maps, folderById],
  );

  const normalizedQuery = normalizeText(query);
  const isSearching = Boolean(normalizedQuery);

  const effectiveRootScope =
    rootScope === 'auto' ? (looseMaps.length > 0 ? 'loose' : 'all') : rootScope;

  const visibleFolders = useMemo(() => {
    if (activeFolder) return [];
    if (!isSearching) return folders;
    return folders.filter((f) => normalizeText(f.name).includes(normalizedQuery));
  }, [activeFolder, folders, isSearching, normalizedQuery]);

  const visibleMaps = useMemo(() => {
    if (isSearching) {
      return maps.filter((m) => {
        if (normalizeText(m.name).includes(normalizedQuery)) return true;
        const folderName = m.folderId ? folderById.get(m.folderId)?.name || '' : '';
        if (folderName && normalizeText(folderName).includes(normalizedQuery)) return true;
        return (m.nodes || []).some(
          (n) =>
            normalizeText(n.title).includes(normalizedQuery) ||
            normalizeText(n.label).includes(normalizedQuery),
        );
      });
    }
    if (activeFolder) {
      return maps.filter((m) => m.folderId === activeFolder.id);
    }
    if (folders.length > 0 && effectiveRootScope === 'loose') {
      return looseMaps;
    }
    return maps;
  }, [
    isSearching,
    maps,
    normalizedQuery,
    folderById,
    activeFolder,
    folders.length,
    effectiveRootScope,
    looseMaps,
  ]);

  function openCreateFolderDialog() {
    const nextColor = GRAPH_PALETTE[folders.length % GRAPH_PALETTE.length].hex;
    setFolderDialog({ mode: 'create', name: '', color: nextColor });
  }

  function openEditFolderDialog(folder) {
    setFolderDialog({
      mode: 'edit',
      id: folder.id,
      name: folder.name,
      color: folder.color || DEFAULT_NODE_COLOR,
    });
  }

  function handleSubmitFolder(e) {
    e.preventDefault();
    if (!folderDialog) return;
    const trimmed = folderDialog.name.trim();
    if (!trimmed) {
      folderNameRef.current?.focus();
      return;
    }
    onSaveFolder({
      id: folderDialog.mode === 'edit' ? folderDialog.id : '',
      name: trimmed,
      color: folderDialog.color,
    });
    setFolderDialog(null);
  }

  function openCreateMapDialog() {
    setMapDialog({
      name: '',
      folderId: activeFolder ? activeFolder.id : '',
    });
  }

  function handleSubmitMap(e) {
    e.preventDefault();
    if (!mapDialog) return;
    const trimmed = mapDialog.name.trim();
    if (!trimmed) {
      mapNameRef.current?.focus();
      return;
    }
    onCreateMap({ name: trimmed, folderId: mapDialog.folderId });
    setMapDialog(null);
  }

  function handleRequestDeleteMap(m) {
    if ((m.nodes || []).length === 0) {
      onDeleteMap(m.id);
    } else {
      setConfirmDeleteMapId(m.id);
    }
  }

  return (
    <div className="mm-drive">
      {/* Thanh điều hướng & thao tác kiểu Google Drive */}
      <div className="panel mm-drive-bar">
        <div className="mm-drive-left">
          {activeFolder ? (
            <div className="mm-drive-crumb-row">
              <nav aria-label="Đường dẫn thư mục" className="mm-breadcrumbs">
                <ol>
                  <li>
                    <button
                      type="button"
                      className="mm-crumb-link"
                      onClick={() => {
                        setConfirmDeleteFolderId('');
                        onSelectFolder('');
                      }}
                    >
                      Mindmap
                    </button>
                  </li>
                  <li>
                    <span className="mm-crumb-current" aria-current="page">
                      <span
                        className="mm-folder-dot"
                        style={{ backgroundColor: activeFolder.color }}
                        aria-hidden="true"
                      />
                      <span>{activeFolder.name}</span>
                    </span>
                  </li>
                </ol>
              </nav>

              <div className="mm-folder-head-actions">
                <button
                  type="button"
                  className="mm-icon-btn-sm"
                  onClick={() => openEditFolderDialog(activeFolder)}
                  aria-label={`Sửa thư mục ${activeFolder.name}`}
                  title="Đổi tên / màu thư mục"
                >
                  ✎
                </button>

                {confirmDeleteFolderId === activeFolder.id ? (
                  <div className="mm-delete-confirm" role="group" aria-label="Xác nhận xóa thư mục">
                    <button
                      type="button"
                      className="btn-danger-sm mm-confirm-btn"
                      onClick={() => {
                        setConfirmDeleteFolderId('');
                        onDeleteFolder(activeFolder.id);
                      }}
                    >
                      Xóa thư mục
                    </button>
                    <button
                      type="button"
                      className="btn-secondary-sm mm-confirm-btn"
                      onClick={() => setConfirmDeleteFolderId('')}
                    >
                      Hủy
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="mm-icon-btn-sm is-danger"
                    onClick={() => setConfirmDeleteFolderId(activeFolder.id)}
                    aria-label={`Xóa thư mục ${activeFolder.name}`}
                    title="Xóa thư mục (giữ nguyên sơ đồ bên trong)"
                  >
                    🗑
                  </button>
                )}
              </div>
            </div>
          ) : (
            <h2 className="mm-drive-heading">Mindmap</h2>
          )}

          <span className={`mm-sync-pill is-${saveState}`} title={saveLabel}>
            <span className="mm-sync-dot" aria-hidden="true" />
            <span className="mm-sync-text-full">{saveLabel}</span>
            <span className="mm-sync-text-short">{saveShortLabel}</span>
          </span>
        </div>

        <div className="mm-drive-actions">
          <div className="mm-drive-search">
            <label htmlFor={searchId} className="visually-hidden">
              Tìm thư mục hoặc sơ đồ
            </label>
            <input
              id={searchId}
              type="text"
              placeholder="Tìm sơ đồ..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="mm-search-clear"
                onClick={() => setQuery('')}
                aria-label="Xóa từ khóa tìm kiếm"
              >
                ✕
              </button>
            )}
          </div>

          {!activeFolder && (
            <button
              type="button"
              className="btn-secondary-sm mm-drive-action-btn"
              onClick={openCreateFolderDialog}
            >
              + Thư mục
            </button>
          )}

          <button
            type="button"
            className="btn-primary mm-drive-action-btn"
            onClick={openCreateMapDialog}
          >
            + Sơ đồ mới
          </button>
        </div>
      </div>

      {/* Khu vực 1: Thư mục môn học (chỉ hiện ở màn hình gốc) */}
      {visibleFolders.length > 0 && (
        <section className="mm-drive-section" aria-labelledby="mm-folders-heading">
          <div className="mm-drive-sec-head">
            <h3 id="mm-folders-heading" className="mm-drive-sec-title">
              Thư mục
            </h3>
            <span className="history-count">{visibleFolders.length}</span>
          </div>

          <div className="mm-drive-grid mm-folder-grid">
            {visibleFolders.map((folder) => {
              const st = folderStatsById.get(folder.id) || {
                mapCount: 0,
                nodeTotal: 0,
                counts: PROGRESS_LEVELS.map(() => 0),
              };
              const isConfirming = confirmDeleteFolderId === folder.id;

              return (
                <article key={folder.id} className="mm-drive-card mm-folder-card">
                  <div className="mm-folder-card-top">
                    <FolderIcon color={folder.color} />
                    <div className="mm-folder-card-info">
                      <h4 className="mm-card-title">
                        <button
                          type="button"
                          className="mm-card-open"
                          onClick={() => {
                            setQuery('');
                            setConfirmDeleteFolderId('');
                            onSelectFolder(folder.id);
                          }}
                        >
                          {folder.name}
                        </button>
                      </h4>
                      <p className="mm-card-meta">
                        {st.mapCount} sơ đồ{st.nodeTotal > 0 ? ` · ${st.nodeTotal} nút` : ''}
                      </p>
                    </div>

                    {isConfirming ? (
                      <div className="mm-card-inline-confirm" role="group" aria-label="Xác nhận xóa thư mục">
                        <button
                          type="button"
                          className="btn-danger-sm mm-confirm-btn"
                          onClick={() => {
                            setConfirmDeleteFolderId('');
                            onDeleteFolder(folder.id);
                          }}
                        >
                          Xóa
                        </button>
                        <button
                          type="button"
                          className="btn-secondary-sm mm-confirm-btn"
                          onClick={() => setConfirmDeleteFolderId('')}
                        >
                          Hủy
                        </button>
                      </div>
                    ) : (
                      <div className="mm-card-corner-actions">
                        <button
                          type="button"
                          className="mm-icon-btn-sm"
                          onClick={() => openEditFolderDialog(folder)}
                          aria-label={`Sửa thư mục ${folder.name}`}
                          title="Đổi tên / màu"
                        >
                          ✎
                        </button>
                        <button
                          type="button"
                          className="mm-icon-btn-sm is-danger"
                          onClick={() => setConfirmDeleteFolderId(folder.id)}
                          aria-label={`Xóa thư mục ${folder.name}`}
                          title="Xóa thư mục (sơ đồ chuyển ra ngoài)"
                        >
                          🗑
                        </button>
                      </div>
                    )}
                  </div>

                  <MiniProgressBar counts={st.counts} total={st.nodeTotal} />
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* Khu vực 2: Danh sách Sơ đồ */}
      <section className="mm-drive-section" aria-label="Danh sách sơ đồ">
        <div className="mm-drive-sec-head">
          {!activeFolder && !isSearching && folders.length > 0 ? (
            <div className="mm-scope-toggle" role="group" aria-label="Phạm vi hiển thị sơ đồ">
              <button
                type="button"
                className={`mm-scope-btn ${effectiveRootScope === 'loose' ? 'is-active' : ''}`}
                onClick={() => setRootScope('loose')}
                aria-pressed={effectiveRootScope === 'loose'}
              >
                Chưa phân loại <span className="mm-scope-count">{looseMaps.length}</span>
              </button>
              <button
                type="button"
                className={`mm-scope-btn ${effectiveRootScope === 'all' ? 'is-active' : ''}`}
                onClick={() => setRootScope('all')}
                aria-pressed={effectiveRootScope === 'all'}
              >
                Tất cả <span className="mm-scope-count">{maps.length}</span>
              </button>
            </div>
          ) : (
            <>
              <h3 id="mm-maps-heading" className="mm-drive-sec-title">
                {isSearching ? 'Kết quả' : 'Sơ đồ'}
              </h3>
              <span className="history-count">{visibleMaps.length}</span>
            </>
          )}
        </div>

        {visibleMaps.length > 0 ? (
          <div className="mm-drive-grid mm-map-grid">
            {visibleMaps.map((m) => {
              const p = summarizeMapProgress(m);
              const mapFolder = m.folderId ? folderById.get(m.folderId) || null : null;
              const showFolderBadge = Boolean(mapFolder && (!activeFolder || isSearching));
              const isConfirming = confirmDeleteMapId === m.id;

              return (
                <article key={m.id} className="mm-drive-card mm-map-card">
                  <div className="mm-map-card-head">
                    <h4 className="mm-card-title">
                      <button
                        type="button"
                        className="mm-card-open"
                        onClick={() => onOpenMap(m.id)}
                      >
                        {m.name}
                      </button>
                    </h4>
                    {showFolderBadge && (
                      <span
                        className="mm-map-folder-tag"
                        style={{ '--tag-color': mapFolder.color }}
                      >
                        <span
                          className="mm-folder-dot"
                          style={{ backgroundColor: mapFolder.color }}
                          aria-hidden="true"
                        />
                        <span>{mapFolder.name}</span>
                      </span>
                    )}
                  </div>

                  <p className="mm-card-meta">
                    <span>{p.total} nút</span>
                    {p.mastered > 0 && (
                      <span className="mm-card-mastered">{p.mastered}/{p.total} vững</span>
                    )}
                    <span className="mm-card-date">{formatShortUpdated(m.updatedAt)}</span>
                  </p>

                  <MiniProgressBar counts={p.counts} total={p.total} />

                  <footer className="mm-card-footer">
                    {folders.length > 0 && (
                      <select
                        className="mm-card-folder-select"
                        aria-label={`Chọn thư mục cho ${m.name}`}
                        value={mapFolder ? mapFolder.id : ''}
                        onChange={(e) => onMoveMap(m.id, e.target.value)}
                      >
                        <option value="">Chưa phân loại</option>
                        {folders.map((f) => (
                          <option key={f.id} value={f.id}>
                            📁 {f.name}
                          </option>
                        ))}
                      </select>
                    )}

                    {isConfirming ? (
                      <div className="mm-card-inline-confirm" role="group" aria-label="Xác nhận xóa sơ đồ">
                        <button
                          type="button"
                          className="btn-danger-sm mm-confirm-btn"
                          onClick={() => {
                            setConfirmDeleteMapId('');
                            onDeleteMap(m.id);
                          }}
                        >
                          Xóa
                        </button>
                        <button
                          type="button"
                          className="btn-secondary-sm mm-confirm-btn"
                          onClick={() => setConfirmDeleteMapId('')}
                        >
                          Hủy
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="mm-icon-btn-sm is-danger mm-card-del"
                        onClick={() => handleRequestDeleteMap(m)}
                        aria-label={`Xóa sơ đồ ${m.name}`}
                        title="Xóa sơ đồ"
                      >
                        🗑
                      </button>
                    )}
                  </footer>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="panel mm-drive-empty">
            <p className="empty-state">
              {isSearching
                ? 'Không tìm thấy sơ đồ khớp.'
                : activeFolder
                  ? `Chưa có sơ đồ nào trong "${activeFolder.name}".`
                  : 'Chưa có sơ đồ nào.'}
            </p>
            {!isSearching && (
              <button
                type="button"
                className="btn-primary mm-empty-cta"
                onClick={openCreateMapDialog}
              >
                + Tạo sơ đồ mới
              </button>
            )}
          </div>
        )}
      </section>

      {/* Modal Tạo / Sửa Thư mục */}
      <dialog
        ref={folderDialogRef}
        className="tx-dialog mm-small-dialog"
        aria-labelledby={folderTitleId}
        closedby="any"
        onClose={() => setFolderDialog(null)}
      >
        <div className="dialog-head">
          <h2 id={folderTitleId} className="dialog-title">
            {folderDialog?.mode === 'edit' ? 'Sửa thư mục' : 'Thư mục mới'}
          </h2>
          <button
            type="button"
            className="dialog-close-btn"
            onClick={() => folderDialogRef.current?.close()}
            aria-label="Đóng"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmitFolder} className="sync-form">
          <div className="field">
            <label htmlFor={folderInputId}>Tên môn / thư mục</label>
            <input
              ref={folderNameRef}
              id={folderInputId}
              type="text"
              maxLength={80}
              placeholder="VD: Tiếng Nhật, Lập trình..."
              value={folderDialog?.name || ''}
              onChange={(e) =>
                setFolderDialog((prev) => (prev ? { ...prev, name: e.target.value } : prev))
              }
            />
          </div>

          <div className="field">
            <span className="mm-field-label">Màu biểu tượng</span>
            <div className="mm-color-swatches" role="group" aria-label="Chọn màu thư mục">
              {GRAPH_PALETTE.map((swatch) => (
                <button
                  key={swatch.hex}
                  type="button"
                  className={`mm-swatch ${folderDialog?.color === swatch.hex ? 'is-picked' : ''}`}
                  style={{ backgroundColor: swatch.hex }}
                  onClick={() =>
                    setFolderDialog((prev) => (prev ? { ...prev, color: swatch.hex } : prev))
                  }
                  aria-label={swatch.name}
                  aria-pressed={folderDialog?.color === swatch.hex}
                  title={swatch.name}
                />
              ))}
            </div>
          </div>

          <div className="sync-btn-row">
            <button
              type="submit"
              className="btn-primary"
              disabled={!folderDialog?.name?.trim()}
            >
              {folderDialog?.mode === 'edit' ? 'Lưu' : '+ Tạo thư mục'}
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => folderDialogRef.current?.close()}
            >
              Hủy
            </button>
          </div>
        </form>
      </dialog>

      {/* Modal Tạo Sơ đồ mới */}
      <dialog
        ref={mapDialogRef}
        className="tx-dialog mm-small-dialog"
        aria-labelledby={mapTitleId}
        closedby="any"
        onClose={() => setMapDialog(null)}
      >
        <div className="dialog-head">
          <h2 id={mapTitleId} className="dialog-title">
            Sơ đồ mới
          </h2>
          <button
            type="button"
            className="dialog-close-btn"
            onClick={() => mapDialogRef.current?.close()}
            aria-label="Đóng"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmitMap} className="sync-form">
          <div className="field">
            <label htmlFor={mapInputId}>Tên sơ đồ</label>
            <input
              ref={mapNameRef}
              id={mapInputId}
              type="text"
              maxLength={160}
              placeholder="VD: Ngữ pháp N3, React Hooks..."
              value={mapDialog?.name || ''}
              onChange={(e) =>
                setMapDialog((prev) => (prev ? { ...prev, name: e.target.value } : prev))
              }
            />
          </div>

          {folders.length > 0 && (
            <div className="field">
              <label htmlFor={mapFolderSelectId}>Thư mục</label>
              <select
                id={mapFolderSelectId}
                value={mapDialog?.folderId || ''}
                onChange={(e) =>
                  setMapDialog((prev) => (prev ? { ...prev, folderId: e.target.value } : prev))
                }
              >
                <option value="">Chưa phân loại</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    📁 {f.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="sync-btn-row">
            <button
              type="submit"
              className="btn-primary"
              disabled={!mapDialog?.name?.trim()}
            >
              + Tạo &amp; Mở
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => mapDialogRef.current?.close()}
            >
              Hủy
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
