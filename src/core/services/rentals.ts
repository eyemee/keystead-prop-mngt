import type { Ctx } from '../context';
import { assert, addDays, addMonths, daysBetween, endOfMonth, parseISO, toISO, fullName } from '../util';
import { audit, requireRow, save, todayOf, NAME_SQL, aging } from './common';
import * as L from '../ledger';

const PROPERTY_KEYS = ['name', 'category', 'subtype', 'address1', 'address2', 'city', 'state', 'zip', 'country', 'year_built', 'operating_account_id', 'deposit_account_id', 'reserve_cents', 'manager_user_id', 'management_fee_pct', 'management_fee_min_cents', 'description', 'amenities', 'is_active', 'fiscal_year_end', 'dues_cents'];
const UNIT_KEYS = ['property_id', 'unit_number', 'beds', 'baths', 'sqft', 'market_rent_cents', 'address1', 'description', 'features', 'is_active'];
const OWNER_KEYS = ['first_name', 'last_name', 'company_name', 'is_company', 'email', 'alt_email', 'phone', 'alt_phone', 'address1', 'address2', 'city', 'state', 'zip', 'country', 'tax_id', 'management_agreement_start', 'management_agreement_end', 'notes'];
export const CONTACT_KEYS = ['kind', 'first_name', 'last_name', 'company_name', 'email', 'alt_email', 'phone', 'alt_phone', 'address1', 'address2', 'city', 'state', 'zip', 'date_of_birth', 'ssn_last4', 'emergency_name', 'emergency_phone', 'vehicles', 'pets', 'notes'];
const LEASE_KEYS = ['unit_id', 'lease_type', 'status', 'start_date', 'end_date', 'rent_cents', 'rent_due_day', 'deposit_cents', 'notice_date', 'move_out_date', 'move_in_date', 'renewal_status', 'late_fee_exempt', 'signed', 'terms', 'insurance_required'];

/** SQL fragment: the current (or upcoming) lease per unit. */
const CURRENT_LEASE = `(SELECT id FROM leases WHERE unit_id=u.id AND status='Active' ORDER BY start_date DESC LIMIT 1)`;

function tenantNames(ctx: Ctx, leaseId: number) {
  return ctx.db.all(`SELECT c.id, ${NAME_SQL('c')} AS name, c.email, c.phone FROM lease_tenants lt JOIN contacts c ON c.id=lt.contact_id WHERE lt.lease_id=? ORDER BY lt.id`, [leaseId]);
}

export function leaseLabel(ctx: Ctx, leaseId: number) {
  const r = ctx.db.get('SELECT p.name pname, u.unit_number FROM leases l JOIN units u ON u.id=l.unit_id JOIN properties p ON p.id=u.property_id WHERE l.id=?', [leaseId]);
  const t = tenantNames(ctx, leaseId).map((x) => x.name).join(', ');
  return r ? `${r.pname} - ${r.unit_number}${t ? ' | ' + t : ''}` : `Lease ${leaseId}`;
}

