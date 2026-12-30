import { useEffect, useId, useMemo, useState } from 'react';
import { parseQuickInput } from '../../shared/quickParser.js';
import {
  createCloudTransactions,
  fetchCloudTransactions,
  loadSavedPin,
  submitQuickCloud,
} from '../api.js';
import { MINDMAP_STORAGE_KEY, STORAGE_KEY } from '../constants.js';
import { formatDateVN, formatVND, getCurrentMonth, getTodayISO } from '../utils.js';

function loadStoredTransactions() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function loadStoredMindmaps() {
  try {
    const raw = localStorage.getItem(MINDMAP_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function countTreeNodes(node) {
  if (!node) return 0;
  let total = 1;
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      total += countTreeNodes(child);
    }
  }
  return total;
}

function getGreetingByHour() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Chào buổi sáng';
  if (hour < 18) return 'Chào buổi chiều';
  return 'Chào buổi tối';
}

function formatTodayHeader() {
  return new Intl.DateTimeFormat('vi-VN', {
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
  }).format(new Date());
}

export default function HomeView({ onOpenExpense, onOpenMindmap }) {
  const [transactions, setTransactions] = useState(loadStoredTransactions);
  const [maps, setMaps] = useState(loadStoredMindmaps);
  const [cloudReady, setCloudReady] = useState(() => Boolean(loadSavedPin()));

  const [quickText, setQuickText] = useState('');
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickMsg, setQuickMsg] = useState(null); // { kind: 'ok' | 'err', text }

  const [newMapTitle, setNewMapTitle] = useState('');
  const quickInputId = useId();
  const newMapInputId = useId();

  // Nếu đã lưu Mã PIN Cloud -> âm thầm đồng bộ dữ liệu mới nhất khi mở Trang chủ
  useEffect(() => {
    const pin = loadSavedPin();
    if (!pin) return;

    let cancelled = false;
    fetchCloudTransactions(pin)
      .then((res) => {
        if (cancelled) return;
        const cloudItems = Array.isArray(res.transactions) ? res.transactions : [];
        if (cloudItems.length > 0) {
          setTransactions(cloudItems);
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(cloudItems));
          } catch {
            // ignore
          }
        }
        setCloudReady(true);
      })
      .catch(() => {
        if (!cancelled) setCloudReady(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!quickMsg) return undefined;
    const t = window.setTimeout(() => setQuickMsg(null), 3500);
    return () => window.clearTimeout(t);
  }, [quickMsg]);

  const currentMonth = getCurrentMonth();
  const monthLabel = currentMonth.split('-').reverse().join('/');

  const monthStats = useMemo(() => {
    const inMonth = transactions
      .filter((tx) => tx.date && tx.date.startsWith(currentMonth))
      .slice()
      .sort((a, b) => (b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0)));

    let income = 0;
    let expense = 0;
    for (const tx of inMonth) {
      if (tx.type === 'income') income += tx.amount;
      else expense += tx.amount;
    }

    return {
      income,
      expense,
      balance: income - expense,
      recent: inMonth.slice(0, 4),
    };
  }, [transactions, currentMonth]);

  async function handleQuickAdd(e) {
    e.preventDefault();
    const raw = quickText.trim();
    if (!raw || quickBusy) return;

    const today = getTodayISO();
    const pin = loadSavedPin();
    const parsed = parseQuickInput(raw, today);

    // Câu đơn -> JS thuần (0ms, 0 token)
    if (parsed.ok) {
      const newItem = {
        id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
        ...parsed.item,
        createdAt: Date.now(),
      };
      const nextList = [newItem, ...transactions];
      setTransactions(nextList);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(nextList));
      } catch {
        // ignore
      }
      setQuickText('');
      const sign = newItem.type === 'income' ? '+' : '−';
      setQuickMsg({
        kind: 'ok',
        text: `Đã lưu: ${newItem.category} ${sign}${formatVND(newItem.amount)}`,
      });

      if (pin) {
        createCloudTransactions(pin, [newItem]).catch(() => {});
      }
      return;
    }

    // Câu nhiều món / chữ viết số -> gọi Worker AI nếu đã kết nối Cloud
    if (!pin) {
      onOpenExpense({ focusQuick: true });
      return;
    }

    setQuickBusy(true);
    try {
      const res = await submitQuickCloud(pin, { text: raw, today });
      const added = Array.isArray(res.items) ? res.items : [];
      if (added.length > 0) {
        const nextList = [...added, ...transactions];
        setTransactions(nextList);
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(nextList));
        } catch {
          // ignore
        }
        setQuickText('');
        setQuickMsg({ kind: 'ok', text: `✨ ${res.message || `Đã lưu ${added.length} khoản`}` });
      }
    } catch (err) {
      setQuickMsg({ kind: 'err', text: err.message || 'Không phân tích được.' });
    } finally {
      setQuickBusy(false);
    }
  }

  function handleQuickCreateMap(e) {
    e.preventDefault();
    const trimmed = newMapTitle.trim();
    if (!trimmed) return;

    const mapId = crypto.randomUUID ? crypto.randomUUID() : `map-${Date.now()}`;
    const rootId = crypto.randomUUID ? crypto.randomUUID() : `root-${Date.now()}`;
    const newMap = {
      id: mapId,
      name: trimmed,
      root: {
        id: rootId,
        title: trimmed,
        note: '',
        collapsed: false,
        children: [],
      },
    };

    const nextMaps = [newMap, ...maps];
    setMaps(nextMaps);
    try {
      localStorage.setItem(MINDMAP_STORAGE_KEY, JSON.stringify(nextMaps));
    } catch {
      // ignore
    }
    setNewMapTitle('');
    onOpenMindmap(mapId);
  }

  return (
    <div className="home-view">
      {/* Dải chào gọn + lối tắt nhanh */}
      <div className="home-top">
        <div>
          <h2 className="home-greeting">{getGreetingByHour()}</h2>
          <p className="home-date">{formatTodayHeader()}</p>
        </div>

        <div className="home-shortcuts">
          <button
            type="button"
            className="home-shortcut-btn is-primary"
            onClick={() => onOpenExpense({ focusQuick: true })}
          >
            + Ghi chi tiêu
          </button>
          <button
            type="button"
            className="home-shortcut-btn"
            onClick={() => onOpenMindmap()}
          >
            Mindmap
          </button>
        </div>
      </div>

      {/* Lưới 2 thẻ tổng quan: Chi tiêu & Mindmap */}
      <div className="home-grid">
        {/* Thẻ 1: Chi tiêu tháng hiện tại */}
        <section className="panel home-card" aria-labelledby="home-expense-heading">
          <div className="home-card-head">
            <div className="home-card-title-wrap">
              <h3 id="home-expense-heading" className="panel-title">
                Chi tiêu · {monthLabel}
              </h3>
              {cloudReady && (
                <span className="sync-dot is-ok" title="Đã đồng bộ Cloud" aria-label="Đã đồng bộ Cloud" />
              )}
            </div>
            <button
              type="button"
              className="btn-link-reset"
              onClick={() => onOpenExpense()}
            >
              Chi tiết →
            </button>
          </div>

          <div className="home-money-grid">
            <div className="home-money-box is-income">
              <span className="home-money-label">Thu</span>
              <strong className="home-money-val">{formatVND(monthStats.income)}</strong>
            </div>
            <div className="home-money-box is-expense">
              <span className="home-money-label">Chi</span>
              <strong className="home-money-val">{formatVND(monthStats.expense)}</strong>
            </div>
            <div className="home-money-box is-balance">
              <span className="home-money-label">Còn lại</span>
              <strong className={`home-money-val ${monthStats.balance < 0 ? 'is-negative' : ''}`}>
                {formatVND(monthStats.balance)}
              </strong>
            </div>
          </div>

          <form className="home-mini-form" onSubmit={handleQuickAdd}>
            <label htmlFor={quickInputId} className="visually-hidden">
              Ghi nhanh thu chi
            </label>
            <input
              id={quickInputId}
              type="text"
              enterKeyHint="send"
              autoComplete="off"
              placeholder="Ghi nhanh: phở 45k · xăng 60k..."
              value={quickText}
              onChange={(e) => setQuickText(e.target.value)}
              disabled={quickBusy}
            />
            <button
              type="submit"
              className="btn-primary home-mini-btn"
              disabled={quickBusy || !quickText.trim()}
            >
              {quickBusy ? '...' : 'Lưu'}
            </button>
          </form>

          {quickMsg && (
            <p className={`quick-feedback ${quickMsg.kind === 'err' ? 'is-err' : 'is-ok'}`} role="status">
              {quickMsg.text}
            </p>
          )}

          {monthStats.recent.length > 0 ? (
            <ul className="home-recent-list">
              {monthStats.recent.map((tx) => (
                <li key={tx.id} className="home-recent-row">
                  <div className="home-recent-left">
                    <span className="home-recent-cat">{tx.category}</span>
                    {tx.note && <span className="home-recent-note">{tx.note}</span>}
                  </div>
                  <div className="home-recent-right">
                    <strong className={`tx-amount ${tx.type === 'income' ? 'is-income' : 'is-expense'}`}>
                      {tx.type === 'income' ? '+' : '−'}
                      {formatVND(tx.amount)}
                    </strong>
                    <span className="home-recent-date">{formatDateVN(tx.date).slice(0, 5)}</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="empty-state">Chưa có giao dịch trong tháng này.</p>
          )}
        </section>

        {/* Thẻ 2: Mindmap gần đây */}
        <section className="panel home-card" aria-labelledby="home-mm-heading">
          <div className="home-card-head">
            <div className="home-card-title-wrap">
              <h3 id="home-mm-heading" className="panel-title">
                Mindmap
              </h3>
              <span className="history-count">{maps.length}</span>
            </div>
            <button
              type="button"
              className="btn-link-reset"
              onClick={() => onOpenMindmap()}
            >
              Mở tất cả →
            </button>
          </div>

          {maps.length > 0 ? (
            <ul className="home-mm-list">
              {maps.slice(0, 5).map((m) => {
                const nodeCount = countTreeNodes(m.root);
                return (
                  <li key={m.id}>
                    <button
                      type="button"
                      className="home-mm-item"
                      onClick={() => onOpenMindmap(m.id)}
                    >
                      <span className="home-mm-dot" aria-hidden="true" />
                      <span className="home-mm-name">{m.name}</span>
                      <span className="home-mm-count">{nodeCount} mục</span>
                      <span className="home-mm-arrow" aria-hidden="true">→</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="empty-state">Chưa có sơ đồ nào.</p>
          )}

          <form className="home-mini-form home-mm-create" onSubmit={handleQuickCreateMap}>
            <label htmlFor={newMapInputId} className="visually-hidden">
              Tạo mindmap mới
            </label>
            <input
              id={newMapInputId}
              type="text"
              placeholder="Tạo mindmap mới..."
              value={newMapTitle}
              onChange={(e) => setNewMapTitle(e.target.value)}
            />
            <button
              type="submit"
              className="btn-primary home-mini-btn"
              disabled={!newMapTitle.trim()}
            >
              + Tạo
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
