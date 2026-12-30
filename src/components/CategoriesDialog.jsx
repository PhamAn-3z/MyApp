import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  isSystemCategory,
} from '../constants.js';

export default function CategoriesDialog({
  open,
  categories = [],
  transactions = [],
  onAddCategory,
  onRenameCategory,
  onDeleteCategory,
  onRestoreDefaults,
  onClose,
}) {
  const dialogRef = useRef(null);
  const newInputRef = useRef(null);
  const renameInputRef = useRef(null);
  const titleId = useId();
  const newInputId = useId();

  const [activeType, setActiveType] = useState('expense'); // 'expense' | 'income'
  const [newName, setNewName] = useState('');
  const [addError, setAddError] = useState('');

  // State đổi tên tại chỗ & xác nhận xóa tại chỗ
  const [renamingName, setRenamingName] = useState('');
  const [renameDraft, setRenameDraft] = useState('');
  const [renameError, setRenameError] = useState('');
  const [confirmDeleteName, setConfirmDeleteName] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      setNewName('');
      setAddError('');
      setRenamingName('');
      setRenameDraft('');
      setRenameError('');
      setConfirmDeleteName('');
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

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

  useEffect(() => {
    if (renamingName) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renamingName]);

  const expenseList = useMemo(
    () => categories.filter((c) => c.type === 'expense'),
    [categories],
  );
  const incomeList = useMemo(
    () => categories.filter((c) => c.type === 'income'),
    [categories],
  );
  const activeList = activeType === 'expense' ? expenseList : incomeList;

  // Đếm số giao dịch đang sử dụng từng danh mục (theo cặp type::name)
  const txCountByKey = useMemo(() => {
    const map = new Map();
    for (const tx of transactions) {
      const key = `${tx.type}::${tx.category}`;
      map.set(key, (map.get(key) || 0) + 1);
    }
    return map;
  }, [transactions]);

  const hasMissingDefaults = useMemo(() => {
    const existingPairs = new Set(categories.map((c) => `${c.type}::${c.name.toLowerCase()}`));
    const expMissing = EXPENSE_CATEGORIES.some(
      (name) => !existingPairs.has(`expense::${name.toLowerCase()}`),
    );
    const incMissing = INCOME_CATEGORIES.some(
      (name) => !existingPairs.has(`income::${name.toLowerCase()}`),
    );
    return expMissing || incMissing;
  }, [categories]);

  function handleSwitchType(nextType) {
    setActiveType(nextType);
    setNewName('');
    setAddError('');
    setRenamingName('');
    setRenameDraft('');
    setRenameError('');
    setConfirmDeleteName('');
  }

  function handleAddSubmit(e) {
    e.preventDefault();
    const cleaned = newName.trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!cleaned) {
      setAddError('Nhập tên danh mục.');
      newInputRef.current?.focus();
      return;
    }
    const exists = activeList.some((c) => c.name.toLowerCase() === cleaned.toLowerCase());
    if (exists) {
      setAddError('Danh mục này đã có.');
      newInputRef.current?.focus();
      return;
    }

    onAddCategory(activeType, cleaned);
    setNewName('');
    setAddError('');
    newInputRef.current?.focus();
  }

  function startRename(catName) {
    setConfirmDeleteName('');
    setRenamingName(catName);
    setRenameDraft(catName);
    setRenameError('');
  }

  function cancelRename() {
    setRenamingName('');
    setRenameDraft('');
    setRenameError('');
  }

  function submitRename(oldName) {
    const cleaned = renameDraft.trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!cleaned) {
      setRenameError('Tên không được để trống.');
      renameInputRef.current?.focus();
      return;
    }
    if (cleaned === oldName) {
      cancelRename();
      return;
    }
    if (isSystemCategory(cleaned)) {
      setRenameError('Trùng tên danh mục hệ thống.');
      renameInputRef.current?.focus();
      return;
    }
    const exists = activeList.some(
      (c) => c.name !== oldName && c.name.toLowerCase() === cleaned.toLowerCase(),
    );
    if (exists) {
      setRenameError('Tên này đã tồn tại.');
      renameInputRef.current?.focus();
      return;
    }

    onRenameCategory(activeType, oldName, cleaned);
    cancelRename();
  }

  function handleDeleteClick(catName, txCount) {
    cancelRename();
    if (txCount > 0) {
      setConfirmDeleteName(catName);
      return;
    }
    onDeleteCategory(activeType, catName);
  }

  function handleNativeClose() {
    if (dialogRef.current) dialogRef.current.returnValue = '';
    onClose();
  }

  return (
    <dialog
      ref={dialogRef}
      className="tx-dialog cat-dialog"
      aria-labelledby={titleId}
      closedby="any"
      onClose={handleNativeClose}
    >
      <div className="dialog-head">
        <div className="history-title-group">
          <h1 id={titleId} className="dialog-title">
            Danh mục
          </h1>
          <span className="history-count">{categories.length}</span>
        </div>
        <button
          type="button"
          className="dialog-close-btn"
          onClick={() => dialogRef.current?.close()}
          aria-label="Đóng"
        >
          ✕
        </button>
      </div>

      {/* Chuyển nhanh Chi / Thu */}
      <div className="cat-type-tabs" role="tablist" aria-label="Loại danh mục">
        <button
          type="button"
          role="tab"
          aria-selected={activeType === 'expense'}
          className={`filter-pill ${activeType === 'expense' ? 'is-active-expense' : ''}`}
          onClick={() => handleSwitchType('expense')}
        >
          Chi tiền ({expenseList.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeType === 'income'}
          className={`filter-pill ${activeType === 'income' ? 'is-active-income' : ''}`}
          onClick={() => handleSwitchType('income')}
        >
          Thu tiền ({incomeList.length})
        </button>
      </div>

      {/* Form thêm danh mục 1 dòng */}
      <form className="cat-add-form" onSubmit={handleAddSubmit} noValidate>
        <label htmlFor={newInputId} className="visually-hidden">
          Tên danh mục mới
        </label>
        <input
          ref={newInputRef}
          id={newInputId}
          type="text"
          className="cat-add-input"
          maxLength={40}
          autoComplete="off"
          placeholder={
            activeType === 'expense' ? 'Thêm danh mục chi (VD: Cà phê, Sức khỏe)...' : 'Thêm danh mục thu (VD: Cổ tức, Hoàn tiền)...'
          }
          value={newName}
          onChange={(e) => {
            setNewName(e.target.value);
            if (addError) setAddError('');
          }}
        />
        <button type="submit" className="btn-primary cat-add-btn">
          + Thêm
        </button>
      </form>
      {addError && (
        <span className="field-error cat-form-error" role="alert">
          {addError}
        </span>
      )}

      {/* Danh sách danh mục */}
      <div className="cat-list-scroll">
        <ul className="cat-list">
          {activeList.map((cat) => {
            const isSystem = isSystemCategory(cat.name);
            const txCount = txCountByKey.get(`${cat.type}::${cat.name}`) || 0;
            const isRenaming = renamingName === cat.name;
            const isConfirmingDelete = confirmDeleteName === cat.name;

            return (
              <li key={cat.id} className="cat-row">
                {isRenaming ? (
                  <div className="cat-rename-wrap">
                    <div className="cat-rename-row">
                      <input
                        ref={renameInputRef}
                        type="text"
                        className="cat-rename-input"
                        maxLength={40}
                        aria-label={`Đổi tên ${cat.name}`}
                        value={renameDraft}
                        onChange={(e) => {
                          setRenameDraft(e.target.value);
                          if (renameError) setRenameError('');
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            submitRename(cat.name);
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            e.stopPropagation();
                            cancelRename();
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="btn-primary cat-inline-save"
                        onClick={() => submitRename(cat.name)}
                      >
                        Lưu
                      </button>
                      <button
                        type="button"
                        className="btn-secondary-sm"
                        onClick={cancelRename}
                      >
                        Hủy
                      </button>
                    </div>
                    {renameError && (
                      <span className="field-error" role="alert">
                        {renameError}
                      </span>
                    )}
                  </div>
                ) : isConfirmingDelete ? (
                  <div className="cat-confirm-row">
                    <span className="cat-confirm-text">
                      Xóa <strong>{cat.name}</strong>? ({txCount} GD về Khác)
                    </span>
                    <div className="cat-confirm-actions">
                      <button
                        type="button"
                        className="btn-danger-sm"
                        onClick={() => {
                          onDeleteCategory(activeType, cat.name);
                          setConfirmDeleteName('');
                        }}
                      >
                        Xóa
                      </button>
                      <button
                        type="button"
                        className="btn-secondary-sm"
                        onClick={() => setConfirmDeleteName('')}
                      >
                        Hủy
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="cat-row-main">
                      <span className="cat-row-name">{cat.name}</span>
                      {txCount > 0 && <span className="cat-row-count">{txCount} GD</span>}
                      {isSystem && <span className="cat-sys-badge">Hệ thống</span>}
                    </div>

                    {!isSystem && (
                      <div className="tx-actions">
                        <button
                          type="button"
                          className="tx-icon-btn is-edit"
                          onClick={() => startRename(cat.name)}
                          aria-label={`Đổi tên ${cat.name}`}
                          title="Đổi tên"
                        >
                          <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                            <path
                              d="M13.5 3.5l3 3L7 16H4v-3l9.5-9.5z"
                              stroke="currentColor"
                              strokeWidth="1.6"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </button>
                        <button
                          type="button"
                          className="tx-icon-btn is-delete"
                          onClick={() => handleDeleteClick(cat.name, txCount)}
                          aria-label={`Xóa ${cat.name}`}
                          title="Xóa"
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
                      </div>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <div className="cat-dialog-footer">
        {hasMissingDefaults && (
          <button type="button" className="btn-link-reset" onClick={onRestoreDefaults}>
            + Khôi phục danh mục mặc định
          </button>
        )}
        <button
          type="button"
          className="btn-secondary-sm cat-close-footer"
          onClick={() => dialogRef.current?.close()}
        >
          Đóng
        </button>
      </div>
    </dialog>
  );
}
