/**
 * ==============================================================================
 * ASOPALAV ERP — EXACT PENNY-TO-PENNY (PAISE) ARITHMETIC & LEDGER CLASSIFICATION
 * ==============================================================================
 * Eliminates JavaScript IEEE-754 floating-point drift (e.g. 0.1 + 0.2 !== 0.3)
 * across large financial aggregations and standardizes Opening Entry detection.
 * ==============================================================================
 */

export function toPaise(amount: number | string | null | undefined): number {
  const num = Number(amount);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function fromPaise(paise: number): number {
  if (!Number.isFinite(paise)) return 0;
  return Math.round(paise) / 100;
}

export function roundINR(amount: number | string | null | undefined): number {
  return fromPaise(toPaise(amount));
}

export function sumINR(values: Array<number | string | null | undefined>): number {
  let totalPaise = 0;
  for (let i = 0; i < values.length; i++) {
    totalPaise += toPaise(values[i]);
  }
  return fromPaise(totalPaise);
}

export function addINR(a: number | string | null | undefined, b: number | string | null | undefined): number {
  return fromPaise(toPaise(a) + toPaise(b));
}

export function subINR(a: number | string | null | undefined, b: number | string | null | undefined): number {
  return fromPaise(toPaise(a) - toPaise(b));
}

/**
 * Single canonical check for seed/opening-balance entries so Dashboard,
 * Treasury, MoneyTrail, and DailyCashBalance agree penny-for-penny.
 */
export function isOpeningBalanceEntry(entry: {
  reference_number?: string | null;
  remarks?: string | null;
} | null | undefined): boolean {
  if (!entry) return false;
  if (entry.reference_number === 'FLT-869729') return true;
  const rem = entry.remarks || '';
  return rem.includes('Opening Cash Balance') || rem.includes('Oct Month Opening Balance');
}
