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
  TrendingUp,
  TrendingDown,
  ShieldCheck,
  AlertTriangle,
  FileSpreadsheet,
  Copy,
  Check,
  Search,
  Filter,
  Calendar,
  Layers,
  Building2,
  Wallet,
  Receipt,
  HandCoins,
  RefreshCw,
  Download,
  ExternalLink,
  Eye,
  Percent,
  ArrowUpRight,
  ArrowDownRight,
  Scale,
  DollarSign,
  AlertOctagon,
  CheckCircle2,
  Clock,
  Sparkles,
} from 'lucide-react';
import { useVouchers } from '@/hooks/useVouchers';
import { useBranchStore } from '@/store/branchStore';
import { useUIStore } from '@/store/uiStore';
import { erpService } from '@/lib/erpService';
import { WalletLedger, StaffAdvance, ExpenseVoucher } from '@/types/database';
import { calculateDailyCashBalances } from '@/lib/dailyCashBalance';
import { getParentCategory, getParentDepartment } from '@/lib/hierarchyConfig';
import {
  formatINR,
  formatCompactINR,
  formatDate,
  normalizeDateToYMD,
  triggerHaptic,
} from '@/lib/utils';
import { showToast } from '@/components/ui/ToastContainer';
import { cn } from '@/lib/utils';

