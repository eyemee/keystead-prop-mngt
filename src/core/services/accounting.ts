import type { Ctx } from '../context';
import { assert, addDays, endOfMonth, startOfMonth } from '../util';
import { requireRow, save, todayOf, NAME_SQL, audit } from './common';
import * as L from '../ledger';
import { leaseLabel } from './rentals';
import { ownershipLabel } from './associations';

const GL_KEYS = ['number', 'name', 'type', 'subtype', 'description', 'is_bank', 'is_active', 'bank_name', 'account_last4', 'routing_number', 'bank_account_type', 'check_next'];

export const glAccounts = {
  list(ctx: Ctx, p: { type?: string; includeInactive?: boolean } = {}) {
    const where = [p.includeInactive ? '1=1' : 'a.is_active=1'];
    const params: any[] = [];
    if (p.type) { where.push('a.type=?'); params.push(p.type); }
    return ctx.db.all(
      `SELECT a.*, COALESCE((SELECT SUM(l.amount_cents) FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id WHERE l.gl_account_id=a.id AND t.is_void=0),0) AS balance_cents
       FROM gl_accounts a WHERE ${where.join(' AND ')} ORDER BY a.number`,
      params,
    );
  },
  options(ctx: Ctx, p: { types?: string[]; bank?: boolean } = {}) {
    const where = ['is_active=1'];
    if (p.bank) where.push('is_bank=1');
    if (p.types?.length) where.push(`type IN (${p.types.map(() => '?').join(',')})`);
    return ctx.db.all(`SELECT id, number, name, type, is_bank, is_system, number || ' - ' || name AS label FROM gl_accounts WHERE ${where.join(' AND ')} ORDER BY number`, p.types ?? []);
  },
  save(ctx: Ctx, p: any) {
    assert(p.number && p.name && p.type, 'Number, name and type are required');
    const dupe = ctx.db.value('SELECT id FROM gl_accounts WHERE number=? AND id<>?', [p.number, p.id || 0]);
    assert(!dupe, `Account number ${p.number} is already in use`);
    if (p.id) {
      const cur = requireRow(ctx, 'gl_accounts', p.id);
      if (cur.is_system) {
        assert(p.type === undefined || p.type === cur.type, 'The type of a system account cannot be changed');
        assert(p.is_active === undefined || p.is_active, 'System accounts cannot be inactivated');
      }
    }
    if (p.is_bank) assert(p.type === 'Asset', 'Bank accounts must be Asset accounts');
    return save(ctx, 'gl_accounts', p, GL_KEYS);
  },
  remove(ctx: Ctx, id: number) {
    const a = requireRow(ctx, 'gl_accounts', id);
    assert(!a.is_system, 'System accounts cannot be deleted');
    const n = ctx.db.value<number>('SELECT COUNT(*) FROM transaction_lines WHERE gl_account_id=?', [id]);
    assert(!n, 'This account has transactions. Inactivate it instead.');
    ctx.db.delete('gl_accounts', id);
    return true;
  },
};

function txnRows(ctx: Ctx, where: string, params: any[], limit = 500) {
  return ctx.db.all(
    `SELECT t.*, ${NAME_SQL('v')} vendor_name, ${NAME_SQL('ro')} owner_name, ${NAME_SQL('c')} contact_name,
       (SELECT GROUP_CONCAT(DISTINCT pr.name) FROM transaction_lines l JOIN properties pr ON pr.id=l.property_id WHERE l.transaction_id=t.id) AS property_names
     FROM transactions t LEFT JOIN vendors v ON v.id=t.vendor_id LEFT JOIN rental_owners ro ON ro.id=t.owner_id LEFT JOIN contacts c ON c.id=t.contact_id
     WHERE ${where} ORDER BY t.date DESC, t.id DESC LIMIT ${limit}`,
    params,
  ).map((t) => ({ ...t, party: t.lease_id ? leaseLabel(ctx, t.lease_id) : t.ownership_account_id ? ownershipLabel(ctx, t.ownership_account_id) : t.vendor_name || t.owner_name || t.contact_name || '' }));
}

