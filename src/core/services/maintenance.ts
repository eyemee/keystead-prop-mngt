import type { Ctx } from '../context';
import { assert, fullName, addDays } from '../util';
import { audit, requireRow, save, todayOf, NAME_SQL } from './common';
import * as L from '../ledger';

const VENDOR_KEYS = ['company_name', 'first_name', 'last_name', 'category', 'email', 'phone', 'alt_phone', 'website', 'address1', 'address2', 'city', 'state', 'zip', 'tax_id', 'is_1099', 'insurance_provider', 'insurance_policy', 'insurance_expiration', 'default_gl_account_id', 'account_number', 'notes', 'is_active'];
const WO_KEYS = ['task_id', 'vendor_id', 'property_id', 'unit_id', 'title', 'description', 'status', 'priority', 'due_date', 'scheduled_date', 'entry_allowed', 'entry_notes', 'vendor_notes', 'invoice_number'];
const TASK_KEYS = ['task_type', 'category', 'subject', 'description', 'property_id', 'unit_id', 'requested_by_contact_id', 'requested_by_owner_id', 'assigned_user_id', 'status', 'priority', 'due_date', 'recurrence', 'entry_permission', 'has_pets'];
const INSPECTION_KEYS = ['property_id', 'unit_id', 'lease_id', 'inspection_type', 'status', 'scheduled_date', 'completed_date', 'inspector_user_id', 'items', 'summary'];

export const DEFAULT_INSPECTION_AREAS: Record<string, string[]> = {
  'Living room': ['Walls', 'Floors', 'Windows', 'Lighting', 'Outlets'],
  Kitchen: ['Cabinets', 'Countertops', 'Sink', 'Refrigerator', 'Stove/Oven', 'Dishwasher', 'Floors'],
  Bathroom: ['Toilet', 'Tub/Shower', 'Sink', 'Vanity', 'Exhaust fan', 'Floors'],
  Bedroom: ['Walls', 'Floors', 'Closet', 'Windows', 'Doors'],
  Exterior: ['Entry door', 'Patio/Balcony', 'Smoke detectors', 'HVAC', 'Water heater'],
};

export const vendors = {
  list(ctx: Ctx, p: { search?: string; category?: string; includeInactive?: boolean } = {}) {
    const where = [p.includeInactive ? '1=1' : 'v.is_active=1'];
    const params: any[] = [];
    if (p.category) { where.push('v.category=?'); params.push(p.category); }
    if (p.search) { where.push(`(${NAME_SQL('v')} LIKE ? OR v.company_name LIKE ? OR v.email LIKE ?)`); params.push(`%${p.search}%`, `%${p.search}%`, `%${p.search}%`); }
    const ap = L.sysAccount(ctx, 'AP');
    const t = todayOf(ctx);
    return ctx.db.all(
      `SELECT v.*, COALESCE(v.company_name, ${NAME_SQL('v')}) AS name,
         -COALESCE((SELECT SUM(l.amount_cents) FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id WHERE t.vendor_id=v.id AND t.is_void=0 AND l.gl_account_id=?),0) AS balance_cents,
         (SELECT COUNT(*) FROM work_orders w WHERE w.vendor_id=v.id AND w.status IN ('New','In progress')) AS open_work_orders
       FROM vendors v WHERE ${where.join(' AND ')} ORDER BY name`,
      [ap, ...params],
    ).map((v) => ({ ...v, insurance_status: !v.insurance_expiration ? 'None' : v.insurance_expiration < t ? 'Expired' : v.insurance_expiration <= addDays(t, 30) ? 'Expiring' : 'Active' }));
  },

  get(ctx: Ctx, id: number) {
    const vendor = requireRow(ctx, 'vendors', id, 'Vendor');
    const ap = L.sysAccount(ctx, 'AP');
    const workOrders = ctx.db.all('SELECT w.*, pr.name property_name, u.unit_number FROM work_orders w LEFT JOIN properties pr ON pr.id=w.property_id LEFT JOIN units u ON u.id=w.unit_id WHERE w.vendor_id=? ORDER BY w.created_at DESC', [id]);
    const txns = ctx.db.all(
      `SELECT t.*, COALESCE((SELECT -SUM(amount_cents) FROM transaction_lines WHERE transaction_id=t.id AND gl_account_id=?),0) ap_cents FROM transactions t WHERE t.vendor_id=? AND t.is_void=0 ORDER BY t.date DESC, t.id DESC`,
      [ap, id],
    );
    const balance = txns.reduce((s, t) => s + t.ap_cents, 0);
    const year = todayOf(ctx).slice(0, 4);
    const paidYtd = ctx.db.value<number>("SELECT COALESCE(SUM(total_cents),0) FROM transactions WHERE vendor_id=? AND is_void=0 AND type IN ('Bill payment','Check') AND strftime('%Y',date)=?", [id, year]);
    return { vendor: { ...vendor, name: vendor.company_name || fullName(vendor) }, workOrders, transactions: txns, balance_cents: balance, paid_ytd_cents: paidYtd };
  },

  save(ctx: Ctx, p: any) {
    assert(p.company_name || p.first_name || p.last_name, 'A company or contact name is required');
    return save(ctx, 'vendors', p, VENDOR_KEYS);
  },

  remove(ctx: Ctx, id: number) {
    const n = ctx.db.value<number>('SELECT COUNT(*) FROM transactions WHERE vendor_id=?', [id]);
    assert(!n, 'This vendor has transactions. Inactivate them instead.');
    ctx.db.run('UPDATE work_orders SET vendor_id=NULL WHERE vendor_id=?', [id]);
    ctx.db.delete('vendors', id);
    return true;
  },

  options(ctx: Ctx) {
    return ctx.db.all(`SELECT id, COALESCE(company_name, ${NAME_SQL('v')}) AS name, category, default_gl_account_id FROM vendors v WHERE is_active=1 ORDER BY name`);
  },
};

