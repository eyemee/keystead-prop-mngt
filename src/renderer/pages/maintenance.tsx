import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useRowActions } from '../components/row-actions';
import { Async, Badge, Card, DataTable, Empty, KV, Money, PageHeader, Pills, Select, Stat, StatusBadge, useAction, useConfirm, useData } from '../components/ui';
import { FormModal } from '../components/forms';
import { VendorModal, WorkOrderModal } from '../components/modals';
import { FilesPanel, NotesPanel } from '../components/panels';
import { useSession } from '../session';
import { fmtDate, fmtMoney, today } from '../../core/util';
import { Icon } from '../components/Icon';

export function VendorsList() {
  const ra = useRowActions();
  const { settings, open } = useSession();
  const [cat, setCat] = useState<string | null>(null);
  const state = useData(() => api.vendors.list({ category: cat || undefined }), [cat]);
  const nav = useNavigate();
  return (
    <>
      <PageHeader title="Vendors" actions={<button className="btn primary" onClick={() => open('vendor')}><Icon name="plus" size={16} /> Add vendor</button>} />
      <Card tight>
        <Async state={state}>
          {(rows) => <DataTable rowMenu={(r: any) => [{ label: 'Edit vendor', onClick: () => ra.open('vendor', { vendor: r }) }, { label: 'New bill', onClick: () => ra.open('bill', { defaults: { vendor_id: r.id } }) }, { label: 'New work order', onClick: () => ra.open('workOrder', { defaults: { vendor_id: r.id } }) }]} exportName="vendors" rows={rows} onRowClick={(r) => nav(`/maintenance/vendors/${r.id}`)} toolbar={<Select value={cat} onChange={setCat} placeholder="All categories" options={settings.vendor_categories || []} />} columns={[
            { key: 'name', label: 'Vendor', render: (r) => <><b>{r.name}</b>{r.company_name && (r.first_name || r.last_name) ? <div className="small muted">{[r.first_name, r.last_name].filter(Boolean).join(' ')}</div> : null}</> },
            { key: 'category', label: 'Category' }, { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' },
            { key: 'insurance_status', label: 'Insurance', render: (r) => r.insurance_status === 'None' ? <span className="faint">—</span> : <Badge tone={r.insurance_status === 'Active' ? 'ok' : r.insurance_status === 'Expiring' ? 'warn' : 'danger'}>{r.insurance_status} {fmtDate(r.insurance_expiration)}</Badge> },
            { key: 'open_work_orders', label: 'Open WOs', type: 'number' },
            { key: 'balance_cents', label: 'Balance owed', type: 'money' },
          ]} />}
        </Async>
      </Card>
    </>
  );
}

export function VendorDetail() {
  const id = Number(useParams().id);
  const state = useData(() => api.vendors.get(id), [id]);
  const [edit, setEdit] = useState(false);
  const { open } = useSession();
  const nav = useNavigate();
  const { run } = useAction();
  const confirm = useConfirm();
  return (
    <Async state={state}>
      {(d) => {
        const v = d.vendor;
        return (
          <>
            <PageHeader title={v.name} crumbs={[{ label: 'Vendors', to: '/maintenance/vendors' }, { label: v.name }]} sub={<>{v.category} {v.is_1099 ? <Badge tone="info">1099</Badge> : null} {!v.is_active && <Badge tone="warn">Inactive</Badge>}</>}
              actions={<>
                <button className="btn primary" onClick={() => open('bill', { defaults: { vendor_id: id } })}>Enter bill</button>
                <button className="btn" onClick={() => open('workOrder', { defaults: { vendor_id: id } })}>Work order</button>
                <Link className="btn" to={`/communication/email?compose=1&vendor=${id}`}><Icon name="mail" size={16} /> Email</Link>
                <button className="btn" onClick={() => setEdit(true)}><Icon name="edit" size={16} /> Edit</button>
              </>} />
            <div className="grid g3" style={{ marginBottom: 16 }}>
              <Stat label="Balance owed" value={fmtMoney(d.balance_cents)} />
              <Stat label="Paid this year" value={fmtMoney(d.paid_ytd_cents)} hint={v.is_1099 && d.paid_ytd_cents >= 60000 ? '1099 required' : undefined} />
              <Stat label="Open work orders" value={d.workOrders.filter((w: any) => ['New', 'In progress'].includes(w.status)).length} />
            </div>
            <div className="grid g-side">
              <div className="stack">
                <Card title="Work orders" tight>
                  <DataTable search={false} rows={d.workOrders} onRowClick={(w) => nav(`/maintenance/work-orders/${w.id}`)} empty={<Empty icon="wrench" title="No work orders" />} columns={[{ key: 'id', label: '#', type: 'number' }, { key: 'title', label: 'Title' }, { key: 'property', label: 'Property', value: (w) => [w.property_name, w.unit_number].filter(Boolean).join(' - ') }, { key: 'status', label: 'Status', render: (w) => <StatusBadge status={w.status} /> }, { key: 'due_date', label: 'Due', type: 'date' }]} />
                </Card>
                <Card title="Transactions" tight>
                  <DataTable search={false} rows={d.transactions} onRowClick={(t) => nav(`/accounting/transactions/${t.id}`)} empty={<Empty icon="dollar" title="No bills or payments" />} columns={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'type', label: 'Type' }, { key: 'reference', label: 'Ref' }, { key: 'memo', label: 'Memo' }, { key: 'total_cents', label: 'Amount', type: 'money' }]} />
                </Card>
              </div>
              <div className="stack">
                <Card title="Contact & compliance">
                  <KV items={[['Contact', [v.first_name, v.last_name].filter(Boolean).join(' ')], ['Phone', v.phone], ['Email', v.email], ['Website', v.website], ['Address', [v.address1, v.city, v.state, v.zip].filter(Boolean).join(', ')], ['Tax ID', v.tax_id ? `•••${String(v.tax_id).slice(-4)}` : null], ['Insurance', v.insurance_provider ? `${v.insurance_provider} · ${v.insurance_policy || ''}` : null], ['Insurance expires', v.insurance_expiration ? <span className={v.insurance_expiration < today() ? 'danger-text' : ''}>{fmtDate(v.insurance_expiration)}</span> : null], ['Account #', v.account_number], ['Notes', v.notes]]} />
                </Card>
                <FilesPanel entity_type="vendor" entity_id={id} title="Documents (W-9, COI…)" />
                <NotesPanel entity_type="vendor" entity_id={id} />
                <div className="row">
                  <button className="btn sm" onClick={() => run(() => api.vendors.save({ ...v, is_active: v.is_active ? 0 : 1 }), v.is_active ? 'Vendor inactivated' : 'Vendor reactivated')}>{v.is_active ? 'Inactivate' : 'Reactivate'}</button>
                  <button className="btn sm danger" onClick={async () => { if (await confirm(`Delete ${v.name}?`, { danger: true, ok: 'Delete' })) { if (await run(() => api.vendors.remove(id), 'Vendor deleted')) nav('/maintenance/vendors'); } }}>Delete</button>
                </div>
              </div>
            </div>
            {edit && <VendorModal vendor={v} onClose={() => setEdit(false)} />}
          </>
        );
      }}
    </Async>
  );
}

