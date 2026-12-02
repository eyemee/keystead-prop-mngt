import { describe, it, expect } from 'vitest';
import initSqlJs from 'sql.js';
import { CoreHost } from '../src/core/host';
import { MemoryStorage } from '../src/core/context';
import { parseBankCsv, parseAmountCents } from '../src/core/bank-csv';
import * as L from '../src/core/ledger';
import { addDays, today } from '../src/core/util';

let SQL: any;
async function host(seed = false) {
  SQL ??= await initSqlJs();
  const h = new CoreHost({ SQL, storage: new MemoryStorage() });
  const r = await h.call('auth.setup', { company_name: 'Test Co', first_name: 'Ada', last_name: 'Admin', email: 'ada@test.com', password: 'password1', seed });
  expect(r.ok).toBe(true);
  return h;
}
async function call(h: CoreHost, m: string, a?: any) {
  const r = await h.call(m, a);
  if (!r.ok) throw new Error(`${m}: ${r.error}`);
  return r.data;
}

async function leaseFixture(h: CoreHost) {
  const pid = await call(h, 'properties.save', { name: 'Test Apts', units: [{ unit_number: '1' }, { unit_number: '2' }, { unit_number: '3' }] });
  const units = await call(h, 'units.list', { property_id: pid });
  const start = addDays(today(), -30);
  const ids: number[] = [];
  for (const u of units.slice(0, 2)) {
    ids.push(await call(h, 'leases.create', { unit_id: u.id, lease_type: 'Fixed', start_date: start, end_date: addDays(today(), 300), rent_cents: 100000, new_tenants: [{ first_name: 'T', last_name: `U${u.id}` }] }));
  }
  return { pid, units, leaseIds: ids };
}

describe('bank csv parsing', () => {
  it('parses signed and debit/credit layouts', () => {
    expect(parseAmountCents('$1,234.5')).toBe(123450);
    expect(parseAmountCents('(12.00)')).toBe(-1200);
    expect(parseAmountCents('-0.07')).toBe(-7);
    const a = parseBankCsv('Date,Description,Amount\n2026-11-02,"RENT, UNIT 1",1250.00\r\n11/3/2026,Fee,-15\n');
    expect(a).toEqual([
      { date: '2026-11-02', description: 'RENT, UNIT 1', reference: null, amount_cents: 125000 },
      { date: '2026-11-03', description: 'Fee', reference: null, amount_cents: -1500 },
    ]);
    const b = parseBankCsv('Posted Date,Payee,Check Number,Debit,Credit\n11/04/26,Plumber,1042,250.00,\n11/05/26,Deposit,,,900\n');
    expect(b.map((x) => [x.date, x.amount_cents, x.reference])).toEqual([['2026-11-04', -25000, '1042'], ['2026-11-05', 90000, null]]);
    expect(() => parseBankCsv('Foo,Bar\n1,2')).toThrow(/header/);
    expect(() => parseAmountCents('12.345')).toThrow();
  });
});

describe('renters insurance', () => {
  it('counts each active lease once by best policy in force', async () => {
    const h = await host();
    const { leaseIds: [a, b] } = await leaseFixture(h);
    let s = await call(h, 'dashboard.summary');
    expect(s.insurance).toEqual({ msi: 0, third_party: 0, uninsured_required: 0, uninsured_not_required: 2, total: 2 });
    await call(h, 'insurance.setRequired', { lease_id: a, required: true });
    await call(h, 'insurance.setRequired', { lease_id: b, required: true });
    await call(h, 'insurance.savePolicy', { lease_id: a, source: 'Third party', effective_date: addDays(today(), -10), expiration_date: addDays(today(), 10) });
    await call(h, 'insurance.savePolicy', { lease_id: a, source: 'MSI', effective_date: addDays(today(), -10) });
    // expired policy does not count
    await call(h, 'insurance.savePolicy', { lease_id: b, source: 'Third party', effective_date: addDays(today(), -400), expiration_date: addDays(today(), -1) });
    s = await call(h, 'dashboard.summary');
    expect(s.insurance).toEqual({ msi: 1, third_party: 0, uninsured_required: 1, uninsured_not_required: 0, total: 2 });
    expect((await call(h, 'insurance.list', { category: 'Uninsured required' })).map((r: any) => r.id)).toEqual([b]);
    await expect(call(h, 'insurance.savePolicy', { lease_id: a, source: 'Other' })).rejects.toThrow(/MSI or Third party/);
  });
});

