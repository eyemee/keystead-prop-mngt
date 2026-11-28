import type { Ctx } from '../context';
import { assert } from '../util';
import { requireRow, save, NAME_SQL } from './common';

function b64ToBytes(b64: string) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64(bytes: Uint8Array) {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(s);
}

const ENTITY_LABEL_SQL: Record<string, string> = {
  property: 'SELECT name FROM properties WHERE id=?',
  unit: "SELECT p.name || ' - ' || u.unit_number FROM units u JOIN properties p ON p.id=u.property_id WHERE u.id=?",
  lease: "SELECT p.name || ' - ' || u.unit_number FROM leases l JOIN units u ON u.id=l.unit_id JOIN properties p ON p.id=u.property_id WHERE l.id=?",
  tenant: `SELECT ${NAME_SQL('c')} FROM contacts c WHERE id=?`,
  owner: `SELECT ${NAME_SQL('o')} FROM rental_owners o WHERE id=?`,
  vendor: `SELECT COALESCE(company_name, ${NAME_SQL('v')}) FROM vendors v WHERE id=?`,
  task: 'SELECT subject FROM tasks WHERE id=?',
  work_order: 'SELECT title FROM work_orders WHERE id=?',
  applicant: `SELECT ${NAME_SQL('c')} FROM applicants a JOIN contacts c ON c.id=a.contact_id WHERE a.id=?`,
  transaction: "SELECT type || ' ' || COALESCE(reference,'') FROM transactions WHERE id=?",
};

export const files = {
  list(ctx: Ctx, p: { entity_type?: string; entity_id?: number; category?: string; search?: string } = {}) {
    const where = ['1=1'];
    const params: any[] = [];
    if (p.entity_type) { where.push('f.entity_type=?'); params.push(p.entity_type); }
    if (p.entity_id) { where.push('f.entity_id=?'); params.push(p.entity_id); }
    if (p.category) { where.push('f.category=?'); params.push(p.category); }
    if (p.search) { where.push('(f.title LIKE ? OR f.file_name LIKE ? OR f.description LIKE ?)'); params.push(`%${p.search}%`, `%${p.search}%`, `%${p.search}%`); }
    return ctx.db.all(`SELECT f.*, ${NAME_SQL('u')} uploaded_by_name FROM files f LEFT JOIN users u ON u.id=f.uploaded_by WHERE ${where.join(' AND ')} ORDER BY f.created_at DESC, f.id DESC`, params).map((f) => ({
      ...f,
      entity_label: f.entity_type && ENTITY_LABEL_SQL[f.entity_type] ? ctx.db.value(ENTITY_LABEL_SQL[f.entity_type], [f.entity_id]) ?? '' : '',
    }));
  },

  async upload(ctx: Ctx, p: { title?: string; file_name: string; mime_type?: string; data_base64: string; category?: string; entity_type?: string; entity_id?: number; description?: string }) {
    assert(p.file_name && p.data_base64, 'Choose a file to upload');
    const bytes = b64ToBytes(p.data_base64);
    assert(bytes.length <= 50 * 1024 * 1024, 'Files must be 50 MB or smaller');
    const key = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    await ctx.storage.save(key, bytes);
    return ctx.db.insert('files', { title: p.title || p.file_name, file_name: p.file_name, mime_type: p.mime_type || 'application/octet-stream', size_bytes: bytes.length, category: p.category || 'Uncategorized', entity_type: p.entity_type || null, entity_id: p.entity_id || null, description: p.description || null, storage_key: key, uploaded_by: ctx.userId });
  },

  async download(ctx: Ctx, id: number) {
    const f = requireRow(ctx, 'files', id, 'File');
    const bytes = await ctx.storage.read(f.storage_key);
    return { file_name: f.file_name, mime_type: f.mime_type, data_base64: bytesToB64(bytes) };
  },

  update(ctx: Ctx, p: any) {
    return save(ctx, 'files', p, ['title', 'category', 'description', 'entity_type', 'entity_id']);
  },

  async remove(ctx: Ctx, id: number) {
    const f = requireRow(ctx, 'files', id, 'File');
    await ctx.storage.remove(f.storage_key).catch(() => undefined);
    ctx.db.delete('files', id);
    return true;
  },
};

export const notes = {
  list(ctx: Ctx, p: { entity_type: string; entity_id: number }) {
    return ctx.db.all(`SELECT n.*, ${NAME_SQL('u')} author FROM notes n LEFT JOIN users u ON u.id=n.user_id WHERE entity_type=? AND entity_id=? ORDER BY n.created_at DESC, n.id DESC`, [p.entity_type, p.entity_id]);
  },
  add(ctx: Ctx, p: { entity_type: string; entity_id: number; body: string }) {
    assert(p.body?.trim(), 'Note cannot be empty');
    return ctx.db.insert('notes', { ...p, body: p.body.trim(), user_id: ctx.userId });
  },
  remove(ctx: Ctx, id: number) {
    ctx.db.delete('notes', id);
    return true;
  },
};

export { b64ToBytes, bytesToB64 };