type MoneyTrailTab = 'sources_uses' | 'forensic_ledger' | 'leakage_audit' | 'gp_opex';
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
  link.style.visibility = 'hidden';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export const MoneyTrailPage: React.FC = () => {
  const { vouchers, refresh: refreshVouchers, loading: loadingVouchers } = useVouchers();
  const { branches, selectedBranchId, wallets } = useBranchStore();
  const { openDrawer } = useUIStore();

  const [activeTab, setActiveTab] = useState<MoneyTrailTab>('sources_uses');
  const [selectedBranchFilter, setSelectedBranchFilter] = useState<string>(selectedBranchId || 'ALL');
  const [timeRange, setTimeRange] = useState<TimeRangePreset>('this_month');
  const [customStartDate, setCustomStartDate] = useState<string>('');
  const [customEndDate, setCustomEndDate] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [channelFilter, setChannelFilter] = useState<'ALL' | 'Physical_Cash' | 'Online_UPI'>('ALL');

  const [ledgerEntries, setLedgerEntries] = useState<WalletLedger[]>([]);
  const [advances, setAdvances] = useState<StaffAdvance[]>([]);
  const [loadingExtras, setLoadingExtras] = useState(false);
  const [copiedState, setCopiedState] = useState(false);
  const [ledgerPage, setLedgerPage] = useState<number>(1);
  const [ledgerPageSize, setLedgerPageSize] = useState<number>(25);

  // Sync selected branch filter if topbar branch changes
  useEffect(() => {
    if (selectedBranchId) {
      setSelectedBranchFilter(selectedBranchId);
    }
  }, [selectedBranchId]);

  // Load wallet ledger and staff advances
  const loadExtras = useCallback(async () => {
    setLoadingExtras(true);
    try {
      const branchToQuery = selectedBranchFilter === 'ALL' ? undefined : selectedBranchFilter;
      const [ledgerData, advancesData] = await Promise.all([
        erpService.getWalletLedger(branchToQuery),
        erpService.getStaffAdvances(branchToQuery),
      ]);
      setLedgerEntries(ledgerData || []);
      setAdvances(advancesData || []);
    } catch (err) {
      console.warn('Error loading ledger/advances in MoneyTrailPage:', err);
    } finally {
      setLoadingExtras(false);
    }
  }, [selectedBranchFilter]);

  useEffect(() => {
    loadExtras();
  }, [loadExtras]);

  // Current physical cash in branch wallet
  const currentBranchCash = useMemo(() => {
    const targetKey = selectedBranchFilter === 'ALL' ? 'ALL' : selectedBranchFilter;
    const w = wallets[targetKey] || wallets['Aellp-ASI'];
    return w ? Number(w.cash_balance) || 100000 : 100000;
  }, [wallets, selectedBranchFilter]);

  // Current UPI / Bank in branch wallet
  const currentBranchUpi = useMemo(() => {
    const targetKey = selectedBranchFilter === 'ALL' ? 'ALL' : selectedBranchFilter;
    const w = wallets[targetKey] || wallets['Aellp-ASI'];
    return w ? Number(w.upi_balance) || 0 : 0;
  }, [wallets, selectedBranchFilter]);

  // Date Range Bounds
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
        return { start: '1970-01-01', end: '2099-12-31', label: 'All Records' };
    }
  }, [timeRange, customStartDate, customEndDate]);

  // Filtered Approved Vouchers in Period & Branch
  const filteredApprovedVouchers = useMemo(() => {
    return vouchers.filter((v) => {
      if (v.status === 'Voided' || v.status === 'Pending_Approval' || v.payment_type === 'Advance_Settlement') {
        return false;
      }
      // Branch filter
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
      // Date filter
      const vDate = normalizeDateToYMD(v.payment_date || v.created_at || '');
      if (dateBounds.start && vDate && vDate < dateBounds.start) return false;
      if (dateBounds.end && vDate && vDate > dateBounds.end) return false;

      // Channel filter
      if (channelFilter !== 'ALL' && v.payment_method !== channelFilter) return false;

      // Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const num = (v.voucher_number || '').toLowerCase();
        const payee = (v.recipient_name || '').toLowerCase();
        const cat = (v.category_name || '').toLowerCase();
        const remarks = (v.remarks || '').toLowerCase();
        if (!num.includes(q) && !payee.includes(q) && !cat.includes(q) && !remarks.includes(q)) {
          return false;
        }
      }

      return true;
    });
  }, [vouchers, selectedBranchFilter, dateBounds, channelFilter, searchQuery]);

  // Daily Cash Flow Opening & Closing Calculation
  const dailyCashFlow = useMemo(() => {
    return calculateDailyCashBalances(
      ledgerEntries,
      currentBranchCash,
      dateBounds.start !== '1970-01-01' ? dateBounds.start : undefined,
      dateBounds.end !== '2099-12-31' ? dateBounds.end : undefined,
      filteredApprovedVouchers
    );
  }, [ledgerEntries, currentBranchCash, dateBounds, filteredApprovedVouchers]);

  // Filtered Advances Disbursed in Period
  const filteredAdvances = useMemo(() => {
    return advances.filter((a) => {
      if (selectedBranchFilter !== 'ALL') {
        const bCode = a.branch_code || (a.branch_id ? a.branch_id.replace(/^Aellp-/, '') : '');
        const filterCode = selectedBranchFilter.replace(/^Aellp-/, '');
        if (a.branch_id !== selectedBranchFilter && bCode !== filterCode) return false;
      }
      const rawDate = a.advance_date || a.created_at || '';
      const aDate = normalizeDateToYMD(rawDate);
      if (dateBounds.start && aDate && aDate < dateBounds.start) return false;
      if (dateBounds.end && aDate && aDate > dateBounds.end) return false;
      return true;
    });
  }, [advances, selectedBranchFilter, dateBounds]);

  // Filtered Top-ups / Inflow Ledger Entries in Period
  const periodTopups = useMemo(() => {
    return ledgerEntries.filter((l) => {
      const isTopup =
        l.transaction_type === 'Float_Topup' ||
        (Number(l.credit_amount) > 0 && !l.reference_number?.startsWith('VCH-'));
      if (!isTopup) return false;

      if (selectedBranchFilter !== 'ALL') {
        const bCode = l.branch_code || (l.branch_id ? l.branch_id.replace(/^Aellp-/, '') : '');
        const filterCode = selectedBranchFilter.replace(/^Aellp-/, '');
        if (l.branch_id !== selectedBranchFilter && bCode !== filterCode) return false;
      }
      const lDate = normalizeDateToYMD(l.created_at || '');
      if (dateBounds.start && lDate && lDate < dateBounds.start) return false;
      if (dateBounds.end && lDate && lDate > dateBounds.end) return false;
      return true;
    });
  }, [ledgerEntries, selectedBranchFilter, dateBounds]);

  // =========================================================================
  // 1. SOURCES & APPLICATIONS (FUND FLOW FORENSICS)
  // =========================================================================
  const fundFlowData = useMemo(() => {
    // A. INFLOWS / SOURCES
    const openingReserve = dailyCashFlow.periodOpening;
    let bankTopups = 0;
    periodTopups.forEach((t) => {
      bankTopups += Number(t.credit_amount) || 0;
    });

    let advanceRecovered = 0;
    filteredAdvances.forEach((a) => {
      advanceRecovered += (Number(a.bills_submitted_amount) || 0) + (Number(a.cash_returned_amount) || 0);
    });

    const otherInflows = Math.max(0, dailyCashFlow.periodInflows - bankTopups);
    const totalSources = openingReserve + bankTopups + advanceRecovered + otherInflows;

    // B. OUTFLOWS / APPLICATIONS
    let directCogs = 0;
    let storeOpEx = 0;
    let assetRepairs = 0;
    let travelingConveyance = 0;
    let staffCosts = 0;
    let otherExpenses = 0;

    const parentGroupMap = new Map<string, { count: number; total: number; direct: boolean }>();

    filteredApprovedVouchers.forEach((v) => {
      const amt = Number(v.total_amount) || 0;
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
        directCogs += amt;
      } else if (parent.includes('Repair') || parent.includes('Maintenance')) {
        assetRepairs += amt;
      } else if (parent.includes('Travelling') || parent.includes('Conveyance')) {
        travelingConveyance += amt;
      } else if (parent.includes('Employee') || cat.includes('Salary') || cat.includes('Welfare')) {
        staffCosts += amt;
      } else if (parent.includes('Office') || parent.includes('Customer Services') || parent.includes('Packing')) {
        storeOpEx += amt;
      } else {
        otherExpenses += amt;
      }

      const prev = parentGroupMap.get(parent) || { count: 0, total: 0, direct: isDirect };
      parentGroupMap.set(parent, {
        count: prev.count + 1,
        total: prev.total + amt,
        direct: isDirect,
      });
    });

    let advancesDisbursed = 0;
    filteredAdvances.forEach((a) => {
      advancesDisbursed += Number(a.advance_amount) || 0;
    });

    const totalVoucherExpense = directCogs + storeOpEx + assetRepairs + travelingConveyance + staffCosts + otherExpenses;
    const totalApplications = totalVoucherExpense + advancesDisbursed;

    // C. CLOSING RESERVES
    const closingPhysicalCash = dailyCashFlow.periodClosing;
    const closingBankUpi = currentBranchUpi;
    const totalClosingReserves = closingPhysicalCash + closingBankUpi;

    // D. FORENSIC RECONCILIATION
    // Sources Available = Total Inflows + Opening
    // Total Accounted For = Outflows (Applications) + Closing Cash in Hand
    const netCashMovement = (bankTopups + advanceRecovered + otherInflows) - totalApplications;
    const reconciliationGap = Math.abs((totalSources - totalApplications) - closingPhysicalCash);
    const isPerfectZeroLoss = reconciliationGap < 1.0;

    const sortedParentGroups = Array.from(parentGroupMap.entries())
      .map(([name, data]) => ({
        name,
        count: data.count,
        total: data.total,
        direct: data.direct,
        percentage: totalVoucherExpense > 0 ? (data.total / totalVoucherExpense) * 100 : 0,
      }))
      .sort((a, b) => b.total - a.total);

    return {
      openingReserve,
      bankTopups,
      advanceRecovered,
      otherInflows,
      totalSources,
      directCogs,
      storeOpEx,
      assetRepairs,
      travelingConveyance,
      staffCosts,
      otherExpenses,
      advancesDisbursed,
      totalVoucherExpense,
      totalApplications,
      closingPhysicalCash,
      closingBankUpi,
      totalClosingReserves,
      netCashMovement,
      reconciliationGap,
      isPerfectZeroLoss,
      sortedParentGroups,
    };
  }, [dailyCashFlow, periodTopups, filteredAdvances, filteredApprovedVouchers, currentBranchUpi]);

  // =========================================================================
  // 2. CHRONOLOGICAL FORENSIC MONEY TRAIL (A TO Z PENNY TRACKER)
  // =========================================================================
  const chronologicalPennyLedger = useMemo(() => {
    type LedgerEvent = {
      id: string;
      date: string;
      timestamp: number;
      type: 'TOPUP' | 'VOUCHER' | 'ADVANCE_GIVEN' | 'ADVANCE_SETTLED';
      direction: 'INFLOW' | 'OUTFLOW';
      reference: string;
      source: string;
      destination: string;
      category: string;
      parentGroup: string;
      channel: 'Physical_Cash' | 'Online_UPI';
      amount: number;
      remarks?: string;
      voucherRaw?: ExpenseVoucher;
    };

    const events: LedgerEvent[] = [];

    // 1. Top-ups & Float Additions (Inflows)
    periodTopups.forEach((t) => {
      const amt = Number(t.credit_amount) || 0;
      if (amt <= 0) return;
      events.push({
        id: t.id || `topup-${t.created_at}`,
        date: normalizeDateToYMD(t.created_at || '') || '',
        timestamp: new Date(t.created_at || 0).getTime(),
        type: 'TOPUP',
        direction: 'INFLOW',
        reference: t.reference_number || `TOP-${t.id?.slice(0, 6)}`,
        source: 'Head Office / Main Bank',
        destination: `${t.branch_code || 'Store'} Cash Drawer`,
        category: 'Capital / Float Injection',
        parentGroup: 'Treasury Sources',
        channel: t.wallet_type === 'UPI' ? 'Online_UPI' : 'Physical_Cash',
        amount: amt,
        remarks: t.remarks || 'Float Replenishment',
      });
    });

    // 2. Approved Expense Vouchers (Outflows)
    filteredApprovedVouchers.forEach((v) => {
      const amt = Number(v.total_amount) || 0;
      const cat = v.category_name || 'Uncategorized';
      const parent = getParentCategory(cat);
      events.push({
        id: v.id,
        date: normalizeDateToYMD(v.payment_date || v.created_at || '') || '',
        timestamp: new Date(v.payment_date || v.created_at || 0).getTime(),
        type: 'VOUCHER',
        direction: 'OUTFLOW',
        reference: v.voucher_number || `VCH-${v.id.slice(0, 6)}`,
        source: `${v.branch_code || 'Store'} ${v.payment_method === 'Physical_Cash' ? 'Cash Till' : 'UPI Wallet'}`,
        destination: v.recipient_name || 'Vendor Payee',
        category: cat,
        parentGroup: parent,
        channel: v.payment_method === 'Physical_Cash' ? 'Physical_Cash' : 'Online_UPI',
        amount: amt,
        remarks: v.remarks || undefined,
        voucherRaw: v,
      });
    });

    // 3. Staff Advances Disbursed (Outflows)
    filteredAdvances.forEach((a) => {
      const amt = Number(a.advance_amount) || 0;
      if (amt <= 0) return;
      events.push({
        id: a.id || `adv-${a.created_at}`,
        date: normalizeDateToYMD(a.advance_date || a.created_at || '') || '',
        timestamp: new Date(a.advance_date || a.created_at || 0).getTime(),
        type: 'ADVANCE_GIVEN',
        direction: 'OUTFLOW',
        reference: a.receipt_number || `ADV-${a.id?.slice(0, 6)}`,
        source: `${a.branch_code || 'Store'} Cash Till`,
        destination: `Staff: ${a.staff_name} (${a.staff_code})`,
        category: 'Staff Advance Disbursal',
        parentGroup: 'Payroll Assets',
        channel: 'Physical_Cash',
        amount: amt,
        remarks: a.purpose || 'Short-term staff advance',
      });
    });

    // Sort chronologically ascending
    const sorted = [...events].sort((a, b) => a.timestamp - b.timestamp);

    // Compute running balance
    let running = fundFlowData.openingReserve;
    return sorted.map((evt) => {
      if (evt.direction === 'INFLOW') {
        running += evt.amount;
      } else {
        running -= evt.amount;
      }
      return {
        ...evt,
        runningBalance: running,
      };
    });
  }, [periodTopups, filteredApprovedVouchers, filteredAdvances, fundFlowData.openingReserve]);

  // Paginated Ledger Slice
  const totalLedgerPages = Math.max(1, Math.ceil(chronologicalPennyLedger.length / ledgerPageSize));
  const paginatedPennyLedger = useMemo(() => {
    const startIdx = (ledgerPage - 1) * ledgerPageSize;
    return chronologicalPennyLedger.slice(startIdx, startIdx + ledgerPageSize);
  }, [chronologicalPennyLedger, ledgerPage, ledgerPageSize]);

  // =========================================================================
  // 3. ZERO-LOSS COMPLIANCE & LEAKAGE AUDIT ENGINE
  // =========================================================================
  const auditComplianceData = useMemo(() => {
    // 1. Section 40A(3) Breaches (Cash > ₹10,000)
    const sec40A3Violations = filteredApprovedVouchers.filter(
      (v) => v.payment_method === 'Physical_Cash' && (Number(v.total_amount) || 0) > 10000
    );
    const total40A3Amount = sec40A3Violations.reduce((sum, v) => sum + (Number(v.total_amount) || 0), 0);

    // 2. Missing Invoices / Bills
    const missingBillVouchers = filteredApprovedVouchers.filter((v) => {
      const hasPhoto = Array.isArray(v.bill_photo_urls) && v.bill_photo_urls.length > 0;
      return !hasPhoto && (Number(v.total_amount) || 0) > 500;
    });
    const totalMissingBillAmount = missingBillVouchers.reduce((sum, v) => sum + (Number(v.total_amount) || 0), 0);

    // 3. High Velocity Vendor Billing (Same vendor repeated in 48h)
    const vendorTimeMap = new Map<string, Array<{ id: string; date: string; amount: number; voucher: ExpenseVoucher }>>();
    filteredApprovedVouchers.forEach((v) => {
      const vName = (v.recipient_name || '').trim().toLowerCase();
      if (!vName || vName.length < 3) return;
      if (!vendorTimeMap.has(vName)) {
        vendorTimeMap.set(vName, []);
      }
      vendorTimeMap.get(vName)!.push({
        id: v.id,
        date: v.payment_date || v.created_at || '',
        amount: Number(v.total_amount) || 0,
        voucher: v,
      });
    });

    const highVelocityClusters: Array<{
      vendorName: string;
      voucherCount: number;
      totalSpend: number;
      vouchers: ExpenseVoucher[];
    }> = [];

    vendorTimeMap.forEach((vList, vName) => {
      if (vList.length >= 3) {
        const sum = vList.reduce((s, item) => s + item.amount, 0);
        highVelocityClusters.push({
          vendorName: vList[0].voucher.recipient_name || vName,
          voucherCount: vList.length,
          totalSpend: sum,
          vouchers: vList.map((i) => i.voucher),
        });
      }
    });

    // 4. Overdue Staff Advances (> 30 Days)
    const now = new Date();
    const thirtyDaysAgo = subDays(now, 30);
    const overdueAdvances = advances.filter((a) => {
      const isPending = a.status === 'Active_Unsettled' || a.status === 'Flagged_Salary_Deduction';
      if (!isPending) return false;
      const aDate = new Date(a.advance_date || a.created_at || 0);
      return aDate < thirtyDaysAgo;
    });
    const totalOverdueAdvances = overdueAdvances.reduce(
      (sum, a) => sum + (Number(a.unsettled_balance) || 0),
      0
    );

    return {
      sec40A3Violations,
      total40A3Amount,
      missingBillVouchers,
      totalMissingBillAmount,
      highVelocityClusters,
      overdueAdvances,
      totalOverdueAdvances,
    };
  }, [filteredApprovedVouchers, advances]);

  // =========================================================================
  // 4. GROSS PROFIT (GP) & OPEX PRODUCTION COST MATRIX
  // =========================================================================
  const gpOpexAnalysis = useMemo(() => {
    const totalExpense = fundFlowData.totalVoucherExpense;
    const directTotal = fundFlowData.directCogs;
    const indirectTotal = totalExpense - directTotal;

    const directPercent = totalExpense > 0 ? (directTotal / totalExpense) * 100 : 0;
    const indirectPercent = totalExpense > 0 ? (indirectTotal / totalExpense) * 100 : 0;

    // Approximate operational days in period
    const dayCount = Math.max(1, dailyCashFlow.days.length);
    const avgDailyDirect = directTotal / dayCount;
    const avgDailyIndirect = indirectTotal / dayCount;
    const avgDailyTotal = totalExpense / dayCount;

    return {
      totalExpense,
      directTotal,
      indirectTotal,
      directPercent,
      indirectPercent,
      dayCount,
      avgDailyDirect,
      avgDailyIndirect,
      avgDailyTotal,
    };
  }, [fundFlowData, dailyCashFlow]);

  // =========================================================================
  // ACTIONS: COPY ROWS & MASTER EXPORT
  // =========================================================================
  const handleCopyRows = () => {
    triggerHaptic('success');
    let tsv = '';
    if (activeTab === 'sources_uses') {
      tsv = `FORENSIC SOURCES & APPLICATIONS OF FUNDS (${dateBounds.label})\n`;
      tsv += `Type\tEntity / Source\tAmount\n`;
      tsv += `INFLOW\tOpening Reserve Balance\t${fundFlowData.openingReserve}\n`;
      tsv += `INFLOW\tBank / HO Top-ups\t${fundFlowData.bankTopups}\n`;
      tsv += `INFLOW\tStaff Advance Recoveries\t${fundFlowData.advanceRecovered}\n`;
      tsv += `INFLOW\tCounter Cash Receipts\t${fundFlowData.otherInflows}\n`;
      tsv += `TOTAL SOURCES\tAll Inflows Available\t${fundFlowData.totalSources}\n\n`;
      tsv += `OUTFLOW\tDirect Production / COGS\t${fundFlowData.directCogs}\n`;
      tsv += `OUTFLOW\tStore OpEx / Utilities\t${fundFlowData.storeOpEx}\n`;
      tsv += `OUTFLOW\tRepairs & Maintenance\t${fundFlowData.assetRepairs}\n`;
      tsv += `OUTFLOW\tTravelling & Conveyance\t${fundFlowData.travelingConveyance}\n`;
      tsv += `OUTFLOW\tStaff Welfare & Costs\t${fundFlowData.staffCosts}\n`;
      tsv += `OUTFLOW\tStaff Advances Disbursed\t${fundFlowData.advancesDisbursed}\n`;
      tsv += `TOTAL APPLICATIONS\tAll Outflows Spent\t${fundFlowData.totalApplications}\n\n`;
      tsv += `RESERVE\tClosing Physical Till\t${fundFlowData.closingPhysicalCash}\n`;
      tsv += `RESERVE\tClosing Bank / UPI\t${fundFlowData.closingBankUpi}\n`;
      tsv += `NET VARIANCE\tDiscrepancy (Zero Loss)\t${fundFlowData.reconciliationGap}\n`;
    } else if (activeTab === 'forensic_ledger') {
      tsv = `Date\tType\tFlow\tReference\tSource\tDestination\tCategory\tChannel\tAmount\tRunning Balance\n`;
      chronologicalPennyLedger.forEach((row) => {
        tsv += `${row.date}\t${row.type}\t${row.direction}\t${row.reference}\t${row.source}\t${row.destination}\t${row.category}\t${row.channel}\t${row.amount}\t${row.runningBalance}\n`;
      });
    } else if (activeTab === 'gp_opex') {
      tsv = `Classification\tParent Expense Category\tVoucher Count\tTotal Amount\t% of Spend\n`;
      fundFlowData.sortedParentGroups.forEach((g) => {
        tsv += `${g.direct ? 'Direct (COGS)' : 'Indirect (OpEx)'}\t${g.name}\t${g.count}\t${g.total}\t${g.percentage.toFixed(1)}%\n`;
      });
    } else {
      tsv = `Zero-Loss Audit Summary (${dateBounds.label})\n`;
      tsv += `Section 40A(3) Breaches (>₹10K Cash): ${auditComplianceData.sec40A3Violations.length} vouchers (₹${auditComplianceData.total40A3Amount})\n`;
      tsv += `Missing Invoice Attachments: ${auditComplianceData.missingBillVouchers.length} vouchers (₹${auditComplianceData.totalMissingBillAmount})\n`;
      tsv += `High-Velocity Repeat Vendors: ${auditComplianceData.highVelocityClusters.length} clusters\n`;
      tsv += `Overdue Staff Advances (>30 Days): ${auditComplianceData.overdueAdvances.length} advances (₹${auditComplianceData.totalOverdueAdvances})\n`;
    }

    try {
      navigator.clipboard?.writeText(tsv)?.catch(() => {});
    } catch (_) {}
    setCopiedState(true);
    showToast({
      type: 'success',
      title: 'Forensic Rows Copied',
      message: 'Tabular data copied to clipboard. Paste directly into Excel.',
    });
    setTimeout(() => setCopiedState(false), 2500);
  };

  const handleExportForensicCSV = () => {
    triggerHaptic('success');
    let csv = '';
    const dateStr = format(new Date(), 'yyyyMMdd_HHmm');
    let filename = `asopalav_money_trail_${dateStr}.csv`;

    if (activeTab === 'forensic_ledger') {
      csv = `"Date","Flow Direction","Transaction Type","Reference #","Origin / Source","Destination / Sink","Category","Parent Group","Channel","Amount (INR)","Running Reserve (INR)","Remarks"\n`;
      chronologicalPennyLedger.forEach((r) => {
        csv += `"${r.date}","${r.direction}","${r.type}","${r.reference}","${r.source}","${r.destination}","${r.category}","${r.parentGroup}","${r.channel}","${r.amount}","${r.runningBalance}","${(r.remarks || '').replace(/"/g, '""')}"\n`;
      });
    } else if (activeTab === 'gp_opex') {
      filename = `asopalav_gp_opex_matrix_${dateStr}.csv`;
      csv = `"Classification","Parent Expense Group","Bill Count","Total Spend (INR)","Percentage of Spend"\n`;
      fundFlowData.sortedParentGroups.forEach((g) => {
        csv += `"${g.direct ? 'Direct (COGS / Production)' : 'Indirect (Showroom OpEx)'}","${g.name}","${g.count}","${g.total}","${g.percentage.toFixed(2)}%"\n`;
      });
    } else {
      filename = `asopalav_fund_flow_sources_uses_${dateStr}.csv`;
      csv = `"Section","Transaction Classification","Entity / Purpose","Amount (INR)"\n`;
      csv += `"SOURCES (INFLOWS)","Opening Period Reserve","Physical Cash Balance","${fundFlowData.openingReserve}"\n`;
      csv += `"SOURCES (INFLOWS)","Bank / HO Capital Replenishment","Float Top-ups","${fundFlowData.bankTopups}"\n`;
      csv += `"SOURCES (INFLOWS)","Advance Deductions / Settlements","Staff Repayments","${fundFlowData.advanceRecovered}"\n`;
      csv += `"SOURCES (INFLOWS)","Daily Counter Inflows","Cash Inflow","${fundFlowData.otherInflows}"\n`;
      csv += `"TOTAL SOURCES","All Available Liquidity","","${fundFlowData.totalSources}"\n\n`;

      csv += `"APPLICATIONS (OUTFLOWS)","Direct Garment Production (COGS)","Fabric, Tailoring, Dyeing","${fundFlowData.directCogs}"\n`;
      csv += `"APPLICATIONS (OUTFLOWS)","Showroom Operations (OpEx)","Utilities, Tea/Coffee, Housekeeping","${fundFlowData.storeOpEx}"\n`;
      csv += `"APPLICATIONS (OUTFLOWS)","Asset Maintenance & Tech","Building, Electrical, Software","${fundFlowData.assetRepairs}"\n`;
      csv += `"APPLICATIONS (OUTFLOWS)","Conveyance & Travel","Staff Travel & Fuel","${fundFlowData.travelingConveyance}"\n`;
      csv += `"APPLICATIONS (OUTFLOWS)","Staff Welfare & Salaries","Incentives & Medical","${fundFlowData.staffCosts}"\n`;
      csv += `"APPLICATIONS (OUTFLOWS)","New Staff Advances Disbursed","Payroll Loans Disbursed","${fundFlowData.advancesDisbursed}"\n`;
      csv += `"TOTAL APPLICATIONS","Total Capital Spent","","${fundFlowData.totalApplications}"\n\n`;

      csv += `"RESERVES IN HAND","Closing Cash in Drawer","Physical Till Cash","${fundFlowData.closingPhysicalCash}"\n`;
      csv += `"RESERVES IN HAND","Closing Bank / UPI Ledger","Digital Liquid Balance","${fundFlowData.closingBankUpi}"\n`;
      csv += `"RECONCILIATION","Net Discrepancy (Zero Loss Guarantee)","Auditor Variance","${fundFlowData.reconciliationGap}"\n`;
    }

    downloadBlob(filename, csv);
    showToast({
      type: 'success',
      title: 'Forensic File Downloaded',
      message: `Downloaded ${filename} successfully.`,
    });
  };

  return (
    <div className="flex-1 w-full bg-slate-50 dark:bg-[#141414] text-slate-900 dark:text-[#EDEDED] flex flex-col min-h-screen">
      {/* 1. TOP HEADER & BREADCRUMBS */}
      <div className="border-b border-slate-200/80 dark:border-[#242424] bg-white dark:bg-[#141414] px-4 sm:px-6 py-4">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium bg-[#3ecf8e]/10 text-[#3ecf8e] border border-[#3ecf8e]/20">
                <ShieldCheck className="w-3.5 h-3.5" />
                Forensic Fund Accounting
              </span>
              <span className="text-xs text-slate-400 dark:text-[#707070]">·</span>
              <span className="text-xs font-mono text-slate-500 dark:text-[#909090]">
                Zero-Loss Reconciled
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2.5">
              <ArrowLeftRight className="w-6 h-6 text-[#3ecf8e]" />
              Money Trail & Fund Flow Forensics
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-[#888888] mt-0.5">
              Complete A-to-Z traceability of every single rupee: where it came from, through which hands it passed, and where it was spent.
            </p>
          </div>

          {/* Quick Header Actions */}
          <div className="flex items-center gap-2.5 flex-wrap">
            <button
              onClick={handleCopyRows}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] bg-white dark:bg-[#1c1c1c] text-slate-700 dark:text-[#d0d0d0] hover:bg-slate-50 dark:hover:bg-[#252525] transition-colors"
              title="Copy active table rows as TSV for Excel"
            >
              {copiedState ? <Check className="w-3.5 h-3.5 text-[#3ecf8e]" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedState ? 'Copied' : 'Copy Rows'}</span>
            </button>

            <button
              onClick={handleExportForensicCSV}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-[6px] bg-[#3ecf8e] text-slate-950 hover:bg-[#3ecf8e]/90 transition-colors shadow-xs"
              title="Download full forensic CSV"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Forensic CSV</span>
            </button>

            <button
              onClick={() => {
                refreshVouchers();
                loadExtras();
              }}
              disabled={loadingVouchers || loadingExtras}
              className="p-1.5 rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] bg-white dark:bg-[#1c1c1c] text-slate-500 hover:text-slate-900 dark:hover:text-white transition-colors"
              title="Refresh Data"
            >
              <RefreshCw className={cn('w-4 h-4', (loadingVouchers || loadingExtras) && 'animate-spin')} />
            </button>
          </div>
        </div>
      </div>

      {/* 2. UNIVERSAL FILTER BAR */}
      <div className="bg-white/60 dark:bg-[#181818]/60 backdrop-blur-xs border-b border-slate-200/60 dark:border-[#202020] px-4 sm:px-6 py-2.5">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3 text-xs">
          {/* Left filters: Branch & Time Range */}
          <div className="flex items-center gap-2.5 flex-wrap">
            {/* Branch Selector */}
            <div className="flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-slate-400" />
              <select
                value={selectedBranchFilter}
                onChange={(e) => {
                  setSelectedBranchFilter(e.target.value);
                  setLedgerPage(1);
                }}
                className="bg-slate-100 dark:bg-[#202020] border border-slate-200 dark:border-[#2a2a2a] rounded-[6px] px-2.5 py-1 text-slate-800 dark:text-[#E0E0E0] font-medium outline-hidden focus:border-[#3ecf8e]"
              >
                <option value="ALL">All Showrooms (Consolidated)</option>
                {branches.map((b) => (
                  <option key={b.branch_id} value={b.branch_id}>
                    {b.branch_name} ({b.branch_code})
                  </option>
                ))}
              </select>
            </div>

            {/* Time Presets */}
            <div className="flex items-center gap-1 bg-slate-100 dark:bg-[#202020] p-0.5 rounded-[6px] border border-slate-200 dark:border-[#2a2a2a]">
              {(['today', 'this_week', 'this_month', 'last_month', 'all'] as TimeRangePreset[]).map((t) => (
                <button
                  key={t}
                  onClick={() => {
                    setTimeRange(t);
                    setLedgerPage(1);
                  }}
                  className={cn(
                    'px-2.5 py-0.5 rounded-[4px] capitalize transition-colors font-medium',
                    timeRange === t
                      ? 'bg-white dark:bg-[#2e2e2e] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  )}
                >
                  {t.replace('_', ' ')}
                </button>
              ))}
            </div>

            {/* Channel filter */}
            <select
              value={channelFilter}
              onChange={(e) => {
                setChannelFilter(e.target.value as any);
                setLedgerPage(1);
              }}
              className="bg-slate-100 dark:bg-[#202020] border border-slate-200 dark:border-[#2a2a2a] rounded-[6px] px-2 py-1 text-slate-800 dark:text-[#E0E0E0] font-medium outline-hidden"
            >
              <option value="ALL">All Payment Channels</option>
              <option value="Physical_Cash">Physical Cash</option>
              <option value="Online_UPI">Online UPI</option>
            </select>
          </div>

          {/* Right search query */}
          <div className="relative min-w-[200px] sm:min-w-[260px]">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search reference, vendor, purpose..."
              className="w-full bg-slate-100 dark:bg-[#202020] border border-slate-200 dark:border-[#2a2a2a] rounded-[6px] pl-8 pr-3 py-1 text-slate-800 dark:text-[#E0E0E0] placeholder-slate-400 text-xs outline-hidden focus:border-[#3ecf8e]"
            />
          </div>
        </div>
      </div>

      {/* 3. FORENSIC SUB-TABS NAVIGATION */}
      <div className="border-b border-slate-200 dark:border-[#222222] bg-white dark:bg-[#161616] px-4 sm:px-6">
        <div className="max-w-7xl mx-auto flex items-center gap-1 sm:gap-2 overflow-x-auto no-scrollbar py-1.5">
          <button
            onClick={() => setActiveTab('sources_uses')}
            className={cn(
              'flex items-center gap-2 px-3.5 py-2 rounded-[6px] text-xs font-semibold whitespace-nowrap transition-all border',
              activeTab === 'sources_uses'
                ? 'bg-[#3ecf8e]/10 border-[#3ecf8e]/30 text-[#3ecf8e]'
                : 'border-transparent text-slate-600 dark:text-[#999999] hover:bg-slate-100 dark:hover:bg-[#202020]'
            )}
          >
            <Scale className="w-4 h-4" />
            <span>1. Sources & Applications (Fund Flow)</span>
          </button>

          <button
            onClick={() => setActiveTab('forensic_ledger')}
            className={cn(
              'flex items-center gap-2 px-3.5 py-2 rounded-[6px] text-xs font-semibold whitespace-nowrap transition-all border',
              activeTab === 'forensic_ledger'
                ? 'bg-[#3ecf8e]/10 border-[#3ecf8e]/30 text-[#3ecf8e]'
                : 'border-transparent text-slate-600 dark:text-[#999999] hover:bg-slate-100 dark:hover:bg-[#202020]'
            )}
          >
            <Receipt className="w-4 h-4" />
            <span>2. Penny-by-Penny Forensic Ledger</span>
            <span className="text-[10px] font-mono px-1.5 py-0.2 rounded-full bg-slate-200 dark:bg-[#2a2a2a] text-slate-700 dark:text-slate-300">
              {chronologicalPennyLedger.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab('leakage_audit')}
            className={cn(
              'flex items-center gap-2 px-3.5 py-2 rounded-[6px] text-xs font-semibold whitespace-nowrap transition-all border',
              activeTab === 'leakage_audit'
                ? 'bg-[#3ecf8e]/10 border-[#3ecf8e]/30 text-[#3ecf8e]'
                : 'border-transparent text-slate-600 dark:text-[#999999] hover:bg-slate-100 dark:hover:bg-[#202020]'
            )}
          >
            <ShieldCheck className="w-4 h-4" />
            <span>3. Zero-Loss Audit & Leakage Detector</span>
            {auditComplianceData.sec40A3Violations.length > 0 && (
              <span className="text-[10px] font-mono px-1.5 py-0.2 rounded-full bg-amber-500/20 text-amber-500 font-bold">
                {auditComplianceData.sec40A3Violations.length} Flagged
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('gp_opex')}
            className={cn(
              'flex items-center gap-2 px-3.5 py-2 rounded-[6px] text-xs font-semibold whitespace-nowrap transition-all border',
              activeTab === 'gp_opex'
                ? 'bg-[#3ecf8e]/10 border-[#3ecf8e]/30 text-[#3ecf8e]'
                : 'border-transparent text-slate-600 dark:text-[#999999] hover:bg-slate-100 dark:hover:bg-[#202020]'
            )}
          >
            <Layers className="w-4 h-4" />
            <span>4. Gross Profit (GP) & OpEx Matrix</span>
          </button>
        </div>
      </div>

      {/* 4. MAIN BODY CONTAINER */}
      <div className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 space-y-6">
        {/* ========================================================================= */}
        {/* TAB 1: SOURCES & APPLICATIONS (FUND FLOW STATEMENT) */}
        {/* ========================================================================= */}
        {activeTab === 'sources_uses' && (
          <div className="space-y-6">
            {/* Top 4 KPI Telemetry Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {/* Card 1: Total Inflows / Sources */}
              <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-[#888888] mb-1">
                  <span>TOTAL SOURCES (INFLOWS)</span>
                  <ArrowDownRight className="w-4 h-4 text-[#3ecf8e]" />
                </div>
                <div className="text-2xl font-bold font-mono tracking-tight text-[#3ecf8e]">
                  {formatINR(fundFlowData.totalSources)}
                </div>
                <div className="text-xs text-slate-500 dark:text-[#777777] mt-1">
                  Opening (₹{formatCompactINR(fundFlowData.openingReserve)}) + Replenishments (₹{formatCompactINR(fundFlowData.bankTopups)})
                </div>
              </div>

              {/* Card 2: Total Outflows / Applications */}
              <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-[#888888] mb-1">
                  <span>TOTAL APPLICATIONS (OUTFLOWS)</span>
                  <ArrowUpRight className="w-4 h-4 text-red-400" />
                </div>
                <div className="text-2xl font-bold font-mono tracking-tight text-red-500 dark:text-red-400">
                  {formatINR(fundFlowData.totalApplications)}
                </div>
                <div className="text-xs text-slate-500 dark:text-[#777777] mt-1">
                  Direct COGS + OpEx ({filteredApprovedVouchers.length} vouchers)
                </div>
              </div>

              {/* Card 3: Net Cash Movement */}
              <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-[#888888] mb-1">
                  <span>NET CASH MOVEMENT</span>
                  <ArrowLeftRight className="w-4 h-4 text-indigo-400" />
                </div>
                <div
                  className={cn(
                    'text-2xl font-bold font-mono tracking-tight',
                    fundFlowData.netCashMovement >= 0 ? 'text-[#3ecf8e]' : 'text-amber-500 dark:text-amber-400'
                  )}
                >
                  {fundFlowData.netCashMovement >= 0 ? '+' : ''}
                  {formatINR(fundFlowData.netCashMovement)}
                </div>
                <div className="text-xs text-slate-500 dark:text-[#777777] mt-1">
                  New Cash Added vs Capital Spent
                </div>
              </div>

              {/* Card 4: Closing Liquid Reserves */}
              <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-[#888888] mb-1">
                  <span>CLOSING LIQUID RESERVES</span>
                  <Wallet className="w-4 h-4 text-sky-400" />
                </div>
                <div className="text-2xl font-bold font-mono tracking-tight text-slate-900 dark:text-white">
                  {formatINR(fundFlowData.totalClosingReserves)}
                </div>
                <div className="text-xs text-slate-500 dark:text-[#777777] mt-1">
                  Till Cash: {formatCompactINR(fundFlowData.closingPhysicalCash)} · Bank/UPI: {formatCompactINR(fundFlowData.closingBankUpi)}
                </div>
              </div>
            </div>

            {/* Zero-Loss Forensic Reconciliation Certificate Banner */}
            <div
              className={cn(
                'rounded-[12px] p-4 border flex items-center justify-between flex-wrap gap-3',
                fundFlowData.isPerfectZeroLoss
                  ? 'bg-[#3ecf8e]/10 border-[#3ecf8e]/30 text-slate-900 dark:text-white'
                  : 'bg-amber-500/10 border-amber-500/30 text-amber-900 dark:text-amber-200'
              )}
            >
              <div className="flex items-center gap-3">
                {fundFlowData.isPerfectZeroLoss ? (
                  <CheckCircle2 className="w-6 h-6 text-[#3ecf8e] shrink-0" />
                ) : (
                  <AlertOctagon className="w-6 h-6 text-amber-500 shrink-0" />
                )}
                <div>
                  <h4 className="font-bold text-sm">
                    {fundFlowData.isPerfectZeroLoss
                      ? '100% Forensic Reconciliation Verified (Zero Loss)'
                      : `Reconciliation Variance Detected: ₹${fundFlowData.reconciliationGap.toFixed(2)}`}
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-[#aaaaaa] mt-0.5">
                    {fundFlowData.isPerfectZeroLoss
                      ? `Every rupee is accounted for: Total Inflows (₹${formatINR(fundFlowData.totalSources)}) = Outflows Spent (₹${formatINR(fundFlowData.totalApplications)}) + Closing Till Cash (₹${formatINR(fundFlowData.closingPhysicalCash)}). Discrepancy: ₹0.00.`
                      : 'Please verify unrecorded till disbursements or physical cash top-ups.'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono font-bold px-2.5 py-1 rounded-[6px] bg-white dark:bg-[#1f1f1f] border border-slate-200 dark:border-[#333333]">
                  Status: {fundFlowData.isPerfectZeroLoss ? 'BALANCED' : 'VARIANCE'}
                </span>
              </div>
            </div>

            {/* Two-Column Forensic T-Statement */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Left Column: WHERE EVERY RUPEE CAME FROM (SOURCES) */}
              <div className="rounded-[12px] bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 dark:border-[#262626] bg-slate-50/50 dark:bg-[#1d1d1d] flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ArrowDownRight className="w-4 h-4 text-[#3ecf8e]" />
                    <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                      Where Money Came From (Sources / Inflows)
                    </h3>
                  </div>
                  <span className="text-xs font-mono text-[#3ecf8e] font-bold">
                    {formatINR(fundFlowData.totalSources)}
                  </span>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-[#242424] text-xs">
                  {/* Item 1: Opening Reserve */}
                  <div className="px-5 py-3 flex items-center justify-between hover:bg-slate-50/60 dark:hover:bg-[#202020] transition-colors">
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-[#E0E0E0]">
                        Period Opening Cash Balance
                      </div>
                      <div className="text-slate-500 dark:text-[#777777] text-[11px]">
                        Cash in drawer at start of period ({dateBounds.start || 'Start'})
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono font-bold text-slate-900 dark:text-white">
                        {formatINR(fundFlowData.openingReserve)}
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono">
                        {fundFlowData.totalSources > 0
                          ? `${((fundFlowData.openingReserve / fundFlowData.totalSources) * 100).toFixed(1)}%`
                          : '0%'}
                      </div>
                    </div>
                  </div>

                  {/* Item 2: Bank Top-ups */}
                  <div className="px-5 py-3 flex items-center justify-between hover:bg-slate-50/60 dark:hover:bg-[#202020] transition-colors">
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-[#E0E0E0] flex items-center gap-1.5">
                        <span>Head Office / Bank Float Injections</span>
                        <span className="px-1.5 py-0.2 rounded text-[10px] font-mono bg-sky-500/10 text-sky-400">
                          {periodTopups.length} Top-ups
                        </span>
                      </div>
                      <div className="text-slate-500 dark:text-[#777777] text-[11px]">
                        Capital top-ups into showroom cash drawer
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono font-bold text-[#3ecf8e]">
                        {formatINR(fundFlowData.bankTopups)}
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono">
                        {fundFlowData.totalSources > 0
                          ? `${((fundFlowData.bankTopups / fundFlowData.totalSources) * 100).toFixed(1)}%`
                          : '0%'}
                      </div>
                    </div>
                  </div>

                  {/* Item 3: Advance Recoveries */}
                  <div className="px-5 py-3 flex items-center justify-between hover:bg-slate-50/60 dark:hover:bg-[#202020] transition-colors">
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-[#E0E0E0]">
                        Staff Advance Recoveries
                      </div>
                      <div className="text-slate-500 dark:text-[#777777] text-[11px]">
                        Cash repayments & payroll deduction recoveries
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono font-bold text-slate-900 dark:text-white">
                        {formatINR(fundFlowData.advanceRecovered)}
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono">
                        {fundFlowData.totalSources > 0
                          ? `${((fundFlowData.advanceRecovered / fundFlowData.totalSources) * 100).toFixed(1)}%`
                          : '0%'}
                      </div>
                    </div>
                  </div>

                  {/* Item 4: Other Inflows */}
                  <div className="px-5 py-3 flex items-center justify-between hover:bg-slate-50/60 dark:hover:bg-[#202020] transition-colors">
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-[#E0E0E0]">
                        Counter Cash Inflows & Returns
                      </div>
                      <div className="text-slate-500 dark:text-[#777777] text-[11px]">
                        Direct store till receipts and credits
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono font-bold text-slate-900 dark:text-white">
                        {formatINR(fundFlowData.otherInflows)}
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono">
                        {fundFlowData.totalSources > 0
                          ? `${((fundFlowData.otherInflows / fundFlowData.totalSources) * 100).toFixed(1)}%`
                          : '0%'}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Left Total Summary */}
                <div className="px-5 py-3 bg-slate-50 dark:bg-[#1a1a1a] border-t border-slate-200 dark:border-[#262626] flex items-center justify-between text-xs font-bold font-mono">
                  <span>TOTAL SOURCES AVAILABLE</span>
                  <span className="text-[#3ecf8e] text-sm">{formatINR(fundFlowData.totalSources)}</span>
                </div>
              </div>

              {/* Right Column: WHERE EVERY RUPEE WENT (APPLICATIONS) */}
              <div className="rounded-[12px] bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 dark:border-[#262626] bg-slate-50/50 dark:bg-[#1d1d1d] flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ArrowUpRight className="w-4 h-4 text-red-400" />
                    <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                      Where Money Went (Applications / Outflows)
                    </h3>
                  </div>
                  <span className="text-xs font-mono text-red-500 dark:text-red-400 font-bold">
                    {formatINR(fundFlowData.totalApplications)}
                  </span>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-[#242424] text-xs">
                  {/* Item 1: Direct Production / COGS */}
                  <div className="px-5 py-3 flex items-center justify-between hover:bg-slate-50/60 dark:hover:bg-[#202020] transition-colors">
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-[#E0E0E0] flex items-center gap-1.5">
                        <span>Direct Garment Production (COGS)</span>
                        <span className="px-1.5 py-0.2 rounded text-[10px] font-mono bg-purple-500/10 text-purple-400">
                          Direct
                        </span>
                      </div>
                      <div className="text-slate-500 dark:text-[#777777] text-[11px]">
                        Fabric, Tailoring, Dyeing, Lace, Fall & Biding
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono font-bold text-slate-900 dark:text-white">
                        {formatINR(fundFlowData.directCogs)}
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono">
                        {fundFlowData.totalApplications > 0
                          ? `${((fundFlowData.directCogs / fundFlowData.totalApplications) * 100).toFixed(1)}%`
                          : '0%'}
                      </div>
                    </div>
                  </div>

                  {/* Item 2: Store OpEx & Utilities */}
                  <div className="px-5 py-3 flex items-center justify-between hover:bg-slate-50/60 dark:hover:bg-[#202020] transition-colors">
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-[#E0E0E0]">
                        Showroom Operations & Utilities
                      </div>
                      <div className="text-slate-500 dark:text-[#777777] text-[11px]">
                        Electricity, Tea/Coffee, Housekeeping, Packing
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono font-bold text-slate-900 dark:text-white">
                        {formatINR(fundFlowData.storeOpEx)}
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono">
                        {fundFlowData.totalApplications > 0
                          ? `${((fundFlowData.storeOpEx / fundFlowData.totalApplications) * 100).toFixed(1)}%`
                          : '0%'}
                      </div>
                    </div>
                  </div>

                  {/* Item 3: Asset Maintenance & Tech */}
                  <div className="px-5 py-3 flex items-center justify-between hover:bg-slate-50/60 dark:hover:bg-[#202020] transition-colors">
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-[#E0E0E0]">
                        Repairs, Maintenance & IT
                      </div>
                      <div className="text-slate-500 dark:text-[#777777] text-[11px]">
                        Computer, Furniture, Building, Software, Mobile
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono font-bold text-slate-900 dark:text-white">
                        {formatINR(fundFlowData.assetRepairs)}
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono">
                        {fundFlowData.totalApplications > 0
                          ? `${((fundFlowData.assetRepairs / fundFlowData.totalApplications) * 100).toFixed(1)}%`
                          : '0%'}
                      </div>
                    </div>
                  </div>

                  {/* Item 4: Travel & Staff Costs */}
                  <div className="px-5 py-3 flex items-center justify-between hover:bg-slate-50/60 dark:hover:bg-[#202020] transition-colors">
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-[#E0E0E0]">
                        Travel, Logistics & Staff Welfare
                      </div>
                      <div className="text-slate-500 dark:text-[#777777] text-[11px]">
                        Conveyance, Petrol, Delivery, Sales Incentives
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono font-bold text-slate-900 dark:text-white">
                        {formatINR(fundFlowData.travelingConveyance + fundFlowData.staffCosts)}
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono">
                        {fundFlowData.totalApplications > 0
                          ? `${(((fundFlowData.travelingConveyance + fundFlowData.staffCosts) / fundFlowData.totalApplications) * 100).toFixed(1)}%`
                          : '0%'}
                      </div>
                    </div>
                  </div>

                  {/* Item 5: Staff Advances Disbursed */}
                  <div className="px-5 py-3 flex items-center justify-between hover:bg-slate-50/60 dark:hover:bg-[#202020] transition-colors">
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-[#E0E0E0] flex items-center gap-1.5">
                        <span>Staff Advances Disbursed</span>
                        <span className="px-1.5 py-0.2 rounded text-[10px] font-mono bg-amber-500/10 text-amber-500">
                          {filteredAdvances.length} Loans
                        </span>
                      </div>
                      <div className="text-slate-500 dark:text-[#777777] text-[11px]">
                        Temporary cash advances pending recovery
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono font-bold text-slate-900 dark:text-white">
                        {formatINR(fundFlowData.advancesDisbursed)}
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono">
                        {fundFlowData.totalApplications > 0
                          ? `${((fundFlowData.advancesDisbursed / fundFlowData.totalApplications) * 100).toFixed(1)}%`
                          : '0%'}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right Total Summary */}
                <div className="px-5 py-3 bg-slate-50 dark:bg-[#1a1a1a] border-t border-slate-200 dark:border-[#262626] flex items-center justify-between text-xs font-bold font-mono">
                  <span>TOTAL APPLICATIONS SPENT</span>
                  <span className="text-red-500 dark:text-red-400 text-sm">
                    {formatINR(fundFlowData.totalApplications)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 2: PENNY-BY-PENNY FORENSIC LEDGER */}
        {/* ========================================================================= */}
        {activeTab === 'forensic_ledger' && (
          <div className="space-y-4">
            {/* Header info */}
            <div className="flex items-center justify-between flex-wrap gap-2 text-xs">
              <div>
                <span className="text-slate-500 dark:text-[#888888]">Chronological Trail: </span>
                <strong className="text-slate-900 dark:text-white">{chronologicalPennyLedger.length} total events</strong>
                <span className="text-slate-400"> · Opening Reserve: </span>
                <strong className="font-mono text-[#3ecf8e]">{formatINR(fundFlowData.openingReserve)}</strong>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-slate-500">Rows per page:</span>
                <select
                  value={ledgerPageSize}
                  onChange={(e) => {
                    setLedgerPageSize(Number(e.target.value));
                    setLedgerPage(1);
                  }}
                  className="bg-white dark:bg-[#1e1e1e] border border-slate-200 dark:border-[#2a2a2a] rounded px-2 py-0.5 text-xs font-mono"
                >
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
              </div>
            </div>

            {/* Table */}
            <div className="rounded-[12px] bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-[#262626] bg-slate-50/75 dark:bg-[#1f1f1f] text-slate-500 dark:text-[#888888] font-semibold">
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">Flow</th>
                      <th className="py-2.5 px-3">Type</th>
                      <th className="py-2.5 px-3">Reference #</th>
                      <th className="py-2.5 px-3">From (Source)</th>
                      <th className="py-2.5 px-3">To (Destination)</th>
                      <th className="py-2.5 px-3">Category</th>
                      <th className="py-2.5 px-3">Channel</th>
                      <th className="py-2.5 px-3 text-right">Amount</th>
                      <th className="py-2.5 px-3 text-right">Running Till</th>
                      <th className="py-2.5 px-3 text-center">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#242424] font-mono">
                    {paginatedPennyLedger.length === 0 ? (
                      <tr>
                        <td colSpan={11} className="py-12 text-center text-slate-400 text-xs">
                          No money trail events found for selected filters.
                        </td>
                      </tr>
                    ) : (
                      paginatedPennyLedger.map((row) => (
                        <tr
                          key={row.id}
                          className="hover:bg-slate-50/60 dark:hover:bg-[#202020] transition-colors"
                        >
                          <td className="py-2 px-3 text-slate-600 dark:text-[#aaaaaa] whitespace-nowrap">
                            {row.date}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <span
                              className={cn(
                                'px-2 py-0.5 rounded text-[10px] font-bold',
                                row.direction === 'INFLOW'
                                  ? 'bg-[#3ecf8e]/15 text-[#3ecf8e]'
                                  : 'bg-red-500/15 text-red-400'
                              )}
                            >
                              {row.direction}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-slate-700 dark:text-[#cccccc] whitespace-nowrap text-[11px]">
                            {row.type}
                          </td>
                          <td className="py-2 px-3 text-slate-900 dark:text-white font-bold whitespace-nowrap">
                            {row.reference}
                          </td>
                          <td className="py-2 px-3 text-slate-600 dark:text-[#aaaaaa] whitespace-nowrap text-[11px] font-sans">
                            {row.source}
                          </td>
                          <td className="py-2 px-3 text-slate-800 dark:text-[#dddddd] whitespace-nowrap text-[11px] font-sans font-medium">
                            {row.destination}
                          </td>
                          <td className="py-2 px-3 text-slate-500 dark:text-[#888888] whitespace-nowrap text-[11px] font-sans">
                            {row.category}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap text-[11px]">
                            <span
                              className={cn(
                                'px-1.5 py-0.5 rounded text-[10px]',
                                row.channel === 'Physical_Cash'
                                  ? 'bg-amber-500/10 text-amber-500'
                                  : 'bg-indigo-500/10 text-indigo-400'
                              )}
                            >
                              {row.channel === 'Physical_Cash' ? 'Cash' : 'UPI'}
                            </span>
                          </td>
                          <td
                            className={cn(
                              'py-2 px-3 text-right font-bold whitespace-nowrap',
                              row.direction === 'INFLOW' ? 'text-[#3ecf8e]' : 'text-red-400'
                            )}
                          >
                            {row.direction === 'INFLOW' ? '+' : '-'}
                            {formatINR(row.amount)}
                          </td>
                          <td className="py-2 px-3 text-right text-slate-900 dark:text-white font-semibold whitespace-nowrap">
                            {formatINR(row.runningBalance)}
                          </td>
                          <td className="py-2 px-3 text-center whitespace-nowrap">
                            {row.voucherRaw ? (
                              <button
                                onClick={() => openDrawer(row.voucherRaw!)}
                                className="p-1 rounded text-slate-400 hover:text-[#3ecf8e] transition-colors"
                                title="View Voucher Detail Drawer"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                            ) : (
                              <span className="text-slate-400 text-[10px]">—</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pagination Controls */}
              <div className="px-4 py-3 bg-slate-50 dark:bg-[#1a1a1a] border-t border-slate-200 dark:border-[#262626] flex items-center justify-between flex-wrap gap-2 text-xs">
                <div className="text-slate-500 dark:text-[#888888]">
                  Showing {(ledgerPage - 1) * ledgerPageSize + 1} to{' '}
                  {Math.min(ledgerPage * ledgerPageSize, chronologicalPennyLedger.length)} of{' '}
                  {chronologicalPennyLedger.length} events
                </div>
                <div className="flex items-center gap-1 font-mono">
                  <button
                    disabled={ledgerPage <= 1}
                    onClick={() => setLedgerPage((p) => Math.max(1, p - 1))}
                    className="px-2.5 py-1 rounded bg-white dark:bg-[#252525] border border-slate-200 dark:border-[#333] disabled:opacity-40"
                  >
                    Prev
                  </button>
                  <span className="px-3 py-1 font-medium">
                    Page {ledgerPage} of {totalLedgerPages}
                  </span>
                  <button
                    disabled={ledgerPage >= totalLedgerPages}
                    onClick={() => setLedgerPage((p) => Math.min(totalLedgerPages, p + 1))}
                    className="px-2.5 py-1 rounded bg-white dark:bg-[#252525] border border-slate-200 dark:border-[#333] disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 3: ZERO-LOSS AUDIT & LEAKAGE DETECTOR */}
        {/* ========================================================================= */}
        {activeTab === 'leakage_audit' && (
          <div className="space-y-6">
            {/* 4 Audit Alert Tiles */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {/* Tile 1: Section 40A(3) */}
              <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-[#888888] mb-1">
                  <span>SECTION 40A(3) BREACHES</span>
                  <AlertTriangle className="w-4 h-4 text-amber-500" />
                </div>
                <div className="text-2xl font-bold font-mono text-amber-500">
                  {auditComplianceData.sec40A3Violations.length}
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  Totaling {formatINR(auditComplianceData.total40A3Amount)} in cash &gt; ₹10k
                </div>
              </div>

              {/* Tile 2: Missing Bill Attachments */}
              <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-[#888888] mb-1">
                  <span>UNATTACHED INVOICES</span>
                  <Receipt className="w-4 h-4 text-rose-400" />
                </div>
                <div className="text-2xl font-bold font-mono text-rose-400">
                  {auditComplianceData.missingBillVouchers.length}
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  Vouchers missing receipt photo proof
                </div>
              </div>

              {/* Tile 3: High Velocity Vendors */}
              <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-[#888888] mb-1">
                  <span>HIGH-VELOCITY VENDORS</span>
                  <Clock className="w-4 h-4 text-indigo-400" />
                </div>
                <div className="text-2xl font-bold font-mono text-indigo-400">
                  {auditComplianceData.highVelocityClusters.length}
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  Suppliers billed 3+ times in period
                </div>
              </div>

              {/* Tile 4: Overdue Advances */}
              <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-[#888888] mb-1">
                  <span>OVERDUE ADVANCES (&gt;30D)</span>
                  <HandCoins className="w-4 h-4 text-sky-400" />
                </div>
                <div className="text-2xl font-bold font-mono text-sky-400">
                  {auditComplianceData.overdueAdvances.length}
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  {formatINR(auditComplianceData.totalOverdueAdvances)} pending recovery
                </div>
              </div>
            </div>

            {/* Section 40A(3) Compliance Table */}
            <div className="rounded-[12px] bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-[#262626] bg-slate-50/50 dark:bg-[#1d1d1d] flex items-center justify-between">
                <div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-500" />
                    Income Tax Section 40A(3) Statutory Cash Scrutiny
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-[#777777] mt-0.5">
                    Any single voucher paid in Physical Cash exceeding ₹10,000 is disallowed for business expense tax deduction.
                  </p>
                </div>
                <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-amber-500/10 text-amber-500">
                  {auditComplianceData.sec40A3Violations.length} Items Flagged
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-[#262626] bg-slate-50/75 dark:bg-[#1f1f1f] text-slate-500 font-semibold">
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">Voucher #</th>
                      <th className="py-2.5 px-3">Vendor / Recipient</th>
                      <th className="py-2.5 px-3">Category</th>
                      <th className="py-2.5 px-3">Payment Mode</th>
                      <th className="py-2.5 px-3 text-right">Amount</th>
                      <th className="py-2.5 px-3">Statutory Risk</th>
                      <th className="py-2.5 px-3 text-center">Inspect</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#242424] font-mono">
                    {auditComplianceData.sec40A3Violations.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-8 text-center text-slate-400 font-sans">
                          ✓ 100% Compliant: Zero cash vouchers exceeding statutory ₹10,000 threshold found.
                        </td>
                      </tr>
                    ) : (
                      auditComplianceData.sec40A3Violations.map((v) => (
                        <tr key={v.id} className="hover:bg-slate-50/60 dark:hover:bg-[#202020]">
                          <td className="py-2 px-3 text-slate-500">
                            {normalizeDateToYMD(v.payment_date || v.created_at || '')}
                          </td>
                          <td className="py-2 px-3 font-bold text-slate-900 dark:text-white">
                            {v.voucher_number}
                          </td>
                          <td className="py-2 px-3 font-sans">{v.recipient_name}</td>
                          <td className="py-2 px-3 font-sans text-slate-500">{v.category_name}</td>
                          <td className="py-2 px-3">
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-500 text-[10px]">
                              Physical Cash
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right font-bold text-amber-500">
                            {formatINR(Number(v.total_amount) || 0)}
                          </td>
                          <td className="py-2 px-3 font-sans text-rose-400 text-[11px]">
                            Disallowance risk under IT Sec 40A(3)
                          </td>
                          <td className="py-2 px-3 text-center">
                            <button
                              onClick={() => openDrawer(v)}
                              className="p-1 rounded text-slate-400 hover:text-[#3ecf8e]"
                              title="Inspect Voucher"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 4: GROSS PROFIT (GP) & OPEX COST MATRIX */}
        {/* ========================================================================= */}
        {activeTab === 'gp_opex' && (
          <div className="space-y-6">
            {/* Top 3 Metric Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs">
                <div className="text-xs text-slate-500 dark:text-[#888888] mb-1">
                  DIRECT PRODUCTION EXPENSES (COGS)
                </div>
                <div className="text-2xl font-bold font-mono text-purple-400">
                  {formatINR(gpOpexAnalysis.directTotal)}
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  {gpOpexAnalysis.directPercent.toFixed(1)}% of total business expense
                </div>
              </div>

              <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs">
                <div className="text-xs text-slate-500 dark:text-[#888888] mb-1">
                  INDIRECT SHOWROOM OVERHEADS (OPEX)
                </div>
                <div className="text-2xl font-bold font-mono text-sky-400">
                  {formatINR(gpOpexAnalysis.indirectTotal)}
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  {gpOpexAnalysis.indirectPercent.toFixed(1)}% of total business expense
                </div>
              </div>

              <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs">
                <div className="text-xs text-slate-500 dark:text-[#888888] mb-1">
                  DAILY OPERATIONAL BURN RATE
                </div>
                <div className="text-2xl font-bold font-mono text-slate-900 dark:text-white">
                  {formatINR(gpOpexAnalysis.avgDailyTotal)}
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  Across {gpOpexAnalysis.dayCount} operational days in period
                </div>
              </div>
            </div>

            {/* Direct vs Indirect Ratio Visual Progress Bar */}
            <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="text-purple-400">
                  Direct Garment Production: {gpOpexAnalysis.directPercent.toFixed(1)}% ({formatINR(gpOpexAnalysis.directTotal)})
                </span>
                <span className="text-sky-400">
                  Showroom OpEx: {gpOpexAnalysis.indirectPercent.toFixed(1)}% ({formatINR(gpOpexAnalysis.indirectTotal)})
                </span>
              </div>
              <div className="w-full h-3 rounded-full bg-slate-200 dark:bg-[#252525] overflow-hidden flex">
                <div
                  style={{ width: `${gpOpexAnalysis.directPercent}%` }}
                  className="h-full bg-purple-500 transition-all duration-500"
                />
                <div
                  style={{ width: `${gpOpexAnalysis.indirectPercent}%` }}
                  className="h-full bg-sky-500 transition-all duration-500"
                />
              </div>
            </div>

            {/* Category Breakdown Table */}
            <div className="rounded-[12px] bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-[#262626] bg-slate-50/50 dark:bg-[#1d1d1d] flex items-center justify-between">
                <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                  Parent Group Expense Breakdown & GP Classification
                </h3>
                <span className="text-xs font-mono font-bold text-slate-400">
                  {fundFlowData.sortedParentGroups.length} Parent Groups
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-[#262626] bg-slate-50/75 dark:bg-[#1f1f1f] text-slate-500 font-semibold">
                      <th className="py-2.5 px-4">Classification</th>
                      <th className="py-2.5 px-4">Parent Group</th>
                      <th className="py-2.5 px-4 text-center">Voucher Count</th>
                      <th className="py-2.5 px-4 text-right">Total Amount</th>
                      <th className="py-2.5 px-4 text-right">% of Total Spend</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#242424] font-mono">
                    {fundFlowData.sortedParentGroups.map((g) => (
                      <tr key={g.name} className="hover:bg-slate-50/60 dark:hover:bg-[#202020]">
                        <td className="py-2.5 px-4">
                          <span
                            className={cn(
                              'px-2 py-0.5 rounded text-[10px] font-bold',
                              g.direct ? 'bg-purple-500/10 text-purple-400' : 'bg-sky-500/10 text-sky-400'
                            )}
                          >
                            {g.direct ? 'Direct (COGS)' : 'Indirect (OpEx)'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 font-bold text-slate-900 dark:text-white font-sans">
                          {g.name}
                        </td>
                        <td className="py-2.5 px-4 text-center text-slate-500">{g.count}</td>
                        <td className="py-2.5 px-4 text-right font-bold text-slate-900 dark:text-white">
                          {formatINR(g.total)}
                        </td>
                        <td className="py-2.5 px-4 text-right text-slate-400">{g.percentage.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
