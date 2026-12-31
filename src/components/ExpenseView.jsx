import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { parseQuickInput } from '../../shared/quickParser.js';
import {
  compressImageToBase64,
  createCloudTransactions,
  deleteCloudTransaction,
  fetchCloudTransactions,
  loadSavedPin,
  savePin,
  submitQuickCloud,
  updateCloudTransaction,
} from '../api.js';
import { STORAGE_KEY } from '../constants.js';
import { parseBankStatementXlsx } from '../statementParser.js';
import {
  formatDateVN,
  formatDayGroupLabel,
  formatVND,
  getCurrentMonth,
  getExpenseTier,
  getTimeHHMM,
  getTodayISO,
  groupItemsBy,
  normalizeText,
} from '../utils.js';
import EditTransactionDialog from './EditTransactionDialog.jsx';
import ExpenseChart from './ExpenseChart.jsx';
import ImportStatementDialog from './ImportStatementDialog.jsx';
import SyncDialog from './SyncDialog.jsx';

const UNDO_TOAST_MS = 6000;

function loadTransactions() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function insertAt(list, index, item) {
  const safeIndex = Math.max(0, Math.min(index, list.length));
  if (typeof list.toSpliced === 'function') {
    return list.toSpliced(safeIndex, 0, item);
  }
  const copy = list.slice();
  copy.splice(safeIndex, 0, item);
  return copy;
}

