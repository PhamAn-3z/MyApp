import { useEffect, useId, useMemo, useState } from 'react';
import { parseQuickInput } from '../../shared/quickParser.js';
import {
  createCloudTransactions,
  fetchCloudDocs,
  fetchCloudMindmaps,
  fetchCloudTransactions,
  loadSavedPin,
  saveCloudDoc,
  saveCloudMindmap,
  submitQuickCloud,
} from '../api.js';
import { DOCS_STORAGE_KEY, STORAGE_KEY } from '../constants.js';
import {
  countMindmapNodes,
  createGraphMap,
  loadStoredMindmapFolders,
  loadStoredMindmaps,
  mergeMindmapFoldersByTimestamp,
  mergeMindmapsByTimestamp,
  saveStoredMindmapFolders,
  saveStoredMindmaps,
} from '../mindmapGraph.js';
import {
  formatDateVN,
  formatDayGroupLabel,
  formatVND,
  getCurrentMonth,
  getTodayISO,
} from '../utils.js';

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
  const [maps, setMaps] = useState(() => loadStoredMindmaps());
  const [folders, setFolders] = useState(() => loadStoredMindmapFolders());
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
      fetchCloudMindmaps(pin).catch(() => null),
    ]).then(([txRes, docRes, mapRes]) => {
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

      if (mapRes && Array.isArray(mapRes.mindmaps) && mapRes.mindmaps.length > 0) {
        const mergedMaps = mergeMindmapsByTimestamp(loadStoredMindmaps(), mapRes.mindmaps);
        setMaps(mergedMaps);
        saveStoredMindmaps(mergedMaps);
      }

      if (mapRes && Array.isArray(mapRes.folders)) {
        const mergedFolders = mergeMindmapFoldersByTimestamp(
          loadStoredMindmapFolders(),
          mapRes.folders,
        );
        setFolders(mergedFolders);
        saveStoredMindmapFolders(mergedFolders);
      }

      setCloudReady(Boolean(txRes || docRes || mapRes));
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
    const todayISO = getTodayISO();
    const inMonth = transactions.filter(
      (tx) => tx.type !== 'income' && tx.date && tx.date.startsWith(currentMonth),
    );

    let today = 0;
    let monthTotal = 0;
    const byDay = Object.create(null);

    for (const tx of inMonth) {
      monthTotal += tx.amount;
      if (tx.date === todayISO) today += tx.amount;
      if (!byDay[tx.date]) byDay[tx.date] = { date: tx.date, total: 0, count: 0 };
      byDay[tx.date].total += tx.amount;
      byDay[tx.date].count += 1;
    }

    const elapsedDays = Math.max(1, Number(todayISO.slice(8, 10)));
    const recentDays = Object.values(byDay)
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 4);

    return {
      today,
      dailyAvg: monthTotal > 0 ? Math.round(monthTotal / elapsedDays) : 0,
      monthTotal,
      recentDays,
    };
  }, [transactions, currentMonth]);

  const recentDocs = useMemo(
    () => docs.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 4),
    [docs],
  );

  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);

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
      const noteSuffix = newItem.note ? ` · ${newItem.note}` : '';
      setQuickMsg({
        kind: 'ok',
        text: `Đã lưu: ${formatVND(newItem.amount)}${noteSuffix}`,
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
      aiVisible: false,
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

    const newMap = createGraphMap(trimmed, { withInitialNode: true });
    const nextMaps = [newMap, ...maps];
    setMaps(nextMaps);
    saveStoredMindmaps(nextMaps);

    const pin = loadSavedPin();
    if (pin) {
      saveCloudMindmap(pin, newMap).catch(() => {});
    }

    setNewMapTitle('');
    onOpenMindmap(newMap.id);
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
            <div className="home-money-box is-expense">
              <span className="home-money-label">Hôm nay</span>
              <strong className="home-money-val">{formatVND(monthStats.today)}</strong>
            </div>
            <div className="home-money-box is-balance">
              <span className="home-money-label">TB / ngày</span>
              <strong className="home-money-val">{formatVND(monthStats.dailyAvg)}</strong>
            </div>
            <div className="home-money-box is-month">
              <span className="home-money-label">Tháng {monthLabel}</span>
              <strong className="home-money-val">{formatVND(monthStats.monthTotal)}</strong>
            </div>
          </div>

          <form className="home-mini-form" onSubmit={handleQuickAdd}>
            <label htmlFor={quickInputId} className="visually-hidden">
              Ghi nhanh khoản chi
            </label>
            <input
              id={quickInputId}
              type="text"
              enterKeyHint="send"
              autoComplete="off"
              placeholder="Ghi nhanh: 45k phở · 60k xăng..."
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

          {monthStats.recentDays.length > 0 ? (
            <ul className="home-recent-list">
              {monthStats.recentDays.map((day) => (
                <li key={day.date} className="home-recent-row">
                  <div className="home-recent-left">
                    <span className="home-recent-cat">{formatDayGroupLabel(day.date)}</span>
                    <span className="home-recent-note">{day.count} lượt</span>
                  </div>
                  <div className="home-recent-right">
                    <strong className="tx-amount is-expense">{formatVND(day.total)}</strong>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="empty-state">Chưa có khoản chi trong tháng này.</p>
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
                onClick={() => onOpenMindmap('', { resetToLibrary: true })}
              >
                Mở tất cả →
              </button>
            </div>

            {maps.length > 0 ? (
              <ul className="home-mm-list">
                {maps.slice(0, 4).map((m) => {
                  const nodeCount = countMindmapNodes(m);
                  const mapFolder = m.folderId ? folderById.get(m.folderId) || null : null;
                  return (
                    <li key={m.id}>
                      <button
                        type="button"
                        className="home-mm-item"
                        onClick={() => onOpenMindmap(m.id)}
                      >
                        <span
                          className="home-mm-dot"
                          style={mapFolder ? { backgroundColor: mapFolder.color } : undefined}
                          aria-hidden="true"
                        />
                        <span className="home-mm-name">{m.name}</span>
                        {mapFolder && (
                          <span className="home-mm-folder">{mapFolder.name}</span>
                        )}
                        <span className="home-mm-count">{nodeCount} nút</span>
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
