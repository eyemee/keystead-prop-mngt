import type { Ctx } from '../context';
import { assert, addDays, daysBetween, fullName, fmtDate } from '../util';
import { aging, todayOf, NAME_SQL, requireRow } from './common';
import * as L from '../ledger';
import { leaseLabel, residentLedger } from './rentals';
import { ownershipLabel } from './associations';
import { budgets } from './accounting';

export type ColType = 'text' | 'money' | 'date' | 'number' | 'pct';
export interface Column { key: string; label: string; type?: ColType }
export interface ReportResult { title: string; subtitle?: string; columns: Column[]; rows: any[]; totals?: Record<string, any>; notes?: string }
export interface ParamDef { key: string; label: string; type: 'date' | 'property' | 'owner' | 'lease' | 'account' | 'budget' | 'year' | 'number' | 'select'; default?: string; options?: string[]; required?: boolean }

export const CATALOG: { id: string; name: string; category: string; description: string; params: ParamDef[] }[] = [
  { id: 'rent_roll', name: 'Rent roll', category: 'Rentals', description: 'Every unit with tenant, lease term, rent, deposit and balance.', params: [{ key: 'property_id', label: 'Property', type: 'property' }] },
  { id: 'vacancy', name: 'Vacant units', category: 'Rentals', description: 'Units without an active lease and how long they have been vacant.', params: [{ key: 'property_id', label: 'Property', type: 'property' }] },
  { id: 'expiring_leases', name: 'Lease expirations', category: 'Leasing', description: 'Fixed-term leases ending within the window.', params: [{ key: 'days', label: 'Days ahead', type: 'number', default: '90' }] },
  { id: 'aged_receivables', name: 'Aged receivables (outstanding balances)', category: 'Rentals', description: 'Resident balances aged by 0-30, 31-60, 61-90 and 90+ days.', params: [{ key: 'as_of', label: 'As of', type: 'date', default: 'today' }, { key: 'property_id', label: 'Property', type: 'property' }] },
  { id: 'deposits_held', name: 'Security deposits held', category: 'Rentals', description: 'Security deposit liability held per lease.', params: [{ key: 'property_id', label: 'Property', type: 'property' }] },
  { id: 'tenant_ledger', name: 'Tenant ledger / statement', category: 'Rentals', description: 'All charges, payments and credits for a lease with running balance.', params: [{ key: 'lease_id', label: 'Lease', type: 'lease', required: true }] },
  { id: 'tenant_directory', name: 'Tenant directory', category: 'Directories', description: 'Contact details for current tenants.', params: [{ key: 'property_id', label: 'Property', type: 'property' }] },
  { id: 'owner_directory', name: 'Rental owner directory', category: 'Directories', description: 'Contact details for rental owners and their properties.', params: [] },
  { id: 'vendor_directory', name: 'Vendor directory', category: 'Directories', description: 'Vendor contacts, categories and insurance expirations.', params: [] },
  { id: 'income_statement', name: 'Income statement', category: 'Financial', description: 'Income and expenses with net operating income for a period.', params: [{ key: 'from', label: 'From', type: 'date', default: 'yearStart' }, { key: 'to', label: 'To', type: 'date', default: 'today' }, { key: 'property_id', label: 'Property', type: 'property' }] },
  { id: 'income_statement_12', name: '12-month income statement', category: 'Financial', description: 'Monthly income and expense totals for a calendar year.', params: [{ key: 'year', label: 'Year', type: 'year', default: 'thisYear' }, { key: 'property_id', label: 'Property', type: 'property' }] },
  { id: 'balance_sheet', name: 'Balance sheet', category: 'Financial', description: 'Assets, liabilities and equity as of a date.', params: [{ key: 'as_of', label: 'As of', type: 'date', default: 'today' }, { key: 'property_id', label: 'Property', type: 'property' }] },
  { id: 'cash_flow', name: 'Cash flow', category: 'Financial', description: 'Cash received and disbursed by account for a period.', params: [{ key: 'from', label: 'From', type: 'date', default: 'monthStart' }, { key: 'to', label: 'To', type: 'date', default: 'today' }, { key: 'property_id', label: 'Property', type: 'property' }] },
  { id: 'trial_balance', name: 'Trial balance', category: 'Financial', description: 'Debit and credit balances of every account.', params: [{ key: 'as_of', label: 'As of', type: 'date', default: 'today' }] },
  { id: 'general_ledger', name: 'General ledger', category: 'Financial', description: 'Detailed transaction lines by GL account.', params: [{ key: 'from', label: 'From', type: 'date', default: 'monthStart' }, { key: 'to', label: 'To', type: 'date', default: 'today' }, { key: 'account_id', label: 'GL account', type: 'account' }, { key: 'property_id', label: 'Property', type: 'property' }] },
  { id: 'owner_statement', name: 'Owner statement', category: 'Financial', description: 'Cash activity for an owner\'s properties for the period.', params: [{ key: 'owner_id', label: 'Rental owner', type: 'owner', required: true }, { key: 'from', label: 'From', type: 'date', default: 'monthStart' }, { key: 'to', label: 'To', type: 'date', default: 'today' }] },
  { id: 'budget_vs_actual', name: 'Budget vs. actual', category: 'Financial', description: 'Compare a budget to actual results.', params: [{ key: 'budget_id', label: 'Budget', type: 'budget', required: true }] },
  { id: 'aged_payables', name: 'Aged payables', category: 'Vendors', description: 'Unpaid bills aged by due date.', params: [{ key: 'as_of', label: 'As of', type: 'date', default: 'today' }] },
  { id: 'vendor_1099', name: '1099 summary', category: 'Vendors', description: 'Payments to 1099-eligible vendors for a tax year.', params: [{ key: 'year', label: 'Tax year', type: 'year', default: 'thisYear' }] },
  { id: 'work_orders', name: 'Work orders', category: 'Maintenance', description: 'Work orders with status, vendor and cost.', params: [{ key: 'status', label: 'Status', type: 'select', options: ['All', 'Open', 'New', 'In progress', 'Completed', 'Closed', 'Cancelled'], default: 'All' }] },
  { id: 'association_balances', name: 'Association owner balances', category: 'Associations', description: 'Aged balances for ownership accounts.', params: [{ key: 'as_of', label: 'As of', type: 'date', default: 'today' }, { key: 'property_id', label: 'Association', type: 'property' }] },
];

