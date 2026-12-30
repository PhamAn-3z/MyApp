import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '../constants.js';
import { formatDateVN, formatVND } from '../utils.js';

export default function ImportStatementDialog({
  open,
  bankName,
  initialItems,
  saving,
  onConfirm,
  onClose,
}) {
  const dialogRef = useRef(null);
  const titleId = useId();

  const [items, setItems] = useState([]);
  const [viewFilter, setViewFilter] = useState('all'); // 'all' | 'selected' | 'self' | 'dupe'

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

  // Fallback click/tap ra ngoài để đóng trên Safari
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
    let selfCount = 0;
    let dupeCount = 0;
    let selectedExpense = 0;
    let selectedIncome = 0;

    for (const it of items) {
      if (it.isSelfTransfer) selfCount += 1;
      if (it.isDuplicate) dupeCount += 1;
      if (it.selected) {
        selectedCount += 1;
        if (it.type === 'income') selectedIncome += it.amount;
        else selectedExpense += it.amount;
      }
    }

    return {
      total: items.length,
      selectedCount,
      selfCount,
      dupeCount,
      selectedExpense,
      selectedIncome,
    };
  }, [items]);

  const visibleItems = useMemo(() => {
    if (viewFilter === 'selected') return items.filter((it) => it.selected);
    if (viewFilter === 'self') return items.filter((it) => it.isSelfTransfer);
    if (viewFilter === 'dupe') return items.filter((it) => it.isDuplicate);
    return items;
  }, [items, viewFilter]);

  function handleToggleItem(id) {
    setItems((prev) =>
      prev.map((it) => (it.id === id ? { ...it, selected: !it.selected } : it)),
    );
  }

  // Đổi danh mục 1 dòng -> tự áp dụng cho các dòng khác cùng ghi chú & cùng loại (tiện khi 1 quán lặp nhiều lần)
  function handleCategoryChange(targetItem, nextCategory) {
    setItems((prev) =>
      prev.map((it) => {
        if (it.id === targetItem.id) {
          return { ...it, category: nextCategory };
        }
        if (
          targetItem.note &&
          it.type === targetItem.type &&
          it.note === targetItem.note &&
          it.category === targetItem.category
        ) {
          return { ...it, category: nextCategory };
        }
        return it;
      }),
    );
  }

  function handleSelectAllValid() {
    setItems((prev) => prev.map((it) => ({ ...it, selected: !it.isDuplicate })));
  }

  function handleExcludeSelf() {
    setItems((prev) =>
      prev.map((it) => (it.isSelfTransfer ? { ...it, selected: false } : it)),
    );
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
      .map(({ id, type, amount, category, date, note, createdAt }) => ({
        id,
        type,
        amount,
        category,
        date,
        note,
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
            {stats.selfCount > 0 && (
              <button
                type="button"
                className={`import-tab ${viewFilter === 'self' ? 'is-active' : ''}`}
                onClick={() => setViewFilter('self')}
              >
                Nội bộ ({stats.selfCount})
              </button>
            )}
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
              Chọn tất cả
            </button>
            {stats.selfCount > 0 && (
              <button type="button" className="btn-link-reset" onClick={handleExcludeSelf}>
                Bỏ nội bộ
              </button>
            )}
            <button type="button" className="btn-link-reset" onClick={handleDeselectAll}>
              Bỏ hết
            </button>
          </div>
        </div>
      </div>

      <ul className="import-list">
        {visibleItems.map((it) => {
          const cats = it.type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
          return (
            <li
              key={it.id}
              className={`import-row ${it.selected ? '' : 'is-unchecked'}`}
            >
              <input
                type="checkbox"
                className="import-check"
                checked={it.selected}
                onChange={() => handleToggleItem(it.id)}
                aria-label={`Chọn ${it.note} ${formatVND(it.amount)}`}
              />

              <div className="import-main">
                <div className="import-top-line">
                  <span className="import-note">{it.note}</span>
                  {it.isDuplicate && <span className="import-badge is-dupe">Trùng</span>}
                  {it.isSelfTransfer && <span className="import-badge is-self">Nội bộ</span>}
                  {!it.isSelfTransfer && it.tag && (
                    <span className="import-badge is-tag">{it.tag}</span>
                  )}
                </div>

                <div className="import-sub-line">
                  <span className="import-date">{formatDateVN(it.date)}</span>
                  <select
                    className="import-cat-select"
                    value={it.category}
                    aria-label={`Danh mục cho ${it.note}`}
                    onChange={(e) => handleCategoryChange(it, e.target.value)}
                  >
                    {cats.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <span className={`import-amt ${it.type === 'income' ? 'is-income' : 'is-expense'}`}>
                {it.type === 'income' ? '+' : '−'}
                {formatVND(it.amount)}
              </span>
            </li>
          );
        })}
      </ul>

      <div className="import-footer">
        <div className="import-totals">
          {stats.selectedExpense > 0 && (
            <span className="day-total-out">Chi −{formatVND(stats.selectedExpense)}</span>
          )}
          {stats.selectedIncome > 0 && (
            <span className="day-total-in">Thu +{formatVND(stats.selectedIncome)}</span>
          )}
          {stats.selectedCount === 0 && (
            <span className="empty-state">Chưa chọn giao dịch nào</span>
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
            {saving ? 'Đang lưu...' : `Lưu ${stats.selectedCount} giao dịch`}
          </button>
        </div>
      </div>
    </dialog>
  );
}