describe('listing summary', () => {
  it('splits units by occupancy and listing', async () => {
    const h = await host();
    const { units } = await leaseFixture(h);
    await call(h, 'listings.save', { unit_id: units[2].id, rent_cents: 100000 });
    await call(h, 'listings.save', { unit_id: units[0].id, rent_cents: 100000 });
    const s = await call(h, 'dashboard.summary');
    expect(s.listingSummary).toEqual({ total: 3, vacant_unlisted: 0, vacant_listed: 1, occupied_unlisted: 1, occupied_listed: 1 });
  });
});

describe('bank feed', () => {
  it('imports without duplicates and only matches equal amounts on the same account', async () => {
    const h = await host();
    const { leaseIds: [a] } = await leaseFixture(h);
    const ctx = h.ctx();
    const bank = L.sysAccount(ctx, 'OPERATING_BANK');
    const pay = L.postPayment(ctx, { lease_id: a }, { date: today(), amount_cents: 50000, payment_method: 'Check' });
    const dep = L.createDeposit(ctx, { bank_account_id: bank, date: today(), payment_ids: [pay] });
    const csv = `Date,Description,Amount\n${today()},DEPOSIT,500.00\n${today()},FEE,-5.00\n${today()},FEE,-5.00\n`;
    expect(await call(h, 'bankFeed.importCsv', { bank_account_id: bank, csv })).toEqual({ added: 3, skipped: 0 });
    expect(await call(h, 'bankFeed.importCsv', { bank_account_id: bank, csv })).toEqual({ added: 0, skipped: 3 });
    const lines = await call(h, 'bankFeed.list', { status: 'Unmatched' });
    const depLine = lines.find((l: any) => l.amount_cents === 50000);
    const feeLine = lines.find((l: any) => l.amount_cents === -500);
    const sugg = await call(h, 'bankFeed.suggestMatches', depLine.id);
    expect(sugg.map((x: any) => x.id)).toEqual([dep]);
    expect(await call(h, 'bankFeed.suggestMatches', feeLine.id)).toEqual([]);
    await expect(call(h, 'bankFeed.match', { id: feeLine.id, transaction_id: dep })).rejects.toThrow(/does not equal/);
    await call(h, 'bankFeed.match', { id: depLine.id, transaction_id: dep });
    let s = await call(h, 'dashboard.summary');
    expect(s.bankFeed.count).toBe(2);
    await call(h, 'bankFeed.exclude', feeLine.id);
    s = await call(h, 'dashboard.summary');
    expect(s.bankFeed.count).toBe(1);
  });
});

describe('dashboard on demo data', () => {
  it('fills every new widget', async () => {
    const h = await host(true);
    const s = await call(h, 'dashboard.summary');
    const ins = s.insurance;
    expect(ins.msi + ins.third_party + ins.uninsured_required + ins.uninsured_not_required).toBe(ins.total);
    expect(ins.msi).toBeGreaterThan(0);
    expect(ins.third_party).toBeGreaterThan(0);
    expect(ins.uninsured_required).toBeGreaterThan(0);
    const ls = s.listingSummary;
    expect(ls.vacant_listed + ls.vacant_unlisted + ls.occupied_listed + ls.occupied_unlisted).toBe(ls.total);
    expect(ls.total).toBe(s.occupancy.units);
    expect(ls.occupied_listed).toBe(1);
    expect(s.applicationTabs.New.count + s.applicationTabs.Undecided.count + s.applicationTabs.Approved.count).toBe(3);
    expect(s.associationBalances.total).toBeGreaterThan(0);
    expect(s.associationBalances.top.length).toBeLessThanOrEqual(5);
    expect(s.violations.unresolvedCount).toBe(2);
    expect(s.bankFeed.count).toBe(4);
    const act = await call(h, 'dashboard.listActivity', { from: addDays(today(), -6), to: today() });
    expect(act.items.length).toBeGreaterThan(0);
    expect(act.items.every((i: any) => i.at.slice(0, 10) >= act.from && i.at.slice(0, 10) <= act.to)).toBe(true);
    await expect(call(h, 'dashboard.listActivity', { from: today(), to: addDays(today(), -1) })).rejects.toThrow();
  }, 60000);
});

describe('migration', () => {
  it('adds insurance_required to a v1 database', async () => {
    const h = await host();
    h.db.exec('CREATE TABLE leases_old AS SELECT * FROM leases');
    h.db.exec('DROP TABLE leases');
    h.db.exec('CREATE TABLE leases AS SELECT id, unit_id, status FROM leases_old');
    h.db.exec("UPDATE meta SET value='1' WHERE key='schema_version'");
    const h2 = new CoreHost({ SQL, data: h.export(), storage: new MemoryStorage() });
    const cols = h2.db.all('PRAGMA table_info(leases)').map((c: any) => c.name);
    expect(cols).toContain('insurance_required');
    expect(h2.db.value("SELECT value FROM meta WHERE key='schema_version'")).toBe('2');
  });
});