export function WorkOrdersList() {
  const ra = useRowActions();
  const [status, setStatus] = useState('Open');
  const state = useData(() => api.workOrders.list({ status }), [status]);
  const nav = useNavigate();
  const { open } = useSession();
  return (
    <>
      <PageHeader title="Work orders" actions={<button className="btn primary" onClick={() => open('workOrder')}><Icon name="plus" size={16} /> New work order</button>} />
      <Card tight>
        <Async state={state}>
          {(rows) => <DataTable rowMenu={(r: any) => [r.task_id && { label: 'Open task', to: `/tasks/${r.task_id}` }, 'sep', { label: 'Delete work order', danger: true, onClick: () => ra.ask(`Delete work order "${r.title}"?`, () => api.workOrders.remove(r.id), 'Work order deleted') }]} exportName="work-orders" rows={rows} onRowClick={(r) => nav(`/maintenance/work-orders/${r.id}`)} toolbar={<Pills options={['Open', 'New', 'In progress', 'Completed', 'Closed', 'All']} value={status} onChange={setStatus} />} columns={[
            { key: 'id', label: '#', type: 'number', width: 60 }, { key: 'title', label: 'Work order', render: (r) => <b>{r.title}</b> },
            { key: 'property', label: 'Property', value: (r) => [r.property_name, r.unit_number].filter(Boolean).join(' - ') }, { key: 'vendor_name', label: 'Vendor' },
            { key: 'priority', label: 'Priority', render: (r) => <StatusBadge status={r.priority} /> },
            { key: 'status', label: 'Status', render: (r) => <>{r.is_overdue ? <Badge tone="danger">Overdue</Badge> : null} <StatusBadge status={r.status} /></> },
            { key: 'due_date', label: 'Due', type: 'date' }, { key: 'amount_cents', label: 'Amount', type: 'money' },
          ]} />}
        </Async>
      </Card>
    </>
  );
}

