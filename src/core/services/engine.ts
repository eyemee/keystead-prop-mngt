import type { Ctx } from '../context';
import { addDays, nextOccurrence, parseISO, toISO } from '../util';
import { getSetting, todayOf } from './common';
import * as L from '../ledger';

/**
 * Daily processing that a hosted property-management platform runs on a schedule:
 * - lease status transitions (Future -> Active, Active -> Past after move-out)
 * - fixed-term leases rolling to month-to-month
 * - posting recurring charges / bills that are due
 * - assessing late fees after the grace period
 * Idempotent: safe to run at every app launch and on demand.
 */
export function runDaily(ctx: Ctx, asOf?: string) {
  const t = asOf || todayOf(ctx);
  const result = { activated: 0, ended: 0, rolledOver: 0, charges: 0, bills: 0, lateFees: 0 };
  ctx.db.tx(() => {
    result.activated = countRun(ctx, "UPDATE leases SET status='Active' WHERE status='Future' AND start_date<=?", [t]);
    result.ended = countRun(ctx, "UPDATE leases SET status='Past' WHERE status='Active' AND move_out_date IS NOT NULL AND move_out_date<?", [t]);
    if (getSetting(ctx, 'rollover_to_month_to_month', true)) {
      result.rolledOver = countRun(ctx, "UPDATE leases SET lease_type='At-will', renewal_status=COALESCE(renewal_status,'Month-to-month') WHERE status='Active' AND lease_type IN ('Fixed w/rollover','Fixed') AND end_date IS NOT NULL AND end_date<? AND move_out_date IS NULL", [t]);
    }
    ctx.db.run("UPDATE ownership_accounts SET status='Past' WHERE status='Active' AND date_of_sale IS NOT NULL AND date_of_sale<?", [t]);

    if (getSetting(ctx, 'auto_post_recurring', true)) {
      const due = ctx.db.all('SELECT * FROM recurring WHERE is_active=1 AND date(next_date, \'-\' || COALESCE(post_days_in_advance,0) || \' days\')<=?', [t]);
      for (const r of due) {
        let next = r.next_date;
        let guard = 0;
        const anchor = parseISO(r.next_date).getDate();
        while (guard++ < 120 && addDays(next, -(r.post_days_in_advance || 0)) <= t) {
          if (r.end_date && next > r.end_date) { ctx.db.run('UPDATE recurring SET is_active=0 WHERE id=?', [r.id]); break; }
          if (!postRecurring(ctx, r, next)) break;
          if (r.kind === 'Bill') result.bills++; else result.charges++;
          next = nextOccurrence(next, r.frequency, r.frequency === 'Monthly' || r.frequency === 'Quarterly' || r.frequency === 'Yearly' || r.frequency === 'Every six months' ? anchor : undefined);
          ctx.db.run('UPDATE recurring SET next_date=? WHERE id=?', [next, r.id]);
          if (r.frequency === 'One time') { ctx.db.run('UPDATE recurring SET is_active=0 WHERE id=?', [r.id]); break; }
        }
      }
    }
    result.lateFees = assessLateFees(ctx, t);
  });
  ctx.db.run("INSERT OR REPLACE INTO meta(key,value) VALUES('last_daily_run', ?)", [new Date().toISOString()]);
  return result;
}

function countRun(ctx: Ctx, sql: string, params: any[]) {
  ctx.db.run(sql, params);
  return ctx.db.value<number>('SELECT changes()');
}

function postRecurring(ctx: Ctx, r: any, date: string): boolean {
  if (r.lease_id) {
    const lease = ctx.db.get('SELECT status, move_out_date FROM leases WHERE id=?', [r.lease_id]);
    if (!lease || lease.status === 'Draft' || lease.status === 'Past') return false;
    if (lease.move_out_date && date > lease.move_out_date) return false;
  }
  if (r.ownership_account_id) {
    const oa = ctx.db.get('SELECT status FROM ownership_accounts WHERE id=?', [r.ownership_account_id]);
    if (!oa || oa.status !== 'Active') return false;
  }
  const ref = { lease_id: r.lease_id, ownership_account_id: r.ownership_account_id };
  if (r.kind === 'Charge') L.postCharge(ctx, ref, { date, due_date: date, gl_account_id: r.gl_account_id, amount_cents: r.amount_cents, memo: r.memo || 'Recurring charge', recurring_id: r.id });
  else if (r.kind === 'Credit') L.postCredit(ctx, ref, { date, gl_account_id: r.gl_account_id, amount_cents: r.amount_cents, memo: r.memo || 'Recurring credit' });
  else if (r.kind === 'Bill') L.createBill(ctx, { vendor_id: r.vendor_id, date, due_date: addDays(date, 15), memo: r.memo || 'Recurring bill', recurring_id: r.id, lines: [{ gl_account_id: r.gl_account_id, property_id: r.property_id, unit_id: r.unit_id, amount_cents: r.amount_cents, memo: r.memo }] });
  return true;
}

function assessLateFees(ctx: Ctx, t: string): number {
  if (!getSetting(ctx, 'late_fee_enabled', true)) return 0;
  const grace = Number(getSetting(ctx, 'late_fee_grace_days', 5));
  const type = getSetting<string>(ctx, 'late_fee_type', 'Flat');
  const flat = Number(getSetting(ctx, 'late_fee_amount', 5000));
  const pct = Number(getSetting(ctx, 'late_fee_percent', 5));
  const max = Number(getSetting(ctx, 'late_fee_max_cents', 0));
  const lateAcct = L.sysAccount(ctx, 'LATE_FEE_INCOME');
  const today = parseISO(t);
  const period = t.slice(0, 7);
  let n = 0;
  const leases = ctx.db.all("SELECT * FROM leases WHERE status='Active' AND COALESCE(late_fee_exempt,0)=0");
  for (const l of leases) {
    const last = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
    const dueDate = toISO(new Date(today.getFullYear(), today.getMonth(), Math.min(l.rent_due_day, last)));
    if (dueDate < l.start_date) continue;
    if (addDays(dueDate, grace) >= t) continue;
    if (ctx.db.value('SELECT id FROM late_fee_log WHERE lease_id=? AND period=?', [l.id, period])) continue;
    // only charge if a rent charge for this period exists and the balance (as of the grace date) is still owed
    const rentCharged = ctx.db.value("SELECT id FROM transactions WHERE lease_id=? AND is_void=0 AND type='Charge' AND recurring_id IS NOT NULL AND date<=? AND date>=?", [l.id, dueDate, period + '-01']);
    if (!rentCharged) continue;
    const bal = L.residentBalance(ctx, { lease_id: l.id });
    if (bal <= 0) continue;
    let fee = type === 'Percent' ? Math.round((l.rent_cents * pct) / 100) : flat;
    if (max > 0) fee = Math.min(fee, max);
    if (fee <= 0) continue;
    const id = L.postCharge(ctx, { lease_id: l.id }, { date: t, gl_account_id: lateAcct, amount_cents: fee, memo: `Late fee for ${period}`, type: 'Late fee' });
    ctx.db.insert('late_fee_log', { lease_id: l.id, period, transaction_id: id });
    n++;
  }
  return n;
}
