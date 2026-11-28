import type { Ctx } from '../context';
import { addDays, addMonths, daysBetween } from '../util';
import { todayOf, NAME_SQL, getSetting } from './common';
import * as L from '../ledger';
import { leaseLabel } from './rentals';
import { renewals } from './leasing';
import { tasks, workOrders } from './maintenance';
import { banking, bills } from './accounting';
import { reports } from './reports';

export const dashboard = {
  /** Everything the home dashboard needs in one round-trip. */
  summary(ctx: Ctx) {
    const t = todayOf(ctx);
    const unitCount = ctx.db.value<number>("SELECT COUNT(*) FROM units u JOIN properties p ON p.id=u.property_id WHERE u.is_active=1 AND p.is_active=1 AND p.category<>'Association'");
    const occupied = ctx.db.value<number>("SELECT COUNT(DISTINCT u.id) FROM units u JOIN properties p ON p.id=u.property_id JOIN leases l ON l.unit_id=u.id WHERE u.is_active=1 AND p.is_active=1 AND p.category<>'Association' AND l.status='Active'");
    const aged = reports.run(ctx, { id: 'aged_receivables', params: { as_of: t } });
    const exp = renewals.expiring(ctx, { days: 90 });
    const buckets = { '0-30 days': 0, '31-60 days': 0, '61-90 days': 0, Expired: 0 } as Record<string, number>;
    for (const e of exp) buckets[e.bucket] = (buckets[e.bucket] || 0) + 1;
    const openTasks = tasks.list(ctx, { view: 'Open' });
    const myTasks = openTasks.filter((x) => x.assigned_user_id === ctx.userId);
    const incoming = openTasks.filter((x) => x.task_type !== 'To do' && x.status === 'New');
    const overdue = openTasks.filter((x) => x.is_overdue);
    const wo = workOrders.list(ctx, { status: 'Open' });
    const applications = ctx.db.all(`SELECT a.*, ${NAME_SQL('c')} name, u.unit_number, pr.name property_name FROM applicants a JOIN contacts c ON c.id=a.contact_id LEFT JOIN units u ON u.id=a.unit_id LEFT JOIN properties pr ON pr.id=u.property_id WHERE a.status IN ('New','Undecided') ORDER BY a.application_date DESC LIMIT 8`);
    const vacant = ctx.db.value<number>("SELECT COUNT(*) FROM units u JOIN properties p ON p.id=u.property_id WHERE u.is_active=1 AND p.is_active=1 AND p.category<>'Association' AND NOT EXISTS(SELECT 1 FROM leases l WHERE l.unit_id=u.id AND l.status='Active')");
    const listed = ctx.db.value<number>("SELECT COUNT(*) FROM listings li JOIN units u ON u.id=li.unit_id WHERE li.is_published=1 AND NOT EXISTS(SELECT 1 FROM leases l WHERE l.unit_id=u.id AND l.status='Active' AND l.move_out_date IS NULL)");
    const und = banking.undepositedFunds(ctx);
    const openBills = bills.list(ctx, { status: 'Unpaid' });
    const recentPayments = ctx.db.all("SELECT t.* FROM transactions t WHERE t.type='Payment' AND t.is_void=0 ORDER BY t.date DESC, t.id DESC LIMIT 8").map((p) => ({ ...p, label: p.lease_id ? leaseLabel(ctx, p.lease_id) : p.memo }));
    const insuranceExpiring = ctx.db.all(`SELECT id, COALESCE(company_name, ${NAME_SQL('v')}) name, insurance_expiration FROM vendors v WHERE is_active=1 AND insurance_expiration IS NOT NULL AND insurance_expiration<=? ORDER BY insurance_expiration LIMIT 8`, [addDays(t, 30)]);
    const monthStart = t.slice(0, 8) + '01';
    const collectedMtd = -ctx.db.value<number>("SELECT COALESCE(SUM(l.amount_cents),0) FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id WHERE t.is_void=0 AND t.type='Payment' AND l.gl_account_id=? AND t.date>=?", [L.sysAccount(ctx, 'AR'), monthStart]);
    const chargedMtd = ctx.db.value<number>("SELECT COALESCE(SUM(l.amount_cents),0) FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id WHERE t.is_void=0 AND t.type IN ('Charge','Late fee') AND l.gl_account_id=? AND t.date>=? AND t.date<=?", [L.sysAccount(ctx, 'AR'), monthStart, t]);
    const announcementsActive = ctx.db.value<number>('SELECT COUNT(*) FROM announcements WHERE (expiration_date IS NULL OR expiration_date>=?)', [t]);
    const violationsOpen = ctx.db.value<number>("SELECT COUNT(*) FROM violations WHERE status NOT IN ('Closed','Resolved','Approved','Denied')");

    return {
      today: t,
      company: getSetting(ctx, 'company_name', ''),
      occupancy: { units: unitCount, occupied, vacant, rate: unitCount ? occupied / unitCount : 0 },
      outstanding: { total: aged.totals?.total ?? 0, current: aged.totals?.current ?? 0, d30: aged.totals?.d30 ?? 0, d60: aged.totals?.d60 ?? 0, d90: aged.totals?.d90 ?? 0, count: aged.rows.length, top: aged.rows.slice(0, 6) },
      expiring: { buckets, list: exp.slice(0, 8), count: exp.length },
      tasks: { open: openTasks.length, mine: myTasks.slice(0, 8), mineCount: myTasks.length, incoming: incoming.slice(0, 8), incomingCount: incoming.length, overdue: overdue.slice(0, 8), overdueCount: overdue.length },
      workOrders: { open: wo.length, overdue: wo.filter((w) => w.is_overdue).length, list: wo.slice(0, 8) },
      applications: { count: applications.length, list: applications },
      listings: { vacant, listed, unlisted: Math.max(0, vacant - listed) },
      banking: { undeposited_count: und.length, undeposited_cents: und.reduce((s, x) => s + x.amount_cents, 0), accounts: banking.accounts(ctx).slice(0, 5) },
      bills: { count: openBills.length, total: openBills.reduce((s, b) => s + b.remaining_cents, 0), overdue: openBills.filter((b) => b.status === 'Overdue').length },
      recentPayments,
      insuranceExpiring,
      collections: { charged: chargedMtd, collected: collectedMtd },
      announcementsActive,
      violationsOpen,
    };
  },

  search(ctx: Ctx, q: string) {
    const s = `%${(q || '').trim()}%`;
    if ((q || '').trim().length < 2) return [];
    const out: { type: string; id: number; title: string; subtitle: string; link: string }[] = [];
    ctx.db.all('SELECT id, name, address1, city, category FROM properties WHERE name LIKE ? OR address1 LIKE ? OR city LIKE ? LIMIT 8', [s, s, s]).forEach((r) => out.push({ type: r.category === 'Association' ? 'Association' : 'Property', id: r.id, title: r.name, subtitle: [r.address1, r.city].filter(Boolean).join(', '), link: r.category === 'Association' ? `/associations/${r.id}` : `/rentals/properties/${r.id}` }));
    ctx.db.all("SELECT u.id, u.unit_number, p.name FROM units u JOIN properties p ON p.id=u.property_id WHERE u.unit_number LIKE ? OR (p.name || ' ' || u.unit_number) LIKE ? LIMIT 8", [s, s]).forEach((r) => out.push({ type: 'Unit', id: r.id, title: `${r.name} - ${r.unit_number}`, subtitle: 'Unit', link: `/rentals/units/${r.id}` }));
    ctx.db.all(`SELECT id, ${NAME_SQL('c')} name, kind, email, phone FROM contacts c WHERE ${NAME_SQL('c')} LIKE ? OR email LIKE ? OR phone LIKE ? LIMIT 12`, [s, s, s]).forEach((r) => {
      const applicant = r.kind === 'Applicant' ? ctx.db.value('SELECT id FROM applicants WHERE contact_id=?', [r.id]) : null;
      const oa = r.kind === 'Association owner' ? ctx.db.value('SELECT ownership_account_id FROM ownership_account_owners WHERE contact_id=? ORDER BY id DESC', [r.id]) : null;
      out.push({ type: r.kind, id: r.id, title: r.name, subtitle: [r.email, r.phone].filter(Boolean).join(' · '), link: applicant ? `/leasing/applicants/${applicant}` : oa ? `/associations/accounts/${oa}` : `/rentals/tenants/${r.id}` });
    });
    ctx.db.all(`SELECT id, ${NAME_SQL('o')} name, email FROM rental_owners o WHERE ${NAME_SQL('o')} LIKE ? OR email LIKE ? LIMIT 8`, [s, s]).forEach((r) => out.push({ type: 'Rental owner', id: r.id, title: r.name, subtitle: r.email || '', link: `/rentals/owners/${r.id}` }));
    ctx.db.all(`SELECT id, COALESCE(company_name, ${NAME_SQL('v')}) name, category FROM vendors v WHERE company_name LIKE ? OR ${NAME_SQL('v')} LIKE ? OR email LIKE ? LIMIT 8`, [s, s, s]).forEach((r) => out.push({ type: 'Vendor', id: r.id, title: r.name, subtitle: r.category || '', link: `/maintenance/vendors/${r.id}` }));
    ctx.db.all('SELECT id, subject, status FROM tasks WHERE subject LIKE ? LIMIT 8', [s]).forEach((r) => out.push({ type: 'Task', id: r.id, title: r.subject, subtitle: r.status, link: `/tasks/${r.id}` }));
    ctx.db.all('SELECT id, title, status FROM work_orders WHERE title LIKE ? LIMIT 8', [s]).forEach((r) => out.push({ type: 'Work order', id: r.id, title: r.title, subtitle: r.status, link: `/maintenance/work-orders/${r.id}` }));
    ctx.db.all('SELECT id, type, reference, total_cents, date FROM transactions WHERE (reference LIKE ? OR memo LIKE ?) AND is_void=0 LIMIT 8', [s, s]).forEach((r) => out.push({ type: 'Transaction', id: r.id, title: `${r.type} ${r.reference || ''}`.trim(), subtitle: `${r.date} · $${(r.total_cents / 100).toFixed(2)}`, link: `/accounting/transactions/${r.id}` }));
    return out;
  },

  /** Time-series used by the Analytics hub. */
  analytics(ctx: Ctx, p: { months?: number; property_id?: number } = {}) {
    const t = todayOf(ctx);
    const n = p.months ?? 12;
    const start = addMonths(t.slice(0, 8) + '01', -(n - 1));
    const pid = p.property_id;
    const monthly = ctx.db.all(
      `SELECT strftime('%Y-%m', t.date) m, a.type, SUM(l.amount_cents) amt FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id JOIN gl_accounts a ON a.id=l.gl_account_id
       WHERE t.is_void=0 AND a.type IN ('Income','Expense') AND t.date>=? ${pid ? 'AND l.property_id=?' : ''} GROUP BY m, a.type`,
      pid ? [start, pid] : [start],
    );
    const ar = L.sysAccount(ctx, 'AR');
    const collections = ctx.db.all(
      `SELECT strftime('%Y-%m', t.date) m, SUM(CASE WHEN l.amount_cents>0 THEN l.amount_cents ELSE 0 END) charged, -SUM(CASE WHEN l.amount_cents<0 AND t.type='Payment' THEN l.amount_cents ELSE 0 END) collected
       FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id WHERE t.is_void=0 AND l.gl_account_id=? AND t.date>=? ${pid ? 'AND l.property_id=?' : ''} GROUP BY m`,
      pid ? [ar, start, pid] : [ar, start],
    );
    const months: string[] = [];
    for (let i = 0; i < n; i++) months.push(addMonths(start, i).slice(0, 7));
    const series = months.map((m) => {
      const inc = -(monthly.find((x) => x.m === m && x.type === 'Income')?.amt ?? 0);
      const exp = monthly.find((x) => x.m === m && x.type === 'Expense')?.amt ?? 0;
      const c = collections.find((x) => x.m === m);
      // occupancy at month end
      const me = addMonths(m + '-01', 1);
      const units = ctx.db.value<number>(`SELECT COUNT(*) FROM units u JOIN properties p ON p.id=u.property_id WHERE p.category<>'Association' AND u.created_at<? ${pid ? 'AND p.id=?' : ''}`, pid ? [me, pid] : [me]);
      const occ = ctx.db.value<number>(
        `SELECT COUNT(DISTINCT u.id) FROM units u JOIN properties p ON p.id=u.property_id JOIN leases l ON l.unit_id=u.id WHERE p.category<>'Association' AND l.status<>'Draft' AND l.start_date<? AND COALESCE(l.move_out_date,'9999-12-31')>=? ${pid ? 'AND p.id=?' : ''}`,
        pid ? [me, addDays(me, -1), pid] : [me, addDays(me, -1)],
      );
      return { month: m, income: inc, expense: exp, noi: inc - exp, charged: c?.charged ?? 0, collected: c?.collected ?? 0, occupancy: units ? Math.round((occ / units) * 1000) / 10 : 0 };
    });
    const byExpense = ctx.db.all(
      `SELECT a.name, SUM(l.amount_cents) amt FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id JOIN gl_accounts a ON a.id=l.gl_account_id WHERE t.is_void=0 AND a.type='Expense' AND t.date>=? ${pid ? 'AND l.property_id=?' : ''} GROUP BY a.id ORDER BY amt DESC`,
      pid ? [start, pid] : [start],
    );
    const byProperty = ctx.db.all(
      `SELECT p.id, p.name, SUM(CASE WHEN a.type='Income' THEN -l.amount_cents ELSE 0 END) income, SUM(CASE WHEN a.type='Expense' THEN l.amount_cents ELSE 0 END) expense
       FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id JOIN gl_accounts a ON a.id=l.gl_account_id JOIN properties p ON p.id=l.property_id
       WHERE t.is_void=0 AND t.date>=? GROUP BY p.id ORDER BY income DESC`,
      [start],
    );
    const woStats = ctx.db.all("SELECT status, COUNT(*) n FROM work_orders GROUP BY status");
    const avgDaysToComplete = ctx.db.value<number>("SELECT AVG(julianday(completed_at) - julianday(created_at)) FROM work_orders WHERE completed_at IS NOT NULL");
    const leaseEnds = ctx.db.all("SELECT strftime('%Y-%m', end_date) m, COUNT(*) n FROM leases WHERE status='Active' AND end_date>=? AND end_date<? GROUP BY m", [t, addMonths(t, 12)]);
    return { series, byExpense, byProperty, woStats, avgDaysToComplete: avgDaysToComplete ? Math.round(avgDaysToComplete * 10) / 10 : null, leaseEnds, from: start };
  },

  notifications(ctx: Ctx) {
    const t = todayOf(ctx);
    const items: { level: 'info' | 'warn' | 'danger'; text: string; link: string }[] = [];
    const s = dashboard.summary(ctx);
    if (s.tasks.overdueCount) items.push({ level: 'danger', text: `${s.tasks.overdueCount} overdue task(s)`, link: '/tasks?view=Overdue' });
    if (s.tasks.incomingCount) items.push({ level: 'info', text: `${s.tasks.incomingCount} new incoming request(s)`, link: '/tasks?view=Open' });
    if (s.banking.undeposited_count) items.push({ level: 'info', text: `${s.banking.undeposited_count} payment(s) waiting to be deposited`, link: '/accounting/banking/deposit' });
    if (s.bills.overdue) items.push({ level: 'warn', text: `${s.bills.overdue} overdue bill(s)`, link: '/accounting/bills?status=Overdue' });
    if (s.expiring.buckets['0-30 days']) items.push({ level: 'warn', text: `${s.expiring.buckets['0-30 days']} lease(s) expire in the next 30 days`, link: '/leasing/renewals' });
    for (const v of s.insuranceExpiring) items.push({ level: v.insurance_expiration < t ? 'danger' : 'warn', text: `${v.name}: insurance ${v.insurance_expiration < t ? 'expired' : 'expires'} ${v.insurance_expiration} (${daysBetween(t, v.insurance_expiration)} days)`, link: `/maintenance/vendors/${v.id}` });
    if (s.applications.count) items.push({ level: 'info', text: `${s.applications.count} rental application(s) awaiting decision`, link: '/leasing/applicants' });
    return items;
  },
};