export const workOrders = {
  list(ctx: Ctx, p: { status?: string; vendor_id?: number; property_id?: number; unit_id?: number } = {}) {
    const where = ['1=1'];
    const params: any[] = [];
    if (p.status === 'Open') where.push("w.status IN ('New','In progress','Deferred')");
    else if (p.status && p.status !== 'All') { where.push('w.status=?'); params.push(p.status); }
    if (p.vendor_id) { where.push('w.vendor_id=?'); params.push(p.vendor_id); }
    if (p.property_id) { where.push('w.property_id=?'); params.push(p.property_id); }
    if (p.unit_id) { where.push('w.unit_id=?'); params.push(p.unit_id); }
    const t = todayOf(ctx);
    return ctx.db.all(
      `SELECT w.*, COALESCE(v.company_name, ${NAME_SQL('v')}) vendor_name, pr.name property_name, u.unit_number,
         (SELECT COALESCE(SUM(quantity*unit_price_cents),0) FROM work_order_parts WHERE work_order_id=w.id) AS amount_cents
       FROM work_orders w LEFT JOIN vendors v ON v.id=w.vendor_id LEFT JOIN properties pr ON pr.id=w.property_id LEFT JOIN units u ON u.id=w.unit_id
       WHERE ${where.join(' AND ')} ORDER BY CASE w.status WHEN 'New' THEN 0 WHEN 'In progress' THEN 1 ELSE 2 END, w.due_date IS NULL, w.due_date, w.id DESC`,
      params,
    ).map((w) => ({ ...w, is_overdue: !!(w.due_date && w.due_date < t && ['New', 'In progress'].includes(w.status)) }));
  },

  get(ctx: Ctx, id: number) {
    const wo = requireRow(ctx, 'work_orders', id, 'Work order');
    const parts = ctx.db.all('SELECT p.*, a.name gl_name FROM work_order_parts p LEFT JOIN gl_accounts a ON a.id=p.gl_account_id WHERE work_order_id=?', [id]);
    const vendor = wo.vendor_id ? ctx.db.get(`SELECT *, COALESCE(company_name, ${NAME_SQL('v')}) name FROM vendors v WHERE id=?`, [wo.vendor_id]) : null;
    const property = wo.property_id ? ctx.db.get('SELECT * FROM properties WHERE id=?', [wo.property_id]) : null;
    const unit = wo.unit_id ? ctx.db.get('SELECT * FROM units WHERE id=?', [wo.unit_id]) : null;
    const task = wo.task_id ? ctx.db.get('SELECT * FROM tasks WHERE id=?', [wo.task_id]) : null;
    const bill = wo.bill_id ? ctx.db.get('SELECT * FROM transactions WHERE id=?', [wo.bill_id]) : null;
    const tenantsInUnit = wo.unit_id ? ctx.db.all(`SELECT c.id, ${NAME_SQL('c')} name, c.phone, c.email FROM leases l JOIN lease_tenants lt ON lt.lease_id=l.id JOIN contacts c ON c.id=lt.contact_id WHERE l.unit_id=? AND l.status='Active'`, [wo.unit_id]) : [];
    return { workOrder: wo, parts, vendor, property, unit, task, bill, tenants: tenantsInUnit, amount_cents: parts.reduce((s, x) => s + Math.round(x.quantity * x.unit_price_cents), 0) };
  },

  save(ctx: Ctx, p: any) {
    assert(p.title, 'Work order title is required');
    return ctx.db.tx(() => {
      if (p.unit_id && !p.property_id) p.property_id = ctx.db.value('SELECT property_id FROM units WHERE id=?', [p.unit_id]);
      const prev = p.id ? requireRow(ctx, 'work_orders', p.id) : null;
      const id = save(ctx, 'work_orders', p, WO_KEYS);
      if (p.status === 'Completed' && prev?.status !== 'Completed') ctx.db.update('work_orders', id, { completed_at: new Date().toISOString() });
      if (Array.isArray(p.parts)) {
        ctx.db.run('DELETE FROM work_order_parts WHERE work_order_id=?', [id]);
        for (const part of p.parts) if (part.description || part.unit_price_cents) ctx.db.insert('work_order_parts', { work_order_id: id, description: part.description, quantity: part.quantity || 1, unit_price_cents: part.unit_price_cents || 0, gl_account_id: part.gl_account_id || null });
      }
      // create a task automatically if none linked (work orders always belong to a task)
      if (!p.id && !p.task_id) {
        const taskId = ctx.db.insert('tasks', { task_type: 'To do', category: 'Maintenance', subject: p.title, description: p.description, property_id: p.property_id, unit_id: p.unit_id, priority: p.priority || 'Normal', due_date: p.due_date, assigned_user_id: ctx.userId, status: 'In progress' });
        ctx.db.update('work_orders', id, { task_id: taskId });
      }
      if (p.task_id && !p.id) ctx.db.run("UPDATE tasks SET status='In progress' WHERE id=? AND status='New'", [p.task_id]);
      return id;
    });
  },

  /** Turn the work order's parts & labor into a vendor bill. */
  createBill(ctx: Ctx, p: { id: number; date?: string; due_date?: string }) {
    const { workOrder, parts } = workOrders.get(ctx, p.id);
    assert(workOrder.vendor_id, 'Assign a vendor before creating a bill');
    assert(!workOrder.bill_id || ctx.db.value('SELECT is_void FROM transactions WHERE id=?', [workOrder.bill_id]), 'A bill already exists for this work order');
    assert(parts.length, 'Add parts and labor line items first');
    assert(workOrder.property_id, 'The work order needs a property');
    const vendorGl = ctx.db.value<number>('SELECT default_gl_account_id FROM vendors WHERE id=?', [workOrder.vendor_id]);
    const repairs = L.sysAccount(ctx, 'REPAIRS');
    const t = p.date || todayOf(ctx);
    return ctx.db.tx(() => {
      const billId = L.createBill(ctx, {
        vendor_id: workOrder.vendor_id, date: t, due_date: p.due_date || addDays(t, 30), reference: workOrder.invoice_number || `WO-${workOrder.id}`, memo: `Work order #${workOrder.id}: ${workOrder.title}`, work_order_id: workOrder.id,
        lines: parts.map((x) => ({ gl_account_id: x.gl_account_id || vendorGl || repairs, property_id: workOrder.property_id, unit_id: workOrder.unit_id, amount_cents: Math.round(x.quantity * x.unit_price_cents), memo: x.description })),
      });
      ctx.db.update('work_orders', workOrder.id, { bill_id: billId });
      return billId;
    });
  },

  remove(ctx: Ctx, id: number) {
    ctx.db.delete('work_orders', id);
    return true;
  },
};

