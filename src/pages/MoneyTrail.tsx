import React, { useState, useMemo, useEffect, useCallback } from 'react';
import {
  format,
  subDays,
  startOfWeek,
  startOfMonth,
  subMonths,
  startOfQuarter,
} from 'date-fns';
import {
  ArrowLeftRight,
  Activity,
  Scale,
  ShieldCheck,
  Layers,
  Receipt,
  Copy,
  Check,
  Search,
  Building2,
  Wallet,
  RefreshCw,
  Download,
  Eye,
  ArrowUpRight,
  ArrowDownRight,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { useVouchers } from '@/hooks/useVouchers';
import { useBranchStore } from '@/store/branchStore';
import { useUIStore } from '@/store/uiStore';
import { erpService, ExactFinancialSummary } from '@/lib/erpService';
import { WalletLedger, StaffAdvance, ExpenseVoucher } from '@/types/database';
import { calculateDailyCashBalances } from '@/lib/dailyCashBalance';
import { toPaise, fromPaise, roundINR, isOpeningBalanceEntry } from '@/lib/moneyMath';
import { getParentCategory, getParentDepartment, normalizeCostCenterName } from '@/lib/hierarchyConfig';
import { formatINR, formatCompactINR, formatCleanINR, normalizeDateToYMD, triggerHaptic, cn } from '@/lib/utils';
import { matchesSmartSearch } from '@/lib/smartSearch';
import { MetricCard } from '@/components/ui/MetricCard';
import { showToast } from '@/components/ui/ToastContainer';
import { SmartTable } from '@/components/ui/SmartTable';
import {
  CostCenterDrilldownDrawer,
  DrilldownVoucherItem,
} from '@/components/reports/CostCenterDrilldownDrawer';
import { BusinessPulseTab } from '@/components/moneytrail/BusinessPulseTab';
import { SuppliersComplianceTab } from '@/components/moneytrail/SuppliersComplianceTab';

type MoneyTrailTab = 'pulse' | 'flow' | 'suppliers' | 'costs' | 'trail';
type TimeRangePreset =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'this_month'
  | 'last_month'
  | 'this_quarter'
  | 'all'
  | 'custom';

function downloadBlob(
  filename: string,
  content: string,
  mimeType: string = 'text/csv;charset=utf-8;'
) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  link.style.visibility = 'hidden';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export const MoneyTrail: React.FC = () => {
  const { vouchers, refresh: refreshVouchers, loading: loadingVouchers } = useVouchers();
  const { branches, selectedBranchId, wallets } = useBranchStore();
  const { openDrawer } = useUIStore();

  const [activeTab, setActiveTab] = useState<MoneyTrailTab>('pulse');
  const [selectedBranchFilter, setSelectedBranchFilter] = useState<string>(
    selectedBranchId || 'ALL'
  );
  const [timeRange, setTimeRange] = useState<TimeRangePreset>('this_month');
  const [customStartDate, setCustomStartDate] = useState<string>('');
  const [customEndDate, setCustomEndDate] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [channelFilter, setChannelFilter] = useState<'ALL' | 'Physical_Cash' | 'Online_UPI'>('ALL');

  const [ledgerEntries, setLedgerEntries] = useState<WalletLedger[]>([]);
  const [advances, setAdvances] = useState<StaffAdvance[]>([]);
  const [loadingExtras, setLoadingExtras] = useState(false);
  const [exactSummary, setExactSummary] = useState<ExactFinancialSummary | null>(null);
  const [copiedState, setCopiedState] = useState(false);
  const [ledgerPage, setLedgerPage] = useState<number>(1);
  const [ledgerPageSize, setLedgerPageSize] = useState<number>(25);
  const [drilldownState, setDrilldownState] = useState<{
    isOpen: boolean;
    title: string;
    subtitle: string;
    items: DrilldownVoucherItem[];
  }>({
    isOpen: false,
    title: '',
    subtitle: '',
    items: [],
  });

  useEffect(() => {
    if (selectedBranchId) {
      setSelectedBranchFilter(selectedBranchId);
    }
  }, [selectedBranchId]);

  const loadExtras = useCallback(async () => {
    setLoadingExtras(true);
    const branchToQuery = selectedBranchFilter === 'ALL' ? undefined : selectedBranchFilter;
    const p1 = erpService
      .getWalletLedger(branchToQuery)
      .then((data) => setLedgerEntries(data || []))
      .catch((err) => console.warn('Error loading ledger in MoneyTrail:', err));
    const p2 = erpService
      .getStaffAdvances(branchToQuery)
      .then((data) => setAdvances(data || []))
      .catch((err) => console.warn('Error loading advances in MoneyTrail:', err));
    await Promise.all([p1, p2]);
    setLoadingExtras(false);
  }, [selectedBranchFilter]);

  useEffect(() => {
    loadExtras();
  }, [loadExtras]);

  // Live Cash and UPI Balances in DB
  const currentBranchCash = useMemo(() => {
    const targetKey = selectedBranchFilter === 'ALL' ? 'ALL' : selectedBranchFilter;
    const w = wallets[targetKey] || wallets['Aellp-ASI'];
    return w ? Number(w.cash_balance) || 0 : 0;
  }, [wallets, selectedBranchFilter]);

  const currentBranchUpi = useMemo(() => {
    const targetKey = selectedBranchFilter === 'ALL' ? 'ALL' : selectedBranchFilter;
    const w = wallets[targetKey] || wallets['Aellp-ASI'];
    return w ? Number(w.upi_balance) || 0 : 0;
  }, [wallets, selectedBranchFilter]);

  // Date Bounds
  const dateBounds = useMemo(() => {
    const now = new Date();
    const todayStr = format(now, 'yyyy-MM-dd');

    switch (timeRange) {
      case 'today':
        return { start: todayStr, end: todayStr, label: 'Today' };
      case 'yesterday': {
        const yest = format(subDays(now, 1), 'yyyy-MM-dd');
        return { start: yest, end: yest, label: 'Yesterday' };
      }
      case 'this_week':
        return {
          start: format(startOfWeek(now, { weekStartsOn: 1 }), 'yyyy-MM-dd'),
          end: todayStr,
          label: 'This Week',
        };
      case 'this_month':
        return {
          start: format(startOfMonth(now), 'yyyy-MM-dd'),
          end: todayStr,
          label: 'This Month',
        };
      case 'last_month': {
        const prevMonth = subMonths(now, 1);
        return {
          start: format(startOfMonth(prevMonth), 'yyyy-MM-dd'),
          end: format(new Date(prevMonth.getFullYear(), prevMonth.getMonth() + 1, 0), 'yyyy-MM-dd'),
          label: 'Last Month',
        };
      }
      case 'this_quarter':
        return {
          start: format(startOfQuarter(now), 'yyyy-MM-dd'),
          end: todayStr,
          label: 'This Quarter',
        };
      case 'custom':
        return {
          start: customStartDate || '1970-01-01',
          end: customEndDate || '2099-12-31',
          label: 'Custom Range',
        };
      case 'all':
      default:
        return { start: '1970-01-01', end: '2099-12-31', label: 'All Time' };
    }
  }, [timeRange, customStartDate, customEndDate]);

  // All valid approved vouchers for selected branch (unfiltered by date, for MoM comparison)
  const branchApprovedVouchers = useMemo(() => {
    return vouchers.filter((v) => {
      if (
        v.status === 'Voided' ||
        v.status === 'Pending_Approval' ||
        v.payment_type === 'Advance_Settlement'
      ) {
        return false;
      }
      if (selectedBranchFilter !== 'ALL') {
        const match =
          v.branch_id === selectedBranchFilter ||
          v.branch_code === selectedBranchFilter ||
          (selectedBranchFilter === 'Aellp-ASI' && (v.branch_code === 'ASI' || v.branch_id === 'ASI')) ||
          (selectedBranchFilter === 'Aellp-CG' && (v.branch_code === 'CG' || v.branch_id === 'CG')) ||
          (selectedBranchFilter === 'Aellp-NAV' && (v.branch_code === 'NAV' || v.branch_id === 'NAV')) ||
          (selectedBranchFilter === 'Aellp-SUR' && (v.branch_code === 'SUR' || v.branch_id === 'SUR'));
        if (!match) return false;
      }
      return true;
    });
  }, [vouchers, selectedBranchFilter]);

  // Vouchers filtered by date, channel & search query
  const filteredApprovedVouchers = useMemo(() => {
    return branchApprovedVouchers.filter((v) => {
      const vDate = normalizeDateToYMD(v.payment_date || v.created_at || '');
      if (dateBounds.start && vDate && vDate < dateBounds.start) return false;
      if (dateBounds.end && vDate && vDate > dateBounds.end) return false;

      if (channelFilter !== 'ALL' && v.payment_method !== channelFilter) return false;

      if (searchQuery.trim()) {
        const extra = [
          getParentCategory(v.category_name),
          normalizeCostCenterName(v.department_name),
          getParentDepartment(v.department_code || v.department_name).name,
          formatINR(v.total_amount),
        ].join(' ');
        if (!matchesSmartSearch(searchQuery, v, extra)) {
          return false;
        }
      }

      return true;
    });
  }, [branchApprovedVouchers, dateBounds, channelFilter, searchQuery]);

  // Exact Cash Ledger Daily Summary
  const dailyCashFlow = useMemo(() => {
    return calculateDailyCashBalances(
      ledgerEntries,
      currentBranchCash,
      dateBounds.start !== '1970-01-01' ? dateBounds.start : undefined,
      dateBounds.end !== '2099-12-31' ? dateBounds.end : undefined,
      filteredApprovedVouchers
    );
  }, [ledgerEntries, currentBranchCash, dateBounds, filteredApprovedVouchers]);

  useEffect(() => {
    let active = true;
    const s = dateBounds.start !== '1970-01-01' ? dateBounds.start : null;
    const e = dateBounds.end !== '2099-12-31' ? dateBounds.end : null;
    erpService
      .getExactFinancialSummary(selectedBranchFilter, s, e)
      .then((res) => {
        if (active) setExactSummary(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedBranchFilter, dateBounds.start, dateBounds.end, ledgerEntries.length]);

  // Compute exact Cash + UPI Period Opening, Inflows, Outflows, and Closing directly from wallet_ledger (integer-paise exact + server 100M RPC)
  const moneyFlowData = useMemo(() => {
    const startStr = dateBounds.start !== '1970-01-01' ? dateBounds.start : undefined;
    const endStr = dateBounds.end !== '2099-12-31' ? dateBounds.end : undefined;

    // 1. Filter ledger entries for the branch
    const branchLedger = ledgerEntries.filter((l) => {
      if (selectedBranchFilter === 'ALL') return true;
      const bCode = l.branch_code || (l.branch_id ? l.branch_id.replace(/^Aellp-/, '') : '');
      const filterCode = selectedBranchFilter.replace(/^Aellp-/, '');
      return l.branch_id === selectedBranchFilter || bCode === filterCode;
    });

    // Sort chronologically with deterministic id tiebreaker
    const chrono = [...branchLedger].sort((a, b) => {
      const diff = new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime();
      if (diff !== 0) return diff;
      return String(a.id || '').localeCompare(String(b.id || ''));
    });

    // Calculate starting Cash & UPI before ALL recorded ledger entries in integer paise
    let totalCashNetPaise = 0;
    let totalUpiNetPaise = 0;
    chrono.forEach((l) => {
      const crP = toPaise(l.credit_amount);
      const drP = toPaise(l.debit_amount);
      if (l.wallet_type === 'UPI') {
        totalUpiNetPaise += crP - drP;
      } else {
        totalCashNetPaise += crP - drP;
      }
    });

    let runningCashPaise = toPaise(currentBranchCash) - totalCashNetPaise;
    let runningUpiPaise = toPaise(currentBranchUpi) - totalUpiNetPaise;

    let cashOpenPaise = runningCashPaise;
    let upiOpenPaise = runningUpiPaise;
    let cashInPaise = 0;
    let cashOutPaise = 0;
    let upiInPaise = 0;
    let upiOutPaise = 0;
    let setOpeningDone = false;

    const periodTopupsList: WalletLedger[] = [];

    chrono.forEach((l) => {
      const lDate = normalizeDateToYMD(l.created_at || '') || '';
      const isOpeningEntry = isOpeningBalanceEntry(l);
      const crP = toPaise(l.credit_amount);
      const drP = toPaise(l.debit_amount);
      const isUpi = l.wallet_type === 'UPI';

      if (startStr && lDate < startStr) {
        if (isUpi) runningUpiPaise += crP - drP;
        else runningCashPaise += crP - drP;
        return;
      }

      if (!setOpeningDone) {
        cashOpenPaise = runningCashPaise;
        upiOpenPaise = runningUpiPaise;
        setOpeningDone = true;
      }

      if (endStr && lDate > endStr) {
        return;
      }

      const effectiveCrP = isOpeningEntry ? 0 : crP;
      if (isOpeningEntry) {
        // Seed opening entries adjust the opening balance rather than appearing as period inflow
        if (isUpi) upiOpenPaise += crP;
        else cashOpenPaise += crP;
      }

      if (channelFilter === 'ALL' || (channelFilter === 'Online_UPI' && isUpi) || (channelFilter === 'Physical_Cash' && !isUpi)) {
        if (isUpi) {
          upiInPaise += effectiveCrP;
          upiOutPaise += drP;
          runningUpiPaise += crP - drP;
        } else {
          cashInPaise += effectiveCrP;
          cashOutPaise += drP;
          runningCashPaise += crP - drP;
        }

        if (effectiveCrP > 0) {
          periodTopupsList.push(l);
        }
      }
    });

    if (!setOpeningDone) {
      cashOpenPaise = runningCashPaise;
      upiOpenPaise = runningUpiPaise;
    }

    // Prefer 100M-row PostgreSQL exact numbers when available and searchQuery is empty
    const cashOpen = exactSummary ? roundINR(exactSummary.flow.opening_cash) : fromPaise(cashOpenPaise);
    const upiOpen = exactSummary ? roundINR(exactSummary.flow.opening_upi) : fromPaise(upiOpenPaise);
    const cashIn = exactSummary ? roundINR(exactSummary.flow.cash_inflow) : fromPaise(cashInPaise);
    const cashOut = exactSummary ? roundINR(exactSummary.flow.cash_outflow) : fromPaise(cashOutPaise);
    const upiIn = exactSummary ? roundINR(exactSummary.flow.upi_inflow) : fromPaise(upiInPaise);
    const upiOut = exactSummary ? roundINR(exactSummary.flow.upi_outflow) : fromPaise(upiOutPaise);

    const cashClose = roundINR(cashOpen + cashIn - cashOut);
    const upiClose = roundINR(upiOpen + upiIn - upiOut);

    const openingReserve =
      channelFilter === 'Physical_Cash'
        ? cashOpen
        : channelFilter === 'Online_UPI'
        ? upiOpen
        : roundINR(cashOpen + upiOpen);

    const totalInflows =
      channelFilter === 'Physical_Cash'
        ? cashIn
        : channelFilter === 'Online_UPI'
        ? upiIn
        : roundINR(cashIn + upiIn);

    const totalOutflowsLedger =
      channelFilter === 'Physical_Cash'
        ? cashOut
        : channelFilter === 'Online_UPI'
        ? upiOut
        : roundINR(cashOut + upiOut);

    const closingReserve =
      channelFilter === 'Physical_Cash'
        ? cashClose
        : channelFilter === 'Online_UPI'
        ? upiClose
        : roundINR(cashClose + upiClose);

    const totalSources = roundINR(openingReserve + totalInflows);

    // Outflow Breakdown by Parent Category from Approved Vouchers (paise-exact)
    let directCostP = 0;
    let shopOverheadP = 0;
    let repairsTechP = 0;
    let travelLogisticsP = 0;
    let staffIncentivesP = 0;
    let otherSpendP = 0;

    const parentGroupMap = new Map<string, { count: number; totalPaise: number; direct: boolean }>();

    filteredApprovedVouchers.forEach((v) => {
      const amtP = toPaise(v.total_amount);
      const cat = v.category_name || 'Uncategorized';
      const parent = getParentCategory(cat);

      const isDirect =
        parent === 'Direct Expenses' ||
        cat.includes('Fabric') ||
        cat.includes('Tailoring') ||
        cat.includes('Dyeing') ||
        cat.includes('Production') ||
        cat.includes('Lace') ||
        cat.includes('Fall & Biding');

      if (isDirect) {
        directCostP += amtP;
      } else if (parent.includes('Repair') || parent.includes('Maintenance')) {
        repairsTechP += amtP;
      } else if (parent.includes('Travelling') || parent.includes('Conveyance')) {
        travelLogisticsP += amtP;
      } else if (parent.includes('Employee') || cat.includes('Salary') || cat.includes('Welfare')) {
        staffIncentivesP += amtP;
      } else if (parent.includes('Office') || parent.includes('Customer Services') || parent.includes('Packing')) {
        shopOverheadP += amtP;
      } else {
        otherSpendP += amtP;
      }

      const prev = parentGroupMap.get(parent) || { count: 0, totalPaise: 0, direct: isDirect };
      parentGroupMap.set(parent, {
        count: prev.count + 1,
        totalPaise: prev.totalPaise + amtP,
        direct: isDirect,
      });
    });

    const directCost = fromPaise(directCostP);
    const storeOpsTotal = fromPaise(shopOverheadP);
    const repairsTech = fromPaise(repairsTechP);
    const travelLogistics = fromPaise(travelLogisticsP);
    const staffIncentives = fromPaise(staffIncentivesP);
    const otherSpend = fromPaise(otherSpendP);

    const totalVoucherExpense = fromPaise(
      directCostP + shopOverheadP + repairsTechP + travelLogisticsP + staffIncentivesP + otherSpendP
    );
    const reconciliationGap = roundINR(Math.abs(totalSources - totalOutflowsLedger - closingReserve));
    const isBalanced = reconciliationGap < 0.01;

    const sortedParentGroups = Array.from(parentGroupMap.entries())
      .map(([name, data]) => {
        const total = fromPaise(data.totalPaise);
        return {
          name,
          count: data.count,
          total,
          direct: data.direct,
          percentage: totalVoucherExpense > 0 ? (total / totalVoucherExpense) * 100 : 0,
        };
      })
      .sort((a, b) => b.total - a.total);

    return {
      cashOpen,
      upiOpen,
      cashIn,
      upiIn,
      cashOut,
      upiOut,
      cashClose,
      upiClose,
      openingReserve,
      totalInflows,
      totalSources,
      totalOutflowsLedger,
      closingReserve,
      netMovement: roundINR(totalInflows - totalOutflowsLedger),
      reconciliationGap,
      isBalanced,
      directCost,
      shopOverhead: roundINR(totalVoucherExpense - directCost),
      storeOpsTotal,
      repairsTech,
      travelLogistics,
      staffIncentives,
      otherSpend,
      totalVoucherExpense,
      sortedParentGroups,
      periodTopupsList,
    };
  }, [
    ledgerEntries,
    selectedBranchFilter,
    dateBounds,
    currentBranchCash,
    currentBranchUpi,
    channelFilter,
    filteredApprovedVouchers,
    exactSummary,
  ]);

  // Chronological Full Entry Trail
  const chronologicalTrail = useMemo(() => {
    const startStr = dateBounds.start !== '1970-01-01' ? dateBounds.start : undefined;
    const endStr = dateBounds.end !== '2099-12-31' ? dateBounds.end : undefined;

    const branchLedger = ledgerEntries.filter((l) => {
      if (selectedBranchFilter !== 'ALL') {
        const bCode = l.branch_code || (l.branch_id ? l.branch_id.replace(/^Aellp-/, '') : '');
        const filterCode = selectedBranchFilter.replace(/^Aellp-/, '');
        if (l.branch_id !== selectedBranchFilter && bCode !== filterCode) return false;
      }
      const lDate = normalizeDateToYMD(l.created_at || '') || '';
      if (startStr && lDate < startStr) return false;
      if (endStr && lDate > endStr) return false;

      const isUpi = l.wallet_type === 'UPI';
      if (channelFilter === 'Physical_Cash' && isUpi) return false;
      if (channelFilter === 'Online_UPI' && !isUpi) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const ref = (l.reference_number || '').toLowerCase();
        const rem = (l.remarks || '').toLowerCase();
        if (!ref.includes(q) && !rem.includes(q)) return false;
      }

      return true;
    });

    const voucherMap = new Map<string, ExpenseVoucher>();
    vouchers.forEach((v) => voucherMap.set(v.voucher_number, v));

    const sorted = [...branchLedger].sort(
      (a, b) => new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime()
    );

    let runningPaise = toPaise(moneyFlowData.openingReserve);
    return sorted.map((l) => {
      const crP = toPaise(l.credit_amount);
      const drP = toPaise(l.debit_amount);
      const isInflow = crP > 0;
      const amt = fromPaise(isInflow ? crP : drP);
      runningPaise += crP - drP;

      const matchedVoucher = voucherMap.get(l.reference_number);

      return {
        id: l.id,
        date: normalizeDateToYMD(l.created_at || '') || '',
        direction: isInflow ? ('IN' as const) : ('OUT' as const),
        type: l.transaction_type,
        reference: l.reference_number,
        party: matchedVoucher
          ? matchedVoucher.recipient_name
          : isInflow
          ? 'Head Office / Bank Inflow'
          : 'Drawer Entry',
        category: matchedVoucher
          ? matchedVoucher.category_name
          : isInflow
          ? 'Cash / UPI Top-up'
          : l.transaction_type,
        channel: l.wallet_type === 'UPI' ? 'UPI' : 'Cash',
        amount: amt,
        runningBalance: fromPaise(runningPaise),
        remarks: l.remarks || matchedVoucher?.remarks || '',
        voucherRaw: matchedVoucher,
      };
    });
  }, [
    ledgerEntries,
    vouchers,
    selectedBranchFilter,
    dateBounds,
    channelFilter,
    searchQuery,
    moneyFlowData.openingReserve,
  ]);

  const totalLedgerPages = Math.max(1, Math.ceil(chronologicalTrail.length / ledgerPageSize));
  const paginatedTrail = useMemo(() => {
    const startIdx = (ledgerPage - 1) * ledgerPageSize;
    return chronologicalTrail.slice(startIdx, startIdx + ledgerPageSize);
  }, [chronologicalTrail, ledgerPage, ledgerPageSize]);

  // Actions: Copy & Export
  const handleCopyRows = () => {
    triggerHaptic('success');
    let tsv = '';
    if (activeTab === 'trail') {
      tsv = `Date\tIn/Out\tType\tReference\tParty\tCategory\tMode\tAmount\tRunning Balance\n`;
      chronologicalTrail.forEach((r) => {
        tsv += `${r.date}\t${r.direction}\t${r.type}\t${r.reference}\t${r.party}\t${r.category}\t${r.channel}\t${r.amount}\t${r.runningBalance}\n`;
      });
    } else if (activeTab === 'costs') {
      tsv = `Type\tGroup\tBills\tTotal Amount\t% Share\n`;
      moneyFlowData.sortedParentGroups.forEach((g) => {
        tsv += `${g.direct ? 'Production (Direct)' : 'Shop Overhead'}\t${g.name}\t${g.count}\t${g.total}\t${g.percentage.toFixed(1)}%\n`;
      });
    } else {
      tsv = `Money Flow Summary (${dateBounds.label})\n`;
      tsv += `Opening Reserve\t${moneyFlowData.openingReserve}\n`;
      tsv += `Total Money In (Top-ups)\t${moneyFlowData.totalInflows}\n`;
      tsv += `Total Money Out (Spent)\t${moneyFlowData.totalOutflowsLedger}\n`;
      tsv += `Closing Balance in Hand\t${moneyFlowData.closingReserve}\n`;
    }

    try {
      navigator.clipboard?.writeText(tsv)?.catch(() => {});
    } catch (_) {}
    setCopiedState(true);
    showToast({
      type: 'success',
      title: 'Copied to Clipboard',
      message: 'Rows copied. You can paste directly into Excel.',
    });
    setTimeout(() => setCopiedState(false), 2500);
  };

  const handleExportCSV = () => {
    triggerHaptic('success');
    const dateStr = format(new Date(), 'yyyyMMdd_HHmm');
    let filename = `asopalav_money_trail_${dateStr}.csv`;
    let csv = '';

    if (activeTab === 'trail') {
      csv = `"Date","Flow","Type","Reference #","Party / Recipient","Category","Channel","Amount (INR)","Running Balance (INR)","Remarks"\n`;
      chronologicalTrail.forEach((r) => {
        csv += `"${r.date}","${r.direction}","${r.type}","${r.reference}","${r.party}","${r.category}","${r.channel}","${r.amount}","${r.runningBalance}","${(r.remarks || '').replace(/"/g, '""')}"\n`;
      });
    } else if (activeTab === 'costs') {
      filename = `asopalav_production_vs_shop_cost_${dateStr}.csv`;
      csv = `"Classification","Parent Group","Bills","Total Spend (INR)","% Share"\n`;
      moneyFlowData.sortedParentGroups.forEach((g) => {
        csv += `"${g.direct ? 'Direct Production' : 'Shop Running Cost'}","${g.name}","${g.count}","${g.total}","${g.percentage.toFixed(2)}%"\n`;
      });
    } else {
      filename = `asopalav_money_flow_${dateStr}.csv`;
      csv = `"Section","Line Item","Amount (INR)"\n`;
      csv += `"MONEY IN","Opening Balance (Cash + UPI)","${moneyFlowData.openingReserve}"\n`;
      csv += `"MONEY IN","Cash Top-ups","${moneyFlowData.cashIn}"\n`;
      csv += `"MONEY IN","UPI Bank Inflows","${moneyFlowData.upiIn}"\n`;
      csv += `"TOTAL AVAILABLE","Total Sources","${moneyFlowData.totalSources}"\n\n`;
      csv += `"MONEY OUT","Direct Garment Production","${moneyFlowData.directCost}"\n`;
      csv += `"MONEY OUT","Shop Operations & Utilities","${moneyFlowData.storeOpsTotal}"\n`;
      csv += `"MONEY OUT","Repairs & Maintenance","${moneyFlowData.repairsTech}"\n`;
      csv += `"MONEY OUT","Travel & Delivery","${moneyFlowData.travelLogistics}"\n`;
      csv += `"MONEY OUT","Staff Incentives & Salary","${moneyFlowData.staffIncentives}"\n`;
      csv += `"TOTAL SPENT","Total Applications","${moneyFlowData.totalOutflowsLedger}"\n\n`;
      csv += `"CLOSING BALANCE","Cash in Drawer","${moneyFlowData.cashClose}"\n`;
      csv += `"CLOSING BALANCE","UPI Bank Balance","${moneyFlowData.upiClose}"\n`;
      csv += `"CLOSING BALANCE","Combined Balance in Hand","${moneyFlowData.closingReserve}"\n`;
    }

    downloadBlob(filename, csv);
    showToast({
      type: 'success',
      title: 'CSV Downloaded',
      message: `Saved ${filename}`,
    });
  };

  return (
    <div className="flex-1 w-full bg-slate-50 dark:bg-[#141414] text-slate-900 dark:text-[#EDEDED] flex flex-col min-h-screen">
      {/* 1. CLEAN HEADER */}
      <div className="border-b border-slate-200/80 dark:border-[#242424] bg-white dark:bg-[#141414] px-4 sm:px-6 py-4">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-medium tracking-tight text-slate-900 dark:text-[#EDEDED] font-sans flex items-center gap-2">
              <ArrowLeftRight className="w-5 h-5 text-[#3ecf8e]" />
              <span>Money Trail</span>
            </h1>
            <p className="text-xs text-slate-500 dark:text-[#888888] font-sans mt-0.5">
              Cash &amp; UPI inflows, outflows, monthly trends, runway and supplier summary.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={handleCopyRows}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] bg-white dark:bg-[#1c1c1c] text-slate-700 dark:text-[#d0d0d0] hover:bg-slate-50 dark:hover:bg-[#252525] transition-colors cursor-pointer"
            >
              {copiedState ? <Check className="w-3.5 h-3.5 text-[#3ecf8e]" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedState ? 'Copied' : 'Copy Rows'}</span>
            </button>

            <button
              onClick={handleExportCSV}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-[6px] bg-[#3ecf8e] text-slate-950 hover:bg-[#3ecf8e]/90 transition-colors shadow-xs cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>

            <button
              onClick={() => {
                refreshVouchers();
                loadExtras();
              }}
              disabled={loadingVouchers || loadingExtras}
              className="p-1.5 rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] bg-white dark:bg-[#1c1c1c] text-slate-500 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
              title="Refresh"
            >
              <RefreshCw className={cn('w-4 h-4', (loadingVouchers || loadingExtras) && 'animate-spin')} />
            </button>
          </div>
        </div>
      </div>

      {/* 2. FILTER BAR */}
      <div className="bg-white/60 dark:bg-[#181818]/60 border-b border-slate-200/60 dark:border-[#202020] px-4 sm:px-6 py-2.5">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-slate-400" />
              <select
                value={selectedBranchFilter}
                onChange={(e) => {
                  setSelectedBranchFilter(e.target.value);
                  setLedgerPage(1);
                }}
                className="bg-slate-100 dark:bg-[#202020] border border-slate-200 dark:border-[#2a2a2a] rounded-[6px] px-2.5 py-2 sm:py-1 min-h-[36px] sm:min-h-0 text-slate-800 dark:text-[#E0E0E0] font-medium outline-hidden focus:border-[#3ecf8e]"
              >
                <option value="ALL">All Showrooms</option>
                {branches.map((b) => (
                  <option key={b.branch_id} value={b.branch_id}>
                    {b.branch_name} ({b.branch_code})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1 bg-slate-100 dark:bg-[#202020] p-0.5 rounded-[6px] border border-slate-200 dark:border-[#2a2a2a] overflow-x-auto no-scrollbar max-w-full">
              {(['today', 'this_week', 'this_month', 'last_month', 'all'] as TimeRangePreset[]).map((t) => (
                <button
                  key={t}
                  onClick={() => {
                    setTimeRange(t);
                    setLedgerPage(1);
                  }}
                  className={cn(
                    'px-2.5 py-1.5 sm:py-0.5 min-h-[34px] sm:min-h-0 rounded-[4px] capitalize whitespace-nowrap shrink-0 transition-colors font-medium cursor-pointer',
                    timeRange === t
                      ? 'bg-white dark:bg-[#2e2e2e] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  )}
                >
                  {t.replace('_', ' ')}
                </button>
              ))}
            </div>

            <select
              value={channelFilter}
              onChange={(e) => {
                setChannelFilter(e.target.value as any);
                setLedgerPage(1);
              }}
              className="bg-slate-100 dark:bg-[#202020] border border-slate-200 dark:border-[#2a2a2a] rounded-[6px] px-2.5 py-2 sm:py-1 min-h-[36px] sm:min-h-0 text-slate-800 dark:text-[#E0E0E0] font-medium outline-hidden"
            >
              <option value="ALL">Cash + UPI</option>
              <option value="Physical_Cash">Cash Only</option>
              <option value="Online_UPI">UPI Only</option>
            </select>
          </div>

          <div className="relative w-full sm:w-auto sm:min-w-[240px]">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search bill #, vendor, note..."
              className="w-full bg-slate-100 dark:bg-[#202020] border border-slate-200 dark:border-[#2a2a2a] rounded-[6px] pl-8 pr-3 py-2 sm:py-1 min-h-[36px] sm:min-h-0 text-slate-800 dark:text-[#E0E0E0] placeholder-slate-400 text-xs outline-hidden focus:border-[#3ecf8e]"
            />
          </div>
        </div>
      </div>

      {/* 3. SUB-TABS NAVIGATION */}
      <div className="border-b border-slate-200 dark:border-[#222222] bg-white dark:bg-[#161616] px-4 sm:px-6">
        <div className="max-w-7xl mx-auto flex items-center gap-1.5 flex-wrap py-1.5">
          <button
            onClick={() => setActiveTab('pulse')}
            className={cn(
              'flex items-center gap-2 px-3.5 py-2 rounded-[6px] text-xs font-semibold whitespace-nowrap transition-all border cursor-pointer',
              activeTab === 'pulse'
                ? 'bg-[#3ecf8e]/10 border-[#3ecf8e]/30 text-[#3ecf8e]'
                : 'border-transparent text-slate-600 dark:text-[#999999] hover:bg-slate-100 dark:hover:bg-[#202020]'
            )}
          >
            <Activity className="w-4 h-4" />
            <span>Business Pulse &amp; Runway</span>
          </button>

          <button
            onClick={() => setActiveTab('flow')}
            className={cn(
              'flex items-center gap-2 px-3.5 py-2 rounded-[6px] text-xs font-semibold whitespace-nowrap transition-all border cursor-pointer',
              activeTab === 'flow'
                ? 'bg-[#3ecf8e]/10 border-[#3ecf8e]/30 text-[#3ecf8e]'
                : 'border-transparent text-slate-600 dark:text-[#999999] hover:bg-slate-100 dark:hover:bg-[#202020]'
            )}
          >
            <Scale className="w-4 h-4" />
            <span>Money Flow (In vs Out)</span>
          </button>

          <button
            onClick={() => setActiveTab('suppliers')}
            className={cn(
              'flex items-center gap-2 px-3.5 py-2 rounded-[6px] text-xs font-semibold whitespace-nowrap transition-all border cursor-pointer',
              activeTab === 'suppliers'
                ? 'bg-[#3ecf8e]/10 border-[#3ecf8e]/30 text-[#3ecf8e]'
                : 'border-transparent text-slate-600 dark:text-[#999999] hover:bg-slate-100 dark:hover:bg-[#202020]'
            )}
          >
            <ShieldCheck className="w-4 h-4" />
            <span>Suppliers &amp; Tax Check</span>
          </button>

          <button
            onClick={() => setActiveTab('costs')}
            className={cn(
              'flex items-center gap-2 px-3.5 py-2 rounded-[6px] text-xs font-semibold whitespace-nowrap transition-all border cursor-pointer',
              activeTab === 'costs'
                ? 'bg-[#3ecf8e]/10 border-[#3ecf8e]/30 text-[#3ecf8e]'
                : 'border-transparent text-slate-600 dark:text-[#999999] hover:bg-slate-100 dark:hover:bg-[#202020]'
            )}
          >
            <Layers className="w-4 h-4" />
            <span>Production vs Shop Cost</span>
          </button>

          <button
            onClick={() => setActiveTab('trail')}
            className={cn(
              'flex items-center gap-2 px-3.5 py-2 rounded-[6px] text-xs font-semibold whitespace-nowrap transition-all border cursor-pointer',
              activeTab === 'trail'
                ? 'bg-[#3ecf8e]/10 border-[#3ecf8e]/30 text-[#3ecf8e]'
                : 'border-transparent text-slate-600 dark:text-[#999999] hover:bg-slate-100 dark:hover:bg-[#202020]'
            )}
          >
            <Receipt className="w-4 h-4" />
            <span>Full Entry Trail</span>
            <span className="text-[10px] font-mono px-1.5 py-0.2 rounded-full bg-slate-200 dark:bg-[#2a2a2a] text-slate-700 dark:text-slate-300">
              {chronologicalTrail.length}
            </span>
          </button>
        </div>
      </div>

      {/* 4. MAIN CONTENT */}
      <div className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 space-y-6">
        {/* TAB 1: BUSINESS PULSE & RUNWAY */}
        {activeTab === 'pulse' && (
          <BusinessPulseTab
            allBranchVouchers={branchApprovedVouchers}
            periodVouchers={filteredApprovedVouchers}
            cashBalance={currentBranchCash}
            upiBalance={currentBranchUpi}
            directCostTotal={moneyFlowData.directCost}
            shopOverheadTotal={moneyFlowData.shopOverhead}
            onDivisionClick={(divisionName) => {
              const matchedItems: DrilldownVoucherItem[] = filteredApprovedVouchers
                .filter((v) => {
                  const rawDept = v.department_code || v.department_name;
                  return getParentDepartment(rawDept).name === divisionName;
                })
                .map((v) => ({
                  voucher: v,
                  allocatedAmount: Number(v.total_amount) || 0,
                  matchedDepartment: normalizeCostCenterName(v.department_name),
                  matchedCategory: v.category_name || 'Operational Expense',
                  matchedDivision: divisionName,
                  matchedPayee: v.recipient_name || 'Unknown',
                }));
              setDrilldownState({
                isOpen: true,
                title: divisionName,
                subtitle: `All expense bills belonging to ${divisionName} (${dateBounds.label})`,
                items: matchedItems,
              });
            }}
          />
        )}

        {/* TAB 2: MONEY FLOW (IN VS OUT) */}
        {activeTab === 'flow' && (
          <div className="space-y-6">
            {/* 4 Summary Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <MetricCard
                label="Available Funds"
                value={<span className="text-[#3ecf8e]">{formatINR(moneyFlowData.totalSources)}</span>}
                subValue={`Opening ${formatCleanINR(moneyFlowData.openingReserve)} · In ${formatCleanINR(moneyFlowData.totalInflows)}`}
                icon={ArrowDownRight}
              />
              <MetricCard
                label="Total Spent"
                value={<span className="text-rose-500 dark:text-rose-400">{formatINR(moneyFlowData.totalOutflowsLedger)}</span>}
                subValue={`Cash ${formatCleanINR(moneyFlowData.cashOut)} · UPI ${formatCleanINR(moneyFlowData.upiOut)}`}
                icon={ArrowUpRight}
              />
              <MetricCard
                label="Net Change"
                value={
                  <span className={moneyFlowData.netMovement >= 0 ? 'text-[#3ecf8e]' : 'text-amber-500'}>
                    {moneyFlowData.netMovement >= 0 ? '+' : ''}
                    {formatINR(moneyFlowData.netMovement)}
                  </span>
                }
                subValue="Inflows minus outflows"
                icon={ArrowLeftRight}
              />
              <MetricCard
                label="Closing Balance"
                value={formatINR(moneyFlowData.closingReserve)}
                subValue={`Cash ${formatCleanINR(moneyFlowData.cashClose)} · UPI ${formatCleanINR(moneyFlowData.upiClose)}`}
                icon={Wallet}
              />
            </div>

            {/* Clean Reconciliation Status Banner */}
            <div
              className={cn(
                'rounded-[12px] p-4 border flex items-center justify-between flex-wrap gap-3',
                moneyFlowData.isBalanced
                  ? 'bg-[#3ecf8e]/10 border-[#3ecf8e]/30 text-slate-900 dark:text-white'
                  : 'bg-amber-500/10 border-amber-500/30 text-amber-900 dark:text-amber-200'
              )}
            >
              <div className="flex items-center gap-3">
                {moneyFlowData.isBalanced ? (
                  <CheckCircle2 className="w-5 h-5 text-[#3ecf8e] shrink-0" />
                ) : (
                  <AlertCircle className="w-5 h-5 text-amber-500 shrink-0" />
                )}
                <div>
                  <h4 className="font-bold text-sm">
                    {moneyFlowData.isBalanced
                      ? 'Accounts Balanced (Zero Difference)'
                      : `Difference Detected: ${formatINR(moneyFlowData.reconciliationGap)}`}
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-[#aaaaaa] mt-0.5">
                    Money Available ({formatINR(moneyFlowData.totalSources)}) &minus; Money Spent ({formatINR(moneyFlowData.totalOutflowsLedger)}) = Closing Balance ({formatINR(moneyFlowData.closingReserve)}).
                  </p>
                </div>
              </div>
              <span className="text-xs font-mono font-bold px-2.5 py-1 rounded-[6px] bg-white dark:bg-[#1f1f1f] border border-slate-200 dark:border-[#333333]">
                {moneyFlowData.isBalanced ? 'MATCHED' : 'CHECK'}
              </span>
            </div>

            {/* Two-Column T-Statement */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Left: Where Money Came From */}
              <div className="rounded-[12px] bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 dark:border-[#262626] bg-slate-50/50 dark:bg-[#1d1d1d] flex items-center justify-between">
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                    <ArrowDownRight className="w-4 h-4 text-[#3ecf8e]" />
                    <span>Where Money Came From (Inflows)</span>
                  </h3>
                  <span className="text-xs font-mono font-bold text-[#3ecf8e]">
                    {formatINR(moneyFlowData.totalSources)}
                  </span>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-[#242424] text-xs">
                  <div className="px-5 py-3 flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-[#E0E0E0]">Opening Cash Box Balance</div>
                      <div className="text-slate-500 text-[11px]">Physical cash carried into this period</div>
                    </div>
                    <div className="font-mono font-bold">{formatINR(moneyFlowData.cashOpen)}</div>
                  </div>
                  <div className="px-5 py-3 flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-[#E0E0E0]">Opening UPI / Bank Balance</div>
                      <div className="text-slate-500 text-[11px]">Digital bank balance carried into this period</div>
                    </div>
                    <div className="font-mono font-bold">{formatINR(moneyFlowData.upiOpen)}</div>
                  </div>
                  <div className="px-5 py-3 flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-[#E0E0E0]">Cash Box Top-ups Added</div>
                      <div className="text-slate-500 text-[11px]">Cash inflows &amp; replenishments</div>
                    </div>
                    <div className="font-mono font-bold text-[#3ecf8e]">{formatINR(moneyFlowData.cashIn)}</div>
                  </div>
                  <div className="px-5 py-3 flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-[#E0E0E0]">UPI / Bank Transfers Added</div>
                      <div className="text-slate-500 text-[11px]">Bank transfers into UPI wallet</div>
                    </div>
                    <div className="font-mono font-bold text-[#3ecf8e]">{formatINR(moneyFlowData.upiIn)}</div>
                  </div>
                </div>

                <div className="px-5 py-3 bg-slate-50 dark:bg-[#1a1a1a] border-t border-slate-200 dark:border-[#262626] flex items-center justify-between text-xs font-bold font-mono">
                  <span>TOTAL AVAILABLE</span>
                  <span className="text-[#3ecf8e] text-sm">{formatINR(moneyFlowData.totalSources)}</span>
                </div>
              </div>

              {/* Right: Where Money Went */}
              <div className="rounded-[12px] bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 dark:border-[#262626] bg-slate-50/50 dark:bg-[#1d1d1d] flex items-center justify-between">
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                    <ArrowUpRight className="w-4 h-4 text-rose-400" />
                    <span>Where Money Went (Outflows)</span>
                  </h3>
                  <span className="text-xs font-mono font-bold text-rose-500">
                    {formatINR(moneyFlowData.totalVoucherExpense)}
                  </span>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-[#242424] text-xs">
                  <div className="px-5 py-3 flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-[#E0E0E0]">Direct Garment Production</div>
                      <div className="text-slate-500 text-[11px]">Fabric, tailoring, dyeing, lace &amp; finishing</div>
                    </div>
                    <div className="font-mono font-bold">{formatINR(moneyFlowData.directCost)}</div>
                  </div>
                  <div className="px-5 py-3 flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-[#E0E0E0]">Shop Operations &amp; Utilities</div>
                      <div className="text-slate-500 text-[11px]">Showroom upkeep, food/beverage, packing</div>
                    </div>
                    <div className="font-mono font-bold">{formatINR(moneyFlowData.storeOpsTotal)}</div>
                  </div>
                  <div className="px-5 py-3 flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-[#E0E0E0]">Travel, Petrol &amp; Delivery</div>
                      <div className="text-slate-500 text-[11px]">Courier, petrol &amp; staff travel</div>
                    </div>
                    <div className="font-mono font-bold">{formatINR(moneyFlowData.travelLogistics)}</div>
                  </div>
                  <div className="px-5 py-3 flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-[#E0E0E0]">Staff Incentives &amp; Advances</div>
                      <div className="text-slate-500 text-[11px]">Sales incentives, welfare &amp; salary advances</div>
                    </div>
                    <div className="font-mono font-bold">{formatINR(moneyFlowData.staffIncentives)}</div>
                  </div>
                  <div className="px-5 py-3 flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-[#E0E0E0]">Repairs, Maintenance &amp; Other</div>
                      <div className="text-slate-500 text-[11px]">Building, computer, legal &amp; miscellaneous</div>
                    </div>
                    <div className="font-mono font-bold">
                      {formatINR(moneyFlowData.repairsTech + moneyFlowData.otherSpend)}
                    </div>
                  </div>
                </div>

                <div className="px-5 py-3 bg-slate-50 dark:bg-[#1a1a1a] border-t border-slate-200 dark:border-[#262626] flex items-center justify-between text-xs font-bold font-mono">
                  <span>TOTAL BILLS SPENT</span>
                  <span className="text-rose-500 text-sm">{formatINR(moneyFlowData.totalVoucherExpense)}</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: SUPPLIERS & TAX COMPLIANCE */}
        {activeTab === 'suppliers' && (
          <SuppliersComplianceTab
            periodVouchers={filteredApprovedVouchers}
            advances={advances}
            onSupplierClick={(supplierName) => {
              const low = supplierName.toLowerCase();
              const matchedItems: DrilldownVoucherItem[] = filteredApprovedVouchers
                .filter((v) => (v.recipient_name || '').trim().toLowerCase() === low)
                .map((v) => ({
                  voucher: v,
                  allocatedAmount: Number(v.total_amount) || 0,
                  matchedDepartment: normalizeCostCenterName(v.department_name),
                  matchedCategory: v.category_name || 'Operational Expense',
                  matchedDivision: getParentDepartment(v.department_code || v.department_name).name,
                  matchedPayee: v.recipient_name || 'Unknown',
                }));
              setDrilldownState({
                isOpen: true,
                title: `Supplier: ${supplierName}`,
                subtitle: `All bills paid to ${supplierName} (${dateBounds.label})`,
                items: matchedItems,
              });
            }}
          />
        )}

        {/* TAB 4: PRODUCTION VS SHOP COST */}
        {activeTab === 'costs' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs">
                <div className="text-xs text-slate-500 mb-1">GARMENT PRODUCTION COST</div>
                <div className="text-xl xl:text-2xl font-bold font-mono truncate text-purple-400">
                  {formatINR(moneyFlowData.directCost)}
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  {moneyFlowData.totalVoucherExpense > 0
                    ? `${((moneyFlowData.directCost / moneyFlowData.totalVoucherExpense) * 100).toFixed(1)}% of total spend`
                    : '0%'}
                </div>
              </div>

              <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs">
                <div className="text-xs text-slate-500 mb-1">SHOP RUNNING OVERHEADS</div>
                <div className="text-xl xl:text-2xl font-bold font-mono truncate text-sky-400">
                  {formatINR(moneyFlowData.shopOverhead)}
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  {moneyFlowData.totalVoucherExpense > 0
                    ? `${((moneyFlowData.shopOverhead / moneyFlowData.totalVoucherExpense) * 100).toFixed(1)}% of total spend`
                    : '0%'}
                </div>
              </div>

              <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs">
                <div className="text-xs text-slate-500 mb-1">AVERAGE DAILY COST</div>
                <div className="text-xl xl:text-2xl font-bold font-mono truncate text-slate-900 dark:text-white">
                  {formatINR(
                    Math.round(
                      moneyFlowData.totalVoucherExpense / Math.max(1, dailyCashFlow.days.length)
                    )
                  )}
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  Across {Math.max(1, dailyCashFlow.days.length)} active days
                </div>
              </div>
            </div>

            <SmartTable
              title="Expense Groups Breakdown (Click any group to view its bills)"
              subtitle="Garment Production (Direct) vs Shop Running Overheads"
              data={moneyFlowData.sortedParentGroups}
              rowKey={(g) => g.name}
              searchPlaceholder="Search expense group..."
              searchText={(g) => `${g.name} ${g.direct ? 'Production' : 'Shop Overhead'}`}
              filterGroups={[
                {
                  label: 'Type',
                  options: [
                    { key: 'DIRECT', label: 'Production', predicate: (g) => g.direct },
                    { key: 'INDIRECT', label: 'Shop Overhead', predicate: (g) => !g.direct },
                  ],
                },
              ]}
              computeSubtotal={(rows) => {
                const total = rows.reduce((s, r) => s + r.total, 0);
                const bills = rows.reduce((s, r) => s + r.count, 0);
                return {
                  label: 'Filtered Subtotal',
                  primaryValue: formatINR(total),
                  secondaryItems: [{ label: 'Bills', value: String(bills) }],
                };
              }}
              onRowClick={(g) => {
                const matchedItems: DrilldownVoucherItem[] = filteredApprovedVouchers
                  .filter((v) => getParentCategory(v.category_name || '') === g.name)
                  .map((v) => ({
                    voucher: v,
                    allocatedAmount: Number(v.total_amount) || 0,
                    matchedDepartment: normalizeCostCenterName(v.department_name),
                    matchedCategory: v.category_name || 'Operational Expense',
                    matchedDivision: getParentDepartment(v.department_code || v.department_name).name,
                  }));
                setDrilldownState({
                  isOpen: true,
                  title: `Expense Group: ${g.name}`,
                  subtitle: `All bills under ${g.name} (${dateBounds.label})`,
                  items: matchedItems,
                });
              }}
              defaultPageSize={15}
              exportFilename="asopalav_expense_groups.csv"
              columns={[
                {
                  key: 'type',
                  label: 'Type',
                  sortable: true,
                  sortValue: (g) => (g.direct ? 'Production' : 'Shop Overhead'),
                  exportValue: (g) => (g.direct ? 'Production' : 'Shop Overhead'),
                  render: (g) => (
                    <span
                      className={cn(
                        'px-2 py-0.5 rounded text-[10px] font-bold',
                        g.direct ? 'bg-purple-500/10 text-purple-400' : 'bg-sky-500/10 text-sky-400'
                      )}
                    >
                      {g.direct ? 'Production' : 'Shop Overhead'}
                    </span>
                  ),
                },
                {
                  key: 'name',
                  label: 'Expense Group',
                  sortable: true,
                  sortValue: (g) => g.name,
                  exportValue: (g) => g.name,
                  render: (g) => (
                    <span className="font-bold text-slate-900 dark:text-white font-sans hover:text-[#3ecf8e]">
                      {g.name}
                    </span>
                  ),
                },
                {
                  key: 'count',
                  label: 'Bills',
                  align: 'center',
                  sortable: true,
                  sortValue: (g) => g.count,
                  exportValue: (g) => g.count,
                  render: (g) => <span className="font-mono text-slate-500">{g.count}</span>,
                },
                {
                  key: 'total',
                  label: 'Amount',
                  align: 'right',
                  sortable: true,
                  sortValue: (g) => g.total,
                  exportValue: (g) => g.total,
                  render: (g) => <span className="font-mono font-bold">{formatINR(g.total)}</span>,
                },
                {
                  key: 'pct',
                  label: '% Share',
                  align: 'right',
                  sortable: true,
                  sortValue: (g) => g.percentage,
                  exportValue: (g) => `${g.percentage.toFixed(1)}%`,
                  render: (g) => (
                    <span className="font-mono text-slate-400">{g.percentage.toFixed(1)}%</span>
                  ),
                },
              ]}
            />
          </div>
        )}

        {/* TAB 5: FULL ENTRY TRAIL */}
        {activeTab === 'trail' && (
          <SmartTable
            title={`Full Entry Trail (${chronologicalTrail.length} movements)`}
            subtitle={`Opening Balance: ${formatINR(moneyFlowData.openingReserve)} · Search, filter by In/Out or Cash/UPI, hide columns, and check subtotals`}
            data={chronologicalTrail}
            rowKey={(r) => r.id}
            searchPlaceholder="Search date, ref #, party, category, note..."
            searchText={(r) => `${r.date} ${r.reference} ${r.party} ${r.category} ${r.remarks}`}
            filterGroups={[
              {
                label: 'Flow',
                options: [
                  { key: 'IN', label: 'Money In (+)', predicate: (r) => r.direction === 'IN' },
                  { key: 'OUT', label: 'Money Out (-)', predicate: (r) => r.direction === 'OUT' },
                ],
              },
              {
                label: 'Mode',
                options: [
                  { key: 'CASH', label: 'Cash', predicate: (r) => r.channel === 'Cash' },
                  { key: 'UPI', label: 'UPI', predicate: (r) => r.channel === 'UPI' },
                ],
              },
            ]}
            computeSubtotal={(rows) => {
              let inflows = 0;
              let outflows = 0;
              rows.forEach((r) => {
                if (r.direction === 'IN') inflows += r.amount;
                else outflows += r.amount;
              });
              const net = inflows - outflows;
              return {
                label: 'Trail Subtotal',
                primaryValue: `${net >= 0 ? '+' : ''}${formatINR(net)} Net`,
                secondaryItems: [
                  { label: 'Inflows (+)', value: formatINR(inflows), tone: 'emerald' },
                  { label: 'Outflows (-)', value: formatINR(outflows), tone: 'rose' },
                ],
              };
            }}
            onRowClick={(r) => {
              if (r.voucherRaw) openDrawer(r.voucherRaw);
            }}
            defaultPageSize={25}
            exportFilename="asopalav_full_entry_trail.csv"
            columns={[
              {
                key: 'date',
                label: 'Date',
                sortable: true,
                sortValue: (r) => r.date,
                exportValue: (r) => r.date,
                render: (r) => <span className="font-mono text-slate-500">{r.date}</span>,
              },
              {
                key: 'direction',
                label: 'Flow',
                sortable: true,
                sortValue: (r) => r.direction,
                exportValue: (r) => r.direction,
                render: (r) => (
                  <span
                    className={cn(
                      'px-2 py-0.5 rounded text-[10px] font-bold font-mono',
                      r.direction === 'IN'
                        ? 'bg-[#3ecf8e]/15 text-[#3ecf8e]'
                        : 'bg-rose-500/15 text-rose-400'
                    )}
                  >
                    {r.direction}
                  </span>
                ),
              },
              {
                key: 'reference',
                label: 'Ref #',
                sortable: true,
                sortValue: (r) => r.reference,
                exportValue: (r) => r.reference,
                render: (r) => (
                  <span className="font-mono font-bold text-slate-900 dark:text-white">
                    {r.reference}
                  </span>
                ),
              },
              {
                key: 'party',
                label: 'Party / Recipient',
                sortable: true,
                sortValue: (r) => r.party,
                exportValue: (r) => r.party,
                render: (r) => (
                  <span className="font-medium text-slate-800 dark:text-[#dddddd]">{r.party}</span>
                ),
              },
              {
                key: 'category',
                label: 'Category',
                sortable: true,
                sortValue: (r) => r.category,
                exportValue: (r) => r.category,
                render: (r) => <span className="text-slate-500">{r.category}</span>,
              },
              {
                key: 'channel',
                label: 'Mode',
                sortable: true,
                sortValue: (r) => r.channel,
                exportValue: (r) => r.channel,
                render: (r) => (
                  <span
                    className={cn(
                      'px-1.5 py-0.5 rounded text-[10px] font-mono',
                      r.channel === 'Cash'
                        ? 'bg-amber-500/10 text-amber-500'
                        : 'bg-indigo-500/10 text-indigo-400'
                    )}
                  >
                    {r.channel}
                  </span>
                ),
              },
              {
                key: 'remarks',
                label: 'Notes',
                defaultHidden: true,
                exportValue: (r) => r.remarks,
                render: (r) => (
                  <span className="text-slate-500 text-[11px] max-w-[180px] truncate block">
                    {r.remarks || '—'}
                  </span>
                ),
              },
              {
                key: 'amount',
                label: 'Amount',
                align: 'right',
                sortable: true,
                sortValue: (r) => r.amount,
                exportValue: (r) => (r.direction === 'IN' ? r.amount : -r.amount),
                render: (r) => (
                  <span
                    className={cn(
                      'font-mono font-bold',
                      r.direction === 'IN' ? 'text-[#3ecf8e]' : 'text-rose-400'
                    )}
                  >
                    {r.direction === 'IN' ? '+' : '-'}
                    {formatINR(r.amount)}
                  </span>
                ),
              },
              {
                key: 'running',
                label: 'Running Balance',
                align: 'right',
                sortable: true,
                sortValue: (r) => r.runningBalance,
                exportValue: (r) => r.runningBalance,
                render: (r) => (
                  <span className="font-mono font-semibold">{formatINR(r.runningBalance)}</span>
                ),
              },
              {
                key: 'action',
                label: 'View',
                align: 'center',
                render: (r) =>
                  r.voucherRaw ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openDrawer(r.voucherRaw!);
                      }}
                      className="p-1 rounded text-slate-400 hover:text-[#3ecf8e] cursor-pointer"
                      title="Open Voucher"
                    >
                      <Eye className="w-3.5 h-3.5" />
                    </button>
                  ) : (
                    <span className="text-slate-400">—</span>
                  ),
              },
            ]}
          />
        )}
      </div>

      <CostCenterDrilldownDrawer
        isOpen={drilldownState.isOpen}
        onClose={() => setDrilldownState((prev) => ({ ...prev, isOpen: false }))}
        title={drilldownState.title}
        subtitle={drilldownState.subtitle}
        items={drilldownState.items}
      />
    </div>
  );
};