export const properties = {
  list(ctx: Ctx, p: { category?: string; search?: string; includeInactive?: boolean } = {}) {
    const where: string[] = [];
    const params: any[] = [];
    if (p.category === 'Rentals') where.push("pr.category<>'Association'");
    else if (p.category) { where.push('pr.category=?'); params.push(p.category); }
    if (!p.includeInactive) where.push('pr.is_active=1');
    if (p.search) { where.push('(pr.name LIKE ? OR pr.address1 LIKE ? OR pr.city LIKE ?)'); params.push(`%${p.search}%`, `%${p.search}%`, `%${p.search}%`); }
    const rows = ctx.db.all(
      `SELECT pr.*, (SELECT COUNT(*) FROM units u WHERE u.property_id=pr.id AND u.is_active=1) AS unit_count,
        (SELECT COUNT(*) FROM units u WHERE u.property_id=pr.id AND u.is_active=1 AND (${CURRENT_LEASE} IS NOT NULL OR EXISTS(SELECT 1 FROM ownership_accounts o WHERE o.unit_id=u.id AND o.status='Active'))) AS occupied_count,
        (SELECT GROUP_CONCAT(${NAME_SQL('ro')}, ', ') FROM property_owners po JOIN rental_owners ro ON ro.id=po.owner_id WHERE po.property_id=pr.id) AS owners,
        (SELECT ${NAME_SQL('m')} FROM users m WHERE m.id=pr.manager_user_id) AS manager_name
       FROM properties pr ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY pr.name`,
      params,
    );
    return rows.map((r) => ({ ...r, cash_cents: L.propertyCash(ctx, r.id) }));
  },

  get(ctx: Ctx, id: number) {
    const property = requireRow(ctx, 'properties', id, 'Property');
    const units = ctx.db.all(
      `SELECT u.*, ${CURRENT_LEASE} AS lease_id,
         (SELECT id FROM ownership_accounts o WHERE o.unit_id=u.id AND o.status='Active' LIMIT 1) AS ownership_account_id,
         (SELECT 1 FROM listings li WHERE li.unit_id=u.id AND li.is_published=1) AS is_listed
       FROM units u WHERE u.property_id=? ORDER BY u.unit_number`,
      [id],
    ).map((u) => {
      const lease = u.lease_id ? ctx.db.get('SELECT * FROM leases WHERE id=?', [u.lease_id]) : null;
      const occupants = u.lease_id
        ? tenantNames(ctx, u.lease_id)
        : u.ownership_account_id
          ? ctx.db.all(`SELECT c.id, ${NAME_SQL('c')} name FROM ownership_account_owners x JOIN contacts c ON c.id=x.contact_id WHERE x.ownership_account_id=?`, [u.ownership_account_id])
          : [];
      const balance = u.lease_id ? L.residentBalance(ctx, { lease_id: u.lease_id }) : u.ownership_account_id ? L.residentBalance(ctx, { ownership_account_id: u.ownership_account_id }) : 0;
      return { ...u, lease, occupants, balance_cents: balance, status: u.lease_id || u.ownership_account_id ? 'Occupied' : 'Vacant' };
    });
    const owners = ctx.db.all(`SELECT ro.*, po.ownership_pct, po.is_primary, ${NAME_SQL('ro')} AS name FROM property_owners po JOIN rental_owners ro ON ro.id=po.owner_id WHERE po.property_id=?`, [id]);
    const ar = L.sysAccount(ctx, 'AR');
    const liab = L.sysAccount(ctx, 'DEPOSIT_LIABILITY');
    const t = todayOf(ctx);
    const monthStart = t.slice(0, 8) + '01';
    const sumType = (type: string, from: string) => -ctx.db.value<number>(
      `SELECT COALESCE(SUM(l.amount_cents),0) FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id JOIN gl_accounts a ON a.id=l.gl_account_id
       WHERE t.is_void=0 AND l.property_id=? AND a.type=? AND t.date>=? AND t.date<=?`, [id, type, from, t]);
    const financials = {
      cash_cents: L.propertyCash(ctx, id),
      reserve_cents: property.reserve_cents || 0,
      outstanding_cents: Math.max(0, L.accountBalance(ctx, ar, undefined, id)),
      deposits_held_cents: -L.accountBalance(ctx, liab, undefined, id),
      income_mtd_cents: sumType('Income', monthStart),
      expense_mtd_cents: -sumType('Expense', monthStart),
      unpaid_bills_cents: -L.accountBalance(ctx, L.sysAccount(ctx, 'AP'), undefined, id),
    };
    const manager = property.manager_user_id ? ctx.db.get(`SELECT id, ${NAME_SQL('u')} name, email, phone FROM users u WHERE id=?`, [property.manager_user_id]) : null;
    const operatingAccount = property.operating_account_id ? ctx.db.get('SELECT id, number, name FROM gl_accounts WHERE id=?', [property.operating_account_id]) : null;
    return { property, units, owners, financials, manager, operatingAccount };
  },

  save(ctx: Ctx, p: any) {
    assert(p.name?.trim(), 'Property name is required');
    return ctx.db.tx(() => {
      if (!p.id && !p.operating_account_id) p.operating_account_id = L.sysAccount(ctx, 'OPERATING_BANK');
      if (!p.id && !p.deposit_account_id) p.deposit_account_id = L.sysAccount(ctx, 'DEPOSIT_BANK');
      const id = save(ctx, 'properties', p, PROPERTY_KEYS);
      if (!p.id && Array.isArray(p.units)) {
        for (const u of p.units) if (u.unit_number) units.save(ctx, { ...u, property_id: id });
      }
      if (!p.id && p.owner_id) ctx.db.insert('property_owners', { property_id: id, owner_id: p.owner_id, ownership_pct: 100, is_primary: 1 });
      return id;
    });
  },

  remove(ctx: Ctx, id: number) {
    const n = ctx.db.value<number>('SELECT COUNT(*) FROM transaction_lines WHERE property_id=?', [id]);
    assert(!n, 'This property has transactions. Inactivate it instead of deleting.');
    const leases = ctx.db.value<number>('SELECT COUNT(*) FROM leases l JOIN units u ON u.id=l.unit_id WHERE u.property_id=?', [id]);
    assert(!leases, 'This property has leases. Inactivate it instead of deleting.');
    ctx.db.tx(() => {
      ctx.db.run('DELETE FROM listings WHERE unit_id IN (SELECT id FROM units WHERE property_id=?)', [id]);
      ctx.db.run('UPDATE tasks SET property_id=NULL, unit_id=NULL WHERE property_id=?', [id]);
      ctx.db.run('DELETE FROM units WHERE property_id=?', [id]);
      ctx.db.run('DELETE FROM property_owners WHERE property_id=?', [id]);
      ctx.db.delete('properties', id);
      audit(ctx, 'delete', 'properties', id);
    });
    return true;
  },

  setOwners(ctx: Ctx, p: { property_id: number; owners: { owner_id: number; ownership_pct: number; is_primary?: boolean }[] }) {
    const total = p.owners.reduce((s, o) => s + Number(o.ownership_pct || 0), 0);
    assert(!p.owners.length || Math.abs(total - 100) < 0.01, 'Ownership percentages must add up to 100%');
    ctx.db.tx(() => {
      ctx.db.run('DELETE FROM property_owners WHERE property_id=?', [p.property_id]);
      p.owners.forEach((o, i) => ctx.db.insert('property_owners', { property_id: p.property_id, owner_id: o.owner_id, ownership_pct: o.ownership_pct, is_primary: o.is_primary ?? i === 0 }));
    });
    return true;
  },

  options(ctx: Ctx, p: { category?: string } = {}) {
    const where = p.category === 'Association' ? "WHERE category='Association'" : p.category === 'Rentals' ? "WHERE category<>'Association'" : '';
    return ctx.db.all(`SELECT id, name, category FROM properties ${where} ORDER BY name`);
  },
};

