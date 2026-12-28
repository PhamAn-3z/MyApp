import { useEffect, useMemo, useRef, useState } from 'react';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, STORAGE_KEY } from './constants.js';
import { formatDateVN, formatVND, getCurrentMonth, getTodayISO } from './utils.js';

// Đọc dữ liệu đã lưu từ localStorage (nếu lỗi hoặc chưa có thì trả về mảng rỗng)
function loadTransactions() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export default function App() {
  // State lưu toàn bộ danh sách giao dịch
  const [transactions, setTransactions] = useState(loadTransactions);

  // Tháng đang xem (mặc định là tháng hiện tại, VD: "2026-12")
  const [selectedMonth, setSelectedMonth] = useState(getCurrentMonth);

  // State cho biểu mẫu thêm giao dịch mới
  const [type, setType] = useState('expense');
  const [amountText, setAmountText] = useState('');
  const [category, setCategory] = useState(EXPENSE_CATEGORIES[0]);
  const [date, setDate] = useState(getTodayISO);
  const [note, setNote] = useState('');
  const [amountError, setAmountError] = useState('');

  const amountInputRef = useRef(null);

  // Tự động lưu vào localStorage mỗi khi danh sách transactions thay đổi
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(transactions));
    } catch {
      // Bỏ qua nếu trình duyệt chặn lưu trữ
    }
  }, [transactions]);

  // Danh sách danh mục thay đổi theo loại Thu / Chi
  const categories = type === 'expense' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES;

  function handleTypeChange(nextType) {
    setType(nextType);
    const nextList = nextType === 'expense' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES;
    setCategory(nextList[0]);
  }

  function handleAmountChange(e) {
    // Chỉ giữ lại chữ số để nhập tiền nhanh trên cả điện thoại & máy tính
    const digitsOnly = e.target.value.replace(/\D/g, '');
    setAmountText(digitsOnly);
    if (amountError) setAmountError('');
  }

  function handleSubmit(e) {
    e.preventDefault();
    const numericAmount = Number(amountText);

    if (!numericAmount || numericAmount <= 0) {
      setAmountError('Vui lòng nhập số tiền lớn hơn 0.');
      amountInputRef.current?.focus();
      return;
    }

    const newItem = {
      id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
      type,
      amount: numericAmount,
      category,
      date,
      note: note.trim(),
    };

    // Thêm giao dịch mới lên đầu danh sách (không sửa mảng cũ mà tạo mảng mới)
    setTransactions((prev) => [newItem, ...prev]);

    // Chuyển tháng đang xem sang tháng của giao dịch vừa nhập
    setSelectedMonth(date.slice(0, 7));

    // Đặt lại các ô nhập để sẵn sàng nhập khoản tiếp theo
    setAmountText('');
    setNote('');
    setAmountError('');
  }

  function handleDelete(id) {
    setTransactions((prev) => prev.filter((item) => item.id !== id));
  }

  // Lọc giao dịch thuộc tháng đang chọn (useMemo giúp chỉ tính lại khi dữ liệu đổi)
  const monthlyTransactions = useMemo(() => {
    return transactions
      .filter((item) => item.date.startsWith(selectedMonth))
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [transactions, selectedMonth]);

  // Tính tổng thu, tổng chi, còn lại và thống kê chi tiêu theo danh mục
  const summary = useMemo(() => {
    let income = 0;
    let expense = 0;
    const expenseByCategory = {};

    for (const item of monthlyTransactions) {
      if (item.type === 'income') {
        income += item.amount;
      } else {
        expense += item.amount;
        expenseByCategory[item.category] = (expenseByCategory[item.category] || 0) + item.amount;
      }
    }

    const breakdown = Object.entries(expenseByCategory)
      .map(([name, total]) => ({
        name,
        total,
        percent: expense > 0 ? Math.round((total / expense) * 100) : 0,
      }))
      .sort((a, b) => b.total - a.total);

    return {
      income,
      expense,
      balance: income - expense,
      breakdown,
    };
  }, [monthlyTransactions]);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div>
          <h1 className="app-title">MyApp</h1>
          <p className="app-subtitle">Dòng tiền & Chi tiêu cá nhân</p>
        </div>

        <search className="month-filter">
          <label htmlFor="month-select" className="visually-hidden">
            Chọn tháng xem thống kê
          </label>
          <input
            id="month-select"
            type="month"
            name="month"
            value={selectedMonth}
            onChange={(e) => e.target.value && setSelectedMonth(e.target.value)}
          />
        </search>
      </header>

      <main className="main-grid">
        {/* Khối 1: Tổng quan dòng tiền */}
        <section className="summary-section" aria-label="Tổng quan dòng tiền">
          <div className="summary-card card-income">
            <span className="summary-label">Tổng thu</span>
            <strong className="summary-value">{formatVND(summary.income)}</strong>
          </div>
          <div className="summary-card card-expense">
            <span className="summary-label">Tổng chi</span>
            <strong className="summary-value">{formatVND(summary.expense)}</strong>
          </div>
          <div className="summary-card card-balance">
            <span className="summary-label">Còn lại</span>
            <strong
              className={`summary-value ${summary.balance < 0 ? 'is-negative' : ''}`}
            >
              {formatVND(summary.balance)}
            </strong>
          </div>
        </section>

        {/* Khối 2: Biểu mẫu thêm giao dịch */}
        <section className="panel" aria-labelledby="add-heading">
          <h2 id="add-heading" className="panel-title">
            Ghi thu / chi mới
          </h2>

          <form onSubmit={handleSubmit} noValidate>
            <fieldset className="type-toggle">
              <legend className="visually-hidden">Loại giao dịch</legend>
              <label className={`toggle-option ${type === 'expense' ? 'is-active-expense' : ''}`}>
                <input
                  type="radio"
                  name="type"
                  value="expense"
                  checked={type === 'expense'}
                  onChange={() => handleTypeChange('expense')}
                />
                Chi tiền
              </label>
              <label className={`toggle-option ${type === 'income' ? 'is-active-income' : ''}`}>
                <input
                  type="radio"
                  name="type"
                  value="income"
                  checked={type === 'income'}
                  onChange={() => handleTypeChange('income')}
                />
                Thu tiền
              </label>
            </fieldset>

            <div className="field">
              <label htmlFor="amount">
                Số tiền (VNĐ) <span aria-hidden="true">*</span>
              </label>
              <input
                ref={amountInputRef}
                id="amount"
                name="amount"
                type="text"
                inputMode="numeric"
                enterKeyHint="next"
                autoComplete="off"
                placeholder="VD: 50000"
                value={amountText ? Number(amountText).toLocaleString('vi-VN') : ''}
                onChange={handleAmountChange}
                aria-invalid={amountError ? 'true' : undefined}
                aria-describedby={amountError ? 'amount-error' : undefined}
                required
              />
              {amountError && (
                <span id="amount-error" className="field-error" role="alert" aria-live="polite">
                  {amountError}
                </span>
              )}
            </div>

            <div className="field-row">
              <div className="field">
                <label htmlFor="category">Danh mục</label>
                <select
                  id="category"
                  name="category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                >
                  {categories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="date">Ngày</label>
                <input
                  id="date"
                  name="date"
                  type="date"
                  value={date}
                  onChange={(e) => e.target.value && setDate(e.target.value)}
                />
              </div>
            </div>

            <div className="field">
              <label htmlFor="note">Ghi chú (không bắt buộc)</label>
              <input
                id="note"
                name="note"
                type="text"
                enterKeyHint="done"
                placeholder="VD: Ăn sáng, đổ xăng..."
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>

            <button type="submit" className="btn-primary">
              + Lưu giao dịch
            </button>
          </form>
        </section>

        {/* Khối 3: Thống kê chi tiêu theo danh mục */}
        <section className="panel" aria-labelledby="breakdown-heading">
          <h2 id="breakdown-heading" className="panel-title">
            Chi tiêu theo danh mục
          </h2>

          {summary.breakdown.length === 0 ? (
            <p className="empty-state">Chưa có khoản chi nào trong tháng này.</p>
          ) : (
            <ul className="breakdown-list">
              {summary.breakdown.map((item) => (
                <li key={item.name} className="breakdown-item">
                  <div className="breakdown-head">
                    <span>{item.name}</span>
                    <span>
                      <strong>{formatVND(item.total)}</strong> ({item.percent}%)
                    </span>
                  </div>
                  <div className="progress-track" aria-hidden="true">
                    <div className="progress-fill" style={{ width: `${item.percent}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Khối 4: Lịch sử giao dịch trong tháng */}
        <section className="panel panel-wide" aria-labelledby="history-heading">
          <h2 id="history-heading" className="panel-title">
            Lịch sử tháng {selectedMonth.split('-').reverse().join('/')} ({monthlyTransactions.length})
          </h2>

          {monthlyTransactions.length === 0 ? (
            <p className="empty-state">
              Chưa có giao dịch nào. Hãy thêm khoản thu hoặc chi đầu tiên của bạn nhé!
            </p>
          ) : (
            <ul className="tx-list">
              {monthlyTransactions.map((item) => (
                <li key={item.id} className="tx-item">
                  <div className="tx-info">
                    <div className="tx-title-row">
                      <span className="tx-category">{item.category}</span>
                      <span className="tx-date">{formatDateVN(item.date)}</span>
                    </div>
                    {item.note && <p className="tx-note">{item.note}</p>}
                  </div>

                  <div className="tx-right">
                    <span className={`tx-amount ${item.type === 'income' ? 'is-income' : 'is-expense'}`}>
                      {item.type === 'income' ? '+' : '−'}
                      {formatVND(item.amount)}
                    </span>
                    <button
                      type="button"
                      className="btn-delete"
                      onClick={() => handleDelete(item.id)}
                      aria-label={`Xóa giao dịch ${item.category} ${formatVND(item.amount)}`}
                    >
                      Xóa
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}
