import type { Ctx } from '../context';
import { assert } from '../util';
import { audit, requireRow, save, todayOf } from './common';
import { leaseLabel } from './rentals';

const POLICY_KEYS = ['lease_id', 'source', 'provider', 'policy_number', 'liability_cents', 'effective_date', 'expiration_date', 'notes'];
export const POLICY_SOURCES = ['MSI', 'Third party'] as const;

/** SQL predicate: policy `p` is in force on date `?`. */
export const POLICY_IN_FORCE = "(p.effective_date IS NULL OR p.effective_date<=?) AND (p.expiration_date IS NULL OR p.expiration_date>=?)";

export type InsuranceCategory = 'MSI' | 'Third party' | 'Uninsured required' | 'Uninsured not required';

/**
 * Coverage category of every active lease. Insured leases count once, by the
 * best policy in force (an MSI policy wins over a third-party one).
 */
export function leaseInsuranceStatus(ctx: Ctx, asOf: string) {
  return ctx.db.all<{ lease_id: number; insurance_required: number; has_msi: number; has_third: number }>(
    `SELECT l.id lease_id, l.insurance_required,
       EXISTS(SELECT 1 FROM insurance_policies p WHERE p.lease_id=l.id AND p.source='MSI' AND ${POLICY_IN_FORCE}) has_msi,
       EXISTS(SELECT 1 FROM insurance_policies p WHERE p.lease_id=l.id AND p.source='Third party' AND ${POLICY_IN_FORCE}) has_third
     FROM leases l JOIN units u ON u.id=l.unit_id JOIN properties pr ON pr.id=u.property_id
     WHERE l.status='Active' AND pr.category<>'Association'`,
    [asOf, asOf, asOf, asOf],
  ).map((r) => ({
    lease_id: r.lease_id,
    category: (r.has_msi ? 'MSI' : r.has_third ? 'Third party' : r.insurance_required ? 'Uninsured required' : 'Uninsured not required') as InsuranceCategory,
  }));
}

export const insurance = {
  /** Active leases with their coverage category; optionally filtered to one category. */
  list(ctx: Ctx, p: { category?: string } = {}) {
    const t = todayOf(ctx);
    const rows = leaseInsuranceStatus(ctx, t).filter((r) => !p.category || p.category === 'All' || r.category === p.category);
    return rows.map((r) => {
      const pol = ctx.db.get(`SELECT p.* FROM insurance_policies p WHERE p.lease_id=? AND ${POLICY_IN_FORCE} ORDER BY p.source='MSI' DESC, p.expiration_date DESC`, [r.lease_id, t, t]);
      const l = ctx.db.get('SELECT insurance_required FROM leases WHERE id=?', [r.lease_id]);
      return { id: r.lease_id, lease: leaseLabel(ctx, r.lease_id), category: r.category, required: !!l?.insurance_required, provider: pol?.provider ?? null, policy_number: pol?.policy_number ?? null, expiration_date: pol?.expiration_date ?? null };
    }).sort((a, b) => a.lease.localeCompare(b.lease));
  },

  listPolicies(ctx: Ctx, p: { lease_id: number }) {
    const t = todayOf(ctx);
    return ctx.db.all('SELECT * FROM insurance_policies WHERE lease_id=? ORDER BY expiration_date DESC, id DESC', [p.lease_id]).map((r) => ({
      ...r,
      in_force: (!r.effective_date || r.effective_date <= t) && (!r.expiration_date || r.expiration_date >= t),
    }));
  },

  savePolicy(ctx: Ctx, p: any) {
    requireRow(ctx, 'leases', p.lease_id, 'Lease');
    assert(POLICY_SOURCES.includes(p.source), 'Choose MSI or Third party');
    if (p.effective_date && p.expiration_date) assert(p.expiration_date >= p.effective_date, 'Expiration must be on or after the effective date');
    const isNew = !p.id;
    const id = save(ctx, 'insurance_policies', p, POLICY_KEYS);
    audit(ctx, isNew ? 'create' : 'update', 'insurance_policies', id, { lease_id: p.lease_id });
    return id;
  },

  removePolicy(ctx: Ctx, id: number) {
    requireRow(ctx, 'insurance_policies', id, 'Policy');
    ctx.db.delete('insurance_policies', id);
    return true;
  },

  setRequired(ctx: Ctx, p: { lease_id: number; required: boolean }) {
    requireRow(ctx, 'leases', p.lease_id, 'Lease');
    ctx.db.update('leases', p.lease_id, { insurance_required: p.required ? 1 : 0 });
    return true;
  },
};
