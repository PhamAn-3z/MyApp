import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { parseQuickInput } from '../../shared/quickParser.js';
import {
  batchUpdateCloudTransactions,
  compressImageToBase64,
  createCloudTransactions,
  deleteCloudCategory,
  deleteCloudRule,
  deleteCloudTransaction,
  fetchCloudCategories,
  fetchCloudRules,
  fetchCloudTransactions,
  loadSavedPin,
  renameCloudCategory,
  saveCloudCategories,
  saveCloudRules,
  savePin,
  submitQuickCloud,
  updateCloudTransaction,
} from '../api.js';
import {
  buildDefaultCategories,
  CATEGORIES_STORAGE_KEY,
  isSystemCategory,
  normalizeCategoryList,
  RULES_STORAGE_KEY,
  STORAGE_KEY,
} from '../constants.js';
import {
  formatDayGroupLabel,
  formatVND,
  getCurrentMonth,
  getTimeHHMM,
  getTodayISO,
  groupItemsBy,
  normalizeText,
} from '../utils.js';
import { parseBankStatementXlsx } from '../statementParser.js';
import CategoriesDialog from './CategoriesDialog.jsx';
import EditTransactionDialog from './EditTransactionDialog.jsx';
import ExpenseChart from './ExpenseChart.jsx';
import ImportStatementDialog from './ImportStatementDialog.jsx';
import RulesDialog from './RulesDialog.jsx';
import SyncDialog from './SyncDialog.jsx';

const UNDO_TOAST_MS = 6000;