export const transactions = {
  list(ctx: Ctx, p: { type?: string; from?: string; to?: string; property_id?: number; includeVoid?: boolean; search?: string } = {}) {
    const where = ['1=1'];
    const params: any[] = [];
    if (!p.includeVoid) where.push('t.is_void=0');
    if (p.type) { where.push('t.type=?'); params.push(p.type); }
    if (p.from) { where.push('t.date>=?'); params.push(p.from); }
    if (p.to) { where.push('t.date<=?'); params.push(p.to); }
    if (p.property_id) { where.push('EXISTS(SELECT 1 FROM transaction_lines l WHERE l.transaction_id=t.id AND l.property_id=?)'); params.push(p.property_id); }
    if (p.search) { where.push('(t.memo LIKE ? OR t.reference LIKE ?)'); params.push(`%${p.search}%`, `%${p.search}%`); }
    return txnRows(ctx, where.join(' AND '), params);
  },
  get(ctx: Ctx, id: number) {
    const t = txnRows(ctx, 't.id=?', [id])[0];
    assert(t, 'Transaction not found');
    const lines = ctx.db.all(
      `SELECT l.*, a.number gl_number, a.name gl_name, a.type gl_type, pr.name property_name, u.unit_number FROM transaction_lines l JOIN gl_accounts a ON a.id=l.gl_account_id
       LEFT JOIN properties pr ON pr.id=l.property_id LEFT JOIN units u ON u.id=l.unit_id WHERE l.transaction_id=? ORDER BY l.id`,
      [id],
    );
    const payments = t.type === 'Bill' ? ctx.db.all('SELECT p.*, bp.amount_cents applied_cents FROM bill_payments bp JOIN transactions p ON p.id=bp.payment_id WHERE bp.bill_id=?', [id]) : [];
    const deposited = t.type === 'Deposit' ? txnRows(ctx, 't.deposit_id=?', [id]) : [];
    return { transaction: t, lines, payments, deposited };
  },
  void: (ctx: Ctx, id: number) => { L.voidTransaction(ctx, id); audit(ctx, 'void', 'transactions', id); return true; },
  journalEntry: (ctx: Ctx, p: any) => L.postJournalEntry(ctx, p),
  types(ctx: Ctx) {
    return ctx.db.all('SELECT DISTINCT type FROM transactions ORDER BY type').map((r) => r.type);
  },
};

