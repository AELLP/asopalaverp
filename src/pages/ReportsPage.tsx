import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { format, startOfWeek, startOfMonth, startOfQuarter, subDays, subMonths } from 'date-fns';
import { useAuthStore } from '@/store/authStore';
import { useBranchStore } from '@/store/branchStore';
import { useVoucherStore } from '@/store/voucherStore';
import { useUIStore } from '@/store/uiStore';
import { useVouchers } from '@/hooks/useVouchers';
import { erpService, ExactFinancialSummary, ExactDailyCashSummary } from '@/lib/erpService';
import { calculateDailyCashBalances } from '@/lib/dailyCashBalance';
import { toPaise, fromPaise, roundINR } from '@/lib/moneyMath';
import { WalletLedger, VoucherSplit, StaffAdvance } from '@/types/database';
import { MetricCard } from '@/components/ui/MetricCard';
import { DateRangePicker } from '@/components/ui/DateRangePicker';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { formatINR, formatCompactINR, formatCleanINR, normalizeDateToYMD, cn, triggerHaptic } from '@/lib/utils';
import { matchesSmartSearch } from '@/lib/smartSearch';
import { showToast } from '@/components/ui/ToastContainer';
import {
  getParentCategory,
  getParentDepartment,
  normalizeCostCenterName,
  PARENT_DIVISIONS,
  getDivisionBudgets,
  setDivisionBudget,
} from '@/lib/hierarchyConfig';
import { SmartTable } from '@/components/ui/SmartTable';
import {
  CostCenterDrilldownDrawer,
  DrilldownVoucherItem,
} from '@/components/reports/CostCenterDrilldownDrawer';
import {
  FileSpreadsheet,
  Download,
  Search,
  Wallet,
  RefreshCw,
  Copy,
  Building2,
  Receipt,
  Check,
  CalendarDays,
  Coins,
  TrendingUp,
  Smartphone,
  Lock,
  Printer,
  Split,
  Users,
  Layers,
  Tags,
  PieChart,
  HandCoins,
  SlidersHorizontal,
} from 'lucide-react';

type ReportTab =
  | 'daily_cash'
  | 'vouchers_register'
  | 'payroll_advances'
  | 'cost_centers'
  | 'tally'
  | 'eod_closings';
type TimeRangePreset =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'this_month'
  | 'last_month'
  | 'this_quarter'
  | 'all'
  | 'custom';