export const tasks = {
  list(ctx: Ctx, p: { view?: 'All' | 'Mine' | 'Unassigned' | 'Open' | 'Overdue' | 'Completed'; task_type?: string; property_id?: number; status?: string; search?: string } = {}) {
    const where = ['1=1'];
    const params: any[] = [];
    const t = todayOf(ctx);
    const open = "t.status IN ('New','In progress','Deferred')";
    switch (p.view) {
      case 'Mine': where.push('t.assigned_user_id=?', open); params.push(ctx.userId); break;
      case 'Unassigned': where.push('t.assigned_user_id IS NULL', open); break;
      case 'Open': where.push(open); break;
      case 'Overdue': where.push(open, 't.due_date<?'); params.push(t); break;
      case 'Completed': where.push("t.status IN ('Completed','Closed')"); break;
    }
    if (p.task_type) { where.push('t.task_type=?'); params.push(p.task_type); }
    if (p.status) { where.push('t.status=?'); params.push(p.status); }
    if (p.property_id) { where.push('t.property_id=?'); params.push(p.property_id); }
    if (p.search) { where.push('(t.subject LIKE ? OR t.description LIKE ?)'); params.push(`%${p.search}%`, `%${p.search}%`); }
    return ctx.db.all(
      `SELECT t.*, pr.name property_name, u.unit_number, ${NAME_SQL('au')} assigned_name, ${NAME_SQL('c')} requested_by_name, ${NAME_SQL('ro')} owner_name,
         (SELECT COUNT(*) FROM work_orders w WHERE w.task_id=t.id) AS work_order_count
       FROM tasks t LEFT JOIN properties pr ON pr.id=t.property_id LEFT JOIN units u ON u.id=t.unit_id LEFT JOIN users au ON au.id=t.assigned_user_id
       LEFT JOIN contacts c ON c.id=t.requested_by_contact_id LEFT JOIN rental_owners ro ON ro.id=t.requested_by_owner_id
       WHERE ${where.join(' AND ')} ORDER BY CASE t.priority WHEN 'High' THEN 0 WHEN 'Normal' THEN 1 ELSE 2 END, t.due_date IS NULL, t.due_date, t.id DESC`,
      params,
    ).map((x) => ({ ...x, is_overdue: !!(x.due_date && x.due_date < t && ['New', 'In progress', 'Deferred'].includes(x.status)), requester: x.requested_by_name || x.owner_name || '' }));
  },

  get(ctx: Ctx, id: number) {
    const task = tasks.list(ctx, {}).find((x) => x.id === id) ?? requireRow(ctx, 'tasks', id, 'Task');
    const history = ctx.db.all(`SELECT h.*, ${NAME_SQL('u')} user_name FROM task_history h LEFT JOIN users u ON u.id=h.user_id WHERE h.task_id=? ORDER BY h.created_at DESC, h.id DESC`, [id]);
    const wos = workOrders.list(ctx, {}).filter((w) => w.task_id === id);
    return { task, history, workOrders: wos };
  },

  save(ctx: Ctx, p: any) {
    assert(p.subject?.trim(), 'Subject is required');
    return ctx.db.tx(() => {
      if (p.unit_id && !p.property_id) p.property_id = ctx.db.value('SELECT property_id FROM units WHERE id=?', [p.unit_id]);
      const prev = p.id ? requireRow(ctx, 'tasks', p.id) : null;
      const id = save(ctx, 'tasks', p, TASK_KEYS);
      ctx.db.run("UPDATE tasks SET updated_at=datetime('now') WHERE id=?", [id]);
      const done = ['Completed', 'Closed'].includes(p.status);
      if (done && !['Completed', 'Closed'].includes(prev?.status)) {
        ctx.db.run("UPDATE tasks SET completed_at=datetime('now') WHERE id=?", [id]);
        // spawn the next instance of a recurring task
        const cur = requireRow(ctx, 'tasks', id);
        if (cur.recurrence && cur.recurrence !== 'None') {
          const days = cur.recurrence === 'Daily' ? 1 : cur.recurrence === 'Weekly' ? 7 : cur.recurrence === 'Monthly' ? 30 : cur.recurrence === 'Quarterly' ? 91 : 365;
          const { id: _i, created_at, updated_at, completed_at, ...rest } = cur;
          ctx.db.insert('tasks', { ...rest, status: 'New', due_date: addDays(cur.due_date || todayOf(ctx), days) });
        }
      }
      if (!prev) ctx.db.insert('task_history', { task_id: id, user_id: ctx.userId, message: 'Task created', status: p.status || 'New' });
      else if (prev.status !== p.status && p.status) ctx.db.insert('task_history', { task_id: id, user_id: ctx.userId, message: `Status changed from ${prev.status} to ${p.status}`, status: p.status });
      if (prev && p.assigned_user_id !== undefined && prev.assigned_user_id !== p.assigned_user_id) {
        const name = p.assigned_user_id ? ctx.db.value(`SELECT ${NAME_SQL('u')} FROM users u WHERE id=?`, [p.assigned_user_id]) : 'nobody';
        ctx.db.insert('task_history', { task_id: id, user_id: ctx.userId, message: `Assigned to ${name}`, status: p.status || prev.status });
      }
      return id;
    });
  },

  addUpdate(ctx: Ctx, p: { task_id: number; message: string; status?: string }) {
    assert(p.message?.trim() || p.status, 'Enter an update');
    const task = requireRow(ctx, 'tasks', p.task_id, 'Task');
    if (p.status && p.status !== task.status) tasks.save(ctx, { id: p.task_id, subject: task.subject, status: p.status });
    if (p.message?.trim()) ctx.db.insert('task_history', { task_id: p.task_id, user_id: ctx.userId, message: p.message.trim(), status: p.status || task.status });
    return true;
  },

  remove(ctx: Ctx, id: number) {
    ctx.db.run('UPDATE work_orders SET task_id=NULL WHERE task_id=?', [id]);
    ctx.db.delete('tasks', id);
    audit(ctx, 'delete', 'tasks', id);
    return true;
  },
};

