import type { Ctx } from '../context';
import { assert, fullName } from '../util';
import { requireRow, save, todayOf, NAME_SQL, aging } from './common';
import { CONTACT_KEYS, residentLedger } from './rentals';
import * as L from '../ledger';

const VIOLATION_KEYS = ['kind', 'property_id', 'unit_id', 'ownership_account_id', 'category', 'title', 'description', 'status', 'stage', 'reported_date', 'due_date', 'resolved_date', 'fine_cents'];

function ownersOf(ctx: Ctx, oaId: number) {
  return ctx.db.all(`SELECT c.*, ${NAME_SQL('c')} AS name, x.is_board_member, x.board_position FROM ownership_account_owners x JOIN contacts c ON c.id=x.contact_id WHERE x.ownership_account_id=?`, [oaId]);
}

export function ownershipLabel(ctx: Ctx, id: number) {
  const r = ctx.db.get('SELECT p.name pname, u.unit_number FROM ownership_accounts o JOIN units u ON u.id=o.unit_id JOIN properties p ON p.id=u.property_id WHERE o.id=?', [id]);
  const names = ownersOf(ctx, id).map((o) => o.name).join(', ');
  return r ? `${r.pname} - ${r.unit_number}${names ? ' | ' + names : ''}` : `Account ${id}`;
}

export const ownershipAccounts = {
  list(ctx: Ctx, p: { property_id?: number; status?: string } = {}) {
    const where: string[] = [];
    const params: any[] = [];
    if (p.property_id) { where.push('u.property_id=?'); params.push(p.property_id); }
    if (p.status && p.status !== 'All') { where.push('o.status=?'); params.push(p.status); }
    return ctx.db.all(
      `SELECT o.*, u.unit_number, pr.name property_name, pr.id property_id FROM ownership_accounts o JOIN units u ON u.id=o.unit_id JOIN properties pr ON pr.id=u.property_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY pr.name, u.unit_number`,
      params,
    ).map((o) => {
      const ow = ownersOf(ctx, o.id);
      return { ...o, owners: ow, owner_names: ow.map((x) => x.name).join(', '), balance_cents: L.residentBalance(ctx, { ownership_account_id: o.id }) };
    });
  },

  get(ctx: Ctx, id: number) {
    const account = requireRow(ctx, 'ownership_accounts', id, 'Ownership account');
    const unit = requireRow(ctx, 'units', account.unit_id);
    const property = requireRow(ctx, 'properties', unit.property_id);
    return {
      account, unit, property,
      owners: ownersOf(ctx, id),
      ledger: residentLedger(ctx, { ownership_account_id: id }),
      recurring: ctx.db.all('SELECT r.*, a.name gl_name FROM recurring r JOIN gl_accounts a ON a.id=r.gl_account_id WHERE r.ownership_account_id=?', [id]),
      balance_cents: L.residentBalance(ctx, { ownership_account_id: id }),
      aging: aging(ctx, { ownership_account_id: id }, todayOf(ctx)),
      violations: ctx.db.all('SELECT * FROM violations WHERE ownership_account_id=? ORDER BY reported_date DESC', [id]),
      label: ownershipLabel(ctx, id),
    };
  },

  create(ctx: Ctx, p: { unit_id: number; date_of_purchase?: string; dues_cents?: number; owner_ids?: number[]; new_owners?: any[]; is_occupied_by_owner?: boolean; dues_start?: string }) {
    assert(p.unit_id, 'Unit is required');
    const active = ctx.db.value('SELECT id FROM ownership_accounts WHERE unit_id=? AND status=?', [p.unit_id, 'Active']);
    assert(!active, 'This unit already has an active ownership account. Record the sale of the existing account first.');
    return ctx.db.tx(() => {
      const ids = [...(p.owner_ids || [])];
      for (const o of p.new_owners || []) if (o.first_name || o.last_name) ids.push(save(ctx, 'contacts', { ...o, kind: 'Association owner' }, CONTACT_KEYS));
      assert(ids.length, 'Add at least one owner');
      const id = ctx.db.insert('ownership_accounts', { unit_id: p.unit_id, date_of_purchase: p.date_of_purchase || todayOf(ctx), dues_cents: p.dues_cents || 0, is_occupied_by_owner: p.is_occupied_by_owner ?? 1 });
      for (const cid of ids) ctx.db.insert('ownership_account_owners', { ownership_account_id: id, contact_id: cid });
      if (p.dues_cents) {
        ctx.db.insert('recurring', { kind: 'Charge', ownership_account_id: id, gl_account_id: L.sysAccount(ctx, 'DUES_INCOME'), amount_cents: p.dues_cents, memo: 'Association dues', frequency: 'Monthly', next_date: p.dues_start || todayOf(ctx).slice(0, 8) + '01', is_rent: 1 });
      }
      return id;
    });
  },

  update(ctx: Ctx, p: any) {
    save(ctx, 'ownership_accounts', p, ['date_of_purchase', 'is_occupied_by_owner', 'dues_cents']);
    if (p.dues_cents !== undefined) ctx.db.run('UPDATE recurring SET amount_cents=? WHERE ownership_account_id=? AND is_rent=1 AND is_active=1', [p.dues_cents, p.id]);
    return p.id;
  },

  recordSale(ctx: Ctx, p: { id: number; date_of_sale: string }) {
    assert(p.date_of_sale, 'Date of sale is required');
    ctx.db.update('ownership_accounts', p.id, { status: 'Past', date_of_sale: p.date_of_sale });
    ctx.db.run('UPDATE recurring SET end_date=? WHERE ownership_account_id=? AND is_active=1', [p.date_of_sale, p.id]);
    return true;
  },

  setBoardMember(ctx: Ctx, p: { ownership_account_id: number; contact_id: number; is_board_member: boolean; board_position?: string }) {
    ctx.db.run('UPDATE ownership_account_owners SET is_board_member=?, board_position=? WHERE ownership_account_id=? AND contact_id=?', [p.is_board_member ? 1 : 0, p.board_position ?? null, p.ownership_account_id, p.contact_id]);
    return true;
  },

  charge: (ctx: Ctx, p: any) => L.postCharge(ctx, { ownership_account_id: p.ownership_account_id }, p),
  payment: (ctx: Ctx, p: any) => L.postPayment(ctx, { ownership_account_id: p.ownership_account_id }, p),
  credit: (ctx: Ctx, p: any) => L.postCredit(ctx, { ownership_account_id: p.ownership_account_id }, p),

  options(ctx: Ctx) {
    return ctx.db.all("SELECT id FROM ownership_accounts WHERE status='Active'").map((r) => ({ id: r.id, name: ownershipLabel(ctx, r.id) })).sort((a, b) => a.name.localeCompare(b.name));
  },
};

