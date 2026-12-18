import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { useAuthStore, isPrivilegedAdminRole } from '@/store/authStore';
import { useBranchStore } from '@/store/branchStore';
import { useUIStore } from '@/store/uiStore';
import { useVouchers } from '@/hooks/useVouchers';
import { erpService } from '@/lib/erpService';
import { ExpenseVoucher, WalletLedger } from '@/types/database';
import { formatINR, formatDate, formatVoucherNumber, cn, triggerHaptic } from '@/lib/utils';
import { matchesSmartSearch } from '@/lib/smartSearch';
import { AccessDeniedView } from '@/components/common/AccessDeniedView';
import { MetricCard } from '@/components/ui/MetricCard';
import { showToast } from '@/components/ui/ToastContainer';
import {
  ArchiveX,
  RotateCcw,
  Trash2,
  Eye,
  Search,
  RefreshCw,
  ShieldAlert,
  CheckCircle2,
  XCircle,
  Wallet,
  Building2,
} from 'lucide-react';

type ArchiveFilter = 'ALL' | 'VOIDED' | 'DELETED';

export const VoidedArchivePage: React.FC = () => {
  const { user } = useAuthStore();
  const { branches, selectedBranchId } = useBranchStore();
  const { setActivePage, openDrawer } = useUIStore();
  const { vouchers, loading, refresh } = useVouchers();

  const isPrivileged = isPrivilegedAdminRole(user?.role_code);

  const [archiveFilter, setArchiveFilter] = useState<ArchiveFilter>('ALL');
  const [branchFilter, setBranchFilter] = useState<string>(selectedBranchId || 'ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [ledgerEntries, setLedgerEntries] = useState<WalletLedger[]>([]);
  const [modalState, setModalState] = useState<{
    mode: 'restore' | 'purge';
    voucher: ExpenseVoucher;
  } | null>(null);
  const [actionReason, setActionReason] = useState<string>('');
  const [processing, setProcessing] = useState<boolean>(false);

  useEffect(() => {
    if (selectedBranchId) {
      setBranchFilter(selectedBranchId);
    }
  }, [selectedBranchId]);

  const loadLedgerRefunds = useCallback(async () => {
    if (!isPrivileged) return;
    try {
      const target = branchFilter === 'ALL' ? 'ALL' : branchFilter;
      const entries = await erpService.getWalletLedger(target);
      setLedgerEntries(entries || []);
    } catch {
      // fallback silently
    }
  }, [branchFilter, isPrivileged]);

  useEffect(() => {
    loadLedgerRefunds();
  }, [loadLedgerRefunds]);

  const refundRefSet = useMemo(() => {
    const set = new Set<string>();
    ledgerEntries.forEach((l) => {
      if (
        l.reference_number &&
        Number(l.credit_amount) > 0 &&
        (l.reference_number.startsWith('VOID-') || l.reference_number.startsWith('PURGE-'))
      ) {
        set.add(l.reference_number);
      }
    });
    return set;
  }, [ledgerEntries]);

  const archivedVouchers = useMemo(() => {
    return vouchers.filter((v) => {
      if (v.status !== 'Voided') return false;
      if (branchFilter !== 'ALL' && v.branch_id !== branchFilter && v.branch_code !== branchFilter) {
        return false;
      }
      const isAdminDeleted = (v.void_reason || '').startsWith('REVERSED:');
      if (archiveFilter === 'DELETED' && !isAdminDeleted) return false;
      if (archiveFilter === 'VOIDED' && isAdminDeleted) return false;

      if (searchQuery.trim()) {
        const extra = [
          formatVoucherNumber(v.voucher_number),
          v.voided_by_name || '',
          v.void_reason || '',
          formatDate(v.payment_date || v.created_at),
          formatINR(v.total_amount),
        ].join(' ');
        return matchesSmartSearch(searchQuery, v, extra);
      }
      return true;
    });
  }, [vouchers, branchFilter, archiveFilter, searchQuery]);

  const stats = useMemo(() => {
    const allVoided = vouchers.filter((v) => v.status === 'Voided');
    const deletedOnly = allVoided.filter((v) => (v.void_reason || '').startsWith('REVERSED:'));
    const voidedOnly = allVoided.filter((v) => !(v.void_reason || '').startsWith('REVERSED:'));
    const totalValue = allVoided.reduce((sum, v) => sum + (Number(v.total_amount) || 0), 0);
    const refundedCount = allVoided.filter(
      (v) =>
        refundRefSet.has(`VOID-${v.voucher_number}`) ||
        refundRefSet.has(`PURGE-${v.voucher_number}`)
    ).length;
    return {
      totalCount: allVoided.length,
      deletedCount: deletedOnly.length,
      voidedCount: voidedOnly.length,
      totalValue,
      refundedCount,
    };
  }, [vouchers, refundRefSet]);

  if (!isPrivileged) {
    return (
      <AccessDeniedView
        title="Admin Deleted & Voided Vault Restricted"
        pageName="Deleted & Voided Vault"
        message="Only Super Administrators and Administrators can view, restore, or permanently purge cancelled and deleted vouchers."
        onGoBack={() => setActivePage('dashboard')}
      />
    );
  }

  const handleConfirmAction = async () => {
    if (!modalState) return;
    if (!actionReason || actionReason.trim().length < 3) {
      showToast({
        type: 'error',
        title: 'Reason Required',
        message: 'Please enter a valid audit reason (minimum 3 characters).',
      });
      return;
    }

    const adminName = `${user?.first_name || 'Super'} ${user?.last_name || 'Admin'}`.trim();
    const adminRole = user?.role_code || 'Super_Admin';

    setProcessing(true);
    try {
      if (modalState.mode === 'restore') {
        await erpService.restoreVoidedVoucher(
          modalState.voucher,
          adminName,
          adminRole,
          actionReason.trim()
        );
        triggerHaptic('success');
        showToast({
          type: 'success',
          title: 'Voucher Restored',
          message: `Bill #${formatVoucherNumber(modalState.voucher.voucher_number)} restored to active expenses.`,
        });
      } else {
        await erpService.hardDeleteVoucherPermanently(
          modalState.voucher,
          adminName,
          adminRole,
          actionReason.trim()
        );
        triggerHaptic('heavy');
        showToast({
          type: 'success',
          title: 'Permanently Purged',
          message: `Bill #${formatVoucherNumber(modalState.voucher.voucher_number)} removed permanently from database.`,
        });
      }

      setModalState(null);
      setActionReason('');
      await loadLedgerRefunds();
    } catch (err: any) {
      triggerHaptic('error');
      showToast({
        type: 'error',
        title: modalState.mode === 'restore' ? 'Restore Failed' : 'Purge Failed',
        message: err?.message || 'Operation could not be completed.',
      });
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="min-h-full flex-1 flex flex-col bg-white dark:bg-[#141414] text-slate-900 dark:text-[#EDEDED] font-sans antialiased pb-16">
      {/* Header */}
      <div className="px-4 lg:px-6 py-3.5 border-b border-slate-200 dark:border-[#242424] bg-white dark:bg-[#141414]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl sm:text-2xl font-medium tracking-tight text-slate-900 dark:text-[#EDEDED] flex items-center gap-2">
                <ArchiveX className="w-5 h-5 text-rose-500" />
                <span>Deleted &amp; Voided Vault</span>
              </h1>
              <span className="px-2 py-0.5 rounded-[4px] text-[10px] font-mono bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 font-semibold uppercase">
                Admin Only
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-[#8E8E93] mt-0.5">
              Review all cancelled and deleted expense bills, verify wallet balance reversals, restore mistakes, or permanently purge from the database.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              refresh(true);
              loadLedgerRefunds();
            }}
            disabled={loading}
            className="h-8 px-3 py-1.5 rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] bg-slate-50 dark:bg-[#1c1c1f] text-slate-700 dark:text-[#A1A1A1] hover:text-slate-900 dark:hover:text-[#EDEDED] text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer self-start sm:self-auto"
          >
            <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
            <span>Sync Archive</span>
          </button>
        </div>
      </div>

      <div className="p-4 lg:p-6 space-y-4">
        {/* Summary KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          <MetricCard
            label="Archived Bills"
            value={String(stats.totalCount)}
            subValue={`${stats.voidedCount} voided · ${stats.deletedCount} deleted`}
            icon={ArchiveX}
          />
          <MetricCard
            label="Archived Value"
            value={formatINR(stats.totalValue)}
            subValue="Excluded from active spend"
            icon={XCircle}
          />
          <MetricCard
            label="Wallet Reversals"
            value={String(stats.refundedCount)}
            subValue="Verified ledger refunds"
            icon={Wallet}
          />
          <MetricCard
            label="Access Control"
            value="Restricted"
            subValue="Super Admin vault only"
            icon={ShieldAlert}
          />
        </div>

        {/* Filter & Search Toolbar */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 p-3 rounded-[10px] border border-slate-200 dark:border-[#242424] bg-slate-50/70 dark:bg-[#181818]">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'ALL', label: `All Archived (${stats.totalCount})` },
                { id: 'VOIDED', label: `Cancelled / Voided (${stats.voidedCount})` },
                { id: 'DELETED', label: `Admin Deleted (${stats.deletedCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setArchiveFilter(tab.id)}
                className={cn(
                  'h-8 px-3 rounded-[6px] text-xs font-medium transition-colors cursor-pointer',
                  archiveFilter === tab.id
                    ? 'bg-[#3ecf8e] text-[#171717] font-semibold'
                    : 'bg-white dark:bg-[#141414] border border-slate-200 dark:border-[#282828] text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-[#222]'
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex items-center">
              <Building2 className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
              <select
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                aria-label="Filter by branch"
                className="h-8 pl-8 pr-7 rounded-[6px] bg-white dark:bg-[#141414] border border-slate-200 dark:border-[#282828] text-xs text-slate-800 dark:text-zinc-200 focus:outline-none focus:border-[#3ecf8e]"
              >
                <option value="ALL">All Showrooms</option>
                {branches.map((b) => (
                  <option key={b.branch_id} value={b.branch_id}>
                    {b.short_name || b.branch_name} ({b.branch_code})
                  </option>
                ))}
              </select>
            </div>

            <div className="relative flex items-center min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search bill #, payee, reason..."
                className="w-full h-8 pl-8 pr-3 rounded-[6px] bg-white dark:bg-[#141414] border border-slate-200 dark:border-[#282828] text-xs text-slate-900 dark:text-[#EDEDED] placeholder:text-slate-400 focus:outline-none focus:border-[#3ecf8e]"
              />
            </div>
          </div>
        </div>

        {/* Table */}
        <div className="rounded-[12px] border border-slate-200 dark:border-[#242424] bg-white dark:bg-[#141414] overflow-hidden">
          {archivedVouchers.length === 0 ? (
            <div className="py-16 px-4 text-center space-y-2">
              <CheckCircle2 className="w-9 h-9 text-[#3ecf8e] mx-auto opacity-85" />
              <p className="text-sm font-medium text-slate-800 dark:text-zinc-200">
                No deleted or voided vouchers match your filters
              </p>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Cancelled and deleted bills automatically appear here for Admin review and recovery.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-[#242424] bg-slate-50 dark:bg-[#181818] text-[11px] uppercase tracking-wider text-slate-500 dark:text-[#8E8E93] font-mono">
                    <th className="py-2.5 px-3">Bill #</th>
                    <th className="py-2.5 px-3">Date &amp; Branch</th>
                    <th className="py-2.5 px-3">Payee &amp; Category</th>
                    <th className="py-2.5 px-3">Amount &amp; Mode</th>
                    <th className="py-2.5 px-3">Balance Reversal</th>
                    <th className="py-2.5 px-3">Actioned By &amp; Reason</th>
                    <th className="py-2.5 px-3 text-right">Admin Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#222222]">
                  {archivedVouchers.map((v) => {
                    const isAdminDeleted = (v.void_reason || '').startsWith('REVERSED:');
                    const hasRefund =
                      refundRefSet.has(`VOID-${v.voucher_number}`) ||
                      refundRefSet.has(`PURGE-${v.voucher_number}`);
                    return (
                      <tr
                        key={v.id || v.voucher_number}
                        className="hover:bg-slate-50/70 dark:hover:bg-[#1a1a1c] transition-colors"
                      >
                        <td className="py-3 px-3 align-top">
                          <div className="font-mono font-semibold text-slate-900 dark:text-white">
                            #{formatVoucherNumber(v.voucher_number)}
                          </div>
                          <span
                            className={cn(
                              'inline-flex items-center mt-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold border',
                              isAdminDeleted
                                ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20'
                                : 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20'
                            )}
                          >
                            {isAdminDeleted ? 'DELETED' : 'VOIDED'}
                          </span>
                        </td>
                        <td className="py-3 px-3 align-top font-mono text-slate-600 dark:text-zinc-300 whitespace-nowrap">
                          <div>{formatDate(v.payment_date || v.created_at)}</div>
                          <div className="text-[11px] text-slate-400 dark:text-zinc-500">
                            {v.branch_code || v.branch_id}
                          </div>
                        </td>
                        <td className="py-3 px-3 align-top max-w-[220px]">
                          <div className="font-medium text-slate-900 dark:text-white truncate">
                            {v.recipient_name || '—'}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                            {v.category_name}
                            {v.department_name ? ` · ${v.department_name}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-3 align-top whitespace-nowrap">
                          <div className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                            {formatINR(Number(v.total_amount) || 0)}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-zinc-400">
                            {v.payment_method === 'Physical_Cash' ? 'Cash' : 'UPI'}
                          </div>
                        </td>
                        <td className="py-3 px-3 align-top whitespace-nowrap">
                          {hasRefund ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-emerald-500/10 text-emerald-700 dark:text-[#3ecf8e] border border-emerald-500/20 text-[10px] font-mono font-medium">
                              Refunded to {v.payment_method === 'Physical_Cash' ? 'Cash' : 'UPI'}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-slate-100 dark:bg-[#222] text-slate-600 dark:text-zinc-400 border border-slate-200 dark:border-[#2e2e2e] text-[10px] font-mono">
                              Accounting Only
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 align-top max-w-[260px]">
                          <div className="text-slate-800 dark:text-zinc-200 font-medium">
                            {v.voided_by_name || 'Admin'}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-zinc-400 break-words">
                            {v.void_reason || 'No reason recorded'}
                          </div>
                        </td>
                        <td className="py-3 px-3 align-top text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openDrawer(v)}
                              className="h-7 px-2.5 rounded-[5px] border border-slate-200 dark:border-[#2e2e2e] hover:bg-slate-100 dark:hover:bg-[#222] text-slate-700 dark:text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                              title="Inspect full bill details & photos"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>View</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setActionReason('');
                                setModalState({ mode: 'restore', voucher: v });
                              }}
                              className="h-7 px-2.5 rounded-[5px] border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-[#3ecf8e] inline-flex items-center gap-1 font-medium cursor-pointer"
                              title="Restore voucher back to active expenses"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Restore</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setActionReason('');
                                setModalState({ mode: 'purge', voucher: v });
                              }}
                              className="h-7 px-2.5 rounded-[5px] bg-rose-600 hover:bg-rose-700 text-white inline-flex items-center gap-1 font-medium cursor-pointer"
                              title="Permanently delete from database"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Purge DB</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Confirmation Modal for Restore or Permanent DB Purge */}
      {modalState && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70">
          <div className="w-full max-w-md rounded-[12px] bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#2a2a2a] p-5 shadow-2xl space-y-4">
            <div className="flex items-center gap-2.5">
              <div
                className={cn(
                  'w-9 h-9 rounded-[8px] flex items-center justify-center border',
                  modalState.mode === 'restore'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-[#3ecf8e]'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-500'
                )}
              >
                {modalState.mode === 'restore' ? (
                  <RotateCcw className="w-4 h-4" />
                ) : (
                  <Trash2 className="w-4 h-4" />
                )}
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {modalState.mode === 'restore'
                    ? `Restore Bill #${formatVoucherNumber(modalState.voucher.voucher_number)}`
                    : `Permanently Purge #${formatVoucherNumber(modalState.voucher.voucher_number)}`}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  {formatINR(Number(modalState.voucher.total_amount) || 0)} · {modalState.voucher.recipient_name}
                </p>
              </div>
            </div>

            <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
              {modalState.mode === 'restore'
                ? 'Restoring will move this voucher back to Approved active expenses. If its balance was refunded when voided/deleted, the amount will be deducted back from the drawer wallet automatically.'
                : 'This will permanently delete the voucher row from PostgreSQL so it no longer exists anywhere in the database. An immutable entry will remain in the Activity Security Log.'}
            </p>

            <textarea
              rows={2}
              value={actionReason}
              onChange={(e) => setActionReason(e.target.value)}
              placeholder={
                modalState.mode === 'restore'
                  ? 'Mandatory reason for restoring this bill...'
                  : 'Mandatory reason for permanent database deletion...'
              }
              className="w-full rounded-[6px] bg-white dark:bg-[#121212] border border-slate-200 dark:border-[#2e2e2e] p-2.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#3ecf8e]"
            />

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={processing}
                onClick={() => setModalState(null)}
                className="h-8 px-3 rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] text-xs text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-[#222] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={processing}
                onClick={handleConfirmAction}
                className={cn(
                  'h-8 px-4 rounded-[6px] text-xs font-semibold cursor-pointer',
                  modalState.mode === 'restore'
                    ? 'bg-[#3ecf8e] hover:bg-[#34b27b] text-[#171717]'
                    : 'bg-rose-600 hover:bg-rose-700 text-white'
                )}
              >
                {processing
                  ? 'Processing...'
                  : modalState.mode === 'restore'
                  ? 'Confirm Restore'
                  : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
