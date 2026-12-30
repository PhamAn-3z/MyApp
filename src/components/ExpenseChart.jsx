import { useMemo, useState } from 'react';
import { formatVND, getCurrentMonth, getTodayISO } from '../utils.js';

const RANGES = [
  { id: 'day', label: 'Ngày' },
  { id: 'week', label: 'Tuần' },
  { id: 'month', label: 'Tháng' },
  { id: 'year', label: 'Năm' },
];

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
  const [includeInternal, setIncludeInternal] = useState(false);
  const [hoveredKey, setHoveredKey] = useState('');
  const [selectedKey, setSelectedKey] = useState('');

  // Lọc bỏ "Chuyển nội bộ" nếu người dùng chưa bật (tránh cột nạp tiền làm lùn hết cột chi tiêu thật)
  const sourceTx = useMemo(() => {
    if (includeInternal) return transactions;
    return transactions.filter((tx) => tx.category !== 'Chuyển nội bộ');
  }, [transactions, includeInternal]);

  const chartData = useMemo(() => {
    const [selYearStr, selMonthStr] = selectedMonth.split('-');
    const selYear = Number(selYearStr);
    const selMonthNum = Number(selMonthStr);

    if (range === 'day') {
      const daysInMonth = new Date(selYear, selMonthNum, 0).getDate();
      const buckets = [];
      const byDay = Object.create(null);

      for (let d = 1; d <= daysInMonth; d += 1) {
        const dd = String(d).padStart(2, '0');
        const iso = `${selectedMonth}-${dd}`;
        const bucket = {
          key: iso,
          label: d === 1 || (d % 5 === 0 && daysInMonth - d >= 2) || d === daysInMonth ? String(d) : '',
          fullLabel: `${dd}/${selMonthStr}/${selYearStr}`,
          income: 0,
          expense: 0,
          isCurrent: iso === getTodayISO(),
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
      };
    }

    if (range === 'week') {
      // 8 tuần liên tiếp kết thúc tại tuần hiện tại (nếu đang xem tháng hiện tại) hoặc cuối tháng đang xem
      const anchorISO =
        selectedMonth === getCurrentMonth()
          ? getTodayISO()
          : toISODate(new Date(selYear, selMonthNum, 0));

      const lastMonday = getMondayOf(anchorISO);
      const buckets = [];

      for (let i = 7; i >= 0; i -= 1) {
        const start = new Date(lastMonday);
        start.setDate(lastMonday.getDate() - i * 7);
        const end = new Date(start);
        end.setDate(start.getDate() + 6);

        const startISO = toISODate(start);
        const endISO = toISODate(end);
        buckets.push({
          key: startISO,
          startISO,
          endISO,
          label: formatDM(startISO),
          fullLabel: `Tuần ${formatDM(startISO)} – ${formatDM(endISO)}`,
          income: 0,
          expense: 0,
          isCurrent: i === 0,
          targetMonth: endISO.slice(0, 7),
        });
      }

      for (const tx of sourceTx) {
        if (!tx.date) continue;
        for (const b of buckets) {
          if (tx.date >= b.startISO && tx.date <= b.endISO) {
            if (tx.type === 'income') b.income += tx.amount;
            else b.expense += tx.amount;
            break;
          }
        }
      }

      return {
        periodTitle: '8 tuần gần nhất',
        buckets,
        dense: false,
      };
    }

    if (range === 'month') {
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
      };
    }

    // range === 'year'
    const currentYear = Number(getCurrentMonth().slice(0, 4));
    const yearSet = new Set([currentYear - 2, currentYear - 1, currentYear, selYear]);
    for (const tx of sourceTx) {
      const y = Number(tx.date?.slice(0, 4));
      if (Number.isFinite(y) && y >= 2000) yearSet.add(y);
    }

    const sortedYears = Array.from(yearSet).sort((a, b) => a - b);
    const byYear = Object.create(null);
    const buckets = sortedYears.map((y) => {
      const yStr = String(y);
      const bucket = {
        key: yStr,
        label: yStr,
        fullLabel: `Năm ${yStr}`,
        income: 0,
        expense: 0,
        isCurrent: yStr === selYearStr,
        targetMonth: `${yStr}-${selMonthStr}`,
      };
      byYear[yStr] = bucket;
      return bucket;
    });

    for (const tx of sourceTx) {
      const b = byYear[tx.date?.slice(0, 4)];
      if (!b) continue;
      if (tx.type === 'income') b.income += tx.amount;
      else b.expense += tx.amount;
    }

    return {
      periodTitle: 'Theo từng năm',
      buckets,
      dense: false,
    };
  }, [sourceTx, range, selectedMonth]);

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

  function handleBucketClick(bucket) {
    setSelectedKey((prev) => (prev === bucket.key ? '' : bucket.key));
    if ((range === 'month' || range === 'year') && bucket.targetMonth && onSelectMonth) {
      onSelectMonth(bucket.targetMonth);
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

      {/* Thanh hiển thị số liệu chính xác (cố định 1 dòng, hỗ trợ chạm trên iPhone & hover trên Windows) */}
      <div className="chart-focus-bar" aria-live="polite">
        <span className="chart-focus-label">
          {focusedBucket ? focusedBucket.fullLabel : chartData.periodTitle}
        </span>
        <div className="chart-focus-nums">
          <strong className="day-total-in">
            +{formatVND(focusedBucket ? focusedBucket.income : totalIncome)}
          </strong>
          <strong className="day-total-out">
            −{formatVND(focusedBucket ? focusedBucket.expense : totalExpense)}
          </strong>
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
          <div className={`chart-canvas is-range-${range} ${chartData.dense ? 'is-dense' : ''}`}>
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
                    <span className="chart-x-label">{bucket.label}</span>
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
