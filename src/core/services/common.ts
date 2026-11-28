import type { Ctx } from '../context';
import { today as realToday, assert } from '../util';
import { sysAccount, type ResidentRef } from '../ledger';

export function todayOf(ctx: Ctx) {
  return ctx.now ? ctx.now() : realToday();
}

export function getSetting<T = any>(ctx: Ctx, key: string, fallback?: T): T {
  const v = ctx.db.value<string>('SELECT value FROM settings WHERE key=?', [key]);
  if (v === null || v === undefined) return fallback as T;
  try { return JSON.parse(v); } catch { return v as any; }
}

export function setSetting(ctx: Ctx, key: string, value: any) {
  ctx.db.run('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)', [key, JSON.stringify(value)]);
}

export function audit(ctx: Ctx, action: string, entity_type: string, entity_id: number | null, detail?: any) {
  ctx.db.insert('audit_log', { user_id: ctx.userId, action, entity_type, entity_id, detail: detail ? JSON.stringify(detail) : null });
}

export function requireRow<T = any>(ctx: Ctx, table: string, id: number, label = 'Record'): T {
  const r = ctx.db.get<T>(`SELECT * FROM ${table} WHERE id=?`, [id]);
  assert(r, `${label} not found`);
  return r;
}

/** Pick only allowed keys from an incoming payload. */
export function pick<T extends Record<string, any>>(src: T, keys: string[]): Partial<T> {
  const o: any = {};
  for (const k of keys) if (k in src) o[k] = src[k] === '' ? null : src[k];
  return o;
}

export function save(ctx: Ctx, table: string, data: Record<string, any>, keys: string[]): number {
  const row = pick(data, keys);
  if (data.id) {
    ctx.db.update(table, data.id, row);
    audit(ctx, 'update', table, data.id);
    return data.id;
  }
  const id = ctx.db.insert(table, row);
  audit(ctx, 'create', table, id);
  return id;
}

export const NAME_SQL = (a: string) => `TRIM(COALESCE(NULLIF(TRIM(COALESCE(${a}.first_name,'') || ' ' || COALESCE(${a}.last_name,'')),''), ${a}.company_name, ''))`;

export interface AgingRow { current: number; d30: number; d60: number; d90: number; total: number }

/** FIFO aging of the receivable for a lease/ownership account. */
export function aging(ctx: Ctx, ref: ResidentRef, asOf: string): AgingRow {
  const ar = sysAccount(ctx, 'AR');
  const col = ref.lease_id ? 't.lease_id' : 't.ownership_account_id';
  const id = ref.lease_id ?? ref.ownership_account_id;
  const rows = ctx.db.all<{ date: string; due: string; amt: number }>(
    `SELECT t.date, COALESCE(t.due_date,t.date) due, SUM(l.amount_cents) amt FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id
     WHERE ${col}=? AND t.is_void=0 AND l.gl_account_id=? AND t.date<=? GROUP BY t.id ORDER BY t.date, t.id`,
    [id, ar, asOf],
  );
  const charges = rows.filter((r) => r.amt > 0).map((r) => ({ ...r }));
  let credit = -rows.filter((r) => r.amt < 0).reduce((s, r) => s + r.amt, 0);
  for (const c of charges) {
    const use = Math.min(credit, c.amt);
    c.amt -= use;
    credit -= use;
  }
  const out: AgingRow = { current: 0, d30: 0, d60: 0, d90: 0, total: 0 };
  const asOfMs = Date.parse(asOf);
  for (const c of charges) {
    if (!c.amt) continue;
    const days = Math.floor((asOfMs - Date.parse(c.due)) / 86400000);
    if (days <= 30) out.current += c.amt;
    else if (days <= 60) out.d30 += c.amt;
    else if (days <= 90) out.d60 += c.amt;
    else out.d90 += c.amt;
  }
  out.total = out.current + out.d30 + out.d60 + out.d90 - credit;
  return out;
}

/** Merge-field rendering used by email/letter templates. */
export function renderTemplate(text: string, fields: Record<string, any>) {
  return (text || '').replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (_, k) => (fields[k] !== undefined && fields[k] !== null ? String(fields[k]) : ''));
}