function typeTotals(ctx: Ctx, types: string[], from: string | null, to: string, propertyId?: number) {
  const where = ['t.is_void=0', `a.type IN (${types.map(() => '?').join(',')})`, 't.date<=?'];
  const params: any[] = [...types, to];
  if (from) { where.push('t.date>=?'); params.push(from); }
  if (propertyId) { where.push('l.property_id=?'); params.push(propertyId); }
  return ctx.db.all(
    `SELECT a.id, a.number, a.name, a.type, a.subtype, SUM(l.amount_cents) amt FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id JOIN gl_accounts a ON a.id=l.gl_account_id
     WHERE ${where.join(' AND ')} GROUP BY a.id ORDER BY a.number`,
    params,
  );
}

const R = {
  rent_roll(ctx: Ctx, p: any): ReportResult {
    const rows = ctx.db.all(
      `SELECT u.id, u.unit_number, u.beds, u.baths, u.sqft, u.market_rent_cents, pr.name property_name,
        (SELECT id FROM leases l WHERE l.unit_id=u.id AND l.status='Active' ORDER BY start_date DESC LIMIT 1) lease_id
       FROM units u JOIN properties pr ON pr.id=u.property_id WHERE u.is_active=1 AND pr.category<>'Association' ${p.property_id ? 'AND pr.id=?' : ''} ORDER BY pr.name, u.unit_number`,
      p.property_id ? [Number(p.property_id)] : [],
    ).map((u) => {
      const l = u.lease_id ? ctx.db.get('SELECT * FROM leases WHERE id=?', [u.lease_id]) : null;
      const tn = l ? ctx.db.all(`SELECT ${NAME_SQL('c')} n FROM lease_tenants lt JOIN contacts c ON c.id=lt.contact_id WHERE lt.lease_id=?`, [l.id]).map((r) => r.n).join(', ') : '';
      return {
        property: u.property_name, unit: u.unit_number, status: l ? 'Occupied' : 'Vacant', tenants: tn, lease_type: l?.lease_type ?? '', start: l?.start_date ?? '', end: l?.end_date ?? '',
        market_rent: u.market_rent_cents, rent: l?.rent_cents ?? 0, deposit: l ? L.depositsHeld(ctx, { lease_id: l.id }) : 0, balance: l ? L.residentBalance(ctx, { lease_id: l.id }) : 0,
        _link: l ? `/leases/${l.id}` : `/rentals/units/${u.id}`,
      };
    });
    const occ = rows.filter((r) => r.status === 'Occupied').length;
    return {
      title: 'Rent roll', subtitle: `${rows.length} units · ${occ} occupied · ${rows.length ? Math.round((occ / rows.length) * 100) : 0}% occupancy`,
      columns: [
        { key: 'property', label: 'Property' }, { key: 'unit', label: 'Unit' }, { key: 'status', label: 'Status' }, { key: 'tenants', label: 'Tenants' }, { key: 'lease_type', label: 'Lease type' },
        { key: 'start', label: 'Start', type: 'date' }, { key: 'end', label: 'End', type: 'date' }, { key: 'market_rent', label: 'Market rent', type: 'money' }, { key: 'rent', label: 'Rent', type: 'money' },
        { key: 'deposit', label: 'Deposit held', type: 'money' }, { key: 'balance', label: 'Balance', type: 'money' },
      ],
      rows,
      totals: { property: 'Total', market_rent: sum(rows, 'market_rent'), rent: sum(rows, 'rent'), deposit: sum(rows, 'deposit'), balance: sum(rows, 'balance') },
    };
  },

  vacancy(ctx: Ctx, p: any): ReportResult {
    const t = todayOf(ctx);
    const rows = ctx.db.all(
      `SELECT u.*, pr.name property_name, (SELECT MAX(COALESCE(move_out_date,end_date)) FROM leases l WHERE l.unit_id=u.id AND l.status='Past') last_out,
         (SELECT is_published FROM listings li WHERE li.unit_id=u.id) listed
       FROM units u JOIN properties pr ON pr.id=u.property_id WHERE u.is_active=1 AND pr.category<>'Association' ${p.property_id ? 'AND pr.id=?' : ''}
       AND NOT EXISTS(SELECT 1 FROM leases l WHERE l.unit_id=u.id AND l.status='Active') ORDER BY pr.name, u.unit_number`,
      p.property_id ? [Number(p.property_id)] : [],
    ).map((u) => ({ property: u.property_name, unit: u.unit_number, beds: u.beds, baths: u.baths, sqft: u.sqft, market_rent: u.market_rent_cents, last_move_out: u.last_out, days_vacant: u.last_out ? daysBetween(u.last_out, t) : null, listed: u.listed ? 'Yes' : 'No', _link: `/rentals/units/${u.id}` }));
    return {
      title: 'Vacant units', subtitle: `${rows.length} vacant units · ${fmtMoneyPlain(sum(rows, 'market_rent'))} potential monthly rent`,
      columns: [{ key: 'property', label: 'Property' }, { key: 'unit', label: 'Unit' }, { key: 'beds', label: 'Beds', type: 'number' }, { key: 'baths', label: 'Baths', type: 'number' }, { key: 'sqft', label: 'Sq ft', type: 'number' }, { key: 'market_rent', label: 'Market rent', type: 'money' }, { key: 'last_move_out', label: 'Last move-out', type: 'date' }, { key: 'days_vacant', label: 'Days vacant', type: 'number' }, { key: 'listed', label: 'Listed' }],
      rows, totals: { property: 'Total', market_rent: sum(rows, 'market_rent') },
    };
  },

  expiring_leases(ctx: Ctx, p: any): ReportResult {
    const t = todayOf(ctx);
    const to = addDays(t, Number(p.days || 90));
    const rows = ctx.db.all("SELECT l.* FROM leases l WHERE l.status='Active' AND l.end_date IS NOT NULL AND l.end_date<=? ORDER BY l.end_date", [to]).map((l) => ({
      lease: leaseLabel(ctx, l.id), lease_type: l.lease_type, end: l.end_date, days_left: daysBetween(t, l.end_date), rent: l.rent_cents, renewal_status: l.renewal_status || 'Not started', notice: l.notice_date ? 'Notice given' : '', _link: `/leases/${l.id}`,
    }));
    return { title: 'Lease expirations', subtitle: `Leases ending on or before ${fmtDate(to)}`, columns: [{ key: 'lease', label: 'Lease' }, { key: 'lease_type', label: 'Type' }, { key: 'end', label: 'End date', type: 'date' }, { key: 'days_left', label: 'Days left', type: 'number' }, { key: 'rent', label: 'Rent', type: 'money' }, { key: 'renewal_status', label: 'Renewal' }, { key: 'notice', label: 'Notice' }], rows };
  },

  aged_receivables(ctx: Ctx, p: any): ReportResult {
    const asOf = p.as_of || todayOf(ctx);
    const leases = ctx.db.all(`SELECT l.id FROM leases l JOIN units u ON u.id=l.unit_id WHERE l.status<>'Draft' ${p.property_id ? 'AND u.property_id=?' : ''}`, p.property_id ? [Number(p.property_id)] : []);
    const rows = leases.map((l) => {
      const a = aging(ctx, { lease_id: l.id }, asOf);
      const status = ctx.db.value('SELECT status FROM leases WHERE id=?', [l.id]);
      return { lease: leaseLabel(ctx, l.id), status, current: a.current, d30: a.d30, d60: a.d60, d90: a.d90, total: a.total, _link: `/leases/${l.id}` };
    }).filter((r) => r.total > 0).sort((a, b) => b.total - a.total);
    return agingResult('Aged receivables', asOf, rows, 'lease', 'Lease');
  },

  association_balances(ctx: Ctx, p: any): ReportResult {
    const asOf = p.as_of || todayOf(ctx);
    const accts = ctx.db.all(`SELECT o.id FROM ownership_accounts o JOIN units u ON u.id=o.unit_id ${p.property_id ? 'WHERE u.property_id=?' : ''}`, p.property_id ? [Number(p.property_id)] : []);
    const rows = accts.map((o) => {
      const a = aging(ctx, { ownership_account_id: o.id }, asOf);
      return { lease: ownershipLabel(ctx, o.id), current: a.current, d30: a.d30, d60: a.d60, d90: a.d90, total: a.total, _link: `/associations/accounts/${o.id}` };
    }).filter((r) => r.total > 0).sort((a, b) => b.total - a.total);
    return agingResult('Association owner balances', asOf, rows, 'lease', 'Ownership account');
  },

  deposits_held(ctx: Ctx, p: any): ReportResult {
    const liab = L.sysAccount(ctx, 'DEPOSIT_LIABILITY');
    const rows = ctx.db.all(
      `SELECT t.lease_id, -SUM(l.amount_cents) held FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id ${p.property_id ? 'JOIN leases le ON le.id=t.lease_id JOIN units u ON u.id=le.unit_id' : ''}
       WHERE t.is_void=0 AND l.gl_account_id=? AND t.lease_id IS NOT NULL ${p.property_id ? 'AND u.property_id=?' : ''} GROUP BY t.lease_id HAVING held<>0`,
      p.property_id ? [liab, Number(p.property_id)] : [liab],
    ).map((r) => {
      const l = ctx.db.get('SELECT status, deposit_cents FROM leases WHERE id=?', [r.lease_id]);
      return { lease: leaseLabel(ctx, r.lease_id), status: l?.status, required: l?.deposit_cents ?? 0, held: r.held, _link: `/leases/${r.lease_id}` };
    });
    return { title: 'Security deposits held', columns: [{ key: 'lease', label: 'Lease' }, { key: 'status', label: 'Status' }, { key: 'required', label: 'Deposit on lease', type: 'money' }, { key: 'held', label: 'Held', type: 'money' }], rows, totals: { lease: 'Total', required: sum(rows, 'required'), held: sum(rows, 'held') } };
  },

  tenant_ledger(ctx: Ctx, p: any): ReportResult {
    assert(p.lease_id, 'Choose a lease');
    const rows = residentLedger(ctx, { lease_id: Number(p.lease_id) }).filter((r) => !r.is_void).map((r) => ({ date: r.date, type: r.type, memo: r.memo, account: r.account_name, reference: r.reference, charges: r.increase_cents || null, payments: r.decrease_cents || null, balance: r.balance_cents }));
    return { title: 'Tenant ledger', subtitle: leaseLabel(ctx, Number(p.lease_id)), columns: [{ key: 'date', label: 'Date', type: 'date' }, { key: 'type', label: 'Type' }, { key: 'memo', label: 'Memo' }, { key: 'account', label: 'Account' }, { key: 'reference', label: 'Ref' }, { key: 'charges', label: 'Charges', type: 'money' }, { key: 'payments', label: 'Payments/Credits', type: 'money' }, { key: 'balance', label: 'Balance', type: 'money' }], rows, totals: { date: 'Totals', charges: sum(rows, 'charges'), payments: sum(rows, 'payments'), balance: rows.at(-1)?.balance ?? 0 } };
  },

  tenant_directory(ctx: Ctx, p: any): ReportResult {
    const rows = ctx.db.all(
      `SELECT DISTINCT c.*, ${NAME_SQL('c')} name, pr.name pname, u.unit_number, l.id lease_id FROM contacts c JOIN lease_tenants lt ON lt.contact_id=c.id JOIN leases l ON l.id=lt.lease_id JOIN units u ON u.id=l.unit_id JOIN properties pr ON pr.id=u.property_id
       WHERE l.status='Active' ${p.property_id ? 'AND pr.id=?' : ''} ORDER BY name`, p.property_id ? [Number(p.property_id)] : [],
    ).map((c) => ({ name: c.name, property: c.pname, unit: c.unit_number, email: c.email, phone: c.phone, emergency: [c.emergency_name, c.emergency_phone].filter(Boolean).join(' '), _link: `/rentals/tenants/${c.id}` }));
    return { title: 'Tenant directory', columns: [{ key: 'name', label: 'Name' }, { key: 'property', label: 'Property' }, { key: 'unit', label: 'Unit' }, { key: 'email', label: 'Email' }, { key: 'phone', label: 'Phone' }, { key: 'emergency', label: 'Emergency contact' }], rows };
  },

  owner_directory(ctx: Ctx): ReportResult {
    const rows = ctx.db.all(`SELECT ro.*, ${NAME_SQL('ro')} name, (SELECT GROUP_CONCAT(pr.name, ', ') FROM property_owners po JOIN properties pr ON pr.id=po.property_id WHERE po.owner_id=ro.id) props FROM rental_owners ro ORDER BY name`)
      .map((o) => ({ name: o.name, email: o.email, phone: o.phone, address: [o.address1, o.city, o.state, o.zip].filter(Boolean).join(', '), properties: o.props, _link: `/rentals/owners/${o.id}` }));
    return { title: 'Rental owner directory', columns: [{ key: 'name', label: 'Name' }, { key: 'email', label: 'Email' }, { key: 'phone', label: 'Phone' }, { key: 'address', label: 'Address' }, { key: 'properties', label: 'Properties' }], rows };
  },

  vendor_directory(ctx: Ctx): ReportResult {
    const rows = ctx.db.all(`SELECT v.*, COALESCE(company_name, ${NAME_SQL('v')}) name FROM vendors v WHERE is_active=1 ORDER BY name`)
      .map((v) => ({ name: v.name, category: v.category, contact: fullName({ first_name: v.first_name, last_name: v.last_name }), email: v.email, phone: v.phone, insurance_expiration: v.insurance_expiration, is_1099: v.is_1099 ? 'Yes' : 'No', _link: `/maintenance/vendors/${v.id}` }));
    return { title: 'Vendor directory', columns: [{ key: 'name', label: 'Vendor' }, { key: 'category', label: 'Category' }, { key: 'contact', label: 'Contact' }, { key: 'email', label: 'Email' }, { key: 'phone', label: 'Phone' }, { key: 'insurance_expiration', label: 'Insurance exp.', type: 'date' }, { key: 'is_1099', label: '1099' }], rows };
  },

  income_statement(ctx: Ctx, p: any): ReportResult {
    const from = p.from || todayOf(ctx).slice(0, 4) + '-01-01';
    const to = p.to || todayOf(ctx);
    const pid = p.property_id ? Number(p.property_id) : undefined;
    const lines = typeTotals(ctx, ['Income', 'Expense'], from, to, pid);
    const inc = lines.filter((l) => l.type === 'Income').map((l) => ({ account: `${l.number} ${l.name}`, amount: -l.amt, _link: `/accounting/gl/${l.id}` }));
    const exp = lines.filter((l) => l.type === 'Expense').map((l) => ({ account: `${l.number} ${l.name}`, amount: l.amt, _link: `/accounting/gl/${l.id}` }));
    const ti = sum(inc, 'amount'), te = sum(exp, 'amount');
    const rows = [
      { account: 'Income', _style: 'header' }, ...inc, { account: 'Total income', amount: ti, _style: 'subtotal' },
      { account: 'Expenses', _style: 'header' }, ...exp, { account: 'Total expenses', amount: te, _style: 'subtotal' },
    ];
    return { title: 'Income statement', subtitle: `${fmtDate(from)} – ${fmtDate(to)}${pid ? ' · ' + propName(ctx, pid) : ' · All properties'}`, columns: [{ key: 'account', label: 'Account' }, { key: 'amount', label: 'Amount', type: 'money' }], rows, totals: { account: 'Net operating income', amount: ti - te } };
  },

  income_statement_12(ctx: Ctx, p: any): ReportResult {
    const year = String(p.year || todayOf(ctx).slice(0, 4));
    const pid = p.property_id ? Number(p.property_id) : undefined;
    const data = ctx.db.all(
      `SELECT a.id, a.number, a.name, a.type, CAST(strftime('%m', t.date) AS INTEGER) m, SUM(l.amount_cents) amt FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id JOIN gl_accounts a ON a.id=l.gl_account_id
       WHERE t.is_void=0 AND a.type IN ('Income','Expense') AND strftime('%Y', t.date)=? ${pid ? 'AND l.property_id=?' : ''} GROUP BY a.id, m ORDER BY a.number`,
      pid ? [year, pid] : [year],
    );
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const by = new Map<number, any>();
    for (const d of data) {
      if (!by.has(d.id)) by.set(d.id, { account: `${d.number} ${d.name}`, type: d.type, ...Object.fromEntries(months.map((m) => [m, 0])), total: 0 });
      const r = by.get(d.id);
      const v = d.type === 'Income' ? -d.amt : d.amt;
      r[months[d.m - 1]] += v;
      r.total += v;
    }
    const all = [...by.values()];
    const inc = all.filter((r) => r.type === 'Income'), exp = all.filter((r) => r.type === 'Expense');
    const tot = (list: any[], label: string) => ({ account: label, _style: 'subtotal', ...Object.fromEntries([...months, 'total'].map((m) => [m, sum(list, m)])) });
    const ti = tot(inc, 'Total income'), te = tot(exp, 'Total expenses');
    const noi: any = { account: 'Net operating income' };
    for (const m of [...months, 'total']) noi[m] = (ti as any)[m] - (te as any)[m];
    return { title: '12-month income statement', subtitle: `${year}${pid ? ' · ' + propName(ctx, pid) : ''}`, columns: [{ key: 'account', label: 'Account' }, ...months.map((m) => ({ key: m, label: m, type: 'money' as ColType })), { key: 'total', label: 'Total', type: 'money' }], rows: [{ account: 'Income', _style: 'header' }, ...inc, ti, { account: 'Expenses', _style: 'header' }, ...exp, te], totals: noi };
  },

  balance_sheet(ctx: Ctx, p: any): ReportResult {
    const asOf = p.as_of || todayOf(ctx);
    const pid = p.property_id ? Number(p.property_id) : undefined;
    const lines = typeTotals(ctx, ['Asset', 'Liability', 'Equity', 'Income', 'Expense'], null, asOf, pid);
    const sect = (type: string, sign: number) => lines.filter((l) => l.type === type && l.amt).map((l) => ({ account: `${l.number} ${l.name}`, amount: sign * l.amt, _link: `/accounting/gl/${l.id}` }));
    const assets = sect('Asset', 1), liabs = sect('Liability', -1), equity = sect('Equity', -1);
    const netIncome = -lines.filter((l) => l.type === 'Income' || l.type === 'Expense').reduce((s, l) => s + l.amt, 0);
    const ta = sum(assets, 'amount'), tl = sum(liabs, 'amount'), teq = sum(equity, 'amount') + netIncome;
    return {
      title: 'Balance sheet', subtitle: `As of ${fmtDate(asOf)}${pid ? ' · ' + propName(ctx, pid) : ''}`,
      columns: [{ key: 'account', label: 'Account' }, { key: 'amount', label: 'Amount', type: 'money' }],
      rows: [
        { account: 'Assets', _style: 'header' }, ...assets, { account: 'Total assets', amount: ta, _style: 'subtotal' },
        { account: 'Liabilities', _style: 'header' }, ...liabs, { account: 'Total liabilities', amount: tl, _style: 'subtotal' },
        { account: 'Equity', _style: 'header' }, ...equity, { account: 'Net income (retained earnings)', amount: netIncome }, { account: 'Total equity', amount: teq, _style: 'subtotal' },
      ],
      totals: { account: 'Total liabilities & equity', amount: tl + teq },
      notes: ta === tl + teq ? 'Balanced' : `Out of balance by ${fmtMoneyPlain(ta - tl - teq)}`,
    };
  },

  cash_flow(ctx: Ctx, p: any): ReportResult {
    const from = p.from || todayOf(ctx).slice(0, 8) + '01';
    const to = p.to || todayOf(ctx);
    const pid = p.property_id ? Number(p.property_id) : undefined;
    const cashIds = ctx.db.all("SELECT id FROM gl_accounts WHERE is_bank=1 OR is_system='UNDEPOSITED'").map((r) => r.id);
    const inList = cashIds.join(',') || '0';
    const begin = ctx.db.value<number>(`SELECT COALESCE(SUM(l.amount_cents),0) FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id WHERE t.is_void=0 AND l.gl_account_id IN (${inList}) AND t.date<? ${pid ? 'AND l.property_id=?' : ''}`, pid ? [from, pid] : [from]);
    // counterpart lines of transactions that touched cash in the period
    const rows = ctx.db.all(
      `SELECT a.id, a.number, a.name, -SUM(l.amount_cents) amt FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id JOIN gl_accounts a ON a.id=l.gl_account_id
       WHERE t.is_void=0 AND t.date BETWEEN ? AND ? AND l.gl_account_id NOT IN (${inList}) ${pid ? 'AND l.property_id=?' : ''}
       AND EXISTS (SELECT 1 FROM transaction_lines c WHERE c.transaction_id=t.id AND c.gl_account_id IN (${inList}))
       GROUP BY a.id ORDER BY a.number`,
      pid ? [from, to, pid] : [from, to],
    );
    const receipts = rows.filter((r) => r.amt > 0).map((r) => ({ account: `${r.number} ${r.name}`, amount: r.amt }));
    const disb = rows.filter((r) => r.amt < 0).map((r) => ({ account: `${r.number} ${r.name}`, amount: r.amt }));
    const tr = sum(receipts, 'amount'), td = sum(disb, 'amount');
    return {
      title: 'Cash flow', subtitle: `${fmtDate(from)} – ${fmtDate(to)}${pid ? ' · ' + propName(ctx, pid) : ''}`,
      columns: [{ key: 'account', label: 'Account' }, { key: 'amount', label: 'Amount', type: 'money' }],
      rows: [{ account: 'Beginning cash', amount: begin, _style: 'subtotal' }, { account: 'Cash receipts', _style: 'header' }, ...receipts, { account: 'Total receipts', amount: tr, _style: 'subtotal' }, { account: 'Cash disbursements', _style: 'header' }, ...disb, { account: 'Total disbursements', amount: td, _style: 'subtotal' }, { account: 'Net change in cash', amount: tr + td, _style: 'subtotal' }],
      totals: { account: 'Ending cash', amount: begin + tr + td },
    };
  },

  trial_balance(ctx: Ctx, p: any): ReportResult {
    const asOf = p.as_of || todayOf(ctx);
    const lines = typeTotals(ctx, ['Asset', 'Liability', 'Equity', 'Income', 'Expense'], null, asOf);
    const rows = lines.filter((l) => l.amt).map((l) => ({ account: `${l.number} ${l.name}`, type: l.type, debit: l.amt > 0 ? l.amt : null, credit: l.amt < 0 ? -l.amt : null, _link: `/accounting/gl/${l.id}` }));
    return { title: 'Trial balance', subtitle: `As of ${fmtDate(asOf)}`, columns: [{ key: 'account', label: 'Account' }, { key: 'type', label: 'Type' }, { key: 'debit', label: 'Debit', type: 'money' }, { key: 'credit', label: 'Credit', type: 'money' }], rows, totals: { account: 'Total', debit: sum(rows, 'debit'), credit: sum(rows, 'credit') } };
  },

  general_ledger(ctx: Ctx, p: any): ReportResult {
    const from = p.from || todayOf(ctx).slice(0, 8) + '01';
    const to = p.to || todayOf(ctx);
    const where = ['t.is_void=0', 't.date BETWEEN ? AND ?'];
    const params: any[] = [from, to];
    if (p.account_id) { where.push('l.gl_account_id=?'); params.push(Number(p.account_id)); }
    if (p.property_id) { where.push('l.property_id=?'); params.push(Number(p.property_id)); }
    const rows = ctx.db.all(
      `SELECT t.id tid, t.date, t.type, t.reference, COALESCE(l.memo, t.memo) memo, a.number || ' ' || a.name account, pr.name property, u.unit_number unit, l.amount_cents FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id JOIN gl_accounts a ON a.id=l.gl_account_id
       LEFT JOIN properties pr ON pr.id=l.property_id LEFT JOIN units u ON u.id=l.unit_id WHERE ${where.join(' AND ')} ORDER BY a.number, t.date, t.id`,
      params,
    ).map((r) => ({ account: r.account, date: r.date, type: r.type, reference: r.reference, memo: r.memo, property: [r.property, r.unit].filter(Boolean).join(' - '), debit: r.amount_cents > 0 ? r.amount_cents : null, credit: r.amount_cents < 0 ? -r.amount_cents : null, _link: `/accounting/transactions/${r.tid}` }));
    return { title: 'General ledger', subtitle: `${fmtDate(from)} – ${fmtDate(to)}`, columns: [{ key: 'account', label: 'Account' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'type', label: 'Type' }, { key: 'reference', label: 'Ref' }, { key: 'memo', label: 'Memo' }, { key: 'property', label: 'Property' }, { key: 'debit', label: 'Debit', type: 'money' }, { key: 'credit', label: 'Credit', type: 'money' }], rows, totals: { account: 'Total', debit: sum(rows, 'debit'), credit: sum(rows, 'credit') } };
  },

  owner_statement(ctx: Ctx, p: any): ReportResult {
    assert(p.owner_id, 'Choose a rental owner');
    const owner = requireRow(ctx, 'rental_owners', Number(p.owner_id), 'Owner');
    const from = p.from || todayOf(ctx).slice(0, 8) + '01';
    const to = p.to || todayOf(ctx);
    const props = ctx.db.all('SELECT pr.id, pr.name, po.ownership_pct FROM property_owners po JOIN properties pr ON pr.id=po.property_id WHERE po.owner_id=?', [owner.id]);
    const rows: any[] = [];
    let totalEnding = 0;
    for (const pr of props) {
      const begin = L.propertyCash(ctx, pr.id, addDays(from, -1));
      const cf = R.cash_flow(ctx, { from, to, property_id: pr.id });
      const end = cf.totals!.amount;
      totalEnding += end;
      rows.push({ account: `${pr.name} (${pr.ownership_pct}% ownership)`, _style: 'header' });
      rows.push({ account: 'Beginning cash balance', amount: begin });
      for (const r of cf.rows.filter((x) => !x._style && x.amount)) rows.push({ account: r.account, amount: r.amount });
      rows.push({ account: 'Ending cash balance', amount: end, _style: 'subtotal' });
      const reserve = ctx.db.value<number>('SELECT reserve_cents FROM properties WHERE id=?', [pr.id]) || 0;
      rows.push({ account: 'Property reserve', amount: -reserve });
      rows.push({ account: 'Unpaid bills', amount: L.accountBalance(ctx, L.sysAccount(ctx, 'AP'), undefined, pr.id) });
    }
    return { title: 'Owner statement', subtitle: `${fullName(owner)} · ${fmtDate(from)} – ${fmtDate(to)}`, columns: [{ key: 'account', label: 'Description' }, { key: 'amount', label: 'Amount', type: 'money' }], rows, totals: { account: 'Total ending cash', amount: totalEnding } };
  },

  budget_vs_actual(ctx: Ctx, p: any): ReportResult {
    assert(p.budget_id, 'Choose a budget');
    const r = budgets.vsActual(ctx, Number(p.budget_id));
    const rows = r.rows.map((x) => ({ account: `${x.account.number} ${x.account.name}`, type: x.account.type, budget: x.budget_total, actual: x.actual_total, variance: x.variance, pct: x.budget_total ? Math.round((x.actual_total / x.budget_total) * 1000) / 10 : null }));
    return { title: 'Budget vs. actual', subtitle: `${r.budget.name} · FY ${r.budget.fiscal_year}`, columns: [{ key: 'account', label: 'Account' }, { key: 'type', label: 'Type' }, { key: 'budget', label: 'Budget', type: 'money' }, { key: 'actual', label: 'Actual', type: 'money' }, { key: 'variance', label: 'Favorable/(unfavorable)', type: 'money' }, { key: 'pct', label: '% of budget', type: 'pct' }], rows };
  },

  aged_payables(ctx: Ctx, p: any): ReportResult {
    const asOf = p.as_of || todayOf(ctx);
    const bills = ctx.db.all(`SELECT t.*, COALESCE(v.company_name, ${NAME_SQL('v')}) vendor FROM transactions t LEFT JOIN vendors v ON v.id=t.vendor_id WHERE t.type='Bill' AND t.is_void=0 AND t.date<=?`, [asOf]);
    const rows = bills.map((b) => {
      const remaining = b.total_cents - L.billPaid(ctx, b.id);
      const days = daysBetween(b.due_date || b.date, asOf);
      return { lease: b.vendor, reference: b.reference, due: b.due_date, current: days <= 30 ? remaining : 0, d30: days > 30 && days <= 60 ? remaining : 0, d60: days > 60 && days <= 90 ? remaining : 0, d90: days > 90 ? remaining : 0, total: remaining, _link: `/accounting/bills/${b.id}` };
    }).filter((r) => r.total > 0);
    const res = agingResult('Aged payables', asOf, rows, 'lease', 'Vendor');
    res.columns.splice(1, 0, { key: 'reference', label: 'Bill #' }, { key: 'due', label: 'Due', type: 'date' });
    return res;
  },

  vendor_1099(ctx: Ctx, p: any): ReportResult {
    const year = String(p.year || todayOf(ctx).slice(0, 4));
    const rows = ctx.db.all(
      `SELECT v.id, COALESCE(v.company_name, ${NAME_SQL('v')}) vendor, v.tax_id, v.address1, v.city, v.state, v.zip, SUM(t.total_cents) paid FROM transactions t JOIN vendors v ON v.id=t.vendor_id
       WHERE v.is_1099=1 AND t.is_void=0 AND t.type IN ('Bill payment','Check') AND strftime('%Y', t.date)=? GROUP BY v.id ORDER BY vendor`, [year],
    ).map((r) => ({ vendor: r.vendor, tax_id: r.tax_id ? `***-**-${String(r.tax_id).slice(-4)}` : 'Missing', address: [r.address1, r.city, r.state, r.zip].filter(Boolean).join(', '), paid: r.paid, requires_1099: r.paid >= 60000 ? 'Yes' : 'No', _link: `/maintenance/vendors/${r.id}` }));
    return { title: '1099 summary', subtitle: `Tax year ${year} · Nonemployee compensation threshold $600`, columns: [{ key: 'vendor', label: 'Vendor' }, { key: 'tax_id', label: 'Tax ID' }, { key: 'address', label: 'Address' }, { key: 'paid', label: 'Total paid', type: 'money' }, { key: 'requires_1099', label: '1099 required' }], rows, totals: { vendor: 'Total', paid: sum(rows, 'paid') } };
  },

  work_orders(ctx: Ctx, p: any): ReportResult {
    const status = p.status || 'All';
    const where = status === 'All' ? '' : status === 'Open' ? "WHERE w.status IN ('New','In progress','Deferred')" : 'WHERE w.status=?';
    const rows = ctx.db.all(
      `SELECT w.*, COALESCE(v.company_name, ${NAME_SQL('v')}) vendor, pr.name pname, u.unit_number, (SELECT COALESCE(SUM(quantity*unit_price_cents),0) FROM work_order_parts WHERE work_order_id=w.id) amount
       FROM work_orders w LEFT JOIN vendors v ON v.id=w.vendor_id LEFT JOIN properties pr ON pr.id=w.property_id LEFT JOIN units u ON u.id=w.unit_id ${where} ORDER BY w.created_at DESC`,
      where.includes('?') ? [status] : [],
    ).map((w) => ({ id: w.id, title: w.title, property: [w.pname, w.unit_number].filter(Boolean).join(' - '), vendor: w.vendor, status: w.status, priority: w.priority, due: w.due_date, amount: w.amount, _link: `/maintenance/work-orders/${w.id}` }));
    return { title: 'Work orders', subtitle: `Status: ${status}`, columns: [{ key: 'id', label: '#', type: 'number' }, { key: 'title', label: 'Title' }, { key: 'property', label: 'Property' }, { key: 'vendor', label: 'Vendor' }, { key: 'status', label: 'Status' }, { key: 'priority', label: 'Priority' }, { key: 'due', label: 'Due', type: 'date' }, { key: 'amount', label: 'Amount', type: 'money' }], rows, totals: { title: 'Total', amount: sum(rows, 'amount') } };
  },
};

