import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { toPaise, fromPaise, roundINR, sumINR, addINR, subINR, isOpeningBalanceEntry } from '@/lib/moneyMath';
import { calculateDailyCashBalances } from '@/lib/dailyCashBalance';
import { sanitizeCsvCell, generateComprehensiveVoucherCSV, generateTallyExportCSV } from '@/lib/exportService';
import { normalizeBranchCode, normalizeBranchId, normalizeDateToYMD } from '@/lib/utils';
import { ExpenseVoucher, WalletLedger } from '@/types/database';
import { issueSessionToken, verifySessionToken } from '../../../api/_authToken';

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      out.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe('Asopalav ERP — Paise Money Math', () => {
  it('eliminates IEEE-754 floating-point drift', () => {
    expect(addINR(0.1, 0.2)).toBe(0.3);
    expect(subINR(100000, 4.04)).toBe(99995.96);
    expect(roundINR(199.9949)).toBe(199.99);
    expect(sumINR(Array.from({ length: 1000 }, () => 0.01))).toBe(10);
    expect(toPaise('4250.75')).toBe(425075);
    expect(fromPaise(425075)).toBe(4250.75);
  });

  it('detects seed opening balance entries consistently', () => {
    expect(isOpeningBalanceEntry({ reference_number: 'FLT-869729', remarks: 'Cash' })).toBe(true);
    expect(isOpeningBalanceEntry({ reference_number: 'FLT-111111', remarks: 'Oct Month Opening Balance' })).toBe(true);
    expect(isOpeningBalanceEntry({ reference_number: 'ASI-001', remarks: 'Tea & Snacks' })).toBe(false);
  });
});

describe('Asopalav ERP — IST Normalization & Daily Cash Reconstruction', () => {
  it('normalizes branch IDs & codes deterministically', () => {
    expect(normalizeBranchCode('aellp-asi')).toBe('ASI');
    expect(normalizeBranchCode('AP')).toBe('AP');
    expect(normalizeBranchId('asi')).toBe('Aellp-ASI');
    expect(normalizeBranchId('ALL')).toBe('ALL');
  });

  it('converts UTC ISO strings during IST midnight rollover correctly', () => {
    // 2026-12-20T19:00:00.000Z === 2026-12-21 00:30:00 IST
    expect(normalizeDateToYMD('2026-12-20T19:00:00.000Z')).toBe('2026-12-21');
  });

  it('reconstructs multi-day Cash drawer opening/closing penny-for-penny without UPI bleed', () => {
    const ledger: WalletLedger[] = [
      {
        id: '1',
        ledger_sequence: 1,
        branch_id: 'Aellp-ASI',
        branch_code: 'ASI',
        wallet_type: 'Cash',
        transaction_type: 'Float_Topup',
        reference_number: 'FLT-100001',
        debit_amount: 0,
        credit_amount: 10000,
        running_balance: 110000,
        remarks: 'Safe injection',
        cashier_name: 'Cashier',
        created_at: '2026-12-19T10:00:00+05:30',
      },
      {
        id: '2',
        ledger_sequence: 2,
        branch_id: 'Aellp-ASI',
        branch_code: 'ASI',
        wallet_type: 'UPI',
        transaction_type: 'Expense_Voucher',
        reference_number: 'ASI-1',
        debit_amount: 2500,
        credit_amount: 0,
        running_balance: 240155,
        remarks: 'UPI Vendor',
        cashier_name: 'Cashier',
        created_at: '2026-12-19T12:00:00+05:30',
      },
      {
        id: '3',
        ledger_sequence: 3,
        branch_id: 'Aellp-ASI',
        branch_code: 'ASI',
        wallet_type: 'Cash',
        transaction_type: 'Expense_Voucher',
        reference_number: 'ASI-2',
        debit_amount: 1500.25,
        credit_amount: 0,
        running_balance: 108499.75,
        remarks: 'Courier',
        cashier_name: 'Cashier',
        created_at: '2026-12-20T11:00:00+05:30',
      },
    ];

    const summary = calculateDailyCashBalances(ledger, 108499.75, '2026-12-19', '2026-12-20');
    expect(summary.periodInflows).toBe(10000);
    expect(summary.periodOutflows).toBe(1500.25);
    expect(summary.periodClosing).toBe(108499.75);
    expect(summary.periodOpening).toBe(100000);
  });
});