export const banking = {
  accounts(ctx: Ctx) {
    return ctx.db.all('SELECT * FROM gl_accounts WHERE is_bank=1 ORDER BY number').map((a) => ({
      ...a,
      balance_cents: L.accountBalance(ctx, a.id),
      uncleared_cents: ctx.db.value<number>('SELECT COALESCE(SUM(l.amount_cents),0) FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id WHERE t.is_void=0 AND l.gl_account_id=? AND l.cleared=0', [a.id]),
      last_reconciled: ctx.db.value("SELECT MAX(statement_date) FROM reconciliations WHERE bank_account_id=? AND status='Finished'", [a.id]),
    }));
  },

  undepositedFunds(ctx: Ctx) {
    const und = L.sysAccount(ctx, 'UNDEPOSITED');
    return ctx.db.all(
      `SELECT t.*, SUM(l.amount_cents) amount_cents, GROUP_CONCAT(DISTINCT pr.name) property_names FROM transactions t JOIN transaction_lines l ON l.transaction_id=t.id
       LEFT JOIN properties pr ON pr.id=l.property_id WHERE l.gl_account_id=? AND t.is_void=0 AND t.deposit_id IS NULL AND t.type<>'Deposit' AND l.amount_cents>0 GROUP BY t.id ORDER BY t.date`,
      [und],
    ).map((t) => ({ ...t, party: t.lease_id ? leaseLabel(ctx, t.lease_id) : t.ownership_account_id ? ownershipLabel(ctx, t.ownership_account_id) : t.memo }));
  },

  register(ctx: Ctx, p: { account_id: number; from?: string; to?: string }) {
    const account = requireRow(ctx, 'gl_accounts', p.account_id, 'Account');
    const from = p.from || '0000-01-01';
    const to = p.to || '9999-12-31';
    const opening = L.accountBalance(ctx, p.account_id, addDays(from, -1));
    const rows = ctx.db.all(
      `SELECT t.id, t.type, t.date, t.reference, t.memo, t.payment_method, t.lease_id, t.ownership_account_id, t.vendor_id, t.owner_id, SUM(l.amount_cents) amount_cents, MIN(l.cleared) cleared, MAX(l.reconciliation_id) reconciliation_id,
         ${NAME_SQL('v')} vendor_name, ${NAME_SQL('ro')} owner_name
       FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id LEFT JOIN vendors v ON v.id=t.vendor_id LEFT JOIN rental_owners ro ON ro.id=t.owner_id
       WHERE l.gl_account_id=? AND t.is_void=0 AND t.date BETWEEN ? AND ? GROUP BY t.id ORDER BY t.date, t.id`,
      [p.account_id, from, to],
    );
    let bal = opening;
    const out = rows.map((r) => {
      bal += r.amount_cents;
      return { ...r, balance_cents: bal, party: r.lease_id ? leaseLabel(ctx, r.lease_id) : r.ownership_account_id ? ownershipLabel(ctx, r.ownership_account_id) : r.vendor_name || r.owner_name || '' };
    });
    return { account, opening_cents: opening, closing_cents: bal, rows: out };
  },

  deposit: (ctx: Ctx, p: any) => L.createDeposit(ctx, p),
  check: (ctx: Ctx, p: any) => L.postCheck(ctx, p),
  transfer: (ctx: Ctx, p: any) => L.postTransfer(ctx, p),
  ownerContribution: (ctx: Ctx, p: any) => L.postOwnerContribution(ctx, p),
  ownerDistribution: (ctx: Ctx, p: any) => L.postOwnerDistribution(ctx, p),

  // ---- reconciliation ----
  startReconciliation(ctx: Ctx, p: { bank_account_id: number; statement_date: string; statement_ending_cents: number }) {
    const open = ctx.db.value("SELECT id FROM reconciliations WHERE bank_account_id=? AND status='In progress'", [p.bank_account_id]);
    if (open) return open;
    assert(p.statement_date, 'Statement date is required');
    return ctx.db.insert('reconciliations', { ...p, status: 'In progress' });
  },
  reconciliation(ctx: Ctx, id: number) {
    const rec = requireRow(ctx, 'reconciliations', id, 'Reconciliation');
    const account = requireRow(ctx, 'gl_accounts', rec.bank_account_id);
    const lastFinished = ctx.db.get("SELECT * FROM reconciliations WHERE bank_account_id=? AND status='Finished' ORDER BY statement_date DESC LIMIT 1", [rec.bank_account_id]);
    const beginning = ctx.db.value<number>(
      `SELECT COALESCE(SUM(l.amount_cents),0) FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id JOIN reconciliations r ON r.id=l.reconciliation_id WHERE l.gl_account_id=? AND t.is_void=0 AND r.status='Finished'`,
      [rec.bank_account_id],
    );
    const items = ctx.db.all(
      `SELECT l.id line_id, t.id, t.type, t.date, t.reference, t.memo, l.amount_cents, l.cleared, l.reconciliation_id FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id
       WHERE l.gl_account_id=? AND t.is_void=0 AND t.date<=? AND (l.reconciliation_id IS NULL OR l.reconciliation_id=?) ORDER BY t.date, t.id`,
      [rec.bank_account_id, rec.statement_date, id],
    );
    const cleared = items.filter((i) => i.reconciliation_id === id).reduce((s, i) => s + i.amount_cents, 0);
    const clearedBalance = beginning + cleared;
    return { reconciliation: rec, account, lastFinished, beginning_cents: beginning, cleared_balance_cents: clearedBalance, difference_cents: rec.statement_ending_cents - clearedBalance, items };
  },
  toggleCleared(ctx: Ctx, p: { reconciliation_id: number; line_ids: number[]; cleared: boolean }) {
    const rec = requireRow(ctx, 'reconciliations', p.reconciliation_id);
    assert(rec.status === 'In progress', 'This reconciliation is finished');
    for (const id of p.line_ids) ctx.db.run('UPDATE transaction_lines SET cleared=?, reconciliation_id=? WHERE id=?', [p.cleared ? 1 : 0, p.cleared ? p.reconciliation_id : null, id]);
    return true;
  },
  finishReconciliation(ctx: Ctx, id: number) {
    const r = banking.reconciliation(ctx, id);
    assert(r.difference_cents === 0, `The reconciliation is out of balance by $${(r.difference_cents / 100).toFixed(2)}`);
    ctx.db.update('reconciliations', id, { status: 'Finished', finished_at: new Date().toISOString() });
    return true;
  },
  updateReconciliation(ctx: Ctx, p: { id: number; statement_date?: string; statement_ending_cents?: number }) {
    save(ctx, 'reconciliations', p, ['statement_date', 'statement_ending_cents']);
    return true;
  },
  reconciliations(ctx: Ctx, accountId: number) {
    return ctx.db.all('SELECT * FROM reconciliations WHERE bank_account_id=? ORDER BY statement_date DESC', [accountId]);
  },
};