export function WorkOrderDetail() {
  const id = Number(useParams().id);
  const state = useData(() => api.workOrders.get(id), [id]);
  const [edit, setEdit] = useState(false);
  const { run } = useAction();
  const confirm = useConfirm();
  const nav = useNavigate();
  return (
    <Async state={state}>
      {(d) => {
        const w = d.workOrder;
        return (
          <>
            <PageHeader title={`#${w.id} ${w.title}`} crumbs={[{ label: 'Work orders', to: '/maintenance/work-orders' }, { label: `#${w.id}` }]} sub={<><StatusBadge status={w.status} /> <StatusBadge status={w.priority} /> {w.due_date ? `Due ${fmtDate(w.due_date)}` : ''}</>}
              actions={<>
                <select value={w.status} onChange={(e) => run(() => api.workOrders.save({ ...w, status: e.target.value }), `Status changed to ${e.target.value}`)}>{['New', 'In progress', 'Completed', 'Deferred', 'Closed', 'Cancelled'].map((s) => <option key={s}>{s}</option>)}</select>
                {!d.bill && d.parts.length > 0 && w.vendor_id && <button className="btn primary" onClick={async () => { const b = await run(() => api.workOrders.createBill({ id }), 'Bill created'); if (b) nav(`/accounting/bills/${b}`); }}>Create bill</button>}
                {d.bill && <Link className="btn" to={`/accounting/bills/${d.bill.id}`}>View bill</Link>}
                <button className="btn" onClick={() => window.print()}><Icon name="print" size={16} /> Print</button>
                <button className="btn" onClick={() => setEdit(true)}><Icon name="edit" size={16} /> Edit</button>
              </>} />
            <div className="grid g-side">
              <div className="stack">
                <Card title="Work to be performed">
                  <p className="pre">{w.description || <span className="muted">No description</span>}</p>
                  <KV items={[['Property', d.property ? <Link to={`/rentals/properties/${d.property.id}`}>{d.property.name}</Link> : null], ['Unit', d.unit ? <Link to={`/rentals/units/${d.unit.id}`}>{d.unit.unit_number}</Link> : null], ['Scheduled', fmtDate(w.scheduled_date)], ['Entry allowed', w.entry_allowed], ['Entry notes', w.entry_notes], ['Notes to vendor', w.vendor_notes], ['Invoice #', w.invoice_number], ['Task', d.task ? <Link to={`/tasks/${d.task.id}`}>{d.task.subject}</Link> : null]]} />
                </Card>
                <Card title="Parts & labor" tight>
                  {d.parts.length === 0 ? <Empty icon="wrench" title="No line items">Edit the work order to add parts & labor, then create a bill.</Empty> : (
                    <DataTable search={false} rows={d.parts} columns={[{ key: 'description', label: 'Description' }, { key: 'quantity', label: 'Qty', type: 'number' }, { key: 'unit_price_cents', label: 'Unit price', type: 'money' }, { key: 'gl_name', label: 'Account' }, { key: 't', label: 'Total', type: 'money', value: (p) => Math.round(p.quantity * p.unit_price_cents) }]} totals={{ description: 'Total', t: fmtMoney(d.amount_cents) }} />
                  )}
                </Card>
              </div>
              <div className="stack">
                <Card title="Vendor">
                  {d.vendor ? <KV items={[['Name', <Link to={`/maintenance/vendors/${d.vendor.id}`}>{d.vendor.name}</Link>], ['Phone', d.vendor.phone], ['Email', d.vendor.email]]} /> : <div className="muted">No vendor assigned</div>}
                </Card>
                <Card title="Residents">
                  {d.tenants.length === 0 ? <div className="muted">No residents</div> : d.tenants.map((t: any) => <div key={t.id} style={{ marginBottom: 6 }}><Link to={`/rentals/tenants/${t.id}`}>{t.name}</Link><div className="small muted">{[t.phone, t.email].filter(Boolean).join(' · ')}</div></div>)}
                </Card>
                <FilesPanel entity_type="work_order" entity_id={id} title="Photos & documents" />
                <NotesPanel entity_type="work_order" entity_id={id} />
                <button className="btn sm danger" onClick={async () => { if (await confirm('Delete this work order?', { danger: true, ok: 'Delete' })) { if (await run(() => api.workOrders.remove(id), 'Deleted')) nav('/maintenance/work-orders'); } }}>Delete work order</button>
              </div>
            </div>
            {edit && <WorkOrderModal wo={{ ...w, parts: d.parts }} onClose={() => setEdit(false)} />}
          </>
        );
      }}
    </Async>
  );
}