export const units = {
  list(ctx: Ctx, p: { property_id?: number; vacantOnly?: boolean } = {}) {
    const rows = ctx.db.all(
      `SELECT u.*, pr.name property_name, pr.category, ${CURRENT_LEASE} AS lease_id,
        (SELECT id FROM ownership_accounts o WHERE o.unit_id=u.id AND o.status='Active' LIMIT 1) AS ownership_account_id
       FROM units u JOIN properties pr ON pr.id=u.property_id WHERE u.is_active=1 ${p.property_id ? 'AND u.property_id=?' : ''} ORDER BY pr.name, u.unit_number`,
      p.property_id ? [p.property_id] : [],
    );
    const out = rows.map((u) => ({ ...u, status: u.lease_id || u.ownership_account_id ? 'Occupied' : 'Vacant' }));
    return p.vacantOnly ? out.filter((u) => u.status === 'Vacant') : out;
  },

  get(ctx: Ctx, id: number) {
    const unit = requireRow(ctx, 'units', id, 'Unit');
    const property = requireRow(ctx, 'properties', unit.property_id);
    const leases = ctx.db.all('SELECT * FROM leases WHERE unit_id=? ORDER BY start_date DESC', [id]).map((l) => ({ ...l, tenants: tenantNames(ctx, l.id), balance_cents: L.residentBalance(ctx, { lease_id: l.id }) }));
    const listing = ctx.db.get('SELECT * FROM listings WHERE unit_id=?', [id]);
    const workOrders = ctx.db.all(`SELECT w.*, ${NAME_SQL('v')} vendor_name FROM work_orders w LEFT JOIN vendors v ON v.id=w.vendor_id WHERE w.unit_id=? ORDER BY w.created_at DESC LIMIT 50`, [id]);
    const tasks = ctx.db.all('SELECT * FROM tasks WHERE unit_id=? ORDER BY created_at DESC LIMIT 50', [id]);
    const appliances: any[] = [];
    return { unit, property, leases, listing, workOrders, tasks, appliances, currentLease: leases.find((l) => l.status === 'Active') ?? null };
  },

  save(ctx: Ctx, p: any) {
    assert(p.property_id, 'Property is required');
    assert(String(p.unit_number ?? '').trim(), 'Unit number is required');
    const dupe = ctx.db.value('SELECT id FROM units WHERE property_id=? AND unit_number=? AND id<>?', [p.property_id, p.unit_number, p.id || 0]);
    assert(!dupe, `Unit ${p.unit_number} already exists at this property`);
    return save(ctx, 'units', p, UNIT_KEYS);
  },

  remove(ctx: Ctx, id: number) {
    const n = ctx.db.value<number>('SELECT (SELECT COUNT(*) FROM leases WHERE unit_id=?) + (SELECT COUNT(*) FROM transaction_lines WHERE unit_id=?) + (SELECT COUNT(*) FROM ownership_accounts WHERE unit_id=?)', [id, id, id]);
    assert(!n, 'This unit has leases or transactions and cannot be deleted. Inactivate it instead.');
    ctx.db.run('DELETE FROM listings WHERE unit_id=?', [id]);
    ctx.db.run('UPDATE tasks SET unit_id=NULL WHERE unit_id=?', [id]);
    ctx.db.delete('units', id);
    return true;
  },
};

