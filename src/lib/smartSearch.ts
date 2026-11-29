/**
 * Unified A-to-Z Smart Search Utility for Asopalav ERP
 *
 * Allows any search bar in the webapp to match across every field on a record:
 * - Amounts (raw numbers like "1500", comma-formatted like "1,500" or "₹1,500", >5000, <500, 500-2000, 500..2000)
 * - Categories, departments, divisions, vendors, staff names, staff codes, usernames, approvers
 * - Voucher #, bill #, receipt #, UTR, GSTIN, branch code, remarks/notes, status
 * - Dates in YYYY-MM-DD, DD-MM-YYYY, or readable format like "18 Nov 2026"
 * - Multi-word AND matching (e.g. "mens upi", "gupta 500", "chintan Nov")
 */

const MONTH_ABBR = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const SKIP_KEYS = new Set([
  'bill_photo_urls',
  'settlement_proofs',
  'signature_image_url',
  'avatar_url',
  'lock_pin_hash',
  'password_hash',
  'denominations_breakdown',
]);

function formatAmountVariants(num: number, outStrings: string[], outNumbers: number[]) {
  if (!Number.isFinite(num)) return;
  outNumbers.push(num);
  outStrings.push(String(num));
  const rounded = Math.round(num);
  outStrings.push(String(rounded));
  try {
    outStrings.push(num.toLocaleString('en-IN'));
    outStrings.push(rounded.toLocaleString('en-IN'));
    if (!Number.isInteger(num)) {
      outStrings.push(num.toFixed(2));
    }
  } catch {
    // ignore locale fallback issues
  }
}

function appendDateVariants(val: string, outStrings: string[]) {
  const m = val.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return;
  const year = m[1];
  const monthIdx = Number(m[2]) - 1;
  const dayNum = Number(m[3]);
  const dayPad = m[3];
  if (monthIdx >= 0 && monthIdx < 12) {
    const mon = MONTH_ABBR[monthIdx];
    outStrings.push(`${dayPad} ${mon} ${year}`);
    outStrings.push(`${dayNum} ${mon} ${year}`);
    outStrings.push(`${dayPad}-${m[2]}-${year}`);
    outStrings.push(`${dayPad}/${m[2]}/${year}`);
    outStrings.push(`${mon} ${year}`);
  }
}

function collectValues(
  value: unknown,
  outStrings: string[],
  outNumbers: number[],
  depth = 0
): void {
  if (value === null || value === undefined || depth > 3) return;

  if (typeof value === 'number') {
    formatAmountVariants(value, outStrings, outNumbers);
    return;
  }

  if (typeof value === 'boolean') {
    return;
  }

  if (typeof value === 'string') {
    const s = value.trim();
    if (!s) return;
    // Skip giant base64 / data URIs / long image URLs
    if (s.startsWith('data:') || s.startsWith('http://') || s.startsWith('https://')) return;

    outStrings.push(s);

    if (s === 'Physical_Cash') outStrings.push('cash physical cash');
    else if (s === 'Online_UPI') outStrings.push('upi online upi');

    if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
      appendDateVariants(s, outStrings);
    }
    return;
  }

  if (Array.isArray(value)) {
    const limit = Math.min(value.length, 40);
    for (let i = 0; i < limit; i++) {
      collectValues(value[i], outStrings, outNumbers, depth + 1);
    }
    return;
  }

  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (SKIP_KEYS.has(k)) continue;
      collectValues(obj[k], outStrings, outNumbers, depth + 1);
    }
  }
}

function splitSearchTokens(rawQuery: string): string[] {
  const tokens: string[] = [];
  const regex = /"([^"]+)"|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(rawQuery)) !== null) {
    const tok = (match[1] ?? match[2] ?? '').trim().toLowerCase();
    if (tok) tokens.push(tok);
  }
  return tokens;
}

function matchesNumericOperator(token: string, rowNumbers: number[]): boolean | null {
  if (rowNumbers.length === 0) return null;

  // >=500, <=500, >5000, <1000 (optional ₹ / commas)
  const cmpMatch = token.match(/^(>=|<=|>|<)₹?([\d,]+(?:\.\d+)?)$/);
  if (cmpMatch) {
    const op = cmpMatch[1];
    const target = Number(cmpMatch[2].replace(/,/g, ''));
    if (!Number.isFinite(target)) return null;
    if (op === '>') return rowNumbers.some((n) => n > target);
    if (op === '>=') return rowNumbers.some((n) => n >= target);
    if (op === '<') return rowNumbers.some((n) => n < target);
    if (op === '<=') return rowNumbers.some((n) => n <= target);
  }

  // Range: 500..2000 or 500-2000 (avoid treating YYYY-MM like 2026-11 as a number range unless .. is used)
  const rangeDots = token.match(/^₹?([\d,]+(?:\.\d+)?)\.\.₹?([\d,]+(?:\.\d+)?)$/);
  const rangeDash = token.match(/^₹?([\d,]+(?:\.\d+)?)-₹?([\d,]+(?:\.\d+)?)$/);
  const rangeMatch = rangeDots || (rangeDash && !/^20\d{2}-(?:0?[1-9]|1[0-2])$/.test(token) ? rangeDash : null);
  if (rangeMatch) {
    const min = Number(rangeMatch[1].replace(/,/g, ''));
    const max = Number(rangeMatch[2].replace(/,/g, ''));
    if (Number.isFinite(min) && Number.isFinite(max)) {
      const lo = Math.min(min, max);
      const hi = Math.max(min, max);
      return rowNumbers.some((n) => n >= lo && n <= hi);
    }
  }

  return null;
}

/**
 * Matches a user search string against an arbitrary row object + optional custom searchable text.
 * - Multi-word AND logic (all space-separated terms must match anywhere on the row)
 * - Understands formatted amounts ("₹17,568" <-> "17568"), comparison queries (">5000", "500-2000"),
 *   dates ("18 nov 2026", "2026-11-18"), payment modes ("cash", "upi"), and all row fields.
 */
export function matchesSmartSearch(
  rawQuery: string,
  row: unknown,
  extraText?: string
): boolean {
  const trimmed = rawQuery.trim();
  if (!trimmed) return true;

  const tokens = splitSearchTokens(trimmed);
  if (tokens.length === 0) return true;

  const outStrings: string[] = [];
  const outNumbers: number[] = [];

  if (extraText) {
    outStrings.push(extraText);
  }
  collectValues(row, outStrings, outNumbers, 0);

  const haystack = outStrings.join(' | ').toLowerCase();
  const compactHaystack = haystack.replace(/[₹,]/g, '');

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];

    // Check comparison / range operator first
    const numericOpResult = matchesNumericOperator(tok, outNumbers);
    if (numericOpResult !== null) {
      if (numericOpResult) continue;
      // Still allow literal string match (e.g. if invoice # literally matches)
    }

    const cleanTok = tok.replace(/[₹,]/g, '');
    const textHit =
      haystack.includes(tok) ||
      (cleanTok.length > 0 && compactHaystack.includes(cleanTok));

    if (!textHit) {
      return false;
    }
  }

  return true;
}
