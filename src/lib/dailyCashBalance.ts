import { ExpenseVoucher, WalletLedger } from '@/types/database';
import { format } from 'date-fns';
import { normalizeDateToYMD } from '@/lib/utils';
import { toPaise, fromPaise, isOpeningBalanceEntry } from '@/lib/moneyMath';

export interface DayCashRecord {
  date: string; // 'YYYY-MM-DD'
  displayDate: string; // '16 Oct 2026, Fri'
  opening: number;
  inflow: number;
  outflow: number;
  net: number;
  closing: number;
  count: number;
  entries: WalletLedger[];
}

export interface PeriodCashSummary {
  periodOpening: number;
  periodInflows: number;
  periodOutflows: number;
  periodNet: number;
  periodClosing: number;
  currentWalletCash: number;
  days: DayCashRecord[];
  today: {
    opening: number;
    inflow: number;
    outflow: number;
    net: number;
    closing: number;
  };
}

/**
 * Calculates exact Day-by-Day Opening and Closing Cash Balances from immutable wallet ledger entries
 * anchored to the physical verified drawer balance using integer-paise arithmetic (zero float drift)
 * and canonical IST local business dates.
 */
export function calculateDailyCashBalances(
  ledgerEntries: WalletLedger[],
  currentWalletCash: number,
  startDate?: string,
  endDate?: string,
  vouchers?: ExpenseVoucher[]
): PeriodCashSummary {
  const daysMap = new Map<
    string,
    { date: string; inflowPaise: number; outflowPaise: number; count: number; entries: WalletLedger[] }
  >();

  // 1. Process all ledger entries (both Cash and UPI entries)
  ledgerEntries.forEach((entry) => {
    const d = normalizeDateToYMD(entry.created_at);
    if (!d) return;

    if (!daysMap.has(d)) {
      daysMap.set(d, { date: d, inflowPaise: 0, outflowPaise: 0, count: 0, entries: [] });
    }
    const day = daysMap.get(d)!;
    day.entries.push(entry);

    // Only Cash wallet transactions affect drawer cash inflows and outflows
    if (entry.wallet_type !== 'UPI') {
      if (!isOpeningBalanceEntry(entry)) {
        day.inflowPaise += toPaise(entry.credit_amount);
        day.outflowPaise += toPaise(entry.debit_amount);
      }
    }
    day.count += 1;
  });

  // 2. Ensure all voucher dates exist in the timeline
  if (vouchers && vouchers.length > 0) {
    vouchers.forEach((v) => {
      const d = normalizeDateToYMD(v.payment_date || v.created_at);
      if (!d) return;
      if (!daysMap.has(d)) {
        daysMap.set(d, { date: d, inflowPaise: 0, outflowPaise: 0, count: 0, entries: [] });
      }
      const day = daysMap.get(d)!;
      if (day.entries.length === 0) {
        day.count += 1;
      }
    });
  }

  // Ensure today's date exists in the timeline
  const todayStr = format(new Date(), 'yyyy-MM-dd');
  if (!daysMap.has(todayStr)) {
    daysMap.set(todayStr, { date: todayStr, inflowPaise: 0, outflowPaise: 0, count: 0, entries: [] });
  }

  // Sort all active transaction days chronologically
  const sortedDays = Array.from(daysMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  // Compute backwards in integer paise from the current verified wallet cash balance
  let runningClosingPaise = toPaise(currentWalletCash);
  const computedDaysMap = new Map<string, DayCashRecord>();

  for (let i = sortedDays.length - 1; i >= 0; i--) {
    const day = sortedDays[i];
    const netPaise = day.inflowPaise - day.outflowPaise;
    const closingPaise = runningClosingPaise;
    const openingPaise = closingPaise - netPaise;

    let displayDate = day.date;
    try {
      const parsedDate = new Date(`${day.date}T12:00:00`);
      displayDate = format(parsedDate, 'dd MMM yyyy, EEE');
    } catch {
      // Fallback
    }

    const record: DayCashRecord = {
      date: day.date,
      displayDate,
      opening: fromPaise(openingPaise),
      inflow: fromPaise(day.inflowPaise),
      outflow: fromPaise(day.outflowPaise),
      net: fromPaise(netPaise),
      closing: fromPaise(closingPaise),
      count: day.count,
      entries: day.entries,
    };

    computedDaysMap.set(day.date, record);
    runningClosingPaise = openingPaise;
  }

  const todayRecord = computedDaysMap.get(todayStr) || {
    date: todayStr,
    displayDate: format(new Date(), 'dd MMM yyyy, EEE'),
    opening: fromPaise(toPaise(currentWalletCash)),
    inflow: 0,
    outflow: 0,
    net: 0,
    closing: fromPaise(toPaise(currentWalletCash)),
    count: 0,
    entries: [],
  };

  let filteredDays = Array.from(computedDaysMap.values()).sort((a, b) => b.date.localeCompare(a.date));

  if (startDate) {
    filteredDays = filteredDays.filter((d) => d.date >= startDate);
  }
  if (endDate) {
    filteredDays = filteredDays.filter((d) => d.date <= endDate);
  }

  let periodOpening = fromPaise(toPaise(currentWalletCash));
  let periodClosing = fromPaise(toPaise(currentWalletCash));
  let periodInflowsPaise = 0;
  let periodOutflowsPaise = 0;

  if (filteredDays.length > 0) {
    const chrono = [...filteredDays].sort((a, b) => a.date.localeCompare(b.date));
    periodOpening = chrono[0].opening;
    periodClosing = chrono[chrono.length - 1].closing;
    periodInflowsPaise = chrono.reduce((sum, d) => sum + toPaise(d.inflow), 0);
    periodOutflowsPaise = chrono.reduce((sum, d) => sum + toPaise(d.outflow), 0);
  }

  const periodInflows = fromPaise(periodInflowsPaise);
  const periodOutflows = fromPaise(periodOutflowsPaise);

  return {
    periodOpening,
    periodInflows,
    periodOutflows,
    periodNet: fromPaise(periodInflowsPaise - periodOutflowsPaise),
    periodClosing,
    currentWalletCash: fromPaise(toPaise(currentWalletCash)),
    days: filteredDays,
    today: {
      opening: todayRecord.opening,
      inflow: todayRecord.inflow,
      outflow: todayRecord.outflow,
      net: todayRecord.net,
      closing: todayRecord.closing,
    },
  };
}

export interface TreasuryDailyBreakdown {
  cash: {
    opening: number;
    inflow: number;
    outflow: number;
    closing: number;
  };
  upi: {
    opening: number;
    inflow: number;
    outflow: number;
    closing: number;
  };
  total: {
    opening: number;
    inflow: number;
    outflow: number;
    closing: number;
  };
}

export function calculateDailyTreasuryBalances(
  ledgerEntries: WalletLedger[],
  currentWalletCash: number,
  currentWalletUpi: number
): TreasuryDailyBreakdown {
  const todayStr = format(new Date(), 'yyyy-MM-dd');

  let cashInflowPaise = 0;
  let cashOutflowPaise = 0;
  let upiInflowPaise = 0;
  let upiOutflowPaise = 0;

  ledgerEntries.forEach((entry) => {
    const d = normalizeDateToYMD(entry.created_at);
    if (d !== todayStr) return;

    const creditPaise = isOpeningBalanceEntry(entry) ? 0 : toPaise(entry.credit_amount);
    const debitPaise = toPaise(entry.debit_amount);

    if (entry.wallet_type === 'UPI') {
      upiInflowPaise += creditPaise;
      upiOutflowPaise += debitPaise;
    } else {
      cashInflowPaise += creditPaise;
      cashOutflowPaise += debitPaise;
    }
  });

  const cashClosingPaise = toPaise(currentWalletCash);
  const upiClosingPaise = toPaise(currentWalletUpi);

  const cashOpeningPaise = cashClosingPaise - cashInflowPaise + cashOutflowPaise;
  const upiOpeningPaise = upiClosingPaise - upiInflowPaise + upiOutflowPaise;

  return {
    cash: {
      opening: fromPaise(cashOpeningPaise),
      inflow: fromPaise(cashInflowPaise),
      outflow: fromPaise(cashOutflowPaise),
      closing: fromPaise(cashClosingPaise),
    },
    upi: {
      opening: fromPaise(upiOpeningPaise),
      inflow: fromPaise(upiInflowPaise),
      outflow: fromPaise(upiOutflowPaise),
      closing: fromPaise(upiClosingPaise),
    },
    total: {
      opening: fromPaise(cashOpeningPaise + upiOpeningPaise),
      inflow: fromPaise(cashInflowPaise + upiInflowPaise),
      outflow: fromPaise(cashOutflowPaise + upiOutflowPaise),
      closing: fromPaise(cashClosingPaise + upiClosingPaise),
    },
  };
}
