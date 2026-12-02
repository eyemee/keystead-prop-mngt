import type { Ctx } from './context';
import { auth as authBase, users, settings } from './services/auth';

/** logout is handled by the host; declared here so the client is typed. */
const auth = { ...authBase, logout: (_ctx: Ctx) => true };
import { properties, units, owners, tenants, leases } from './services/rentals';
import { listings, applicants, renewals } from './services/leasing';
import { ownershipAccounts, associationOwners, violations } from './services/associations';
import { glAccounts, transactions, banking, bills, recurring, budgets, managementFees, ownerDraws } from './services/accounting';
import { vendors, workOrders, tasks, inspections } from './services/maintenance';
import { announcements, templates, messages } from './services/communication';
import { files, notes } from './services/files';
import { reports } from './services/reports';
import { dashboard } from './services/dashboard';
import { insurance } from './services/insurance';
import { bankFeed } from './services/bankfeed';
import { runDaily } from './services/engine';
import { seedDemo } from './seed';
import { assert } from './util';

const system = {
  runDaily: (ctx: Ctx) => runDaily(ctx),
  async seedDemo(ctx: Ctx) {
    const n = ctx.db.value<number>('SELECT COUNT(*) FROM properties');
    assert(n === 0, 'Sample data can only be loaded into an empty company');
    return seedDemo(ctx);
  },
  info(ctx: Ctx) {
    const count = (t: string) => ctx.db.value<number>(`SELECT COUNT(*) FROM ${t}`);
    return {
      schema: ctx.db.value('SELECT value FROM meta WHERE key=?', ['schema_version']),
      lastDailyRun: ctx.db.value('SELECT value FROM meta WHERE key=?', ['last_daily_run']),
      counts: { properties: count('properties'), units: count('units'), leases: count('leases'), contacts: count('contacts'), vendors: count('vendors'), transactions: count('transactions'), files: count('files') },
    };
  },
  auditLog(ctx: Ctx) {
    return ctx.db.all("SELECT a.*, u.first_name || ' ' || u.last_name user_name FROM audit_log a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 500");
  },
};

export const services = {
  auth, users, settings, system,
  properties, units, owners, tenants, leases,
  listings, applicants, renewals,
  ownershipAccounts, associationOwners, violations,
  glAccounts, transactions, banking, bankFeed, bills, recurring, budgets, managementFees, ownerDraws,
  insurance,
  vendors, workOrders, tasks, inspections,
  announcements, templates, messages,
  files, notes, reports, dashboard,
};

export type Services = typeof services;

/** Methods callable without a signed-in user. */
export const PUBLIC_METHODS = new Set(['auth.status', 'auth.setup', 'auth.login']);
/** Methods that do not change data (skip persistence). */
const READ_PREFIXES = ['list', 'get', 'options', 'status', 'me', 'all', 'summary', 'search', 'analytics', 'notifications', 'run', 'catalog', 'info', 'auditLog', 'register', 'accounts', 'undepositedFunds', 'reconciliation', 'reconciliations', 'expiring', 'calculate', 'suggest', 'vsActual', 'previewRecipients', 'contacts', 'fields', 'types', 'roles', 'boardMembers', 'download', 'ledger'];
export function isReadOnly(method: string) {
  const fn = method.split('.')[1] || '';
  return READ_PREFIXES.some((p) => fn === p || (fn.startsWith(p) && /[A-Z]/.test(fn[p.length] || '')));
}

export async function dispatch(ctx: Ctx, method: string, arg: any) {
  const [ns, fn] = method.split('.');
  const target = (services as any)[ns]?.[fn];
  assert(typeof target === 'function', `Unknown method ${method}`);
  return await target(ctx, arg);
}