export const inspections = {
  list(ctx: Ctx, p: { status?: string; property_id?: number } = {}) {
    const where = ['1=1'];
    const params: any[] = [];
    if (p.status && p.status !== 'All') { where.push('i.status=?'); params.push(p.status); }
    if (p.property_id) { where.push('i.property_id=?'); params.push(p.property_id); }
    return ctx.db.all(
      `SELECT i.*, pr.name property_name, u.unit_number, ${NAME_SQL('us')} inspector_name FROM inspections i JOIN properties pr ON pr.id=i.property_id LEFT JOIN units u ON u.id=i.unit_id LEFT JOIN users us ON us.id=i.inspector_user_id
       WHERE ${where.join(' AND ')} ORDER BY i.scheduled_date DESC, i.id DESC`,
      params,
    );
  },
  get(ctx: Ctx, id: number) {
    const i = inspections.list(ctx, {}).find((x) => x.id === id);
    assert(i, 'Inspection not found');
    let items: any[] = [];
    try { items = JSON.parse(i.items || '[]'); } catch { items = []; }
    if (!items.length) items = Object.entries(DEFAULT_INSPECTION_AREAS).flatMap(([area, list]) => list.map((item) => ({ area, item, condition: '', notes: '' })));
    return { inspection: i, items };
  },
  save(ctx: Ctx, p: any) {
    assert(p.property_id, 'Property is required');
    if (p.unit_id && !p.lease_id) p.lease_id = ctx.db.value("SELECT id FROM leases WHERE unit_id=? AND status='Active' LIMIT 1", [p.unit_id]) ?? null;
    if (Array.isArray(p.items)) p.items = JSON.stringify(p.items);
    if (p.status === 'Completed' && !p.completed_date) p.completed_date = todayOf(ctx);
    return save(ctx, 'inspections', { inspection_type: 'Routine', status: 'Scheduled', ...p }, INSPECTION_KEYS);
  },
  /** Create work orders from items marked as needing repair. */
  createWorkOrders(ctx: Ctx, id: number) {
    const { inspection, items } = inspections.get(ctx, id);
    const bad = items.filter((x) => ['Poor', 'Damaged', 'Needs repair'].includes(x.condition));
    assert(bad.length, 'No items are marked Poor, Damaged or Needs repair');
    return ctx.db.tx(() => bad.map((x) => workOrders.save(ctx, { title: `${x.area}: ${x.item}`, description: x.notes || `Found during ${inspection.inspection_type.toLowerCase()} inspection on ${inspection.completed_date || inspection.scheduled_date}`, property_id: inspection.property_id, unit_id: inspection.unit_id, priority: x.condition === 'Damaged' ? 'High' : 'Normal' })));
  },
  remove(ctx: Ctx, id: number) {
    ctx.db.delete('inspections', id);
    return true;
  },
};