export const owners = {
  list(ctx: Ctx, p: { search?: string } = {}) {
    const s = p.search ? `%${p.search}%` : null;
    return ctx.db.all(
      `SELECT ro.*, ${NAME_SQL('ro')} AS name,
        (SELECT GROUP_CONCAT(pr.name, ', ') FROM property_owners po JOIN properties pr ON pr.id=po.property_id WHERE po.owner_id=ro.id) AS property_names,
        (SELECT COUNT(*) FROM property_owners po WHERE po.owner_id=ro.id) AS property_count
       FROM rental_owners ro ${s ? `WHERE ${NAME_SQL('ro')} LIKE ? OR ro.email LIKE ?` : ''} ORDER BY name`,
      s ? [s, s] : [],
    );
  },

  get(ctx: Ctx, id: number) {
    const owner = requireRow(ctx, 'rental_owners', id, 'Rental owner');
    const props = ctx.db.all('SELECT pr.*, po.ownership_pct FROM property_owners po JOIN properties pr ON pr.id=po.property_id WHERE po.owner_id=? ORDER BY pr.name', [id]).map((pr) => ({ ...pr, cash_cents: L.propertyCash(ctx, pr.id) }));
    const transactions = ctx.db.all(
      `SELECT t.*, pr.name property_name FROM transactions t LEFT JOIN (SELECT transaction_id, MIN(property_id) property_id FROM transaction_lines GROUP BY transaction_id) x ON x.transaction_id=t.id LEFT JOIN properties pr ON pr.id=x.property_id
       WHERE t.owner_id=? ORDER BY t.date DESC, t.id DESC LIMIT 100`, [id]);
    return { owner: { ...owner, name: fullName(owner) }, properties: props, transactions };
  },

  save(ctx: Ctx, p: any) {
    assert(p.first_name || p.last_name || p.company_name, 'A name or company name is required');
    const id = save(ctx, 'rental_owners', p, OWNER_KEYS);
    if (!p.id && p.property_ids?.length) {
      for (const pid of p.property_ids) {
        const existing = ctx.db.value<number>('SELECT COUNT(*) FROM property_owners WHERE property_id=?', [pid]);
        if (!existing) ctx.db.insert('property_owners', { property_id: pid, owner_id: id, ownership_pct: 100, is_primary: 1 });
      }
    }
    return id;
  },

  remove(ctx: Ctx, id: number) {
    const n = ctx.db.value<number>('SELECT COUNT(*) FROM transactions WHERE owner_id=?', [id]);
    assert(!n, 'This owner has transactions and cannot be deleted');
    ctx.db.run('DELETE FROM property_owners WHERE owner_id=?', [id]);
    ctx.db.delete('rental_owners', id);
    return true;
  },

  options(ctx: Ctx) {
    return ctx.db.all(`SELECT id, ${NAME_SQL('ro')} AS name FROM rental_owners ro ORDER BY name`);
  },
};

export const tenants = {
  list(ctx: Ctx, p: { status?: 'Current' | 'Past' | 'Future' | 'All'; search?: string; property_id?: number } = {}) {
    const status = p.status ?? 'Current';
    const statusSql = status === 'Current' ? "l.status='Active'" : status === 'Past' ? "l.status='Past'" : status === 'Future' ? "l.status='Future'" : "l.status<>'Draft'";
    const params: any[] = [];
    let extra = '';
    if (p.search) { extra += ` AND (${NAME_SQL('c')} LIKE ? OR c.email LIKE ? OR c.phone LIKE ?)`; params.push(`%${p.search}%`, `%${p.search}%`, `%${p.search}%`); }
    if (p.property_id) { extra += ' AND u.property_id=?'; params.push(p.property_id); }
    const rows = ctx.db.all(
      `SELECT c.*, ${NAME_SQL('c')} AS name, l.id lease_id, l.status lease_status, l.start_date, l.end_date, l.rent_cents, u.unit_number, u.id unit_id, pr.name property_name, pr.id property_id
       FROM contacts c JOIN lease_tenants lt ON lt.contact_id=c.id JOIN leases l ON l.id=lt.lease_id JOIN units u ON u.id=l.unit_id JOIN properties pr ON pr.id=u.property_id
       WHERE ${statusSql} ${extra} ORDER BY name`,
      params,
    );
    return rows.map((r) => ({ ...r, balance_cents: L.residentBalance(ctx, { lease_id: r.lease_id }) }));
  },

  get(ctx: Ctx, id: number) {
    const contact = requireRow(ctx, 'contacts', id, 'Tenant');
    const leases = ctx.db.all(
      `SELECT l.*, u.unit_number, pr.name property_name, pr.id property_id FROM lease_tenants lt JOIN leases l ON l.id=lt.lease_id JOIN units u ON u.id=l.unit_id JOIN properties pr ON pr.id=u.property_id WHERE lt.contact_id=? ORDER BY l.start_date DESC`,
      [id],
    ).map((l) => ({ ...l, balance_cents: L.residentBalance(ctx, { lease_id: l.id }) }));
    const messages = ctx.db.all("SELECT * FROM messages WHERE recipient_type='contact' AND recipient_id=? ORDER BY sent_at DESC LIMIT 50", [id]);
    const tasks = ctx.db.all('SELECT * FROM tasks WHERE requested_by_contact_id=? ORDER BY created_at DESC LIMIT 50', [id]);
    return { contact: { ...contact, name: fullName(contact) }, leases, messages, tasks };
  },

  save(ctx: Ctx, p: any) {
    assert(p.first_name || p.last_name || p.company_name, 'A name is required');
    return save(ctx, 'contacts', { kind: 'Tenant', ...p }, CONTACT_KEYS);
  },

  options(ctx: Ctx, p: { kind?: string } = {}) {
    return ctx.db.all(`SELECT id, ${NAME_SQL('c')} AS name, email FROM contacts c ${p.kind ? 'WHERE kind=?' : ''} ORDER BY name`, p.kind ? [p.kind] : []);
  },
};