describe('Asopalav ERP — CSV & Tally Export Security', () => {
  it('neutralizes formula injection payloads cleanly', () => {
    expect(sanitizeCsvCell('=CMD("calc")')).toBe(`'=CMD(""calc"")`);
    expect(sanitizeCsvCell('+SUM(A1:A2)')).toBe(`'+SUM(A1:A2)`);
    expect(sanitizeCsvCell('@HYPERLINK')).toBe(`'@HYPERLINK`);
    expect(sanitizeCsvCell('Clean Vendor')).toBe('Clean Vendor');
  });

  it('excludes Advance_Settlement from Tally export to prevent double-counting', () => {
    const vouchers: ExpenseVoucher[] = [
      {
        id: 'v1',
        voucher_number: 'ASI-101',
        branch_id: 'Aellp-ASI',
        branch_code: 'ASI',
        payment_date: '2026-12-20',
        payment_type: 'Shop_Vendor',
        payment_method: 'Physical_Cash',
        total_amount: 500,
        recipient_name: 'Paper Mart',
        category_name: 'Printing & Stationery',
        remarks: 'Receipt rolls',
        bill_photo_urls: [],
        created_by_name: 'Cashier',
        status: 'Approved',
        created_at: '2026-12-20T10:00:00+05:30',
      },
      {
        id: 'v2',
        voucher_number: 'BILL-ADV-1',
        branch_id: 'Aellp-ASI',
        branch_code: 'ASI',
        payment_date: '2026-12-20',
        payment_type: 'Advance_Settlement',
        payment_method: 'Physical_Cash',
        total_amount: 1000,
        recipient_name: 'Ramesh',
        category_name: 'Staff Advance Settlement Bill',
        remarks: 'Settlement',
        bill_photo_urls: [],
        created_by_name: 'Cashier',
        status: 'Approved',
        created_at: '2026-12-20T11:00:00+05:30',
      },
    ];

    const tallyCsv = generateTallyExportCSV(vouchers);
    expect(tallyCsv).toContain('ASI-101');
    expect(tallyCsv).not.toContain('BILL-ADV-1');

    const masterCsv = generateComprehensiveVoucherCSV(vouchers);
    expect(masterCsv).toContain('ASI-101');
  });
});

describe('Asopalav ERP — Static Security & UTC Date Guardrails', () => {
  const srcRoot = path.resolve(process.cwd(), 'src');
  const files = collectSourceFiles(srcRoot);

  it('has ZERO UTC .toISOString().slice(0, 10) or .split("T") business-date bugs', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      if (/toISOString\(\)\.slice\(0,\s*10\)|toISOString\(\)\.split\('T'\)/.test(content)) {
        offenders.push(path.relative(process.cwd(), file));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('never reads password_hash or lock_pin_hash via client Supabase REST queries', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      if (/\.select\([^)]*(password_hash|lock_pin_hash)/.test(content)) {
        offenders.push(path.relative(process.cwd(), file));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('contains ZERO literal R2 secret credentials in client or API source', () => {
    const apiFile = path.resolve(process.cwd(), 'api/r2-presign.ts');
    const allChecked = [...files, ...(fs.existsSync(apiFile) ? [apiFile] : [])];
    const offenders: string[] = [];
    for (const file of allChecked) {
      const content = fs.readFileSync(file, 'utf8');
      if (
        content.includes('de26211b45ce57522107182dbfe2a052') ||
        content.includes('7a2a490c0719abbb3b1cfb588c17aeeccfe3cb6369bf44e62b5c93843b4ba678')
      ) {
        offenders.push(path.relative(process.cwd(), file));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('signs and verifies HMAC API session tokens and rejects tampering', () => {
    const mockEnv = { R2_SECRET_ACCESS_KEY: 'unit-test-signing-secret-only' };
    const token = issueSessionToken({ id: 'USR-XALEYE', username: 'xaleye', role_code: 'Super_Admin' }, mockEnv);
    expect(token).toBeTruthy();

    const verified = verifySessionToken(token, mockEnv);
    expect(verified?.username).toBe('xaleye');
    expect(verified?.role_code).toBe('Super_Admin');

    expect(verifySessionToken(null, mockEnv)).toBeNull();
    expect(verifySessionToken(`${token}tampered`, mockEnv)).toBeNull();
    expect(verifySessionToken(token, { R2_SECRET_ACCESS_KEY: 'wrong-secret' })).toBeNull();
  });
});
