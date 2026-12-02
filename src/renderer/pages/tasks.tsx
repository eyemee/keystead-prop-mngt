import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useRowActions } from '../components/row-actions';
import { Async, Badge, Card, DataTable, Empty, KV, PageHeader, Pills, Select, StatusBadge, useAction, useConfirm, useData } from '../components/ui';
import { EntitySelect } from '../components/forms';
import { TaskModal } from '../components/modals';
import { FilesPanel } from '../components/panels';
import { useSession } from '../session';
import { fmtDate } from '../../core/util';
import { Icon } from '../components/Icon';

const VIEWS = ['Open', 'Mine', 'Unassigned', 'Overdue', 'Completed', 'All'];
const TYPES = ['To do', 'Resident request', 'Rental owner request', 'Contact request'];

export function TasksList() {
  const ra = useRowActions();
  const [sp, setSp] = useSearchParams();
  const view = sp.get('view') || 'Open';
  const type = sp.get('type');
  const [pid, setPid] = useState<number | null>(null);
  const state = useData(() => api.tasks.list({ view: view as any, task_type: type || undefined, property_id: pid || undefined }), [view, type, pid]);
  const nav = useNavigate();
  const { open } = useSession();
  const { run } = useAction();
  const set = (k: string, v: string | null) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n); };
  return (
    <>
      <PageHeader title="Tasks" sub="To-dos, resident requests, owner requests and contact requests" actions={<button className="btn primary" onClick={() => open('task')}><Icon name="plus" size={16} /> New task</button>} />
      <div className="filters">
        <Pills options={VIEWS} value={view} onChange={(v) => set('view', v)} />
        <Select value={type} onChange={(v) => set('type', v)} placeholder="All types" options={TYPES} />
        <div style={{ width: 220 }}><EntitySelect source="property" value={pid} onChange={setPid} placeholder="All properties" /></div>
      </div>
      <Card tight>
        <Async state={state}>
          {(rows) => <DataTable rowMenu={(r: any) => [!['Completed', 'Closed'].includes(r.status) && { label: 'Mark completed', onClick: () => ra.run(() => api.tasks.save({ id: r.id, subject: r.subject, status: 'Completed' }), 'Task completed') }, { label: 'New work order', onClick: () => ra.open('workOrder', { defaults: { task_id: r.id, property_id: r.property_id, unit_id: r.unit_id, title: r.subject } }) }, 'sep', { label: 'Delete task', danger: true, onClick: () => ra.ask(`Delete "${r.subject}"?`, () => api.tasks.remove(r.id), 'Task deleted') }]} exportName="tasks" rows={rows} onRowClick={(r) => nav(`/tasks/${r.id}`)} empty={<Empty icon="check" title="No tasks in this view" />} columns={[
            { key: 'subject', label: 'Task', render: (r) => <><b>{r.subject}</b><div className="small muted">{r.task_type}{r.category ? ` · ${r.category}` : ''}{r.requester ? ` · from ${r.requester}` : ''}</div></> },
            { key: 'property', label: 'Property', value: (r) => [r.property_name, r.unit_number].filter(Boolean).join(' - ') },
            { key: 'assigned_name', label: 'Assigned to', render: (r) => r.assigned_name || <span className="faint">Unassigned</span> },
            { key: 'priority', label: 'Priority', render: (r) => <StatusBadge status={r.priority} /> },
            { key: 'status', label: 'Status', render: (r) => <select value={r.status} onClick={(e) => e.stopPropagation()} onChange={(e) => run(() => api.tasks.save({ id: r.id, subject: r.subject, status: e.target.value }), 'Task updated')}>{['New', 'In progress', 'Completed', 'Deferred', 'Closed'].map((s) => <option key={s}>{s}</option>)}</select> },
            { key: 'due_date', label: 'Due', type: 'date', render: (r) => <span className={r.is_overdue ? 'danger-text' : ''}>{fmtDate(r.due_date)}</span> },
            { key: 'work_order_count', label: 'WOs', type: 'number' },
          ]} />}
        </Async>
      </Card>
    </>
  );
}

