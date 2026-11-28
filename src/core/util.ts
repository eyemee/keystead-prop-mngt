// Shared date/money helpers (isomorphic: used by core and renderer)

export function today(): string {
  return toISO(new Date());
}

export function toISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseISO(s: string): Date {
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDays(s: string, n: number): string {
  const d = parseISO(s);
  d.setDate(d.getDate() + n);
  return toISO(d);
}

/** Adds months, clamping the day to the end of the target month. */
export function addMonths(s: string, n: number, preferredDay?: number): string {
  const d = parseISO(s);
  const day = preferredDay ?? d.getDate();
  const target = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(day, last));
  return toISO(target);
}

export function daysBetween(a: string, b: string): number {
  return Math.round((parseISO(b).getTime() - parseISO(a).getTime()) / 86400000);
}

export function startOfMonth(s: string): string {
  return s.slice(0, 8) + '01';
}

export function endOfMonth(s: string): string {
  const d = parseISO(s);
  return toISO(new Date(d.getFullYear(), d.getMonth() + 1, 0));
}

export function nextOccurrence(date: string, frequency: string, anchorDay?: number): string {
  switch (frequency) {
    case 'Weekly': return addDays(date, 7);
    case 'Every two weeks': return addDays(date, 14);
    case 'Monthly': return addMonths(date, 1, anchorDay);
    case 'Quarterly': return addMonths(date, 3, anchorDay);
    case 'Every six months': return addMonths(date, 6, anchorDay);
    case 'Yearly': return addMonths(date, 12, anchorDay);
    default: return '9999-12-31';
  }
}

/** Parse a user-entered dollar amount ("$1,234.50") to integer cents. */
export function toCents(v: string | number | null | undefined): number {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return Math.round(v * 100);
  const neg = /^\s*\(.*\)\s*$/.test(v) || v.trim().startsWith('-');
  const n = parseFloat(v.replace(/[^0-9.]/g, ''));
  if (isNaN(n)) return 0;
  return Math.round(n * 100) * (neg ? -1 : 1);
}

export function fmtMoney(cents: number | null | undefined, opts: { parens?: boolean } = {}): string {
  const c = Number(cents || 0);
  const s = (Math.abs(c) / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  if (c < 0) return opts.parens ? `(${s})` : `-${s}`;
  return s;
}

export function centsToInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '';
  return (Number(cents) / 100).toFixed(2);
}

export function fmtDate(s: string | null | undefined): string {
  if (!s) return '';
  const d = parseISO(s);
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()}`;
}

export function fullName(r: { first_name?: string | null; last_name?: string | null; company_name?: string | null } | null | undefined): string {
  if (!r) return '';
  const n = [r.first_name, r.last_name].filter(Boolean).join(' ').trim();
  return n || r.company_name || '';
}

export function monthKey(s: string) {
  return s.slice(0, 7);
}

export class AppError extends Error {
  constructor(message: string, public code = 'BAD_REQUEST') {
    super(message);
  }
}

export function assert(cond: any, message: string): asserts cond {
  if (!cond) throw new AppError(message);
}
