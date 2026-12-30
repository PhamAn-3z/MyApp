import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '../constants.js';
import { formatDateVN, formatVND } from '../utils.js';

function isSameCounterparty(a, b) {
  if (a.id === b.id) return true;
  if (a.type !== b.type) return false;
  if (a.ruleKey && b.ruleKey && a.ruleKey === b.ruleKey) return true;
  if (a.fallbackRuleKey && b.fallbackRuleKey && a.fallbackRuleKey === b.fallbackRuleKey) {
    return true;
  }
  if (a.fallbackRuleKey && b.ruleKey && a.fallbackRuleKey === b.ruleKey) return true;
  if (a.ruleKey && b.fallbackRuleKey && a.ruleKey === b.fallbackRuleKey) return true;
  return false;
}

export default function ImportStatementDialog({
  open,
  bankName,
  initialItems,
  expenseCategories = EXPENSE_CATEGORIES,
  incomeCategories = INCOME_CATEGORIES,
  saving,
  onConfirm,
  onClose,
}) {
  const dialogRef = useRef(null);
  const titleId = useId();

  const [items, setItems] = useState([]);
  const [viewFilter, setViewFilter] = useState('all'); // 'review' | 'all' | 'selected' | 'self' | 'dupe'

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      const next = initialItems || [];
      setItems(next);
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
    let reviewCount = 0;
    let selfCount = 0;
    let dupeCount = 0;
    let learnedCount = 0;
    let selectedExpense = 0;
    let selectedIncome = 0;
    const learnedKeys = new Set();

    for (const it of items) {
      if (it.needsReview) reviewCount += 1;
      if (it.isSelfTransfer) selfCount += 1;
      if (it.isDuplicate) dupeCount += 1;
      if (it.saveRule && it.ruleKey) learnedKeys.add(it.ruleKey);
      if (it.selected) {
        selectedCount += 1;
        if (it.type === 'income') selectedIncome += it.amount;
        else selectedExpense += it.amount;
      }
    }
    learnedCount = learnedKeys.size;

    return {
      total: items.length,
      selectedCount,
      reviewCount,
      selfCount,
      dupeCount,
      learnedCount,
      selectedExpense,
      selectedIncome,
    };
  }, [items]);

  const visibleItems = useMemo(() => {
    if (viewFilter === 'review') return items.filter((it) => it.needsReview);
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

  // Đổi danh mục 1 dòng -> tự cập nhật mọi dòng cùng Số TK/đối tác & ghi vào Sổ nhớ cá nhân
  function handleCategoryChange(targetItem, nextCategory) {
    setItems((prev) =>
      prev.map((it) => {
        if (!isSameCounterparty(targetItem, it)) return it;
        return {
          ...it,
          category: nextCategory,
          isSelfTransfer: nextCategory === 'Chuyển nội bộ',
          needsReview: false,
          saveRule: Boolean(it.ruleKey),
        };
      }),
    );
  }

  // Đổi tên gợi nhớ 1 dòng -> tự cập nhật mọi dòng cùng Số TK/đối tác & ghi vào Sổ nhớ cá nhân
  function handleNoteChange(targetItem, nextNote) {
    setItems((prev) =>
      prev.map((it) => {
        if (!isSameCounterparty(targetItem, it)) return it;
        return {
          ...it,
          note: nextNote,
          needsReview: false,
          saveRule: Boolean(it.ruleKey),
        };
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
        note: String(note || '').trim(),
        createdAt,
      }));

    // Gom các quy tắc Sổ nhớ mới từ các dòng người dùng đã dạy
    const rulesByKey = new Map();
    const now = Date.now();
    for (const it of items) {
      if (!it.saveRule || !it.ruleKey) continue;
      rulesByKey.set(it.ruleKey, {
        ruleKey: it.ruleKey,
        label: String(it.note || '').trim(),
        category: it.category,
        type: it.type,
        updatedAt: now,
      });
    }

    if (chosen.length === 0) return;
    onConfirm(chosen, Array.from(rulesByKey.values()));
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
            {stats.reviewCount > 0 && (
              <button
                type="button"
                className={`import-tab is-warn-tab ${viewFilter === 'review' ? 'is-active' : ''}`}
                onClick={() => setViewFilter('review')}
              >
                Cần phân loại ({stats.reviewCount})
              </button>
            )}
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
          const baseCats = it.type === 'income' ? incomeCategories : expenseCategories;
          const cats = it.category && !baseCats.includes(it.category) ? [it.category, ...baseCats] : baseCats;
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
                  <input
                    type="text"
                    className="import-note-input"
                    value={it.note}
                    aria-label="Tên gợi nhớ"
                    onChange={(e) => handleNoteChange(it, e.target.value)}
                  />
                  {it.isDuplicate && <span className="import-badge is-dupe">Trùng</span>}
                  {it.saveRule && <span className="import-badge is-learn">Sẽ nhớ</span>}
                  {!it.saveRule && it.matchedByRule && (
                    <span className="import-badge is-rule">Đã nhớ</span>
                  )}
                  {!it.saveRule && !it.matchedByRule && it.needsReview && (
                    <span className="import-badge is-review">Chưa rõ</span>
                  )}
                  {it.isSelfTransfer && <span className="import-badge is-self">Nội bộ</span>}
                  {!it.isSelfTransfer && !it.matchedByRule && it.tag && (
                    <span className="import-badge is-tag">{it.tag}</span>
                  )}
                </div>

                <div className="import-sub-line">
                  <span className="import-date">{formatDateVN(it.date)}</span>
                  {it.acctSuffix && (
                    <span className="import-acct" title={it.ruleKey}>
                      ···{it.acctSuffix}
                    </span>
                  )}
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
          {stats.learnedCount > 0 && (
            <span className="import-learned-pill">+ Nhớ {stats.learnedCount} đối tác</span>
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
