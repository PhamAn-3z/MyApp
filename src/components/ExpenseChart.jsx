import { useEffect, useMemo, useState } from 'react';
import {
  formatDayGroupLabel,
  formatVND,
  getCurrentMonth,
  getDaySessionId,
  getTodayISO,
} from '../utils.js';

const RANGES = [
  { id: 'day', label: 'Ngày' },
  { id: 'week', label: 'Tuần' },
  { id: 'month', label: 'Tháng' },
  { id: 'year', label: 'Năm' },
];

// 4 khung giờ trong ngày theo nhịp sinh hoạt
const DAY_SESSIONS = [
  { key: 'sang', label: 'Sáng', subLabel: '5h–10h', fullLabel: 'Sáng · 5h–10h' },
  { key: 'trua', label: 'Trưa', subLabel: '10h–15h', fullLabel: 'Trưa · 10h–15h' },
  { key: 'toi', label: 'Tối', subLabel: '15h–22h30', fullLabel: 'Tối · 15h–22h30' },
  { key: 'dem', label: 'Đêm', subLabel: '22h30–5h', fullLabel: 'Đêm · 22h30–5h' },
];

const WEEKDAY_SHORT = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const WEEKDAY_FULL = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ nhật'];

// Định dạng gọn trục tung: 500000 -> "500k", 2500000 -> "2.5tr"
function formatAxisValue(num) {
  if (!num || num <= 0) return '0';
  if (num >= 1_000_000) {
    const m = num / 1_000_000;
    return `${m >= 10 || Number.isInteger(m) ? Math.round(m) : m.toFixed(1)}tr`;
  }
  if (num >= 1_000) {
    return `${Math.round(num / 1_000)}k`;
  }
  return String(Math.round(num));
}

// Làm tròn đỉnh trục tung lên một mốc "đẹp" (1, 2, 5 × 10^n) để các cột cân đối dễ đọc
function getNiceMax(rawMax) {
  if (!rawMax || rawMax <= 0) return 100_000;
  const exp = Math.floor(Math.log10(rawMax));
  const base = Math.pow(10, exp);
  const ratio = rawMax / base;
  if (ratio <= 1) return base;
  if (ratio <= 2) return 2 * base;
  if (ratio <= 5) return 5 * base;
  return 10 * base;
}

function toISODate(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDM(iso) {
  const [, m, d] = iso.split('-');
  return `${d}/${m}`;
}

function shiftDays(isoDate, delta) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return toISODate(new Date(y, m - 1, d + delta));
}