// Đọc dữ liệu đã lưu từ localStorage (nếu lỗi hoặc chưa có thì trả về mảng rỗng)
function loadTransactions() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function loadAccountRules() {
  try {
    const raw = localStorage.getItem(RULES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
    return [];
  } catch {
    return [];
  }
}

function mergeRules(existingRules, incomingRules) {
  const byKey = new Map();
  for (const r of existingRules) {
    if (r?.ruleKey) byKey.set(r.ruleKey, r);
  }
  for (const r of incomingRules) {
    if (r?.ruleKey) byKey.set(r.ruleKey, r);
  }
  return Array.from(byKey.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

function loadCategories() {
  try {
    const raw = localStorage.getItem(CATEGORIES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return normalizeCategoryList(parsed);
      }
    }
  } catch {
    // fallback mặc định
  }
  return buildDefaultCategories();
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
  // State lưu toàn bộ danh sách giao dịch, Sổ nhớ đối tác & Danh mục tùy chỉnh
  const [transactions, setTransactions] = useState(loadTransactions);
  const [accountRules, setAccountRules] = useState(loadAccountRules);
  const [categories, setCategories] = useState(loadCategories);

  // Tháng đang xem (mặc định là tháng hiện tại, VD: "2026-12")
  const [selectedMonth, setSelectedMonth] = useState(getCurrentMonth);

  // State thanh Nhập nhanh 1 dòng (+ chụp/chọn ảnh hóa đơn)
  const [quickText, setQuickText] = useState('');
  const [quickCategory, setQuickCategory] = useState('Khác');
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickFeedback, setQuickFeedback] = useState(null); // { kind: 'ok' | 'err', text }

  // State đồng bộ Cloudflare D1
  const [syncPin, setSyncPin] = useState(loadSavedPin);
  const [syncStatus, setSyncStatus] = useState(() => (loadSavedPin() ? 'syncing' : 'offline'));
  const [syncError, setSyncError] = useState('');
  const [syncDialogOpen, setSyncDialogOpen] = useState(false);
  const [unsyncedLocalCount, setUnsyncedLocalCount] = useState(0);

  // State tìm kiếm & lọc lịch sử
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState('all');
  const [filterCategory, setFilterCategory] = useState('all');

  // State thêm/sửa giao dịch (dùng chung modal), danh mục, quy tắc, nhập sao kê & hoàn tác xóa
  const [txDialogOpen, setTxDialogOpen] = useState(false);
  const [editingTx, setEditingTx] = useState(null);
  const [categoriesDialogOpen, setCategoriesDialogOpen] = useState(false);
  const [rulesDialogOpen, setRulesDialogOpen] = useState(false);
  const [importPreview, setImportPreview] = useState(null); // { bankName, items }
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
  const accountRulesRef = useRef(accountRules);
  const categoriesRef = useRef(categories);

  useEffect(() => {
    if (autoFocusQuick) {
      quickInputRef.current?.focus();
    }
  }, [autoFocusQuick]);

  const toastId = useId();
  const quickInputId = useId();
  const filterCategoryId = useId();
  const searchInputId = useId();

  useEffect(() => {
    transactionsRef.current = transactions;
  }, [transactions]);

  useEffect(() => {
    accountRulesRef.current = accountRules;
    try {
      localStorage.setItem(RULES_STORAGE_KEY, JSON.stringify(accountRules));
    } catch {
      // Bỏ qua nếu trình duyệt chặn lưu trữ
    }
  }, [accountRules]);

  useEffect(() => {
    categoriesRef.current = categories;
    try {
      localStorage.setItem(CATEGORIES_STORAGE_KEY, JSON.stringify(categories));
    } catch {
      // Bỏ qua nếu trình duyệt chặn lưu trữ
    }
  }, [categories]);

  const expenseCategoryNames = useMemo(
    () => categories.filter((c) => c.type === 'expense').map((c) => c.name),
    [categories],
  );

  const incomeCategoryNames = useMemo(
    () => categories.filter((c) => c.type === 'income').map((c) => c.name),
    [categories],
  );

  // Thông báo trạng thái bằng ariaNotify() (chuẩn mới) với fallback ARIA live region
  const announce = useCallback((message, { hasActions = false } = {}) => {
    const text = hasActions ? `${message}. Có thao tác hoàn tác.` : message;
    if (typeof document.ariaNotify === 'function') {
      document.ariaNotify(text);
    } else {
      setLiveMessage('');
      requestAnimationFrame(() => setLiveMessage(text));
    }
  }, []);

  // Tự động lưu cache vào localStorage mỗi khi transactions thay đổi
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(transactions));
    } catch {
      // Bỏ qua nếu trình duyệt chặn lưu trữ
    }
  }, [transactions]);

  // Tải danh sách từ Cloudflare D1
  const syncFromCloud = useCallback(async (pinToUse, { silent = false } = {}) => {
    if (!pinToUse) {
      setSyncStatus('offline');
      return false;
    }

    if (!silent) setSyncStatus('syncing');
    setSyncError('');

    try {
      const [res, rulesRes, catsRes] = await Promise.all([
        fetchCloudTransactions(pinToUse),
        fetchCloudRules(pinToUse).catch(() => null),
        fetchCloudCategories(pinToUse).catch(() => null),
      ]);
      const cloudItems = Array.isArray(res.transactions) ? res.transactions : [];
      const currentLocal = transactionsRef.current;

      if (cloudItems.length === 0 && currentLocal.length > 0) {
        // Cloud còn trống nhưng máy có sẵn dữ liệu cũ -> không xóa dữ liệu máy, gợi ý đẩy lên Cloud
        setUnsyncedLocalCount(currentLocal.length);
      } else {
        const cloudIds = new Set(cloudItems.map((it) => it.id));
        const onlyLocal = currentLocal.filter((it) => !cloudIds.has(it.id));
        setUnsyncedLocalCount(onlyLocal.length);
        setTransactions(cloudItems);
      }

      if (rulesRes && Array.isArray(rulesRes.rules)) {
        if (rulesRes.rules.length > 0) {
          setAccountRules(rulesRes.rules);
        } else if (accountRulesRef.current.length > 0) {
          // Cloud chưa có quy tắc nào -> đẩy bộ quy tắc cục bộ lên D1 để đồng bộ sang iPhone
          saveCloudRules(pinToUse, accountRulesRef.current).catch(() => {});
        }
      }

      if (catsRes && Array.isArray(catsRes.categories)) {
        if (catsRes.categories.length > 0) {
          setCategories(normalizeCategoryList(catsRes.categories));
        } else if (categoriesRef.current.length > 0) {
          saveCloudCategories(pinToUse, categoriesRef.current).catch(() => {});
        }
      }

      setSyncStatus('connected');
      return true;
    } catch (err) {
      setSyncStatus('error');
      setSyncError(err.message || 'Không thể kết nối Cloud.');
      return false;
    }
  }, []);

  // Tự đồng bộ khi mở app nếu đã lưu Mã PIN
  useEffect(() => {
    if (syncPin) {
      syncFromCloud(syncPin);
    }
  }, [syncPin, syncFromCloud]);

  // Tự làm mới khi quay lại tab (VD: vừa nhập bằng Apple Shortcuts trên iPhone rồi mở máy tính)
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
      if (
        toastOpen &&
        lastDeleted &&
        !txDialogOpen &&
        !categoriesDialogOpen &&
        !syncDialogOpen &&
        !importPreview &&
        !rulesDialogOpen
      ) {
        if (!el.matches(':popover-open')) {
          el.showPopover();
        }
      } else if (el.matches(':popover-open')) {
        el.hidePopover();
      }
    } catch {
      // Bỏ qua nếu trạng thái popover đang chuyển tiếp
    }
  }, [
    toastOpen,
    lastDeleted,
    txDialogOpen,
    categoriesDialogOpen,
    syncDialogOpen,
    importPreview,
    rulesDialogOpen,
  ]);

  // Đồng bộ ngược khi người dùng đóng toast bằng nút native popoverTargetAction="hide"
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

  // Tự đóng toast sau 6 giây (tạm dừng nếu chuột đang hover hoặc bàn phím đang focus bên trong)
  useEffect(() => {
    if (
      !toastOpen ||
      !lastDeleted ||
      toastPaused ||
      txDialogOpen ||
      categoriesDialogOpen ||
      syncDialogOpen ||
      importPreview ||
      rulesDialogOpen
    ) {
      return undefined;
    }

    const timer = window.setTimeout(() => {
      const el = toastRef.current;
      if (el && el.contains(document.activeElement)) return;
      setToastOpen(false);
    }, UNDO_TOAST_MS);

    return () => window.clearTimeout(timer);
  }, [
    toastOpen,
    lastDeleted,
    toastPaused,
    txDialogOpen,
    categoriesDialogOpen,
    syncDialogOpen,
    importPreview,
    rulesDialogOpen,
  ]);

  // Tự ẩn dòng phản hồi nhập nhanh sau 4 giây
  useEffect(() => {
    if (!quickFeedback) return undefined;
    const timer = window.setTimeout(() => setQuickFeedback(null), 4000);
    return () => window.clearTimeout(timer);
  }, [quickFeedback]);

  // Xem trước kết quả phân tích JS thuần khi gõ vào ô Nhập nhanh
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

    // Nhánh 1: JS thuần tách được 1 giao dịch đơn -> lưu ngay trong 0ms, 0 token AI
    if (parsed.ok) {
      const allowedQuickCats =
        parsed.item.type === 'income' ? incomeCategoryNames : expenseCategoryNames;
      const chosenCategory = allowedQuickCats.includes(quickCategory) ? quickCategory : 'Khác';
      const newItem = {
        id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
        ...parsed.item,
        category: chosenCategory,
        createdAt: Date.now(),
      };

      setTransactions((prev) => [newItem, ...prev]);
      setSelectedMonth(newItem.date.slice(0, 7));
      setQuickText('');
      setQuickCategory('Khác');
      const sign = newItem.type === 'income' ? '+' : '−';
      setQuickFeedback({
        kind: 'ok',
        text: `Đã lưu: ${newItem.category} ${sign}${formatVND(newItem.amount)}`,
      });

      if (syncPin && syncStatus === 'connected') {
        createCloudTransactions(syncPin, [newItem]).catch((err) => {
          setSyncStatus('error');
          setSyncError(err.message);
        });
      }
      return;
    }

    // Nhánh 2: Câu dài nhiều món hoặc viết số bằng chữ -> gửi Worker gọi Gemini AI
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
      const parsed = await parseBankStatementXlsx(
        buffer,
        transactionsRef.current,
        accountRulesRef.current,
      );
      setToastOpen(false);
      setImportPreview(parsed);
    } catch (err) {
      setQuickFeedback({ kind: 'err', text: err.message || 'Không đọc được file Excel sao kê.' });
    }
  }

  async function handleConfirmImport(chosenItems, learnedRules = []) {
    if (!chosenItems.length || importSaving) return;
    setImportSaving(true);
    try {
      const existingIds = new Set(transactionsRef.current.map((tx) => tx.id));
      const freshItems = chosenItems.filter((it) => !existingIds.has(it.id));

      if (freshItems.length > 0) {
        setTransactions((prev) => [...freshItems, ...prev]);
        // Nhảy sang tháng mới nhất trong các giao dịch vừa nhập
        const newestDate = freshItems.reduce(
          (max, it) => (it.date > max ? it.date : max),
          freshItems[0].date,
        );
        setSelectedMonth(newestDate.slice(0, 7));

        if (syncPin && syncStatus === 'connected') {
          await createCloudTransactions(syncPin, freshItems);
        }
      }

      if (learnedRules.length > 0) {
        setAccountRules((prev) => mergeRules(prev, learnedRules));
        if (syncPin && syncStatus === 'connected') {
          await saveCloudRules(syncPin, learnedRules);
        }
      }

      const bankLabel = importPreview?.bankName || 'Excel';
      const learnedNote = learnedRules.length > 0 ? ` · Đã nhớ ${learnedRules.length} đối tác` : '';
      setImportPreview(null);
      setQuickFeedback({
        kind: 'ok',
        text: `Đã nhập ${freshItems.length} giao dịch từ ${bankLabel}${learnedNote}.`,
      });
      announce(`Đã nhập ${freshItems.length} giao dịch từ sao kê`);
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

  function handleSaveRule(rule, oldRuleKey = '') {
    setAccountRules((prev) => {
      const cleaned = oldRuleKey ? prev.filter((r) => r.ruleKey !== oldRuleKey) : prev;
      return mergeRules(cleaned, [rule]);
    });

    if (syncPin && syncStatus === 'connected') {
      const ops = [saveCloudRules(syncPin, [rule])];
      if (oldRuleKey) ops.push(deleteCloudRule(syncPin, oldRuleKey));
      Promise.all(ops).catch((err) => {
        setSyncStatus('error');
        setSyncError(err.message);
      });
    }
  }

  function handleDeleteRule(ruleKey) {
    setAccountRules((prev) => prev.filter((r) => r.ruleKey !== ruleKey));
    if (syncPin && syncStatus === 'connected') {
      deleteCloudRule(syncPin, ruleKey).catch((err) => {
        setSyncStatus('error');
        setSyncError(err.message);
      });
    }
  }

  function handleApplyRulesToExisting(updatedItems) {
    if (!Array.isArray(updatedItems) || updatedItems.length === 0) return;
    const byId = new Map(updatedItems.map((it) => [it.id, it]));
    setTransactions((prev) => prev.map((tx) => byId.get(tx.id) || tx));
    announce(`Đã áp dụng quy tắc cho ${updatedItems.length} giao dịch`);

    if (syncPin && syncStatus === 'connected') {
      batchUpdateCloudTransactions(syncPin, updatedItems).catch((err) => {
        setSyncStatus('error');
        setSyncError(err.message);
      });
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

  function handleAddCategory(catType, name) {
    const cleanName = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!cleanName) return;

    const existing = categoriesRef.current;
    if (
      existing.some(
        (c) => c.type === catType && c.name.toLowerCase() === cleanName.toLowerCase(),
      )
    ) {
      return;
    }

    const customSameType = existing.filter(
      (c) => c.type === catType && !isSystemCategory(c.name),
    );
    const maxOrder = customSameType.reduce((acc, c) => Math.max(acc, c.sortOrder || 0), -1);
    const newCat = {
      id: crypto.randomUUID ? crypto.randomUUID() : `${catType}-${Date.now()}`,
      name: cleanName,
      type: catType,
      sortOrder: maxOrder + 1,
      updatedAt: Date.now(),
    };

    setCategories((prev) => normalizeCategoryList([...prev, newCat]));
    announce(`Đã thêm danh mục ${cleanName}`);

    if (syncPin && syncStatus === 'connected') {
      saveCloudCategories(syncPin, [newCat]).catch((err) => {
        setSyncStatus('error');
        setSyncError(err.message);
      });
    }
  }

  function handleRenameCategory(catType, oldName, newName) {
    const cleanNew = String(newName || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!cleanNew || cleanNew === oldName || isSystemCategory(oldName) || isSystemCategory(cleanNew)) {
      return;
    }

    const now = Date.now();
    setCategories((prev) =>
      normalizeCategoryList(
        prev.map((c) =>
          c.type === catType && c.name === oldName ? { ...c, name: cleanNew, updatedAt: now } : c,
        ),
      ),
    );
    setTransactions((prev) =>
      prev.map((tx) =>
        tx.type === catType && tx.category === oldName ? { ...tx, category: cleanNew } : tx,
      ),
    );
    setAccountRules((prev) =>
      prev.map((r) =>
        r.category === oldName && (r.type === catType || r.type === 'any')
          ? { ...r, category: cleanNew, updatedAt: now }
          : r,
      ),
    );
    if (filterCategory === oldName) {
      setFilterCategory(cleanNew);
    }
    announce(`Đã đổi danh mục ${oldName} thành ${cleanNew}`);

    if (syncPin && syncStatus === 'connected') {
      renameCloudCategory(syncPin, { type: catType, oldName, newName: cleanNew }).catch((err) => {
        setSyncStatus('error');
        setSyncError(err.message);
      });
    }
  }

  function handleDeleteCategory(catType, name) {
    if (!name || isSystemCategory(name)) return;

    const now = Date.now();
    setCategories((prev) =>
      normalizeCategoryList(prev.filter((c) => !(c.type === catType && c.name === name))),
    );
    setTransactions((prev) =>
      prev.map((tx) =>
        tx.type === catType && tx.category === name ? { ...tx, category: 'Khác' } : tx,
      ),
    );
    setAccountRules((prev) =>
      prev.map((r) =>
        r.category === name && (r.type === catType || r.type === 'any')
          ? { ...r, category: 'Khác', updatedAt: now }
          : r,
      ),
    );
    if (filterCategory === name) {
      setFilterCategory('all');
    }
    announce(`Đã xóa danh mục ${name}`);

    if (syncPin && syncStatus === 'connected') {
      deleteCloudCategory(syncPin, { type: catType, name }).catch((err) => {
        setSyncStatus('error');
        setSyncError(err.message);
      });
    }
  }

  function handleRestoreDefaultCategories() {
    const defaults = buildDefaultCategories();
    const existingPairs = new Set(
      categoriesRef.current.map((c) => `${c.type}::${c.name.toLowerCase()}`),
    );
    const missing = defaults.filter(
      (c) => !existingPairs.has(`${c.type}::${c.name.toLowerCase()}`),
    );
    if (missing.length === 0) return;

    setCategories((prev) => normalizeCategoryList([...prev, ...missing]));
    announce('Đã khôi phục danh mục mặc định');

    if (syncPin && syncStatus === 'connected') {
      saveCloudCategories(syncPin, missing).catch((err) => {
        setSyncStatus('error');
        setSyncError(err.message);
      });
    }
  }

  function handleFilterTypeChange(nextFilterType) {
    setFilterType(nextFilterType);
  }

  function handleBreakdownFilter(categoryName) {
    if (filterType === 'expense' && filterCategory === categoryName) {
      setFilterType('all');
      setFilterCategory('all');
    } else {
      setFilterType('expense');
      setFilterCategory(categoryName);
    }
  }

  function handleResetFilters() {
    setSearchQuery('');
    setFilterType('all');
    setFilterCategory('all');
  }

  function handleDelete(item) {
    const removedIndex = transactions.findIndex((tx) => tx.id === item.id);
    if (removedIndex === -1) return;

    setTransactions((prev) => prev.filter((tx) => tx.id !== item.id));
    setLastDeleted({ item, index: removedIndex });
    setToastPaused(false);
    setToastOpen(true);
    announce(`Đã xóa ${item.category} ${formatVND(item.amount)}`, { hasActions: true });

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
    announce(`Đã khôi phục ${item.category} ${formatVND(item.amount)}`);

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
      const sign = savedTx.type === 'income' ? '+' : '−';
      setQuickFeedback({
        kind: 'ok',
        text: `Đã lưu: ${savedTx.category} ${sign}${formatVND(savedTx.amount)}`,
      });
      announce(`Đã lưu ${savedTx.category} ${formatVND(savedTx.amount)}`);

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
    announce(`Đã lưu thay đổi ${savedTx.category}`);

    if (syncPin && syncStatus === 'connected') {
      updateCloudTransaction(syncPin, savedTx).catch((err) => {
        setSyncStatus('error');
        setSyncError(err.message);
      });
    }
  }

  const monthlyTransactions = useMemo(() => {
    const inMonth = transactions.filter((item) => item.date.startsWith(selectedMonth));
    const cmp = (a, b) =>
      b.date.localeCompare(a.date) || (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0);
    return typeof inMonth.toSorted === 'function' ? inMonth.toSorted(cmp) : inMonth.slice().sort(cmp);
  }, [transactions, selectedMonth]);

  // Chỉ hiện các danh mục thực sự có giao dịch trong tháng đang xem (kèm số lượng)
  const filterCategoryOptions = useMemo(() => {
    const counts = new Map();
    for (const item of monthlyTransactions) {
      if (filterType !== 'all' && item.type !== filterType) continue;
      counts.set(item.category, (counts.get(item.category) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'vi'))
      .map(([name, count]) => ({ name, count }));
  }, [monthlyTransactions, filterType]);

  // Tự đặt lại bộ lọc danh mục nếu tháng mới / loại lọc mới không có danh mục đang chọn
  useEffect(() => {
    if (
      filterCategory !== 'all' &&
      !filterCategoryOptions.some((opt) => opt.name === filterCategory)
    ) {
      setFilterCategory('all');
    }
  }, [filterCategory, filterCategoryOptions]);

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

  const hasActiveFilter =
    filterType !== 'all' || filterCategory !== 'all' || searchQuery.trim() !== '';

  const filteredTransactions = useMemo(() => {
    const query = normalizeText(searchQuery);
    const digitsQuery = searchQuery.replace(/\D/g, '');

    return monthlyTransactions.filter((item) => {
      if (filterType !== 'all' && item.type !== filterType) return false;
      if (filterCategory !== 'all' && item.category !== filterCategory) return false;

      if (query) {
        const matchText =
          normalizeText(item.note).includes(query) ||
          normalizeText(item.category).includes(query);
        const matchAmount = digitsQuery ? String(item.amount).includes(digitsQuery) : false;
        if (!matchText && !matchAmount) return false;
      }

      return true;
    });
  }, [monthlyTransactions, filterType, filterCategory, searchQuery]);

  const filteredTotals = useMemo(() => {
    let income = 0;
    let expense = 0;
    for (const item of filteredTransactions) {
      if (item.type === 'income') income += item.amount;
      else expense += item.amount;
    }
    return { income, expense };
  }, [filteredTransactions]);

  // Gom lịch sử theo ngày bằng Object.groupBy và tính tổng từng ngày
  const groupedByDay = useMemo(() => {
    const groups = groupItemsBy(filteredTransactions, (item) => item.date);
    return Object.entries(groups)
      .sort(([dateA], [dateB]) => dateB.localeCompare(dateA))
      .map(([dayDate, items]) => {
        let dayIncome = 0;
        let dayExpense = 0;
        for (const item of items) {
          if (item.type === 'income') dayIncome += item.amount;
          else dayExpense += item.amount;
        }
        return {
          date: dayDate,
          label: formatDayGroupLabel(dayDate),
          items,
          dayIncome,
          dayExpense,
        };
      });
  }, [filteredTransactions]);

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
        <p className="toolbar-caption">Dòng tiền &amp; Chi tiêu</p>

        <div className="toolbar-controls">
          <button
            type="button"
            className="btn-sync-pill"
            onClick={() => {
              setToastOpen(false);
              setCategoriesDialogOpen(true);
            }}
            aria-label="Quản lý danh mục thu chi"
          >
            <span>Danh mục</span>
            <span className="pill-count">{categories.length}</span>
          </button>

          <button
            type="button"
            className="btn-sync-pill"
            onClick={() => {
              setToastOpen(false);
              setRulesDialogOpen(true);
            }}
            aria-label="Quản lý quy tắc phân loại sao kê"
          >
            <span>Quy tắc</span>
            {accountRules.length > 0 && (
              <span className="pill-count">{accountRules.length}</span>
            )}
          </button>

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
            <strong className={`summary-value ${summary.balance < 0 ? 'is-negative' : ''}`}>
              {formatVND(summary.balance)}
            </strong>
          </div>
        </section>

        {/* Thanh nhập nhanh 1 dòng + chụp/chọn ảnh hóa đơn */}
        <section className="panel panel-wide quick-panel" aria-label="Nhập nhanh thu chi">
          <form className="quick-form" onSubmit={handleQuickSubmit}>
            <label htmlFor={quickInputId} className="visually-hidden">
              Nhập nhanh giao dịch
            </label>
            <input
              ref={quickInputRef}
              id={quickInputId}
              type="text"
              className="quick-input"
              enterKeyHint="send"
              autoComplete="off"
              placeholder="Nhập nhanh: phở 45k · đổ xăng 60k · +lương 10tr..."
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
              title="Nhập file Excel sao kê (.xlsx)"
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
              title="Ảnh hóa đơn / chuyển khoản (AI)"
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
              title="Ghi thu / chi chi tiết"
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
                  <span
                    className={`preview-badge ${quickPreview.item.type === 'income' ? 'is-income' : 'is-expense'}`}
                  >
                    {quickPreview.item.type === 'income' ? 'Thu' : 'Chi'}
                  </span>
                  <select
                    className="preview-cat-select"
                    aria-label="Chọn danh mục cho giao dịch nhập nhanh"
                    value={
                      (quickPreview.item.type === 'income'
                        ? incomeCategoryNames
                        : expenseCategoryNames
                      ).includes(quickCategory)
                        ? quickCategory
                        : 'Khác'
                    }
                    onChange={(e) => setQuickCategory(e.target.value)}
                  >
                    {(quickPreview.item.type === 'income'
                      ? incomeCategoryNames
                      : expenseCategoryNames
                    ).map((catName) => (
                      <option key={catName} value={catName}>
                        {catName}
                      </option>
                    ))}
                  </select>
                  <strong
                    className={`preview-amt ${quickPreview.item.type === 'income' ? 'is-income' : 'is-expense'}`}
                  >
                    {quickPreview.item.type === 'income' ? '+' : '−'}
                    {formatVND(quickPreview.item.amount)}
                  </strong>
                  {quickPreview.item.note && (
                    <span className="preview-note">· {quickPreview.item.note}</span>
                  )}
                </>
              ) : quickPreview.needsAI ? (
                <span className="preview-ai">
                  ✨ {syncStatus === 'connected' ? 'AI tự tách nhiều món khi bấm Lưu' : 'Kết nối Cloud để AI tách nhiều món'}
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
          transactions={transactions}
          selectedMonth={selectedMonth}
          onSelectMonth={setSelectedMonth}
        />

        <section className="panel panel-wide" aria-labelledby="breakdown-heading">
          <h2 id="breakdown-heading" className="panel-title">
            Chi tiêu theo danh mục
          </h2>

          {summary.breakdown.length === 0 ? (
            <p className="empty-state">Chưa có khoản chi trong tháng này.</p>
          ) : (
            <ul className="breakdown-list">
              {summary.breakdown.map((item) => {
                const isSelected = filterType === 'expense' && filterCategory === item.name;
                return (
                  <li key={item.name} className="breakdown-item">
                    <button
                      type="button"
                      className={`breakdown-btn ${isSelected ? 'is-selected' : ''}`}
                      onClick={() => handleBreakdownFilter(item.name)}
                      aria-pressed={isSelected}
                    >
                      <div className="breakdown-head">
                        <span>{item.name}</span>
                        <span>
                          <strong>{formatVND(item.total)}</strong> ({item.percent}%)
                        </span>
                      </div>
                      <div className="progress-track" aria-hidden="true">
                        <div className="progress-fill" style={{ width: `${item.percent}%` }} />
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="panel panel-wide" aria-labelledby="history-heading">
          <div className="history-head">
            <div className="history-title-group">
              <h2 id="history-heading" ref={historyHeadingRef} tabIndex={-1} className="panel-title">
                Lịch sử · {monthLabel}
              </h2>
              <span className="history-count">{filteredTransactions.length}</span>
            </div>

            {lastDeleted && (
              <button
                type="button"
                className="btn-undo-inline"
                onClick={handleUndoDelete}
              >
                ↺ Hoàn tác xóa
              </button>
            )}
          </div>

          {monthlyTransactions.length > 0 && (
            <search className="history-filters" aria-label="Lọc và tìm kiếm lịch sử">
              <div className="filter-pills" role="group" aria-label="Lọc theo loại">
                <button
                  type="button"
                  className={`filter-pill ${filterType === 'all' ? 'is-active' : ''}`}
                  aria-pressed={filterType === 'all'}
                  onClick={() => handleFilterTypeChange('all')}
                >
                  Tất cả
                </button>
                <button
                  type="button"
                  className={`filter-pill ${filterType === 'expense' ? 'is-active-expense' : ''}`}
                  aria-pressed={filterType === 'expense'}
                  onClick={() => handleFilterTypeChange('expense')}
                >
                  Chi
                </button>
                <button
                  type="button"
                  className={`filter-pill ${filterType === 'income' ? 'is-active-income' : ''}`}
                  aria-pressed={filterType === 'income'}
                  onClick={() => handleFilterTypeChange('income')}
                >
                  Thu
                </button>
              </div>

              <div className="filter-category-wrap">
                <label htmlFor={filterCategoryId} className="visually-hidden">
                  Lọc theo danh mục
                </label>
                <select
                  id={filterCategoryId}
                  className="filter-select"
                  value={filterCategory}
                  onChange={(e) => setFilterCategory(e.target.value)}
                >
                  <option value="all">
                    Mọi danh mục ({filterCategoryOptions.reduce((sum, opt) => sum + opt.count, 0)})
                  </option>
                  {filterCategoryOptions.map((opt) => (
                    <option key={opt.name} value={opt.name}>
                      {opt.name} ({opt.count})
                    </option>
                  ))}
                </select>
              </div>

              <div className="search-box">
                <svg className="search-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <circle cx="9" cy="9" r="6" stroke="currentColor" strokeWidth="1.8" />
                  <path d="M13.5 13.5L17 17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                </svg>
                <label htmlFor={searchInputId} className="visually-hidden">
                  Tìm kiếm giao dịch
                </label>
                <input
                  id={searchInputId}
                  type="search"
                  className="search-input"
                  placeholder="Tìm ghi chú, danh mục..."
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
              </div>
            </search>
          )}

          {hasActiveFilter && (
            <div className="filter-summary">
              <div className="filter-summary-stats">
                <span>{filteredTransactions.length} kết quả</span>
                {filteredTotals.income > 0 && (
                  <strong className="day-total-in">+{formatVND(filteredTotals.income)}</strong>
                )}
                {filteredTotals.expense > 0 && (
                  <strong className="day-total-out">−{formatVND(filteredTotals.expense)}</strong>
                )}
              </div>
              <button type="button" className="btn-link-reset" onClick={handleResetFilters}>
                Xóa lọc
              </button>
            </div>
          )}

          {monthlyTransactions.length === 0 ? (
            <p className="empty-state">Chưa có giao dịch trong tháng này.</p>
          ) : groupedByDay.length === 0 ? (
            <div className="empty-filtered">
              <p className="empty-state">Không tìm thấy giao dịch phù hợp.</p>
              <button type="button" className="btn-secondary-sm" onClick={handleResetFilters}>
                Xóa bộ lọc
              </button>
            </div>
          ) : (
            <div className="day-groups">
              {groupedByDay.map((group) => (
                <div key={group.date} className="day-group">
                  <div className="day-group-head">
                    <span className="day-label">{group.label}</span>
                    <div className="day-totals">
                      {group.dayIncome > 0 && (
                        <span className="day-total-in">+{formatVND(group.dayIncome)}</span>
                      )}
                      {group.dayExpense > 0 && (
                        <span className="day-total-out">−{formatVND(group.dayExpense)}</span>
                      )}
                    </div>
                  </div>

                  <ul className="tx-list">
                    {group.items.map((item) => {
                      const txTime = getTimeHHMM(item.createdAt);
                      return (
                        <li key={item.id} className="tx-item">
                          <div className="tx-info">
                            <div className="tx-cat-row">
                              <span className="tx-category">{item.category}</span>
                              {txTime && <span className="tx-time">{txTime}</span>}
                            </div>
                            {item.note && <p className="tx-note">{item.note}</p>}
                          </div>

                        <div className="tx-right">
                          <span className={`tx-amount ${item.type === 'income' ? 'is-income' : 'is-expense'}`}>
                            {item.type === 'income' ? '+' : '−'}
                            {formatVND(item.amount)}
                          </span>

                          <div className="tx-actions">
                            <button
                              type="button"
                              className="tx-icon-btn is-edit"
                              onClick={() => handleOpenEdit(item)}
                              aria-label={`Sửa ${item.category} ${formatVND(item.amount)}`}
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
                              aria-label={`Xóa ${item.category} ${formatVND(item.amount)}`}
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
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <EditTransactionDialog
        open={txDialogOpen}
        transaction={editingTx}
        expenseCategories={expenseCategoryNames}
        incomeCategories={incomeCategoryNames}
        onSave={handleSaveTransaction}
        onClose={handleCloseTxDialog}
      />

      <ImportStatementDialog
        open={Boolean(importPreview)}
        bankName={importPreview?.bankName}
        initialItems={importPreview?.items}
        expenseCategories={expenseCategoryNames}
        incomeCategories={incomeCategoryNames}
        saving={importSaving}
        onConfirm={handleConfirmImport}
        onClose={() => setImportPreview(null)}
      />

      <CategoriesDialog
        open={categoriesDialogOpen}
        categories={categories}
        transactions={transactions}
        onAddCategory={handleAddCategory}
        onRenameCategory={handleRenameCategory}
        onDeleteCategory={handleDeleteCategory}
        onRestoreDefaults={handleRestoreDefaultCategories}
        onClose={() => setCategoriesDialogOpen(false)}
      />

      <RulesDialog
        open={rulesDialogOpen}
        rules={accountRules}
        transactions={transactions}
        expenseCategories={expenseCategoryNames}
        incomeCategories={incomeCategoryNames}
        onSaveRule={handleSaveRule}
        onDeleteRule={handleDeleteRule}
        onApplyRulesToExisting={handleApplyRulesToExisting}
        onOpenCategories={() => {
          setRulesDialogOpen(false);
          setCategoriesDialogOpen(true);
        }}
        onClose={() => setRulesDialogOpen(false)}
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

      {/* Vùng thông báo Hoàn tác xóa (Top Layer qua Popover API + fallback) */}
      <div className="toast-region" role="region" aria-label="Thông báo">
        <div
          ref={toastRef}
          id={toastId}
          popover="manual"
          className="undo-toast"
          data-open={
            toastOpen &&
            lastDeleted &&
            !txDialogOpen &&
            !categoriesDialogOpen &&
            !syncDialogOpen &&
            !importPreview &&
            !rulesDialogOpen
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
                Đã xóa <strong>{lastDeleted.item.category}</strong> · {formatVND(lastDeleted.item.amount)}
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

      {/* Fallback live region cho trình duyệt chưa hỗ trợ document.ariaNotify() */}
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {liveMessage}
      </div>
    </div>
  );
}