export const bills = {
  list(ctx: Ctx, p: { status?: 'Unpaid' | 'Paid' | 'Overdue' | 'All'; vendor_id?: number; property_id?: number } = {}) {
    const where = ["t.type='Bill'", 't.is_void=0'];
    const params: any[] = [];
    if (p.vendor_id) { where.push('t.vendor_id=?'); params.push(p.vendor_id); }
    if (p.property_id) { where.push('EXISTS(SELECT 1 FROM transaction_lines l WHERE l.transaction_id=t.id AND l.property_id=?)'); params.push(p.property_id); }
    const t0 = todayOf(ctx);
    const rows = txnRows(ctx, where.join(' AND '), params, 2000).map((b) => {
      const paid = L.billPaid(ctx, b.id);
      const remaining = b.total_cents - paid;
      const status = remaining <= 0 ? 'Paid' : paid > 0 ? 'Partially paid' : b.due_date && b.due_date < t0 ? 'Overdue' : 'Unpaid';
      return { ...b, paid_cents: paid, remaining_cents: remaining, status };
    });
    if (!p.status || p.status === 'All') return rows;
    if (p.status === 'Unpaid') return rows.filter((r) => r.remaining_cents > 0);
    if (p.status === 'Overdue') return rows.filter((r) => r.status === 'Overdue');
    return rows.filter((r) => r.status === 'Paid');
  },
  get(ctx: Ctx, id: number) {
    const r = transactions.get(ctx, id);
    const paid = L.billPaid(ctx, id);
    return { ...r, paid_cents: paid, remaining_cents: r.transaction.total_cents - paid };
  },
  create: (ctx: Ctx, p: any) => L.createBill(ctx, p),
  update(ctx: Ctx, p: any) {
    const b = requireRow(ctx, 'transactions', p.id, 'Bill');
    assert(b.type === 'Bill' && !b.is_void, 'Bill not found');
    assert(L.billPaid(ctx, p.id) === 0, 'Bills with payments cannot be edited. Void the payment first.');
    return ctx.db.tx(() => {
      L.voidTransaction(ctx, p.id);
      const id = L.createBill(ctx, p);
      ctx.db.run('UPDATE work_orders SET bill_id=? WHERE bill_id=?', [id, p.id]);
      return id;
    });
  },
  pay: (ctx: Ctx, p: any) => L.payBills(ctx, p),
};

