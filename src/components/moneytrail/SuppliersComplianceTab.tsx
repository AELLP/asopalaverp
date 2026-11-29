import React, { useMemo } from 'react';
import { subDays } from 'date-fns';
import {
  ShieldCheck,
  AlertTriangle,
  Receipt,
  Clock,
  HandCoins,
  Eye,
  Users,
  Percent,
  CheckCircle2,
} from 'lucide-react';
import { ExpenseVoucher, StaffAdvance } from '@/types/database';
import { formatINR, formatCompactINR, normalizeDateToYMD, cn } from '@/lib/utils';
import { useUIStore } from '@/store/uiStore';
import { SmartTable } from '@/components/ui/SmartTable';

interface SuppliersComplianceTabProps {
  periodVouchers: ExpenseVoucher[];
  advances: StaffAdvance[];
  onSupplierClick?: (supplierName: string) => void;
}

export const SuppliersComplianceTab: React.FC<SuppliersComplianceTabProps> = ({
  periodVouchers,
  advances,
  onSupplierClick,
}) => {
  const { openDrawer } = useUIStore();

  const complianceMetrics = useMemo(() => {
    let totalSpend = 0;
    let cashSpend = 0;
    let upiSpend = 0;
    let cashCount = 0;
    let upiCount = 0;
    let photoAttachedCount = 0;
    let gstBillCount = 0;
    let totalGstClaimable = 0;

    const sec40A3Violations: ExpenseVoucher[] = [];
    const missingPhotoVouchers: ExpenseVoucher[] = [];
    const vendorMap = new Map<
      string,
      { name: string; count: number; total: number; cash: number; upi: number }
    >();

    periodVouchers.forEach((v) => {
      const amt = Number(v.total_amount) || 0;
      totalSpend += amt;

      if (v.payment_method === 'Physical_Cash') {
        cashSpend += amt;
        cashCount++;
        if (amt > 10000) {
          sec40A3Violations.push(v);
        }
      } else {
        upiSpend += amt;
        upiCount++;
      }

      const hasPhoto = Array.isArray(v.bill_photo_urls) && v.bill_photo_urls.length > 0;
      if (hasPhoto) {
        photoAttachedCount++;
      } else if (amt > 500) {
        missingPhotoVouchers.push(v);
      }

      if (v.is_gst_invoice) {
        gstBillCount++;
        totalGstClaimable +=
          (Number(v.cgst_amount) || 0) +
          (Number(v.sgst_amount) || 0) +
          (Number(v.igst_amount) || 0);
      }

      const rawName = (v.recipient_name || 'Unknown').trim();
      const key = rawName.toLowerCase();
      const prev = vendorMap.get(key) || {
        name: rawName,
        count: 0,
        total: 0,
        cash: 0,
        upi: 0,
      };
      vendorMap.set(key, {
        name: prev.name,
        count: prev.count + 1,
        total: prev.total + amt,
        cash: prev.cash + (v.payment_method === 'Physical_Cash' ? amt : 0),
        upi: prev.upi + (v.payment_method === 'Online_UPI' ? amt : 0),
      });
    });

    const totalBills = periodVouchers.length;
    const photoProofPct = totalBills > 0 ? (photoAttachedCount / totalBills) * 100 : 100;
    const upiPct = totalSpend > 0 ? (upiSpend / totalSpend) * 100 : 0;
    const cashPct = totalSpend > 0 ? (cashSpend / totalSpend) * 100 : 0;

    const topVendors = Array.from(vendorMap.values())
      .map((d) => ({
        ...d,
        pct: totalSpend > 0 ? (d.total / totalSpend) * 100 : 0,
      }))
      .sort((a, b) => b.total - a.total);

    const top5Sum = topVendors.slice(0, 5).reduce((s, v) => s + v.total, 0);
    const top10Sum = topVendors.slice(0, 10).reduce((s, v) => s + v.total, 0);
    const top5Pct = totalSpend > 0 ? (top5Sum / totalSpend) * 100 : 0;
    const top10Pct = totalSpend > 0 ? (top10Sum / totalSpend) * 100 : 0;

    // Overdue advances (> 30 days)
    const thirtyDaysAgo = subDays(new Date(), 30);
    const overdueAdvances = advances.filter((a) => {
      const pending = a.status === 'Active_Unsettled' || a.status === 'Flagged_Salary_Deduction';
      if (!pending) return false;
      const d = new Date(a.advance_date || a.created_at || 0);
      return d < thirtyDaysAgo;
    });
    const totalOverdueAdvances = overdueAdvances.reduce(
      (s, a) => s + (Number(a.unsettled_balance) || 0),
      0
    );

    const sec40A3Total = sec40A3Violations.reduce((s, v) => s + (Number(v.total_amount) || 0), 0);

    return {
      totalSpend,
      cashSpend,
      upiSpend,
      cashCount,
      upiCount,
      photoAttachedCount,
      totalBills,
      photoProofPct,
      upiPct,
      cashPct,
      gstBillCount,
      totalGstClaimable,
      sec40A3Violations,
      sec40A3Total,
      missingPhotoVouchers,
      uniqueVendorCount: vendorMap.size,
      allVendors: topVendors,
      top5Pct,
      top10Pct,
      overdueAdvances,
      totalOverdueAdvances,
    };
  }, [periodVouchers, advances]);

  return (
    <div className="space-y-6">
      {/* 1. 4 COMPLIANCE & TAX SCORECARD TILES */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Bill Photo Proof */}
        <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-[#888888] mb-1">
            <span>BILL PHOTO PROOF</span>
            <CheckCircle2 className="w-4 h-4 text-[#3ecf8e]" />
          </div>
          <div className="text-xl xl:text-2xl font-bold font-mono truncate text-[#3ecf8e]">
            {complianceMetrics.photoProofPct.toFixed(1)}%
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {complianceMetrics.photoAttachedCount} of {complianceMetrics.totalBills} bills have receipts
          </div>
        </div>

        {/* Card 2: Digital UPI vs Cash Share */}
        <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-[#888888] mb-1">
            <span>DIGITAL (UPI) VS CASH</span>
            <Percent className="w-4 h-4 text-indigo-400" />
          </div>
          <div className="text-xl xl:text-2xl font-bold font-mono truncate text-slate-900 dark:text-white">
            {complianceMetrics.upiPct.toFixed(1)}% UPI
          </div>
          <div className="text-xs text-slate-500 mt-1">
            UPI: {formatCompactINR(complianceMetrics.upiSpend)} · Cash: {formatCompactINR(complianceMetrics.cashSpend)} ({complianceMetrics.cashPct.toFixed(1)}%)
          </div>
        </div>

        {/* Card 3: Section 40A(3) Check */}
        <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-[#888888] mb-1">
            <span>HIGH CASH BILLS (&gt;₹10K)</span>
            <AlertTriangle
              className={cn(
                'w-4 h-4',
                complianceMetrics.sec40A3Violations.length > 0 ? 'text-amber-500' : 'text-[#3ecf8e]'
              )}
            />
          </div>
          <div
            className={cn(
              'text-xl xl:text-2xl font-bold font-mono truncate',
              complianceMetrics.sec40A3Violations.length > 0 ? 'text-amber-500' : 'text-[#3ecf8e]'
            )}
          >
            {complianceMetrics.sec40A3Violations.length}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {complianceMetrics.sec40A3Violations.length === 0
              ? '100% Section 40A(3) compliant'
              : `${formatINR(complianceMetrics.sec40A3Total)} flagged`}
          </div>
        </div>

        {/* Card 4: GST Input Credit */}
        <div className="rounded-[12px] p-4 bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-[#888888] mb-1">
            <span>GST INPUT CREDIT LOGGED</span>
            <Receipt className="w-4 h-4 text-sky-400" />
          </div>
          <div className="text-xl xl:text-2xl font-bold font-mono truncate text-sky-400">
            {formatINR(complianceMetrics.totalGstClaimable)}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {complianceMetrics.gstBillCount} B2B GST invoices recorded
          </div>
        </div>
      </div>

      {/* 2. SMART SUPPLIERS & PAYEES CONCENTRATION TABLE */}
      <SmartTable
        title={`Suppliers & Payees (${complianceMetrics.uniqueVendorCount} total — Click any supplier to view bills)`}
        subtitle={`Top 5 account for ${complianceMetrics.top5Pct.toFixed(1)}% of spend · Top 10 account for ${complianceMetrics.top10Pct.toFixed(1)}%`}
        data={complianceMetrics.allVendors}
        rowKey={(v) => v.name}
        searchPlaceholder="Search supplier or payee name..."
        searchText={(v) => v.name}
        filterGroups={[
          {
            label: 'Mode',
            options: [
              { key: 'CASH', label: 'Paid Cash', predicate: (v) => v.cash > 0 },
              { key: 'UPI', label: 'Paid UPI', predicate: (v) => v.upi > 0 },
            ],
          },
        ]}
        computeSubtotal={(rows) => {
          const total = rows.reduce((s, r) => s + r.total, 0);
          const cash = rows.reduce((s, r) => s + r.cash, 0);
          const upi = rows.reduce((s, r) => s + r.upi, 0);
          const bills = rows.reduce((s, r) => s + r.count, 0);
          return {
            label: 'Suppliers Subtotal',
            primaryValue: formatINR(total),
            secondaryItems: [
              { label: 'Bills', value: String(bills) },
              { label: 'Cash', value: formatINR(cash), tone: 'amber' },
              { label: 'UPI', value: formatINR(upi), tone: 'sky' },
            ],
          };
        }}
        onRowClick={(v) => onSupplierClick && onSupplierClick(v.name)}
        defaultPageSize={10}
        exportFilename="asopalav_suppliers_list.csv"
        columns={[
          {
            key: 'rank',
            label: '#',
            align: 'center',
            render: (_, idx) => <span className="font-mono text-slate-400">{idx + 1}</span>,
          },
          {
            key: 'name',
            label: 'Supplier / Payee Name',
            sortable: true,
            sortValue: (v) => v.name,
            exportValue: (v) => v.name,
            render: (v) => (
              <span className="font-sans font-semibold text-slate-900 dark:text-white hover:text-[#3ecf8e]">
                {v.name}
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
            render: (v) => <span className="font-mono text-slate-500">{v.count}</span>,
          },
          {
            key: 'cash',
            label: 'Cash Paid',
            align: 'right',
            sortable: true,
            sortValue: (v) => v.cash,
            exportValue: (v) => v.cash,
            render: (v) => (
              <span className="font-mono text-amber-600 dark:text-amber-400">
                {formatINR(v.cash)}
              </span>
            ),
          },
          {
            key: 'upi',
            label: 'UPI Paid',
            align: 'right',
            sortable: true,
            sortValue: (v) => v.upi,
            exportValue: (v) => v.upi,
            render: (v) => (
              <span className="font-mono text-indigo-500 dark:text-indigo-400">
                {formatINR(v.upi)}
              </span>
            ),
          },
          {
            key: 'total',
            label: 'Total Paid',
            align: 'right',
            sortable: true,
            sortValue: (v) => v.total,
            exportValue: (v) => v.total,
            render: (v) => (
              <span className="font-mono font-bold text-slate-900 dark:text-white">
                {formatINR(v.total)}
              </span>
            ),
          },
          {
            key: 'pct',
            label: '% Share',
            align: 'right',
            sortable: true,
            sortValue: (v) => v.pct,
            exportValue: (v) => `${v.pct.toFixed(1)}%`,
            render: (v) => <span className="font-mono text-slate-500">{v.pct.toFixed(1)}%</span>,
          },
        ]}
      />

      {/* 3. INCOME TAX SECTION 40A(3) & UNATTACHED RECEIPT CHECK */}
      <div className="rounded-[12px] bg-white dark:bg-[#181818] border border-slate-200 dark:border-[#262626] shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-[#262626] bg-slate-50/50 dark:bg-[#1d1d1d] flex items-center justify-between">
          <div>
            <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#3ecf8e]" />
              Cash Tax Check (Section 40A(3) &gt; ₹10,000) &amp; Missing Receipts
            </h3>
            <p className="text-xs text-slate-500 dark:text-[#777777] mt-0.5">
              Single cash payments above ₹10,000 can be disallowed under Income Tax rules. Bills above ₹500 should have a photo attached.
            </p>
          </div>
          <span
            className={cn(
              'text-xs font-mono font-bold px-2 py-0.5 rounded',
              complianceMetrics.sec40A3Violations.length === 0
                ? 'bg-[#3ecf8e]/10 text-[#3ecf8e]'
                : 'bg-amber-500/10 text-amber-500'
            )}
          >
            {complianceMetrics.sec40A3Violations.length} Cash Flagged · {complianceMetrics.missingPhotoVouchers.length} Missing Photo
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-[#262626] bg-slate-50/75 dark:bg-[#1f1f1f] text-slate-500 font-semibold">
                <th className="py-2.5 px-3">Date</th>
                <th className="py-2.5 px-3">Voucher #</th>
                <th className="py-2.5 px-3">Recipient</th>
                <th className="py-2.5 px-3">Category</th>
                <th className="py-2.5 px-3 text-right">Amount</th>
                <th className="py-2.5 px-3">Issue Found</th>
                <th className="py-2.5 px-3 text-center">View</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-[#242424] font-mono">
              {complianceMetrics.sec40A3Violations.length === 0 &&
              complianceMetrics.missingPhotoVouchers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[#3ecf8e] font-sans font-medium">
                    ✓ All checked bills in this period pass tax limits and receipt rules.
                  </td>
                </tr>
              ) : (
                [
                  ...complianceMetrics.sec40A3Violations.map((v) => ({
                    v,
                    issue: 'Cash payout > ₹10,000 (Sec 40A(3))',
                  })),
                  ...complianceMetrics.missingPhotoVouchers.map((v) => ({
                    v,
                    issue: 'No receipt photo uploaded',
                  })),
                ].map(({ v, issue }) => (
                  <tr key={`${v.id}-${issue}`} className="hover:bg-slate-50/60 dark:hover:bg-[#202020]">
                    <td className="py-2 px-3 text-slate-500">
                      {normalizeDateToYMD(v.payment_date || v.created_at || '')}
                    </td>
                    <td className="py-2 px-3 font-bold text-slate-900 dark:text-white">
                      {v.voucher_number}
                    </td>
                    <td className="py-2 px-3 font-sans">{v.recipient_name}</td>
                    <td className="py-2 px-3 font-sans text-slate-500">{v.category_name}</td>
                    <td className="py-2 px-3 text-right font-bold text-amber-500">
                      {formatINR(Number(v.total_amount) || 0)}
                    </td>
                    <td className="py-2 px-3 font-sans text-rose-400 text-[11px]">{issue}</td>
                    <td className="py-2 px-3 text-center">
                      <button
                        onClick={() => openDrawer(v)}
                        className="p-1 rounded text-slate-400 hover:text-[#3ecf8e]"
                        title="Open Voucher"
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
  );
};
