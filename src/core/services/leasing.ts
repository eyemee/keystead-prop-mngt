import type { Ctx } from '../context';
import { assert, addDays, daysBetween, fullName } from '../util';
import { audit, requireRow, save, todayOf, NAME_SQL, getSetting } from './common';
import { CONTACT_KEYS, leases, leaseLabel } from './rentals';
import * as L from '../ledger';

const LISTING_KEYS = ['unit_id', 'rent_cents', 'deposit_cents', 'available_date', 'listed_date', 'lease_terms', 'title', 'description', 'pets_allowed', 'contact_name', 'contact_phone', 'contact_email', 'is_published'];
const APPLICANT_KEYS = ['unit_id', 'status', 'application_date', 'desired_move_in', 'employer', 'monthly_income_cents', 'current_address', 'current_landlord', 'current_landlord_phone', 'current_rent_cents', 'screening_status', 'credit_score', 'background_result', 'application_fee_cents', 'application_fee_paid', 'group_id', 'notes', 'decision_date'];

export const listings = {
  list(ctx: Ctx, p: { includeUnlisted?: boolean } = {}) {
    const t = todayOf(ctx);
    const rows = ctx.db.all(
      `SELECT u.id unit_id, u.unit_number, u.beds, u.baths, u.sqft, u.market_rent_cents, pr.id property_id, pr.name property_name, pr.address1, pr.city, pr.state,
         li.id listing_id, li.rent_cents, li.deposit_cents, li.available_date, li.listed_date, li.is_published, li.title, li.description,
         (SELECT COUNT(*) FROM applicants a WHERE a.unit_id=u.id AND a.status IN ('New','Undecided')) AS open_applications,
         (SELECT MAX(COALESCE(move_out_date,end_date)) FROM leases l WHERE l.unit_id=u.id AND l.status='Past') AS last_move_out
       FROM units u JOIN properties pr ON pr.id=u.property_id LEFT JOIN listings li ON li.unit_id=u.id
       WHERE u.is_active=1 AND pr.is_active=1 AND pr.category<>'Association'
         AND NOT EXISTS(SELECT 1 FROM leases l WHERE l.unit_id=u.id AND l.status IN ('Active','Future') AND (l.move_out_date IS NULL))
       ORDER BY pr.name, u.unit_number`,
    );
    const out = rows.map((r) => ({ ...r, days_vacant: r.last_move_out ? Math.max(0, daysBetween(r.last_move_out, t)) : null, is_listed: !!(r.listing_id && r.is_published) }));
    return p.includeUnlisted === false ? out.filter((r) => r.is_listed) : out;
  },

  get(ctx: Ctx, unitId: number) {
    return ctx.db.get('SELECT * FROM listings WHERE unit_id=?', [unitId]) ?? null;
  },

  save(ctx: Ctx, p: any) {
    assert(p.unit_id, 'Unit is required');
    const existing = ctx.db.get('SELECT id FROM listings WHERE unit_id=?', [p.unit_id]);
    const data = { ...p, id: existing?.id, listed_date: p.listed_date || todayOf(ctx), is_published: p.is_published ?? 1 };
    return save(ctx, 'listings', data, LISTING_KEYS);
  },

  unlist(ctx: Ctx, unitId: number) {
    ctx.db.run('UPDATE listings SET is_published=0 WHERE unit_id=?', [unitId]);
    return true;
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