export const recurring = {
  list(ctx: Ctx, p: { kind?: string } = {}) {
    return ctx.db.all(
      `SELECT r.*, a.number gl_number, a.name gl_name, ${NAME_SQL('v')} vendor_name, pr.name property_name FROM recurring r JOIN gl_accounts a ON a.id=r.gl_account_id
       LEFT JOIN vendors v ON v.id=r.vendor_id LEFT JOIN properties pr ON pr.id=r.property_id
       WHERE r.is_active=1 ${p.kind ? 'AND r.kind=?' : ''} ORDER BY r.next_date`,
      p.kind ? [p.kind] : [],
    ).map((r) => ({ ...r, party: r.lease_id ? leaseLabel(ctx, r.lease_id) : r.ownership_account_id ? ownershipLabel(ctx, r.ownership_account_id) : r.vendor_name || '' }));
  },
  save(ctx: Ctx, p: any) {
    assert(p.gl_account_id, 'GL account is required');
    assert(p.amount_cents > 0, 'Amount must be greater than zero');
    assert(p.next_date, 'Next date is required');
    if (p.kind === 'Bill') assert(p.vendor_id && p.property_id, 'Vendor and property are required for recurring bills');
    else assert(p.lease_id || p.ownership_account_id, 'A lease or ownership account is required');
    return save(ctx, 'recurring', { kind: 'Charge', ...p }, ['kind', 'lease_id', 'ownership_account_id', 'vendor_id', 'property_id', 'unit_id', 'gl_account_id', 'amount_cents', 'memo', 'frequency', 'next_date', 'end_date', 'post_days_in_advance', 'is_active']);
  },
  remove(ctx: Ctx, id: number) {
    ctx.db.update('recurring', id, { is_active: 0 });
    return true;
  },
};

export const budgets = {
  list(ctx: Ctx) {
    return ctx.db.all('SELECT b.*, pr.name property_name, (SELECT COALESCE(SUM(amount_cents),0) FROM budget_lines WHERE budget_id=b.id) total_cents FROM budgets b LEFT JOIN properties pr ON pr.id=b.property_id ORDER BY fiscal_year DESC, name');
  },
  get(ctx: Ctx, id: number) {
    const budget = requireRow(ctx, 'budgets', id, 'Budget');
    const lines = ctx.db.all('SELECT * FROM budget_lines WHERE budget_id=?', [id]);
    const accounts = ctx.db.all("SELECT id, number, name, type FROM gl_accounts WHERE type IN ('Income','Expense') AND is_active=1 ORDER BY number");
    const grid: Record<number, number[]> = {};
    for (const a of accounts) grid[a.id] = Array(12).fill(0);
    for (const l of lines) if (grid[l.gl_account_id]) grid[l.gl_account_id][l.month - 1] = l.amount_cents;
    return { budget, accounts, grid };
  },
  save(ctx: Ctx, p: { id?: number; name: string; property_id?: number; fiscal_year: number; grid?: Record<string, number[]> }) {
    assert(p.name && p.fiscal_year, 'Name and fiscal year are required');
    return ctx.db.tx(() => {
      const id = save(ctx, 'budgets', p, ['name', 'property_id', 'fiscal_year']);
      if (p.grid) {
        ctx.db.run('DELETE FROM budget_lines WHERE budget_id=?', [id]);
        for (const [acct, months] of Object.entries(p.grid)) {
          months.forEach((amt, i) => { if (amt) ctx.db.insert('budget_lines', { budget_id: id, gl_account_id: Number(acct), month: i + 1, amount_cents: amt }); });
        }
      }
      return id;
    });
  },
  remove(ctx: Ctx, id: number) {
    ctx.db.delete('budgets', id);
    return true;
  },
  /** Budget vs actual per account for the fiscal year. Income shown positive. */
  vsActual(ctx: Ctx, id: number) {
    const { budget, accounts, grid } = budgets.get(ctx, id);
    const rows = accounts.map((a) => {
      const actual = Array(12).fill(0);
      const lines = ctx.db.all(
        `SELECT CAST(strftime('%m', t.date) AS INTEGER) m, SUM(l.amount_cents) amt FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id
         WHERE t.is_void=0 AND l.gl_account_id=? AND strftime('%Y', t.date)=? ${budget.property_id ? 'AND l.property_id=?' : ''} GROUP BY m`,
        budget.property_id ? [a.id, String(budget.fiscal_year), budget.property_id] : [a.id, String(budget.fiscal_year)],
      );
      for (const l of lines) actual[l.m - 1] = a.type === 'Income' ? -l.amt : l.amt;
      const b = grid[a.id];
      const bt = b.reduce((s, x) => s + x, 0);
      const at = actual.reduce((s, x) => s + x, 0);
      return { account: a, budget: b, actual, budget_total: bt, actual_total: at, variance: a.type === 'Income' ? at - bt : bt - at };
    }).filter((r) => r.budget_total || r.actual_total);
    return { budget, rows };
  },
};

