import { describe, it, expect } from 'vitest';
import initSqlJs from 'sql.js';
import { CoreHost } from '../src/core/host';
import { MemoryStorage } from '../src/core/context';
import { addDays, today } from '../src/core/util';

let SQL: any;
async function host() {
  SQL ??= await initSqlJs();
  const h = new CoreHost({ SQL, storage: new MemoryStorage() });
  expect((await h.call('auth.setup', { company_name: 'T', first_name: 'A', last_name: 'B', email: 'a@b.com', password: 'password1' })).ok).toBe(true);
  return h;
}
async function call(h: CoreHost, m: string, a?: any) {
  const r = await h.call(m, a);
  if (!r.ok) throw new Error(`${m}: ${r.error}`);
  return r.data;
}

describe('listings', () => {
  it('splits listed and unlisted units, lists and delists in bulk', async () => {
    const h = await host();
    const pid = await call(h, 'properties.save', { name: 'Garden Row', subtype: 'Multi-building complex', units: [{ unit_number: '2B', market_rent_cents: 75000 }, { unit_number: '2C', market_rent_cents: 80000 }, { unit_number: '2D' }, { unit_number: '3A', market_rent_cents: 90000 }] });
    const units = await call(h, 'units.list', { property_id: pid });
    const id = (n: string) => units.find((u: any) => u.unit_number === n).id;
    // 3A is occupied with no notice: never shown
    await call(h, 'leases.create', { unit_id: id('3A'), lease_type: 'Fixed', start_date: addDays(today(), -10), end_date: addDays(today(), 300), rent_cents: 90000, new_tenants: [{ first_name: 'T', last_name: 'X' }] });

    expect((await call(h, 'listings.list', { view: 'Listed' })).length).toBe(0);
    expect((await call(h, 'listings.list', { view: 'Unlisted' })).map((r: any) => r.unit_number)).toEqual(['2B', '2C', '2D']);

    // 2D has no market rent, so it is skipped
    const r = await call(h, 'listings.publishMany', { unit_ids: [id('2B'), id('2C'), id('2D')] });
    expect(r.listed).toBe(2);
    expect(r.skipped).toEqual(['Garden Row - 2D']);
    const listed = await call(h, 'listings.list', { view: 'Listed' });
    expect(listed.map((x: any) => [x.unit_number, x.rent_cents, x.listed_date])).toEqual([['2B', 75000, today()], ['2C', 80000, today()]]);
    expect((await call(h, 'listings.list', { view: 'Unlisted' })).map((x: any) => x.unit_number)).toEqual(['2D']);

    // prev / next within the tab
    const d = await call(h, 'listings.getDetail', { unit_id: id('2B'), view: 'Listed' });
    expect([d.prev_id, d.next_id, d.position, d.count]).toEqual([null, id('2C'), 1, 2]);
    expect(d.label).toBe('Garden Row (Multi-building complex) - 2B');

    await call(h, 'listings.unpublishMany', { unit_ids: [id('2C')] });
    expect((await call(h, 'listings.list', { view: 'Listed' })).map((x: any) => x.unit_number)).toEqual(['2B']);

    // editing lease terms on a delisted unit keeps it delisted
    await call(h, 'listings.save', { unit_id: id('2C'), lease_terms: '12 months' });
    expect((await call(h, 'listings.get', id('2C'))).is_published).toBe(0);
    await expect(call(h, 'listings.save', { unit_id: id('2C'), rent_cents: 0 })).rejects.toThrow(/Rent is required/);
  });

  it('edits unit details inline and exports escaped HTML', async () => {
    const h = await host();
    const pid = await call(h, 'properties.save', { name: 'Elm <St>', units: [{ unit_number: '1', market_rent_cents: 120000 }] });
    const unit = (await call(h, 'units.list', { property_id: pid }))[0];
    await call(h, 'listings.saveUnitDetails', { unit_id: unit.id, description: 'Sunny & quiet <script>', beds: 2, baths: 1.5, sqft: 900, features: 'Dishwasher' });
    await expect(call(h, 'listings.saveUnitDetails', { unit_id: unit.id, description: 'x'.repeat(2001) })).rejects.toThrow(/2,000/);
    await expect(call(h, 'listings.getHtml', unit.id)).rejects.toThrow(/no listing/);
    await call(h, 'listings.save', { unit_id: unit.id, rent_cents: 120000, available_date: today(), contact_name: 'Leasing' });
    const out = await call(h, 'listings.getHtml', unit.id);
    expect(out.html).toContain('Sunny &amp; quiet &lt;script&gt;');
    expect(out.html).not.toContain('<script>');
    expect(out.html).toContain('$1,200.00');
    expect(out.html).toContain('2 bed · 1.5 bath · 900 sq ft');
    expect(out.file_name).toMatch(/^listing-elm-st-1\.html$/);
  });
});

describe('sample company listings', () => {
  it('has listed and unlisted units with photos and descriptions', async () => {
    SQL ??= await initSqlJs();
    const h = new CoreHost({ SQL, storage: new MemoryStorage() });
    await call(h, 'auth.setup', { company_name: 'Demo', first_name: 'A', last_name: 'B', email: 'a@b.com', password: 'password1', seed: true });
    const listed = await call(h, 'listings.list', { view: 'Listed' });
    const unlisted = await call(h, 'listings.list', { view: 'Unlisted' });
    expect(listed.length).toBe(3);
    expect(unlisted.map((u: any) => u.property_name).sort()).toEqual(['18 Linden Lane', 'Downtown Commerce Center']);
    for (const u of [...listed, ...unlisted]) {
      const d = await call(h, 'listings.getDetail', { unit_id: u.unit_id });
      expect(d.images.length).toBeGreaterThan(0);
      expect(d.unit.description).toBeTruthy();
      const img = await call(h, 'files.download', d.images[0].id);
      expect(img.mime_type).toBe('image/jpeg');
      expect(img.data_base64.length).toBeGreaterThan(10000);
    }
    for (const l of listed) expect((await call(h, 'listings.get', l.unit_id)).lease_terms).toBeTruthy();
  }, 60000);
});