export function TaskDetail() {
  const id = Number(useParams().id);
  const state = useData(() => api.tasks.get(id), [id]);
  const [edit, setEdit] = useState(false);
  const [msg, setMsg] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const { run, busy } = useAction();
  const confirm = useConfirm();
  const nav = useNavigate();
  const { open } = useSession();
  return (
    <Async state={state}>
      {(d) => {
        const t = d.task as any;
        return (
          <>
            <PageHeader title={t.subject} crumbs={[{ label: 'Tasks', to: '/tasks' }, { label: `Task #${t.id}` }]} sub={<><StatusBadge status={t.status} /> <StatusBadge status={t.priority} /> {t.task_type} {t.is_overdue && <Badge tone="danger">Overdue</Badge>}</>}
              actions={<>
                <button className="btn" onClick={() => open('workOrder', { defaults: { task_id: id, title: t.subject, description: t.description, property_id: t.property_id, unit_id: t.unit_id, priority: t.priority } })}><Icon name="wrench" size={16} /> Create work order</button>
                {!['Completed', 'Closed'].includes(t.status) && <button className="btn primary" onClick={() => run(() => api.tasks.save({ id, subject: t.subject, status: 'Completed' }), 'Task completed')}>Mark complete</button>}
                <button className="btn" onClick={() => setEdit(true)}><Icon name="edit" size={16} /> Edit</button>
              </>} />
            <div className="grid g-side">
              <div className="stack">
                <Card title="Description"><p className="pre">{t.description || <span className="muted">No description</span>}</p></Card>
                <Card title="Updates">
                  <div className="stack" style={{ marginBottom: 14 }}>
                    <textarea placeholder="Post an update…" value={msg} onChange={(e) => setMsg(e.target.value)} style={{ width: '100%' }} />
                    <div className="row"><Select value={status} onChange={setStatus} placeholder="Keep status" options={['New', 'In progress', 'Completed', 'Deferred', 'Closed']} /><button className="btn primary" disabled={busy || (!msg.trim() && !status)} onClick={() => run(async () => { await api.tasks.addUpdate({ task_id: id, message: msg, status: status || undefined }); setMsg(''); setStatus(null); }, 'Update posted')}>Post update</button></div>
                  </div>
                  <ul className="timeline">
                    {d.history.map((h: any) => <li key={h.id}><div className="small muted">{h.user_name || 'System'} · {new Date(h.created_at + 'Z').toLocaleString()} {h.status && <StatusBadge status={h.status} />}</div><div className="pre">{h.message}</div></li>)}
                  </ul>
                </Card>
                <Card title="Work orders" tight>
                  {d.workOrders.length === 0 ? <Empty icon="wrench" title="No work orders" /> : <DataTable search={false} rows={d.workOrders} onRowClick={(w) => nav(`/maintenance/work-orders/${w.id}`)} columns={[{ key: 'id', label: '#' }, { key: 'title', label: 'Title' }, { key: 'vendor_name', label: 'Vendor' }, { key: 'status', label: 'Status', render: (w) => <StatusBadge status={w.status} /> }]} />}
                </Card>
              </div>
              <div className="stack">
                <Card title="Details">
                  <KV items={[['Type', t.task_type], ['Category', t.category], ['Property', t.property_id ? <Link to={`/rentals/properties/${t.property_id}`}>{t.property_name}</Link> : null], ['Unit', t.unit_id ? <Link to={`/rentals/units/${t.unit_id}`}>{t.unit_number}</Link> : null], ['Requested by', t.requested_by_contact_id ? <Link to={`/rentals/tenants/${t.requested_by_contact_id}`}>{t.requested_by_name}</Link> : t.requested_by_owner_id ? <Link to={`/rentals/owners/${t.requested_by_owner_id}`}>{t.owner_name}</Link> : null], ['Assigned to', t.assigned_name || 'Unassigned'], ['Due', fmtDate(t.due_date)], ['Repeats', t.recurrence && t.recurrence !== 'None' ? t.recurrence : null], ['Entry', t.entry_permission], ['Created', new Date(t.created_at + 'Z').toLocaleString()], ['Completed', t.completed_at ? new Date(t.completed_at + 'Z').toLocaleString() : null]]} />
                </Card>
                <FilesPanel entity_type="task" entity_id={id} />
                <button className="btn sm danger" onClick={async () => { if (await confirm('Delete this task?', { danger: true, ok: 'Delete' })) { if (await run(() => api.tasks.remove(id), 'Task deleted')) nav('/tasks'); } }}>Delete task</button>
              </div>
            </div>
            {edit && <TaskModal task={t} onClose={() => setEdit(false)} />}
          </>
        );
      }}
    </Async>
  );
}