export function InspectionsList() {
  const ra = useRowActions();
  const [status, setStatus] = useState('All');
  const state = useData(() => api.inspections.list({ status }), [status]);
  const [add, setAdd] = useState(false);
  const nav = useNavigate();
  return (
    <>
      <PageHeader title="Inspections" sub="Move-in, move-out and routine unit inspections" actions={<button className="btn primary" onClick={() => setAdd(true)}><Icon name="plus" size={16} /> Schedule inspection</button>} />
      <Card tight>
        <Async state={state}>
          {(rows) => <DataTable rowMenu={(r: any) => [{ label: 'Delete inspection', danger: true, onClick: () => ra.ask('Delete this inspection?', () => api.inspections.remove(r.id), 'Inspection deleted') }]} rows={rows} onRowClick={(r) => nav(`/maintenance/inspections/${r.id}`)} toolbar={<Pills options={['All', 'Scheduled', 'In progress', 'Completed']} value={status} onChange={setStatus} />} empty={<Empty icon="clipboard" title="No inspections" />} columns={[
            { key: 'scheduled_date', label: 'Date', type: 'date' }, { key: 'inspection_type', label: 'Type' }, { key: 'unit', label: 'Unit', value: (r) => [r.property_name, r.unit_number].filter(Boolean).join(' - ') },
            { key: 'inspector_name', label: 'Inspector' }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          ]} />}
        </Async>
      </Card>
      {add && <FormModal title="Schedule inspection" onClose={() => setAdd(false)} initial={{ inspection_type: 'Routine', scheduled_date: today(), status: 'Scheduled' }} fields={[
        { name: 'property_id', label: 'Property', type: 'property', required: true }, { name: 'unit_id', label: 'Unit', type: 'unit', propertyField: 'property_id' },
        { name: 'inspection_type', label: 'Type', type: 'select', options: ['Move-in', 'Move-out', 'Routine', 'Annual', 'Drive-by'] }, { name: 'scheduled_date', label: 'Date', type: 'date', required: true },
        { name: 'inspector_user_id', label: 'Inspector', type: 'user' },
      ]} onSubmit={async (v) => { const id = await api.inspections.save(v); nav(`/maintenance/inspections/${id}`); }} />}
    </>
  );
}

const CONDITIONS = ['', 'Excellent', 'Good', 'Fair', 'Poor', 'Damaged', 'Needs repair', 'N/A'];

