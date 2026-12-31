import { useMemo, useState } from 'react';
import { EXPENSE_TIERS, formatVND, getCurrentMonth, getExpenseTier, getTodayISO } from '../utils.js';

const RANGES = [
  { id: 'month', label: 'Tháng' },
  { id: 'year', label: 'Năm' },
  { id: 'all', label: 'Tất cả' },
];

const MAX_INDIVIDUAL_SEGMENTS = 12;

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

// Chia các vạch kẻ ngang tinh tế theo mốc tròn (VD: đỉnh 1tr -> mỗi vạch 100k; đỉnh 500k -> mỗi vạch 50k)
function getGridStepCount(maxVal) {
  if (maxVal <= 200_000) return 4;
  return 10;
}

function shiftMonth(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(y, m - 1 + delta, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Tạo các khúc xếp chồng trong 1 cột theo thứ tự: giao dịch lớn ở dưới (index 0) -> nhỏ ở trên.
 * - Chế độ Tháng (<= 12 GD/ngày): vẽ từng giao dịch riêng lẻ để nhìn rõ từng lượt chi.
 * - Chế độ Năm / Tất cả (hoặc ngày > 12 GD): gom theo đúng 6 bậc màu (bậc cao ở dưới -> thấp ở trên).
 */
function buildStackedSegments(items, { individual = false } = {}) {
  if (!items || items.length === 0) return [];

  if (individual && items.length <= MAX_INDIVIDUAL_SEGMENTS) {
    return items
      .slice()
      .sort((a, b) => b.amount - a.amount)
      .map((tx, idx) => ({
        key: tx.id || `tx-${idx}`,
        amount: tx.amount,
        tierId: getExpenseTier(tx.amount).id,
        separated: true,
      }));
  }

  const byTier = new Map();
  for (const tx of items) {
    const tierId = getExpenseTier(tx.amount).id;
    byTier.set(tierId, (byTier.get(tierId) || 0) + tx.amount);
  }

  return Array.from(byTier.entries())
    .sort((a, b) => b[0] - a[0]) // Bậc 6 (>1tr) ở đáy -> Bậc 1 (≤25k) trên đỉnh
    .map(([tierId, amount]) => ({
      key: `tier-${tierId}`,
      amount,
      tierId,
      separated: false,
    }));
}

export default function ExpenseChart({ transactions, selectedMonth, onSelectMonth }) {
  const [range, setRange] = useState('month'); // 'month' | 'year' | 'all'
  const [hoveredKey, setHoveredKey] = useState('');
  const [selectedKey, setSelectedKey] = useState('');

  const chartData = useMemo(() => {
    const expenses = transactions.filter((tx) => tx.type !== 'income');
    const todayISO = getTodayISO();
    const [selYearStr, selMonthStr] = selectedMonth.split('-');
    const selYear = Number(selYearStr);
    const selMonthNum = Number(selMonthStr);

    // 1. THÁNG: từng ngày 1..31 trong tháng đang xem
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
          expense: 0,
          count: 0,
          items: [],
          isCurrent: iso === todayISO,
        };
        buckets.push(bucket);
        byDay[iso] = bucket;
      }

      for (const tx of expenses) {
        const b = byDay[tx.date];
        if (!b) continue;
        b.expense += tx.amount;
        b.count += 1;
        b.items.push(tx);
      }

      for (const b of buckets) {
        b.segments = buildStackedSegments(b.items, { individual: true });
      }

      return {
        periodTitle: `Tháng ${selMonthStr}/${selYearStr}`,
        buckets,
        dense: true,
        canStep: true,
        prevAria: 'Tháng trước',
        nextAria: 'Tháng sau',
      };
    }

    // 2. NĂM: 12 tháng T1..T12 của năm đang xem
    if (range === 'year') {
      const buckets = [];
      const byMonth = Object.create(null);

      for (let m = 1; m <= 12; m += 1) {
        const mm = String(m).padStart(2, '0');
        const ym = `${selYearStr}-${mm}`;
        const bucket = {
          key: ym,
          label: `T${m}`,
          fullLabel: `Tháng ${mm}/${selYearStr}`,
          expense: 0,
          count: 0,
          items: [],
          isCurrent: ym === selectedMonth,
          targetMonth: ym,
        };
        buckets.push(bucket);
        byMonth[ym] = bucket;
      }

      for (const tx of expenses) {
        if (!tx.date) continue;
        const b = byMonth[tx.date.slice(0, 7)];
        if (!b) continue;
        b.expense += tx.amount;
        b.count += 1;
        b.items.push(tx);
      }

      for (const b of buckets) {
        b.segments = buildStackedSegments(b.items, { individual: false });
      }

      return {
        periodTitle: `Năm ${selYearStr}`,
        buckets,
        dense: false,
        canStep: true,
        prevAria: 'Năm trước',
        nextAria: 'Năm sau',
      };
    }

    // 3. TẤT CẢ: tổng hợp theo từng năm có dữ liệu (cộng thêm năm đang xem)
    const currentYear = Number(getCurrentMonth().slice(0, 4));
    const yearSet = new Set([selYear]);
    for (const tx of expenses) {
      const y = Number(tx.date?.slice(0, 4));
      if (Number.isFinite(y) && y >= 2000) yearSet.add(y);
    }
    if (yearSet.size === 0) yearSet.add(currentYear);

    const sortedYears = Array.from(yearSet).sort((a, b) => a - b);
    const byYear = Object.create(null);
    const buckets = sortedYears.map((y) => {
      const yStr = String(y);
      const bucket = {
        key: yStr,
        label: yStr,
        fullLabel: `Năm ${yStr}`,
        expense: 0,
        count: 0,
        items: [],
        isCurrent: yStr === selYearStr,
        targetMonth: `${yStr}-${selMonthStr}`,
      };
      byYear[yStr] = bucket;
      return bucket;
    });

    for (const tx of expenses) {
      const b = byYear[tx.date?.slice(0, 4)];
      if (!b) continue;
      b.expense += tx.amount;
      b.count += 1;
      b.items.push(tx);
    }

    for (const b of buckets) {
      b.segments = buildStackedSegments(b.items, { individual: false });
    }

    const title =
      sortedYears.length > 1
        ? `Tất cả (${sortedYears[0]} – ${sortedYears[sortedYears.length - 1]})`
        : `Tất cả · Năm ${sortedYears[0]}`;

    return {
      periodTitle: title,
      buckets,
      dense: false,
      canStep: false,
      prevAria: '',
      nextAria: '',
    };
  }, [transactions, range, selectedMonth]);

  const { maxVal, totalExpense, totalCount } = useMemo(() => {
    let peak = 0;
    let exp = 0;
    let cnt = 0;
    for (const b of chartData.buckets) {
      if (b.expense > peak) peak = b.expense;
      exp += b.expense;
      cnt += b.count;
    }
    return {
      maxVal: getNiceMax(peak),
      totalExpense: exp,
      totalCount: cnt,
    };
  }, [chartData.buckets]);

  const activeKey = hoveredKey || selectedKey;
  const focusedBucket = chartData.buckets.find((b) => b.key === activeKey) || null;
  const selectedBucket = chartData.buckets.find((b) => b.key === selectedKey) || null;

  function openMonthDetail(ym) {
    if (onSelectMonth) onSelectMonth(ym);
    setRange('month');
    setHoveredKey('');
    setSelectedKey('');
  }

  function openYearDetail(ym) {
    if (onSelectMonth) onSelectMonth(ym);
    setRange('year');
    setHoveredKey('');
    setSelectedKey('');
  }

  function handleStep(delta) {
    setHoveredKey('');
    setSelectedKey('');

    if (range === 'month') {
      if (onSelectMonth) onSelectMonth(shiftMonth(selectedMonth, delta));
      return;
    }

    if (range === 'year') {
      const [yStr, mStr] = selectedMonth.split('-');
      if (onSelectMonth) onSelectMonth(`${Number(yStr) + delta}-${mStr}`);
    }
  }

  function handleBucketClick(bucket) {
    setSelectedKey((prev) => (prev === bucket.key ? '' : bucket.key));
    if ((range === 'year' || range === 'all') && bucket.targetMonth && onSelectMonth) {
      onSelectMonth(bucket.targetMonth);
    }
  }

  function handleBucketDoubleClick(bucket) {
    if (range === 'year' && bucket.targetMonth) {
      openMonthDetail(bucket.targetMonth);
    } else if (range === 'all' && bucket.targetMonth) {
      openYearDetail(bucket.targetMonth);
    }
  }

  let drillAction = null;
  if (selectedBucket?.targetMonth) {
    if (range === 'year') {
      drillAction = {
        label: 'Xem ngày',
        onClick: () => openMonthDetail(selectedBucket.targetMonth),
      };
    } else if (range === 'all') {
      drillAction = {
        label: 'Xem tháng',
        onClick: () => openYearDetail(selectedBucket.targetMonth),
      };
    }
  }

  const shownCount = focusedBucket ? focusedBucket.count : totalCount;
  const shownExpense = focusedBucket ? focusedBucket.expense : totalExpense;

  const gridLines = useMemo(() => {
    const steps = getGridStepCount(maxVal);
    const mid = steps / 2;
    const lines = [];
    for (let i = 0; i <= steps; i += 1) {
      const kind = i === 0 ? 'base' : i === steps || i === mid ? 'major' : 'minor';
      lines.push({
        key: i,
        pct: (i / steps) * 100,
        kind,
      });
    }
    return lines;
  }, [maxVal]);

  return (
    <section className="panel panel-wide chart-panel" aria-labelledby="chart-heading">
      <div className="chart-head">
        <h2 id="chart-heading" className="panel-title">
          Biểu đồ chi tiêu
        </h2>

        <div className="chart-controls">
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

      {/* Thanh điều hướng kỳ & hiển thị số lượt + tổng chi */}
      <div className="chart-focus-bar" aria-live="polite">
        <div className="chart-period-nav">
          {chartData.canStep && (
            <button
              type="button"
              className="chart-step-btn"
              onClick={() => handleStep(-1)}
              aria-label={chartData.prevAria}
              title={chartData.prevAria}
            >
              ‹
            </button>
          )}
          <span className={`chart-focus-label ${focusedBucket ? 'is-focused' : ''}`}>
            {focusedBucket ? focusedBucket.fullLabel : chartData.periodTitle}
          </span>
          {chartData.canStep && (
            <button
              type="button"
              className="chart-step-btn"
              onClick={() => handleStep(1)}
              aria-label={chartData.nextAria}
              title={chartData.nextAria}
            >
              ›
            </button>
          )}
        </div>

        <div className="chart-focus-right">
          <div className="chart-focus-nums">
            <span className="chart-focus-count">{shownCount} lượt</span>
            <strong className="chart-focus-total">{formatVND(shownExpense)}</strong>
          </div>

          {drillAction && (
            <button type="button" className="chart-drill-btn" onClick={drillAction.onClick}>
              {drillAction.label} ›
            </button>
          )}
        </div>
      </div>

      {/* Chú thích 6 bậc màu gọn gàng (từ nhỏ đến lớn) */}
      <div className="chart-tier-legend" aria-label="Thang màu theo giá trị từng giao dịch">
        {EXPENSE_TIERS.map((tier) => (
          <span key={tier.id} className="legend-item">
            <span className={`legend-dot is-tier-${tier.id}`} aria-hidden="true" />
            {tier.label}
          </span>
        ))}
      </div>

      {/* Vùng vẽ cột xếp chồng CSS thuần (giao dịch lớn ở dưới, nhỏ ở trên) */}
      <div className="chart-body">
        <div className="chart-y-axis" aria-hidden="true">
          <span>{formatAxisValue(maxVal)}</span>
          <span>{formatAxisValue(maxVal / 2)}</span>
          <span>0</span>
        </div>

        <div className="chart-scroll">
          <div
            className={`chart-canvas is-range-${range} ${chartData.dense ? 'is-dense' : ''}`}
          >
            <div className="chart-gridlines" aria-hidden="true">
              {gridLines.map((line) => (
                <span
                  key={line.key}
                  className={`chart-gridline is-${line.kind}`}
                  style={{ bottom: `${line.pct}%` }}
                />
              ))}
            </div>

            <div className="chart-cols">
              {chartData.buckets.map((bucket) => {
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
                    aria-label={`${bucket.fullLabel}: ${bucket.count} lượt, tổng chi ${formatVND(bucket.expense)}`}
                  >
                    <span className="chart-bars" aria-hidden="true">
                      {bucket.expense > 0 ? (
                        <span
                          className="chart-stack"
                          style={{ height: `${expPct}%` }}
                        >
                          {bucket.segments.map((seg) => (
                            <span
                              key={seg.key}
                              className={`chart-seg is-tier-${seg.tierId} ${seg.separated ? 'is-sep' : ''}`}
                              style={{ flexGrow: seg.amount }}
                            />
                          ))}
                        </span>
                      ) : (
                        <span className="chart-stack is-empty" />
                      )}
                    </span>
                    <span className="chart-x-wrap">
                      <span className="chart-x-label">{bucket.label}</span>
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
