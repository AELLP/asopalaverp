import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Eye, Layers, Printer, ArrowLeft } from 'lucide-react';
import { ExpenseVoucher } from '@/types/database';
import { SmartTable, SmartColumn } from '@/components/ui/SmartTable';
import { formatINR, formatDate, normalizeDateToYMD, cn } from '@/lib/utils';
import { useUIStore } from '@/store/uiStore';
import { showToast } from '@/components/ui/ToastContainer';

export interface DrilldownVoucherItem {
  voucher: ExpenseVoucher;
  allocatedAmount: number;
  matchedDepartment: string;
  matchedCategory: string;
  matchedDivision: string;
  matchedPayee?: string;
}

interface CostCenterDrilldownDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  items: DrilldownVoucherItem[];
}

export const CostCenterDrilldownDrawer: React.FC<CostCenterDrilldownDrawerProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  items,
}) => {
  const { openDrawer } = useUIStore();

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handlePrintStatement = () => {
    const win = window.open('', '_blank', 'width=980,height=720');
    if (!win) {
      showToast({
        type: 'warning',
        title: 'Pop-up Blocked',
        message: 'Allow pop-ups for this site to print the statement.',
      });
      return;
    }

    const esc = (s: unknown) =>
      String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    let cashTotal = 0;
    let upiTotal = 0;
    items.forEach((it) => {
      if (it.voucher.payment_method === 'Physical_Cash') cashTotal += it.allocatedAmount;
      else upiTotal += it.allocatedAmount;
    });
    const grandTotal = cashTotal + upiTotal;

    const rowsHtml = items
      .map(
        (r, i) => `<tr>
          <td>${i + 1}</td>
          <td>${esc(normalizeDateToYMD(r.voucher.payment_date || r.voucher.created_at || '') || '')}</td>
          <td><strong>${esc(r.voucher.voucher_number)}</strong></td>
          <td>${esc(r.matchedPayee || r.voucher.recipient_name)}</td>
          <td>${esc(r.matchedDepartment)}</td>
          <td>${esc(r.matchedCategory)}</td>
          <td>${r.voucher.payment_method === 'Physical_Cash' ? 'Cash' : 'UPI'}</td>
          <td style="text-align:right;font-family:monospace;">${esc(formatINR(r.allocatedAmount))}</td>
        </tr>`
      )
      .join('');

    win.document.write(`<!doctype html>
      <html>
        <head>
          <title>${esc(title)} — Statement</title>
          <style>
            body { font-family: system-ui, -apple-system, sans-serif; color: #111; padding: 28px; font-size: 12px; }
            .hdr { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 12px; margin-bottom: 16px; }
            .title { font-size: 18px; font-weight: 700; margin: 0 0 4px 0; }
            .sub { color: #555; font-size: 12px; margin: 0; }
            .cards { display: flex; gap: 12px; margin-bottom: 16px; }
            .card { flex: 1; border: 1px solid #ddd; border-radius: 6px; padding: 10px 12px; }
            .card-lbl { font-size: 10px; text-transform: uppercase; color: #666; margin-bottom: 2px; }
            .card-val { font-size: 15px; font-weight: 700; font-family: monospace; }
            table { width: 100%; border-collapse: collapse; margin-top: 8px; }
            th, td { border-bottom: 1px solid #e5e5e5; padding: 7px 8px; text-align: left; }
            th { background: #f6f7f8; font-size: 10px; text-transform: uppercase; color: #444; }
            @media print { body { padding: 12px; } }
          </style>
        </head>
        <body>
          <div class="hdr">
            <div>
              <h1 class="title">Asopalav ERP — ${esc(title)}</h1>
              <p class="sub">${esc(subtitle || `${items.length} itemized vouchers`)}</p>
            </div>
            <div style="text-align:right;font-size:11px;color:#555;">
              Generated ${esc(new Date().toLocaleString('en-IN'))}
            </div>
          </div>
          <div class="cards">
            <div class="card"><div class="card-lbl">Entries</div><div class="card-val">${items.length}</div></div>
            <div class="card"><div class="card-lbl">Cash Paid</div><div class="card-val">${esc(formatINR(cashTotal))}</div></div>
            <div class="card"><div class="card-lbl">UPI Paid</div><div class="card-val">${esc(formatINR(upiTotal))}</div></div>
            <div class="card"><div class="card-lbl">Total Statement</div><div class="card-val">${esc(formatINR(grandTotal))}</div></div>
          </div>
          <table>
            <thead>
              <tr><th>#</th><th>Date</th><th>Voucher #</th><th>Payee / Vendor</th><th>Department</th><th>Category</th><th>Mode</th><th style="text-align:right;">Amount (₹)</th></tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
          <script>window.onload = function() { window.print(); };</script>
        </body>
      </html>`);
    win.document.close();
  };

  const columns: SmartColumn<DrilldownVoucherItem>[] = [
    {
      key: 'date',
      label: 'Date',
      sortable: true,
      sortValue: (r) => normalizeDateToYMD(r.voucher.payment_date || r.voucher.created_at || '') || '',
      exportValue: (r) => normalizeDateToYMD(r.voucher.payment_date || r.voucher.created_at || '') || '',
      render: (r) => (
        <span className="font-mono text-[11px] text-slate-600 dark:text-[#aaaaaa]">
          {formatDate(r.voucher.payment_date || r.voucher.created_at)}
        </span>
      ),
    },
    {
      key: 'voucher_number',
      label: 'Voucher #',
      sortable: true,
      sortValue: (r) => r.voucher.voucher_number || '',
      exportValue: (r) => r.voucher.voucher_number || '',
      render: (r) => (
        <span className="font-mono font-bold text-slate-900 dark:text-white">
          {r.voucher.voucher_number}
        </span>
      ),
    },
    {
      key: 'recipient',
      label: 'Payee / Vendor',
      sortable: true,
      sortValue: (r) => r.matchedPayee || r.voucher.recipient_name || '',
      exportValue: (r) => r.matchedPayee || r.voucher.recipient_name || '',
      render: (r) => (
        <span className="font-medium text-slate-800 dark:text-zinc-200">
          {r.matchedPayee || r.voucher.recipient_name}
        </span>
      ),
    },
    {
      key: 'department',
      label: 'Department',
      sortable: true,
      sortValue: (r) => r.matchedDepartment,
      exportValue: (r) => r.matchedDepartment,
      render: (r) => (
        <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#222226] text-slate-700 dark:text-zinc-300 text-[11px]">
          {r.matchedDepartment}
        </span>
      ),
    },
    {
      key: 'category',
      label: 'Category',
      sortable: true,
      sortValue: (r) => r.matchedCategory,
      exportValue: (r) => r.matchedCategory,
      render: (r) => (
        <span className="text-slate-600 dark:text-[#999999] text-[11px]">
          {r.matchedCategory}
        </span>
      ),
    },
    {
      key: 'mode',
      label: 'Mode',
      sortable: true,
      sortValue: (r) => r.voucher.payment_method,
      exportValue: (r) => (r.voucher.payment_method === 'Physical_Cash' ? 'Cash' : 'UPI'),
      render: (r) => (
        <span
          className={cn(
            'px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold',
            r.voucher.payment_method === 'Physical_Cash'
              ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
              : 'bg-sky-500/10 text-sky-600 dark:text-sky-400'
          )}
        >
          {r.voucher.payment_method === 'Physical_Cash' ? 'Cash' : 'UPI'}
        </span>
      ),
    },
    {
      key: 'remarks',
      label: 'Notes',
      defaultHidden: true,
      sortable: true,
      sortValue: (r) => r.voucher.remarks || '',
      exportValue: (r) => r.voucher.remarks || '',
      render: (r) => (
        <span className="text-slate-500 text-[11px] max-w-[200px] truncate block">
          {r.voucher.remarks || '—'}
        </span>
      ),
    },
    {
      key: 'amount',
      label: 'Allocated (₹)',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.allocatedAmount,
      exportValue: (r) => r.allocatedAmount,
      render: (r) => (
        <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
          {formatINR(r.allocatedAmount)}
        </span>
      ),
    },
    {
      key: 'action',
      label: 'View',
      align: 'center',
      render: (r) => (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            openDrawer(r.voucher);
          }}
          className="p-1 rounded text-slate-400 hover:text-[#3ecf8e] transition-colors cursor-pointer"
          title="Open Full Bill Receipt"
        >
          <Eye className="w-3.5 h-3.5" />
        </button>
      ),
    },
  ];

  const workspaceTarget =
    typeof document !== 'undefined' ? document.getElementById('workspace-container') : null;

  const panelMarkup = (
    <div
      className={cn(
        workspaceTarget ? 'absolute inset-0 z-[60]' : 'fixed inset-0 z-[90]',
        'w-full h-full bg-white dark:bg-[#141414] flex flex-col overflow-hidden animate-in fade-in duration-150'
      )}
    >
      {/* Header */}
      <div className="px-4 sm:px-6 py-3.5 border-b border-slate-200 dark:border-[#242428] bg-slate-50 dark:bg-[#161618] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-2.5 rounded-[6px] border border-slate-200 dark:border-[#2e2e32] bg-white dark:bg-[#1c1c20] hover:bg-slate-100 dark:hover:bg-[#26262b] text-slate-700 dark:text-[#EDEDED] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0"
            title="Back (Esc)"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#3ecf8e] shrink-0" />
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">{title}</h2>
            </div>
            {subtitle && (
              <p className="text-xs text-slate-500 dark:text-[#888888] mt-0.5 truncate">{subtitle}</p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handlePrintStatement}
            className="px-2.5 py-1.5 rounded-[6px] border border-slate-200 dark:border-[#2e2e32] bg-white dark:bg-[#1c1c20] hover:bg-slate-100 dark:hover:bg-[#26262b] text-slate-700 dark:text-[#EDEDED] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            title="Print or save PDF statement for this area/vendor"
          >
            <Printer className="w-3.5 h-3.5 text-[#3ecf8e]" />
            <span>Print Statement</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-[6px] border border-slate-200 dark:border-[#2e2e32] text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            title="Close (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Smart Table Body */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-white dark:bg-[#141414]">
        <SmartTable
          data={items}
          columns={columns}
          rowKey={(r, idx) => `${r.voucher.id}-${r.matchedDepartment}-${r.matchedPayee || ''}-${idx}`}
          searchPlaceholder="Search voucher #, payee, category, note..."
          searchText={(r) =>
            `${r.voucher.voucher_number} ${r.matchedPayee || ''} ${r.voucher.recipient_name} ${r.matchedDepartment} ${r.matchedCategory} ${r.voucher.remarks || ''}`
          }
          filterGroups={[
            {
              label: 'Mode',
              options: [
                {
                  key: 'CASH',
                  label: 'Cash',
                  predicate: (r) => r.voucher.payment_method === 'Physical_Cash',
                },
                {
                  key: 'UPI',
                  label: 'UPI',
                  predicate: (r) => r.voucher.payment_method === 'Online_UPI',
                },
              ],
            },
          ]}
          computeSubtotal={(rows) => {
            let total = 0;
            let cash = 0;
            let upi = 0;
            rows.forEach((r) => {
              total += r.allocatedAmount;
              if (r.voucher.payment_method === 'Physical_Cash') cash += r.allocatedAmount;
              else upi += r.allocatedAmount;
            });
            return {
              label: 'Selected Area Subtotal',
              primaryValue: formatINR(total),
              secondaryItems: [
                { label: 'Cash', value: formatINR(cash), tone: 'amber' },
                { label: 'UPI', value: formatINR(upi), tone: 'sky' },
              ],
            };
          }}
          onRowClick={(r) => openDrawer(r.voucher)}
          defaultPageSize={15}
          exportFilename={`asopalav_${title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.csv`}
        />
      </div>
    </div>
  );

  if (workspaceTarget) {
    return createPortal(panelMarkup, workspaceTarget);
  }
  return panelMarkup;
};
