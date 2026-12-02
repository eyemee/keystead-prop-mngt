import type { SqlJsStatic } from 'sql.js';
import { DB } from './db';
import { migrate } from './schema';
import { installDefaults } from './defaults';
import { dispatch, isReadOnly, PUBLIC_METHODS } from './api';
import type { FileStorage, Mailer, Ctx } from './context';
import { AppError } from './util';
import { runDaily } from './services/engine';

const ADMIN_ONLY = new Set(['users.save', 'settings.save', 'system.seedDemo', 'glAccounts.remove']);
const ACCOUNTING_NS = new Set(['glAccounts', 'banking', 'bills', 'recurring', 'budgets', 'managementFees', 'ownerDraws', 'transactions', 'bankFeed']);

export interface HostOptions {
  SQL: SqlJsStatic;
  data?: Uint8Array | null;
  storage: FileStorage;
  mailer?: Mailer;
  persist?: (bytes: Uint8Array) => void | Promise<void>;
}

export type RpcResult = { ok: true; data: any } | { ok: false; error: string; code: string };

/** Owns the database and the signed-in session; serializes calls. */
export class CoreHost {
  db: DB;
  userId: number | null = null;
  role: string | null = null;
  private queue: Promise<any> = Promise.resolve();

  constructor(private opts: HostOptions) {
    this.db = new DB(opts.data ? new opts.SQL.Database(opts.data) : new opts.SQL.Database());
    migrate(this.db);
    installDefaults(this.db);
    this.db.dirty = true;
  }

  ctx(): Ctx {
    return { db: this.db, userId: this.userId, storage: this.opts.storage, mailer: this.opts.mailer };
  }

  call(method: string, arg: any): Promise<RpcResult> {
    const run = async (): Promise<RpcResult> => {
      try {
        const data = await this.exec(method, arg);
        return { ok: true, data };
      } catch (e: any) {
        const msg = e instanceof AppError ? e.message : String(e?.message || e);
        if (!(e instanceof AppError)) console.error(`[core] ${method} failed`, e);
        return { ok: false, error: friendly(msg), code: e?.code || 'ERROR' };
      }
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }

  private async exec(method: string, arg: any) {
    if (method === 'auth.logout') { this.userId = null; this.role = null; return true; }
    if (!PUBLIC_METHODS.has(method) && !this.userId) throw new AppError('Please sign in', 'AUTH');
    const ro = isReadOnly(method);
    if (!ro && this.role === 'Read only' && !method.startsWith('auth.')) throw new AppError('Your role has read-only access', 'FORBIDDEN');
    if (ADMIN_ONLY.has(method) && this.role !== 'Administrator') throw new AppError('Only administrators can do that', 'FORBIDDEN');
    if (!ro && this.role === 'Maintenance' && ACCOUNTING_NS.has(method.split('.')[0])) throw new AppError('Your role cannot change accounting records', 'FORBIDDEN');

    const result = await dispatch(this.ctx(), method, arg);

    if (method === 'auth.login') { this.userId = result.id; this.role = result.role; this.daily(); }
    if (method === 'auth.setup') {
      this.userId = result.userId;
      this.role = 'Administrator';
      if (result.seed) await dispatch(this.ctx(), 'system.seedDemo', null);
    }
    if (!ro || this.db.dirty) await this.flush();
    return result;
  }

  private daily() {
    try { runDaily(this.ctx()); } catch (e) { console.error('[core] daily run failed', e); }
  }

  async flush() {
    if (!this.opts.persist) return;
    this.db.dirty = false;
    const bytes = this.db.export();
    this.db.raw.exec('PRAGMA foreign_keys = ON;'); // sql.js export() resets pragmas
    await this.opts.persist(bytes);
  }

  /** Replace the database (restore from backup). */
  load(bytes: Uint8Array) {
    const next = new DB(new this.opts.SQL.Database(bytes));
    const ok = next.value<number>("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='gl_accounts'");
    if (!ok) throw new AppError('That file is not a Keystead backup');
    migrate(next);
    installDefaults(next);
    this.db = next;
    this.userId = null;
    this.role = null;
  }

  export() {
    return this.db.export();
  }
}

function friendly(msg: string) {
  if (/UNIQUE constraint failed/i.test(msg)) return 'A record with those details already exists.';
  if (/FOREIGN KEY constraint failed/i.test(msg)) return 'This record is linked to other records and cannot be changed that way.';
  if (/NOT NULL constraint failed: (\w+)\.(\w+)/i.test(msg)) return `Missing required field: ${msg.split('.').pop()?.replace(/_/g, ' ')}`;
  return msg;
}