export const associationOwners = {
  list(ctx: Ctx, p: { search?: string } = {}) {
    const rows = ctx.db.all(
      `SELECT c.*, ${NAME_SQL('c')} AS name, o.id ownership_account_id, o.status account_status, u.unit_number, pr.name property_name, pr.id property_id, x.is_board_member, x.board_position
       FROM contacts c JOIN ownership_account_owners x ON x.contact_id=c.id JOIN ownership_accounts o ON o.id=x.ownership_account_id JOIN units u ON u.id=o.unit_id JOIN properties pr ON pr.id=u.property_id
       ORDER BY name`,
    ).map((r) => ({ ...r, balance_cents: L.residentBalance(ctx, { ownership_account_id: r.ownership_account_id }) }));
    if (!p.search) return rows;
    const s = p.search.toLowerCase();
    return rows.filter((r) => `${r.name} ${r.email} ${r.property_name}`.toLowerCase().includes(s));
  },
  boardMembers(ctx: Ctx, propertyId: number) {
    return ctx.db.all(
      `SELECT c.id, ${NAME_SQL('c')} AS name, c.email, c.phone, x.board_position, u.unit_number FROM ownership_account_owners x JOIN contacts c ON c.id=x.contact_id
       JOIN ownership_accounts o ON o.id=x.ownership_account_id JOIN units u ON u.id=o.unit_id WHERE u.property_id=? AND x.is_board_member=1 AND o.status='Active'`,
      [propertyId],
    );
  },
  save(ctx: Ctx, p: any) {
    return save(ctx, 'contacts', { kind: 'Association owner', ...p }, CONTACT_KEYS);
  },
};

export const violations = {
  list(ctx: Ctx, p: { kind?: string; status?: string; property_id?: number } = {}) {
    const where: string[] = [];
    const params: any[] = [];
    if (p.kind) { where.push('v.kind=?'); params.push(p.kind); }
    if (p.status && p.status !== 'All') { where.push('v.status=?'); params.push(p.status); }
    if (p.property_id) { where.push('v.property_id=?'); params.push(p.property_id); }
    return ctx.db.all(
      `SELECT v.*, pr.name property_name, u.unit_number FROM violations v JOIN properties pr ON pr.id=v.property_id LEFT JOIN units u ON u.id=v.unit_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY v.reported_date DESC, v.id DESC`,
      params,
    ).map((v) => ({ ...v, owner_names: v.ownership_account_id ? ownersOf(ctx, v.ownership_account_id).map((o) => o.name).join(', ') : '' }));
  },

  save(ctx: Ctx, p: any) {
    assert(p.property_id, 'Association is required');
    assert(p.title, 'Title is required');
    if (p.unit_id && !p.ownership_account_id) {
      p.ownership_account_id = ctx.db.value("SELECT id FROM ownership_accounts WHERE unit_id=? AND status='Active'", [p.unit_id]) ?? null;
    }
    return ctx.db.tx(() => {
      const isNew = !p.id;
      const id = save(ctx, 'violations', { ...p, reported_date: p.reported_date || todayOf(ctx) }, VIOLATION_KEYS);
      if (isNew && p.kind !== 'Architectural request' && p.fine_cents > 0 && p.ownership_account_id && p.charge_fine) {
        L.postCharge(ctx, { ownership_account_id: p.ownership_account_id }, { date: todayOf(ctx), gl_account_id: L.sysAccount(ctx, 'OTHER_INCOME'), amount_cents: p.fine_cents, memo: `Violation fine: ${p.title}` });
      }
      return id;
    });
  },

  remove(ctx: Ctx, id: number) {
    ctx.db.delete('violations', id);
    return true;
  },
};

export { fullName };