function agingResult(title: string, asOf: string, rows: any[], key: string, label: string): ReportResult {
  return {
    title, subtitle: `As of ${fmtDate(asOf)}`,
    columns: [{ key, label }, { key: 'current', label: '0-30 days', type: 'money' }, { key: 'd30', label: '31-60 days', type: 'money' }, { key: 'd60', label: '61-90 days', type: 'money' }, { key: 'd90', label: '90+ days', type: 'money' }, { key: 'total', label: 'Total', type: 'money' }],
    rows, totals: { [key]: 'Total', current: sum(rows, 'current'), d30: sum(rows, 'd30'), d60: sum(rows, 'd60'), d90: sum(rows, 'd90'), total: sum(rows, 'total') },
  };
}

function sum(rows: any[], k: string) {
  return rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
}
function propName(ctx: Ctx, id: number) {
  return ctx.db.value<string>('SELECT name FROM properties WHERE id=?', [id]) || '';
}
function fmtMoneyPlain(c: number) {
  return (c / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

export const reports = {
  catalog: () => CATALOG,
  run(ctx: Ctx, p: { id: string; params?: Record<string, any> }): ReportResult {
    const fn = (R as any)[p.id];
    assert(fn, `Unknown report: ${p.id}`);
    return fn(ctx, p.params || {});
  },
};