export const managementFees = {
  /** Calculates management fees on cash collected (income received) per property for a month. */
  calculate(ctx: Ctx, p: { month: string }) {
    const from = startOfMonth(p.month + '-01');
    const to = endOfMonth(from);
    const props = ctx.db.all('SELECT * FROM properties WHERE is_active=1 AND management_fee_pct>0 ORDER BY name');
    const ar = L.sysAccount(ctx, 'AR');
    return props.map((pr) => {
      const collected = -ctx.db.value<number>(
        `SELECT COALESCE(SUM(l.amount_cents),0) FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id WHERE t.is_void=0 AND t.type='Payment' AND l.gl_account_id=? AND l.property_id=? AND t.date BETWEEN ? AND ?`,
        [ar, pr.id, from, to],
      );
      const fee = Math.max(Math.round((collected * pr.management_fee_pct) / 100), pr.management_fee_min_cents || 0);
      const posted = ctx.db.get(
        `SELECT t.id FROM transactions t JOIN transaction_lines l ON l.transaction_id=t.id WHERE t.type='Management fee' AND t.is_void=0 AND l.property_id=? AND t.reference=? LIMIT 1`,
        [pr.id, `MF-${p.month}`],
      );
      return { property_id: pr.id, property_name: pr.name, pct: pr.management_fee_pct, collected_cents: collected, fee_cents: fee, posted_id: posted?.id ?? null, operating_account_id: pr.operating_account_id };
    });
  },
  post(ctx: Ctx, p: { month: string; property_ids: number[] }) {
    const calc = managementFees.calculate(ctx, p).filter((r) => p.property_ids.includes(r.property_id) && !r.posted_id && r.fee_cents > 0);
    const exp = L.sysAccount(ctx, 'MGMT_FEE_EXPENSE');
    const date = endOfMonth(p.month + '-01');
    return ctx.db.tx(() =>
      calc.map((r) =>
        L.postTransaction(ctx, { type: 'Management fee', date, reference: `MF-${p.month}`, memo: `Management fee ${r.pct}% of ${(r.collected_cents / 100).toFixed(2)}`, bank_account_id: r.operating_account_id }, [
          { gl_account_id: exp, amount_cents: r.fee_cents, property_id: r.property_id },
          { gl_account_id: r.operating_account_id || L.sysAccount(ctx, 'OPERATING_BANK'), amount_cents: -r.fee_cents, property_id: r.property_id },
        ]),
      ),
    );
  },
};

export const ownerDraws = {
  /** Suggested distributions: property cash less reserve and unpaid bills. */
  suggest(ctx: Ctx) {
    const ap = L.sysAccount(ctx, 'AP');
    return ctx.db.all("SELECT * FROM properties WHERE is_active=1 AND category<>'Association' ORDER BY name").map((pr) => {
      const cash = L.propertyCash(ctx, pr.id);
      const unpaid = -L.accountBalance(ctx, ap, undefined, pr.id);
      const liab = -L.accountBalance(ctx, L.sysAccount(ctx, 'DEPOSIT_LIABILITY'), undefined, pr.id);
      const available = cash - (pr.reserve_cents || 0) - unpaid - liab;
      const owners = ctx.db.all(`SELECT ro.id, ${NAME_SQL('ro')} name, po.ownership_pct FROM property_owners po JOIN rental_owners ro ON ro.id=po.owner_id WHERE po.property_id=?`, [pr.id]);
      return { property_id: pr.id, property_name: pr.name, cash_cents: cash, reserve_cents: pr.reserve_cents || 0, unpaid_bills_cents: unpaid, deposits_held_cents: liab, available_cents: Math.max(0, available), owners, operating_account_id: pr.operating_account_id };
    });
  },
};
