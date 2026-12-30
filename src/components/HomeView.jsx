import { useEffect, useId, useMemo, useState } from 'react';
import { parseQuickInput } from '../../shared/quickParser.js';
import {
  createCloudTransactions,
  fetchCloudDocs,
  fetchCloudTransactions,
  loadSavedPin,
  saveCloudDoc,
  submitQuickCloud,
} from '../api.js';
import { DOCS_STORAGE_KEY, MINDMAP_STORAGE_KEY, STORAGE_KEY } from '../constants.js';
import { formatDateVN, formatVND, getCurrentMonth, getTodayISO } from '../utils.js';

function loadStoredList(key) {
  try {
    const raw = localStorage.getItem(key);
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

function formatShortTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (iso === getTodayISO()) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  return formatDateVN(iso).slice(0, 5);
}

export default function HomeView({ onOpenExpense, onOpenMindmap, onOpenDocs }) {
  const [transactions, setTransactions] = useState(() => loadStoredList(STORAGE_KEY));
  const [docs, setDocs] = useState(() => loadStoredList(DOCS_STORAGE_KEY));
  const [maps, setMaps] = useState(() => loadStoredList(MINDMAP_STORAGE_KEY));
  const [cloudReady, setCloudReady] = useState(() => Boolean(loadSavedPin()));

  const [quickText, setQuickText] = useState('');
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickMsg, setQuickMsg] = useState(null); // { kind: 'ok' | 'err', text }

  const [newMapTitle, setNewMapTitle] = useState('');
  const quickInputId = useId();
  const newMapInputId = useId();

  // Nếu đã lưu Mã PIN Cloud -> âm thầm đồng bộ Chi tiêu & Tài liệu mới nhất khi mở Trang chủ
  useEffect(() => {
    const pin = loadSavedPin();
    if (!pin) return;

    let cancelled = false;
    Promise.all([
      fetchCloudTransactions(pin).catch(() => null),
      fetchCloudDocs(pin).catch(() => null),
    ]).then(([txRes, docRes]) => {
      if (cancelled) return;

      if (txRes && Array.isArray(txRes.transactions) && txRes.transactions.length > 0) {
        setTransactions(txRes.transactions);
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(txRes.transactions));
        } catch {
          // ignore
        }
      }

      if (docRes && Array.isArray(docRes.docs) && docRes.docs.length > 0) {
        setDocs(docRes.docs);
        try {
          localStorage.setItem(DOCS_STORAGE_KEY, JSON.stringify(docRes.docs));
        } catch {
          // ignore
        }
      }

      setCloudReady(Boolean(txRes || docRes));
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
      .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));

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

  const recentDocs = useMemo(
    () => docs.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 4),
    [docs],
  );

  async function handleQuickAdd(e) {
    e.preventDefault();
    const raw = quickText.trim();
    if (!raw || quickBusy) return;

    const today = getTodayISO();
    const pin = loadSavedPin();
    const parsed = parseQuickInput(raw, today);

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

  function handleQuickCreateDoc() {
    const now = Date.now();
    const newDoc = {
      id: crypto.randomUUID ? crypto.randomUUID() : `doc-${now}`,
      title: '',
      content: '<p><br></p>',
      excerpt: '',
      createdAt: now,
      updatedAt: now,
    };
    const nextDocs = [newDoc, ...docs];
    setDocs(nextDocs);
    try {
      localStorage.setItem(DOCS_STORAGE_KEY, JSON.stringify(nextDocs));
    } catch {
      // ignore
    }
    const pin = loadSavedPin();
    if (pin) {
      saveCloudDoc(pin, newDoc).catch(() => {});
    }
    onOpenDocs(newDoc.id);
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
            onClick={handleQuickCreateDoc}
          >
            + Tài liệu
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

      {/* Lưới 2 cột: Chi tiêu bên trái · Tài liệu & Mindmap bên phải */}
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

        <div className="home-side-col">
          {/* Thẻ 2: Tài liệu gần đây */}
          <section className="panel home-card" aria-labelledby="home-docs-heading">
            <div className="home-card-head">
              <div className="home-card-title-wrap">
                <h3 id="home-docs-heading" className="panel-title">
                  Tài liệu
                </h3>
                <span className="history-count">{docs.length}</span>
              </div>
              <button
                type="button"
                className="btn-link-reset"
                onClick={() => onOpenDocs()}
              >
                Mở tất cả →
              </button>
            </div>

            {recentDocs.length > 0 ? (
              <ul className="home-mm-list">
                {recentDocs.map((doc) => (
                  <li key={doc.id}>
                    <button
                      type="button"
                      className="home-doc-item"
                      onClick={() => onOpenDocs(doc.id)}
                    >
                      <div className="home-doc-top">
                        <span className="home-mm-name">{doc.title || 'Chưa có tiêu đề'}</span>
                        <span className="home-mm-count">{formatShortTime(doc.updatedAt)}</span>
                      </div>
                      {doc.excerpt && <span className="home-doc-excerpt">{doc.excerpt}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="empty-state">Chưa có tài liệu nào.</p>
            )}

            <button
              type="button"
              className="btn-secondary-sm home-new-doc-btn"
              onClick={handleQuickCreateDoc}
            >
              + Trang mới
            </button>
          </section>

          {/* Thẻ 3: Mindmap gần đây */}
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
                {maps.slice(0, 4).map((m) => {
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
    </div>
  );
}