// ---------------- Leases ----------------

function rentRecurring(ctx: Ctx, leaseId: number) {
  return ctx.db.all('SELECT * FROM recurring WHERE lease_id=? AND is_rent=1 AND is_active=1 ORDER BY next_date', [leaseId]);
}

function firstDueOnOrAfter(date: string, dueDay: number) {
  const d = parseISO(date);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const candidate = new Date(d.getFullYear(), d.getMonth(), Math.min(dueDay, last));
  if (toISO(candidate) >= date) return toISO(candidate);
  return addMonths(toISO(candidate), 1, dueDay);
}

export const leases = {
  list(ctx: Ctx, p: { status?: string; property_id?: number; search?: string } = {}) {
    const where: string[] = [];
    const params: any[] = [];
    if (p.status && p.status !== 'All') { where.push('l.status=?'); params.push(p.status); }
    if (p.property_id) { where.push('u.property_id=?'); params.push(p.property_id); }
    const rows = ctx.db.all(
      `SELECT l.*, u.unit_number, pr.name property_name, pr.id property_id FROM leases l JOIN units u ON u.id=l.unit_id JOIN properties pr ON pr.id=u.property_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY pr.name, u.unit_number, l.start_date DESC`,
      params,
    ).map((l) => {
      const tn = tenantNames(ctx, l.id);
      return { ...l, tenants: tn, tenant_names: tn.map((t) => t.name).join(', '), balance_cents: L.residentBalance(ctx, { lease_id: l.id }) };
    });
    if (p.search) {
      const s = p.search.toLowerCase();
      return rows.filter((r) => `${r.property_name} ${r.unit_number} ${r.tenant_names}`.toLowerCase().includes(s));
    }
    return rows;
  },

  get(ctx: Ctx, id: number) {
    const lease = requireRow(ctx, 'leases', id, 'Lease');
    const unit = requireRow(ctx, 'units', lease.unit_id);
    const property = requireRow(ctx, 'properties', unit.property_id);
    const tn = ctx.db.all(`SELECT c.*, ${NAME_SQL('c')} AS name, lt.role FROM lease_tenants lt JOIN contacts c ON c.id=lt.contact_id WHERE lt.lease_id=?`, [id]);
    const ledger = residentLedger(ctx, { lease_id: id });
    const recurring = ctx.db.all('SELECT r.*, a.name gl_name, a.number gl_number FROM recurring r JOIN gl_accounts a ON a.id=r.gl_account_id WHERE r.lease_id=? ORDER BY r.is_active DESC, r.next_date', [id]);
    const t = todayOf(ctx);
    return {
      lease, unit, property, tenants: tn, ledger, recurring,
      balance_cents: L.residentBalance(ctx, { lease_id: id }),
      deposits_held_cents: L.depositsHeld(ctx, { lease_id: id }),
      aging: aging(ctx, { lease_id: id }, t),
      label: leaseLabel(ctx, id),
      days_remaining: lease.end_date ? daysBetween(t, lease.end_date) : null,
      files: ctx.db.all("SELECT * FROM files WHERE entity_type='lease' AND entity_id=? ORDER BY created_at DESC", [id]),
    };
  },

  /**
   * Create a lease. Sets up recurring rent, an optional prorated first charge and the
   * security deposit charge, mirroring what a property manager does when "adding a lease".
   */
  create(ctx: Ctx, p: any) {
    assert(p.unit_id, 'Unit is required');
    assert(p.start_date, 'Start date is required');
    if (p.lease_type !== 'At-will') assert(p.end_date, 'End date is required for fixed-term leases');
    if (p.end_date) assert(p.end_date > p.start_date, 'End date must be after the start date');
    const tenantIds: number[] = [...(p.tenant_ids || [])];
    assert(tenantIds.length || p.new_tenants?.length, 'Add at least one tenant');
    const t = todayOf(ctx);
    const draft = p.status === 'Draft';
    const overlapping = ctx.db.value(
      `SELECT id FROM leases WHERE unit_id=? AND status IN ('Active','Future') AND start_date<=COALESCE(?, '9999-12-31') AND COALESCE(move_out_date, end_date, '9999-12-31')>=?`,
      [p.unit_id, p.end_date || null, p.start_date],
    );
    assert(draft || !overlapping, 'This unit already has an active or future lease for those dates. End or move out the existing lease first.');

    return ctx.db.tx(() => {
      for (const nt of p.new_tenants || []) {
        if (nt.first_name || nt.last_name) tenantIds.push(tenants.save(ctx, { ...nt, kind: 'Tenant' }));
      }
      const status = draft ? 'Draft' : p.start_date > t ? 'Future' : 'Active';
      const rentDueDay = Number(p.rent_due_day || 1);
      const id = ctx.db.insert('leases', {
        ...Object.fromEntries(LEASE_KEYS.map((k) => [k, p[k] === '' ? null : p[k]])),
        status, rent_due_day: rentDueDay, move_in_date: p.move_in_date || p.start_date,
        lease_type: p.lease_type || 'Fixed', rent_cents: p.rent_cents || 0, deposit_cents: p.deposit_cents || 0,
      });
      for (const cid of tenantIds) ctx.db.insert('lease_tenants', { lease_id: id, contact_id: cid });
      if (!draft) activateFinancials(ctx, id, p);
      // de-list the unit once leased
      ctx.db.run('UPDATE listings SET is_published=0 WHERE unit_id=?', [p.unit_id]);
      audit(ctx, 'create', 'leases', id);
      return id;
    });
  },

  activateDraft(ctx: Ctx, id: number) {
    const lease = requireRow(ctx, 'leases', id, 'Lease');
    assert(lease.status === 'Draft', 'Only draft leases can be activated');
    const t = todayOf(ctx);
    return ctx.db.tx(() => {
      ctx.db.update('leases', id, { status: lease.start_date > t ? 'Future' : 'Active' });
      activateFinancials(ctx, id, { prorate: true, charge_deposit: true });
      return id;
    });
  },

  update(ctx: Ctx, p: any) {
    const lease = requireRow(ctx, 'leases', p.id, 'Lease');
    const keys = ['lease_type', 'end_date', 'rent_due_day', 'notice_date', 'late_fee_exempt', 'signed', 'terms', 'renewal_status', 'insurance_required', 'move_in_date', 'start_date', 'deposit_cents', 'rent_cents', 'unit_id'];
    if (lease.status !== 'Draft') keys.splice(keys.indexOf('start_date'), 1);
    save(ctx, 'leases', p, keys);
    if (lease.status !== 'Draft' && p.rent_cents !== undefined && p.rent_cents !== lease.rent_cents) {
      const rr = rentRecurring(ctx, p.id)[0];
      if (rr) ctx.db.update('recurring', rr.id, { amount_cents: p.rent_cents });
    }
    return p.id;
  },

  remove(ctx: Ctx, id: number) {
    const n = ctx.db.value<number>('SELECT COUNT(*) FROM transactions WHERE lease_id=? AND is_void=0', [id]);
    assert(!n, 'This lease has transactions. Void them first or move the tenant out instead.');
    ctx.db.tx(() => {
      ctx.db.run('DELETE FROM recurring WHERE lease_id=?', [id]);
      ctx.db.run('DELETE FROM lease_tenants WHERE lease_id=?', [id]);
      ctx.db.run('UPDATE applicants SET lease_id=NULL WHERE lease_id=?', [id]);
      ctx.db.run('UPDATE transactions SET lease_id=NULL WHERE lease_id=?', [id]);
      ctx.db.run('UPDATE inspections SET lease_id=NULL WHERE lease_id=?', [id]);
      ctx.db.run('DELETE FROM late_fee_log WHERE lease_id=?', [id]);
      ctx.db.delete('leases', id);
    });
    return true;
  },

  addTenant(ctx: Ctx, p: { lease_id: number; contact_id?: number; tenant?: any }) {
    const cid = p.contact_id || tenants.save(ctx, { ...p.tenant, kind: 'Tenant' });
    ctx.db.run('INSERT OR IGNORE INTO lease_tenants(lease_id, contact_id) VALUES(?,?)', [p.lease_id, cid]);
    return cid;
  },

  removeTenant(ctx: Ctx, p: { lease_id: number; contact_id: number }) {
    const n = ctx.db.value<number>('SELECT COUNT(*) FROM lease_tenants WHERE lease_id=?', [p.lease_id]);
    assert(n > 1, 'A lease must have at least one tenant');
    ctx.db.run('DELETE FROM lease_tenants WHERE lease_id=? AND contact_id=?', [p.lease_id, p.contact_id]);
    return true;
  },

  /** Record notice / move-out. Recurring charges stop after the move-out date. */
  moveOut(ctx: Ctx, p: { lease_id: number; notice_date?: string; move_out_date: string }) {
    const lease = requireRow(ctx, 'leases', p.lease_id, 'Lease');
    assert(lease.status === 'Active' || lease.status === 'Future', 'Only active or future leases can be moved out');
    assert(p.move_out_date, 'Move-out date is required');
    const t = todayOf(ctx);
    ctx.db.tx(() => {
      ctx.db.update('leases', p.lease_id, { notice_date: p.notice_date || t, move_out_date: p.move_out_date, status: p.move_out_date < t ? 'Past' : lease.status });
      ctx.db.run('UPDATE recurring SET end_date=? WHERE lease_id=? AND is_active=1 AND (end_date IS NULL OR end_date>?)', [p.move_out_date, p.lease_id, p.move_out_date]);
      audit(ctx, 'move-out', 'leases', p.lease_id, p);
    });
    return true;
  },

  cancelMoveOut(ctx: Ctx, id: number) {
    const lease = requireRow(ctx, 'leases', id, 'Lease');
    assert(lease.move_out_date, 'This lease has no move-out scheduled');
    ctx.db.update('leases', id, { notice_date: null, move_out_date: null, status: lease.status === 'Past' ? 'Active' : lease.status });
    ctx.db.run('UPDATE recurring SET end_date=NULL WHERE lease_id=? AND is_active=1 AND end_date=?', [id, lease.move_out_date]);
    return true;
  },

  /** Renew: extends the term and changes rent from the renewal start date. */
  renew(ctx: Ctx, p: { lease_id: number; start_date: string; end_date?: string; lease_type?: string; rent_cents: number }) {
    const lease = requireRow(ctx, 'leases', p.lease_id, 'Lease');
    assert(lease.status === 'Active' || lease.status === 'Future', 'Only active leases can be renewed');
    assert(p.start_date, 'Renewal start date is required');
    if ((p.lease_type ?? 'Fixed') !== 'At-will') assert(p.end_date && p.end_date > p.start_date, 'Renewal end date must be after its start date');
    ctx.db.tx(() => {
      const rr = rentRecurring(ctx, lease.id)[0];
      if (rr && p.rent_cents !== rr.amount_cents) {
        ctx.db.update('recurring', rr.id, { end_date: addDays(p.start_date, -1) });
        ctx.db.insert('recurring', {
          kind: 'Charge', lease_id: lease.id, gl_account_id: rr.gl_account_id, amount_cents: p.rent_cents, memo: rr.memo || 'Rent',
          frequency: 'Monthly', next_date: firstDueOnOrAfter(p.start_date, lease.rent_due_day), is_rent: 1, post_days_in_advance: rr.post_days_in_advance,
        });
      }
      ctx.db.update('leases', lease.id, { end_date: p.end_date || null, lease_type: p.lease_type ?? 'Fixed', rent_cents: p.rent_cents, renewal_status: 'Renewed', notice_date: null, move_out_date: null });
      ctx.db.insert('notes', { entity_type: 'lease', entity_id: lease.id, user_id: ctx.userId, body: `Lease renewed: ${p.start_date} to ${p.end_date || 'month-to-month'} at $${(p.rent_cents / 100).toFixed(2)}/month (previous term ended ${lease.end_date || 'n/a'}, rent $${(lease.rent_cents / 100).toFixed(2)}).` });
      audit(ctx, 'renew', 'leases', lease.id, p);
    });
    return true;
  },

  setRenewalStatus(ctx: Ctx, p: { lease_id: number; renewal_status: string }) {
    ctx.db.update('leases', p.lease_id, { renewal_status: p.renewal_status });
    return true;
  },

  // ---- ledger operations ----
  charge: (ctx: Ctx, p: any) => L.postCharge(ctx, { lease_id: p.lease_id }, p),
  payment: (ctx: Ctx, p: any) => L.postPayment(ctx, { lease_id: p.lease_id }, p),
  credit: (ctx: Ctx, p: any) => L.postCredit(ctx, { lease_id: p.lease_id }, p),
  refund: (ctx: Ctx, p: any) => L.postRefund(ctx, { lease_id: p.lease_id }, p),
  applyDeposit: (ctx: Ctx, p: any) => L.applyDeposit(ctx, { lease_id: p.lease_id }, p),
  ledger: (ctx: Ctx, id: number) => residentLedger(ctx, { lease_id: id }),

  options(ctx: Ctx, p: { status?: string } = {}) {
    return ctx.db.all(`SELECT l.id FROM leases l WHERE l.status IN (${p.status === 'All' ? "'Active','Future','Past'" : "'Active','Future'"}) ORDER BY id DESC`).map((r) => ({ id: r.id, name: leaseLabel(ctx, r.id) })).sort((a, b) => a.name.localeCompare(b.name));
  },
};

