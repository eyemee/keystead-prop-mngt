/**
 * Parses a bank statement CSV export into feed lines. Handles the common layouts:
 *   Date, Description, Amount            (signed amount)
 *   Date, Description, Debit, Credit     (separate columns)
 * plus an optional Reference / Check number column. Dates may be YYYY-MM-DD or M/D/YYYY.
 */
export interface BankCsvLine { date: string; description: string; reference: string | null; amount_cents: number }

export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

function toIsoDate(s: string): string | null {
  const v = s.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(v);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  }
  return null;
}

/** "$1,234.50", "(12.00)", "-12" -> integer cents. Returns null for blank. */
export function parseAmountCents(s: string | undefined): number | null {
  if (s === undefined) return null;
  let v = s.trim();
  if (!v) return null;
  let neg = false;
  if (/^\(.*\)$/.test(v)) { neg = true; v = v.slice(1, -1); }
  v = v.replace(/[$,\s]/g, '');
  if (v.startsWith('-')) { neg = !neg; v = v.slice(1); }
  if (!/^\d+(\.\d{1,2})?$/.test(v)) throw new Error(`Invalid amount "${s}"`);
  const [whole, frac = ''] = v.split('.');
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return neg ? -cents : cents;
}

export function parseBankCsv(text: string): BankCsvLine[] {
  const rows = parseCsvRows(text);
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const find = (...names: string[]) => head.findIndex((h) => names.some((n) => h === n || h.includes(n)));
  const iDate = find('date', 'posted');
  const iDesc = find('description', 'payee', 'memo', 'name', 'details');
  const iAmt = head.findIndex((h) => h === 'amount' || h.startsWith('amount'));
  const iDebit = find('debit', 'withdrawal');
  const iCredit = find('credit', 'deposit');
  const iRef = find('reference', 'check', 'ref', 'transaction id');
  if (iDate < 0 || (iAmt < 0 && iDebit < 0 && iCredit < 0)) {
    throw new Error('CSV needs a header row with a Date column and either an Amount column or Debit/Credit columns');
  }
  const out: BankCsvLine[] = [];
  rows.slice(1).forEach((r, n) => {
    const date = toIsoDate(r[iDate] ?? '');
    if (!date) throw new Error(`Row ${n + 2}: invalid date "${r[iDate] ?? ''}"`);
    let amount: number;
    if (iAmt >= 0) amount = parseAmountCents(r[iAmt]) ?? 0;
    else amount = (parseAmountCents(r[iCredit]) ?? 0) - Math.abs(parseAmountCents(r[iDebit]) ?? 0);
    if (amount === 0) return;
    out.push({ date, description: (iDesc >= 0 ? r[iDesc] : '')?.trim() || '', reference: iRef >= 0 ? r[iRef]?.trim() || null : null, amount_cents: amount });
  });
  return out;
}