export function InspectionDetail() {
  const id = Number(useParams().id);
  const state = useData(() => api.inspections.get(id), [id], { live: false });
  const [items, setItems] = useState<any[]>([]);
  const [summary, setSummary] = useState('');
  const [newArea, setNewArea] = useState('');
  const { run, busy } = useAction();
  const nav = useNavigate();
  useEffect(() => { if (state.data) { setItems(state.data.items); setSummary(state.data.inspection.summary || ''); } }, [state.data]);
  const save = (status?: string) => run(() => api.inspections.save({ ...state.data!.inspection, items, summary, status: status ?? state.data!.inspection.status }).then(() => state.reload()), status === 'Completed' ? 'Inspection completed' : 'Inspection saved');
  return (
    <Async state={state}>
      {(d) => {
        const i = d.inspection;
        const areas = [...new Set(items.map((x) => x.area))];
        return (
          <>
            <PageHeader title={`${i.inspection_type} inspection`} crumbs={[{ label: 'Inspections', to: '/maintenance/inspections' }, { label: `${i.property_name}${i.unit_number ? ' - ' + i.unit_number : ''}` }]} sub={<><StatusBadge status={i.status} /> {fmtDate(i.scheduled_date)} · {i.inspector_name || 'No inspector'}</>}
              actions={<>
                <button className="btn" disabled={busy} onClick={() => save()}>Save</button>
                {i.status !== 'Completed' && <button className="btn primary" disabled={busy} onClick={() => save('Completed')}>Complete inspection</button>}
                <button className="btn" onClick={async () => { await save(); const r = await run(() => api.inspections.createWorkOrders(id), 'Work orders created'); if (r) nav('/maintenance/work-orders'); }}>Create work orders from issues</button>
                <button className="btn" onClick={() => window.print()}><Icon name="print" size={16} /> Print</button>
              </>} />
            {areas.map((area) => (
              <Card key={area} title={area} tight>
                <table className="tbl lines-table">
                  <thead><tr><th style={{ width: '25%' }}>Item</th><th style={{ width: 180 }}>Condition</th><th>Notes</th></tr></thead>
                  <tbody>
                    {items.map((it, idx) => it.area !== area ? null : (
                      <tr key={idx}>
                        <td>{it.item}</td>
                        <td><select value={it.condition} onChange={(e) => setItems(items.map((x, j) => (j === idx ? { ...x, condition: e.target.value } : x)))} className={['Poor', 'Damaged', 'Needs repair'].includes(it.condition) ? 'danger-text' : ''}>{CONDITIONS.map((c) => <option key={c} value={c}>{c || '—'}</option>)}</select></td>
                        <td><input value={it.notes || ''} onChange={(e) => setItems(items.map((x, j) => (j === idx ? { ...x, notes: e.target.value } : x)))} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <AddItem onAdd={(name) => setItems([...items, { area, item: name, condition: '', notes: '' }])} />
              </Card>
            ))}
            <Card title="Add area">
              <div className="row"><input placeholder="e.g. Bedroom 2, Garage" value={newArea} onChange={(e) => setNewArea(e.target.value)} /><button className="btn" disabled={!newArea.trim()} onClick={() => { setItems([...items, { area: newArea.trim(), item: 'General condition', condition: '', notes: '' }]); setNewArea(''); }}>Add area</button></div>
            </Card>
            <Card title="Summary">
              <textarea style={{ width: '100%' }} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Overall condition and follow-ups" />
            </Card>
            <FilesPanel entity_type="inspection" entity_id={id} title="Photos" />
          </>
        );
      }}
    </Async>
  );
}

function AddItem({ onAdd }: { onAdd: (name: string) => void }) {
  const [v, setV] = useState('');
  return (
    <div className="row" style={{ padding: 8 }}>
      <input placeholder="New item (e.g. Ceiling fan)" value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && v.trim()) { onAdd(v.trim()); setV(''); } }} />
      <button className="btn sm" disabled={!v.trim()} onClick={() => { onAdd(v.trim()); setV(''); }}><Icon name="plus" size={14} /> Add item</button>
    </div>
  );
}

export { Money };
