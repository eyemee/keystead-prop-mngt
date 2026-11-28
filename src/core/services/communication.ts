import type { Ctx } from '../context';
import { assert, fmtDate, fmtMoney, fullName } from '../util';
import { getSetting, requireRow, save, todayOf, NAME_SQL, renderTemplate } from './common';
import * as L from '../ledger';

export interface RecipientSpec { type?: 'contact' | 'owner' | 'vendor'; id?: number; group?: 'tenants' | 'owners' | 'association_owners' | 'vendors'; property_id?: number }
interface Resolved { type: 'contact' | 'owner' | 'vendor'; id: number; name: string; email: string | null; phone: string | null; fields: Record<string, any> }

function ordinal(n: number) {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function companyFields(ctx: Ctx) {
  return { company_name: getSetting(ctx, 'company_name', ''), company_phone: getSetting(ctx, 'company_phone', ''), company_address: getSetting(ctx, 'company_address', ''), company_email: getSetting(ctx, 'company_email', ''), date: fmtDate(todayOf(ctx)) };
}

function contactFields(ctx: Ctx, id: number): Resolved {
  const c = requireRow(ctx, 'contacts', id, 'Contact');
  const lease = ctx.db.get(
    `SELECT l.*, u.unit_number, pr.name pname, pr.address1, pr.city, pr.state, pr.zip FROM lease_tenants lt JOIN leases l ON l.id=lt.lease_id JOIN units u ON u.id=l.unit_id JOIN properties pr ON pr.id=u.property_id
     WHERE lt.contact_id=? ORDER BY CASE l.status WHEN 'Active' THEN 0 WHEN 'Future' THEN 1 ELSE 2 END, l.start_date DESC LIMIT 1`, [id]);
  const oa = !lease ? ctx.db.get(
    `SELECT o.*, u.unit_number, pr.name pname, pr.address1, pr.city, pr.state, pr.zip FROM ownership_account_owners x JOIN ownership_accounts o ON o.id=x.ownership_account_id JOIN units u ON u.id=o.unit_id JOIN properties pr ON pr.id=u.property_id WHERE x.contact_id=? ORDER BY o.status LIMIT 1`, [id]) : null;
  const src = lease || oa;
  const balance = lease ? L.residentBalance(ctx, { lease_id: lease.id }) : oa ? L.residentBalance(ctx, { ownership_account_id: oa.id }) : 0;
  return {
    type: 'contact', id, name: fullName(c), email: c.email, phone: c.phone,
    fields: {
      first_name: c.first_name || '', last_name: c.last_name || '', full_name: fullName(c), email: c.email || '',
      property: src?.pname || '', unit: src?.unit_number || '',
      address: src ? `${src.address1 || ''}, ${src.city || ''}, ${src.state || ''} ${src.zip || ''}` : [c.address1, c.city, c.state, c.zip].filter(Boolean).join(', '),
      rent: lease ? fmtMoney(lease.rent_cents) : oa ? fmtMoney(oa.dues_cents) : '',
      due_day: lease ? ordinal(lease.rent_due_day) : '1st',
      balance: fmtMoney(balance), lease_start: lease ? fmtDate(lease.start_date) : '', lease_end: lease ? fmtDate(lease.end_date) : '',
    },
  };
}

function ownerFields(ctx: Ctx, id: number): Resolved {
  const o = requireRow(ctx, 'rental_owners', id, 'Owner');
  const props = ctx.db.all('SELECT pr.name FROM property_owners po JOIN properties pr ON pr.id=po.property_id WHERE po.owner_id=?', [id]).map((r) => r.name).join(', ');
  return { type: 'owner', id, name: fullName(o), email: o.email, phone: o.phone, fields: { first_name: o.first_name || o.company_name || '', last_name: o.last_name || '', full_name: fullName(o), email: o.email || '', property: props, unit: '', address: [o.address1, o.city, o.state, o.zip].filter(Boolean).join(', '), balance: '', rent: '' } };
}

function vendorFields(ctx: Ctx, id: number): Resolved {
  const v = requireRow(ctx, 'vendors', id, 'Vendor');
  const name = v.company_name || fullName(v);
  return { type: 'vendor', id, name, email: v.email, phone: v.phone, fields: { first_name: v.first_name || name, last_name: v.last_name || '', full_name: name, email: v.email || '', property: '', unit: '', address: [v.address1, v.city, v.state, v.zip].filter(Boolean).join(', '), balance: '', rent: '' } };
}

export function resolveRecipients(ctx: Ctx, specs: RecipientSpec[]): Resolved[] {
  const seen = new Set<string>();
  const out: Resolved[] = [];
  const add = (r: Resolved) => { const k = `${r.type}:${r.id}`; if (!seen.has(k)) { seen.add(k); out.push(r); } };
  for (const s of specs) {
    if (s.type && s.id) add(s.type === 'contact' ? contactFields(ctx, s.id) : s.type === 'owner' ? ownerFields(ctx, s.id) : vendorFields(ctx, s.id));
    else if (s.group === 'tenants') {
      const ids = ctx.db.all(`SELECT DISTINCT lt.contact_id id FROM lease_tenants lt JOIN leases l ON l.id=lt.lease_id JOIN units u ON u.id=l.unit_id WHERE l.status='Active' ${s.property_id ? 'AND u.property_id=?' : ''}`, s.property_id ? [s.property_id] : []);
      ids.forEach((r) => add(contactFields(ctx, r.id)));
    } else if (s.group === 'association_owners') {
      const ids = ctx.db.all(`SELECT DISTINCT x.contact_id id FROM ownership_account_owners x JOIN ownership_accounts o ON o.id=x.ownership_account_id JOIN units u ON u.id=o.unit_id WHERE o.status='Active' ${s.property_id ? 'AND u.property_id=?' : ''}`, s.property_id ? [s.property_id] : []);
      ids.forEach((r) => add(contactFields(ctx, r.id)));
    } else if (s.group === 'owners') {
      const ids = ctx.db.all(`SELECT DISTINCT ro.id FROM rental_owners ro ${s.property_id ? 'JOIN property_owners po ON po.owner_id=ro.id WHERE po.property_id=?' : ''}`, s.property_id ? [s.property_id] : []);
      ids.forEach((r) => add(ownerFields(ctx, r.id)));
    } else if (s.group === 'vendors') {
      ctx.db.all('SELECT id FROM vendors WHERE is_active=1').forEach((r) => add(vendorFields(ctx, r.id)));
    }
  }
  return out;
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

export const announcements = {
  list(ctx: Ctx, p: { active?: boolean } = {}) {
    const t = todayOf(ctx);
    const rows = ctx.db.all(`SELECT a.*, ${NAME_SQL('u')} author FROM announcements a LEFT JOIN users u ON u.id=a.created_by ORDER BY posted_date DESC, id DESC`);
    const props = Object.fromEntries(ctx.db.all('SELECT id, name FROM properties').map((r) => [r.id, r.name]));
    return rows
      .map((a) => {
        const ids: number[] = a.property_ids ? JSON.parse(a.property_ids) : [];
        return { ...a, property_ids: ids, property_names: ids.length ? ids.map((i) => props[i]).filter(Boolean).join(', ') : 'All properties', is_active: (!a.expiration_date || a.expiration_date >= t) && (!a.posted_date || a.posted_date <= t) };
      })
      .filter((a) => (p.active ? a.is_active : true));
  },
  save(ctx: Ctx, p: any) {
    assert(p.subject, 'Subject is required');
    return save(ctx, 'announcements', { ...p, posted_date: p.posted_date || todayOf(ctx), created_by: p.id ? undefined : ctx.userId, property_ids: p.property_ids || [] }, ['subject', 'body', 'property_ids', 'audience', 'posted_date', 'expiration_date', 'created_by']);
  },
  remove(ctx: Ctx, id: number) {
    ctx.db.delete('announcements', id);
    return true;
  },
};

export const templates = {
  list(ctx: Ctx, p: { kind?: string } = {}) {
    return ctx.db.all(`SELECT * FROM templates ${p.kind ? 'WHERE kind=?' : ''} ORDER BY kind, name`, p.kind ? [p.kind] : []);
  },
  save(ctx: Ctx, p: any) {
    assert(p.name, 'Template name is required');
    return save(ctx, 'templates', p, ['kind', 'name', 'subject', 'body', 'category']);
  },
  remove(ctx: Ctx, id: number) {
    ctx.db.delete('templates', id);
    return true;
  },
  fields() {
    return ['first_name', 'last_name', 'full_name', 'email', 'property', 'unit', 'address', 'rent', 'balance', 'due_day', 'lease_start', 'lease_end', 'company_name', 'company_phone', 'company_address', 'company_email', 'date'];
  },
};

export const messages = {
  list(ctx: Ctx, p: { channel?: string; recipient_type?: string; recipient_id?: number } = {}) {
    const where = ['1=1'];
    const params: any[] = [];
    if (p.channel) { where.push('m.channel=?'); params.push(p.channel); }
    if (p.recipient_type) { where.push('m.recipient_type=?'); params.push(p.recipient_type); }
    if (p.recipient_id) { where.push('m.recipient_id=?'); params.push(p.recipient_id); }
    return ctx.db.all(`SELECT m.*, ${NAME_SQL('u')} sender FROM messages m LEFT JOIN users u ON u.id=m.sent_by WHERE ${where.join(' AND ')} ORDER BY m.sent_at DESC, m.id DESC LIMIT 1000`, params);
  },

  previewRecipients(ctx: Ctx, specs: RecipientSpec[]) {
    return resolveRecipients(ctx, specs).map(({ fields, ...r }) => r);
  },

  /** Sends (via SMTP when configured) or logs an email for each recipient. */
  async sendEmail(ctx: Ctx, p: { recipients: RecipientSpec[]; subject: string; body: string }) {
    assert(p.subject?.trim(), 'Subject is required');
    assert(p.body?.trim(), 'Message is required');
    const list = resolveRecipients(ctx, p.recipients);
    assert(list.length, 'Choose at least one recipient');
    const smtp = { host: getSetting(ctx, 'smtp_host', ''), port: getSetting(ctx, 'smtp_port', 587), secure: getSetting(ctx, 'smtp_secure', false), user: getSetting(ctx, 'smtp_user', ''), pass: getSetting(ctx, 'smtp_pass', '') };
    const from = getSetting(ctx, 'smtp_from', '') || getSetting(ctx, 'company_email', '');
    const company = companyFields(ctx);
    let sent = 0, failed = 0, logged = 0;
    for (const r of list) {
      const fields = { ...company, ...r.fields };
      const subject = renderTemplate(p.subject, fields);
      const text = renderTemplate(p.body, fields);
      let status = 'Logged', error: string | null = null;
      if (!r.email) { status = 'Failed'; error = 'Recipient has no email address'; failed++; }
      else if (smtp.host && ctx.mailer) {
        try {
          await ctx.mailer.send({ to: r.email, subject, text, html: `<div style="font-family:Segoe UI,Arial,sans-serif;white-space:pre-wrap">${escapeHtml(text)}</div>`, from, smtp });
          status = 'Sent'; sent++;
        } catch (e: any) { status = 'Failed'; error = String(e?.message || e); failed++; }
      } else { logged++; status = 'Logged'; error = 'SMTP is not configured; message saved to the log only'; }
      ctx.db.insert('messages', { channel: 'Email', subject, body: text, recipient_type: r.type, recipient_id: r.id, recipient_name: r.name, recipient_address: r.email, status, error, sent_by: ctx.userId });
    }
    return { total: list.length, sent, failed, logged };
  },

  /** Renders letters for printing / PDF and logs them. */
  generateLetters(ctx: Ctx, p: { recipients: RecipientSpec[]; subject?: string; body: string }) {
    const list = resolveRecipients(ctx, p.recipients);
    assert(list.length, 'Choose at least one recipient');
    const company = companyFields(ctx);
    return list.map((r) => {
      const fields = { ...company, ...r.fields };
      const subject = renderTemplate(p.subject || '', fields);
      const body = renderTemplate(p.body, fields);
      ctx.db.insert('messages', { channel: 'Letter', subject, body, recipient_type: r.type, recipient_id: r.id, recipient_name: r.name, recipient_address: r.fields.address, status: 'Generated', sent_by: ctx.userId });
      return { name: r.name, address: r.fields.address, subject, body };
    });
  },

  logText(ctx: Ctx, p: { recipients: RecipientSpec[]; body: string }) {
    const list = resolveRecipients(ctx, p.recipients);
    assert(list.length, 'Choose at least one recipient');
    const company = companyFields(ctx);
    for (const r of list) {
      ctx.db.insert('messages', { channel: 'Text', body: renderTemplate(p.body, { ...company, ...r.fields }), recipient_type: r.type, recipient_id: r.id, recipient_name: r.name, recipient_address: r.phone, status: r.phone ? 'Logged' : 'Failed', error: r.phone ? 'No SMS provider connected; message saved to the log' : 'No phone number', sent_by: ctx.userId });
    }
    return { total: list.length };
  },

  logPhoneCall(ctx: Ctx, p: { recipient_type: 'contact' | 'owner' | 'vendor'; recipient_id: number; direction: 'Incoming' | 'Outgoing'; subject: string; body?: string }) {
    const r = resolveRecipients(ctx, [{ type: p.recipient_type, id: p.recipient_id }])[0];
    assert(r, 'Contact not found');
    return ctx.db.insert('messages', { channel: 'Phone', direction: p.direction, subject: p.subject, body: p.body, recipient_type: r.type, recipient_id: r.id, recipient_name: r.name, recipient_address: r.phone, status: 'Logged', sent_by: ctx.userId });
  },

  contacts(ctx: Ctx) {
    const c = ctx.db.all(`SELECT id, ${NAME_SQL('c')} name, kind, email FROM contacts c WHERE kind IN ('Tenant','Association owner','Applicant') ORDER BY name`).map((r) => ({ type: 'contact', id: r.id, name: r.name, sub: r.kind, email: r.email }));
    const o = ctx.db.all(`SELECT id, ${NAME_SQL('ro')} name, email FROM rental_owners ro ORDER BY name`).map((r) => ({ type: 'owner', id: r.id, name: r.name, sub: 'Rental owner', email: r.email }));
    const v = ctx.db.all(`SELECT id, COALESCE(company_name, ${NAME_SQL('v')}) name, email FROM vendors v WHERE is_active=1 ORDER BY name`).map((r) => ({ type: 'vendor', id: r.id, name: r.name, sub: 'Vendor', email: r.email }));
    return [...c, ...o, ...v];
  },
};