function shiftMonth(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(y, m - 1 + delta, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

// Lấy ngày Thứ Hai của tuần chứa isoDate
function getMondayOf(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const day = dt.getDay(); // 0 = CN, 1 = T2...
  const diff = day === 0 ? -6 : 1 - day;
  dt.setDate(dt.getDate() + diff);
  return dt;
}

export default function ExpenseChart({ transactions, selectedMonth, onSelectMonth }) {
  const [range, setRange] = useState('month'); // 'day' | 'week' | 'month' | 'year'
  const [selectedDate, setSelectedDate] = useState(getTodayISO);
  const [includeInternal, setIncludeInternal] = useState(false);
  const [hoveredKey, setHoveredKey] = useState('');
  const [selectedKey, setSelectedKey] = useState('');

  // Lọc bỏ "Chuyển nội bộ" nếu người dùng chưa bật (tránh cột nạp tiền làm lùn hết cột chi tiêu thật)
  const sourceTx = useMemo(() => {
    if (includeInternal) return transactions;
    return transactions.filter((tx) => tx.category !== 'Chuyển nội bộ');
  }, [transactions, includeInternal]);

  // Khi người dùng đổi tháng ở thanh chọn trên cùng, tự kéo selectedDate sang tháng đó
  useEffect(() => {
    if (selectedDate.startsWith(selectedMonth)) return;
    if (selectedMonth === getCurrentMonth()) {
      setSelectedDate(getTodayISO());
      return;
    }
    let latestInMonth = '';
    for (const tx of transactions) {
      if (tx.date?.startsWith(selectedMonth) && tx.date > latestInMonth) {
        latestInMonth = tx.date;
      }
    }
    setSelectedDate(latestInMonth || `${selectedMonth}-01`);
  }, [selectedMonth, selectedDate, transactions]);

  const chartData = useMemo(() => {
    const todayISO = getTodayISO();
    const [selYearStr, selMonthStr] = selectedMonth.split('-');
    const selYear = Number(selYearStr);
    const selMonthNum = Number(selMonthStr);

    // 1. NGÀY: 4 buổi trong 1 ngày (Sáng 5h–10h · Trưa 10h–15h · Tối 15h–22h30 · Đêm 22h30–5h)
    if (range === 'day') {
      const currentSession = selectedDate === todayISO ? getDaySessionId(Date.now()) : '';
      const bySession = Object.create(null);
      const buckets = DAY_SESSIONS.map((s) => {
        const bucket = {
          key: s.key,
          label: s.label,
          subLabel: s.subLabel,
          fullLabel: s.fullLabel,
          income: 0,
          expense: 0,
          isCurrent: s.key === currentSession,
        };
        bySession[s.key] = bucket;
        return bucket;
      });

      for (const tx of sourceTx) {
        if (tx.date !== selectedDate) continue;
        const sessionId = getDaySessionId(tx.createdAt);
        const b = bySession[sessionId];
        if (!b) continue;
        if (tx.type === 'income') b.income += tx.amount;
        else b.expense += tx.amount;
      }

      return {
        periodTitle: formatDayGroupLabel(selectedDate),
        buckets,
        dense: false,
        hasSubLabels: true,
        prevAria: 'Ngày trước',
        nextAria: 'Ngày sau',
      };
    }

    // 2. TUẦN: 7 ngày từ Thứ 2 đến Chủ Nhật của tuần chứa selectedDate
    if (range === 'week') {
      const monday = getMondayOf(selectedDate);
      const buckets = [];
      const byDay = Object.create(null);

      for (let i = 0; i < 7; i += 1) {
        const dt = new Date(monday);
        dt.setDate(monday.getDate() + i);
        const iso = toISODate(dt);
        const bucket = {
          key: iso,
          label: WEEKDAY_SHORT[i],
          subLabel: formatDM(iso),
          fullLabel: `${WEEKDAY_FULL[i]} · ${formatDM(iso)}/${iso.slice(0, 4)}`,
          income: 0,
          expense: 0,
          isCurrent: iso === todayISO,
          targetDate: iso,
        };
        buckets.push(bucket);
        byDay[iso] = bucket;
      }

      for (const tx of sourceTx) {
        const b = byDay[tx.date];
        if (!b) continue;
        if (tx.type === 'income') b.income += tx.amount;
        else b.expense += tx.amount;
      }

      const startISO = buckets[0].key;
      const endISO = buckets[6].key;
      const endYear = endISO.slice(0, 4);
      const titleYear = endYear !== todayISO.slice(0, 4) ? `/${endYear}` : '';

      return {
        periodTitle: `Tuần ${formatDM(startISO)} – ${formatDM(endISO)}${titleYear}`,
        buckets,
        dense: false,
        hasSubLabels: true,
        prevAria: 'Tuần trước',
        nextAria: 'Tuần sau',
      };
    }

    // 3. THÁNG: từng ngày 1..31 trong tháng đang chọn
    if (range === 'month') {
      const daysInMonth = new Date(selYear, selMonthNum, 0).getDate();
      const buckets = [];
      const byDay = Object.create(null);

      for (let d = 1; d <= daysInMonth; d += 1) {
        const dd = String(d).padStart(2, '0');
        const iso = `${selectedMonth}-${dd}`;
        const bucket = {
          key: iso,
          label:
            d === 1 || (d % 5 === 0 && daysInMonth - d >= 2) || d === daysInMonth ? String(d) : '',
          fullLabel: `${dd}/${selMonthStr}/${selYearStr}`,
          income: 0,
          expense: 0,
          isCurrent: iso === todayISO,
          targetDate: iso,
        };
        buckets.push(bucket);
        byDay[iso] = bucket;
      }

      for (const tx of sourceTx) {
        const b = byDay[tx.date];
        if (!b) continue;
        if (tx.type === 'income') b.income += tx.amount;
        else b.expense += tx.amount;
      }

      return {
        periodTitle: `Tháng ${selMonthStr}/${selYearStr}`,
        buckets,
        dense: true,
        hasSubLabels: false,
        prevAria: 'Tháng trước',
        nextAria: 'Tháng sau',
      };
    }

    // 4. NĂM: 12 tháng T1..T12 của năm đang chọn
    const buckets = [];
    const byMonth = Object.create(null);

    for (let m = 1; m <= 12; m += 1) {
      const mm = String(m).padStart(2, '0');
      const ym = `${selYearStr}-${mm}`;
      const bucket = {
        key: ym,
        label: `T${m}`,
        fullLabel: `Tháng ${mm}/${selYearStr}`,
        income: 0,
        expense: 0,
        isCurrent: ym === selectedMonth,
        targetMonth: ym,
      };
      buckets.push(bucket);
      byMonth[ym] = bucket;
    }

    for (const tx of sourceTx) {
      if (!tx.date) continue;
      const b = byMonth[tx.date.slice(0, 7)];
      if (!b) continue;
      if (tx.type === 'income') b.income += tx.amount;
      else b.expense += tx.amount;
    }

    return {
      periodTitle: `Năm ${selYearStr}`,
      buckets,
      dense: false,
      hasSubLabels: false,
      prevAria: 'Năm trước',
      nextAria: 'Năm sau',
    };
  }, [sourceTx, range, selectedDate, selectedMonth]);

  const { maxVal, totalIncome, totalExpense } = useMemo(() => {
    let peak = 0;
    let inc = 0;
    let exp = 0;
    for (const b of chartData.buckets) {
      if (b.income > peak) peak = b.income;
      if (b.expense > peak) peak = b.expense;
      inc += b.income;
      exp += b.expense;
    }
    return {
      maxVal: getNiceMax(peak),
      totalIncome: inc,
      totalExpense: exp,
    };
  }, [chartData.buckets]);

  const activeKey = hoveredKey || selectedKey;
  const focusedBucket = chartData.buckets.find((b) => b.key === activeKey) || null;
  const selectedBucket = chartData.buckets.find((b) => b.key === selectedKey) || null;

  function openDayDetail(isoDate) {
    setSelectedDate(isoDate);
    if (onSelectMonth && !isoDate.startsWith(selectedMonth)) {
      onSelectMonth(isoDate.slice(0, 7));
    }
    setRange('day');
    setHoveredKey('');
    setSelectedKey('');
  }

  function openMonthDetail(ym) {
    if (onSelectMonth) onSelectMonth(ym);
    setRange('month');
    setHoveredKey('');
    setSelectedKey('');
  }

  function handleStep(delta) {
    setHoveredKey('');
    setSelectedKey('');

    if (range === 'day') {
      const nextISO = shiftDays(selectedDate, delta);
      setSelectedDate(nextISO);
      if (onSelectMonth && !nextISO.startsWith(selectedMonth)) {
        onSelectMonth(nextISO.slice(0, 7));
      }
      return;
    }

    if (range === 'week') {
      const nextISO = shiftDays(selectedDate, delta * 7);
      setSelectedDate(nextISO);
      if (onSelectMonth && !nextISO.startsWith(selectedMonth)) {
        onSelectMonth(nextISO.slice(0, 7));
      }
      return;
    }

    if (range === 'month') {
      if (onSelectMonth) onSelectMonth(shiftMonth(selectedMonth, delta));
      return;
    }

    // range === 'year'
    const [yStr, mStr] = selectedMonth.split('-');
    if (onSelectMonth) onSelectMonth(`${Number(yStr) + delta}-${mStr}`);
  }

  function handleJumpToday() {
    const today = getTodayISO();
    setSelectedDate(today);
    if (onSelectMonth && !today.startsWith(selectedMonth)) {
      onSelectMonth(today.slice(0, 7));
    }
    setHoveredKey('');
    setSelectedKey('');
  }

  function handleBucketClick(bucket) {
    setSelectedKey((prev) => (prev === bucket.key ? '' : bucket.key));
    if (range === 'year' && bucket.targetMonth && onSelectMonth) {
      onSelectMonth(bucket.targetMonth);
    }
  }

  function handleBucketDoubleClick(bucket) {
    if ((range === 'week' || range === 'month') && bucket.targetDate) {
      openDayDetail(bucket.targetDate);
    } else if (range === 'year' && bucket.targetMonth) {
      openMonthDetail(bucket.targetMonth);
    }
  }

  const todayISO = getTodayISO();
  const showTodayJump =
    (range === 'day' && selectedDate !== todayISO) ||
    (range === 'week' && !chartData.buckets.some((b) => b.key === todayISO));

  let drillAction = null;
  if (selectedBucket) {
    if ((range === 'week' || range === 'month') && selectedBucket.targetDate) {
      drillAction = {
        label: 'Xem buổi',
        onClick: () => openDayDetail(selectedBucket.targetDate),
      };
    } else if (range === 'year' && selectedBucket.targetMonth) {
      drillAction = {
        label: 'Xem ngày',
        onClick: () => openMonthDetail(selectedBucket.targetMonth),
      };
    }
  }

  return (
    <section className="panel panel-wide chart-panel" aria-labelledby="chart-heading">
      <div className="chart-head">
        <div className="chart-title-wrap">
          <h2 id="chart-heading" className="panel-title">
            Biểu đồ dòng tiền
          </h2>
          <div className="chart-legend" aria-hidden="true">
            <span className="legend-item">
              <span className="legend-dot is-income" />
              Thu
            </span>
            <span className="legend-item">
              <span className="legend-dot is-expense" />
              Chi
            </span>
          </div>
        </div>

        <div className="chart-controls">
          <label className="chart-internal-toggle">
            <input
              type="checkbox"
              checked={includeInternal}
              onChange={(e) => setIncludeInternal(e.target.checked)}
            />
            <span>Gồm nội bộ</span>
          </label>

          <div className="chart-range-pills" role="group" aria-label="Khung thời gian biểu đồ">
            {RANGES.map((r) => (
              <button
                key={r.id}
                type="button"
                className={`chart-range-pill ${range === r.id ? 'is-active' : ''}`}
                aria-pressed={range === r.id}
                onClick={() => {
                  setRange(r.id);
                  setHoveredKey('');
                  setSelectedKey('');
                }}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Thanh điều hướng kỳ & hiển thị số liệu chính xác */}
      <div className="chart-focus-bar" aria-live="polite">
        <div className="chart-period-nav">
          <button
            type="button"
            className="chart-step-btn"
            onClick={() => handleStep(-1)}
            aria-label={chartData.prevAria}
            title={chartData.prevAria}
          >
            ‹
          </button>
          <span className={`chart-focus-label ${focusedBucket ? 'is-focused' : ''}`}>
            {focusedBucket ? focusedBucket.fullLabel : chartData.periodTitle}
          </span>
          <button
            type="button"
            className="chart-step-btn"
            onClick={() => handleStep(1)}
            aria-label={chartData.nextAria}
            title={chartData.nextAria}
          >
            ›
          </button>
          {showTodayJump && (
            <button type="button" className="chart-mini-btn" onClick={handleJumpToday}>
              Hôm nay
            </button>
          )}
        </div>

        <div className="chart-focus-right">
          <div className="chart-focus-nums">
            <strong className="day-total-in">
              +{formatVND(focusedBucket ? focusedBucket.income : totalIncome)}
            </strong>
            <strong className="day-total-out">
              −{formatVND(focusedBucket ? focusedBucket.expense : totalExpense)}
            </strong>
          </div>

          {drillAction && (
            <button type="button" className="chart-drill-btn" onClick={drillAction.onClick}>
              {drillAction.label} ›
            </button>
          )}
        </div>
      </div>

      {/* Vùng vẽ cột CSS thuần */}
      <div className="chart-body">
        <div className="chart-y-axis" aria-hidden="true">
          <span>{formatAxisValue(maxVal)}</span>
          <span>{formatAxisValue(maxVal / 2)}</span>
          <span>0</span>
        </div>

        <div className="chart-scroll">
          <div
            className={`chart-canvas is-range-${range} ${chartData.dense ? 'is-dense' : ''} ${chartData.hasSubLabels ? 'has-sublabels' : ''}`}
          >
            <div className="chart-gridlines" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>

            <div className="chart-cols">
              {chartData.buckets.map((bucket) => {
                const incPct = bucket.income > 0 ? Math.max(2, (bucket.income / maxVal) * 100) : 0;
                const expPct =
                  bucket.expense > 0 ? Math.max(2, (bucket.expense / maxVal) * 100) : 0;
                const isSelected = activeKey === bucket.key;

                return (
                  <button
                    key={bucket.key}
                    type="button"
                    className={`chart-col ${bucket.isCurrent ? 'is-current' : ''} ${isSelected ? 'is-selected' : ''}`}
                    onPointerEnter={(e) => {
                      if (e.pointerType === 'mouse') setHoveredKey(bucket.key);
                    }}
                    onPointerLeave={(e) => {
                      if (e.pointerType === 'mouse') setHoveredKey('');
                    }}
                    onFocus={(e) => {
                      try {
                        if (e.currentTarget.matches(':focus-visible')) setHoveredKey(bucket.key);
                      } catch {
                        setHoveredKey(bucket.key);
                      }
                    }}
                    onBlur={() => setHoveredKey('')}
                    onClick={() => handleBucketClick(bucket)}
                    onDoubleClick={() => handleBucketDoubleClick(bucket)}
                    aria-label={`${bucket.fullLabel}: Thu ${formatVND(bucket.income)}, Chi ${formatVND(bucket.expense)}`}
                  >
                    <span className="chart-bars" aria-hidden="true">
                      <span
                        className={`chart-bar is-income ${bucket.income > 0 ? 'has-val' : ''}`}
                        style={{ height: `${incPct}%` }}
                      />
                      <span
                        className={`chart-bar is-expense ${bucket.expense > 0 ? 'has-val' : ''}`}
                        style={{ height: `${expPct}%` }}
                      />
                    </span>
                    <span className="chart-x-wrap">
                      <span className="chart-x-label">{bucket.label}</span>
                      {bucket.subLabel && (
                        <span className="chart-x-sub">{bucket.subLabel}</span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