export default function ExpenseView({ autoFocusQuick = false }) {
  const [transactions, setTransactions] = useState(loadTransactions);
  const [selectedMonth, setSelectedMonth] = useState(getCurrentMonth);

  // Thanh nhập nhanh 1 dòng (+ Excel + ảnh hóa đơn)
  const [quickText, setQuickText] = useState('');
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickFeedback, setQuickFeedback] = useState(null); // { kind: 'ok' | 'err', text }

  // Đồng bộ Cloudflare D1
  const [syncPin, setSyncPin] = useState(loadSavedPin);
  const [syncStatus, setSyncStatus] = useState(() => (loadSavedPin() ? 'syncing' : 'offline'));
  const [syncError, setSyncError] = useState('');
  const [syncDialogOpen, setSyncDialogOpen] = useState(false);
  const [unsyncedLocalCount, setUnsyncedLocalCount] = useState(0);

  // Tìm kiếm ghi chú trong lịch sử tháng
  const [searchQuery, setSearchQuery] = useState('');

  // Modal thêm/sửa, nhập sao kê & hoàn tác xóa
  const [txDialogOpen, setTxDialogOpen] = useState(false);
  const [editingTx, setEditingTx] = useState(null);
  const [importPreview, setImportPreview] = useState(null); // { bankName, skippedIncomeCount, items }
  const [importSaving, setImportSaving] = useState(false);
  const [lastDeleted, setLastDeleted] = useState(null);
  const [toastOpen, setToastOpen] = useState(false);
  const [toastPaused, setToastPaused] = useState(false);
  const [liveMessage, setLiveMessage] = useState('');

  const quickInputRef = useRef(null);
  const imageInputRef = useRef(null);
  const statementInputRef = useRef(null);
  const toastRef = useRef(null);
  const historyHeadingRef = useRef(null);
  const transactionsRef = useRef(transactions);

  useEffect(() => {
    if (autoFocusQuick) {
      quickInputRef.current?.focus();
    }
  }, [autoFocusQuick]);

  const toastId = useId();
  const quickInputId = useId();
  const searchInputId = useId();

  useEffect(() => {
    transactionsRef.current = transactions;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(transactions));
    } catch {
      // Bỏ qua nếu trình duyệt chặn lưu trữ
    }
  }, [transactions]);

  const announce = useCallback((message, { hasActions = false } = {}) => {
    const text = hasActions ? `${message}. Có thao tác hoàn tác.` : message;
    if (typeof document.ariaNotify === 'function') {
      document.ariaNotify(text);
    } else {
      setLiveMessage('');
      requestAnimationFrame(() => setLiveMessage(text));
    }
  }, []);

  // Tải danh sách từ Cloudflare D1
  const syncFromCloud = useCallback(async (pinToUse, { silent = false } = {}) => {
    if (!pinToUse) {
      setSyncStatus('offline');
      return false;
    }

    if (!silent) setSyncStatus('syncing');
    setSyncError('');

    try {
      const res = await fetchCloudTransactions(pinToUse);
      const cloudItems = Array.isArray(res.transactions) ? res.transactions : [];
      const currentLocal = transactionsRef.current;

      if (cloudItems.length === 0 && currentLocal.length > 0) {
        setUnsyncedLocalCount(currentLocal.length);
      } else {
        const cloudIds = new Set(cloudItems.map((it) => it.id));
        const onlyLocal = currentLocal.filter((it) => !cloudIds.has(it.id));
        setUnsyncedLocalCount(onlyLocal.length);
        setTransactions(cloudItems);
      }

      setSyncStatus('connected');
      return true;
    } catch (err) {
      setSyncStatus('error');
      setSyncError(err.message || 'Không thể kết nối Cloud.');
      return false;
    }
  }, []);

  useEffect(() => {
    if (syncPin) {
      syncFromCloud(syncPin);
    }
  }, [syncPin, syncFromCloud]);

  useEffect(() => {
    if (!syncPin || syncStatus !== 'connected') return undefined;

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncFromCloud(syncPin, { silent: true });
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [syncPin, syncStatus, syncFromCloud]);

  // Đồng bộ mở/đóng Popover API cho Undo Toast
  useEffect(() => {
    const el = toastRef.current;
    if (!el || typeof el.showPopover !== 'function') return;

    try {
      if (toastOpen && lastDeleted && !txDialogOpen && !syncDialogOpen && !importPreview) {
        if (!el.matches(':popover-open')) {
          el.showPopover();
        }
      } else if (el.matches(':popover-open')) {
        el.hidePopover();
      }
    } catch {
      // Bỏ qua nếu trạng thái popover đang chuyển tiếp
    }
  }, [toastOpen, lastDeleted, txDialogOpen, syncDialogOpen, importPreview]);

  useEffect(() => {
    const el = toastRef.current;
    if (!el) return;

    const onToggle = (e) => {
      if (e.newState === 'closed') {
        setToastOpen(false);
        setToastPaused(false);
      }
    };
    el.addEventListener('toggle', onToggle);
    return () => el.removeEventListener('toggle', onToggle);
  }, []);

  useEffect(() => {
    if (!toastOpen || !lastDeleted || toastPaused || txDialogOpen || syncDialogOpen || importPreview) {
      return undefined;
    }

    const timer = window.setTimeout(() => {
      const el = toastRef.current;
      if (el && el.contains(document.activeElement)) return;
      setToastOpen(false);
    }, UNDO_TOAST_MS);

    return () => window.clearTimeout(timer);
  }, [toastOpen, lastDeleted, toastPaused, txDialogOpen, syncDialogOpen, importPreview]);

  useEffect(() => {
    if (!quickFeedback) return undefined;
    const timer = window.setTimeout(() => setQuickFeedback(null), 4000);
    return () => window.clearTimeout(timer);
  }, [quickFeedback]);

  const quickPreview = useMemo(() => {
    if (!quickText.trim()) return null;
    return parseQuickInput(quickText, getTodayISO());
  }, [quickText]);

  function handleConnectCloud(nextPin) {
    savePin(nextPin);
    setSyncPin(nextPin);
    syncFromCloud(nextPin);
  }

  function handleDisconnectCloud() {
    savePin('');
    setSyncPin('');
    setSyncStatus('offline');
    setSyncError('');
    setUnsyncedLocalCount(0);
  }

  async function handleUploadLocalToCloud() {
    if (!syncPin || transactions.length === 0) return;
    setSyncStatus('syncing');
    setSyncError('');
    try {
      await createCloudTransactions(syncPin, transactions);
      setUnsyncedLocalCount(0);
      await syncFromCloud(syncPin);
      announce('Đã đẩy dữ liệu lên Cloud');
    } catch (err) {
      setSyncStatus('error');
      setSyncError(err.message || 'Đẩy dữ liệu thất bại.');
    }
  }

  async function handleQuickSubmit(e) {
    e.preventDefault();
    const raw = quickText.trim();
    if (!raw || quickBusy) return;

    const today = getTodayISO();
    const parsed = parseQuickInput(raw, today);

    // Nhánh 1: JS thuần tách được 1 khoản chi -> lưu ngay 0ms, 0 token AI
    if (parsed.ok) {
      const newItem = {
        id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
        ...parsed.item,
        type: 'expense',
        category: 'Khác',
        createdAt: Date.now(),
      };

      setTransactions((prev) => [newItem, ...prev]);
      setSelectedMonth(newItem.date.slice(0, 7));
      setQuickText('');
      const noteSuffix = newItem.note ? ` · ${newItem.note}` : '';
      setQuickFeedback({
        kind: 'ok',
        text: `Đã lưu: ${formatVND(newItem.amount)}${noteSuffix}`,
      });

      if (syncPin && syncStatus === 'connected') {
        createCloudTransactions(syncPin, [newItem]).catch((err) => {
          setSyncStatus('error');
          setSyncError(err.message);
        });
      }
      return;
    }

    // Nhánh 2: Câu nhiều món hoặc viết số bằng chữ -> gửi Worker gọi Gemini AI
    if (!syncPin || syncStatus !== 'connected') {
      setQuickFeedback({
        kind: 'err',
        text: 'Kết nối Cloud để dùng AI tách nhiều món.',
      });
      setSyncDialogOpen(true);
      return;
    }

    setQuickBusy(true);
    setQuickFeedback(null);
    try {
      const res = await submitQuickCloud(syncPin, { text: raw, today });
      const added = Array.isArray(res.items) ? res.items : [];
      if (added.length > 0) {
        setTransactions((prev) => [...added, ...prev]);
        setSelectedMonth(added[0].date.slice(0, 7));
        setQuickText('');
        setQuickFeedback({
          kind: 'ok',
          text: `${res.mode === 'ai' ? '✨ ' : ''}${res.message || `Đã lưu ${added.length} khoản`}`,
        });
      }
    } catch (err) {
      setQuickFeedback({ kind: 'err', text: err.message });
    } finally {
      setQuickBusy(false);
    }
  }

  async function handleStatementFilePick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setQuickFeedback(null);
    try {
      const buffer = await file.arrayBuffer();
      const parsed = await parseBankStatementXlsx(buffer, transactionsRef.current);
      setToastOpen(false);
      setImportPreview(parsed);
    } catch (err) {
      setQuickFeedback({ kind: 'err', text: err.message || 'Không đọc được file Excel sao kê.' });
    }
  }

  async function handleConfirmImport(chosenItems) {
    if (!chosenItems.length || importSaving) return;
    setImportSaving(true);
    try {
      const existingIds = new Set(transactionsRef.current.map((tx) => tx.id));
      const freshItems = chosenItems.filter((it) => !existingIds.has(it.id));

      if (freshItems.length > 0) {
        setTransactions((prev) => [...freshItems, ...prev]);
        const newestDate = freshItems.reduce(
          (max, it) => (it.date > max ? it.date : max),
          freshItems[0].date,
        );
        setSelectedMonth(newestDate.slice(0, 7));

        if (syncPin && syncStatus === 'connected') {
          await createCloudTransactions(syncPin, freshItems);
        }
      }

      const bankLabel = importPreview?.bankName || 'Excel';
      setImportPreview(null);
      setQuickFeedback({
        kind: 'ok',
        text: `Đã nhập ${freshItems.length} khoản chi từ ${bankLabel}.`,
      });
      announce(`Đã nhập ${freshItems.length} khoản chi từ sao kê`);
    } catch (err) {
      setSyncStatus('error');
      setSyncError(err.message || 'Lỗi đẩy sao kê lên Cloud.');
      setQuickFeedback({
        kind: 'err',
        text: `Đã lưu trên máy, nhưng đồng bộ Cloud lỗi: ${err.message}`,
      });
      setImportPreview(null);
    } finally {
      setImportSaving(false);
    }
  }

  async function handleReceiptImagePick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!syncPin || syncStatus !== 'connected') {
      setQuickFeedback({
        kind: 'err',
        text: 'Kết nối Cloud để dùng AI đọc hóa đơn.',
      });
      setSyncDialogOpen(true);
      return;
    }

    setQuickBusy(true);
    setQuickFeedback(null);
    try {
      const { imageBase64, mimeType } = await compressImageToBase64(file);
      const res = await submitQuickCloud(syncPin, {
        text: quickText.trim(),
        imageBase64,
        mimeType,
        today: getTodayISO(),
      });
      const added = Array.isArray(res.items) ? res.items : [];
      if (added.length > 0) {
        setTransactions((prev) => [...added, ...prev]);
        setSelectedMonth(added[0].date.slice(0, 7));
        setQuickText('');
        setQuickFeedback({
          kind: 'ok',
          text: `✨ ${res.message || `Đã tách ${added.length} khoản từ ảnh`}`,
        });
      }
    } catch (err) {
      setQuickFeedback({ kind: 'err', text: err.message });
    } finally {
      setQuickBusy(false);
    }
  }

  function handleDelete(item) {
    const removedIndex = transactions.findIndex((tx) => tx.id === item.id);
    if (removedIndex === -1) return;

    setTransactions((prev) => prev.filter((tx) => tx.id !== item.id));
    setLastDeleted({ item, index: removedIndex });
    setToastPaused(false);
    setToastOpen(true);
    announce(`Đã xóa khoản chi ${formatVND(item.amount)}`, { hasActions: true });

    if (syncPin && syncStatus === 'connected') {
      deleteCloudTransaction(syncPin, item.id).catch((err) => {
        setSyncStatus('error');
        setSyncError(err.message);
      });
    }
  }

  function handleUndoDelete() {
    if (!lastDeleted) return;
    const { item, index } = lastDeleted;

    setTransactions((prev) => {
      if (prev.some((tx) => tx.id === item.id)) return prev;
      return insertAt(prev, index, item);
    });
    setSelectedMonth(item.date.slice(0, 7));
    setLastDeleted(null);
    setToastOpen(false);
    setToastPaused(false);
    announce(`Đã khôi phục khoản chi ${formatVND(item.amount)}`);

    if (syncPin && syncStatus === 'connected') {
      createCloudTransactions(syncPin, [item]).catch((err) => {
        setSyncStatus('error');
        setSyncError(err.message);
      });
    }
  }

  function handleCloseToast() {
    const wasFocusedInside = toastRef.current?.contains(document.activeElement);
    setToastOpen(false);
    setToastPaused(false);
    if (wasFocusedInside) {
      historyHeadingRef.current?.focus();
    }
  }

  function handleOpenCreate() {
    setToastOpen(false);
    setEditingTx(null);
    setTxDialogOpen(true);
  }

  function handleOpenEdit(item) {
    setToastOpen(false);
    setEditingTx(item);
    setTxDialogOpen(true);
  }

  function handleCloseTxDialog() {
    setTxDialogOpen(false);
    setEditingTx(null);
  }

  function handleSaveTransaction(savedTx, { isNew = false } = {}) {
    if (isNew) {
      setTransactions((prev) => [savedTx, ...prev]);
      setSelectedMonth(savedTx.date.slice(0, 7));
      setTxDialogOpen(false);
      setEditingTx(null);
      const noteSuffix = savedTx.note ? ` · ${savedTx.note}` : '';
      setQuickFeedback({
        kind: 'ok',
        text: `Đã lưu: ${formatVND(savedTx.amount)}${noteSuffix}`,
      });
      announce(`Đã lưu khoản chi ${formatVND(savedTx.amount)}`);

      if (syncPin && syncStatus === 'connected') {
        createCloudTransactions(syncPin, [savedTx]).catch((err) => {
          setSyncStatus('error');
          setSyncError(err.message);
        });
      }
      return;
    }

    setTransactions((prev) => prev.map((tx) => (tx.id === savedTx.id ? savedTx : tx)));
    setSelectedMonth(savedTx.date.slice(0, 7));
    setTxDialogOpen(false);
    setEditingTx(null);
    announce(`Đã lưu thay đổi ${formatVND(savedTx.amount)}`);

    if (syncPin && syncStatus === 'connected') {
      updateCloudTransaction(syncPin, savedTx).catch((err) => {
        setSyncStatus('error');
        setSyncError(err.message);
      });
    }
  }

  // Chỉ lấy các khoản CHI TIÊU (bỏ qua khoản thu cũ nếu có trên Cloud D1, không xóa dữ liệu DB)
  const expenses = useMemo(
    () => transactions.filter((item) => item.type !== 'income'),
    [transactions],
  );

  const monthlyExpenses = useMemo(() => {
    const inMonth = expenses.filter((item) => item.date?.startsWith(selectedMonth));
    const cmp = (a, b) =>
      b.date.localeCompare(a.date) || (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0);
    return typeof inMonth.toSorted === 'function'
      ? inMonth.toSorted(cmp)
      : inMonth.slice().sort(cmp);
  }, [expenses, selectedMonth]);

  // Thống kê tập trung vào "mỗi ngày đã tiêu bao nhiêu"
  const dailySummary = useMemo(() => {
    const todayISO = getTodayISO();
    const currentMonth = getCurrentMonth();
    const isCurrentMonth = selectedMonth === currentMonth;

    let todayTotal = 0;
    for (const item of expenses) {
      if (item.date === todayISO) todayTotal += item.amount;
    }

    let monthTotal = 0;
    const byDay = Object.create(null);
    for (const item of monthlyExpenses) {
      monthTotal += item.amount;
      byDay[item.date] = (byDay[item.date] || 0) + item.amount;
    }

    let peakDate = '';
    let peakTotal = 0;
    for (const [d, total] of Object.entries(byDay)) {
      if (total > peakTotal) {
        peakTotal = total;
        peakDate = d;
      }
    }

    const [selY, selM] = selectedMonth.split('-').map(Number);
    const totalDaysInMonth = new Date(selY, selM, 0).getDate();
    let divisorDays = totalDaysInMonth;
    if (isCurrentMonth) {
      divisorDays = Math.max(1, Number(todayISO.slice(8, 10)));
    } else if (selectedMonth > currentMonth) {
      divisorDays = Math.max(1, Object.keys(byDay).length);
    }

    return {
      isCurrentMonth,
      todayTotal,
      monthTotal,
      dailyAvg: monthTotal > 0 ? Math.round(monthTotal / divisorDays) : 0,
      peakDate,
      peakTotal,
    };
  }, [expenses, monthlyExpenses, selectedMonth]);

  const isSearching = searchQuery.trim() !== '';

  const filteredExpenses = useMemo(() => {
    if (!isSearching) return monthlyExpenses;
    const query = normalizeText(searchQuery);
    const digitsQuery = searchQuery.replace(/\D/g, '');

    return monthlyExpenses.filter((item) => {
      const matchText = normalizeText(item.note).includes(query);
      const matchAmount = digitsQuery ? String(item.amount).includes(digitsQuery) : false;
      return matchText || matchAmount;
    });
  }, [monthlyExpenses, searchQuery, isSearching]);

  // Gom lịch sử theo ngày và tính tổng chi từng ngày
  const groupedByDay = useMemo(() => {
    const groups = groupItemsBy(filteredExpenses, (item) => item.date);
    return Object.entries(groups)
      .sort(([dateA], [dateB]) => dateB.localeCompare(dateA))
      .map(([dayDate, items]) => {
        const dayExpense = items.reduce((sum, it) => sum + it.amount, 0);
        return {
          date: dayDate,
          label: formatDayGroupLabel(dayDate),
          items,
          dayExpense,
        };
      });
  }, [filteredExpenses]);

  const filteredTotal = useMemo(
    () => filteredExpenses.reduce((sum, it) => sum + it.amount, 0),
    [filteredExpenses],
  );

  const monthLabel = selectedMonth.split('-').reverse().join('/');
  const syncDotClass =
    syncStatus === 'connected'
      ? 'is-ok'
      : syncStatus === 'error'
        ? 'is-err'
        : syncStatus === 'syncing'
          ? 'is-busy'
          : 'is-off';

  return (
    <div className="expense-view">
      <div className="section-toolbar">
        <p className="toolbar-caption">Chi tiêu theo ngày</p>

        <div className="toolbar-controls">
          <button
            type="button"
            className="btn-sync-pill"
            onClick={() => {
              setToastOpen(false);
              setSyncDialogOpen(true);
            }}
            aria-label="Cài đặt đồng bộ Cloud và iPhone"
          >
            <span className={`sync-dot ${syncDotClass}`} aria-hidden="true" />
            <span>
              {syncStatus === 'connected'
                ? 'Cloud'
                : syncStatus === 'syncing'
                  ? 'Đang tải...'
                  : syncStatus === 'error'
                    ? 'Lỗi Cloud'
                    : 'Đồng bộ'}
            </span>
          </button>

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
        </div>
      </div>

      <div className="main-grid">
        {/* 3 thẻ tổng quan: Hôm nay (hoặc ngày cao nhất) · TB/ngày · Tổng tháng */}
        <section className="summary-section" aria-label="Tổng quan chi tiêu theo ngày">
          <div className="summary-card card-expense">
            <span className="summary-label">
              {dailySummary.isCurrentMonth
                ? 'Hôm nay'
                : dailySummary.peakDate
                  ? `Cao nhất · ${formatDateVN(dailySummary.peakDate).slice(0, 5)}`
                  : 'Cao nhất / ngày'}
            </span>
            <strong className="summary-value">
              {formatVND(
                dailySummary.isCurrentMonth ? dailySummary.todayTotal : dailySummary.peakTotal,
              )}
            </strong>
          </div>

          <div className="summary-card card-balance">
            <span className="summary-label">TB / ngày</span>
            <strong className="summary-value">{formatVND(dailySummary.dailyAvg)}</strong>
          </div>

          <div className="summary-card card-month-total">
            <span className="summary-label">Tháng {monthLabel}</span>
            <strong className="summary-value">{formatVND(dailySummary.monthTotal)}</strong>
          </div>
        </section>

        {/* Thanh ghi chi tiêu nhanh 1 dòng + nhập Excel + ảnh hóa đơn */}
        <section className="panel panel-wide quick-panel" aria-label="Ghi chi tiêu nhanh">
          <form className="quick-form" onSubmit={handleQuickSubmit}>
            <label htmlFor={quickInputId} className="visually-hidden">
              Ghi nhanh khoản chi
            </label>
            <input
              ref={quickInputRef}
              id={quickInputId}
              type="text"
              className="quick-input"
              enterKeyHint="send"
              autoComplete="off"
              placeholder="Ghi nhanh: 45k phở · 60k xăng · 20k..."
              value={quickText}
              onChange={(e) => setQuickText(e.target.value)}
              disabled={quickBusy}
            />

            <input
              ref={statementInputRef}
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="visually-hidden"
              onChange={handleStatementFilePick}
            />

            <button
              type="button"
              className="btn-camera"
              onClick={() => statementInputRef.current?.click()}
              disabled={quickBusy}
              aria-label="Nhập file Excel sao kê ngân hàng"
              title="Nhập file Excel (.xlsx)"
            >
              <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <path
                  d="M5 3.5h6.5L15.5 7.5v9a1 1 0 01-1 1h-9.5a1 1 0 01-1-1v-12a1 1 0 011-1z"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                />
                <path
                  d="M11.5 3.5v4h4M7.2 11h5.6M7.2 14h3.6"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>

            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              className="visually-hidden"
              onChange={handleReceiptImagePick}
            />

            <button
              type="button"
              className="btn-camera"
              onClick={() => imageInputRef.current?.click()}
              disabled={quickBusy}
              aria-label="Chụp hoặc chọn ảnh hóa đơn"
              title="Ảnh hóa đơn (AI)"
            >
              <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <path
                  d="M3 6.5A1.5 1.5 0 014.5 5h2l1.2-1.5h4.6L13.5 5h2A1.5 1.5 0 0117 6.5v8A1.5 1.5 0 0115.5 16h-11A1.5 1.5 0 013 14.5v-8z"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                />
                <circle cx="10" cy="10.5" r="2.8" stroke="currentColor" strokeWidth="1.6" />
              </svg>
            </button>

            <button
              type="button"
              className="btn-detail-add"
              onClick={handleOpenCreate}
              disabled={quickBusy}
              title="Ghi chi tiêu theo ngày giờ"
            >
              + Chi tiết
            </button>

            <button
              type="submit"
              className="btn-primary quick-submit-btn"
              disabled={quickBusy || !quickText.trim()}
            >
              {quickBusy ? '...' : 'Lưu'}
            </button>
          </form>

          {quickPreview && !quickBusy && (
            <div className="quick-preview" aria-live="polite">
              {quickPreview.ok ? (
                <>
                  <strong className="preview-amt is-expense">
                    {formatVND(quickPreview.item.amount)}
                  </strong>
                  {quickPreview.item.note && (
                    <span className="preview-note">· {quickPreview.item.note}</span>
                  )}
                  {quickPreview.item.date !== getTodayISO() && (
                    <span className="preview-date">
                      ({formatDateVN(quickPreview.item.date).slice(0, 5)})
                    </span>
                  )}
                </>
              ) : quickPreview.needsAI ? (
                <span className="preview-ai">
                  ✨{' '}
                  {syncStatus === 'connected'
                    ? 'AI tự tách nhiều món khi bấm Lưu'
                    : 'Kết nối Cloud để AI tách nhiều món'}
                </span>
              ) : null}
            </div>
          )}

          {quickFeedback && (
            <p
              className={`quick-feedback ${quickFeedback.kind === 'err' ? 'is-err' : 'is-ok'}`}
              role="status"
            >
              {quickFeedback.text}
            </p>
          )}
        </section>

        <ExpenseChart
          transactions={expenses}
          selectedMonth={selectedMonth}
          onSelectMonth={setSelectedMonth}
        />

        {/* Danh sách gọn từng ngày (chuẩn native <details> — bấm vào ngày mới bung chi tiết) */}
        <section className="panel panel-wide" aria-labelledby="history-heading">
          <div className="history-head">
            <div className="history-title-group">
              <h2 id="history-heading" ref={historyHeadingRef} tabIndex={-1} className="panel-title">
                Theo ngày · {monthLabel}
              </h2>
              <span className="history-count">{groupedByDay.length} ngày</span>
            </div>

            <div className="history-head-right">
              {lastDeleted && (
                <button
                  type="button"
                  className="btn-undo-inline"
                  onClick={handleUndoDelete}
                >
                  ↺ Hoàn tác
                </button>
              )}

              {monthlyExpenses.length > 0 && (
                <search className="search-box day-search-box" aria-label="Tìm khoản chi">
                  <svg className="search-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                    <circle cx="9" cy="9" r="6" stroke="currentColor" strokeWidth="1.8" />
                    <path
                      d="M13.5 13.5L17 17"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                    />
                  </svg>
                  <label htmlFor={searchInputId} className="visually-hidden">
                    Tìm theo ghi chú hoặc số tiền
                  </label>
                  <input
                    id={searchInputId}
                    type="search"
                    className="search-input"
                    placeholder="Tìm ghi chú, số tiền..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      className="search-clear-btn"
                      onClick={() => setSearchQuery('')}
                      aria-label="Xóa từ khóa"
                    >
                      ✕
                    </button>
                  )}
                </search>
              )}
            </div>
          </div>

          {isSearching && (
            <div className="filter-summary">
              <div className="filter-summary-stats">
                <span>{filteredExpenses.length} khoản</span>
                {filteredTotal > 0 && (
                  <strong className="day-total-out">{formatVND(filteredTotal)}</strong>
                )}
              </div>
              <button
                type="button"
                className="btn-link-reset"
                onClick={() => setSearchQuery('')}
              >
                Xóa tìm kiếm
              </button>
            </div>
          )}

          {monthlyExpenses.length === 0 ? (
            <p className="empty-state">Chưa có khoản chi nào trong tháng này.</p>
          ) : groupedByDay.length === 0 ? (
            <div className="empty-filtered">
              <p className="empty-state">Không tìm thấy khoản chi phù hợp.</p>
              <button
                type="button"
                className="btn-secondary-sm"
                onClick={() => setSearchQuery('')}
              >
                Xóa tìm kiếm
              </button>
            </div>
          ) : (
            <div className="day-groups">
              {groupedByDay.map((group) => (
                <details
                  key={`${group.date}-${isSearching ? 's' : 'd'}`}
                  className="day-group day-accordion"
                  open={isSearching || undefined}
                >
                  <summary className="day-group-head day-summary">
                    <span className="day-label">{group.label}</span>
                    <span className="day-count">{group.items.length} lượt</span>
                    <strong className="day-total-out day-summary-total">
                      {formatVND(group.dayExpense)}
                    </strong>
                  </summary>

                  <ul className="tx-list">
                    {group.items.map((item) => {
                      const txTime = getTimeHHMM(item.createdAt);
                      const tier = getExpenseTier(item.amount);
                      return (
                        <li key={item.id} className="tx-item">
                          <div className="tx-info">
                            <div className="tx-cat-row">
                              <span
                                className={`tx-tier-dot is-tier-${tier.id}`}
                                title={tier.label}
                                aria-hidden="true"
                              />
                              <span className="tx-note-main">{item.note || 'Chi tiêu'}</span>
                              {txTime && <span className="tx-time">{txTime}</span>}
                            </div>
                          </div>

                          <div className="tx-right">
                            <span className={`tx-amount is-tier-text-${tier.id}`}>
                              {formatVND(item.amount)}
                            </span>

                            <div className="tx-actions">
                              <button
                                type="button"
                                className="tx-icon-btn is-edit"
                                onClick={() => handleOpenEdit(item)}
                                aria-label={`Sửa khoản chi ${formatVND(item.amount)}`}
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
                                onClick={() => handleDelete(item)}
                                aria-label={`Xóa khoản chi ${formatVND(item.amount)}`}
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
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </details>
              ))}
            </div>
          )}
        </section>
      </div>

      <EditTransactionDialog
        open={txDialogOpen}
        transaction={editingTx}
        onSave={handleSaveTransaction}
        onClose={handleCloseTxDialog}
      />

      <ImportStatementDialog
        open={Boolean(importPreview)}
        bankName={importPreview?.bankName}
        skippedIncomeCount={importPreview?.skippedIncomeCount || 0}
        initialItems={importPreview?.items}
        saving={importSaving}
        onConfirm={handleConfirmImport}
        onClose={() => setImportPreview(null)}
      />

      <SyncDialog
        open={syncDialogOpen}
        pin={syncPin}
        syncStatus={syncStatus}
        syncError={syncError}
        localCount={unsyncedLocalCount}
        onConnect={handleConnectCloud}
        onDisconnect={handleDisconnectCloud}
        onSyncNow={() => syncFromCloud(syncPin)}
        onUploadLocal={handleUploadLocalToCloud}
        onClose={() => setSyncDialogOpen(false)}
      />

      {/* Thông báo Hoàn tác xóa (Top Layer qua Popover API + fallback) */}
      <div className="toast-region" role="region" aria-label="Thông báo">
        <div
          ref={toastRef}
          id={toastId}
          popover="manual"
          className="undo-toast"
          data-open={
            toastOpen && lastDeleted && !txDialogOpen && !syncDialogOpen && !importPreview
              ? 'true'
              : 'false'
          }
          onMouseEnter={() => setToastPaused(true)}
          onMouseLeave={() => setToastPaused(false)}
          onFocus={() => setToastPaused(true)}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) {
              setToastPaused(false);
            }
          }}
        >
          {lastDeleted && (
            <div className="undo-toast-body">
              <span className="undo-toast-text">
                Đã xóa{' '}
                {lastDeleted.item.note ? (
                  <>
                    <strong>{lastDeleted.item.note}</strong> ·{' '}
                  </>
                ) : null}
                {formatVND(lastDeleted.item.amount)}
              </span>
              <div className="undo-toast-actions">
                <button type="button" className="btn-toast-undo" onClick={handleUndoDelete}>
                  Hoàn tác
                </button>
                <button
                  type="button"
                  className="btn-toast-close"
                  popoverTarget={toastId}
                  popoverTargetAction="hide"
                  onClick={handleCloseToast}
                  aria-label="Đóng thông báo"
                >
                  ✕
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {liveMessage}
      </div>
    </div>
  );
}
