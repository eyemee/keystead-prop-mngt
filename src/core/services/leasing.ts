import type { Ctx } from '../context';
import { assert, addDays, daysBetween, fullName } from '../util';
import { audit, requireRow, save, todayOf, NAME_SQL, getSetting } from './common';
import { CONTACT_KEYS, leases, leaseLabel } from './rentals';
import * as L from '../ledger';

const LISTING_KEYS = ['unit_id', 'rent_cents', 'deposit_cents', 'available_date', 'listed_date', 'lease_terms', 'title', 'description', 'pets_allowed', 'contact_name', 'contact_phone', 'contact_email', 'is_published'];
const APPLICANT_KEYS = ['unit_id', 'status', 'application_date', 'desired_move_in', 'employer', 'monthly_income_cents', 'current_address', 'current_landlord', 'current_landlord_phone', 'current_rent_cents', 'screening_status', 'credit_score', 'background_result', 'application_fee_cents', 'application_fee_paid', 'group_id', 'notes', 'decision_date'];

const LISTING_ROW_SQL = `SELECT u.id unit_id, u.unit_number, u.beds, u.baths, u.sqft, u.market_rent_cents, pr.id property_id, pr.name property_name, pr.subtype property_type, pr.address1, pr.city, pr.state,
     li.id listing_id, li.rent_cents, li.deposit_cents, li.available_date, li.listed_date, li.is_published, li.title, li.description,
     EXISTS(SELECT 1 FROM leases l WHERE l.unit_id=u.id AND l.status='Active') AS occupied,
     (SELECT COUNT(*) FROM applicants a WHERE a.unit_id=u.id AND a.status IN ('New','Undecided')) AS open_applications,
     (SELECT MAX(COALESCE(move_out_date,end_date)) FROM leases l WHERE l.unit_id=u.id AND l.status='Past') AS last_move_out
   FROM units u JOIN properties pr ON pr.id=u.property_id LEFT JOIN listings li ON li.unit_id=u.id
   WHERE u.is_active=1 AND pr.is_active=1 AND pr.category<>'Association'`;

/** A unit can be listed when it is vacant, or occupied with a move-out on file. */
const LISTABLE_SQL = `NOT EXISTS(SELECT 1 FROM leases l WHERE l.unit_id=u.id AND l.status IN ('Active','Future') AND l.move_out_date IS NULL)`;

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const money = (c: number | null | undefined) => (c == null ? '' : `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const mdy = (d: string | null | undefined) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}/${d.slice(0, 4)}` : '');

