import { ExpenseVoucher } from '@/types/database';
import { formatVoucherNumber } from '@/lib/utils';

export interface NormalizedVoucherSplit {
  staffName: string;
  staffCode: string;
  departmentName: string;
  categoryName: string;
  amount: number;
  billNumber: string;
  description: string;
  isStaff: boolean;
}

/**
 * Prevents CSV/Excel formula-injection (=, +, -, @, tab, CR) and doubles embedded quotes.
 */
export function sanitizeCsvCell(value: unknown): string {
  const sanitized = String(value ?? '').replace(/"/g, '""');
  if (/^[=+\-@|\t\r]/.test(sanitized)) {
    return `'${sanitized}`;
  }
  return sanitized;
}

/**
 * Formats ISO YYYY-MM-DD dates as DD-MM-YYYY for Indian CA / Tally exports.
 */
export function formatDisplayDMY(dateStr?: string): string {
  if (!dateStr) return '';
  const parts = dateStr.slice(0, 10).split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}-${parts[1]}-${parts[0]}`;
  }
  return dateStr;
}

/**
 * Extracts ONLY real saved splits (staff splits from DB or vendor splits JSON).
 * Never guesses names, divides amounts, or fabricates categories/departments.
 */
export function extractAllSplitsFromVoucher(
  voucher: ExpenseVoucher,
  customSplitsMap?: Record<string, any[]>
): NormalizedVoucherSplit[] {
  if (!voucher) return [];

  const mapped = customSplitsMap?.[voucher.voucher_number];
  if (Array.isArray(mapped) && mapped.length > 0) {
    return mapped.map((s: any) => ({
      staffName: s.staff_name || s.staffName || s.vendor_name || s.vendorName || '',
      staffCode: s.staff_code || s.staffCode || '',
      departmentName: s.department_name || s.departmentName || voucher.department_name || '',
      categoryName: s.category_name || s.categoryName || voucher.category_name || '',
      amount: Number(s.amount) || 0,
      billNumber: s.bill_number || s.billNumber || voucher.bill_number || '',
      description: s.description || s.remarks || voucher.remarks || '',
      isStaff: Boolean(s.staff_code || s.staffCode || s.staff_name || s.staffName),
    }));
  }

  const staffSplits = (voucher as any).staff_splits;
  if (Array.isArray(staffSplits) && staffSplits.length > 0) {
    return staffSplits.map((s: any) => ({
      staffName: s.staffName || s.staff_name || '',
      staffCode: s.staffCode || s.staff_code || '',
      departmentName: s.departmentName || s.department_name || voucher.department_name || '',
      categoryName: s.categoryName || s.category_name || voucher.category_name || '',
      amount: Number(s.amount) || 0,
      billNumber: s.billNumber || s.bill_number || voucher.bill_number || '',
      description: s.description || voucher.remarks || '',
      isStaff: true,
    }));
  }

  if (
    voucher.payment_type !== 'Staff_Split' &&
    Array.isArray(voucher.vendor_splits) &&
    voucher.vendor_splits.length > 0
  ) {
    return voucher.vendor_splits.map((s: any) => ({
      staffName: s.vendor_name || s.vendorName || s.staff_name || '',
      staffCode: s.staff_code || s.staffCode || '',
      departmentName: s.department_name || s.departmentName || voucher.department_name || '',
      categoryName: s.category_name || s.categoryName || voucher.category_name || '',
      amount: Number(s.amount) || 0,
      billNumber: s.bill_number || s.billNumber || voucher.bill_number || '',
      description: s.description || s.remarks || voucher.remarks || '',
      isStaff: Boolean(s.staff_code || s.staffCode),
    }));
  }

  return [];
}

/**
 * Comprehensive Master Spreadsheet CSV covering 28 voucher columns and split summaries.
 */
export function generateComprehensiveVoucherCSV(
  vouchers: ExpenseVoucher[],
  splitsMap?: Record<string, any[]>
): string {
  const headers = [
    'Voucher Number',
    'Payment Date (YYYY-MM-DD)',
    'Payment Date (DD-MM-YYYY)',
    'Branch Code',
    'Branch ID',
    'Payment Mode',
    'Payment Type',
    'Total Amount (INR)',
    'Paid To (Beneficiary / Vendor)',
    'Expense Category',
    'Department Name',
    'Department Code',
    'Bill / Invoice Number',
    'Courier Partner',
    'Courier Tracking Number',
    'Requested By Staff Name',
    'Requested By Staff Code',
    'Recorded By (Cashier)',
    'Voucher Status',
    'Approved By Name',
    'Approved At',
    'Is High Value (>10k)',
    'Section 40A(3) Compliant',
    'Attached Bill Photo Count',
    'Attached Bill Photo URLs',
    'Itemized Split Breakdown (Staff / Dept / Amount)',
    'Particulars / Remarks',
    'Created At Timestamp',
  ];

  const rows = vouchers.map((v) => {
    const splits = extractAllSplitsFromVoucher(v, splitsMap);
    const splitSummary = splits.length > 0
      ? splits.map((s, i) => `${i + 1}. ${s.staffName}${s.staffCode ? ` (${s.staffCode})` : ''} [Dept: ${s.departmentName}]: INR ${s.amount}`).join(' | ')
      : 'Single Payee';

    const photoUrls = Array.isArray(v.bill_photo_urls) ? v.bill_photo_urls.filter(Boolean) : [];
    const is40A3Ok = v.payment_method !== 'Physical_Cash' || (Number(v.total_amount) || 0) <= (v.payment_type === 'Courier' ? 35000 : 10000);

    return [
      `"${sanitizeCsvCell(formatVoucherNumber(v.voucher_number))}"`,
      `"${sanitizeCsvCell(v.payment_date ? v.payment_date.slice(0, 10) : '')}"`,
      `"${sanitizeCsvCell(formatDisplayDMY(v.payment_date))}"`,
      `"${sanitizeCsvCell(v.branch_code || 'ASI')}"`,
      `"${sanitizeCsvCell(v.branch_id || 'Aellp-ASI')}"`,
      `"${sanitizeCsvCell(v.payment_method === 'Physical_Cash' ? 'Cash' : 'UPI')}"`,
      `"${sanitizeCsvCell(v.payment_type || 'Direct')}"`,
      Number(v.total_amount) || 0,
      `"${sanitizeCsvCell(v.recipient_name)}"`,
      `"${sanitizeCsvCell(v.category_name)}"`,
      `"${sanitizeCsvCell(v.department_name || '')}"`,
      `"${sanitizeCsvCell(v.department_code || '')}"`,
      `"${sanitizeCsvCell(v.bill_number || '')}"`,
      `"${sanitizeCsvCell(v.courier_partner_name || (v as any).courier_company || '')}"`,
      `"${sanitizeCsvCell((v as any).tracking_number || '')}"`,
      `"${sanitizeCsvCell(v.requested_by_staff_name || '')}"`,
      `"${sanitizeCsvCell(v.requested_by_staff_code || '')}"`,
      `"${sanitizeCsvCell(v.created_by_name || 'Cashier')}"`,
      `"${sanitizeCsvCell(v.status || 'Approved')}"`,
      `"${sanitizeCsvCell(v.approved_by_name || '')}"`,
      `"${sanitizeCsvCell(v.approved_at || '')}"`,
      (Number(v.total_amount) || 0) > 10000 ? 'Yes' : 'No',
      is40A3Ok ? 'Yes (Under Limit)' : 'Notice (>Limit)',
      photoUrls.length,
      `"${sanitizeCsvCell(photoUrls.join(' ; '))}"`,
      `"${sanitizeCsvCell(splitSummary)}"`,
      `"${sanitizeCsvCell((v.remarks || '').replace(/\n/g, ' '))}"`,
      `"${sanitizeCsvCell(v.created_at || '')}"`,
    ].join(',');
  });

  return 'data:text/csv;charset=utf-8,\uFEFF' + [headers.join(','), ...rows].join('\n');
}

/**
 * 100% Itemized Line-Level Split Schedule CSV for CA Audit & HR Payroll.
 */
export function generateItemizedSplitCSV(
  vouchers: ExpenseVoucher[],
  splitsMap?: Record<string, any[]>
): string {
  const headers = [
    'Voucher Number',
    'Line #',
    'Date (DD-MM-YYYY)',
    'Branch Code',
    'Payment Mode',
    'Beneficiary / Staff Member',
    'Staff Code',
    'Department',
    'Expense Category',
    'Individual Amount (INR)',
    'Voucher Total (INR)',
    'Bill / Ref No',
    'Payment Type',
    'Recorded By',
    'Status',
    'Line Description / Narration',
  ];

  const allRows: string[] = [];

  vouchers.forEach((v) => {
    const splits = extractAllSplitsFromVoucher(v, splitsMap);

    if (splits.length > 0) {
      splits.forEach((s, idx: number) => {
        allRows.push([
          `"${sanitizeCsvCell(formatVoucherNumber(v.voucher_number))}"`,
          idx + 1,
          `"${sanitizeCsvCell(formatDisplayDMY(v.payment_date))}"`,
          `"${sanitizeCsvCell(v.branch_code || 'ASI')}"`,
          `"${sanitizeCsvCell(v.payment_method === 'Physical_Cash' ? 'Cash' : 'UPI')}"`,
          `"${sanitizeCsvCell(s.staffName)}"`,
          `"${sanitizeCsvCell(s.staffCode)}"`,
          `"${sanitizeCsvCell(s.departmentName)}"`,
          `"${sanitizeCsvCell(s.categoryName)}"`,
          Number(s.amount) || 0,
          Number(v.total_amount) || 0,
          `"${sanitizeCsvCell(s.billNumber || v.bill_number || '')}"`,
          `"${sanitizeCsvCell(v.payment_type || 'Split')}"`,
          `"${sanitizeCsvCell(v.created_by_name || 'Cashier')}"`,
          `"${sanitizeCsvCell(v.status || 'Approved')}"`,
          `"${sanitizeCsvCell(s.description || v.remarks || `Staff split ${idx + 1} of ${splits.length}`)}"`,
        ].join(','));
      });
    } else {
      allRows.push([
        `"${sanitizeCsvCell(formatVoucherNumber(v.voucher_number))}"`,
        1,
        `"${sanitizeCsvCell(formatDisplayDMY(v.payment_date))}"`,
        `"${sanitizeCsvCell(v.branch_code || 'ASI')}"`,
        `"${sanitizeCsvCell(v.payment_method === 'Physical_Cash' ? 'Cash' : 'UPI')}"`,
        `"${sanitizeCsvCell(v.recipient_name)}"`,
        `"${sanitizeCsvCell(v.requested_by_staff_code || '')}"`,
        `"${sanitizeCsvCell(v.department_name || '')}"`,
        `"${sanitizeCsvCell(v.category_name)}"`,
        Number(v.total_amount) || 0,
        Number(v.total_amount) || 0,
        `"${sanitizeCsvCell(v.bill_number || '')}"`,
        `"${sanitizeCsvCell(v.payment_type || 'Direct')}"`,
        `"${sanitizeCsvCell(v.created_by_name || 'Cashier')}"`,
        `"${sanitizeCsvCell(v.status || 'Approved')}"`,
        `"${sanitizeCsvCell(v.remarks || '')}"`,
      ].join(','));
    }
  });

  return 'data:text/csv;charset=utf-8,\uFEFF' + [headers.join(','), ...allRows].join('\n');
}

const mapCategoryToDebitLedger = (category: string): string => {
  const cat = (category || '').trim().toLowerCase();
  if (cat.includes('advance') || cat.includes('imprest')) return 'Staff Imprest & Advance A/c';
  if (cat.includes('incentive') || cat.includes('commission') || cat.includes('target')) return 'Sales Incentive & Commission A/c';
  if (cat.includes('stationery') || cat.includes('printing') || cat.includes('paper')) return 'Printing & Stationery A/c';
  if (cat.includes('food') || cat.includes('welfare') || cat.includes('tea') || cat.includes('refreshment') || cat.includes('snacks')) return 'Staff Welfare & Refreshment A/c';
  if (cat.includes('repair') || cat.includes('maintenance') || cat.includes('hardware')) return 'Repairs & Maintenance A/c';
  if (cat.includes('courier') || cat.includes('postage') || cat.includes('dispatch') || cat.includes('parcel')) return 'Postage & Courier Expenses A/c';
  if (cat.includes('electricity') || cat.includes('power') || cat.includes('utility') || cat.includes('water')) return 'Electricity & Utility Expenses A/c';
  if (cat.includes('travel') || cat.includes('conveyance') || cat.includes('fuel') || cat.includes('petrol') || cat.includes('auto')) return 'Conveyance & Travel Expenses A/c';
  if (cat.includes('housekeeping') || cat.includes('cleaning') || cat.includes('pantry') || cat.includes('sanitation')) return 'Housekeeping & Cleaning A/c';
  if (cat.includes('marketing') || cat.includes('advertisement') || /\bad\b/.test(cat) || cat.includes('branding') || cat.includes('promotion')) return 'Advertisement & Publicity A/c';
  return `${category || 'Expense'} A/c`;
};

const mapPaymentToCreditLedger = (method: string, branchCode: string): string => {
  if (method === 'Physical_Cash') {
    return `Cash on Hand - ${branchCode || 'ASI'} A/c`;
  }
  return `UPI Current A/c - ${branchCode || 'ASI'}`;
};

/**
 * Generates a Tally Prime CSV with Compound / Multi-Debit Ledger Entries & Exact Department Tracking.
 */
export function generateTallyExportCSV(
  vouchers: ExpenseVoucher[],
  splitsMap?: Record<string, any[]>
): string {
  const headers = [
    'Voucher Date (DD-MM-YYYY)',
    'Voucher Type',
    'Voucher Number',
    'Debit Ledger (Expense Head)',
    'Debit Amount (INR)',
    'Credit Ledger (Payment Source)',
    'Credit Amount (INR)',
    'Cost Centre (Showroom Branch)',
    'Department',
    'Paid To (Beneficiary)',
    'Staff Code',
    'Bill Reference No',
    'Payment Mode',
    'Narration / Audit Remarks',
  ];

  // Exclude Advance_Settlement vouchers from Tally export (original debit happened at advance disbursement)
  const validVouchers = vouchers.filter((v) =>
    (v.status === 'Approved' || v.status === undefined) &&
    v.payment_type !== 'Advance_Settlement'
  );

  const rows: string[] = [];

  validVouchers.forEach((v) => {
    const formattedDate = formatDisplayDMY(v.payment_date);
    const creditLedger = mapPaymentToCreditLedger(v.payment_method, v.branch_code);
    const costCentre = `Showroom ${v.branch_code || 'ASI'}`;
    const paymentModeStr = v.payment_method === 'Physical_Cash' ? 'Cash' : 'UPI';
    const splits = extractAllSplitsFromVoucher(v, splitsMap);

    if (splits.length > 0) {
      splits.forEach((s, idx: number) => {
        const splitCategory = s.categoryName || v.category_name;
        const splitDebitLedger = mapCategoryToDebitLedger(splitCategory);
        const splitPayee = s.staffName || v.recipient_name;
        const splitCode = s.staffCode || '';
        const splitDept = s.departmentName || v.department_name || '';
        const splitBillRef = s.billNumber || v.bill_number || '';
        const splitAmt = Number(s.amount) || 0;
        const splitNarration = sanitizeCsvCell(
          `Being payment of INR ${splitAmt} to ${splitPayee}${splitCode ? ` (${splitCode})` : ''} - Dept: ${splitDept} for ${splitCategory} (Voucher #${formatVoucherNumber(v.voucher_number)})`
        );

        rows.push([
          `"${formattedDate}"`,
          `"Payment"`,
          `"${formatVoucherNumber(v.voucher_number)}"`,
          `"${splitDebitLedger}"`,
          splitAmt,
          idx === 0 ? `"${creditLedger}"` : `""`,
          idx === 0 ? Number(v.total_amount) || 0 : `""`,
          `"${costCentre}"`,
          `"${sanitizeCsvCell(splitDept)}"`,
          `"${sanitizeCsvCell(splitPayee)}"`,
          `"${sanitizeCsvCell(splitCode)}"`,
          `"${sanitizeCsvCell(splitBillRef)}"`,
          `"${paymentModeStr}"`,
          `"${splitNarration}"`,
        ].join(','));
      });
    } else {
      const debitLedger = mapCategoryToDebitLedger(v.category_name);
      const payee = sanitizeCsvCell(v.recipient_name || '');
      const staffCode = sanitizeCsvCell(v.requested_by_staff_code || '');
      const deptName = sanitizeCsvCell(v.department_name || '');
      const billRef = sanitizeCsvCell(v.bill_number || '');
      const rawRemarks = v.remarks ? ` - ${v.remarks}` : '';
      const billInfo = v.bill_number ? ` (Bill Ref: ${v.bill_number})` : '';
      const formattedNarration = sanitizeCsvCell(
        `Being payment of INR ${v.total_amount} made to ${v.recipient_name} for ${v.category_name}${billInfo}${rawRemarks}`
      );

      rows.push([
        `"${formattedDate}"`,
        `"Payment"`,
        `"${formatVoucherNumber(v.voucher_number)}"`,
        `"${debitLedger}"`,
        Number(v.total_amount) || 0,
        `"${creditLedger}"`,
        Number(v.total_amount) || 0,
        `"${costCentre}"`,
        `"${deptName}"`,
        `"${payee}"`,
        `"${staffCode}"`,
        `"${billRef}"`,
        `"${paymentModeStr}"`,
        `"${formattedNarration}"`,
      ].join(','));
    }
  });

  return 'data:text/csv;charset=utf-8,\uFEFF' + [headers.join(','), ...rows].join('\n');
}
