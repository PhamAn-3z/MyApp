import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { getProgressMeta } from '../mindmapGraph.js';
import { normalizeText } from '../utils.js';

export default function MindmapQuestionDialog({
  open,
  initialQuestion,
  nodes,
  onSave,
  onClose,
}) {
  const dialogRef = useRef(null);
  const inputRef = useRef(null);
  const titleId = useId();
  const textInputId = useId();
  const filterId = useId();

  const [text, setText] = useState('');
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [nodeFilter, setNodeFilter] = useState('');

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;

    if (open) {
      setText(initialQuestion?.text || '');
      setSelectedIds(new Set(Array.isArray(initialQuestion?.nodeIds) ? initialQuestion.nodeIds : []));
      setNodeFilter('');
      if (!dlg.open) dlg.showModal();
      requestAnimationFrame(() => inputRef.current?.focus());
    } else if (dlg.open) {
      dlg.close();
    }
  }, [open, initialQuestion]);

  // Fallback click/tap ngoài backdrop để đóng trên Safari (Modern Web Guidance)
  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg || 'closedBy' in HTMLDialogElement.prototype) return undefined;

    const isOutside = (e) => {
      const r = dlg.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    const onDown = (e) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e) => {
      if (pressedOutside && isOutside(e)) dlg.close();
      pressedOutside = false;
    };
    dlg.addEventListener('pointerdown', onDown);
    dlg.addEventListener('pointerup', onUp);
    return () => {
      dlg.removeEventListener('pointerdown', onDown);
      dlg.removeEventListener('pointerup', onUp);
    };
  }, []);

  const filteredNodes = useMemo(() => {
    const q = normalizeText(nodeFilter);
    if (!q) return nodes;
    return nodes.filter(
      (n) => normalizeText(n.title).includes(q) || normalizeText(n.label).includes(q),
    );
  }, [nodes, nodeFilter]);

  function toggleNode(nodeId) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  }

  function submitQuestion({ pickOnGraph = false } = {}) {
    const clean = text.trim();
    if (!clean) {
      inputRef.current?.focus();
      return;
    }
    onSave({
      id: initialQuestion?.id || '',
      text: clean,
      nodeIds: Array.from(selectedIds),
      pickOnGraph,
    });
  }

  function handleSubmit(e) {
    e.preventDefault();
    submitQuestion({ pickOnGraph: false });
  }

  return (
    <dialog
      ref={dialogRef}
      className="tx-dialog mm-q-dialog"
      aria-labelledby={titleId}
      closedby="any"
      onClose={onClose}
    >
      <div className="dialog-head">
        <h2 id={titleId} className="dialog-title">
          {initialQuestion?.id ? 'Sửa câu hỏi' : 'Câu hỏi mới'}
        </h2>
        <button
          type="button"
          className="dialog-close-btn"
          onClick={() => dialogRef.current?.close()}
          aria-label="Đóng"
        >
          ✕
        </button>
      </div>

      <form onSubmit={handleSubmit} className="sync-form">
        <div className="field">
          <label htmlFor={textInputId}>Nội dung câu hỏi</label>
          <input
            ref={inputRef}
            id={textInputId}
            type="text"
            maxLength={240}
            placeholder="VD: Web lưu trạng thái đăng nhập bằng cách nào?"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>

        {nodes.length > 0 && (
          <div className="field">
            <div className="mm-q-picker-head">
              <span className="mm-field-label">Nút liên quan</span>
              <span className="mm-q-picked-count">{selectedIds.size} đã chọn</span>
            </div>

            {nodes.length > 7 && (
              <div className="mm-q-filter-wrap">
                <label htmlFor={filterId} className="visually-hidden">
                  Lọc nút trong danh sách
                </label>
                <input
                  id={filterId}
                  type="text"
                  className="mm-q-filter-input"
                  placeholder="Tìm nút..."
                  value={nodeFilter}
                  onChange={(e) => setNodeFilter(e.target.value)}
                />
              </div>
            )}

            <ul className="mm-q-node-checklist" role="list">
              {filteredNodes.map((node) => {
                const checked = selectedIds.has(node.id);
                return (
                  <li key={node.id}>
                    <label className={`mm-q-check-item ${checked ? 'is-checked' : ''}`}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleNode(node.id)}
                      />
                      <span
                        className="mm-node-mini-dot"
                        style={{
                          borderColor: node.color,
                          background: getProgressMeta(node.progress).fill,
                        }}
                        aria-hidden="true"
                      />
                      <span className="mm-q-check-title">{node.title || 'Chưa đặt tên'}</span>
                      {node.label && <span className="mm-rel-type">:{node.label}</span>}
                    </label>
                  </li>
                );
              })}
              {filteredNodes.length === 0 && (
                <li className="mm-q-check-empty">Không thấy nút khớp.</li>
              )}
            </ul>
          </div>
        )}

        <div className="mm-q-dialog-actions">
          <button type="submit" className="btn-primary" disabled={!text.trim()}>
            Lưu
          </button>
          {nodes.length > 0 && (
            <button
              type="button"
              className="btn-secondary-sm mm-q-pick-btn"
              disabled={!text.trim()}
              onClick={() => submitQuestion({ pickOnGraph: true })}
              title="Lưu rồi chạm trực tiếp các nút trên đồ thị để gắn"
            >
              Chọn trên đồ thị
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
