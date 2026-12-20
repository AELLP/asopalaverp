import React, { useMemo, useState } from 'react';
import { format, subMonths } from 'date-fns';
import {
  TrendingUp,
  TrendingDown,
  Wallet,
  Calendar,
  Activity,
  Calculator,
  Building2,
  AlertCircle,
} from 'lucide-react';
import { ExpenseVoucher } from '@/types/database';
import { formatINR, formatCompactINR, normalizeDateToYMD, cn } from '@/lib/utils';
import { getParentCategory, getParentDepartment } from '@/lib/hierarchyConfig';
import { SmartTable } from '@/components/ui/SmartTable';

interface BusinessPulseTabProps {
  allBranchVouchers: ExpenseVoucher[];
  periodVouchers: ExpenseVoucher[];
  cashBalance: number;
  upiBalance: number;
  directCostTotal: number;
  shopOverheadTotal: number;
  onDivisionClick?: (divisionName: string) => void;
}

export const BusinessPulseTab: React.FC<BusinessPulseTabProps> = ({
  allBranchVouchers,
  periodVouchers,
  cashBalance,
  upiBalance,
  directCostTotal,
  shopOverheadTotal,
  onDivisionClick,
}) => {
  const [monthlySalesInput, setMonthlySalesInput] = useState<string>('');

  const pulseMetrics = useMemo(() => {
    const activeDays = new Set<string>();
    let totalPeriodSpend = 0;
    let totalPeriodCash = 0;

    let weekdayAmt = 0;
    const weekdayDays = new Set<string>();
    let weekendAmt = 0;
    const weekendDays = new Set<string>();

    periodVouchers.forEach((v) => {
      const dStr = normalizeDateToYMD(v.payment_date || v.created_at || '');
      const amt = Number(v.total_amount) || 0;
      totalPeriodSpend += amt;
      if (v.payment_method === 'Physical_Cash') {
        totalPeriodCash += amt;
      }

      if (dStr) {
        activeDays.add(dStr);
        const day = new Date(dStr).getDay();
        if (day === 0 || day === 6) {
          weekendAmt += amt;
          weekendDays.add(dStr);
        } else {
          weekdayAmt += amt;
          weekdayDays.add(dStr);
        }
      }
    });

    const dayCount = Math.max(1, activeDays.size);
    const avgDailyBurn = totalPeriodSpend / dayCount;
    const avgDailyCashBurn = totalPeriodCash / dayCount;

    const totalLiquidity = cashBalance + upiBalance;
    const totalRunwayDays = avgDailyBurn > 0 ? totalLiquidity / avgDailyBurn : 0;
    const cashOnlyRunwayDays = avgDailyCashBurn > 0 ? cashBalance / avgDailyCashBurn : 0;

    const avgWeekday = weekdayDays.size > 0 ? weekdayAmt / weekdayDays.size : 0;
    const avgWeekend = weekendDays.size > 0 ? weekendAmt / weekendDays.size : 0;
    const weekendMultiplier = avgWeekday > 0 ? avgWeekend / avgWeekday : 0;

    return {
      totalPeriodSpend,
      dayCount,
      avgDailyBurn,
      avgDailyCashBurn,
      totalLiquidity,
      totalRunwayDays,
      cashOnlyRunwayDays,
      avgWeekday,
      avgWeekend,
      weekendMultiplier,
    };
  }, [periodVouchers, cashBalance, upiBalance]);

  // Month-over-Month Comparison (Current Month vs Last Month across allBranchVouchers)
  const momComparison = useMemo(() => {
    const now = new Date();
    const currYM = format(now, 'yyyy-MM');
    const prevYM = format(subMonths(now, 1), 'yyyy-MM');
    const currLabel = format(now, 'MMM yyyy');
    const prevLabel = format(subMonths(now, 1), 'MMM yyyy');

    let currTotal = 0;
    let prevTotal = 0;
    let currCount = 0;
    let prevCount = 0;

    const catMap = new Map<string, { curr: number; prev: number }>();

    allBranchVouchers.forEach((v) => {
      const ym = normalizeDateToYMD(v.payment_date || v.created_at || '')?.slice(0, 7);
      if (ym !== currYM && ym !== prevYM) return;

      const amt = Number(v.total_amount) || 0;
      const cat = v.category_name || 'Uncategorized';
      const entry = catMap.get(cat) || { curr: 0, prev: 0 };

      if (ym === currYM) {
        currTotal += amt;
        currCount++;
        entry.curr += amt;
      } else {
        prevTotal += amt;
        prevCount++;
        entry.prev += amt;
      }
      catMap.set(cat, entry);
    });

    const overallDiff = currTotal - prevTotal;
    const overallPct = prevTotal > 0 ? (overallDiff / prevTotal) * 100 : 0;

    const categoryChanges = Array.from(catMap.entries())
      .map(([name, d]) => {
        const diff = d.curr - d.prev;
        const pct = d.prev > 0 ? (diff / d.prev) * 100 : d.curr > 0 ? 100 : 0;
        return {
          name,
          parent: getParentCategory(name),
          curr: d.curr,
          prev: d.prev,
          diff,
          pct,
          absDiff: Math.abs(diff),
        };
      })
      .sort((a, b) => b.absDiff - a.absDiff);

    return {
      currLabel,
      prevLabel,
      currTotal,
      prevTotal,
      currCount,
      prevCount,
      overallDiff,
      overallPct,
      categoryChanges,
    };
  }, [allBranchVouchers]);

  // Division / Department Cost Breakdown
  const divisionBreakdown = useMemo(() => {
    const map = new Map<string, { count: number; total: number }>();
    let total = 0;

    periodVouchers.forEach((v) => {
      const amt = Number(v.total_amount) || 0;
      total += amt;
      const div = getParentDepartment(v.department_code || v.department_name);
      const prev = map.get(div.name) || { count: 0, total: 0 };
      map.set(div.name, { count: prev.count + 1, total: prev.total + amt });
    });

    return Array.from(map.entries())
      .map(([name, d]) => ({
        name,
        count: d.count,
        total: d.total,
        pct: total > 0 ? (d.total / total) * 100 : 0,
      }))
      .sort((a, b) => b.total - a.total);
  }, [periodVouchers]);

  const parsedSales = Number(monthlySalesInput.replace(/[^0-9.]/g, '')) || 0;
  const expenseToSalesPct = parsedSales > 0 ? (pulseMetrics.totalPeriodSpend / parsedSales) * 100 : 0;
  const productionToSalesPct = parsedSales > 0 ? (directCostTotal / parsedSales) * 100 : 0;
  const overheadToSalesPct = parsedSales > 0 ? (shopOverheadTotal / parsedSales) * 100 : 0;

  return (
    <div className="space-y-6">
      {/* 1. 4 KEY HEALTH CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Total Liquidity Left */}
        <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-[#888888] mb-1">
            <span>TOTAL MONEY IN HAND</span>
            <Wallet className="w-4 h-4 text-[#3ecf8e]" />
          </div>
          <div className="text-xl xl:text-2xl font-bold font-mono tracking-tight text-slate-900 dark:text-white truncate">
            {formatINR(pulseMetrics.totalLiquidity)}
          </div>
          <div className="text-xs text-slate-500 dark:text-[#777777] mt-1">
            Cash Box: {formatCompactINR(cashBalance)} · UPI: {formatCompactINR(upiBalance)}
          </div>
        </div>

        {/* Card 2: Daily Average Spend */}
        <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-[#888888] mb-1">
            <span>AVERAGE DAILY SPEND</span>
            <Activity className="w-4 h-4 text-sky-400" />
          </div>
          <div className="text-xl xl:text-2xl font-bold font-mono tracking-tight text-slate-900 dark:text-white truncate">
            {formatINR(Math.round(pulseMetrics.avgDailyBurn))}
          </div>
          <div className="text-xs text-slate-500 dark:text-[#777777] mt-1">
            Per day across {pulseMetrics.dayCount} active days
          </div>
        </div>

        {/* Card 3: Cash & UPI Runway */}
        <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-[#888888] mb-1">
            <span>RUNWAY (NO TOP-UP)</span>
            <Calendar className="w-4 h-4 text-purple-400" />
          </div>
          <div className="text-xl xl:text-2xl font-bold font-mono tracking-tight text-[#3ecf8e] truncate">
            {pulseMetrics.totalRunwayDays.toFixed(1)} Days
          </div>
          <div className="text-xs text-slate-500 dark:text-[#777777] mt-1">
            Cash Box alone: ~{pulseMetrics.cashOnlyRunwayDays.toFixed(1)} days before refill
          </div>
        </div>

        {/* Card 4: Weekend vs Weekday Burn */}
        <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-[#888888] mb-1">
            <span>WEEKEND VS WEEKDAY</span>
            <TrendingUp className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-xl xl:text-2xl font-bold font-mono tracking-tight text-slate-900 dark:text-white truncate">
            {pulseMetrics.weekendMultiplier > 0 ? `${pulseMetrics.weekendMultiplier.toFixed(2)}×` : '—'}
          </div>
          <div className="text-xs text-slate-500 dark:text-[#777777] mt-1">
            Sat-Sun: {formatCompactINR(pulseMetrics.avgWeekend)}/day vs Mon-Fri: {formatCompactINR(pulseMetrics.avgWeekday)}/day
          </div>
        </div>
      </div>

      {/* 2. OPTIONAL SALES BENCHMARK CALCULATOR */}
      <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Calculator className="w-4 h-4 text-[#3ecf8e]" />
              <span>Expense-to-Sales Ratio Calculator</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-[#888888]">
              Sales billing lives outside this expense ERP. Enter your gross sales for this period to check your true cost percentages.
            </p>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono text-slate-400">₹</span>
              <input
                type="text"
                value={monthlySalesInput}
                onChange={(e) => setMonthlySalesInput(e.target.value)}
                placeholder="Monthly sales (e.g. 5000000)"
                className="w-60 sm:w-64 bg-slate-50 dark:bg-[#222222] border border-slate-200 dark:border-[#333333] rounded-[6px] pl-7 pr-3 py-1.5 text-xs font-mono text-slate-900 dark:text-white outline-hidden focus:border-[#3ecf8e]"
              />
            </div>

            {parsedSales > 0 && (
              <div className="flex items-center gap-3 text-xs font-mono">
                <div className="px-2.5 py-1 rounded bg-[#3ecf8e]/10 border border-[#3ecf8e]/20 text-[#3ecf8e] font-bold">
                  Total Expense: {expenseToSalesPct.toFixed(1)}% of Sales
                </div>
                <div className="px-2.5 py-1 rounded bg-purple-500/10 border border-purple-500/20 text-purple-400">
                  Production: {productionToSalesPct.toFixed(1)}%
                </div>
                <div className="px-2.5 py-1 rounded bg-sky-500/10 border border-sky-500/20 text-sky-400">
                  Shop Cost: {overheadToSalesPct.toFixed(1)}%
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 3. TWO-COLUMN EXECUTIVE BREAKDOWN: MONTH-OVER-MONTH & DIVISIONS */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Cols: Smart Month-over-Month Variance Table */}
        <div className="lg:col-span-2">
          <SmartTable
            title={`Month-over-Month Change (${momComparison.prevLabel} vs ${momComparison.currLabel})`}
            subtitle={`${momComparison.prevLabel}: ${formatINR(momComparison.prevTotal)} (${momComparison.prevCount} bills) → ${momComparison.currLabel}: ${formatINR(momComparison.currTotal)} (${momComparison.currCount} bills)`}
            data={momComparison.categoryChanges}
            rowKey={(r) => r.name}
            searchPlaceholder="Search category or group..."
            searchText={(r) => `${r.name} ${r.parent}`}
            defaultPageSize={10}
            exportFilename="asopalav_month_over_month.csv"
            mobileCardRender={(r) => (
              <div className="p-3 rounded-[8px] border border-slate-200 dark:border-[#242428] bg-slate-50/70 dark:bg-[#19191d] space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-xs text-slate-900 dark:text-white truncate">{r.name}</div>
                    <div className="text-[10px] text-slate-400 truncate">{r.parent}</div>
                  </div>
                  <span
                    className={cn(
                      'px-2 py-0.5 rounded-[4px] font-mono text-[10px] font-bold shrink-0 tabular-nums',
                      r.diff > 0
                        ? 'bg-rose-500/10 text-rose-500'
                        : r.diff < 0
                        ? 'bg-[#3ecf8e]/10 text-[#3ecf8e]'
                        : 'bg-slate-200/60 dark:bg-[#242428] text-slate-400'
                    )}
                  >
                    {r.diff > 0 ? '+' : ''}
                    {r.pct.toFixed(1)}%
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 pt-1 border-t border-slate-200/60 dark:border-[#242428] font-mono text-[11px]">
                  <div>
                    <span className="text-[10px] font-sans text-slate-400 block">{momComparison.prevLabel}</span>
                    <span className="text-slate-600 dark:text-zinc-300 tabular-nums">{formatINR(r.prev)}</span>
                  </div>
                  <div>
                    <span className="text-[10px] font-sans text-slate-400 block">{momComparison.currLabel}</span>
                    <span className="font-semibold text-slate-900 dark:text-white tabular-nums">{formatINR(r.curr)}</span>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] font-sans text-slate-400 block">Diff</span>
                    <span
                      className={cn(
                        'font-bold tabular-nums',
                        r.diff > 0 ? 'text-rose-500' : r.diff < 0 ? 'text-[#3ecf8e]' : 'text-slate-400'
                      )}
                    >
                      {r.diff > 0 ? '+' : ''}
                      {formatCompactINR(r.diff)}
                    </span>
                  </div>
                </div>
              </div>
            )}
            rightHeaderSlot={
              <span
                className={cn(
                  'px-2.5 py-1 rounded-[6px] text-xs font-mono font-bold inline-flex items-center gap-1',
                  momComparison.overallDiff > 0
                    ? 'bg-rose-500/10 text-rose-500'
                    : 'bg-[#3ecf8e]/10 text-[#3ecf8e]'
                )}
              >
                {momComparison.overallDiff > 0 ? (
                  <TrendingUp className="w-3.5 h-3.5" />
                ) : (
                  <TrendingDown className="w-3.5 h-3.5" />
                )}
                {momComparison.overallDiff > 0 ? '+' : ''}
                {momComparison.overallPct.toFixed(1)}% ({momComparison.overallDiff > 0 ? '+' : ''}
                {formatCompactINR(momComparison.overallDiff)})
              </span>
            }
            computeSubtotal={(rows) => {
              const prevSum = rows.reduce((s, r) => s + r.prev, 0);
              const currSum = rows.reduce((s, r) => s + r.curr, 0);
              const netDiff = currSum - prevSum;
              return {
                label: 'Filtered Subtotal',
                primaryValue: formatINR(currSum),
                secondaryItems: [
                  { label: momComparison.prevLabel, value: formatINR(prevSum) },
                  {
                    label: 'Diff',
                    value: `${netDiff > 0 ? '+' : ''}${formatINR(netDiff)}`,
                    tone: netDiff > 0 ? 'rose' : 'emerald',
                  },
                ],
              };
            }}
            columns={[
              {
                key: 'name',
                label: 'Category',
                sortable: true,
                sortValue: (r) => r.name,
                exportValue: (r) => r.name,
                render: (r) => (
                  <div>
                    <div className="font-medium text-slate-900 dark:text-white">{r.name}</div>
                    <div className="text-[10px] text-slate-400">{r.parent}</div>
                  </div>
                ),
              },
              {
                key: 'prev',
                label: momComparison.prevLabel,
                align: 'right',
                sortable: true,
                sortValue: (r) => r.prev,
                exportValue: (r) => r.prev,
                render: (r) => <span className="font-mono text-slate-500">{formatINR(r.prev)}</span>,
              },
              {
                key: 'curr',
                label: momComparison.currLabel,
                align: 'right',
                sortable: true,
                sortValue: (r) => r.curr,
                exportValue: (r) => r.curr,
                render: (r) => (
                  <span className="font-mono font-semibold text-slate-900 dark:text-white">
                    {formatINR(r.curr)}
                  </span>
                ),
              },
              {
                key: 'diff',
                label: 'Difference',
                align: 'right',
                sortable: true,
                sortValue: (r) => r.diff,
                exportValue: (r) => r.diff,
                render: (r) => (
                  <span
                    className={cn(
                      'font-mono font-bold',
                      r.diff > 0 ? 'text-rose-500' : r.diff < 0 ? 'text-[#3ecf8e]' : 'text-slate-400'
                    )}
                  >
                    {r.diff > 0 ? '+' : ''}
                    {formatINR(r.diff)}
                  </span>
                ),
              },
              {
                key: 'pct',
                label: 'Change %',
                align: 'right',
                sortable: true,
                sortValue: (r) => r.pct,
                exportValue: (r) => `${r.pct.toFixed(1)}%`,
                render: (r) => (
                  <span
                    className={cn(
                      'font-mono text-[11px]',
                      r.diff > 0 ? 'text-rose-400' : r.diff < 0 ? 'text-[#3ecf8e]' : 'text-slate-400'
                    )}
                  >
                    {r.diff > 0 ? '+' : ''}
                    {r.pct.toFixed(0)}%
                  </span>
                ),
              },
            ]}
          />
        </div>

        {/* Right Col: Division Spend Share (Clickable to View All Bills!) */}
        <div className="rounded-[12px] bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-[#262626] bg-slate-50/50 dark:bg-[#1d1d1d]">
            <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#3ecf8e]" />
              Spend by Division
            </h3>
            <p className="text-xs text-slate-500 dark:text-[#777777]">
              Click any division to view its bills
            </p>
          </div>

          <div className="p-3 space-y-2">
            {divisionBreakdown.map((div) => (
              <button
                key={div.name}
                type="button"
                onClick={() => onDivisionClick && onDivisionClick(div.name)}
                className="w-full text-left p-2 rounded-[8px] hover:bg-slate-50 dark:hover:bg-[#202024] border border-transparent hover:border-[#3ecf8e]/30 space-y-1 text-xs transition-all cursor-pointer group"
                title={`Click to view all bills for ${div.name}`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium text-slate-800 dark:text-[#E0E0E0] group-hover:text-[#3ecf8e] transition-colors truncate pr-2">
                    {div.name}
                  </span>
                  <span className="font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap">
                    {formatINR(div.total)} ({div.pct.toFixed(1)}%)
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-[#252525] overflow-hidden">
                  <div
                    style={{ width: `${Math.min(100, div.pct)}%` }}
                    className="h-full bg-[#3ecf8e] rounded-full"
                  />
                </div>
                <div className="text-[10px] text-slate-400 font-mono">
                  {div.count} vouchers &rarr; click to open
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
