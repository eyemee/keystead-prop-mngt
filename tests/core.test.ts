import { describe, it, expect, beforeEach } from 'vitest';
import initSqlJs from 'sql.js';
import { CoreHost } from '../src/core/host';
import { MemoryStorage } from '../src/core/context';
import * as L from '../src/core/ledger';
import { services } from '../src/core/api';
import { runDaily } from '../src/core/services/engine';
import { addDays, today } from '../src/core/util';

let SQL: any;
async function host() {
  SQL ??= await initSqlJs();
  const h = new CoreHost({ SQL, storage: new MemoryStorage() });
  const r = await h.call('auth.setup', { company_name: 'Test Co', first_name: 'Ada', last_name: 'Admin', email: 'ada@test.com', password: 'password1' });
  expect(r.ok).toBe(true);
  return h;
}
async function call(h: CoreHost, m: string, a?: any) {
  const r = await h.call(m, a);
  if (!r.ok) throw new Error(`${m}: ${r.error}`);
  return r.data;
}

describe('auth', () => {
  it('requires login and rejects bad passwords', async () => {
    const h = await host();
    await call(h, 'auth.logout');
    expect((await h.call('properties.list', {})).ok).toBe(false);
    expect((await h.call('auth.login', { email: 'ada@test.com', password: 'nope' })).ok).toBe(false);
    expect((await h.call('auth.login', { email: 'ADA@test.com', password: 'password1' })).ok).toBe(true);
  });
});

describe('lease lifecycle and ledger', () => {
  let h: CoreHost;
  let leaseId: number;
  beforeEach(async () => {
    h = await host();
    const pid = await call(h, 'properties.save', { name: 'Test Apts', units: [{ unit_number: '1', market_rent_cents: 100000 }, { unit_number: '2' }] });
    const unit = (await call(h, 'units.list', { property_id: pid }))[0];
    leaseId = await call(h, 'leases.create', { unit_id: unit.id, lease_type: 'Fixed', start_date: today().slice(0, 8) + '01', end_date: addDays(today(), 300), rent_cents: 100000, deposit_cents: 100000, new_tenants: [{ first_name: 'Tess', last_name: 'Tenant' }] });
  });

  it('charges deposit and posts recurring rent', async () => {
    const ctx = h.ctx();
    runDaily(ctx, today().slice(0, 8) + '02');
    const lease = await call(h, 'leases.get', leaseId);
    expect(lease.balance_cents).toBe(200000); // deposit + first rent
    expect(lease.recurring.length).toBe(1);
    // idempotent
    runDaily(ctx, today().slice(0, 8) + '02');
    expect((await call(h, 'leases.get', leaseId)).balance_cents).toBe(200000);
  });

  it('records payment, deposit to bank, balances the books', async () => {
    await call(h, 'system.runDaily');
    const owed = (await call(h, 'leases.get', leaseId)).balance_cents;
    const payId = await call(h, 'leases.payment', { lease_id: leaseId, date: today(), amount_cents: owed });
    const lease = await call(h, 'leases.get', leaseId);
    expect(lease.balance_cents).toBe(0);
    expect(lease.deposits_held_cents).toBe(100000);
    const und = await call(h, 'banking.undepositedFunds');
    expect(und.map((x: any) => x.id)).toContain(payId);
    const bank = (await call(h, 'banking.accounts'))[0];
    await call(h, 'banking.deposit', { bank_account_id: bank.id, date: today(), payment_ids: [payId] });
    const accts = await call(h, 'banking.accounts');
    expect(accts[0].balance_cents).toBe(owed);
    const tb = await call(h, 'reports.run', { id: 'trial_balance', params: {} });
    expect(tb.totals.debit).toBe(tb.totals.credit);
    const bs = await call(h, 'reports.run', { id: 'balance_sheet', params: {} });
    expect(bs.notes).toBe('Balanced');
    // cannot void a deposited payment
    expect((await h.call('transactions.void', payId)).ok).toBe(false);
  });

  it('bills and bill payments flow through A/P', async () => {
    const vid = await call(h, 'vendors.save', { company_name: 'Fixit' });
    const pid = (await call(h, 'properties.list', {}))[0].id;
    const gl = (await call(h, 'glAccounts.options', { types: ['Expense'] }))[0].id;
    const billId = await call(h, 'bills.create', { vendor_id: vid, date: today(), due_date: today(), lines: [{ gl_account_id: gl, property_id: pid, amount_cents: 12345 }] });
    expect((await call(h, 'bills.list', { status: 'Unpaid' })).length).toBe(1);
    const bank = (await call(h, 'banking.accounts'))[0];
    await call(h, 'bills.pay', { bank_account_id: bank.id, date: today(), items: [{ bill_id: billId, amount_cents: 12345 }] });
    expect((await call(h, 'bills.list', { status: 'Unpaid' })).length).toBe(0);
    expect((await call(h, 'vendors.get', vid)).balance_cents).toBe(0);
  });

  it('assesses a late fee once after grace period', async () => {
    const ctx = h.ctx();
    const start = today().slice(0, 8) + '01';
    runDaily(ctx, start);
    const res = runDaily(ctx, addDays(start, 10));
    expect(res.lateFees).toBe(1);
    expect(runDaily(ctx, addDays(start, 11)).lateFees).toBe(0);
  });

  it('move out stops future rent; renewal changes rent', async () => {
    await call(h, 'leases.renew', { lease_id: leaseId, start_date: addDays(today(), 301), end_date: addDays(today(), 666), rent_cents: 110000 });
    const l = await call(h, 'leases.get', leaseId);
    expect(l.lease.rent_cents).toBe(110000);
    expect(l.recurring.filter((r: any) => r.is_active).length).toBe(2);
    await call(h, 'leases.moveOut', { lease_id: leaseId, move_out_date: addDays(today(), 10) });
    expect((await call(h, 'leases.get', leaseId)).lease.move_out_date).toBe(addDays(today(), 10));
  });

  it('rejects unbalanced journal entries', async () => {
    const accts = await call(h, 'glAccounts.options', {});
    const r = await h.call('transactions.journalEntry', { date: today(), lines: [{ gl_account_id: accts[0].id, amount_cents: 100 }, { gl_account_id: accts[1].id, amount_cents: -99 }] });
    expect(r.ok).toBe(false);
  });
});

