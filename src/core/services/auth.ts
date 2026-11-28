import type { Ctx } from '../context';
import { AppError, assert } from '../util';
import { getSetting, setSetting, save, audit } from './common';
import { DEFAULT_SETTINGS } from '../defaults';

const enc = new TextEncoder();

function hex(buf: ArrayBuffer | Uint8Array) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function hashPassword(password: string, saltHex?: string) {
  const salt = saltHex ? new Uint8Array(saltHex.match(/.{2}/g)!.map((h) => parseInt(h, 16))) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 120000, hash: 'SHA-256' }, key, 256);
  return { hash: hex(bits), salt: hex(salt) };
}

const USER_KEYS = ['first_name', 'last_name', 'email', 'phone', 'role', 'is_active'];
export const ROLES = ['Administrator', 'Property manager', 'Accountant', 'Maintenance', 'Leasing agent', 'Read only'];

function publicUser(u: any) {
  if (!u) return u;
  const { password_hash, password_salt, ...rest } = u;
  return rest;
}

export const auth = {
  status(ctx: Ctx) {
    const users = ctx.db.value<number>('SELECT COUNT(*) FROM users');
    return { needsSetup: users === 0, companyName: getSetting(ctx, 'company_name') };
  },

  async setup(ctx: Ctx, p: { company_name: string; first_name: string; last_name: string; email: string; password: string; seed?: boolean }) {
    assert(ctx.db.value<number>('SELECT COUNT(*) FROM users') === 0, 'Setup has already been completed');
    assert(p.company_name?.trim(), 'Company name is required');
    assert(p.email?.includes('@'), 'A valid email is required');
    assert((p.password || '').length >= 8, 'Password must be at least 8 characters');
    const { hash, salt } = await hashPassword(p.password);
    const id = ctx.db.insert('users', { first_name: p.first_name, last_name: p.last_name, email: p.email.trim().toLowerCase(), role: 'Administrator', password_hash: hash, password_salt: salt });
    setSetting(ctx, 'company_name', p.company_name.trim());
    setSetting(ctx, 'company_email', p.email.trim().toLowerCase());
    return { userId: id, seed: !!p.seed };
  },

  async login(ctx: Ctx, p: { email: string; password: string }) {
    const u = ctx.db.get('SELECT * FROM users WHERE email=? AND is_active=1', [String(p.email || '').trim().toLowerCase()]);
    if (!u) throw new AppError('Incorrect email or password', 'AUTH');
    const { hash } = await hashPassword(p.password || '', u.password_salt);
    if (hash !== u.password_hash) throw new AppError('Incorrect email or password', 'AUTH');
    ctx.db.run("UPDATE users SET last_login=datetime('now') WHERE id=?", [u.id]);
    return publicUser(u);
  },

  me(ctx: Ctx) {
    if (!ctx.userId) return null;
    return publicUser(ctx.db.get('SELECT * FROM users WHERE id=?', [ctx.userId]));
  },

  async changePassword(ctx: Ctx, p: { current: string; next: string }) {
    const u = ctx.db.get('SELECT * FROM users WHERE id=?', [ctx.userId]);
    assert(u, 'Not signed in');
    const { hash } = await hashPassword(p.current, u.password_salt);
    assert(hash === u.password_hash, 'Current password is incorrect');
    assert((p.next || '').length >= 8, 'New password must be at least 8 characters');
    const n = await hashPassword(p.next);
    ctx.db.run('UPDATE users SET password_hash=?, password_salt=? WHERE id=?', [n.hash, n.salt, u.id]);
    return true;
  },
};

export const users = {
  list(ctx: Ctx) {
    return ctx.db.all('SELECT * FROM users ORDER BY last_name, first_name').map(publicUser);
  },
  roles() {
    return ROLES;
  },
  async save(ctx: Ctx, p: any) {
    assert(p.first_name && p.last_name, 'First and last name are required');
    assert(p.email?.includes('@'), 'A valid email is required');
    p.email = p.email.trim().toLowerCase();
    const dupe = ctx.db.value('SELECT id FROM users WHERE email=? AND id<>?', [p.email, p.id || 0]);
    assert(!dupe, 'Another user already has that email');
    if (p.id && p.is_active === 0 || p.id && p.role && p.role !== 'Administrator') {
      const admins = ctx.db.value<number>("SELECT COUNT(*) FROM users WHERE role='Administrator' AND is_active=1 AND id<>?", [p.id]);
      const was = ctx.db.value('SELECT role FROM users WHERE id=?', [p.id]);
      if (was === 'Administrator') assert(admins > 0, 'At least one active administrator is required');
    }
    const id = save(ctx, 'users', p, USER_KEYS);
    if (p.password) {
      assert(p.password.length >= 8, 'Password must be at least 8 characters');
      const n = await hashPassword(p.password);
      ctx.db.run('UPDATE users SET password_hash=?, password_salt=? WHERE id=?', [n.hash, n.salt, id]);
    } else if (!p.id) {
      throw new AppError('A password is required for new users');
    }
    return id;
  },
};

export const settings = {
  all(ctx: Ctx) {
    const out: Record<string, any> = { ...DEFAULT_SETTINGS };
    for (const r of ctx.db.all('SELECT key, value FROM settings')) {
      try { out[r.key] = JSON.parse(r.value); } catch { out[r.key] = r.value; }
    }
    if (out.smtp_pass) out.smtp_pass = '********';
    return out;
  },
  save(ctx: Ctx, p: Record<string, any>) {
    for (const [k, v] of Object.entries(p)) {
      if (!(k in DEFAULT_SETTINGS)) continue;
      if (k === 'smtp_pass' && v === '********') continue;
      setSetting(ctx, k, v);
    }
    audit(ctx, 'update', 'settings', null, Object.keys(p));
    return settings.all(ctx);
  },
};