export const listings = {
  /**
   * view 'Listed': published listings (vacant or with notice given).
   * view 'Unlisted': vacant / notice-given units with no published listing.
   * No view: both (the legacy behaviour).
   */
  list(ctx: Ctx, p: { includeUnlisted?: boolean; view?: 'Listed' | 'Unlisted'; property_id?: number } = {}) {
    const t = todayOf(ctx);
    const where: string[] = [];
    const params: any[] = [];
    if (p.view === 'Listed') where.push('li.is_published=1');
    else if (p.view === 'Unlisted') where.push(`COALESCE(li.is_published,0)=0 AND ${LISTABLE_SQL}`);
    else where.push(`(${LISTABLE_SQL} OR li.is_published=1)`);
    if (p.property_id) { where.push('pr.id=?'); params.push(p.property_id); }
    const rows = ctx.db.all(`${LISTING_ROW_SQL} AND ${where.join(' AND ')} ORDER BY pr.name, u.unit_number`, params);
    const out = rows.map((r) => ({ ...r, days_vacant: r.last_move_out ? Math.max(0, daysBetween(r.last_move_out, t)) : null, is_listed: !!(r.listing_id && r.is_published), occupied: !!r.occupied }));
    return p.includeUnlisted === false ? out.filter((r) => r.is_listed) : out;
  },

  get(ctx: Ctx, unitId: number) {
    return ctx.db.get('SELECT * FROM listings WHERE unit_id=?', [unitId]) ?? null;
  },

  /** Everything the listing page shows, plus previous / next unit in the same tab. */
  getDetail(ctx: Ctx, p: { unit_id: number; view?: 'Listed' | 'Unlisted' }) {
    const unit = requireRow(ctx, 'units', p.unit_id, 'Unit');
    const property = requireRow(ctx, 'properties', unit.property_id, 'Property');
    const listing = listings.get(ctx, p.unit_id);
    const natural = listing?.is_published ? 'Listed' : 'Unlisted';
    let view = p.view ?? natural;
    let ids = listings.list(ctx, { view }).map((r) => r.unit_id);
    // the unit just moved tabs (listed or delisted): follow it
    if (!ids.includes(p.unit_id) && view !== natural) { view = natural; ids = listings.list(ctx, { view }).map((r) => r.unit_id); }
    const i = ids.indexOf(p.unit_id);
    const images = ctx.db.all("SELECT id, title, file_name, mime_type FROM files WHERE entity_type='unit' AND entity_id=? AND mime_type LIKE 'image/%' ORDER BY created_at, id", [p.unit_id]);
    const occupied = !!ctx.db.value("SELECT 1 FROM leases WHERE unit_id=? AND status='Active'", [p.unit_id]);
    return {
      unit, property, listing, images, occupied, view,
      is_listed: !!listing?.is_published,
      label: `${property.name}${property.subtype ? ` (${property.subtype})` : ''} - ${unit.unit_number}`,
      address: [unit.address1 || property.address1, property.city, [property.state, property.zip].filter(Boolean).join(' ')].filter(Boolean).join(', '),
      prev_id: i > 0 ? ids[i - 1] : null,
      next_id: i >= 0 && i < ids.length - 1 ? ids[i + 1] : null,
      position: i >= 0 ? i + 1 : null,
      count: ids.length,
    };
  },

  save(ctx: Ctx, p: any) {
    assert(p.unit_id, 'Unit is required');
    if (p.rent_cents !== undefined) assert(Number.isInteger(p.rent_cents) && p.rent_cents > 0, 'Rent is required');
    const existing = ctx.db.get('SELECT id, listed_date, is_published FROM listings WHERE unit_id=?', [p.unit_id]);
    const publishing = (p.is_published ?? existing?.is_published ?? 1) && !existing?.is_published;
    const data = { ...p, id: existing?.id, listed_date: p.listed_date || (publishing ? todayOf(ctx) : existing?.listed_date) || todayOf(ctx), is_published: p.is_published ?? existing?.is_published ?? 1 };
    return save(ctx, 'listings', data, LISTING_KEYS);
  },

  /** Inline edit of the unit facts shown on a listing. */
  saveUnitDetails(ctx: Ctx, p: { unit_id: number; description?: string | null; beds?: number | null; baths?: number | null; sqft?: number | null; features?: string | null }) {
    requireRow(ctx, 'units', p.unit_id, 'Unit');
    if (p.description != null) assert(p.description.length <= 2000, 'Description can be at most 2,000 characters');
    for (const k of ['beds', 'baths', 'sqft'] as const) if (p[k] != null) assert(Number(p[k]) >= 0, 'Beds, baths and size cannot be negative');
    ctx.db.update('units', p.unit_id, { description: p.description ?? null, beds: p.beds ?? null, baths: p.baths ?? null, sqft: p.sqft ?? null, features: p.features ?? null });
    return true;
  },

  unlist(ctx: Ctx, unitId: number) {
    ctx.db.run('UPDATE listings SET is_published=0 WHERE unit_id=?', [unitId]);
    return true;
  },

  /** Publish several units at once. New listings start from the unit's market rent, available today. */
  publishMany(ctx: Ctx, p: { unit_ids: number[] }) {
    assert(p.unit_ids?.length, 'Select at least one unit');
    const t = todayOf(ctx);
    let listed = 0;
    const skipped: string[] = [];
    ctx.db.tx(() => {
      for (const id of p.unit_ids) {
        const u = ctx.db.get('SELECT u.id, u.unit_number, u.market_rent_cents, pr.name FROM units u JOIN properties pr ON pr.id=u.property_id WHERE u.id=?', [id]);
        if (!u) continue;
        const li = listings.get(ctx, id);
        const rent = li?.rent_cents || u.market_rent_cents;
        if (!rent) { skipped.push(`${u.name} - ${u.unit_number}`); continue; }
        listings.save(ctx, { unit_id: id, rent_cents: rent, deposit_cents: li?.deposit_cents ?? rent, available_date: li?.available_date && li.available_date >= t ? li.available_date : t, is_published: 1 });
        listed++;
      }
    });
    return { listed, skipped };
  },

  unpublishMany(ctx: Ctx, p: { unit_ids: number[] }) {
    assert(p.unit_ids?.length, 'Select at least one unit');
    ctx.db.tx(() => { for (const id of p.unit_ids) listings.unlist(ctx, id); });
    return { delisted: p.unit_ids.length };
  },

  /** A standalone HTML page for the listing, to post on a website or send to a prospect. */
  getHtml(ctx: Ctx, unitId: number) {
    const d = listings.getDetail(ctx, { unit_id: unitId });
    const l = d.listing;
    assert(l, 'This unit has no listing yet');
    const facts = [d.unit.beds != null ? `${d.unit.beds} bed` : '', d.unit.baths != null ? `${d.unit.baths} bath` : '', d.unit.sqft ? `${d.unit.sqft} sq ft` : ''].filter(Boolean).join(' · ');
    const contact = [l.contact_name, l.contact_phone, l.contact_email].filter(Boolean).map(esc).join(' · ');
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(l.title || d.label)}</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:720px;margin:40px auto;padding:0 20px;color:#17222b;line-height:1.55}h1{font-size:28px;margin:0 0 4px}.addr{color:#5e6c77;margin:0 0 24px}dl{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:0 0 24px}dt{font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:#5e6c77}dd{margin:2px 0 0;font-size:18px;font-weight:600}h2{font-size:16px;margin:24px 0 6px}p{margin:0 0 12px;white-space:pre-line}</style></head><body>
<h1>${esc(l.title || d.label)}</h1><p class="addr">${esc(d.address)}</p>
<dl><div><dt>Rent</dt><dd>${money(l.rent_cents)}</dd></div><div><dt>Deposit</dt><dd>${money(l.deposit_cents)}</dd></div><div><dt>Available</dt><dd>${mdy(l.available_date)}</dd></div></dl>
${facts ? `<p><b>${esc(facts)}</b></p>` : ''}${l.description || d.unit.description ? `<h2>About this unit</h2><p>${esc(l.description || d.unit.description)}</p>` : ''}${d.unit.features ? `<h2>Amenities</h2><p>${esc(d.unit.features)}</p>` : ''}${l.pets_allowed ? `<h2>Pets</h2><p>${esc(l.pets_allowed)}</p>` : ''}${l.lease_terms ? `<h2>Lease terms</h2><p>${esc(l.lease_terms)}</p>` : ''}${contact ? `<h2>Contact</h2><p>${contact}</p>` : ''}
</body></html>`;
    return { file_name: `listing-${d.property.name}-${d.unit.unit_number}.html`.replace(/[^\w.-]+/g, '-').replace(/-{2,}/g, '-').toLowerCase(), html };
  },
};

export const applicants = {
  list(ctx: Ctx, p: { status?: string } = {}) {
    const where = p.status && p.status !== 'All' ? 'WHERE a.status=?' : '';
    return ctx.db.all(
      `SELECT a.*, ${NAME_SQL('c')} AS name, c.email, c.phone, u.unit_number, pr.name property_name, pr.id property_id
       FROM applicants a JOIN contacts c ON c.id=a.contact_id LEFT JOIN units u ON u.id=a.unit_id LEFT JOIN properties pr ON pr.id=u.property_id
       ${where} ORDER BY a.application_date DESC, a.id DESC`,
      where ? [p.status] : [],
    );
  },

  get(ctx: Ctx, id: number) {
    const a = requireRow(ctx, 'applicants', id, 'Applicant');
    const contact = requireRow(ctx, 'contacts', a.contact_id);
    const unit = a.unit_id ? ctx.db.get('SELECT u.*, pr.name property_name FROM units u JOIN properties pr ON pr.id=u.property_id WHERE u.id=?', [a.unit_id]) : null;
    const group = a.group_id ? ctx.db.all(`SELECT a.id, a.status, ${NAME_SQL('c')} name FROM applicants a JOIN contacts c ON c.id=a.contact_id WHERE a.group_id=? AND a.id<>?`, [a.group_id, id]) : [];
    const notes = ctx.db.all("SELECT n.*, (SELECT first_name || ' ' || last_name FROM users WHERE id=n.user_id) author FROM notes n WHERE entity_type='applicant' AND entity_id=? ORDER BY created_at DESC", [id]);
    const incomeRatio = a.monthly_income_cents && unit?.market_rent_cents ? a.monthly_income_cents / unit.market_rent_cents : null;
    return { applicant: a, contact: { ...contact, name: fullName(contact) }, unit, group, notes, incomeRatio };
  },

  save(ctx: Ctx, p: any) {
    return ctx.db.tx(() => {
      let contactId = p.contact_id;
      const c = p.contact || {};
      if (contactId) {
        if (Object.keys(c).length) save(ctx, 'contacts', { ...c, id: contactId }, CONTACT_KEYS);
      } else {
        assert(c.first_name || c.last_name, 'Applicant name is required');
        contactId = save(ctx, 'contacts', { ...c, kind: 'Applicant' }, CONTACT_KEYS);
      }
      const id = save(ctx, 'applicants', { ...p, contact_id: contactId, application_date: p.application_date || todayOf(ctx) }, [...APPLICANT_KEYS, 'contact_id']);
      if (!p.id && p.application_fee_cents > 0 && p.application_fee_paid) {
        // Application fees are company income at the property level.
        const unit = p.unit_id ? ctx.db.get('SELECT property_id FROM units WHERE id=?', [p.unit_id]) : null;
        if (unit) {
          L.postTransaction(ctx, { type: 'Application fee', date: todayOf(ctx), memo: `Application fee - ${fullName(c)}`, contact_id: contactId }, [
            { gl_account_id: L.sysAccount(ctx, 'UNDEPOSITED'), amount_cents: p.application_fee_cents, property_id: unit.property_id, unit_id: p.unit_id },
            { gl_account_id: L.sysAccount(ctx, 'APP_FEE_INCOME'), amount_cents: -p.application_fee_cents, property_id: unit.property_id, unit_id: p.unit_id },
          ]);
        }
      }
      return id;
    });
  },

  decide(ctx: Ctx, p: { id: number; status: 'Approved' | 'Rejected' | 'Undecided' | 'Cancelled'; note?: string }) {
    requireRow(ctx, 'applicants', p.id, 'Applicant');
    ctx.db.update('applicants', p.id, { status: p.status, decision_date: todayOf(ctx) });
    if (p.note) ctx.db.insert('notes', { entity_type: 'applicant', entity_id: p.id, body: `${p.status}: ${p.note}`, user_id: ctx.userId });
    audit(ctx, 'decision', 'applicants', p.id, p);
    return true;
  },

  /** Simulated screening: records a credit score & background result for decisioning. */
  screen(ctx: Ctx, p: { id: number; credit_score?: number; background_result?: string }) {
    ctx.db.update('applicants', p.id, { screening_status: 'Completed', credit_score: p.credit_score ?? null, background_result: p.background_result ?? 'No records found' });
    return true;
  },

  /** Convert an approved applicant into a lease (draft or active). */
  convertToLease(ctx: Ctx, p: { id: number; unit_id: number; start_date: string; end_date?: string; rent_cents: number; deposit_cents: number; lease_type?: string; rent_due_day?: number; status?: string }) {
    const a = requireRow(ctx, 'applicants', p.id, 'Applicant');
    assert(a.status === 'Approved', 'Only approved applicants can be converted to a lease');
    const groupIds = a.group_id ? ctx.db.all("SELECT id, contact_id FROM applicants WHERE group_id=? AND status='Approved'", [a.group_id]) : [{ id: a.id, contact_id: a.contact_id }];
    return ctx.db.tx(() => {
      for (const g of groupIds) ctx.db.run("UPDATE contacts SET kind='Tenant' WHERE id=?", [g.contact_id]);
      const leaseId = leases.create(ctx, { ...p, id: undefined, tenant_ids: groupIds.map((g) => g.contact_id) });
      for (const g of groupIds) ctx.db.update('applicants', g.id, { status: 'Converted', lease_id: leaseId });
      return leaseId;
    });
  },

  addNote(ctx: Ctx, p: { id: number; body: string }) {
    ctx.db.insert('notes', { entity_type: 'applicant', entity_id: p.id, body: p.body, user_id: ctx.userId });
    return true;
  },
};

export const renewals = {
  /** Leases expiring within the window, with renewal status buckets like a "lease renewals" board. */
  expiring(ctx: Ctx, p: { days?: number } = {}) {
    const t = todayOf(ctx);
    const days = p.days ?? getSetting(ctx, 'expiring_lease_window_days', 90);
    const to = addDays(t, days);
    const rows = ctx.db.all(
      `SELECT l.*, u.unit_number, pr.name property_name, pr.id property_id FROM leases l JOIN units u ON u.id=l.unit_id JOIN properties pr ON pr.id=u.property_id
       WHERE l.status='Active' AND l.lease_type<>'At-will' AND l.end_date IS NOT NULL AND l.end_date<=? AND l.move_out_date IS NULL ORDER BY l.end_date`,
      [to],
    );
    return rows.map((r) => {
      const d = daysBetween(t, r.end_date);
      return {
        ...r,
        label: leaseLabel(ctx, r.id),
        days_left: d,
        bucket: d < 0 ? 'Expired' : d <= 30 ? '0-30 days' : d <= 60 ? '31-60 days' : '61-90 days',
        renewal_status: r.renewal_status || 'Not started',
      };
    });
  },
};
