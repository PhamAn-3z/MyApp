import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { formatDateVN, formatVND, getTimeHHMM } from '../utils.js';

export default function ImportStatementDialog({
  open,
  bankName,
  skippedIncomeCount = 0,
  initialItems,
  saving,
  onConfirm,
  onClose,
}) {
  const dialogRef = useRef(null);
  const titleId = useId();

  const [items, setItems] = useState([]);
  const [viewFilter, setViewFilter] = useState('all'); // 'all' | 'selected' | 'dupe'

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      setItems(initialItems || []);
      setViewFilter('all');
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, initialItems]);

  // Fallback chạm/bấm ra ngoài để đóng trên Safari
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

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
  }, []);

  const stats = useMemo(() => {
    let selectedCount = 0;
    let dupeCount = 0;
    let selectedExpense = 0;

    for (const it of items) {
      if (it.isDuplicate) dupeCount += 1;
      if (it.selected) {
        selectedCount += 1;
        selectedExpense += it.amount;
      }
    }

    return {
      total: items.length,
      selectedCount,
      dupeCount,
      selectedExpense,
    };
  }, [items]);

  const visibleItems = useMemo(() => {
    if (viewFilter === 'selected') return items.filter((it) => it.selected);
    if (viewFilter === 'dupe') return items.filter((it) => it.isDuplicate);
    return items;
  }, [items, viewFilter]);

  function handleToggleItem(id) {
    setItems((prev) =>
      prev.map((it) => (it.id === id ? { ...it, selected: !it.selected } : it)),
    );
  }

  function handleNoteChange(id, nextNote) {
    setItems((prev) =>
      prev.map((it) => (it.id === id ? { ...it, note: nextNote } : it)),
    );
  }

  function handleSelectAllValid() {
    setItems((prev) => prev.map((it) => ({ ...it, selected: !it.isDuplicate })));
  }

  function handleDeselectAll() {
    setItems((prev) => prev.map((it) => ({ ...it, selected: false })));
  }

  function handleNativeClose() {
    if (dialogRef.current) dialogRef.current.returnValue = '';
    if (!saving) onClose();
  }

  function handleSave() {
    const chosen = items
      .filter((it) => it.selected)
      .map(({ id, amount, date, note, createdAt }) => ({
        id,
        type: 'expense',
        amount,
        category: 'Khác',
        date,
        note: String(note || '').trim(),
        createdAt,
      }));

    if (chosen.length === 0) return;
    onConfirm(chosen);
  }

  return (
    <dialog
      ref={dialogRef}
      className="tx-dialog import-dialog"
      aria-labelledby={titleId}
      closedby={saving ? 'none' : 'any'}
      onClose={handleNativeClose}
    >
      <div className="import-header">
        <div className="dialog-head">
          <div className="import-title-wrap">
            <h1 id={titleId} className="dialog-title">
              Nhập sao kê · {bankName || 'Excel'}
            </h1>
            <span className="history-count">{stats.total}</span>
            {skippedIncomeCount > 0 && (
              <span className="import-badge is-tag">Bỏ {skippedIncomeCount} thu</span>
            )}
          </div>
          <button
            type="button"
            className="dialog-close-btn"
            onClick={() => !saving && dialogRef.current?.close()}
            disabled={saving}
            aria-label="Đóng"
          >
            ✕
          </button>
        </div>

        <div className="import-toolbar">
          <div className="import-tabs" role="group" aria-label="Lọc danh sách sao kê">
            <button
              type="button"
              className={`import-tab ${viewFilter === 'all' ? 'is-active' : ''}`}
              onClick={() => setViewFilter('all')}
            >
              Tất cả ({stats.total})
            </button>
            <button
              type="button"
              className={`import-tab ${viewFilter === 'selected' ? 'is-active' : ''}`}
              onClick={() => setViewFilter('selected')}
            >
              Sẽ lưu ({stats.selectedCount})
            </button>
            {stats.dupeCount > 0 && (
              <button
                type="button"
                className={`import-tab ${viewFilter === 'dupe' ? 'is-active' : ''}`}
                onClick={() => setViewFilter('dupe')}
              >
                Trùng ({stats.dupeCount})
              </button>
            )}
          </div>

          <div className="import-bulk-btns">
            <button type="button" className="btn-link-reset" onClick={handleSelectAllValid}>
              Chọn mới
            </button>
            <button type="button" className="btn-link-reset" onClick={handleDeselectAll}>
              Bỏ hết
            </button>
          </div>
        </div>
      </div>

      <ul className="import-list">
        {visibleItems.map((it) => {
          const hhmm = getTimeHHMM(it.createdAt);
          return (
            <li key={it.id} className={`import-row ${it.selected ? '' : 'is-unchecked'}`}>
              <input
                type="checkbox"
                className="import-check"
                checked={it.selected}
                onChange={() => handleToggleItem(it.id)}
                aria-label={`Chọn ${it.note} ${formatVND(it.amount)}`}
              />

              <div className="import-main">
                <div className="import-top-line">
                  <input
                    type="text"
                    className="import-note-input"
                    value={it.note}
                    aria-label="Ghi chú khoản chi"
                    onChange={(e) => handleNoteChange(it.id, e.target.value)}
                  />
                  {it.isDuplicate && <span className="import-badge is-dupe">Trùng</span>}
                </div>

                <div className="import-sub-line">
                  <span className="import-date">
                    {formatDateVN(it.date)}
                    {hhmm ? ` · ${hhmm}` : ''}
                  </span>
                </div>
              </div>

              <span className="import-amt is-expense">{formatVND(it.amount)}</span>
            </li>
          );
        })}
      </ul>

      <div className="import-footer">
        <div className="import-totals">
          {stats.selectedExpense > 0 ? (
            <span className="day-total-out">Tổng chi {formatVND(stats.selectedExpense)}</span>
          ) : (
            <span className="empty-state">Chưa chọn khoản nào</span>
          )}
        </div>

        <div className="import-footer-actions">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => dialogRef.current?.close()}
            disabled={saving}
          >
            Hủy
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={handleSave}
            disabled={saving || stats.selectedCount === 0}
          >
            {saving ? 'Đang lưu...' : `Lưu ${stats.selectedCount} khoản chi`}
          </button>
        </div>
      </div>
    </dialog>
  );
}
