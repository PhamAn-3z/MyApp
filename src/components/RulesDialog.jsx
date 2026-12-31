import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '../constants.js';
import {
  findMatchingTransactionsForRules,
  normalizeMatchText,
} from '../statementParser.js';
import { normalizeText } from '../utils.js';

function parseRuleKey(ruleKey) {
  if (ruleKey.startsWith('acct:')) return { kind: 'acct', value: ruleKey.slice(5) };
  if (ruleKey.startsWith('name:')) return { kind: 'name', value: ruleKey.slice(5) };
  if (ruleKey.startsWith('kw:')) return { kind: 'kw', value: ruleKey.slice(3) };
  return { kind: 'kw', value: ruleKey };
}

function buildRuleKey(kind, rawValue) {
  const trimmed = String(rawValue || '').trim();
  if (!trimmed) return '';
  if (kind === 'acct') return `acct:${trimmed.replace(/\s+/g, '')}`;
  if (kind === 'name') return `name:${normalizeMatchText(trimmed)}`;
  return `kw:${normalizeMatchText(trimmed)}`;
}

export default function RulesDialog({
  open,
  rules = [],
  transactions = [],
  expenseCategories = EXPENSE_CATEGORIES,
  incomeCategories = INCOME_CATEGORIES,
  onSaveRule,
  onDeleteRule,
  onApplyRulesToExisting,
  onClose,
}) {
  const dialogRef = useRef(null);
  const valueInputRef = useRef(null);
  const titleId = useId();
  const kindId = useId();
  const valueId = useId();
  const labelId = useId();
  const typeId = useId();
  const catId = useId();
  const searchId = useId();

  // State biểu mẫu Thêm / Sửa (NẾU ... -> THÌ ...)
  const [editingKey, setEditingKey] = useState('');
  const [kind, setKind] = useState('kw'); // 'kw' | 'acct' | 'name'
  const [matchValue, setMatchValue] = useState('');
  const [label, setLabel] = useState('');
  const [txType, setTxType] = useState('expense'); // 'expense' | 'income' | 'any'
  const [category, setCategory] = useState(expenseCategories[0] || 'Khác');
  const [formError, setFormError] = useState('');
  const [applyFeedback, setApplyFeedback] = useState('');

  // State lọc danh sách (chỉ hiện khi đã có quy tắc)
  const [filterKind, setFilterKind] = useState('all'); // 'all' | 'acct' | 'kw'
  const [search, setSearch] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      resetForm();
      setSearch('');
      setFilterKind('all');
      setApplyFeedback('');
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
    if (!applyFeedback) return undefined;
    const timer = window.setTimeout(() => setApplyFeedback(''), 4000);
    return () => window.clearTimeout(timer);
  }, [applyFeedback]);

  const categoryOptions = useMemo(() => {
    const base =
      txType === 'income'
        ? incomeCategories
        : txType === 'expense'
          ? expenseCategories
          : Array.from(new Set([...expenseCategories, ...incomeCategories]));
    return category && !base.includes(category) ? [category, ...base] : base;
  }, [txType, expenseCategories, incomeCategories, category]);

  function resetForm() {
    setEditingKey('');
    setKind('kw');
    setMatchValue('');
    setLabel('');
    setTxType('expense');
    setCategory(expenseCategories[0] || 'Khác');
    setFormError('');
  }

  function handleTypeChange(nextType) {
    setTxType(nextType);
    const allowed =
      nextType === 'income'
        ? incomeCategories
        : nextType === 'expense'
          ? expenseCategories
          : Array.from(new Set([...expenseCategories, ...incomeCategories]));
    if (!allowed.includes(category)) {
      setCategory(allowed[0] || 'Khác');
    }
  }

  function handleStartEdit(rule) {
    const parsed = parseRuleKey(rule.ruleKey);
    setEditingKey(rule.ruleKey);
    setKind(parsed.kind);
    setMatchValue(parsed.value);
    setLabel(rule.label || '');
    setTxType(rule.type || 'expense');
    setCategory(rule.category || 'Khác');
    setFormError('');
    valueInputRef.current?.focus();
  }

  function handleSubmit(e) {
    e.preventDefault();
    const nextRuleKey = buildRuleKey(kind, matchValue);
    if (!nextRuleKey || nextRuleKey.endsWith(':')) {
      setFormError(
        kind === 'acct'
          ? 'Nhập số tài khoản đối ứng.'
          : kind === 'name'
            ? 'Nhập tên người/đơn vị đối ứng.'
            : 'Nhập từ khóa cần khớp.',
      );
      valueInputRef.current?.focus();
      return;
    }

    onSaveRule(
      {
        ruleKey: nextRuleKey,
        label: label.trim(),
        category,
        type: txType,
        updatedAt: Date.now(),
      },
      editingKey && editingKey !== nextRuleKey ? editingKey : '',
    );
    resetForm();
  }

  function handleNativeClose() {
    if (dialogRef.current) dialogRef.current.returnValue = '';
    onClose();
  }

  const counts = useMemo(() => {
    let acct = 0;
    let kw = 0;
    for (const r of rules) {
      if (r.ruleKey.startsWith('acct:') || r.ruleKey.startsWith('name:')) acct += 1;
      else kw += 1;
    }
    return { total: rules.length, acct, kw };
  }, [rules]);

  // Tính trực tiếp số giao dịch cũ đang ở "Khác" sẽ khớp với bộ quy tắc hiện tại
  const matchingExistingUpdates = useMemo(
    () => findMatchingTransactionsForRules(transactions, rules),
    [transactions, rules],
  );

  const filteredRules = useMemo(() => {
    const q = normalizeText(search);
    return rules.filter((r) => {
      const parsed = parseRuleKey(r.ruleKey);
      if (filterKind === 'acct' && parsed.kind === 'kw') return false;
      if (filterKind === 'kw' && parsed.kind !== 'kw') return false;
      if (!q) return true;
      return (
        normalizeText(parsed.value).includes(q) ||
        normalizeText(r.label).includes(q) ||
        normalizeText(r.category).includes(q)
      );
    });
  }, [rules, filterKind, search]);

  function handleApplyExisting() {
    if (matchingExistingUpdates.length === 0 || !onApplyRulesToExisting) return;
    const count = matchingExistingUpdates.length;
    onApplyRulesToExisting(matchingExistingUpdates);
    setApplyFeedback(`Đã phân loại ${count} giao dịch cũ.`);
  }

  return (
    <dialog
      ref={dialogRef}
      className="tx-dialog import-dialog rules-dialog"
      aria-labelledby={titleId}
      closedby="any"
      onClose={handleNativeClose}
    >
      <div className="import-header">
        <div className="dialog-head">
          <div className="import-title-wrap">
            <h1 id={titleId} className="dialog-title">
              Quy tắc phân loại
            </h1>
            <span className="history-count">{counts.total}</span>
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

        {/* Biểu mẫu trực quan 2 dòng: NẾU gặp ... -> THÌ xếp vào ... */}
        <form className="rule-editor" onSubmit={handleSubmit} noValidate>
          <div className="rule-editor-row">
            <span className="rule-step-tag is-if">NẾU</span>

            <label htmlFor={kindId} className="visually-hidden">
              Kiểu khớp
            </label>
            <select
              id={kindId}
              className="rule-field-sm"
              value={kind}
              onChange={(e) => setKind(e.target.value)}
            >
              <option value="kw">Từ khóa</option>
              <option value="acct">Số TK</option>
              <option value="name">Tên đối ứng</option>
            </select>

            <label htmlFor={valueId} className="visually-hidden">
              Giá trị khớp
            </label>
            <input
              ref={valueInputRef}
              id={valueId}
              type="text"
              className="rule-field-sm rule-field-grow"
              placeholder={
                kind === 'acct'
                  ? 'Số TK (VD: 3807205086083)'
                  : kind === 'name'
                    ? 'Tên đối ứng (VD: nguyen van a)'
                    : 'Chứa chữ (VD: familymart, grab...)'
              }
              value={matchValue}
              onChange={(e) => {
                setMatchValue(e.target.value);
                if (formError) setFormError('');
              }}
            />

            <label htmlFor={typeId} className="visually-hidden">
              Loại giao dịch
            </label>
            <select
              id={typeId}
              className="rule-field-sm"
              value={txType}
              onChange={(e) => handleTypeChange(e.target.value)}
            >
              <option value="expense">Khi Chi</option>
              <option value="income">Khi Thu</option>
              <option value="any">Chi &amp; Thu</option>
            </select>
          </div>

          <div className="rule-editor-row">
            <span className="rule-step-tag is-then">→ THÌ</span>
            <span className="rule-inline-label">Xếp vào</span>

            <label htmlFor={catId} className="visually-hidden">
              Danh mục
            </label>
            <select
              id={catId}
              className="rule-field-sm"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {categoryOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <label htmlFor={labelId} className="visually-hidden">
              Tên hiển thị (tùy chọn)
            </label>
            <input
              id={labelId}
              type="text"
              className="rule-field-sm rule-field-grow"
              placeholder="Tên ngắn (tùy chọn)"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />

            <button type="submit" className="btn-primary rule-save-btn">
              {editingKey ? 'Cập nhật' : '+ Lưu'}
            </button>
            {editingKey && (
              <button type="button" className="btn-secondary-sm" onClick={resetForm}>
                Hủy
              </button>
            )}
          </div>

          {formError && (
            <span className="field-error" role="alert">
              {formError}
            </span>
          )}
        </form>

        {/* Thanh áp dụng nhanh cho giao dịch cũ đang ở mục Khác */}
        {(matchingExistingUpdates.length > 0 || applyFeedback) && (
          <div className="rule-apply-bar" role="status" aria-live="polite">
            {applyFeedback ? (
              <span className="rule-apply-ok">✓ {applyFeedback}</span>
            ) : (
              <>
                <span className="rule-apply-text">
                  Có <strong>{matchingExistingUpdates.length}</strong> giao dịch &ldquo;Khác&rdquo; khớp quy tắc
                </span>
                <button
                  type="button"
                  className="rule-apply-btn"
                  onClick={handleApplyExisting}
                >
                  ⚡ Áp dụng ngay
                </button>
              </>
            )}
          </div>
        )}

        {/* Chỉ hiện thanh lọc & tìm kiếm khi đã có ít nhất 1 quy tắc */}
        {rules.length > 0 && (
          <div className="rules-filter-bar">
            <div className="import-tabs" role="group" aria-label="Lọc loại quy tắc">
              <button
                type="button"
                className={`import-tab ${filterKind === 'all' ? 'is-active' : ''}`}
                onClick={() => setFilterKind('all')}
              >
                Tất cả ({counts.total})
              </button>
              <button
                type="button"
                className={`import-tab ${filterKind === 'acct' ? 'is-active' : ''}`}
                onClick={() => setFilterKind('acct')}
              >
                Số TK / Tên ({counts.acct})
              </button>
              <button
                type="button"
                className={`import-tab ${filterKind === 'kw' ? 'is-active' : ''}`}
                onClick={() => setFilterKind('kw')}
              >
                Từ khóa ({counts.kw})
              </button>
            </div>

            <div className="rules-filter-right">
              <label htmlFor={searchId} className="visually-hidden">
                Tìm quy tắc
              </label>
              <input
                id={searchId}
                type="search"
                className="rule-search-input"
                placeholder="Tìm quy tắc..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>
        )}
      </div>

      {/* Danh sách Quy tắc hiển thị trực quan: Điều kiện -> Danh mục */}
      {filteredRules.length === 0 ? (
        <div className="rules-empty">
          <p className="empty-state">
            {rules.length === 0
              ? 'Chưa có quy tắc nào. Thêm ở khung trên hoặc dạy trực tiếp khi nhập sao kê.'
              : 'Không có quy tắc khớp từ khóa tìm kiếm.'}
          </p>
        </div>
      ) : (
        <ul className="import-list rules-crud-list">
          {filteredRules.map((rule) => {
            const parsed = parseRuleKey(rule.ruleKey);
            const isEditing = editingKey === rule.ruleKey;
            const kindLabel =
              parsed.kind === 'acct' ? 'Số TK' : parsed.kind === 'name' ? 'Tên' : 'Từ khóa';
            const kindClass =
              parsed.kind === 'acct' ? 'is-rule' : parsed.kind === 'name' ? 'is-self' : 'is-learn';
            const typeText =
              rule.type === 'income' ? 'Thu' : rule.type === 'expense' ? 'Chi' : 'Chi/Thu';

            return (
              <li
                key={rule.ruleKey}
                className={`rule-crud-row ${isEditing ? 'is-editing' : ''}`}
              >
                <div className="rule-crud-main">
                  <div className="rule-crud-flow">
                    <span className={`import-badge ${kindClass}`}>{kindLabel}</span>
                    <code className="rule-crud-val">{parsed.value}</code>
                    <span className="rule-type-pill">{typeText}</span>
                    <span className="rule-arrow" aria-hidden="true">
                      →
                    </span>
                    <span className="rule-cat-pill">{rule.category}</span>
                    {rule.label && <span className="rule-label-text">· {rule.label}</span>}
                  </div>
                </div>

                <div className="tx-actions">
                  <button
                    type="button"
                    className="tx-icon-btn is-edit"
                    onClick={() => handleStartEdit(rule)}
                    aria-label={`Sửa quy tắc ${parsed.value}`}
                    title="Sửa"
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
                    onClick={() => {
                      if (editingKey === rule.ruleKey) resetForm();
                      onDeleteRule(rule.ruleKey);
                    }}
                    aria-label={`Xóa quy tắc ${parsed.value}`}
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
              </li>
            );
          })}
        </ul>
      )}
    </dialog>
  );
}
