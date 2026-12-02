import type { Ctx } from '../context';
import { addDays, addMonths, assert, daysBetween } from '../util';
import { todayOf, NAME_SQL, getSetting } from './common';
import * as L from '../ledger';
import { leaseLabel } from './rentals';
import { renewals } from './leasing';
import { tasks, workOrders } from './maintenance';
import { banking, bills } from './accounting';
import { reports } from './reports';
import { leaseInsuranceStatus } from './insurance';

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

    // Renters insurance: one category per active lease
    const ins = { msi: 0, third_party: 0, uninsured_required: 0, uninsured_not_required: 0, total: 0 };
    for (const r of leaseInsuranceStatus(ctx, t)) {
      ins.total++;
      if (r.category === 'MSI') ins.msi++;
      else if (r.category === 'Third party') ins.third_party++;
      else if (r.category === 'Uninsured required') ins.uninsured_required++;
      else ins.uninsured_not_required++;
    }

    // Rental listings: occupancy (active lease) x listed (published listing)
    const lst = ctx.db.get<Record<string, number>>(
      `SELECT COUNT(*) total,
         SUM(CASE WHEN NOT occ AND NOT listed THEN 1 ELSE 0 END) vacant_unlisted,
         SUM(CASE WHEN NOT occ AND listed THEN 1 ELSE 0 END) vacant_listed,
         SUM(CASE WHEN occ AND NOT listed THEN 1 ELSE 0 END) occupied_unlisted,
         SUM(CASE WHEN occ AND listed THEN 1 ELSE 0 END) occupied_listed
       FROM (SELECT u.id,
               EXISTS(SELECT 1 FROM leases l WHERE l.unit_id=u.id AND l.status='Active') occ,
               EXISTS(SELECT 1 FROM listings li WHERE li.unit_id=u.id AND li.is_published=1) listed
             FROM units u JOIN properties p ON p.id=u.property_id WHERE u.is_active=1 AND p.is_active=1 AND p.category<>'Association')`,
    );

    // Rental applications received in the last 30 days, by status
    const since = addDays(t, -30);
    const appRows = ctx.db.all(
      `SELECT a.id, a.status, COALESCE(a.application_date, substr(a.created_at,1,10)) application_date, ${NAME_SQL('c')} name, u.unit_number, pr.name property_name
       FROM applicants a JOIN contacts c ON c.id=a.contact_id LEFT JOIN units u ON u.id=a.unit_id LEFT JOIN properties pr ON pr.id=u.property_id
       WHERE a.status IN ('New','Undecided','Approved') AND COALESCE(a.application_date, substr(a.created_at,1,10))>=?
       ORDER BY 3 DESC, a.id DESC`,
      [since],
    );
    const appTab = (st: string) => { const all = appRows.filter((a) => a.status === st); return { count: all.length, list: all.slice(0, 5) }; };

    // Association owner balances
    const assoc = reports.run(ctx, { id: 'association_balances', params: { as_of: t } });

    // Association violations (architectural requests excluded)
    const unresolved = ctx.db.all(
      `SELECT v.id, v.title, v.status, v.due_date, v.reported_date, pr.name property_name, u.unit_number
       FROM violations v JOIN properties pr ON pr.id=v.property_id LEFT JOIN units u ON u.id=v.unit_id
       WHERE v.kind='Violation' AND v.status NOT IN ('Resolved','Closed')
       ORDER BY COALESCE(v.reported_date, v.created_at), v.id`,
    );
    const overdueViolations = unresolved.filter((v) => v.due_date && v.due_date < t);

    // Bank feed: unmatched imported lines
    const unmatched = ctx.db.all(
      `SELECT b.id, b.date, b.description, b.reference, b.amount_cents, a.name bank_account_name
       FROM bank_transactions b JOIN gl_accounts a ON a.id=b.bank_account_id WHERE b.status='Unmatched' ORDER BY b.date DESC, b.id DESC`,
    );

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
      insurance: ins,
      listingSummary: {
        total: lst?.total ?? 0,
        vacant_unlisted: lst?.vacant_unlisted ?? 0, vacant_listed: lst?.vacant_listed ?? 0,
        occupied_unlisted: lst?.occupied_unlisted ?? 0, occupied_listed: lst?.occupied_listed ?? 0,
      },
      applicationTabs: { New: appTab('New'), Undecided: appTab('Undecided'), Approved: appTab('Approved') },
      associationBalances: { total: assoc.totals?.total ?? 0, count: assoc.rows.length, top: assoc.rows.slice(0, 5) },
      violations: { unresolved: unresolved.slice(0, 5), unresolvedCount: unresolved.length, overdue: overdueViolations.slice(0, 5), overdueCount: overdueViolations.length },
      bankFeed: { count: unmatched.length, total: unmatched.reduce((s, b) => s + b.amount_cents, 0), list: unmatched.slice(0, 5) },
    };
  },

  /**
   * Recent activity across the account between two dates (inclusive), newest first.
   * Loaded on demand from the dashboard.
   */
  listActivity(ctx: Ctx, p: { from?: string; to?: string } = {}) {
    const to = p.to || todayOf(ctx);
    const from = p.from || addDays(to, -6);
    assert(from <= to, 'The start date must be on or before the end date');
    type Ev = { at: string; kind: string; title: string; detail: string; link: string; amount_cents?: number };
    const out: Ev[] = [];
    const range = [from, to];
    ctx.db.all(
      `SELECT id, type, date, reference, memo, total_cents, lease_id, ownership_account_id FROM transactions
       WHERE is_void=0 AND type NOT IN ('Charge','Management fee') AND date BETWEEN ? AND ? ORDER BY date DESC, id DESC LIMIT 150`, range,
    ).forEach((r) => out.push({
      at: r.date, kind: r.type,
      title: r.lease_id ? leaseLabel(ctx, r.lease_id) : r.memo || r.type,
      detail: [r.type, r.reference ? `#${r.reference}` : null].filter(Boolean).join(' '),
      link: r.lease_id ? `/leases/${r.lease_id}` : r.ownership_account_id ? `/associations/accounts/${r.ownership_account_id}` : `/accounting/transactions/${r.id}`,
      amount_cents: r.total_cents,
    }));
    ctx.db.all(
      `SELECT a.id, COALESCE(a.application_date, substr(a.created_at,1,10)) d, ${NAME_SQL('c')} name FROM applicants a JOIN contacts c ON c.id=a.contact_id
       WHERE COALESCE(a.application_date, substr(a.created_at,1,10)) BETWEEN ? AND ?`, range,
    ).forEach((r) => out.push({ at: r.d, kind: 'Application', title: r.name, detail: 'Rental application received', link: `/leasing/applicants/${r.id}` }));
    ctx.db.all('SELECT id, subject, created_at, task_type FROM tasks WHERE substr(created_at,1,10) BETWEEN ? AND ?', range)
      .forEach((r) => out.push({ at: r.created_at, kind: 'Task', title: r.subject, detail: `${r.task_type} created`, link: `/tasks/${r.id}` }));
    ctx.db.all('SELECT id, title, created_at, status FROM work_orders WHERE substr(created_at,1,10) BETWEEN ? AND ?', range)
      .forEach((r) => out.push({ at: r.created_at, kind: 'Work order', title: r.title, detail: `Work order · ${r.status}`, link: `/maintenance/work-orders/${r.id}` }));
    ctx.db.all('SELECT id, title, COALESCE(reported_date, substr(created_at,1,10)) d, kind FROM violations WHERE COALESCE(reported_date, substr(created_at,1,10)) BETWEEN ? AND ?', range)
      .forEach((r) => out.push({ at: r.d, kind: r.kind, title: r.title, detail: `${r.kind} reported`, link: r.kind === 'Violation' ? '/associations/violations' : '/associations/architectural' }));
    const channelLink: Record<string, string> = { Email: '/communication/email', Letter: '/communication/letters', Text: '/communication/texts', Phone: '/communication/phone' };
    ctx.db.all('SELECT id, channel, subject, recipient_name, sent_at, direction FROM messages WHERE substr(sent_at,1,10) BETWEEN ? AND ?', range)
      .forEach((r) => {
        const who = `${r.channel} ${r.direction === 'Incoming' ? 'from' : 'to'} ${r.recipient_name || 'contact'}`;
        out.push({ at: r.sent_at, kind: r.channel, title: r.subject || who, detail: who, link: channelLink[r.channel] ?? '/communication/email' });
      });
    ctx.db.all('SELECT id, lease_id, source, provider, created_at FROM insurance_policies WHERE substr(created_at,1,10) BETWEEN ? AND ?', range)
      .forEach((r) => out.push({ at: r.created_at, kind: 'Insurance', title: leaseLabel(ctx, r.lease_id), detail: `${r.source} renters insurance policy added${r.provider ? ` (${r.provider})` : ''}`, link: `/leases/${r.lease_id}` }));
    out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    return { from, to, items: out.slice(0, 200), total: out.length };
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
      const units = ctx.db.value<number>(`SELECT COUNT(*) FROM units u JOIN properties p ON p.id=u.property_id WHERE p.category<>'Association' AND u.is_active=1 ${pid ? 'AND p.id=?' : ''}`, pid ? [pid] : []);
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