function activateFinancials(ctx: Ctx, leaseId: number, p: any) {
  const lease = requireRow(ctx, 'leases', leaseId);
  const rentAcct = L.sysAccount(ctx, 'RENT_INCOME');
  const liab = L.sysAccount(ctx, 'DEPOSIT_LIABILITY');
  if (lease.rent_cents > 0) {
    let firstFull = firstDueOnOrAfter(lease.start_date, lease.rent_due_day);
    const startDay = parseISO(lease.start_date).getDate();
    // Prorate partial first month when the lease starts after the due day.
    if (p.prorate !== false && firstFull !== lease.start_date) {
      const daysInMonth = parseISO(endOfMonth(lease.start_date)).getDate();
      const days = daysBetween(lease.start_date, firstFull);
      if (days > 0 && days < daysInMonth && startDay !== lease.rent_due_day) {
        const amt = Math.round((lease.rent_cents * days) / daysInMonth);
        if (amt > 0) L.postCharge(ctx, { lease_id: leaseId }, { date: lease.start_date, gl_account_id: rentAcct, amount_cents: amt, memo: `Prorated rent (${days} days)` });
      } else if (days >= daysInMonth) {
        firstFull = lease.start_date;
      }
    }
    ctx.db.insert('recurring', {
      kind: 'Charge', lease_id: leaseId, gl_account_id: rentAcct, amount_cents: lease.rent_cents, memo: 'Rent',
      frequency: 'Monthly', next_date: firstFull, end_date: lease.move_out_date ?? null, is_rent: 1, post_days_in_advance: 0,
    });
  }
  if (lease.deposit_cents > 0 && p.charge_deposit !== false) {
    L.postCharge(ctx, { lease_id: leaseId }, { date: lease.start_date, gl_account_id: liab, amount_cents: lease.deposit_cents, memo: 'Security deposit', type: 'Charge' });
  }
  for (const rc of p.recurring_charges || []) {
    if (rc.amount_cents > 0 && rc.gl_account_id) {
      ctx.db.insert('recurring', { kind: 'Charge', lease_id: leaseId, gl_account_id: rc.gl_account_id, amount_cents: rc.amount_cents, memo: rc.memo, frequency: rc.frequency || 'Monthly', next_date: rc.next_date || firstDueOnOrAfter(lease.start_date, lease.rent_due_day) });
    }
  }
}