function downloadBlob(filename: string, content: string, mimeType: string = 'text/csv;charset=utf-8;') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export const ReportsPage: React.FC = () => {
  const { user, can } = useAuthStore();
  const { selectedBranchId, branches, getActiveBranch, wallets } = useBranchStore();
    const { vouchers, loading: vouchersLoading, refresh: refreshVouchers } = useVouchers();

  // Active Tab
  const [activeTab, setActiveTab] = useState<ReportTab>('daily_cash');

  // Filters State
  const [timeRange, setTimeRange] = useState<TimeRangePreset>('this_month');
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');
  const [selectedMode, setSelectedMode] = useState<'ALL' | 'Physical_Cash' | 'Online_UPI'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedBranchFilter, setSelectedBranchFilter] = useState<string>(selectedBranchId || 'ALL');
  const vouchersByBranch = useVoucherStore((s) => s.vouchers);

  // Auto-fetch branch vouchers when filter changes
  useEffect(() => {
    useVoucherStore.getState().fetchVouchers(selectedBranchFilter);
  }, [selectedBranchFilter]);

  const activeVouchersList = useMemo(() => {
    return vouchersByBranch[selectedBranchFilter] || vouchersByBranch['ALL'] || vouchers;
  }, [vouchersByBranch, selectedBranchFilter, vouchers]);

  // Supplementary data states
  const [ledgerEntries, setLedgerEntries] = useState<WalletLedger[]>([]);
  const [eodLocks, setEodLocks] = useState<any[]>([]);
  const [advances, setAdvances] = useState<StaffAdvance[]>([]);
  const [splitsMap, setSplitsMap] = useState<Record<string, VoucherSplit[]>>({});
  const [tallyViewMode, setTallyViewMode] = useState<'itemized' | 'summary'>('itemized');
  const [loadingExtras, setLoadingExtras] = useState(false);
  const [copiedDailyCash, setCopiedDailyCash] = useState(false);
  const [copiedVouchers, setCopiedVouchers] = useState(false);
  const [copiedPayroll, setCopiedPayroll] = useState(false);
  const [copiedCostCenters, setCopiedCostCenters] = useState(false);
  const [copiedTally, setCopiedTally] = useState(false);
  const [copiedEod, setCopiedEod] = useState(false);
  const [copiedOwnerSummary, setCopiedOwnerSummary] = useState(false);
  const [hierarchyRevision, setHierarchyRevision] = useState(0);
  const [isBudgetEditorOpen, setIsBudgetEditorOpen] = useState(false);
  const [budgetDrafts, setBudgetDrafts] = useState<Record<string, string>>({});
  const [exactSummary, setExactSummary] = useState<ExactFinancialSummary | null>(null);
  const [exactDaily, setExactDaily] = useState<ExactDailyCashSummary | null>(null);

  const divisionBudgets = useMemo(() => {
    void hierarchyRevision;
    return getDivisionBudgets();
  }, [hierarchyRevision]);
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

  // Sync selected branch filter if topbar branch changes
  useEffect(() => {
    if (selectedBranchId) {
      setSelectedBranchFilter(selectedBranchId);
    }
  }, [selectedBranchId]);

  // Listen to hierarchy changes (e.g., category parent moves) to immediately update reports
  useEffect(() => {
    const handleHierarchyUpdate = () => {
      setHierarchyRevision((v) => v + 1);
      refreshVouchers();
    };
    window.addEventListener('asopalav:hierarchy-updated', handleHierarchyUpdate);
    return () => {
      window.removeEventListener('asopalav:hierarchy-updated', handleHierarchyUpdate);
    };
  }, [refreshVouchers]);

  // Current physical cash in branch wallet (0 if unset, never fabricate phantom ₹1,00,000)
  const currentBranchCash = useMemo(() => {
    const targetKey = selectedBranchFilter === 'ALL' ? 'ALL' : selectedBranchFilter;
    const w = wallets[targetKey] || wallets['Aellp-ASI'];
    return w ? Number(w.cash_balance ?? 0) : 0;
  }, [wallets, selectedBranchFilter]);

  // Load wallet ledger, EOD till closing locks, and staff advances independently
  // so ledger math renders immediately without blocking on slower secondary tables
  const loadExtras = useCallback(async () => {
    setLoadingExtras(true);
    const branchToQuery = selectedBranchFilter === 'ALL' ? undefined : selectedBranchFilter;
    const p1 = erpService
      .getWalletLedger(branchToQuery)
      .then((data) => setLedgerEntries(data || []))
      .catch((err) => console.warn('Error loading ledger:', err));
    const p2 = erpService
      .getAllEodTillLocks(branchToQuery)
      .then((data) => setEodLocks(data || []))
      .catch((err) => console.warn('Error loading EOD locks:', err));
    const p3 = erpService
      .getStaffAdvances(branchToQuery)
      .then((data) => setAdvances(data || []))
      .catch((err) => console.warn('Error loading advances:', err));
    await Promise.all([p1, p2, p3]);
    setLoadingExtras(false);
  }, [selectedBranchFilter]);

  useEffect(() => {
    loadExtras();
    const handleWalletUpdate = () => loadExtras();
    window.addEventListener('asopalav:wallet-updated', handleWalletUpdate);
    window.addEventListener('asopalav:ledger-updated', handleWalletUpdate);
    window.addEventListener('asopalav:vouchers-updated', handleWalletUpdate);
    return () => {
      window.removeEventListener('asopalav:wallet-updated', handleWalletUpdate);
      window.removeEventListener('asopalav:ledger-updated', handleWalletUpdate);
      window.removeEventListener('asopalav:vouchers-updated', handleWalletUpdate);
    };
  }, [loadExtras]);

  // Date Range Bounds
  const dateBounds = useMemo(() => {
    const now = new Date();
    const todayStr = format(now, 'yyyy-MM-dd');

    switch (timeRange) {
      case 'today':
        return { start: todayStr, end: todayStr };
      case 'yesterday': {
        const yest = format(subDays(now, 1), 'yyyy-MM-dd');
        return { start: yest, end: yest };
      }
      case 'this_week':
        return {
          start: format(startOfWeek(now, { weekStartsOn: 1 }), 'yyyy-MM-dd'),
          end: todayStr,
        };
      case 'this_month':
        return {
          start: format(startOfMonth(now), 'yyyy-MM-dd'),
          end: todayStr,
        };
      case 'last_month': {
        const prevMonth = subMonths(now, 1);
        return {
          start: format(startOfMonth(prevMonth), 'yyyy-MM-dd'),
          end: format(new Date(prevMonth.getFullYear(), prevMonth.getMonth() + 1, 0), 'yyyy-MM-dd'),
        };
      }
      case 'this_quarter':
        return {
          start: format(startOfQuarter(now), 'yyyy-MM-dd'),
          end: todayStr,
        };
      case 'custom':
        return {
          start: customStartDate || '1970-01-01',
          end: customEndDate || '2099-12-31',
        };
      case 'all':
      default:
        return { start: '1970-01-01', end: '2099-12-31' };
    }
  }, [timeRange, customStartDate, customEndDate]);

  // Fetch 100M-scale exact PostgreSQL summary whenever branch or date range changes
  useEffect(() => {
    let active = true;
    const s = dateBounds.start !== '1970-01-01' ? dateBounds.start : null;
    const e = dateBounds.end !== '2099-12-31' ? dateBounds.end : null;
    Promise.all([
      erpService.getExactFinancialSummary(selectedBranchFilter, s, e),
      erpService.getExactDailyCashSummary(selectedBranchFilter, s, e),
    ])
      .then(([summaryRes, dailyRes]) => {
        if (active) {
          setExactSummary(summaryRes);
          setExactDaily(dailyRes);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedBranchFilter, dateBounds.start, dateBounds.end, ledgerEntries.length]);

  // Daily Cash Opening & Closing Engine (100M-row server RPC when available, paise-exact local fallback)
  const dailyCashFlow = useMemo(() => {
    const localSummary = calculateDailyCashBalances(
      ledgerEntries,
      currentBranchCash,
      dateBounds.start !== '1970-01-01' ? dateBounds.start : undefined,
      dateBounds.end !== '2099-12-31' ? dateBounds.end : undefined,
      activeVouchersList
    );

    if (!exactDaily || !Array.isArray(exactDaily.days) || exactDaily.days.length === 0) {
      return localSummary;
    }

    const entriesByDate = new Map<string, WalletLedger[]>();
    localSummary.days.forEach((d) => entriesByDate.set(d.date, d.entries));

    const serverDays = exactDaily.days.map((d) => {
      let displayDate = d.date;
      try {
        displayDate = format(new Date(`${d.date}T12:00:00`), 'dd MMM yyyy, EEE');
      } catch {}
      return {
        date: d.date,
        displayDate,
        opening: roundINR(d.opening),
        inflow: roundINR(d.inflow),
        outflow: roundINR(d.outflow),
        net: roundINR(d.net),
        closing: roundINR(d.closing),
        count: Number(d.tx_count || 0),
        entries: entriesByDate.get(d.date) || [],
      };
    });

    const chrono = [...serverDays].sort((a, b) => a.date.localeCompare(b.date));
    const periodInflows = fromPaise(chrono.reduce((sum, d) => sum + toPaise(d.inflow), 0));
    const periodOutflows = fromPaise(chrono.reduce((sum, d) => sum + toPaise(d.outflow), 0));
    const todayStr = format(new Date(), 'yyyy-MM-dd');
    const todayDay = serverDays.find((d) => d.date === todayStr);

    return {
      ...localSummary,
      periodOpening: chrono[0]?.opening ?? localSummary.periodOpening,
      periodClosing: chrono[chrono.length - 1]?.closing ?? localSummary.periodClosing,
      periodInflows,
      periodOutflows,
      periodNet: roundINR(periodInflows - periodOutflows),
      currentWalletCash: roundINR(exactDaily.current_wallet_cash),
      days: serverDays,
      today: todayDay
        ? {
            opening: todayDay.opening,
            inflow: todayDay.inflow,
            outflow: todayDay.outflow,
            net: todayDay.net,
            closing: todayDay.closing,
          }
        : localSummary.today,
    };
  }, [ledgerEntries, currentBranchCash, dateBounds, activeVouchersList, exactDaily]);

  // Filtered Expense Vouchers
  const filteredVouchers = useMemo(() => {
    return activeVouchersList.filter((v) => {
      // 1. Branch filter
      if (selectedBranchFilter !== 'ALL') {
        const branchMatch =
          v.branch_id === selectedBranchFilter ||
          v.branch_code === selectedBranchFilter ||
          (selectedBranchFilter === 'Aellp-ASI' && (v.branch_code === 'ASI' || v.branch_id === 'ASI')) ||
          (selectedBranchFilter === 'Aellp-CG' && (v.branch_code === 'CG' || v.branch_id === 'CG')) ||
          (selectedBranchFilter === 'Aellp-NAV' && (v.branch_code === 'NAV' || v.branch_id === 'NAV')) ||
          (selectedBranchFilter === 'Aellp-SUR' && (v.branch_code === 'SUR' || v.branch_id === 'SUR'));
        if (!branchMatch) return false;
      }

      // 2. Date filter
      const rawDate = v.payment_date || v.created_at || '';
      const vDate = normalizeDateToYMD(rawDate);
      if (dateBounds.start && vDate && vDate < dateBounds.start) {
        return false;
      }
      if (dateBounds.end && vDate && vDate > dateBounds.end) {
        return false;
      }

      // 3. Payment Mode filter
      if (selectedMode !== 'ALL' && v.payment_method !== selectedMode) {
        return false;
      }

      // 4. A-to-Z universal search query (amount, category, dept, user, bill #, UTR, GSTIN, date, splits)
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
  }, [activeVouchersList, selectedBranchFilter, dateBounds, selectedMode, searchQuery]);

  // Active Approved Vouchers (Excluding Voided & Pending & Advance Settlements)
  const approvedVouchers = useMemo(() => {
    return filteredVouchers.filter(
      (v) =>
        v.status !== 'Voided' &&
        v.status !== 'Pending_Approval' &&
        v.payment_type !== 'Advance_Settlement'
    );
  }, [filteredVouchers]);

  // Consolidated breakdown of filtered approved vouchers (server-exact at 100M+ rows, paise-exact local fallback)
  const voucherSummary = useMemo(() => {
    if (exactSummary && selectedMode === 'ALL' && !searchQuery.trim()) {
      const cashCount = approvedVouchers.filter((v) => v.payment_method === 'Physical_Cash').length;
      const upiCount = approvedVouchers.filter((v) => v.payment_method === 'Online_UPI').length;
      return {
        total: roundINR(exactSummary.vouchers.approved_total),
        cash: roundINR(exactSummary.vouchers.approved_cash),
        upi: roundINR(exactSummary.vouchers.approved_upi),
        count: Number(exactSummary.vouchers.approved_count || approvedVouchers.length),
        cashCount,
        upiCount,
      };
    }

    let totalPaise = 0;
    let cashPaise = 0;
    let upiPaise = 0;
    let cashCount = 0;
    let upiCount = 0;
    approvedVouchers.forEach((v) => {
      const amtP = toPaise(v.total_amount);
      totalPaise += amtP;
      if (v.payment_method === 'Physical_Cash') {
        cashPaise += amtP;
        cashCount++;
      } else if (v.payment_method === 'Online_UPI') {
        upiPaise += amtP;
        upiCount++;
      }
    });
    return {
      total: fromPaise(totalPaise),
      cash: fromPaise(cashPaise),
      upi: fromPaise(upiPaise),
      count: approvedVouchers.length,
      cashCount,
      upiCount,
    };
  }, [approvedVouchers, exactSummary, selectedMode, searchQuery]);

  // Filtered Staff Advances & Payroll Deductions
  const filteredAdvances = useMemo(() => {
    return advances.filter((a) => {
      // 1. Branch filter
      if (selectedBranchFilter !== 'ALL') {
        const bCode = a.branch_code || (a.branch_id ? a.branch_id.replace(/^Aellp-/, '') : '');
        const filterCode = selectedBranchFilter.replace(/^Aellp-/, '');
        if (a.branch_id !== selectedBranchFilter && bCode !== filterCode) return false;
      }

      // 2. Date filter
      const rawDate = a.advance_date || a.created_at || '';
      const aDate = normalizeDateToYMD(rawDate);
      if (dateBounds.start && aDate && aDate < dateBounds.start) return false;
      if (dateBounds.end && aDate && aDate > dateBounds.end) return false;

      // 3. Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const name = (a.staff_name || '').toLowerCase();
        const code = (a.staff_code || '').toLowerCase();
        const receipt = (a.receipt_number || '').toLowerCase();
        const dept = (a.department_name || '').toLowerCase();
        const purpose = (a.purpose || '').toLowerCase();
        if (
          !name.includes(q) &&
          !code.includes(q) &&
          !receipt.includes(q) &&
          !dept.includes(q) &&
          !purpose.includes(q)
        ) {
          return false;
        }
      }

      return true;
    });
  }, [advances, selectedBranchFilter, dateBounds, searchQuery]);

  // Staff Advances Summary Metrics (server-exact when unfiltered, paise-exact local fallback)
  const advancesSummary = useMemo(() => {
    if (exactSummary && !searchQuery.trim()) {
      const activeDueCount = filteredAdvances.filter((a) => Number(a.unsettled_balance) > 0).length;
      return {
        totalCount: Number(exactSummary.advances.count || filteredAdvances.length),
        activeDueCount,
        totalDisbursed: roundINR(exactSummary.advances.total_disbursed),
        totalRecovered: roundINR(exactSummary.advances.total_bills_submitted + exactSummary.advances.total_cash_returned),
        totalDue: roundINR(exactSummary.advances.total_unsettled),
      };
    }

    let totalDisbursedPaise = 0;
    let totalRecoveredPaise = 0;
    let totalDuePaise = 0;
    let activeDueCount = 0;

    filteredAdvances.forEach((a) => {
      const advP = toPaise(a.advance_amount);
      const recP = toPaise(a.bills_submitted_amount) + toPaise(a.cash_returned_amount);
      const dueP = toPaise(a.unsettled_balance);
      totalDisbursedPaise += advP;
      totalRecoveredPaise += recP;
      totalDuePaise += dueP;
      if (dueP > 0) activeDueCount++;
    });

    return {
      totalCount: filteredAdvances.length,
      activeDueCount,
      totalDisbursed: fromPaise(totalDisbursedPaise),
      totalRecovered: fromPaise(totalRecoveredPaise),
      totalDue: fromPaise(totalDuePaise),
    };
  }, [filteredAdvances, exactSummary, searchQuery]);

  // Automatically load line-level split items for any multi-employee split vouchers in view
  useEffect(() => {
    let isMounted = true;
    const splitVoucherNumbers = approvedVouchers
      .filter((v) => v.payment_type === 'Staff_Split' || (v.vendor_splits && v.vendor_splits.length > 0))
      .map((v) => v.voucher_number);

    if (splitVoucherNumbers.length > 0) {
      erpService.getSplitsForVouchers(splitVoucherNumbers).then((res) => {
        if (isMounted) {
          setSplitsMap(res);
        }
      }).catch((e) => {
        console.warn('Error loading splits for vouchers:', e);
      });
    } else {
      setSplitsMap({});
    }

    return () => {
      isMounted = false;
    };
  }, [approvedVouchers]);

  // --------------------------------------------------------------------------
  // FAANG-GRADE COST CENTERS & VENDOR PROCUREMENT MATRIX
  // --------------------------------------------------------------------------
  const costCenterReportData = useMemo(() => {
    const deptMap = new Map<string, {
      name: string;
      parentDivision: string;
      parentDivisionCode: string;
      amount: number;
      count: number;
      cashAmount: number;
      upiAmount: number;
      vendors: Map<string, { count: number; amount: number }>;
    }>();

    const divisionMap = new Map<string, {
      code: string;
      name: string;
      amount: number;
      count: number;
      childDepts: Map<string, number>;
    }>();

    const parentCatMap = new Map<string, {
      name: string;
      amount: number;
      count: number;
      childCats: Map<string, number>;
    }>();

    const vendorMap = new Map<string, {
      name: string;
      amount: number;
      count: number;
      cashAmount: number;
      upiAmount: number;
      primaryDept: string;
      primaryCat: string;
    }>();

    let totalAllocatedSpend = 0;
    const allAllocationItems: DrilldownVoucherItem[] = [];

    const processItem = (
      voucher: import('@/types/database').ExpenseVoucher,
      rawDept: string,
      cat: string,
      payee: string,
      amt: number,
      isCash: boolean
    ) => {
      const dept = normalizeCostCenterName(rawDept);
      totalAllocatedSpend += amt;
      const parentDiv = getParentDepartment(dept);
      const parentCat = getParentCategory(cat);

      allAllocationItems.push({
        voucher,
        allocatedAmount: amt,
        matchedDepartment: dept,
        matchedCategory: cat,
        matchedDivision: parentDiv.name,
        matchedPayee: payee,
      });

      // 1. Division rollup
      const div = divisionMap.get(parentDiv.code) || {
        code: parentDiv.code,
        name: parentDiv.name,
        amount: 0,
        count: 0,
        childDepts: new Map(),
      };
      div.amount += amt;
      div.count += 1;
      div.childDepts.set(dept, (div.childDepts.get(dept) || 0) + amt);
      divisionMap.set(parentDiv.code, div);

      // 2. Parent Category rollup
      const pCat = parentCatMap.get(parentCat) || {
        name: parentCat,
        amount: 0,
        count: 0,
        childCats: new Map(),
      };
      pCat.amount += amt;
      pCat.count += 1;
      pCat.childCats.set(cat, (pCat.childCats.get(cat) || 0) + amt);
      parentCatMap.set(parentCat, pCat);

      // 3. Child Department
      const d = deptMap.get(dept) || {
        name: dept,
        parentDivision: parentDiv.name,
        parentDivisionCode: parentDiv.code,
        amount: 0,
        count: 0,
        cashAmount: 0,
        upiAmount: 0,
        vendors: new Map(),
      };
      d.amount += amt;
      d.count += 1;
      if (isCash) d.cashAmount += amt; else d.upiAmount += amt;
      const vEntry = d.vendors.get(payee) || { count: 0, amount: 0 };
      vEntry.count += 1;
      vEntry.amount += amt;
      d.vendors.set(payee, vEntry);
      deptMap.set(dept, d);

      // 4. Vendor
      const vend = vendorMap.get(payee) || {
        name: payee,
        amount: 0,
        count: 0,
        cashAmount: 0,
        upiAmount: 0,
        primaryDept: dept,
        primaryCat: (cat === 'Advance Salary' || cat === 'Staff Adv for Exps') ? `${cat} (Staff Advance)` : cat,
      };
      vend.amount += amt;
      vend.count += 1;
      if (isCash) vend.cashAmount += amt; else vend.upiAmount += amt;
      vendorMap.set(payee, vend);
    };

    approvedVouchers
      .filter((v) => v.payment_type !== 'Advance_Settlement')
      .forEach((v) => {
        const isCash = v.payment_method === 'Physical_Cash';
        const splits = erpService.extractAllSplitsFromVoucher(v, splitsMap);

        if (splits.length > 0) {
          splits.forEach((s) => {
            const dept = s.departmentName || v.department_name || 'General Operations';
            const cat = s.categoryName || v.category_name || 'Operational Expense';
            const payee = s.staffName ? `${s.staffName}${s.staffCode ? ` (${s.staffCode})` : ''}` : (v.recipient_name || 'Unknown');
            const amt = Number(s.amount) || 0;
            processItem(v, dept, cat, payee, amt, isCash);
          });
          return;
        }

        const dept = v.department_name || 'General Operations';
        const cat = v.category_name || 'Operational Expense';
        const payee = v.recipient_name || 'Unknown';
        const amt = Number(v.total_amount) || 0;
        processItem(v, dept, cat, payee, amt, isCash);
      });

    // Format Departments list
    const departments = Array.from(deptMap.values()).map((d) => {
      let topVendorName = '-';
      let topVendorAmt = 0;
      d.vendors.forEach((val, k) => {
        if (val.amount > topVendorAmt) {
          topVendorAmt = val.amount;
          topVendorName = k;
        }
      });

      return {
        name: d.name,
        parentDivision: d.parentDivision,
        parentDivisionCode: d.parentDivisionCode,
        amount: d.amount,
        count: d.count,
        cashAmount: d.cashAmount,
        upiAmount: d.upiAmount,
        percentage: totalAllocatedSpend > 0 ? Math.round((d.amount / totalAllocatedSpend) * 1000) / 10 : 0,
        avgTicket: d.count > 0 ? Math.round(d.amount / d.count) : 0,
        primaryVendor: topVendorName,
        primaryVendorAmount: topVendorAmt,
      };
    }).sort((a, b) => b.amount - a.amount);

    // Format Parent Divisions list
    const parentDivisions = Array.from(divisionMap.values()).map((div) => {
      const children = Array.from(div.childDepts.entries()).map(([name, amt]) => ({
        name,
        amount: amt,
        percentage: div.amount > 0 ? Math.round((amt / div.amount) * 1000) / 10 : 0,
      })).sort((a, b) => b.amount - a.amount);

      return {
        code: div.code,
        name: div.name,
        amount: div.amount,
        count: div.count,
        percentage: totalAllocatedSpend > 0 ? Math.round((div.amount / totalAllocatedSpend) * 1000) / 10 : 0,
        childDepts: children,
      };
    }).sort((a, b) => b.amount - a.amount);

    // Format Parent Categories list
    const parentCategories = Array.from(parentCatMap.values()).map((pc) => {
      const children = Array.from(pc.childCats.entries()).map(([name, amt]) => ({
        name,
        amount: amt,
        percentage: pc.amount > 0 ? Math.round((amt / pc.amount) * 1000) / 10 : 0,
      })).sort((a, b) => b.amount - a.amount);

      return {
        name: pc.name,
        amount: pc.amount,
        count: pc.count,
        percentage: totalAllocatedSpend > 0 ? Math.round((pc.amount / totalAllocatedSpend) * 1000) / 10 : 0,
        childCats: children,
      };
    }).sort((a, b) => b.amount - a.amount);

    // Format Vendors list (Pareto sorted)
    const vendors = Array.from(vendorMap.values()).map((v) => ({
      ...v,
      percentage: totalAllocatedSpend > 0 ? Math.round((v.amount / totalAllocatedSpend) * 1000) / 10 : 0,
      avgTicket: v.count > 0 ? Math.round(v.amount / v.count) : 0,
    })).sort((a, b) => b.amount - a.amount);

    const top3VendorsSpend = vendors.slice(0, 3).reduce((sum, v) => sum + v.amount, 0);
    const top3Ratio = totalAllocatedSpend > 0 ? Math.round((top3VendorsSpend / totalAllocatedSpend) * 100) : 0;

    return {
      departments,
      vendors,
      parentDivisions,
      parentCategories,
      totalAllocatedSpend,
      totalDeptsCount: departments.length,
      totalVendorsCount: vendors.length,
      top3Ratio,
      allAllocationItems,
    };
  }, [approvedVouchers, splitsMap, hierarchyRevision]);

  // Unified Clipboard Copy Utility for Instant Excel / Google Sheets Pasting (TSV)
  const copyTableToClipboard = (
    headers: string[],
    rows: (string | number)[][],
    successToastMsg: string,
    stateSetter: (v: boolean) => void
  ) => {
    triggerHaptic();
    const tsv = [
      headers.join('\t'),
      ...rows.map((r) => r.map((c) => String(c ?? '').replace(/[\t\n\r]/g, ' ')).join('\t')),
    ].join('\n');

    const fallbackCopy = () => {
      const ta = document.createElement('textarea');
      ta.value = tsv;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      try {
        document.execCommand('copy');
        stateSetter(true);
        setTimeout(() => stateSetter(false), 2500);
        showToast({ type: 'success', title: 'Rows Copied', message: successToastMsg });
      } catch {
        showToast({ type: 'error', title: 'Copy Failed', message: 'Could not access clipboard' });
      } finally {
        document.body.removeChild(ta);
      }
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(tsv)
        .then(() => {
          stateSetter(true);
          setTimeout(() => stateSetter(false), 2500);
          showToast({ type: 'success', title: 'Rows Copied', message: successToastMsg });
        })
        .catch(() => fallbackCopy());
    } else {
      fallbackCopy();
    }
  };

  // --------------------------------------------------------------------------
  // CENTRALIZED EXPORT GENERATORS & CLIPBOARD HANDLERS
  // --------------------------------------------------------------------------

  // 1. Daily Cash Statement CSV Export
  const handleExportDailyCashStatement = () => {
    triggerHaptic();
    const headers = [
      'Date',
      'Calendar Day',
      'Opening Cash (INR)',
      'Cash Inflows (+) Float (INR)',
      'Cash Outflows (-) Expenses (INR)',
      'Net Movement (INR)',
      'Closing Cash (INR)',
      'Transaction Count',
      'Status',
    ];

    const rows = dailyCashFlow.days.map((d) => [
      `"${d.date}"`,
      `"${d.displayDate}"`,
      Number(d.opening) || 0,
      Number(d.inflow) || 0,
      Number(d.outflow) || 0,
      Number(d.net) || 0,
      Number(d.closing) || 0,
      d.count,
      `"Balanced"`,
    ]);

    const csv = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    downloadBlob(
      `Daily_Cash_Statement_${selectedBranchFilter}_${dateBounds.start}_to_${dateBounds.end}.csv`,
      csv
    );
    showToast({
      type: 'success',
      title: 'Cash Statement Exported',
      message: 'Downloaded verified daily opening and closing cash statement.',
    });
  };

  // Copy Daily Cash Statement to Clipboard
  const handleCopyDailyCash = () => {
    const headers = [
      'Date',
      'Calendar Day',
      'Opening Cash (INR)',
      'Cash Added (+) (INR)',
      'Cash Spent (-) (INR)',
      'Net Change (INR)',
      'Closing Cash (INR)',
      'Transaction Count',
      'Status',
    ];

    const rows = dailyCashFlow.days.map((d) => [
      d.date,
      d.displayDate,
      Number(d.opening) || 0,
      Number(d.inflow) || 0,
      Number(d.outflow) || 0,
      Number(d.net) || 0,
      Number(d.closing) || 0,
      d.count,
      'Balanced',
    ]);

    copyTableToClipboard(
      headers,
      rows,
      `Copied ${rows.length} cash statement rows. Ready to paste into Excel!`,
      setCopiedDailyCash
    );
  };

  // 2. Expense Vouchers Register CSV Export
  const handleExportVouchersRegisterCSV = () => {
    triggerHaptic();
    const headers = [
      'Voucher No',
      'Date',
      'Showroom',
      'Category Name',
      'Parent Group',
      'Cost Center / Department',
      'Recipient / Payee',
      'Bill / Invoice No',
      'Payment Mode',
      'Gross Amount (INR)',
      'Status',
      'Remarks / Narration',
      'Staff Code',
    ];

    const rows = approvedVouchers.map((v) => {
      const vDate = v.payment_date ? v.payment_date.slice(0, 10) : '';
      const bCode = v.branch_code || (v.branch_id ? v.branch_id.replace(/^Aellp-/, '') : 'ASI');
      const cat = v.category_name || 'General Expense';
      const parentCat = getParentCategory(cat);
      const dept = v.department_name || 'General Operations';
      const payee = (v.recipient_name || '').replace(/"/g, '""');
      const bill = (v.bill_number || '').replace(/"/g, '""');
      const mode = v.payment_method === 'Physical_Cash' ? 'Cash' : 'UPI';
      const amt = Number(v.total_amount) || 0;
      const status = v.status || 'Approved';
      const remarks = (v.remarks || '').replace(/"/g, '""');
      const staff = (v.requested_by_staff_code || '').replace(/"/g, '""');

      return [
        `"${v.voucher_number || ''}"`,
        `"${vDate}"`,
        `"${bCode}"`,
        `"${cat.replace(/"/g, '""')}"`,
        `"${parentCat.replace(/"/g, '""')}"`,
        `"${dept.replace(/"/g, '""')}"`,
        `"${payee}"`,
        `"${bill}"`,
        `"${mode}"`,
        amt,
        `"${status}"`,
        `"${remarks}"`,
        `"${staff}"`,
      ].join(',');
    });

    const csv = '\uFEFF' + [headers.join(','), ...rows].join('\n');
    downloadBlob(
      `Asopalav_Expense_Vouchers_Register_${selectedBranchFilter}_${dateBounds.start}_to_${dateBounds.end}.csv`,
      csv
    );
    showToast({
      type: 'success',
      title: 'Vouchers Register Exported',
      message: `Exported ${rows.length} expense vouchers to CSV with full parent-child hierarchy.`,
    });
  };

  // Copy Expense Vouchers Register to Clipboard
  const handleCopyVouchersRegister = () => {
    const headers = [
      'Voucher No',
      'Date',
      'Showroom',
      'Category Name',
      'Parent Group',
      'Cost Center / Department',
      'Recipient / Payee',
      'Bill / Invoice No',
      'Payment Mode',
      'Gross Amount (INR)',
      'Status',
      'Remarks / Narration',
      'Staff Code',
    ];

    const rows = approvedVouchers.map((v) => {
      const vDate = v.payment_date ? v.payment_date.slice(0, 10) : '';
      const bCode = v.branch_code || (v.branch_id ? v.branch_id.replace(/^Aellp-/, '') : 'ASI');
      const cat = v.category_name || 'General Expense';
      const parentCat = getParentCategory(cat);
      const dept = v.department_name || 'General Operations';
      const payee = v.recipient_name || '';
      const bill = v.bill_number || '';
      const mode = v.payment_method === 'Physical_Cash' ? 'Cash' : 'UPI';
      const amt = Number(v.total_amount) || 0;
      const status = v.status || 'Approved';
      const remarks = v.remarks || '';
      const staff = v.requested_by_staff_code || '';

      return [v.voucher_number || '', vDate, bCode, cat, parentCat, dept, payee, bill, mode, amt, status, remarks, staff];
    });

    copyTableToClipboard(
      headers,
      rows,
      `Copied ${rows.length} voucher records. Ready to paste into Excel!`,
      setCopiedVouchers
    );
  };

  // 3. Staff Advances & Monthly Payroll Deductions CSV Export
  const handleExportPayrollDeductions = () => {
    triggerHaptic();
    const currentMonth = format(new Date(), 'MMMM yyyy');
    const headers = [
      'Staff Member',
      'Department',
      'Staff Code',
      'Showroom',
      'Receipt / Voucher No.',
      'Disbursal Date',
      'Advance Disbursed (INR)',
      'Bills Submitted (INR)',
      'Cash Returned (INR)',
      'Remaining Balance Due (INR)',
      'Payroll Deduction Month',
      'Payment Mode',
      'Status',
      'Purpose / Notes',
    ];

    const activeDeductions = filteredAdvances.filter((a) => a.unsettled_balance > 0);
    const exportList = activeDeductions.length > 0 ? activeDeductions : filteredAdvances;

    const rows = exportList.map((adv) => [
      `"${adv.staff_name.replace(/"/g, '""')}"`,
      `"${(adv.department_name || 'General Operations').replace(/"/g, '""')}"`,
      `"${adv.staff_code}"`,
      `"${adv.branch_code || (adv.branch_id ? adv.branch_id.replace(/^Aellp-/, '') : 'ASI')}"`,
      `"${adv.receipt_number}"`,
      `"${adv.advance_date}"`,
      adv.advance_amount,
      adv.bills_submitted_amount || 0,
      adv.cash_returned_amount || 0,
      adv.unsettled_balance,
      `"${adv.salary_deduction_month || currentMonth}"`,
      `"${adv.payment_method === 'Online_UPI' ? 'UPI' : 'Cash'}"`,
      `"${adv.status.replace(/_/g, ' ')}"`,
      `"${(adv.purpose || '').replace(/"/g, '""')}"`,
    ]);

    const csv = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    downloadBlob(
      `Asopalav_Staff_Salary_Deductions_${selectedBranchFilter}_${format(new Date(), 'yyyy_MM')}.csv`,
      csv
    );
    showToast({
      type: 'success',
      title: 'Payroll Deductions Exported',
      message: `Exported ${rows.length} staff advance deduction lines for month-end payroll processing.`,
    });
  };

  // Copy Payroll Deductions to Clipboard
  const handleCopyPayrollDeductions = () => {
    const currentMonth = format(new Date(), 'MMMM yyyy');
    const headers = [
      'Staff Member',
      'Department',
      'Staff Code',
      'Showroom',
      'Receipt No',
      'Disbursal Date',
      'Advance Amount (INR)',
      'Bills Submitted (INR)',
      'Cash Returned (INR)',
      'Balance Due (INR)',
      'Deduction Month',
      'Payment Mode',
      'Status',
      'Purpose',
    ];
    const activeDeductions = filteredAdvances.filter((a) => a.unsettled_balance > 0);
    const exportList = activeDeductions.length > 0 ? activeDeductions : filteredAdvances;

    const rows = exportList.map((adv) => [
      adv.staff_name,
      adv.department_name || 'General Operations',
      adv.staff_code,
      adv.branch_code || (adv.branch_id ? adv.branch_id.replace(/^Aellp-/, '') : 'ASI'),
      adv.receipt_number,
      adv.advance_date,
      adv.advance_amount,
      adv.bills_submitted_amount || 0,
      adv.cash_returned_amount || 0,
      adv.unsettled_balance,
      adv.salary_deduction_month || currentMonth,
      adv.payment_method === 'Online_UPI' ? 'UPI' : 'Cash',
      adv.status.replace(/_/g, ' '),
      adv.purpose || '',
    ]);

    copyTableToClipboard(
      headers,
      rows,
      `Copied ${rows.length} payroll deduction rows. Ready to paste into Excel!`,
      setCopiedPayroll
    );
  };

  // 4. Cost Centers & Vendors Full CSV Export
  const handleExportCostCentersCSV = () => {
    triggerHaptic();
    const deptHeaders = ['Rank', 'Department Name', 'Total Spend (INR)', '% Share', 'Voucher Count', 'Average Ticket (INR)', 'Cash Spend (INR)', 'UPI Spend (INR)', 'Primary Payee'];
    const deptRows = costCenterReportData.departments.map((d, idx) => [
      idx + 1,
      `"${d.name.replace(/"/g, '""')}"`,
      d.amount,
      `${d.percentage}%`,
      d.count,
      d.avgTicket,
      d.cashAmount,
      d.upiAmount,
      `"${d.primaryVendor.replace(/"/g, '""')}"`,
    ]);

    const vendorHeaders = ['Rank', 'Vendor / Payee Name', 'Primary Department', 'Primary Category', 'Total Paid (INR)', '% Share', 'Bills Count', 'Average Ticket (INR)', 'Cash Paid (INR)', 'UPI Paid (INR)'];
    const vendorRows = costCenterReportData.vendors.map((v, idx) => [
      idx + 1,
      `"${v.name.replace(/"/g, '""')}"`,
      `"${v.primaryDept.replace(/"/g, '""')}"`,
      `"${v.primaryCat.replace(/"/g, '""')}"`,
      v.amount,
      `${v.percentage}%`,
      v.count,
      v.avgTicket,
      v.cashAmount,
      v.upiAmount,
    ]);

    const csvContent =
      '\uFEFF' +
      '--- DEPARTMENT COST CENTERS ALLOCATION ---\n' +
      [deptHeaders.join(','), ...deptRows.map((r) => r.join(','))].join('\n') +
      '\n\n--- PARETO VENDOR PROCUREMENT MATRIX ---\n' +
      [vendorHeaders.join(','), ...vendorRows.map((r) => r.join(','))].join('\n');

    downloadBlob(
      `Asopalav_Cost_Centers_and_Vendors_${selectedBranchFilter}_${dateBounds.start}_to_${dateBounds.end}.csv`,
      csvContent
    );
    showToast({
      type: 'success',
      title: 'Cost Centers & Vendors Exported',
      message: `Exported ${costCenterReportData.departments.length} cost centers and ${costCenterReportData.vendors.length} vendors to CSV.`,
    });
  };

  // Copy Cost Centers Data to Clipboard
  const handleCopyCostCenters = () => {
    const headers = [
      'Rank',
      'Cost Center / Department',
      'Parent Division',
      'Total Spend (INR)',
      '% Share',
      'Vouchers Count',
      'Average Ticket (INR)',
      'Cash Spend (INR)',
      'UPI Spend (INR)',
      'Primary Vendor',
    ];
    const rows = costCenterReportData.departments.map((d, idx) => [
      idx + 1,
      d.name,
      d.parentDivision,
      d.amount,
      `${d.percentage}%`,
      d.count,
      d.avgTicket,
      d.cashAmount,
      d.upiAmount,
      d.primaryVendor,
    ]);
    copyTableToClipboard(
      headers,
      rows,
      `Copied ${rows.length} cost center allocation rows. Ready to paste in Excel!`,
      setCopiedCostCenters
    );
  };

  // 5. EOD Day-End Closings CSV Export
  const handleExportEodClosingsCSV = () => {
    triggerHaptic();
    const headers = [
      'Date',
      'Showroom',
      'Cashier Name',
      'Expected Cash (INR)',
      'Counted Cash (INR)',
      'Variance (INR)',
      'Slip ID',
      'Status',
    ];
    const rows = eodLocks.map((lock) => [
      `"${lock.lock_date || lock.locked_date || lock.lockedDate || ''}"`,
      `"${lock.branch_id || lock.branchCode || 'ASI'}"`,
      `"${(lock.cashier_name || lock.locked_by_name || lock.lockedByName || 'Cashier').replace(/"/g, '""')}"`,
      Number(lock.system_cash_balance || lock.expected_balance || lock.expectedBalance) || 0,
      Number(lock.physical_counted_cash || lock.counted_balance || lock.countedBalance) || 0,
      Number(lock.discrepancy || 0),
      `"${lock.slip_id || lock.slipId || ''}"`,
      `"${(lock.status || 'Locked').replace(/"/g, '""')}"`,
    ]);

    const csv = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    downloadBlob(
      `Asopalav_EOD_Closings_${selectedBranchFilter}_${dateBounds.start}_to_${dateBounds.end}.csv`,
      csv
    );
    showToast({
      type: 'success',
      title: 'EOD Closings Exported',
      message: `Exported ${rows.length} day-end closing records to CSV.`,
    });
  };

  // Copy EOD Closings to Clipboard
  const handleCopyEodClosings = () => {
    const headers = [
      'Date',
      'Showroom',
      'Cashier Name',
      'Expected Cash (INR)',
      'Counted Cash (INR)',
      'Variance (INR)',
      'Slip ID',
      'Status',
    ];
    const rows = eodLocks.map((lock) => [
      lock.lock_date || lock.locked_date || lock.lockedDate || '',
      lock.branch_id || lock.branchCode || 'ASI',
      lock.cashier_name || lock.locked_by_name || lock.lockedByName || 'Cashier',
      Number(lock.system_cash_balance || lock.expected_balance || lock.expectedBalance) || 0,
      Number(lock.physical_counted_cash || lock.counted_balance || lock.countedBalance) || 0,
      Number(lock.discrepancy || 0),
      lock.slip_id || lock.slipId || '',
      lock.status || 'Locked',
    ]);
    copyTableToClipboard(
      headers,
      rows,
      `Copied ${rows.length} day-end closing records. Ready to paste into Excel!`,
      setCopiedEod
    );
  };

  // 2. Tally Prime Master CSV Export (Full Support for Multi-Employee Split Items)
  const handleExportTally = () => {
    triggerHaptic();
    const headers = [
      'Vch Date (YYYY-MM-DD)',
      'Voucher Type',
      'Voucher Number',
      'Line #',
      'Reference / Bill No',
      'Cost Centre (Branch)',
      'Department',
      'Debit Ledger (Expense Account)',
      'Debit Amount (INR)',
      'Credit Ledger (Cash / UPI Account)',
      'Credit Amount (INR)',
      'Beneficiary / Payee Name',
      'Staff Code',
      'Payment Mode',
      'Narration / Purpose',
    ];

    const exportVouchers = approvedVouchers.filter((v) => v.payment_type !== 'Advance_Settlement');
    const rows: string[] = [];

    exportVouchers.forEach((v) => {
      const vDate = v.payment_date ? v.payment_date.slice(0, 10) : '';
      const vType = 'Payment';
      const vNum = v.voucher_number || '';
      const branchCode = v.branch_code || (v.branch_id ? v.branch_id.replace(/^Aellp-/, '') : 'ASI');
      const costCentre = `Showroom ${branchCode}`;
      const creditLedger =
        v.payment_method === 'Physical_Cash'
          ? `Cash on Hand - ${branchCode} A/c`
          : `UPI Current A/c - ${branchCode}`;
      const mode = v.payment_method === 'Physical_Cash' ? 'Cash' : 'UPI';
      const splits = erpService.extractAllSplitsFromVoucher(v, splitsMap);

      if (splits.length > 0) {
        // Multi-employee split breakdown (1 real row per staff member)
        splits.forEach((s, idx) => {
          const refBill = s.billNumber || v.bill_number ? `Bill: ${s.billNumber || v.bill_number}` : 'Split Voucher';
          const department = s.departmentName || v.department_name || 'General Operations';
          const cat = s.categoryName || v.category_name || 'General Store Expense';
          const isSalaryAdv = cat === 'Advance Salary' || cat === 'Staff Adv for Exps';
          const debitLedger = isSalaryAdv ? 'Advance Against Salary - Staff A/c' : `${cat} A/c`;
          const splitAmount = Number(s.amount) || 0;
          const payee = (s.staffName || v.recipient_name || 'Counter Expense').replace(/"/g, '""');
          const staffCode = (s.staffCode || '').replace(/"/g, '""');
          const narration = (s.description || v.remarks || `Split line item for ${payee}`).replace(/"/g, '""');

          rows.push([
            `"${vDate}"`,
            `"${vType}"`,
            `"${vNum}"`,
            idx + 1,
            `"${refBill}"`,
            `"${costCentre}"`,
            `"${department}"`,
            `"${debitLedger}"`,
            splitAmount,
            `"${creditLedger}"`,
            splitAmount,
            `"${payee}"`,
            `"${staffCode}"`,
            `"${mode}"`,
            `"${narration}"`,
          ].join(','));
        });
      } else {
        // Single line voucher
        const refBill = v.bill_number ? `Bill: ${v.bill_number}` : 'Cash Voucher';
        const department = v.department_name || 'General Operations';
        const cat = v.category_name || 'General Store Expense';
        const isSalaryAdv = cat === 'Advance Salary' || cat === 'Staff Adv for Exps';
        const debitLedger = isSalaryAdv ? 'Advance Against Salary - Staff A/c' : `${cat} A/c`;
        const amount = Number(v.total_amount) || 0;
        const payee = (v.recipient_name || 'Counter Expense').replace(/"/g, '""');
        const narration = (v.remarks || `Expense disbursement for ${v.category_name || 'Store Operations'}`).replace(
          /"/g,
          '""'
        );

        rows.push([
          `"${vDate}"`,
          `"${vType}"`,
          `"${vNum}"`,
          1,
          `"${refBill}"`,
          `"${costCentre}"`,
          `"${department}"`,
          `"${debitLedger}"`,
          amount,
          `"${creditLedger}"`,
          amount,
          `"${payee}"`,
          '""',
          `"${mode}"`,
          `"${narration}"`,
        ].join(','));
      }
    });

    const csv = '\uFEFF' + [headers.join(','), ...rows].join('\n');
    downloadBlob(
      `Asopalav_Tally_Prime_Export_${selectedBranchFilter}_${dateBounds.start}_to_${dateBounds.end}.csv`,
      csv
    );
    showToast({
      type: 'success',
      title: 'Tally Prime Export Ready',
      message: `Exported ${rows.length} itemized line entries for accounting entry.`,
    });
  };

  // 2B. Official Tally Prime XML Export (Multi-ledger breakdown for Split Vouchers)
  const handleExportTallyXML = () => {
    triggerHaptic();
    const exportRows = approvedVouchers.filter((v) => v.payment_type !== 'Advance_Settlement');

    const escapeXml = (str: string) =>
      str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');

    const voucherXmls = exportRows
      .map((v) => {
        const vDateStr = v.payment_date ? v.payment_date.slice(0, 10).replace(/-/g, '') : '20261019';
        const branchCode = v.branch_code || (v.branch_id ? v.branch_id.replace(/^Aellp-/, '') : 'ASI');
        const creditLedger =
          v.payment_method === 'Physical_Cash'
            ? `Cash on Hand - ${branchCode} A/c`
            : `UPI Current A/c - ${branchCode}`;
        const totalAmount = Number(v.total_amount) || 0;
        const narration = escapeXml(
          v.remarks ||
            `Expense disbursement for ${v.category_name || 'Store Operations'} to ${v.recipient_name || 'Vendor'}`
        );

        const splits = erpService.extractAllSplitsFromVoucher(v, splitsMap);

        // If split across multiple employees, create separate DEBIT entries for each employee
        let debitLedgerEntries = '';
        if (splits.length > 0) {
          debitLedgerEntries = splits
            .map((s) => {
              const cat = s.categoryName || v.category_name || 'General Store Expense';
              const isSalaryAdv = cat === 'Advance Salary' || cat === 'Staff Adv for Exps';
              const debitLedger = isSalaryAdv ? 'Advance Against Salary - Staff A/c' : `${cat} - ${s.staffName || 'Staff'} A/c`;
              const sAmount = Number(s.amount) || 0;
              return `          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${escapeXml(debitLedger)}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
            <AMOUNT>-${sAmount.toFixed(2)}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>`;
            })
            .join('\n');
        } else {
          const cat = v.category_name || 'General Store Expense';
          const isSalaryAdv = cat === 'Advance Salary' || cat === 'Staff Adv for Exps';
          const debitLedger = isSalaryAdv ? 'Advance Against Salary - Staff A/c' : `${cat} A/c`;
          debitLedgerEntries = `          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${escapeXml(debitLedger)}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
            <AMOUNT>-${totalAmount.toFixed(2)}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>`;
        }

        return `      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <VOUCHER VCHTYPE="Payment" ACTION="Create">
          <DATE>${vDateStr}</DATE>
          <VOUCHERTYPENAME>Payment</VOUCHERTYPENAME>
          <VOUCHERNUMBER>${escapeXml(v.voucher_number || '')}</VOUCHERNUMBER>
          <REFERENCE>${escapeXml(v.bill_number || '')}</REFERENCE>
          <PARTYLEDGERNAME>${escapeXml(creditLedger)}</PARTYLEDGERNAME>
          <NARRATION>${narration}</NARRATION>
${debitLedgerEntries}
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${escapeXml(creditLedger)}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
            <AMOUNT>${totalAmount.toFixed(2)}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
        </VOUCHER>
      </TALLYMESSAGE>`;
      })
      .join('\n');

    const xml = `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>All Masters</REPORTNAME>
      </REQUESTDESC>
      <REQUESTDATA>
${voucherXmls}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;

    downloadBlob(
      `Asopalav_Tally_Prime_Import_${selectedBranchFilter}_${dateBounds.start}_to_${dateBounds.end}.xml`,
      xml,
      'application/xml;charset=utf-8;'
    );

    showToast({
      type: 'success',
      title: 'Tally Prime XML Exported',
      message: `Exported ${exportRows.length} vouchers with itemized split ledgers in native Tally Prime XML.`,
    });
  };

  // 3. Copy Tally Data to Clipboard
  const handleCopyTallyToClipboard = () => {
    triggerHaptic();
    const headers = [
      'Date',
      'Voucher #',
      'Expense Ledger',
      'Debit (₹)',
      'Credit Ledger',
      'Credit (₹)',
      'Branch',
      'Payee',
      'Mode',
      'Narration',
    ];

    const exportRows = approvedVouchers.filter((v) => v.payment_type !== 'Advance_Settlement');

    const rows: (string | number)[][] = [];
    exportRows.forEach((v) => {
      const vDate = v.payment_date ? v.payment_date.slice(0, 10) : '';
      const vNum = v.voucher_number || '';
      const branchCode = v.branch_code || (v.branch_id ? v.branch_id.replace(/^Aellp-/, '') : 'ASI');
      const creditLedger =
        v.payment_method === 'Physical_Cash'
          ? `Cash on Hand - ${branchCode}`
          : `UPI Current - ${branchCode}`;
      const mode = v.payment_method === 'Physical_Cash' ? 'Cash' : 'UPI';
      const splits = erpService.extractAllSplitsFromVoucher(v, splitsMap);

      if (tallyViewMode === 'itemized' && splits.length > 0) {
        splits.forEach((s) => {
          const staffTag = s.staffCode ? ` (${s.staffCode})` : '';
          const payee = s.staffName ? `${s.staffName}${staffTag}` : v.recipient_name;
          const cat = s.categoryName || v.category_name || 'Expense';
          const isSalaryAdv = cat === 'Advance Salary' || cat === 'Staff Adv for Exps';
          const debitLedger = isSalaryAdv ? 'Advance Against Salary - Staff A/c' : `${cat} A/c`;
          const amount = Number(s.amount) || 0;
          const narration = s.description || v.remarks || '';
          rows.push([vDate, vNum, debitLedger, amount, creditLedger, amount, branchCode, payee, mode, narration]);
        });
      } else {
        const debitLedger = `${v.category_name || 'Expense'} A/c`;
        const amount = Number(v.total_amount) || 0;
        const payee = v.recipient_name || '';
        const narration = v.remarks || '';
        rows.push([vDate, vNum, debitLedger, amount, creditLedger, amount, branchCode, payee, mode, narration]);
      }
    });

    copyTableToClipboard(
      headers,
      rows,
      `Copied ${rows.length} Tally ledger entries. Ready to paste into Excel!`,
      setCopiedTally
    );
  };

  // Print Historical EOD Closing Slip
  const handlePrintEodSlip = (lock: any) => {
    triggerHaptic();
    const printWin = window.open('', '_blank', 'width=600,height=750');
    if (!printWin) {
      window.print();
      return;
    }

    const d = lock.denominations || {};
    const denomRows = [
      { name: '₹500 Notes', count: d.c500 || 0, total: (d.c500 || 0) * 500 },
      { name: '₹200 Notes', count: d.c200 || 0, total: (d.c200 || 0) * 200 },
      { name: '₹100 Notes', count: d.c100 || 0, total: (d.c100 || 0) * 100 },
      { name: '₹50 Notes', count: d.c50 || 0, total: (d.c50 || 0) * 50 },
      { name: '₹20 Notes', count: d.c20 || 0, total: (d.c20 || 0) * 20 },
      { name: '₹10 Notes', count: d.c10 || 0, total: (d.c10 || 0) * 10 },
      { name: '₹5 Notes/Coins', count: d.c5 || 0, total: (d.c5 || 0) * 5 },
      { name: '₹2 Coins', count: d.c2 || 0, total: (d.c2 || 0) * 2 },
      { name: '₹1 Coins', count: d.c1 || 0, total: (d.c1 || 0) * 1 },
      { name: 'Loose Coins Value', count: '-', total: d.coins || 0 },
    ].filter((r) => r.total > 0);

    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Till Closing Slip - ${lock.slip_id || lock.slipId || 'EOD'}</title>
        <style>
          @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; padding: 24px; color: #111; max-width: 440px; margin: 0 auto; }
          .header { text-align: center; border-bottom: 2px dashed #444; padding-bottom: 12px; margin-bottom: 14px; }
          .brand { font-size: 16px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; }
          .sub { font-size: 11px; color: #555; margin-top: 2px; }
          .title { font-size: 13px; font-weight: 700; text-transform: uppercase; margin-top: 8px; border: 1px solid #111; padding: 3px 6px; display: inline-block; }
          .meta-row { display: flex; justify-content: space-between; font-size: 11px; margin: 4px 0; font-family: monospace; }
          table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 11px; font-family: monospace; }
          th, td { padding: 4px; text-align: right; border-bottom: 1px dotted #ccc; }
          th:first-child, td:first-child { text-align: left; }
          th { border-bottom: 1px solid #111; border-top: 1px solid #111; font-weight: 700; text-transform: uppercase; font-size: 10px; }
          .total-row { font-weight: 700; border-top: 2px solid #111; border-bottom: 2px solid #111; font-size: 12px; }
          .signatures { display: flex; justify-content: space-between; margin-top: 40px; font-size: 11px; }
          .sig-box { width: 45%; border-top: 1px solid #111; text-align: center; padding-top: 6px; }
        </style>
      </head>
      <body>
        <div class="header">
          <div class="brand">ASOPALAV ENDEAVOURS LLP</div>
          <div class="sub">Showroom Cash Till Closing &amp; Physical Count Slip</div>
          <div class="title">EOD TILL LOCK: ${lock.slip_id || lock.slipId || 'EOD'}</div>
        </div>
        <div class="meta-row"><span>Branch:</span><strong>${lock.branch_id || lock.branchCode || 'ASI'}</strong></div>
        <div class="meta-row"><span>Date:</span><span>${lock.lock_date || lock.date}</span></div>
        <div class="meta-row"><span>Cashier (Counted):</span><strong>${lock.cashier_name || lock.cashier || 'Cashier'}</strong></div>
        <div class="meta-row"><span>Supervisor (Verified):</span><strong>${lock.supervisor_name || lock.supervisor || 'Manager'}</strong></div>
        <table>
          <thead>
            <tr><th>Denomination</th><th>Count</th><th>Total (INR)</th></tr>
          </thead>
          <tbody>
            ${denomRows.map((r) => `<tr><td>${r.name}</td><td>${r.count}</td><td>${r.total.toFixed(2)}</td></tr>`).join('')}
            <tr class="total-row">
              <td>PHYSICAL TOTAL:</td>
              <td></td>
              <td>₹${Number(lock.physical_counted_cash || lock.physicalCounted || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
            </tr>
          </tbody>
        </table>
        <div class="meta-row"><span>System Expected:</span><span>₹${Number(lock.system_cash_balance || lock.systemBalance || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span></div>
        <div class="meta-row"><span>Cash Variance:</span><strong>₹${Number(lock.cash_variance || lock.variance || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong></div>
        ${lock.notes || lock.note ? `<div class="meta-row" style="margin-top:8px;"><span>Note:</span><em>${lock.notes || lock.note}</em></div>` : ''}
        <div class="signatures">
          <div class="sig-box">Cashier Signature</div>
          <div class="sig-box">Store Manager Signature</div>
        </div>
        <script>
          window.onload = function() { window.print(); }
        </script>
      </body>
      </html>
    `;

    printWin.document.write(html);
    printWin.document.close();
  };

  // Tally preview rows (Supports Itemized Split Breakdown per Staff / Vendor)
  const tallyPreviewRows = useMemo(() => {
    const list: Array<{
      id: string;
      date: string;
      voucherNumber: string;
      lineLabel?: string;
      debitLedger: string;
      parentCategory?: string;
      creditLedger: string;
      amount: number;
      costCenter: string;
      department: string;
      parentDivision?: string;
      payee: string;
      staffCode?: string;
      paymentMode: string;
      billNumber: string;
      narration: string;
      isSplitRow?: boolean;
      totalSplitsCount?: number;
    }> = [];

    approvedVouchers
      .filter((v) => v.payment_type !== 'Advance_Settlement')
      .forEach((v) => {
        const creditLedger =
          v.payment_method === 'Physical_Cash'
            ? `Cash on Hand - ${v.branch_code || 'ASI'} A/c`
            : `UPI Current A/c - ${v.branch_code || 'ASI'}`;
        const costCenter = `Showroom ${v.branch_code || 'ASI'}`;
        const vDate = v.payment_date ? v.payment_date.slice(0, 10) : '';
        const splits = erpService.extractAllSplitsFromVoucher(v, splitsMap);

        if (tallyViewMode === 'itemized' && splits.length > 0) {
          splits.forEach((s, idx) => {
            const staffTag = s.staffCode ? ` (${s.staffCode})` : '';
            const payeeName = s.staffName ? `${s.staffName}${staffTag}` : v.recipient_name;
            const rawCat = s.categoryName || v.category_name || 'Expense';
            const debitLedger = `${rawCat} A/c`;
            const parentCategory = getParentCategory(rawCat);
            const rawDept = s.departmentName || v.department_name || 'General';
            const parentDivision = getParentDepartment(rawDept).name;
            const narration = s.description || v.remarks || `Split expense for ${payeeName}`;

            list.push({
              id: `${v.id}-split-${idx}`,
              date: vDate,
              voucherNumber: v.voucher_number,
              lineLabel: `Line ${idx + 1}/${splits.length}`,
              debitLedger,
              parentCategory,
              creditLedger,
              amount: Number(s.amount) || 0,
              costCenter,
              department: rawDept,
              parentDivision,
              payee: payeeName,
              staffCode: s.staffCode,
              paymentMode: v.payment_method === 'Physical_Cash' ? 'Cash' : 'UPI',
              billNumber: s.billNumber || v.bill_number || 'N/A',
              narration,
              isSplitRow: true,
              totalSplitsCount: splits.length,
            });
          });
        } else {
          const rawCat = v.category_name || 'Expense';
          const parentCategory = getParentCategory(rawCat);
          const rawDept = v.department_name || 'General';
          const parentDivision = getParentDepartment(rawDept).name;

          list.push({
            id: v.id,
            date: vDate,
            voucherNumber: v.voucher_number,
            lineLabel: splits.length > 0 ? `${splits.length} Splits` : undefined,
            debitLedger: (v.category_name === 'Advance Salary' || v.category_name === 'Staff Adv for Exps')
              ? 'Advance Against Salary - Staff A/c'
              : `${rawCat} A/c`,
            parentCategory,
            creditLedger,
            amount: Number(v.total_amount) || 0,
            costCenter,
            department: rawDept,
            parentDivision,
            payee: v.recipient_name,
            paymentMode: v.payment_method === 'Physical_Cash' ? 'Cash' : 'UPI',
            billNumber: v.bill_number || 'N/A',
            narration: v.remarks || `Expense disbursement for ${v.category_name}`,
            isSplitRow: false,
            totalSplitsCount: splits.length,
          });
        }
      });

    return list;
  }, [approvedVouchers, tallyViewMode, splitsMap, hierarchyRevision]);

  const currentBranchLabel =
    selectedBranchFilter === 'ALL'
      ? 'All Showrooms'
      : branches.find((b) => b.branch_id === selectedBranchFilter || b.branch_code === selectedBranchFilter)
          ?.branch_name || selectedBranchFilter;

  return (
    <div className="min-h-full flex-1 flex flex-col bg-white dark:bg-[#141414] text-slate-900 dark:text-[#EDEDED] font-sans antialiased selection:bg-[#3ecf8e]/20 selection:text-[#3ecf8e] select-none">
      {/* 1. Header Toolbar */}
      <div className="px-4 lg:px-6 py-4 border-b border-slate-200 dark:border-[#242424] bg-white dark:bg-[#141414]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          {/* Left Title & Status */}
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-medium tracking-tight text-slate-900 dark:text-[#EDEDED] font-sans flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-[#3ecf8e]" />
                <span>Financial Reports</span>
              </h1>
              <span className="px-2.5 py-0.5 rounded-[4px] text-[11px] font-mono tabular-nums bg-emerald-500/10 text-emerald-700 dark:text-[#3ecf8e] border border-emerald-500/20 whitespace-nowrap inline-flex items-center gap-1 font-medium">
                <Building2 className="w-3 h-3" />
                {currentBranchLabel}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-[#A1A1A1] font-sans mt-0.5">
              Auditor &amp; manager reports — daily cash, vouchers, staff advances, cost centers and Tally export.
            </p>
          </div>

          {/* Right Action Bar */}
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={() => {
                refreshVouchers();
                loadExtras();
              }}
              disabled={vouchersLoading || loadingExtras}
              className="h-9 px-3 py-1.5 rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] bg-slate-50 dark:bg-[#1c1c1f] hover:bg-slate-100 dark:hover:bg-[#242428] text-slate-700 dark:text-[#A1A1A1] hover:text-slate-900 dark:hover:text-[#EDEDED] text-xs font-medium font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
              title="Refresh Data"
            >
              <RefreshCw
                className={cn('w-3.5 h-3.5 text-[#3ecf8e]', (vouchersLoading || loadingExtras) && 'animate-spin')}
              />
              <span className="hidden sm:inline">Refresh</span>
            </button>

            {/* Primary Action Button Bar */}
            {activeTab === 'daily_cash' && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyDailyCash}
                  className="h-9 px-3 py-1.5 rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] bg-slate-50 dark:bg-[#1a1a1a] hover:bg-slate-100 dark:hover:bg-[#222] text-slate-700 dark:text-[#A1A1A1] hover:text-slate-900 dark:hover:text-[#EDEDED] text-xs font-medium font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                  title="Copy daily cash statement rows to clipboard (TSV format for Excel)"
                >
                  {copiedDailyCash ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#3ecf8e]" />
                      <span>Copied Rows</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-slate-500" />
                      <span>Copy Rows</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleExportDailyCashStatement}
                  className="h-9 px-3.5 py-1.5 rounded-[6px] bg-[#3ecf8e] hover:bg-[#24b47e] text-[#171717] font-medium text-xs font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs active:bg-[#1fa672]"
                >
                  <Download className="w-4 h-4 text-[#171717] stroke-[2.5]" />
                  <span>Export Cash Statement (CSV)</span>
                </button>
              </div>
            )}

            {activeTab === 'vouchers_register' && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyVouchersRegister}
                  className="h-9 px-3 py-1.5 rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] bg-slate-50 dark:bg-[#1a1a1a] hover:bg-slate-100 dark:hover:bg-[#222] text-slate-700 dark:text-[#A1A1A1] hover:text-slate-900 dark:hover:text-[#EDEDED] text-xs font-medium font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                  title="Copy expense voucher register rows to clipboard (TSV format for Excel)"
                >
                  {copiedVouchers ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#3ecf8e]" />
                      <span>Copied Rows</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-slate-500" />
                      <span>Copy Rows</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleExportVouchersRegisterCSV}
                  className="h-9 px-3.5 py-1.5 rounded-[6px] bg-[#3ecf8e] hover:bg-[#24b47e] text-[#171717] font-medium text-xs font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs active:bg-[#1fa672]"
                >
                  <Download className="w-4 h-4 text-[#171717] stroke-[2.5]" />
                  <span>Export Vouchers (CSV)</span>
                </button>
              </div>
            )}

            {activeTab === 'payroll_advances' && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyPayrollDeductions}
                  className="h-9 px-3 py-1.5 rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] bg-slate-50 dark:bg-[#1a1a1a] hover:bg-slate-100 dark:hover:bg-[#222] text-slate-700 dark:text-[#A1A1A1] hover:text-slate-900 dark:hover:text-[#EDEDED] text-xs font-medium font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                  title="Copy staff advance deduction rows to clipboard (TSV format for Excel)"
                >
                  {copiedPayroll ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#3ecf8e]" />
                      <span>Copied Rows</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-slate-500" />
                      <span>Copy Rows</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleExportPayrollDeductions}
                  className="h-9 px-3.5 py-1.5 rounded-[6px] bg-[#3ecf8e] hover:bg-[#24b47e] text-[#171717] font-medium text-xs font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs active:bg-[#1fa672]"
                >
                  <Download className="w-4 h-4 text-[#171717] stroke-[2.5]" />
                  <span>Export Deductions (CSV)</span>
                </button>
              </div>
            )}

            {activeTab === 'cost_centers' && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyCostCenters}
                  className="h-9 px-3 py-1.5 rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] bg-slate-50 dark:bg-[#1a1a1a] hover:bg-slate-100 dark:hover:bg-[#222] text-slate-700 dark:text-[#A1A1A1] hover:text-slate-900 dark:hover:text-[#EDEDED] text-xs font-medium font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                  title="Copy cost center allocation rows to clipboard (TSV format for Excel)"
                >
                  {copiedCostCenters ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#3ecf8e]" />
                      <span>Copied Rows</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-slate-500" />
                      <span>Copy Rows</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleExportCostCentersCSV}
                  className="h-9 px-3.5 py-1.5 rounded-[6px] bg-[#3ecf8e] hover:bg-[#24b47e] text-[#171717] font-medium text-xs font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs active:bg-[#1fa672]"
                >
                  <Download className="w-4 h-4 text-[#171717] stroke-[2.5]" />
                  <span>Export Cost Centers &amp; Vendors (CSV)</span>
                </button>
              </div>
            )}

            {activeTab === 'tally' && can('can_export_tally') && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyTallyToClipboard}
                  className="h-9 px-3 py-1.5 rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] bg-slate-50 dark:bg-[#1a1a1a] hover:bg-slate-100 dark:hover:bg-[#222] text-slate-700 dark:text-[#A1A1A1] hover:text-slate-900 dark:hover:text-[#EDEDED] text-xs font-medium font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                  title="Copy Tally ledger rows to clipboard (TSV format for Excel)"
                >
                  {copiedTally ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#3ecf8e]" />
                      <span>Copied Rows</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-slate-500" />
                      <span>Copy Rows</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleExportTallyXML}
                  className="h-9 px-3 py-1.5 rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] bg-white dark:bg-[#1a1a1a] text-slate-800 dark:text-white hover:border-[#3ecf8e] text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                  title="Export in native Tally Prime XML schema for direct import"
                >
                  <Download className="w-3.5 h-3.5 text-[#3ecf8e]" />
                  <span>Tally XML</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportTally}
                  className="h-9 px-3.5 py-1.5 rounded-[6px] bg-[#3ecf8e] hover:bg-[#24b47e] text-[#171717] font-medium text-xs font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs active:bg-[#1fa672]"
                >
                  <Download className="w-4 h-4 text-[#171717] stroke-[2.5]" />
                  <span>Export Tally CSV</span>
                </button>
              </div>
            )}

            {activeTab === 'eod_closings' && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyEodClosings}
                  className="h-9 px-3 py-1.5 rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] bg-slate-50 dark:bg-[#1a1a1a] hover:bg-slate-100 dark:hover:bg-[#222] text-slate-700 dark:text-[#A1A1A1] hover:text-slate-900 dark:hover:text-[#EDEDED] text-xs font-medium font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                  title="Copy day-end closing records to clipboard (TSV format for Excel)"
                >
                  {copiedEod ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#3ecf8e]" />
                      <span>Copied Rows</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-slate-500" />
                      <span>Copy Rows</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleExportEodClosingsCSV}
                  className="h-9 px-3.5 py-1.5 rounded-[6px] bg-[#3ecf8e] hover:bg-[#24b47e] text-[#171717] font-medium text-xs font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs active:bg-[#1fa672]"
                >
                  <Download className="w-4 h-4 text-[#171717] stroke-[2.5]" />
                  <span>Export Closings (CSV)</span>
                </button>
                {eodLocks.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handlePrintEodSlip(eodLocks[0])}
                    className="h-9 px-3.5 py-1.5 rounded-[6px] bg-white dark:bg-[#202024] border border-slate-200 dark:border-[#2e2e2e] hover:bg-slate-100 dark:hover:bg-[#282828] text-slate-800 dark:text-white font-medium text-xs font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                  >
                    <Printer className="w-3.5 h-3.5 text-[#3ecf8e]" />
                    <span>Print Slip</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 2. Main Body Content */}
      <div className="px-4 lg:px-6 py-4 space-y-4 flex-1 w-full min-w-0">
        {/* Filters Toolbar */}
        <div className="rounded-[12px] p-2.5 bg-slate-50/80 dark:bg-[#18181a]/80 border border-slate-200 dark:border-[#242424] shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {/* Left: DateRangePicker & Controls */}
            <div className="flex flex-wrap items-center gap-2">
              <DateRangePicker
                startDate={timeRange === 'custom' ? customStartDate : dateBounds.start}
                endDate={timeRange === 'custom' ? customEndDate : dateBounds.end}
                onChange={(range) => {
                  setCustomStartDate(range.startDate);
                  setCustomEndDate(range.endDate);
                  setTimeRange('custom');
                }}
                size="sm"
              />

              {/* Showroom Dropdown */}
              <div className="w-48 sm:w-56">
                <SearchableSelect
                  size="sm"
                  value={selectedBranchFilter}
                  onChange={setSelectedBranchFilter}
                  options={[
                    { value: 'ALL', label: 'All Showrooms', icon: Building2 },
                    ...branches.map((b) => ({
                      value: b.branch_id,
                      label: `${b.short_name || b.branch_name} (${b.branch_code})`,
                      badge: b.branch_code,
                      icon: Building2,
                    })),
                  ]}
                  placeholder="All Showrooms"
                  allowCustom={false}
                />
              </div>

              {/* Payment Mode Selector */}
              <div className="flex items-center gap-1 bg-white dark:bg-[#141414] border border-slate-200 dark:border-[#2e2e2e] rounded-[6px] p-0.5 shadow-2xs text-xs">
                {(
                  [
                    { id: 'ALL', label: 'All Modes' },
                    { id: 'Physical_Cash', label: 'Cash' },
                    { id: 'Online_UPI', label: 'UPI' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setSelectedMode(mode.id)}
                    className={cn(
                      'px-2 py-1 rounded-[4px] font-sans text-xs transition-colors cursor-pointer',
                      selectedMode === mode.id
                        ? 'bg-slate-100 dark:bg-[#252525] text-slate-900 dark:text-[#EDEDED] font-medium'
                        : 'text-slate-500 dark:text-[#707070] hover:text-slate-800 dark:hover:text-[#EDEDED]'
                    )}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Right: Quick Search */}
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-[#707070] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search amount, category, dept, user, bill #..."
                className="w-full h-8 pl-8 pr-2.5 rounded-[6px] text-xs bg-white dark:bg-[#141414] border border-slate-200 dark:border-[#2e2e2e] text-slate-800 dark:text-[#EDEDED] placeholder:text-slate-400 dark:placeholder:text-[#606060] font-sans focus:outline-none focus:border-[#3ecf8e] transition-colors"
              />
            </div>
          </div>
        </div>

        {/* 3. Opening & Closing Cash Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {/* Card 1: Opening Balance / Scope */}
          <MetricCard
            label={selectedMode === 'Online_UPI' ? 'UPI Bills' : 'Opening Cash'}
            value={
              selectedMode === 'Online_UPI' ? (
                <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-[#EDEDED]">
                  {voucherSummary.upiCount} Bills
                </span>
              ) : (
                <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-[#EDEDED]">
                  {formatINR(dailyCashFlow.periodOpening)}
                </span>
              )
            }
            subValue={
              selectedMode === 'Online_UPI'
                ? 'Digital vendor transfers'
                : `Period start (${dateBounds.start})`
            }
            icon={selectedMode === 'Online_UPI' ? Smartphone : Coins}
          />

          {/* Card 2: Inflows / Topups */}
          <MetricCard
            label={selectedMode === 'Online_UPI' ? 'Avg. UPI Bill' : 'Cash Added'}
            value={
              selectedMode === 'Online_UPI' ? (
                <span className="font-mono tabular-nums font-semibold text-sky-600 dark:text-sky-400">
                  {voucherSummary.upiCount > 0 ? formatINR(Math.round(voucherSummary.upi / voucherSummary.upiCount)) : '₹0.00'}
                </span>
              ) : (
                <span className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-[#3ecf8e]">
                  +{formatINR(dailyCashFlow.periodInflows)}
                </span>
              )
            }
            subValue={
              selectedMode === 'Online_UPI'
                ? 'Average digital ticket'
                : 'Float top-ups & deposits'
            }
            icon={selectedMode === 'Online_UPI' ? Wallet : TrendingUp}
          />

          {/* Card 3: Outflows / Expenses Disbursed */}
          <MetricCard
            label={
              selectedMode === 'Physical_Cash'
                ? 'Cash Outflows'
                : selectedMode === 'Online_UPI'
                ? 'UPI Paid Out'
                : 'Approved Expenses'
            }
            value={
              <span className="font-mono tabular-nums font-semibold text-rose-600 dark:text-rose-400">
                -{formatINR(
                  selectedMode === 'Physical_Cash'
                    ? dailyCashFlow.periodOutflows
                    : selectedMode === 'Online_UPI'
                    ? voucherSummary.upi
                    : voucherSummary.total
                )}
              </span>
            }
            subValue={
              selectedMode === 'Physical_Cash'
                ? `${voucherSummary.cashCount} bills (${formatCleanINR(voucherSummary.cash)})`
                : selectedMode === 'Online_UPI'
                ? `${voucherSummary.upiCount} UPI bills`
                : `${voucherSummary.count} bills · Cash ${formatCleanINR(voucherSummary.cash)}`
            }
            icon={Receipt}
          />

          {/* Card 4: Closing Balance / Current Verified Float */}
          <MetricCard
            label={selectedMode === 'Online_UPI' ? 'UPI Balance' : 'Closing Cash'}
            value={
              selectedMode === 'Online_UPI' ? (
                <span className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-[#3ecf8e]">
                  {formatINR(wallets[selectedBranchFilter === 'ALL' ? 'ALL' : selectedBranchFilter]?.upi_balance || 0)}
                </span>
              ) : (
                <span className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-[#3ecf8e]">
                  {formatINR(dailyCashFlow.periodClosing)}
                </span>
              )
            }
            subValue={
              selectedMode === 'Online_UPI'
                ? `${selectedBranchFilter === 'ALL' ? 'All Outlets' : selectedBranchFilter}`
                : `Live Cash ${formatCleanINR(dailyCashFlow.currentWalletCash)}`
            }
            icon={Wallet}
          />
        </div>

        {/* 4. Tab Navigation (Simple & Clear with touch scroll) */}
        <div className="border-b border-slate-200 dark:border-[#282828] flex items-center gap-1 overflow-x-auto scrollbar-none min-w-0 overscroll-x-contain pb-0.5">
          <button
            type="button"
            onClick={() => {
              triggerHaptic();
              setActiveTab('daily_cash');
            }}
            className={cn(
              'px-4 py-2.5 text-xs font-medium font-sans flex items-center gap-2 border-b-2 whitespace-nowrap transition-colors cursor-pointer select-none',
              activeTab === 'daily_cash'
                ? 'border-[#3ecf8e] text-slate-900 dark:text-[#EDEDED] font-semibold'
                : 'border-transparent text-slate-500 dark:text-[#A1A1A1] hover:text-slate-800 dark:hover:text-[#EDEDED] hover:border-slate-300 dark:hover:border-[#383838]'
            )}
          >
            <CalendarDays
              className={cn(
                'w-4 h-4',
                activeTab === 'daily_cash' ? 'text-[#3ecf8e]' : 'text-slate-400 dark:text-[#707070]'
              )}
            />
            <span>Daily Cash</span>
            <span
              className={cn(
                'px-1.5 py-0.2 rounded-[4px] text-[10px] font-mono tabular-nums ml-1',
                activeTab === 'daily_cash'
                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-[#3ecf8e] border border-emerald-500/20'
                  : 'bg-slate-100 dark:bg-[#1f1f1f] text-slate-500 dark:text-[#707070]'
              )}
            >
              {dailyCashFlow.days.length}
            </span>
          </button>

          {/* Tab 2: Expense Vouchers Register */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic();
              setActiveTab('vouchers_register');
            }}
            className={cn(
              'px-4 py-2.5 text-xs font-medium font-sans flex items-center gap-2 border-b-2 whitespace-nowrap transition-colors cursor-pointer select-none',
              activeTab === 'vouchers_register'
                ? 'border-[#3ecf8e] text-slate-900 dark:text-[#EDEDED] font-semibold'
                : 'border-transparent text-slate-500 dark:text-[#A1A1A1] hover:text-slate-800 dark:hover:text-[#EDEDED] hover:border-slate-300 dark:hover:border-[#383838]'
            )}
          >
            <Receipt
              className={cn(
                'w-4 h-4',
                activeTab === 'vouchers_register' ? 'text-[#3ecf8e]' : 'text-slate-400 dark:text-[#707070]'
              )}
            />
            <span>Voucher Register</span>
            <span
              className={cn(
                'px-1.5 py-0.2 rounded-[4px] text-[10px] font-mono tabular-nums ml-1',
                activeTab === 'vouchers_register'
                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-[#3ecf8e] border border-emerald-500/20'
                  : 'bg-slate-100 dark:bg-[#1f1f1f] text-slate-500 dark:text-[#707070]'
              )}
            >
              {approvedVouchers.length}
            </span>
          </button>

          {/* Tab 3: Staff Advances & Deductions */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic();
              setActiveTab('payroll_advances');
            }}
            className={cn(
              'px-4 py-2.5 text-xs font-medium font-sans flex items-center gap-2 border-b-2 whitespace-nowrap transition-colors cursor-pointer select-none',
              activeTab === 'payroll_advances'
                ? 'border-[#3ecf8e] text-slate-900 dark:text-[#EDEDED] font-semibold'
                : 'border-transparent text-slate-500 dark:text-[#A1A1A1] hover:text-slate-800 dark:hover:text-[#EDEDED] hover:border-slate-300 dark:hover:border-[#383838]'
            )}
          >
            <HandCoins
              className={cn(
                'w-4 h-4',
                activeTab === 'payroll_advances' ? 'text-[#3ecf8e]' : 'text-slate-400 dark:text-[#707070]'
              )}
            />
            <span>Staff Advances</span>
            <span
              className={cn(
                'px-1.5 py-0.2 rounded-[4px] text-[10px] font-mono tabular-nums ml-1',
                activeTab === 'payroll_advances'
                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-[#3ecf8e] border border-emerald-500/20'
                  : 'bg-slate-100 dark:bg-[#1f1f1f] text-slate-500 dark:text-[#707070]'
              )}
            >
              {filteredAdvances.length}
            </span>
          </button>

          {/* Tab 4: Cost Centers & Vendors */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic();
              setActiveTab('cost_centers');
            }}
            className={cn(
              'px-4 py-2.5 text-xs font-medium font-sans flex items-center gap-2 border-b-2 whitespace-nowrap transition-colors cursor-pointer select-none',
              activeTab === 'cost_centers'
                ? 'border-[#3ecf8e] text-slate-900 dark:text-[#EDEDED] font-semibold'
                : 'border-transparent text-slate-500 dark:text-[#A1A1A1] hover:text-slate-800 dark:hover:text-[#EDEDED] hover:border-slate-300 dark:hover:border-[#383838]'
            )}
          >
            <Layers
              className={cn(
                'w-4 h-4',
                activeTab === 'cost_centers' ? 'text-[#3ecf8e]' : 'text-slate-400 dark:text-[#707070]'
              )}
            />
            <span>Cost Centers &amp; Vendors</span>
            <span
              className={cn(
                'px-1.5 py-0.2 rounded-[4px] text-[10px] font-mono tabular-nums ml-1',
                activeTab === 'cost_centers'
                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-[#3ecf8e] border border-emerald-500/20'
                  : 'bg-slate-100 dark:bg-[#1f1f1f] text-slate-500 dark:text-[#707070]'
              )}
            >
              {costCenterReportData.totalDeptsCount}
            </span>
          </button>

          {/* Tab 5: Tally Prime Export */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic();
              setActiveTab('tally');
            }}
            className={cn(
              'px-4 py-2.5 text-xs font-medium font-sans flex items-center gap-2 border-b-2 whitespace-nowrap transition-colors cursor-pointer select-none',
              activeTab === 'tally'
                ? 'border-[#3ecf8e] text-slate-900 dark:text-[#EDEDED] font-semibold'
                : 'border-transparent text-slate-500 dark:text-[#A1A1A1] hover:text-slate-800 dark:hover:text-[#EDEDED] hover:border-slate-300 dark:hover:border-[#383838]'
            )}
          >
            <FileSpreadsheet
              className={cn(
                'w-4 h-4',
                activeTab === 'tally' ? 'text-[#3ecf8e]' : 'text-slate-400 dark:text-[#707070]'
              )}
            />
            <span>Tally Prime Export</span>
            <span
              className={cn(
                'px-1.5 py-0.2 rounded-[4px] text-[10px] font-mono tabular-nums ml-1',
                activeTab === 'tally'
                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-[#3ecf8e] border border-emerald-500/20'
                  : 'bg-slate-100 dark:bg-[#1f1f1f] text-slate-500 dark:text-[#707070]'
              )}
            >
              {tallyPreviewRows.length} {tallyViewMode === 'itemized' ? 'Lines' : 'Vouchers'}
            </span>
          </button>

          {/* Tab 6: Day-End Cash Closings */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic();
              setActiveTab('eod_closings');
            }}
            className={cn(
              'px-4 py-2.5 text-xs font-medium font-sans flex items-center gap-2 border-b-2 whitespace-nowrap transition-colors cursor-pointer select-none',
              activeTab === 'eod_closings'
                ? 'border-[#3ecf8e] text-slate-900 dark:text-[#EDEDED] font-semibold'
                : 'border-transparent text-slate-500 dark:text-[#A1A1A1] hover:text-slate-800 dark:hover:text-[#EDEDED] hover:border-slate-300 dark:hover:border-[#383838]'
            )}
          >
            <Lock
              className={cn(
                'w-4 h-4',
                activeTab === 'eod_closings' ? 'text-[#3ecf8e]' : 'text-slate-400 dark:text-[#707070]'
              )}
            />
            <span>Day-End Cash Closings</span>
            <span
              className={cn(
                'px-1.5 py-0.2 rounded-[4px] text-[10px] font-mono tabular-nums ml-1',
                activeTab === 'eod_closings'
                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-[#3ecf8e] border border-emerald-500/20'
                  : 'bg-slate-100 dark:bg-[#1f1f1f] text-slate-500 dark:text-[#707070]'
              )}
            >
              {eodLocks.length} Records
            </span>
          </button>
        </div>

        {/* 5. TAB 1: DAILY CASH STATEMENT */}
        {activeTab === 'daily_cash' && (
          <div className="space-y-4">
            <div className="rounded-[12px] p-4 bg-white dark:bg-[#18181a] border border-slate-200 dark:border-[#242424] shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-medium text-slate-900 dark:text-[#EDEDED] font-sans">
                  Daily Cash Drawer Statement
                </h2>
                <p className="text-xs text-slate-500 dark:text-[#A1A1A1] font-sans mt-0.5">
                  Opening cash, cash additions, expenses paid, net change, and closing cash for each day.
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    const branchLabel =
                      selectedBranchFilter === 'ALL'
                        ? 'All Showrooms'
                        : getActiveBranch()?.branch_name || selectedBranchFilter;
                    const topDepts = costCenterReportData.departments
                      .slice(0, 3)
                      .map((d, i) => `  ${i + 1}. ${d.name}: ${formatINR(d.amount)}`)
                      .join('\n');
                    const text = [
                      `Asopalav ERP — Daily Cash & Spend Summary`,
                      `Showroom: ${branchLabel}`,
                      `Period: ${dateBounds.start} to ${dateBounds.end}`,
                      ``,
                      `Cash Opening: ${formatINR(dailyCashFlow.periodOpening)}`,
                      `Cash Added (+): ${formatINR(dailyCashFlow.periodInflows)}`,
                      `Cash Spent (-): ${formatINR(dailyCashFlow.periodOutflows)}`,
                      `Closing Cash: ${formatINR(dailyCashFlow.periodClosing)}`,
                      ``,
                      `Total Vouchers (${approvedVouchers.length}): ${formatINR(voucherSummary.total)}`,
                      `  Cash: ${formatINR(voucherSummary.cash)} | UPI: ${formatINR(voucherSummary.upi)}`,
                      topDepts ? `\nTop Cost Centers:\n${topDepts}` : '',
                    ]
                      .filter((line) => line !== undefined)
                      .join('\n');

                    if (navigator.clipboard?.writeText) {
                      navigator.clipboard
                        .writeText(text)
                        .then(() => {
                          setCopiedOwnerSummary(true);
                          setTimeout(() => setCopiedOwnerSummary(false), 2500);
                          showToast({
                            type: 'success',
                            title: 'Owner Summary Copied',
                            message: 'Ready to paste directly into WhatsApp.',
                          });
                        })
                        .catch(() => {});
                    }
                  }}
                  className="h-8.5 px-3 py-1.5 rounded-[6px] border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-[#3ecf8e] text-xs font-medium font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                  title="Copy formatted WhatsApp-ready summary for owners"
                >
                  {copiedOwnerSummary ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#3ecf8e]" />
                      <span>Copied Summary</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Owner Summary</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleCopyDailyCash}
                  className="h-8.5 px-3 py-1.5 rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] bg-slate-50 dark:bg-[#1a1a1a] hover:bg-slate-100 dark:hover:bg-[#222] text-slate-700 dark:text-[#A1A1A1] hover:text-slate-900 dark:hover:text-[#EDEDED] text-xs font-medium font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                  title="Copy daily cash statement rows to clipboard (TSV format for Excel)"
                >
                  {copiedDailyCash ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#3ecf8e]" />
                      <span>Copied Rows</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-slate-500" />
                      <span>Copy Rows</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleExportDailyCashStatement}
                  className="h-8.5 px-3.5 py-1.5 rounded-[6px] bg-[#3ecf8e] hover:bg-[#24b47e] text-[#171717] font-medium text-xs font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs active:bg-[#1fa672]"
                >
                  <Download className="w-4 h-4 text-[#171717] stroke-[2.5]" />
                  <span>Download Statement (CSV)</span>
                </button>
              </div>
            </div>

            {/* Daily Statement SmartTable */}
            <SmartTable
              data={dailyCashFlow.days}
              rowKey={(d) => d.date}
              searchPlaceholder="Filter dates (e.g. Nov 18, 2026-11)..."
              searchText={(d) => `${d.date} ${d.displayDate}`}
              defaultPageSize={15}
              exportFilename={`daily_cash_statement_${dateBounds.start}.csv`}
              emptyMessage="No cash ledger transactions found for the selected date range."
              filterGroups={[
                {
                  label: 'Activity',
                  options: [
                    { key: 'ALL', label: 'All Days', predicate: () => true },
                    { key: 'ADDED', label: 'With Cash Added', predicate: (d) => d.inflow > 0 },
                    { key: 'SPENT', label: 'With Cash Spent', predicate: (d) => d.outflow > 0 },
                    { key: 'NET_POS', label: 'Net Positive', predicate: (d) => d.net > 0 },
                    { key: 'NET_NEG', label: 'Net Negative', predicate: (d) => d.net < 0 },
                  ],
                },
              ]}
              computeSubtotal={(rows) => {
                const inflow = rows.reduce((s, d) => s + d.inflow, 0);
                const outflow = rows.reduce((s, d) => s + d.outflow, 0);
                const net = inflow - outflow;
                const entries = rows.reduce((s, d) => s + d.count, 0);
                return {
                  label: `${rows.length} Days (${entries} Entries)`,
                  primaryValue: `${net >= 0 ? '+' : '-'}${formatINR(Math.abs(net))}`,
                  secondaryItems: [
                    { label: 'Added (+)', value: `+${formatINR(inflow)}`, tone: 'emerald' },
                    { label: 'Spent (-)', value: `-${formatINR(outflow)}`, tone: 'rose' },
                  ],
                };
              }}
              columns={[
                {
                  key: 'date',
                  label: 'Date',
                  sortable: true,
                  sortValue: (d) => d.date,
                  exportValue: (d) => d.displayDate,
                  render: (d) => (
                    <span className="font-mono text-[11px] font-medium text-slate-800 dark:text-[#EDEDED] whitespace-nowrap">
                      {d.displayDate}
                    </span>
                  ),
                },
                {
                  key: 'opening',
                  label: 'Opening Cash (₹)',
                  align: 'right',
                  sortable: true,
                  sortValue: (d) => d.opening,
                  exportValue: (d) => d.opening,
                  render: (d) => (
                    <span className="font-mono tabular-nums text-slate-800 dark:text-zinc-200 whitespace-nowrap">
                      {formatINR(d.opening)}
                    </span>
                  ),
                },
                {
                  key: 'inflow',
                  label: 'Cash Added (+) (₹)',
                  align: 'right',
                  sortable: true,
                  sortValue: (d) => d.inflow,
                  exportValue: (d) => d.inflow,
                  render: (d) => (
                    <span className="font-mono tabular-nums font-medium text-emerald-600 dark:text-[#3ecf8e] whitespace-nowrap">
                      {d.inflow > 0 ? `+${formatINR(d.inflow)}` : '-'}
                    </span>
                  ),
                },
                {
                  key: 'outflow',
                  label: 'Cash Spent (-) (₹)',
                  align: 'right',
                  sortable: true,
                  sortValue: (d) => d.outflow,
                  exportValue: (d) => d.outflow,
                  render: (d) => (
                    <span className="font-mono tabular-nums font-medium text-rose-600 dark:text-rose-400 whitespace-nowrap">
                      {d.outflow > 0 ? `-${formatINR(d.outflow)}` : '-'}
                    </span>
                  ),
                },
                {
                  key: 'net',
                  label: 'Net Change (₹)',
                  align: 'right',
                  sortable: true,
                  sortValue: (d) => d.net,
                  exportValue: (d) => d.net,
                  render: (d) => (
                    <span
                      className={cn(
                        'font-mono tabular-nums font-medium whitespace-nowrap',
                        d.net > 0
                          ? 'text-emerald-600 dark:text-[#3ecf8e]'
                          : d.net < 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-400'
                      )}
                    >
                      {d.net > 0 ? `+${formatINR(d.net)}` : d.net < 0 ? formatINR(d.net) : '₹0'}
                    </span>
                  ),
                },
                {
                  key: 'closing',
                  label: 'Closing Cash (₹)',
                  align: 'right',
                  sortable: true,
                  sortValue: (d) => d.closing,
                  exportValue: (d) => d.closing,
                  render: (d) => (
                    <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                      {formatINR(d.closing)}
                    </span>
                  ),
                },
                {
                  key: 'entries',
                  label: 'Entries',
                  align: 'center',
                  sortable: true,
                  sortValue: (d) => d.count,
                  exportValue: (d) => d.count,
                  render: (d) => <span className="font-mono text-slate-500">{d.count}</span>,
                },
                {
                  key: 'status',
                  label: 'Status',
                  align: 'center',
                  exportValue: () => 'Balanced',
                  render: () => (
                    <span className="px-2 py-0.5 rounded-[4px] text-[10px] font-mono bg-emerald-500/10 text-emerald-700 dark:text-[#3ecf8e] border border-emerald-500/20 font-medium">
                      Balanced
                    </span>
                  ),
                },
              ]}
            />
          </div>
        )}

        {/* TAB 2: EXPENSE VOUCHERS REGISTER */}
        {activeTab === 'vouchers_register' && (
          <div className="space-y-4">
            <div className="rounded-[12px] p-4 bg-white dark:bg-[#18181a] border border-slate-200 dark:border-[#242424] shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-medium text-slate-900 dark:text-[#EDEDED] font-sans flex items-center gap-2">
                  <span>Expense Vouchers Register</span>
                  <span className="px-2 py-0.5 rounded-[4px] bg-[#3ecf8e]/10 text-emerald-700 dark:text-[#3ecf8e] text-[10px] font-mono font-bold">
                    CA Itemized Audit
                  </span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-[#A1A1A1] font-sans mt-0.5">
                  Full itemized ledger of all approved vouchers with parent-child grouping, cost centers, and payment modes.
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <button
                  type="button"
                  onClick={handleCopyVouchersRegister}
                  className="h-8.5 px-3 py-1.5 rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] bg-slate-50 dark:bg-[#1a1a1a] hover:bg-slate-100 dark:hover:bg-[#222] text-slate-700 dark:text-[#A1A1A1] hover:text-slate-900 dark:hover:text-[#EDEDED] text-xs font-medium font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                  title="Copy all voucher rows to clipboard (TSV format for Excel)"
                >
                  {copiedVouchers ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#3ecf8e]" />
                      <span>Copied Rows</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-slate-500" />
                      <span>Copy Rows</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleExportVouchersRegisterCSV}
                  className="h-8.5 px-3.5 py-1.5 rounded-[6px] bg-[#3ecf8e] hover:bg-[#24b47e] text-[#171717] font-medium text-xs font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs active:bg-[#1fa672]"
                >
                  <Download className="w-4 h-4 text-[#171717] stroke-[2.5]" />
                  <span>Download Vouchers (CSV)</span>
                </button>
              </div>
            </div>

            {/* Vouchers SmartTable */}
            <SmartTable
              data={approvedVouchers}
              rowKey={(v) => v.id}
              searchPlaceholder="Search voucher #, category, department, payee, bill #..."
              searchText={(v) => {
                const cat = v.category_name || 'General Expense';
                return `${v.voucher_number || ''} ${v.payment_date || ''} ${v.branch_code || ''} ${cat} ${getParentCategory(cat)} ${v.department_name || ''} ${v.recipient_name || ''} ${v.bill_number || ''}`;
              }}
              defaultPageSize={15}
              exportFilename={`vouchers_register_${dateBounds.start}.csv`}
              emptyMessage="No approved expense vouchers found matching the active filter criteria."
              onRowClick={(v) => useUIStore.getState().openDrawer(v)}
              filterGroups={[
                {
                  label: 'Mode',
                  options: [
                    { key: 'ALL', label: 'All Modes', predicate: () => true },
                    { key: 'CASH', label: 'Cash', predicate: (v) => v.payment_method === 'Physical_Cash' },
                    { key: 'UPI', label: 'UPI', predicate: (v) => v.payment_method !== 'Physical_Cash' },
                  ],
                },
                {
                  label: 'Audit Proof',
                  options: [
                    {
                      key: 'MISSING_500',
                      label: 'Missing Bill (>₹500)',
                      predicate: (v) =>
                        (Number(v.total_amount) || 0) > 500 &&
                        (!Array.isArray(v.bill_photo_urls) || v.bill_photo_urls.length === 0),
                    },
                    {
                      key: 'MISSING_ALL',
                      label: 'No Bill Photo',
                      predicate: (v) =>
                        !Array.isArray(v.bill_photo_urls) || v.bill_photo_urls.length === 0,
                    },
                    {
                      key: 'GST_ONLY',
                      label: 'GST Invoices',
                      predicate: (v) => Boolean(v.is_gst_invoice || v.vendor_gstin),
                    },
                  ],
                },
              ]}
              computeSubtotal={(rows) => {
                let cash = 0;
                let upi = 0;
                rows.forEach((v) => {
                  const amt = Number(v.total_amount) || 0;
                  if (v.payment_method === 'Physical_Cash') cash += amt;
                  else upi += amt;
                });
                return {
                  label: `Filtered Subtotal (${rows.length} Vouchers)`,
                  primaryValue: formatINR(cash + upi),
                  secondaryItems: [
                    { label: 'Cash', value: formatINR(cash), tone: 'amber' },
                    { label: 'UPI', value: formatINR(upi), tone: 'sky' },
                  ],
                };
              }}
              columns={[
                {
                  key: 'voucher_number',
                  label: 'Voucher #',
                  sortable: true,
                  sortValue: (v) => v.voucher_number || '',
                  exportValue: (v) => v.voucher_number || '-',
                  render: (v) => (
                    <span className="font-mono text-[11px] font-medium text-slate-900 dark:text-[#EDEDED] whitespace-nowrap">
                      {v.voucher_number || '-'}
                    </span>
                  ),
                },
                {
                  key: 'date',
                  label: 'Date',
                  sortable: true,
                  sortValue: (v) => v.payment_date || '',
                  exportValue: (v) => (v.payment_date ? v.payment_date.slice(0, 10) : ''),
                  render: (v) => (
                    <span className="font-mono text-[11px] text-slate-600 dark:text-[#A1A1A1] whitespace-nowrap">
                      {v.payment_date ? v.payment_date.slice(0, 10) : ''}
                    </span>
                  ),
                },
                {
                  key: 'branch',
                  label: 'Showroom',
                  sortable: true,
                  sortValue: (v) => v.branch_code || v.branch_id || '',
                  exportValue: (v) => v.branch_code || (v.branch_id ? v.branch_id.replace(/^Aellp-/, '') : 'ASI'),
                  render: (v) => {
                    const bCode = v.branch_code || (v.branch_id ? v.branch_id.replace(/^Aellp-/, '') : 'ASI');
                    return (
                      <span className="px-1.5 py-0.5 rounded-[4px] text-[10px] font-mono bg-slate-100 dark:bg-[#202024] text-slate-700 dark:text-[#EDEDED] border border-slate-200 dark:border-[#2e2e32] font-semibold">
                        {bCode}
                      </span>
                    );
                  },
                },
                {
                  key: 'category',
                  label: 'Category & Parent',
                  sortable: true,
                  sortValue: (v) => v.category_name || '',
                  exportValue: (v) => {
                    const cat = v.category_name || 'General Expense';
                    return `${cat} (${getParentCategory(cat)})`;
                  },
                  render: (v) => {
                    const cat = v.category_name || 'General Expense';
                    return (
                      <div className="flex flex-col whitespace-nowrap">
                        <span className="font-medium text-slate-900 dark:text-zinc-100">{cat}</span>
                        <span className="text-[10px] text-emerald-600 dark:text-[#3ecf8e] font-medium">
                          {getParentCategory(cat)}
                        </span>
                      </div>
                    );
                  },
                },
                {
                  key: 'department',
                  label: 'Department / Cost Center',
                  sortable: true,
                  sortValue: (v) => normalizeCostCenterName(v.department_name || 'General Operations'),
                  exportValue: (v) => normalizeCostCenterName(v.department_name || 'General Operations'),
                  render: (v) => (
                    <span className="text-slate-700 dark:text-[#A1A1A1] whitespace-nowrap text-xs">
                      {normalizeCostCenterName(v.department_name || 'General Operations')}
                    </span>
                  ),
                },
                {
                  key: 'payee',
                  label: 'Payee / Recipient',
                  sortable: true,
                  sortValue: (v) => v.recipient_name || '',
                  exportValue: (v) => v.recipient_name || '-',
                  render: (v) => (
                    <span className="text-slate-800 dark:text-[#EDEDED] font-medium whitespace-nowrap">
                      {v.recipient_name || '-'}
                    </span>
                  ),
                },
                {
                  key: 'bill_number',
                  label: 'Bill / Ref #',
                  defaultHidden: true,
                  sortable: true,
                  sortValue: (v) => v.bill_number || '',
                  exportValue: (v) => v.bill_number || '-',
                  render: (v) => (
                    <span className="font-mono text-[11px] text-slate-500 dark:text-[#888888] whitespace-nowrap">
                      {v.bill_number || '-'}
                    </span>
                  ),
                },
                {
                  key: 'mode',
                  label: 'Mode',
                  sortable: true,
                  sortValue: (v) => (v.payment_method === 'Physical_Cash' ? 'Cash' : 'UPI'),
                  exportValue: (v) => (v.payment_method === 'Physical_Cash' ? 'Cash' : 'UPI'),
                  render: (v) => {
                    const mode = v.payment_method === 'Physical_Cash' ? 'Cash' : 'UPI';
                    return (
                      <span
                        className={cn(
                          'px-1.5 py-0.5 rounded-[4px] text-[10px] font-mono font-medium',
                          mode === 'Cash'
                            ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20'
                            : 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border border-blue-500/20'
                        )}
                      >
                        {mode}
                      </span>
                    );
                  },
                },
                {
                  key: 'amount',
                  label: 'Gross (₹)',
                  align: 'right',
                  sortable: true,
                  sortValue: (v) => Number(v.total_amount) || 0,
                  exportValue: (v) => Number(v.total_amount) || 0,
                  render: (v) => (
                    <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                      {formatINR(Number(v.total_amount) || 0)}
                    </span>
                  ),
                },
                {
                  key: 'status',
                  label: 'Status',
                  align: 'center',
                  exportValue: () => 'Approved',
                  render: () => (
                    <span className="px-2 py-0.5 rounded-[4px] text-[10px] font-mono bg-emerald-500/10 text-emerald-700 dark:text-[#3ecf8e] border border-emerald-500/20 font-medium">
                      Approved
                    </span>
                  ),
                },
              ]}
            />
          </div>
        )}

        {/* TAB 3: STAFF ADVANCES & SALARY DEDUCTIONS */}
        {activeTab === 'payroll_advances' && (
          <div className="space-y-4">
            <div className="rounded-[12px] p-4 bg-white dark:bg-[#18181a] border border-slate-200 dark:border-[#242424] shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-medium text-slate-900 dark:text-[#EDEDED] font-sans flex items-center gap-2">
                  <span>Staff Advances &amp; Salary Deductions</span>
                  <span className="px-2 py-0.5 rounded-[4px] bg-[#3ecf8e]/10 text-emerald-700 dark:text-[#3ecf8e] text-[10px] font-mono font-bold">
                    Payroll Schedule
                  </span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-[#A1A1A1] font-sans mt-0.5">
                  Comprehensive audit of employee advances, bill settlements, cash returns, and month-end payroll deduction balances.
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <button
                  type="button"
                  onClick={handleCopyPayrollDeductions}
                  className="h-8.5 px-3 py-1.5 rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] bg-slate-50 dark:bg-[#1a1a1a] hover:bg-slate-100 dark:hover:bg-[#222] text-slate-700 dark:text-[#A1A1A1] hover:text-slate-900 dark:hover:text-[#EDEDED] text-xs font-medium font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                  title="Copy staff advance deduction rows to clipboard (TSV format for Excel)"
                >
                  {copiedPayroll ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#3ecf8e]" />
                      <span>Copied Rows</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-slate-500" />
                      <span>Copy Rows</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleExportPayrollDeductions}
                  className="h-8.5 px-3.5 py-1.5 rounded-[6px] bg-[#3ecf8e] hover:bg-[#24b47e] text-[#171717] font-medium text-xs font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs active:bg-[#1fa672]"
                >
                  <Download className="w-4 h-4 text-[#171717] stroke-[2.5]" />
                  <span>Download Deductions (CSV)</span>
                </button>
              </div>
            </div>

            {/* Optional Monthly Division Budget Caps Editor */}
            {isBudgetEditorOpen && (
              <div className="rounded-[12px] p-4 bg-white dark:bg-[#161618] border border-emerald-500/30 shadow-xs space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-[#242428]">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-white uppercase">
                      Division Monthly Spend Caps (INR)
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-[#888888]">
                      Leave blank or 0 to remove a cap. Divisions warn in amber at 85% and red above 100%.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setIsBudgetEditorOpen(false)}
                      className="px-3 py-1 rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] text-xs text-slate-600 dark:text-[#A1A1A1] hover:bg-slate-100 dark:hover:bg-[#222] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        PARENT_DIVISIONS.forEach((pd) => {
                          const val = Number(budgetDrafts[pd.code] || 0);
                          setDivisionBudget(pd.code, isNaN(val) ? 0 : val);
                        });
                        setIsBudgetEditorOpen(false);
                        showToast({
                          type: 'success',
                          title: 'Division Budgets Saved',
                          message: 'Updated budget caps and utilization bars.',
                        });
                      }}
                      className="px-3 py-1 rounded-[6px] bg-[#3ecf8e] hover:bg-[#24b47e] text-[#171717] text-xs font-semibold cursor-pointer"
                    >
                      Save Caps
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {PARENT_DIVISIONS.map((pd) => (
                    <div
                      key={pd.code}
                      className="p-2.5 rounded-[8px] bg-slate-50 dark:bg-[#121214] border border-slate-200 dark:border-[#242428] flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-900 dark:text-white truncate">{pd.name}</div>
                        <div className="text-[10px] font-mono text-slate-400">{pd.code}</div>
                      </div>
                      <div className="relative w-28 shrink-0">
                        <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[11px] font-mono text-slate-400">₹</span>
                        <input
                          type="number"
                          min={0}
                          value={budgetDrafts[pd.code] ?? ''}
                          onChange={(e) =>
                            setBudgetDrafts((prev) => ({ ...prev, [pd.code]: e.target.value }))
                          }
                          placeholder="No cap"
                          className="w-full h-8 pl-5 pr-2 rounded-[6px] bg-white dark:bg-[#1a1a1d] border border-slate-200 dark:border-[#2e2e32] text-xs font-mono text-right text-slate-900 dark:text-white focus:outline-none focus:border-[#3ecf8e]"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 4 Summary Telemetry Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-[8px] bg-white dark:bg-[#18181a] border border-slate-200 dark:border-[#242424] space-y-1">
                <span className="text-[11px] font-mono uppercase text-slate-400 dark:text-[#888888]">
                  Total Advance Records
                </span>
                <div className="text-lg font-bold font-mono text-slate-900 dark:text-white">
                  {advancesSummary.totalCount}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-[#707070]">
                  {advancesSummary.activeDueCount} active pending deductions
                </div>
              </div>

              <div className="p-3.5 rounded-[8px] bg-white dark:bg-[#18181a] border border-slate-200 dark:border-[#242424] space-y-1">
                <span className="text-[11px] font-mono uppercase text-slate-400 dark:text-[#888888]">
                  Total Disbursed
                </span>
                <div className="text-lg font-bold font-mono text-slate-900 dark:text-white">
                  {formatINR(advancesSummary.totalDisbursed)}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-[#707070]">
                  Disbursed across selected branches
                </div>
              </div>

              <div className="p-3.5 rounded-[8px] bg-white dark:bg-[#18181a] border border-slate-200 dark:border-[#242424] space-y-1">
                <span className="text-[11px] font-mono uppercase text-slate-400 dark:text-[#888888]">
                  Total Settled / Recovered
                </span>
                <div className="text-lg font-bold font-mono text-emerald-600 dark:text-[#3ecf8e]">
                  {formatINR(advancesSummary.totalRecovered)}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-[#707070]">
                  Bills submitted &amp; cash returned
                </div>
              </div>

              <div className="p-3.5 rounded-[8px] bg-white dark:bg-[#18181a] border border-slate-200 dark:border-[#242424] space-y-1">
                <span className="text-[11px] font-mono uppercase text-slate-400 dark:text-[#888888]">
                  Outstanding Balance Due
                </span>
                <div className="text-lg font-bold font-mono text-rose-600 dark:text-rose-400">
                  {formatINR(advancesSummary.totalDue)}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-[#707070]">
                  Pending payroll deductions
                </div>
              </div>
            </div>

            {/* Advances SmartTable */}
            <SmartTable
              data={filteredAdvances}
              rowKey={(adv) => adv.id}
              searchPlaceholder="Search staff member, department, staff code, receipt #..."
              searchText={(adv) =>
                `${adv.staff_name || ''} ${adv.department_name || ''} ${adv.staff_code || ''} ${adv.receipt_number || ''} ${adv.branch_code || ''}`
              }
              defaultPageSize={15}
              exportFilename={`staff_advances_${dateBounds.start}.csv`}
              emptyMessage="No staff advances or salary deductions found for the selected period."
              filterGroups={[
                {
                  label: 'Settlement',
                  options: [
                    { key: 'ALL', label: 'All Records', predicate: () => true },
                    { key: 'PENDING', label: 'Deduction Pending', predicate: (a) => (Number(a.unsettled_balance) || 0) > 0 },
                    { key: 'SETTLED', label: 'Settled', predicate: (a) => (Number(a.unsettled_balance) || 0) === 0 },
                  ],
                },
              ]}
              computeSubtotal={(rows) => {
                const totalDisb = rows.reduce((s, a) => s + (Number(a.advance_amount) || 0), 0);
                const totalSettled = rows.reduce(
                  (s, a) => s + (Number(a.bills_submitted_amount) || 0) + (Number(a.cash_returned_amount) || 0),
                  0
                );
                const totalDue = rows.reduce((s, a) => s + (Number(a.unsettled_balance) || 0), 0);
                return {
                  label: `Filtered Subtotal (${rows.length} Records)`,
                  primaryValue: formatINR(totalDue),
                  secondaryItems: [
                    { label: 'Disbursed', value: formatINR(totalDisb), tone: 'neutral' },
                    { label: 'Settled', value: formatINR(totalSettled), tone: 'emerald' },
                  ],
                };
              }}
              columns={[
                {
                  key: 'staff_name',
                  label: 'Staff Member',
                  sortable: true,
                  sortValue: (a) => a.staff_name || '',
                  exportValue: (a) => a.staff_name || '-',
                  render: (a) => <span className="font-medium text-slate-900 dark:text-[#EDEDED] whitespace-nowrap">{a.staff_name}</span>,
                },
                {
                  key: 'department',
                  label: 'Department',
                  sortable: true,
                  sortValue: (a) => normalizeCostCenterName(a.department_name || 'General Operations'),
                  exportValue: (a) => normalizeCostCenterName(a.department_name || 'General Operations'),
                  render: (a) => (
                    <span className="text-slate-600 dark:text-[#A1A1A1] whitespace-nowrap text-xs">
                      {normalizeCostCenterName(a.department_name || 'General Operations')}
                    </span>
                  ),
                },
                {
                  key: 'staff_code',
                  label: 'Staff Code',
                  sortable: true,
                  sortValue: (a) => a.staff_code || '',
                  exportValue: (a) => a.staff_code || '-',
                  render: (a) => <span className="font-mono text-[11px] text-slate-700 dark:text-[#EDEDED] whitespace-nowrap">{a.staff_code}</span>,
                },
                {
                  key: 'branch',
                  label: 'Showroom',
                  sortable: true,
                  sortValue: (a) => a.branch_code || a.branch_id || '',
                  exportValue: (a) => a.branch_code || (a.branch_id ? a.branch_id.replace(/^Aellp-/, '') : 'ASI'),
                  render: (a) => {
                    const bCode = a.branch_code || (a.branch_id ? a.branch_id.replace(/^Aellp-/, '') : 'ASI');
                    return (
                      <span className="px-1.5 py-0.5 rounded-[4px] text-[10px] font-mono bg-slate-100 dark:bg-[#202024] text-slate-700 dark:text-[#EDEDED] border border-slate-200 dark:border-[#2e2e32] font-semibold">
                        {bCode}
                      </span>
                    );
                  },
                },
                {
                  key: 'receipt_number',
                  label: 'Receipt / Ref #',
                  defaultHidden: true,
                  sortable: true,
                  sortValue: (a) => a.receipt_number || '',
                  exportValue: (a) => a.receipt_number || '-',
                  render: (a) => <span className="font-mono text-[11px] text-slate-800 dark:text-[#EDEDED] whitespace-nowrap">{a.receipt_number}</span>,
                },
                {
                  key: 'advance_date',
                  label: 'Disbursal Date',
                  sortable: true,
                  sortValue: (a) => a.advance_date || '',
                  exportValue: (a) => a.advance_date || '',
                  render: (a) => <span className="font-mono text-[11px] text-slate-600 dark:text-[#A1A1A1] whitespace-nowrap">{a.advance_date}</span>,
                },
                {
                  key: 'advance_amount',
                  label: 'Advance (₹)',
                  align: 'right',
                  sortable: true,
                  sortValue: (a) => Number(a.advance_amount) || 0,
                  exportValue: (a) => Number(a.advance_amount) || 0,
                  render: (a) => <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-white whitespace-nowrap">{formatINR(a.advance_amount)}</span>,
                },
                {
                  key: 'settled',
                  label: 'Settled (₹)',
                  align: 'right',
                  sortable: true,
                  sortValue: (a) => (Number(a.bills_submitted_amount) || 0) + (Number(a.cash_returned_amount) || 0),
                  exportValue: (a) => (Number(a.bills_submitted_amount) || 0) + (Number(a.cash_returned_amount) || 0),
                  render: (a) => {
                    const settledAmt = (Number(a.bills_submitted_amount) || 0) + (Number(a.cash_returned_amount) || 0);
                    return (
                      <span className="font-mono tabular-nums font-medium text-emerald-600 dark:text-[#3ecf8e] whitespace-nowrap">
                        {settledAmt > 0 ? formatINR(settledAmt) : '-'}
                      </span>
                    );
                  },
                },
                {
                  key: 'balance_due',
                  label: 'Balance Due (₹)',
                  align: 'right',
                  sortable: true,
                  sortValue: (a) => Number(a.unsettled_balance) || 0,
                  exportValue: (a) => Number(a.unsettled_balance) || 0,
                  render: (a) => {
                    const dueAmt = Number(a.unsettled_balance) || 0;
                    return (
                      <span className={cn('font-mono tabular-nums font-semibold whitespace-nowrap', dueAmt > 0 ? 'text-rose-600 dark:text-rose-400 font-bold' : 'text-emerald-600 dark:text-[#3ecf8e]')}>
                        {dueAmt > 0 ? formatINR(dueAmt) : '₹0'}
                      </span>
                    );
                  },
                },
                {
                  key: 'deduction_month',
                  label: 'Deduction Month',
                  defaultHidden: true,
                  sortable: true,
                  sortValue: (a) => a.salary_deduction_month || '',
                  exportValue: (a) => a.salary_deduction_month || format(new Date(), 'MMMM yyyy'),
                  render: (a) => <span className="font-mono text-[11px] text-slate-600 dark:text-[#A1A1A1] whitespace-nowrap">{a.salary_deduction_month || format(new Date(), 'MMMM yyyy')}</span>,
                },
                {
                  key: 'status',
                  label: 'Status',
                  align: 'center',
                  exportValue: (a) => ((Number(a.unsettled_balance) || 0) === 0 ? 'Settled' : 'Deduction Pending'),
                  render: (a) => {
                    const dueAmt = Number(a.unsettled_balance) || 0;
                    return (
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded-[4px] text-[10px] font-mono font-medium',
                          dueAmt === 0
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-[#3ecf8e] border border-emerald-500/20'
                            : 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20'
                        )}
                      >
                        {dueAmt === 0 ? 'Settled' : 'Deduction Pending'}
                      </span>
                    );
                  },
                },
              ]}
            />
          </div>
        )}

        {/* 6. TAB 4: COST CENTERS & VENDOR PROCUREMENT MATRIX */}
        {activeTab === 'cost_centers' && (
          <div className="space-y-4">
            {/* Header / Sub-banner */}
            <div className="rounded-[12px] p-4 bg-white dark:bg-[#18181a] border border-slate-200 dark:border-[#242424] shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-medium text-slate-900 dark:text-[#EDEDED] font-sans flex items-center gap-2">
                  <span>Showroom Cost Center Allocation &amp; Vendor Matrix</span>
                  <span className="px-2 py-0.5 rounded-[4px] bg-[#3ecf8e]/10 text-emerald-700 dark:text-[#3ecf8e] text-[10px] font-mono font-bold">
                    Full Details Breakdown
                  </span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-[#A1A1A1] font-sans mt-0.5">
                  Complete disaggregated financial analysis across all active departments and vendor concentration.
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    if (!isBudgetEditorOpen) {
                      const nextDrafts: Record<string, string> = {};
                      PARENT_DIVISIONS.forEach((pd) => {
                        nextDrafts[pd.code] = divisionBudgets[pd.code] ? String(divisionBudgets[pd.code]) : '';
                      });
                      setBudgetDrafts(nextDrafts);
                    }
                    setIsBudgetEditorOpen((v) => !v);
                  }}
                  className={cn(
                    'h-8.5 px-3 py-1.5 rounded-[6px] border text-xs font-medium font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs',
                    isBudgetEditorOpen
                      ? 'border-[#3ecf8e] bg-emerald-500/10 text-emerald-700 dark:text-[#3ecf8e]'
                      : 'border-slate-200 dark:border-[#2e2e2e] bg-slate-50 dark:bg-[#1a1a1a] hover:bg-slate-100 dark:hover:bg-[#222] text-slate-700 dark:text-[#A1A1A1] hover:text-slate-900 dark:hover:text-[#EDEDED]'
                  )}
                  title="Set optional monthly spend budget caps per division"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[#3ecf8e]" />
                  <span>Division Budgets</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopyCostCenters}
                  className="h-8.5 px-3 py-1.5 rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] bg-slate-50 dark:bg-[#1a1a1a] hover:bg-slate-100 dark:hover:bg-[#222] text-slate-700 dark:text-[#A1A1A1] hover:text-slate-900 dark:hover:text-[#EDEDED] text-xs font-medium font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                  title="Copy cost center allocation rows to clipboard (TSV format for Excel)"
                >
                  {copiedCostCenters ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#3ecf8e]" />
                      <span>Copied Rows</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-slate-500" />
                      <span>Copy Rows</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleExportCostCentersCSV}
                  className="h-8.5 px-3.5 py-1.5 rounded-[6px] bg-[#3ecf8e] hover:bg-[#24b47e] text-[#171717] font-medium text-xs font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs active:bg-[#1fa672]"
                >
                  <Download className="w-4 h-4 text-[#171717] stroke-[2.5]" />
                  <span>Download Cost Centers &amp; Vendors (CSV)</span>
                </button>
              </div>
            </div>

            {/* Optional Monthly Division Budget Caps Editor */}
            {isBudgetEditorOpen && (
              <div className="rounded-[12px] p-4 bg-white dark:bg-[#161618] border border-emerald-500/30 shadow-xs space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-[#242428]">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-white uppercase">
                      Division Monthly Spend Caps (INR)
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-[#888888]">
                      Leave blank or 0 to remove a cap. Divisions warn in amber at 85% and red above 100%.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setIsBudgetEditorOpen(false)}
                      className="px-3 py-1 rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] text-xs text-slate-600 dark:text-[#A1A1A1] hover:bg-slate-100 dark:hover:bg-[#222] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        PARENT_DIVISIONS.forEach((pd) => {
                          const val = Number(budgetDrafts[pd.code] || 0);
                          setDivisionBudget(pd.code, isNaN(val) ? 0 : val);
                        });
                        setIsBudgetEditorOpen(false);
                        showToast({
                          type: 'success',
                          title: 'Division Budgets Saved',
                          message: 'Updated budget caps and utilization bars.',
                        });
                      }}
                      className="px-3 py-1 rounded-[6px] bg-[#3ecf8e] hover:bg-[#24b47e] text-[#171717] text-xs font-semibold cursor-pointer"
                    >
                      Save Caps
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {PARENT_DIVISIONS.map((pd) => (
                    <div
                      key={pd.code}
                      className="p-2.5 rounded-[8px] bg-slate-50 dark:bg-[#121214] border border-slate-200 dark:border-[#242428] flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-900 dark:text-white truncate">{pd.name}</div>
                        <div className="text-[10px] font-mono text-slate-400">{pd.code}</div>
                      </div>
                      <div className="relative w-28 shrink-0">
                        <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[11px] font-mono text-slate-400">₹</span>
                        <input
                          type="number"
                          min={0}
                          value={budgetDrafts[pd.code] ?? ''}
                          onChange={(e) =>
                            setBudgetDrafts((prev) => ({ ...prev, [pd.code]: e.target.value }))
                          }
                          placeholder="No cap"
                          className="w-full h-8 pl-5 pr-2 rounded-[6px] bg-white dark:bg-[#1a1a1d] border border-slate-200 dark:border-[#2e2e32] text-xs font-mono text-right text-slate-900 dark:text-white focus:outline-none focus:border-[#3ecf8e]"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 4 Summary Telemetry Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-[8px] bg-white dark:bg-[#18181a] border border-slate-200 dark:border-[#242424] space-y-1">
                <span className="text-[11px] text-slate-500 dark:text-zinc-400 font-sans">Total Allocated Spend</span>
                <div className="font-mono text-lg font-bold text-slate-900 dark:text-white">
                  {formatINR(costCenterReportData.totalAllocatedSpend)}
                </div>
                <span className="text-[10px] text-slate-400 font-mono">Disbursed in selected period</span>
              </div>

              <div className="p-3.5 rounded-[8px] bg-white dark:bg-[#18181a] border border-slate-200 dark:border-[#242424] space-y-1">
                <span className="text-[11px] text-slate-500 dark:text-zinc-400 font-sans">Active Cost Centers</span>
                <div className="font-mono text-lg font-bold text-slate-900 dark:text-white">
                  {costCenterReportData.totalDeptsCount} Departments
                </div>
                <span className="text-[10px] text-emerald-600 dark:text-[#3ecf8e] font-mono">100% split disaggregated</span>
              </div>

              <div className="p-3.5 rounded-[8px] bg-white dark:bg-[#18181a] border border-slate-200 dark:border-[#242424] space-y-1">
                <span className="text-[11px] text-slate-500 dark:text-zinc-400 font-sans">Unique Vendors / Payees</span>
                <div className="font-mono text-lg font-bold text-slate-900 dark:text-white">
                  {costCenterReportData.totalVendorsCount} Payees
                </div>
                <span className="text-[10px] text-slate-400 font-mono">Vendors, shops &amp; floor staff</span>
              </div>

              <div className="p-3.5 rounded-[8px] bg-white dark:bg-[#18181a] border border-slate-200 dark:border-[#242424] space-y-1">
                <span className="text-[11px] text-slate-500 dark:text-zinc-400 font-sans">Pareto Concentration</span>
                <div className="font-mono text-lg font-bold text-sky-600 dark:text-sky-400">
                  {costCenterReportData.top3Ratio}%
                </div>
                <span className="text-[10px] text-slate-400 font-mono">Top 3 vendors share of total spend</span>
              </div>
            </div>

            {/* Two-Tier Hierarchy Rollups (Parent Divisions & Parent Categories) */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Card 1: Showroom Parent Divisions Rollup */}
              <div className="rounded-[12px] bg-white dark:bg-[#141414] border border-slate-200 dark:border-[#242424] shadow-2xs p-4 space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-[#222222]">
                  <div className="flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-[#3ecf8e]" />
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-white uppercase font-sans">
                      Division Cost Centers (Parent Hierarchy)
                    </h3>
                  </div>
                  <span className="text-[11px] font-mono text-slate-400">
                    {costCenterReportData.parentDivisions.length} Divisions
                  </span>
                </div>

                <div className="space-y-2.5">
                  {costCenterReportData.parentDivisions.map((div) => {
                    const cap = divisionBudgets[div.code] || 0;
                    const budgetPct = cap > 0 ? Math.round((div.amount / cap) * 100) : 0;
                    const isOver = cap > 0 && div.amount > cap;
                    const isNear = cap > 0 && !isOver && budgetPct >= 85;
                    return (
                    <div
                      key={div.code}
                      onClick={() =>
                        setDrilldownState({
                          isOpen: true,
                          title: `${div.name} (${div.code})`,
                          subtitle: `All expense vouchers allocated to ${div.name} — ${formatINR(div.amount)} across ${div.count} entries`,
                          items: costCenterReportData.allAllocationItems.filter(
                            (it) => it.matchedDivision === div.name
                          ),
                        })
                      }
                      className="p-2.5 rounded-[6px] bg-slate-50/70 dark:bg-[#18181a] hover:bg-emerald-500/5 dark:hover:bg-[#1f2421] border border-slate-200/70 dark:border-[#242424] hover:border-[#3ecf8e]/40 space-y-1.5 cursor-pointer transition-all group"
                      title={`Click to view all vouchers for ${div.name}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-semibold text-slate-900 dark:text-white group-hover:text-[#3ecf8e] transition-colors font-sans">
                            {div.name}
                          </span>
                          <span className="px-1.5 py-0.2 rounded text-[10px] font-mono bg-slate-200 dark:bg-[#282828] text-slate-600 dark:text-[#A1A1A1]">
                            {div.code}
                          </span>
                          {cap > 0 && (
                            <span
                              className={cn(
                                'px-1.5 py-0.2 rounded text-[10px] font-mono font-semibold border',
                                isOver
                                  ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20'
                                  : isNear
                                  ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20'
                                  : 'bg-emerald-500/10 text-emerald-700 dark:text-[#3ecf8e] border-emerald-500/20'
                              )}
                            >
                              {budgetPct}% of {formatCompactINR(cap)} cap
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono text-xs font-bold text-slate-900 dark:text-white tabular-nums">
                            {formatINR(div.amount)}
                          </span>
                          <span className="text-[11px] font-mono text-emerald-600 dark:text-[#3ecf8e] font-semibold w-12 text-right">
                            {div.percentage}%
                          </span>
                        </div>
                      </div>

                      <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-[#282828] overflow-hidden">
                        <div
                          className={cn(
                            'h-full rounded-full transition-all',
                            isOver ? 'bg-rose-500' : isNear ? 'bg-amber-500' : 'bg-[#3ecf8e]'
                          )}
                          style={{ width: `${Math.min(cap > 0 ? budgetPct : div.percentage, 100)}%` }}
                        />
                      </div>

                      {/* Child Departments Chips */}
                      <div className="flex flex-wrap gap-1 pt-1">
                        {div.childDepts.map((cd) => (
                          <button
                            type="button"
                            key={cd.name}
                            onClick={(e) => {
                              e.stopPropagation();
                              setDrilldownState({
                                isOpen: true,
                                title: `Department: ${cd.name}`,
                                subtitle: `All vouchers under ${cd.name} (${div.name}) — ${formatINR(cd.amount)}`,
                                items: costCenterReportData.allAllocationItems.filter(
                                  (it) => it.matchedDepartment === cd.name
                                ),
                              });
                            }}
                            className="px-1.5 py-0.5 rounded-[4px] text-[10px] font-mono bg-white dark:bg-[#121212] hover:border-[#3ecf8e] border border-slate-200 dark:border-[#282828] text-slate-700 dark:text-zinc-300 cursor-pointer transition-colors"
                            title={`Click to view vouchers for ${cd.name}`}
                          >
                            {cd.name}: <strong className="font-semibold text-slate-900 dark:text-white">{formatINR(cd.amount)}</strong>
                          </button>
                        ))}
                      </div>
                    </div>
                  );})}
                </div>
              </div>

              {/* Card 2: Parent Expense Categories Rollup */}
              <div className="rounded-[12px] bg-white dark:bg-[#141414] border border-slate-200 dark:border-[#242424] shadow-2xs p-4 space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-[#222222]">
                  <div className="flex items-center gap-2">
                    <Tags className="w-4 h-4 text-sky-500" />
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-white uppercase font-sans">
                      Parent Category Heads (Click to View Bills)
                    </h3>
                  </div>
                  <span className="text-[11px] font-mono text-slate-400">
                    {costCenterReportData.parentCategories.length} Heads
                  </span>
                </div>

                <div className="space-y-2.5 max-h-[460px] overflow-y-auto pr-1">
                  {costCenterReportData.parentCategories.map((pc) => (
                    <div
                      key={pc.name}
                      onClick={() =>
                        setDrilldownState({
                          isOpen: true,
                          title: `Category Group: ${pc.name}`,
                          subtitle: `All expense vouchers under ${pc.name} — ${formatINR(pc.amount)}`,
                          items: costCenterReportData.allAllocationItems.filter(
                            (it) => getParentCategory(it.matchedCategory) === pc.name
                          ),
                        })
                      }
                      className="p-2.5 rounded-[6px] bg-slate-50/70 dark:bg-[#18181a] hover:bg-sky-500/5 dark:hover:bg-[#1c2026] border border-slate-200/70 dark:border-[#242424] hover:border-sky-400/40 space-y-1.5 cursor-pointer transition-all group"
                      title={`Click to view all vouchers under ${pc.name}`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-900 dark:text-white group-hover:text-sky-400 transition-colors font-sans truncate pr-2">
                          {pc.name}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono text-xs font-bold text-slate-900 dark:text-white tabular-nums">
                            {formatINR(pc.amount)}
                          </span>
                          <span className="text-[11px] font-mono text-sky-600 dark:text-sky-400 font-semibold w-12 text-right">
                            {pc.percentage}%
                          </span>
                        </div>
                      </div>

                      <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-[#282828] overflow-hidden">
                        <div
                          className="h-full bg-sky-500 rounded-full transition-all"
                          style={{ width: `${Math.min(pc.percentage, 100)}%` }}
                        />
                      </div>

                      {/* Child Categories Chips */}
                      <div className="flex flex-wrap gap-1 pt-1">
                        {pc.childCats.slice(0, 4).map((cc) => (
                          <button
                            type="button"
                            key={cc.name}
                            onClick={(e) => {
                              e.stopPropagation();
                              setDrilldownState({
                                isOpen: true,
                                title: `Category: ${cc.name}`,
                                subtitle: `All vouchers under ${cc.name} — ${formatINR(cc.amount)}`,
                                items: costCenterReportData.allAllocationItems.filter(
                                  (it) => it.matchedCategory === cc.name
                                ),
                              });
                            }}
                            className="px-1.5 py-0.5 rounded-[4px] text-[10px] font-mono bg-white dark:bg-[#121212] hover:border-sky-400 border border-slate-200 dark:border-[#282828] text-slate-700 dark:text-zinc-300 truncate max-w-[170px] cursor-pointer transition-colors"
                            title={`Click to view bills for ${cc.name}`}
                          >
                            {cc.name}: <strong className="font-semibold text-slate-900 dark:text-white">{formatINR(cc.amount)}</strong>
                          </button>
                        ))}
                        {pc.childCats.length > 4 && (
                          <span className="px-1.5 py-0.5 rounded-[4px] text-[10px] font-mono text-slate-400">
                            +{pc.childCats.length - 4} more
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Section A: Smart Department Cost Allocation Table (Click any row to view its vouchers) */}
            <SmartTable
              title="Department Cost Allocation (Click any row to view bills)"
              subtitle="Normalized cost centers grouped by division. Search, hide columns, sort, or click a department to see all its bills."
              data={costCenterReportData.departments}
              rowKey={(d) => d.name}
              searchPlaceholder="Search department, division, primary payee..."
              searchText={(d) => `${d.name} ${d.parentDivision} ${d.primaryVendor}`}
              filterGroups={[
                {
                  label: 'Channel',
                  options: [
                    { key: 'HAS_CASH', label: 'Has Cash', predicate: (d) => d.cashAmount > 0 },
                    { key: 'HAS_UPI', label: 'Has UPI', predicate: (d) => d.upiAmount > 0 },
                  ],
                },
              ]}
              computeSubtotal={(rows) => {
                const total = rows.reduce((s, r) => s + r.amount, 0);
                const cash = rows.reduce((s, r) => s + r.cashAmount, 0);
                const upi = rows.reduce((s, r) => s + r.upiAmount, 0);
                const bills = rows.reduce((s, r) => s + r.count, 0);
                return {
                  label: 'Cost Center Subtotal',
                  primaryValue: formatINR(total),
                  secondaryItems: [
                    { label: 'Bills', value: String(bills) },
                    { label: 'Cash', value: formatINR(cash), tone: 'amber' },
                    { label: 'UPI', value: formatINR(upi), tone: 'sky' },
                  ],
                };
              }}
              onRowClick={(dept) =>
                setDrilldownState({
                  isOpen: true,
                  title: `Department: ${dept.name}`,
                  subtitle: `All expense vouchers under ${dept.name} (${dept.parentDivision}) — ${formatINR(dept.amount)} across ${dept.count} bills`,
                  items: costCenterReportData.allAllocationItems.filter(
                    (it) => it.matchedDepartment === dept.name
                  ),
                })
              }
              exportFilename={`asopalav_cost_centers_${selectedBranchFilter}.csv`}
              defaultPageSize={15}
              columns={[
                {
                  key: 'rank',
                  label: 'Rank',
                  align: 'center',
                  render: (_, idx) => (
                    <span className="font-mono font-bold text-slate-500">#{idx + 1}</span>
                  ),
                },
                {
                  key: 'name',
                  label: 'Department Name',
                  sortable: true,
                  sortValue: (d) => d.name,
                  exportValue: (d) => d.name,
                  render: (d) => (
                    <span className="font-semibold text-slate-900 dark:text-white hover:text-[#3ecf8e]">
                      {d.name}
                    </span>
                  ),
                },
                {
                  key: 'division',
                  label: 'Parent Division',
                  sortable: true,
                  sortValue: (d) => d.parentDivision,
                  exportValue: (d) => d.parentDivision,
                  render: (d) => (
                    <span className="px-1.5 py-0.5 rounded-[4px] text-[10px] font-mono bg-slate-100 dark:bg-[#222222] text-slate-600 dark:text-[#A1A1A1] border border-slate-200 dark:border-[#2e2e2e]">
                      {d.parentDivision}
                    </span>
                  ),
                },
                {
                  key: 'amount',
                  label: 'Spend (₹)',
                  align: 'right',
                  sortable: true,
                  sortValue: (d) => d.amount,
                  exportValue: (d) => d.amount,
                  render: (d) => (
                    <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                      {formatINR(d.amount)}
                    </span>
                  ),
                },
                {
                  key: 'share',
                  label: '% Share',
                  align: 'center',
                  sortable: true,
                  sortValue: (d) => d.percentage,
                  exportValue: (d) => `${d.percentage}%`,
                  render: (d) => (
                    <div className="flex items-center gap-1.5 justify-center">
                      <div className="w-14 h-1.5 rounded-full bg-slate-200 dark:bg-[#282828] overflow-hidden">
                        <div
                          className="h-full bg-[#3ecf8e] rounded-full"
                          style={{ width: `${Math.min(d.percentage, 100)}%` }}
                        />
                      </div>
                      <span className="font-mono text-[10px] text-slate-600 dark:text-zinc-400 font-semibold w-9 text-right">
                        {d.percentage}%
                      </span>
                    </div>
                  ),
                },
                {
                  key: 'count',
                  label: 'Bills',
                  align: 'center',
                  sortable: true,
                  sortValue: (d) => d.count,
                  exportValue: (d) => d.count,
                  render: (d) => <span className="font-mono text-slate-600 dark:text-zinc-400">{d.count}</span>,
                },
                {
                  key: 'payee',
                  label: 'Primary Payee',
                  sortable: true,
                  sortValue: (d) => d.primaryVendor,
                  exportValue: (d) => d.primaryVendor,
                  render: (d) => (
                    <span className="text-slate-800 dark:text-zinc-200 truncate max-w-[180px] inline-block align-bottom">
                      {d.primaryVendor}
                    </span>
                  ),
                },
                {
                  key: 'cash_upi',
                  label: 'Cash / UPI Split',
                  align: 'right',
                  exportValue: (d) => `Cash: ${d.cashAmount} | UPI: ${d.upiAmount}`,
                  render: (d) => (
                    <span className="font-mono text-[11px] tabular-nums">
                      <span className="text-amber-600 dark:text-amber-400">
                        ₹{Math.round(d.cashAmount).toLocaleString('en-IN')}
                      </span>{' '}
                      /{' '}
                      <span className="text-sky-600 dark:text-sky-400">
                        ₹{Math.round(d.upiAmount).toLocaleString('en-IN')}
                      </span>
                    </span>
                  ),
                },
              ]}
            />

            {/* Section B: Smart Vendor Matrix (Click any vendor to view its vouchers) */}
            <SmartTable
              title="Vendor & Payee Spend Matrix (Click any payee to view bills)"
              subtitle="All suppliers and beneficiaries ranked by total amount paid."
              data={costCenterReportData.vendors}
              rowKey={(v) => v.name}
              searchPlaceholder="Search vendor, department, expense head..."
              searchText={(v) => `${v.name} ${v.primaryDept} ${v.primaryCat}`}
              filterGroups={[
                {
                  label: 'Mode',
                  options: [
                    { key: 'CASH', label: 'Paid in Cash', predicate: (v) => v.cashAmount > 0 },
                    { key: 'UPI', label: 'Paid in UPI', predicate: (v) => v.upiAmount > 0 },
                  ],
                },
              ]}
              computeSubtotal={(rows) => {
                const total = rows.reduce((s, r) => s + r.amount, 0);
                const cash = rows.reduce((s, r) => s + r.cashAmount, 0);
                const upi = rows.reduce((s, r) => s + r.upiAmount, 0);
                const bills = rows.reduce((s, r) => s + r.count, 0);
                return {
                  label: 'Vendors Subtotal',
                  primaryValue: formatINR(total),
                  secondaryItems: [
                    { label: 'Bills', value: String(bills) },
                    { label: 'Cash', value: formatINR(cash), tone: 'amber' },
                    { label: 'UPI', value: formatINR(upi), tone: 'sky' },
                  ],
                };
              }}
              onRowClick={(vendor) =>
                setDrilldownState({
                  isOpen: true,
                  title: `Vendor: ${vendor.name}`,
                  subtitle: `All bills paid to ${vendor.name} — ${formatINR(vendor.amount)} across ${vendor.count} bills`,
                  items: costCenterReportData.allAllocationItems.filter(
                    (it) => it.matchedPayee === vendor.name
                  ),
                })
              }
              exportFilename={`asopalav_vendors_matrix_${selectedBranchFilter}.csv`}
              defaultPageSize={15}
              columns={[
                {
                  key: 'rank',
                  label: 'Rank',
                  align: 'center',
                  render: (_, idx) => <span className="font-mono font-bold text-slate-500">#{idx + 1}</span>,
                },
                {
                  key: 'name',
                  label: 'Vendor / Beneficiary',
                  sortable: true,
                  sortValue: (v) => v.name,
                  exportValue: (v) => v.name,
                  render: (v) => (
                    <span className="font-semibold text-slate-900 dark:text-white hover:text-[#3ecf8e]">
                      {v.name}
                    </span>
                  ),
                },
                {
                  key: 'dept',
                  label: 'Primary Department',
                  sortable: true,
                  sortValue: (v) => v.primaryDept,
                  exportValue: (v) => v.primaryDept,
                  render: (v) => <span className="text-slate-600 dark:text-zinc-400">{v.primaryDept}</span>,
                },
                {
                  key: 'cat',
                  label: 'Expense Head',
                  sortable: true,
                  sortValue: (v) => v.primaryCat,
                  exportValue: (v) => v.primaryCat,
                  render: (v) => (
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#202020] font-mono text-[10.5px]">
                      {v.primaryCat}
                    </span>
                  ),
                },
                {
                  key: 'amount',
                  label: 'Total Paid (₹)',
                  align: 'right',
                  sortable: true,
                  sortValue: (v) => v.amount,
                  exportValue: (v) => v.amount,
                  render: (v) => (
                    <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                      {formatINR(v.amount)}
                    </span>
                  ),
                },
                {
                  key: 'share',
                  label: '% Share',
                  align: 'center',
                  sortable: true,
                  sortValue: (v) => v.percentage,
                  exportValue: (v) => `${v.percentage}%`,
                  render: (v) => (
                    <span className="font-mono text-slate-600 dark:text-zinc-400 font-semibold text-[11px]">
                      {v.percentage}%
                    </span>
                  ),
                },
                {
                  key: 'count',
                  label: 'Bills',
                  align: 'center',
                  sortable: true,
                  sortValue: (v) => v.count,
                  exportValue: (v) => v.count,
                  render: (v) => <span className="font-mono text-slate-600 dark:text-zinc-400">{v.count}</span>,
                },
                {
                  key: 'cash_upi',
                  label: 'Cash / UPI',
                  align: 'right',
                  exportValue: (v) => `Cash: ${v.cashAmount} | UPI: ${v.upiAmount}`,
                  render: (v) => (
                    <span className="font-mono text-[11px] tabular-nums">
                      <span className="text-amber-600 dark:text-amber-400">
                        ₹{Math.round(v.cashAmount).toLocaleString('en-IN')}
                      </span>{' '}
                      /{' '}
                      <span className="text-sky-600 dark:text-sky-400">
                        ₹{Math.round(v.upiAmount).toLocaleString('en-IN')}
                      </span>
                    </span>
                  ),
                },
              ]}
            />
          </div>
        )}

        {/* 7. TAB 3: TALLY PRIME EXPORT */}
        {activeTab === 'tally' && (
          <div className="space-y-4">
            <div className="rounded-[12px] p-4 bg-white dark:bg-[#18181a] border border-slate-200 dark:border-[#242424] shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-medium text-slate-900 dark:text-[#EDEDED] font-sans">
                  Tally Prime Accounting Ledger
                </h2>
                <p className="text-xs text-slate-500 dark:text-[#A1A1A1] font-sans mt-0.5">
                  Pre-configured vouchers mapped with Debit and Credit accounts, ready for your showroom accountant.
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {/* View Mode Switch */}
                <div className="flex items-center gap-1 p-0.5 rounded-[6px] bg-slate-100 dark:bg-[#1f1f23] border border-slate-200 dark:border-[#2e2e32]">
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      setTallyViewMode('itemized');
                    }}
                    className={cn(
                      'px-2.5 py-1 text-xs font-medium rounded-[4px] transition-all cursor-pointer font-sans select-none flex items-center gap-1.5',
                      tallyViewMode === 'itemized'
                        ? 'bg-white dark:bg-[#28282c] text-slate-900 dark:text-white shadow-2xs font-semibold'
                        : 'text-slate-500 dark:text-[#888888] hover:text-slate-800 dark:hover:text-white'
                    )}
                    title="Display individual line-item records for each split employee / beneficiary"
                  >
                    <Split className="w-3 h-3 text-[#3ecf8e]" />
                    <span>Itemized Staff Breakdown</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      setTallyViewMode('summary');
                    }}
                    className={cn(
                      'px-2.5 py-1 text-xs font-medium rounded-[4px] transition-all cursor-pointer font-sans select-none flex items-center gap-1.5',
                      tallyViewMode === 'summary'
                        ? 'bg-white dark:bg-[#28282c] text-slate-900 dark:text-white shadow-2xs font-semibold'
                        : 'text-slate-500 dark:text-[#888888] hover:text-slate-800 dark:hover:text-white'
                    )}
                    title="Display one summary row per voucher"
                  >
                    <span>Voucher Summary</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleCopyTallyToClipboard}
                  className="h-8.5 px-3 py-1.5 rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] bg-slate-50 dark:bg-[#1a1a1a] hover:bg-slate-100 dark:hover:bg-[#222222] text-slate-700 dark:text-[#A1A1A1] hover:text-slate-900 dark:hover:text-[#EDEDED] text-xs font-medium font-sans flex items-center gap-1.5 transition-colors cursor-pointer"
                  title="Copy to clipboard"
                >
                  {copiedTally ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#3ecf8e]" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-slate-400" />
                      <span>Copy Rows</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleExportTallyXML}
                  className="h-8.5 px-3 py-1.5 rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] bg-white dark:bg-[#1a1a1a] text-slate-800 dark:text-white hover:border-[#3ecf8e] text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                  title="Direct Tally Prime XML import file"
                >
                  <Download className="w-3.5 h-3.5 text-[#3ecf8e]" />
                  <span>Download Tally XML</span>
                </button>

                <button
                  type="button"
                  onClick={handleExportTally}
                  className="h-8.5 px-3.5 py-1.5 rounded-[6px] bg-[#3ecf8e] hover:bg-[#24b47e] text-[#171717] font-medium text-xs font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs active:bg-[#1fa672]"
                >
                  <Download className="w-4 h-4 text-[#171717] stroke-[2.5]" />
                  <span>Download Tally CSV</span>
                </button>
              </div>
            </div>

            {/* Tally Vouchers SmartTable */}
            <SmartTable
              data={tallyPreviewRows}
              rowKey={(r) => r.id}
              searchPlaceholder="Search voucher #, debit/credit ledger, payee, narration..."
              searchText={(r) =>
                `${r.date} ${r.voucherNumber} ${r.debitLedger} ${r.parentCategory || ''} ${r.creditLedger} ${r.costCenter} ${r.department} ${r.payee} ${r.narration}`
              }
              defaultPageSize={15}
              exportFilename={`tally_accounting_ledger_${dateBounds.start}.csv`}
              emptyMessage="No vouchers found for the selected filter period."
              filterGroups={[
                {
                  label: 'Mode',
                  options: [
                    { key: 'CASH', label: 'Cash', predicate: (r) => r.paymentMode === 'Cash' },
                    { key: 'UPI', label: 'UPI', predicate: (r) => r.paymentMode === 'UPI' },
                  ],
                },
                {
                  label: 'Line Type',
                  options: [
                    { key: 'SPLIT', label: 'Itemized Splits', predicate: (r) => Boolean(r.isSplitRow) },
                    { key: 'SINGLE', label: 'Single Vouchers', predicate: (r) => !r.isSplitRow },
                  ],
                },
              ]}
              computeSubtotal={(rows) => {
                let total = 0;
                let cash = 0;
                let upi = 0;
                rows.forEach((r) => {
                  const amt = Number(r.amount) || 0;
                  total += amt;
                  if (r.paymentMode === 'Cash') cash += amt;
                  else upi += amt;
                });
                return {
                  label: `Tally Posting Total (${rows.length} Lines)`,
                  primaryValue: formatINR(total),
                  secondaryItems: [
                    { label: 'Cash Dr/Cr', value: formatINR(cash), tone: 'amber' },
                    { label: 'UPI Dr/Cr', value: formatINR(upi), tone: 'sky' },
                  ],
                };
              }}
              columns={[
                {
                  key: 'date',
                  label: 'Date',
                  sortable: true,
                  sortValue: (r) => r.date,
                  exportValue: (r) => r.date,
                  render: (r) => (
                    <span className="font-mono text-[11px] text-slate-600 dark:text-[#A1A1A1] whitespace-nowrap">
                      {r.date}
                    </span>
                  ),
                },
                {
                  key: 'voucherNumber',
                  label: 'Voucher #',
                  sortable: true,
                  sortValue: (r) => r.voucherNumber,
                  exportValue: (r) => r.voucherNumber,
                  render: (r) => (
                    <div className="flex items-center gap-1.5 whitespace-nowrap font-mono font-medium text-slate-900 dark:text-[#EDEDED]">
                      <span>{r.voucherNumber}</span>
                      {r.lineLabel && (
                        <span
                          className={cn(
                            'px-1.5 py-0.2 rounded-[4px] text-[10px] font-mono select-none',
                            r.isSplitRow
                              ? 'bg-emerald-500/10 text-emerald-700 dark:text-[#3ecf8e] border border-emerald-500/20'
                              : 'bg-purple-500/10 text-purple-700 dark:text-purple-400 border border-purple-500/20 cursor-pointer hover:bg-purple-500/20'
                          )}
                          onClick={
                            !r.isSplitRow
                              ? (e) => {
                                  e.stopPropagation();
                                  setTallyViewMode('itemized');
                                }
                              : undefined
                          }
                          title={!r.isSplitRow ? 'Click to view individual employee split lines' : undefined}
                        >
                          {r.lineLabel}
                        </span>
                      )}
                    </div>
                  ),
                },
                {
                  key: 'debitLedger',
                  label: 'Debit Ledger (Expense)',
                  sortable: true,
                  sortValue: (r) => r.debitLedger,
                  exportValue: (r) => r.debitLedger,
                  render: (r) => (
                    <div className="whitespace-nowrap">
                      <div className="text-slate-800 dark:text-[#EDEDED] font-medium">{r.debitLedger}</div>
                      {r.parentCategory && (
                        <div className="text-[10px] font-mono text-slate-400 dark:text-[#707070]">
                          {r.parentCategory}
                        </div>
                      )}
                    </div>
                  ),
                },
                {
                  key: 'debit',
                  label: 'Debit (₹)',
                  align: 'right',
                  sortable: true,
                  sortValue: (r) => r.amount,
                  exportValue: (r) => r.amount,
                  render: (r) => (
                    <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-white whitespace-nowrap">
                      {formatINR(r.amount)}
                    </span>
                  ),
                },
                {
                  key: 'creditLedger',
                  label: 'Credit Ledger (Source)',
                  sortable: true,
                  sortValue: (r) => r.creditLedger,
                  exportValue: (r) => r.creditLedger,
                  render: (r) => (
                    <span className="text-slate-600 dark:text-[#A1A1A1] whitespace-nowrap">{r.creditLedger}</span>
                  ),
                },
                {
                  key: 'credit',
                  label: 'Credit (₹)',
                  align: 'right',
                  defaultHidden: true,
                  sortable: true,
                  sortValue: (r) => r.amount,
                  exportValue: (r) => r.amount,
                  render: (r) => (
                    <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-white whitespace-nowrap">
                      {formatINR(r.amount)}
                    </span>
                  ),
                },
                {
                  key: 'costCenter',
                  label: 'Branch / Cost Center',
                  sortable: true,
                  sortValue: (r) => r.costCenter,
                  exportValue: (r) => r.costCenter,
                  render: (r) => (
                    <span className="font-mono text-[11px] text-slate-600 dark:text-[#A1A1A1] whitespace-nowrap">
                      {r.costCenter}
                    </span>
                  ),
                },
                {
                  key: 'payee',
                  label: 'Payee',
                  sortable: true,
                  sortValue: (r) => r.payee,
                  exportValue: (r) => r.payee,
                  render: (r) => (
                    <div className="flex items-center gap-1 whitespace-nowrap text-slate-800 dark:text-[#EDEDED]">
                      {r.isSplitRow && <Users className="w-3 h-3 text-[#3ecf8e] shrink-0" />}
                      <span>{r.payee}</span>
                    </div>
                  ),
                },
                {
                  key: 'mode',
                  label: 'Mode',
                  sortable: true,
                  sortValue: (r) => r.paymentMode,
                  exportValue: (r) => r.paymentMode,
                  render: (r) => (
                    <span
                      className={cn(
                        'px-1.5 py-0.5 rounded-[4px] text-[10px] font-mono',
                        r.paymentMode === 'Cash'
                          ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20'
                          : 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border border-blue-500/20'
                      )}
                    >
                      {r.paymentMode}
                    </span>
                  ),
                },
                {
                  key: 'narration',
                  label: 'Narration',
                  sortable: true,
                  sortValue: (r) => r.narration,
                  exportValue: (r) => r.narration,
                  render: (r) => (
                    <span className="text-slate-500 dark:text-[#888888] max-w-xs truncate block">
                      {r.narration}
                    </span>
                  ),
                },
              ]}
            />
          </div>
        )}

        {/* 7. TAB 3: EOD TILL CLOSING HISTORY */}
        {activeTab === 'eod_closings' && (
          <div className="space-y-4">
            <div className="rounded-[12px] p-4 bg-white dark:bg-[#18181a] border border-slate-200 dark:border-[#242424] shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-medium text-slate-900 dark:text-[#EDEDED] font-sans">
                  Showroom Daily Cash Closing Slips & Denomination Counts
                </h2>
                <p className="text-xs text-slate-500 dark:text-[#A1A1A1] font-sans mt-0.5">
                  Permanent record of end-of-day physical note counts, system balances, and cashier-manager sign-offs.
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <span className="text-xs font-mono text-slate-500 dark:text-[#888888] mr-1 hidden sm:inline">
                  {`${eodLocks.length} ${eodLocks.length === 1 ? 'Closing' : 'Closings'} Logged`}
                </span>
                <button
                  type="button"
                  onClick={handleCopyEodClosings}
                  className="h-8.5 px-3 py-1.5 rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] bg-slate-50 dark:bg-[#1a1a1a] hover:bg-slate-100 dark:hover:bg-[#222] text-slate-700 dark:text-[#A1A1A1] hover:text-slate-900 dark:hover:text-[#EDEDED] text-xs font-medium font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                  title="Copy day-end closing records to clipboard (TSV format for Excel)"
                >
                  {copiedEod ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#3ecf8e]" />
                      <span>Copied Rows</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-slate-500" />
                      <span>Copy Rows</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleExportEodClosingsCSV}
                  className="h-8.5 px-3.5 py-1.5 rounded-[6px] bg-[#3ecf8e] hover:bg-[#24b47e] text-[#171717] font-medium text-xs font-sans flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs active:bg-[#1fa672]"
                >
                  <Download className="w-4 h-4 text-[#171717] stroke-[2.5]" />
                  <span>Download Closings (CSV)</span>
                </button>
              </div>
            </div>

            {/* Till Closings SmartTable */}
            <SmartTable
              data={eodLocks}
              rowKey={(lock, idx) => String(lock.id || lock.slip_id || idx)}
              searchPlaceholder="Search date, slip ID, showroom, cashier, verifier..."
              searchText={(lock) =>
                `${lock.lock_date || lock.date || ''} ${lock.slip_id || lock.slipId || ''} ${lock.branch_id || lock.branchCode || ''} ${lock.cashier_name || lock.cashier || ''} ${lock.supervisor_name || lock.supervisor || ''}`
              }
              defaultPageSize={15}
              exportFilename={`eod_closings_${selectedBranchFilter}.csv`}
              emptyMessage="No daily cash closing slips recorded yet for this showroom. Count and record cash using Day-End Cash Count."
              filterGroups={[
                {
                  label: 'Reconciliation',
                  options: [
                    {
                      key: 'BALANCED',
                      label: 'Balanced',
                      predicate: (l) => Math.abs(Number(l.cash_variance || l.variance || 0)) < 0.01,
                    },
                    {
                      key: 'VARIANCE',
                      label: 'Has Variance',
                      predicate: (l) => Math.abs(Number(l.cash_variance || l.variance || 0)) >= 0.01,
                    },
                  ],
                },
              ]}
              computeSubtotal={(rows) => {
                const sysTotal = rows.reduce((s, l) => s + Number(l.system_cash_balance || l.systemBalance || 0), 0);
                const cntTotal = rows.reduce((s, l) => s + Number(l.physical_counted_cash || l.physicalCounted || 0), 0);
                const varTotal = rows.reduce((s, l) => s + Number(l.cash_variance || l.variance || 0), 0);
                return {
                  label: `Closing Summary (${rows.length} Slips)`,
                  primaryValue: `${varTotal === 0 ? '₹0.00' : (varTotal > 0 ? `+${formatINR(varTotal)}` : `-${formatINR(Math.abs(varTotal))}`)} Var`,
                  secondaryItems: [
                    { label: 'System Total', value: formatINR(sysTotal) },
                    { label: 'Counted Total', value: formatINR(cntTotal), tone: 'emerald' },
                  ],
                };
              }}
              columns={[
                {
                  key: 'date',
                  label: 'Date',
                  sortable: true,
                  sortValue: (l) => l.lock_date || l.date || '',
                  exportValue: (l) => l.lock_date || l.date || '',
                  render: (l) => (
                    <span className="font-mono text-[11px] text-slate-600 dark:text-[#A1A1A1] whitespace-nowrap">
                      {l.lock_date || l.date}
                    </span>
                  ),
                },
                {
                  key: 'slip',
                  label: 'Slip ID',
                  sortable: true,
                  sortValue: (l) => l.slip_id || l.slipId || 'EOD',
                  exportValue: (l) => l.slip_id || l.slipId || 'EOD',
                  render: (l) => (
                    <span className="font-mono font-medium text-slate-900 dark:text-[#EDEDED] whitespace-nowrap">
                      {l.slip_id || l.slipId || 'EOD'}
                    </span>
                  ),
                },
                {
                  key: 'branch',
                  label: 'Showroom',
                  sortable: true,
                  sortValue: (l) => l.branch_id || l.branchCode || 'ASI',
                  exportValue: (l) => l.branch_id || l.branchCode || 'ASI',
                  render: (l) => (
                    <span className="font-mono text-[11px] text-slate-700 dark:text-[#EDEDED] whitespace-nowrap">
                      {l.branch_id || l.branchCode || 'ASI'}
                    </span>
                  ),
                },
                {
                  key: 'system_cash',
                  label: 'System Cash (₹)',
                  align: 'right',
                  sortable: true,
                  sortValue: (l) => Number(l.system_cash_balance || l.systemBalance || 0),
                  exportValue: (l) => Number(l.system_cash_balance || l.systemBalance || 0),
                  render: (l) => (
                    <span className="font-mono tabular-nums font-medium text-slate-700 dark:text-[#EDEDED] whitespace-nowrap">
                      {formatINR(Number(l.system_cash_balance || l.systemBalance || 0))}
                    </span>
                  ),
                },
                {
                  key: 'counted_cash',
                  label: 'Counted Cash (₹)',
                  align: 'right',
                  sortable: true,
                  sortValue: (l) => Number(l.physical_counted_cash || l.physicalCounted || 0),
                  exportValue: (l) => Number(l.physical_counted_cash || l.physicalCounted || 0),
                  render: (l) => (
                    <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-white whitespace-nowrap">
                      {formatINR(Number(l.physical_counted_cash || l.physicalCounted || 0))}
                    </span>
                  ),
                },
                {
                  key: 'variance',
                  label: 'Variance (₹)',
                  align: 'right',
                  sortable: true,
                  sortValue: (l) => Number(l.cash_variance || l.variance || 0),
                  exportValue: (l) => Number(l.cash_variance || l.variance || 0),
                  render: (l) => {
                    const variance = Number(l.cash_variance || l.variance || 0);
                    const isMatch = Math.abs(variance) < 0.01;
                    return (
                      <span
                        className={cn(
                          'font-mono tabular-nums font-semibold whitespace-nowrap',
                          isMatch ? 'text-[#3ecf8e]' : 'text-amber-500'
                        )}
                      >
                        {variance === 0 ? '₹0.00' : variance > 0 ? `+${formatINR(variance)}` : `-${formatINR(Math.abs(variance))}`}
                      </span>
                    );
                  },
                },
                {
                  key: 'cashier',
                  label: 'Counted By',
                  sortable: true,
                  sortValue: (l) => l.cashier_name || l.cashier || 'Cashier',
                  exportValue: (l) => l.cashier_name || l.cashier || 'Cashier',
                  render: (l) => (
                    <span className="text-slate-800 dark:text-[#EDEDED] whitespace-nowrap text-xs">
                      {l.cashier_name || l.cashier || 'Cashier'}
                    </span>
                  ),
                },
                {
                  key: 'verifier',
                  label: 'Verified By',
                  sortable: true,
                  sortValue: (l) => l.supervisor_name || l.supervisor || 'Manager',
                  exportValue: (l) => l.supervisor_name || l.supervisor || 'Manager',
                  render: (l) => (
                    <span className="text-slate-800 dark:text-[#EDEDED] whitespace-nowrap text-xs">
                      {l.supervisor_name || l.supervisor || 'Manager'}
                    </span>
                  ),
                },
                {
                  key: 'status',
                  label: 'Status',
                  exportValue: (l) =>
                    Math.abs(Number(l.cash_variance || l.variance || 0)) < 0.01 ? 'Balanced' : 'Variance',
                  render: (l) => {
                    const variance = Number(l.cash_variance || l.variance || 0);
                    const isMatch = Math.abs(variance) < 0.01;
                    return (
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded-[4px] text-[10px] font-mono font-medium inline-flex items-center gap-1 whitespace-nowrap',
                          isMatch
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-[#3ecf8e] border border-emerald-500/20'
                            : 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20'
                        )}
                      >
                        {isMatch ? (
                          <>
                            <Check className="w-3 h-3 text-[#3ecf8e]" />
                            <span>Balanced</span>
                          </>
                        ) : (
                          <span>Variance</span>
                        )}
                      </span>
                    );
                  },
                },
                {
                  key: 'actions',
                  label: 'Actions',
                  align: 'center',
                  render: (l) => (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handlePrintEodSlip(l);
                      }}
                      className="px-2.5 py-1 rounded-[4px] border border-slate-200 dark:border-[#2e2e2e] bg-white dark:bg-[#202024] hover:bg-slate-100 dark:hover:bg-[#282828] text-slate-700 dark:text-[#EDEDED] text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer shadow-2xs transition-colors"
                      title="Print Till Closing Slip"
                    >
                      <Printer className="w-3 h-3 text-slate-400" />
                      <span>Print Slip</span>
                    </button>
                  ),
                },
              ]}
            />
          </div>
        )}
      </div>

      {/* Interactive Division / Department / Vendor Drilldown Drawer */}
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

export default ReportsPage;