describe('demo data', () => {
  it('seeds a consistent portfolio and every report runs', async () => {
    SQL ??= await initSqlJs();
    const h = new CoreHost({ SQL, storage: new MemoryStorage() });
    await call(h, 'auth.setup', { company_name: 'Demo', first_name: 'A', last_name: 'B', email: 'a@b.com', password: 'password1', seed: true });
    const s = await call(h, 'dashboard.summary');
    expect(s.occupancy.units).toBeGreaterThan(15);
    expect(s.outstanding.total).toBeGreaterThan(0);
    const tb = await call(h, 'reports.run', { id: 'trial_balance', params: {} });
    expect(tb.totals.debit).toBe(tb.totals.credit);
    expect((await call(h, 'reports.run', { id: 'balance_sheet', params: {} })).notes).toBe('Balanced');
    const catalog = await call(h, 'reports.catalog');
    const leaseId = (await call(h, 'leases.list', { status: 'Active' }))[0].id;
    const ownerId = (await call(h, 'owners.list', {}))[0].id;
    const budgetId = (await call(h, 'budgets.list'))[0].id;
    for (const r of catalog) {
      const out = await call(h, 'reports.run', { id: r.id, params: { lease_id: leaseId, owner_id: ownerId, budget_id: budgetId } });
      expect(Array.isArray(out.rows)).toBe(true);
    }
    const a = await call(h, 'dashboard.analytics', {});
    expect(a.series.length).toBe(12);
    expect((await call(h, 'dashboard.search', 'Oak')).length).toBeGreaterThan(0);
    // ledger integrity: every transaction sums to zero
    const bad = h.db.value('SELECT COUNT(*) FROM (SELECT transaction_id, SUM(amount_cents) s FROM transaction_lines GROUP BY transaction_id HAVING s<>0)');
    expect(bad).toBe(0);
    // every list endpoint works
    for (const m of ['tenants.list', 'owners.list', 'units.list', 'listings.list', 'applicants.list', 'renewals.expiring', 'ownershipAccounts.list', 'associationOwners.list', 'violations.list', 'glAccounts.list', 'transactions.list', 'banking.accounts', 'bills.list', 'recurring.list', 'vendors.list', 'workOrders.list', 'tasks.list', 'inspections.list', 'announcements.list', 'templates.list', 'messages.list', 'files.list', 'dashboard.notifications', 'ownerDraws.suggest', 'messages.contacts']) {
      await call(h, m, {});
    }
    const mf = await call(h, 'managementFees.calculate', { month: today().slice(0, 7) });
    expect(mf.length).toBeGreaterThan(0);
    // email merge
    const res = await call(h, 'messages.sendEmail', { recipients: [{ group: 'tenants' }], subject: 'Hi {{first_name}}', body: 'Balance {{balance}}' });
    expect(res.total).toBeGreaterThan(5);
  }, 60000);
});

describe('persistence', () => {
  it('round-trips through export', async () => {
    const h = await host();
    await call(h, 'properties.save', { name: 'Persisted' });
    const bytes = h.export();
    const h2 = new CoreHost({ SQL, data: bytes, storage: new MemoryStorage() });
    await call(h2, 'auth.login', { email: 'ada@test.com', password: 'password1' });
    expect((await call(h2, 'properties.list', {}))[0].name).toBe('Persisted');
  });
});