/** Ledger with running balance (A/R only), newest last. */
export function residentLedger(ctx: Ctx, ref: L.ResidentRef) {
  const ar = L.sysAccount(ctx, 'AR');
  const col = ref.lease_id ? 't.lease_id' : 't.ownership_account_id';
  const id = ref.lease_id ?? ref.ownership_account_id;
  const rows = ctx.db.all(
    `SELECT t.id, t.type, t.date, t.memo, t.reference, t.payment_method, t.is_void, t.deposit_id,
       COALESCE((SELECT SUM(amount_cents) FROM transaction_lines WHERE transaction_id=t.id AND gl_account_id=?),0) AS ar_cents,
       (SELECT a.name FROM transaction_lines l2 JOIN gl_accounts a ON a.id=l2.gl_account_id WHERE l2.transaction_id=t.id AND l2.gl_account_id<>? ORDER BY ABS(l2.amount_cents) DESC LIMIT 1) AS account_name,
       t.total_cents
     FROM transactions t WHERE ${col}=? ORDER BY t.date, t.id`,
    [ar, ar, id],
  );
  let bal = 0;
  return rows.map((r) => {
    if (!r.is_void) bal += r.ar_cents;
    return { ...r, increase_cents: r.ar_cents > 0 ? r.ar_cents : null, decrease_cents: r.ar_cents < 0 ? -r.ar_cents : null, balance_cents: bal };
  });
}
