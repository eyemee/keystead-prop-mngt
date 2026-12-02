import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useRowActions } from '../components/row-actions';
import { Async, Badge, Card, DataTable, Empty, KV, Money, PageHeader, Pills, Stat, StatusBadge, Tabs, useAction, useConfirm, useData, sumBy } from '../components/ui';
import { EntitySelect } from '../components/forms';
import { ContactModal, OwnerModal, PropertyModal, UnitModal } from '../components/modals';
import { FilesPanel, NotesPanel } from '../components/panels';
import { useSession } from '../session';
import { fmtDate, fmtMoney, fullName } from '../../core/util';
import { Icon } from '../components/Icon';
import { ReportTable } from './reports';
import { TransactionsTable } from './accounting';

export function PropertiesList() {
  const ra = useRowActions();
  const [cat, setCat] = useState('Rentals');
  const state = useData(() => api.properties.list({ category: cat === 'All' ? undefined : cat === 'Rentals' ? 'Rentals' : cat }), [cat]);
  const { open } = useSession();
  const nav = useNavigate();
  return (
    <>
      <PageHeader title="Properties" sub="Rental properties you manage" actions={<button className="btn primary" onClick={() => open('property')}><Icon name="plus" size={16} /> Add property</button>} />
      <Card tight>
        <Async state={state}>
          {(rows) => (
            <DataTable rowMenu={(r: any) => [r.category !== 'Association' && { label: 'Edit property', onClick: () => ra.open('property', { property: r }) }, { label: 'New work order', onClick: () => ra.open('workOrder', { defaults: { property_id: r.id } }) }, { label: 'New task', onClick: () => ra.open('task', { defaults: { property_id: r.id } }) }, r.category !== 'Association' && { label: 'Rent roll', to: `/reports/rent_roll?property_id=${r.id}` }]} exportName="properties" rows={rows} onRowClick={(r) => nav(r.category === 'Association' ? `/associations/${r.id}` : `/rentals/properties/${r.id}`)}
              toolbar={<Pills options={['Rentals', 'Residential', 'Commercial', 'All']} value={cat} onChange={setCat} />}
              columns={[
                { key: 'name', label: 'Property', render: (r) => <><div style={{ fontWeight: 600 }}>{r.name}</div><div className="small muted">{[r.address1, r.city, r.state].filter(Boolean).join(', ')}</div></> },
                { key: 'subtype', label: 'Type', value: (r) => `${r.category} · ${r.subtype || ''}` },
                { key: 'unit_count', label: 'Units', type: 'number' },
                { key: 'occ', label: 'Occupancy', value: (r) => (r.unit_count ? Math.round((r.occupied_count / r.unit_count) * 100) : 0), render: (r) => `${r.occupied_count}/${r.unit_count} (${r.unit_count ? Math.round((r.occupied_count / r.unit_count) * 100) : 0}%)` },
                { key: 'owners', label: 'Rental owners' },
                { key: 'manager_name', label: 'Manager' },
                { key: 'cash_cents', label: 'Cash balance', type: 'money' },
              ]} />
          )}
        </Async>
      </Card>
    </>
  );
}

export function PropertyDetail() {
  const id = Number(useParams().id);
  const state = useData(() => api.properties.get(id), [id]);
  const [tab, setTab] = useState('Summary');
  const [modal, setModal] = useState<any>(null);
  const { open } = useSession();
  const { run } = useAction();
  const confirm = useConfirm();
  const nav = useNavigate();
  return (
    <Async state={state}>
      {(d) => {
        const p = d.property;
        const occ = d.units.filter((u: any) => u.status === 'Occupied').length;
        return (
          <>
            <PageHeader title={p.name} crumbs={[{ label: 'Properties', to: '/rentals/properties' }, { label: p.name }]}
              sub={<>{[p.address1, p.city, p.state, p.zip].filter(Boolean).join(', ')} · {p.category} {p.subtype ? `· ${p.subtype}` : ''} {!p.is_active && <Badge tone="warn">Inactive</Badge>}</>}
              actions={<>
                <button className="btn" onClick={() => setModal({ t: 'unit' })}><Icon name="plus" size={16} /> Add unit</button>
                <button className="btn" onClick={() => open('bill', { defaults: { property_id: id } })}>Enter bill</button>
                <button className="btn" onClick={() => open('workOrder', { defaults: { property_id: id } })}>Work order</button>
                <button className="btn" onClick={() => setModal({ t: 'edit' })}><Icon name="edit" size={16} /> Edit</button>
              </>} />
            <Tabs tabs={['Summary', 'Units', 'Financials', 'Owners', 'Tasks & maintenance', 'Files & notes']} value={tab} onChange={setTab} />
            {tab === 'Summary' && (
              <div className="stack">
                <div className="grid g4">
                  <Stat label="Cash balance" value={fmtMoney(d.financials.cash_cents)} hint={`Reserve ${fmtMoney(d.financials.reserve_cents)}`} />
                  <Stat label="Occupancy" value={`${occ}/${d.units.length}`} hint={`${d.units.length ? Math.round((occ / d.units.length) * 100) : 0}% occupied`} />
                  <Stat label="Outstanding balances" value={fmtMoney(d.financials.outstanding_cents)} tone={d.financials.outstanding_cents ? 'danger' : undefined} />
                  <Stat label="Deposits held" value={fmtMoney(d.financials.deposits_held_cents)} />
                </div>
                <div className="grid g2">
                  <Card title="Property details">
                    <KV items={[
                      ['Manager', d.manager?.name ?? null], ['Year built', p.year_built], ['Operating account', d.operatingAccount ? `${d.operatingAccount.number} ${d.operatingAccount.name}` : null],
                      ['Management fee', p.management_fee_pct ? `${p.management_fee_pct}% of collected income${p.management_fee_min_cents ? ` (min ${fmtMoney(p.management_fee_min_cents)})` : ''}` : 'None'],
                      ['Rental owners', d.owners.length ? d.owners.map((o: any) => <div key={o.id}><Link to={`/rentals/owners/${o.id}`}>{o.name}</Link> ({o.ownership_pct}%)</div>) : null],
                      ['Amenities', p.amenities], ['Description', p.description ? <span className="pre">{p.description}</span> : null],
                    ]} />
                  </Card>
                  <Card title="This month">
                    <KV items={[['Income', <Money cents={d.financials.income_mtd_cents} />], ['Expenses', <Money cents={d.financials.expense_mtd_cents} />], ['Net', <b><Money cents={d.financials.income_mtd_cents - d.financials.expense_mtd_cents} /></b>], ['Unpaid bills', <Money cents={d.financials.unpaid_bills_cents} />]]} />
                    <div className="row" style={{ marginTop: 14 }}>
                      <Link className="btn sm" to={`/reports/income_statement?property_id=${id}`}>Income statement</Link>
                      <Link className="btn sm" to={`/reports/rent_roll?property_id=${id}`}>Rent roll</Link>
                      <Link className="btn sm" to={`/reports/cash_flow?property_id=${id}`}>Cash flow</Link>
                    </div>
                  </Card>
                </div>
                <UnitsTable units={d.units} />
              </div>
            )}
            {tab === 'Units' && <UnitsTable units={d.units} />}
            {tab === 'Financials' && <Card tight><TransactionsTable filter={{ property_id: id }} /></Card>}
            {tab === 'Owners' && <PropertyOwners propertyId={id} owners={d.owners} />}
            {tab === 'Tasks & maintenance' && <PropertyTasks propertyId={id} />}
            {tab === 'Files & notes' && <div className="grid g2"><FilesPanel entity_type="property" entity_id={id} /><NotesPanel entity_type="property" entity_id={id} /></div>}
            {modal?.t === 'edit' && <PropertyModal property={p} onClose={() => setModal(null)} />}
            {modal?.t === 'unit' && <UnitModal property_id={id} onClose={() => setModal(null)} />}
            <div className="row no-print" style={{ marginTop: 24 }}>
              <button className="btn sm" onClick={() => run(() => api.properties.save({ id, name: p.name, is_active: p.is_active ? 0 : 1 }), p.is_active ? 'Property inactivated' : 'Property reactivated')}>{p.is_active ? 'Inactivate property' : 'Reactivate property'}</button>
              <button className="btn sm danger" onClick={async () => { if (await confirm(`Delete ${p.name}? This cannot be undone.`, { danger: true, ok: 'Delete' })) { const ok = await run(() => api.properties.remove(id), 'Property deleted'); if (ok) nav('/rentals/properties'); } }}>Delete property</button>
            </div>
          </>
        );
      }}
    </Async>
  );
}

function UnitsTable({ units }: { units: any[] }) {
  const ra = useRowActions();
  const nav = useNavigate();
  const { open } = useSession();
  return (
    <Card title="Units" tight>
      <DataTable rowMenu={(u: any) => [!u.lease_id && { label: 'New lease', onClick: () => ra.open('lease', { unit_id: u.id, property_id: u.property_id }) }, !u.lease_id && { label: u.is_listed ? 'View listing' : 'List unit', to: `/leasing/listings/${u.id}${u.is_listed ? '' : '?view=Unlisted&edit=listing'}` }, u.lease_id && { label: 'Open lease', to: `/leases/${u.lease_id}` }, { label: 'New work order', onClick: () => ra.open('workOrder', { defaults: { property_id: u.property_id, unit_id: u.id } }) }]} rows={units} search={units.length > 8} onRowClick={(u) => nav(`/rentals/units/${u.id}`)} columns={[
        { key: 'unit_number', label: 'Unit', render: (u) => <b>{u.unit_number}</b> },
        { key: 'beds', label: 'Bed/Bath', value: (u) => `${u.beds ?? '—'} / ${u.baths ?? '—'}` },
        { key: 'sqft', label: 'Sq ft', type: 'number' },
        { key: 'status', label: 'Status', render: (u) => <><StatusBadge status={u.status} /> {u.is_listed ? <Badge tone="brand">Listed</Badge> : null}</> },
        { key: 'occupants', label: 'Tenants', value: (u) => u.occupants.map((o: any) => o.name).join(', ') },
        { key: 'rent', label: 'Rent', type: 'money', value: (u) => u.lease?.rent_cents ?? null },
        { key: 'market_rent_cents', label: 'Market rent', type: 'money' },
        { key: 'end', label: 'Lease ends', type: 'date', value: (u) => u.lease?.end_date ?? null },
        { key: 'balance_cents', label: 'Balance', type: 'money', render: (u) => <Money cents={u.balance_cents} tone /> },
        { key: 'act', label: '', sortable: false, render: (u) => u.status === 'Vacant' ? <button className="btn sm" onClick={(e) => { e.stopPropagation(); open('lease', { unit_id: u.id, property_id: u.property_id }); }}>Add lease</button> : u.lease ? <button className="btn sm" onClick={(e) => { e.stopPropagation(); open('payment', { lease_id: u.lease.id }); }}>Receive payment</button> : null },
      ]} />
    </Card>
  );
}

function PropertyOwners({ propertyId, owners }: { propertyId: number; owners: any[] }) {
  const [rows, setRows] = useState(owners.map((o) => ({ owner_id: o.id, ownership_pct: o.ownership_pct })));
  const { run, busy } = useAction();
  const total = rows.reduce((s, r) => s + Number(r.ownership_pct || 0), 0);
  return (
    <Card title="Rental owners" actions={<button className="btn primary sm" disabled={busy} onClick={() => run(() => api.properties.setOwners({ property_id: propertyId, owners: rows.filter((r) => r.owner_id) as any }), 'Owners updated')}>Save owners</button>}>
      {rows.map((r, i) => (
        <div className="row" key={i} style={{ marginBottom: 8 }}>
          <div style={{ flex: 1 }}><EntitySelect source="owner" value={r.owner_id} onChange={(x) => setRows(rows.map((q, j) => (j === i ? { ...q, owner_id: x as number } : q)))} /></div>
          <input type="number" style={{ width: 100 }} value={r.ownership_pct} onChange={(e) => setRows(rows.map((q, j) => (j === i ? { ...q, ownership_pct: Number(e.target.value) } : q)))} /> %
          <button className="icon-btn" onClick={() => setRows(rows.filter((_, j) => j !== i))}><Icon name="trash" size={16} /></button>
        </div>
      ))}
      <div className="row"><button className="btn sm" onClick={() => setRows([...rows, { owner_id: null as any, ownership_pct: rows.length ? 0 : 100 }])}><Icon name="plus" size={14} /> Add owner</button><div className="spacer" /><span className={Math.abs(total - 100) > 0.01 && rows.length ? 'danger-text' : 'muted'}>Total {total}%</span></div>
    </Card>
  );
}

function PropertyTasks({ propertyId }: { propertyId: number }) {
  const t = useData(() => api.tasks.list({ property_id: propertyId }), [propertyId]);
  const w = useData(() => api.workOrders.list({ property_id: propertyId }), [propertyId]);
  const nav = useNavigate();
  return (
    <div className="grid g2">
      <Card title="Tasks" tight><Async state={t}>{(rows) => <DataTable search={false} rows={rows} onRowClick={(r) => nav(`/tasks/${r.id}`)} columns={[{ key: 'subject', label: 'Subject' }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> }, { key: 'due_date', label: 'Due', type: 'date' }]} />}</Async></Card>
      <Card title="Work orders" tight><Async state={w}>{(rows) => <DataTable search={false} rows={rows} onRowClick={(r) => nav(`/maintenance/work-orders/${r.id}`)} columns={[{ key: 'title', label: 'Title' }, { key: 'vendor_name', label: 'Vendor' }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> }, { key: 'amount_cents', label: 'Amount', type: 'money' }]} />}</Async></Card>
    </div>
  );
}

export function UnitDetail() {
  const id = Number(useParams().id);
  const state = useData(() => api.units.get(id), [id]);
  const [modal, setModal] = useState(false);
  const { open } = useSession();
  const nav = useNavigate();
  const { run } = useAction();
  const confirm = useConfirm();
  return (
    <Async state={state}>
      {(d) => (
        <>
          <PageHeader title={`${d.property.name} - ${d.unit.unit_number}`} crumbs={[{ label: 'Properties', to: '/rentals/properties' }, { label: d.property.name, to: d.property.category === 'Association' ? `/associations/${d.property.id}` : `/rentals/properties/${d.property.id}` }, { label: d.unit.unit_number }]}
            sub={<>{d.currentLease ? <StatusBadge status="Occupied" /> : <StatusBadge status="Vacant" />} {d.listing?.is_published ? <Badge tone="brand">Listed</Badge> : null}</>}
            actions={<>
              {!d.currentLease && d.property.category !== 'Association' && <button className="btn primary" onClick={() => open('lease', { unit_id: id, property_id: d.property.id })}>Add lease</button>}
              {!d.currentLease && d.property.category !== 'Association' && <Link className="btn" to={`/leasing/listings/${id}${d.listing?.is_published ? '' : '?view=Unlisted&edit=listing'}`}>{d.listing?.is_published ? 'Edit listing' : 'List unit'}</Link>}
              <button className="btn" onClick={() => open('workOrder', { defaults: { property_id: d.property.id, unit_id: id } })}>Work order</button>
              <button className="btn" onClick={() => setModal(true)}><Icon name="edit" size={16} /> Edit</button>
            </>} />
          <div className="grid g-side">
            <div className="stack">
              {d.currentLease && (
                <Card title="Current lease" actions={<Link className="btn sm" to={`/leases/${d.currentLease.id}`}>Open lease</Link>}>
                  <KV items={[['Tenants', d.currentLease.tenants.map((t: any) => <div key={t.id}><Link to={`/rentals/tenants/${t.id}`}>{t.name}</Link></div>)], ['Term', `${fmtDate(d.currentLease.start_date)} – ${d.currentLease.end_date ? fmtDate(d.currentLease.end_date) : 'Month-to-month'}`], ['Rent', <Money cents={d.currentLease.rent_cents} />], ['Balance', <Money cents={d.currentLease.balance_cents} tone />]]} />
                </Card>
              )}
              <Card title="Lease history" tight>
                <DataTable search={false} rows={d.leases} onRowClick={(l) => nav(`/leases/${l.id}`)} empty={<Empty icon="key" title="No leases for this unit" />} columns={[
                  { key: 'tenants', label: 'Tenants', value: (l) => l.tenants.map((t: any) => t.name).join(', ') },
                  { key: 'status', label: 'Status', render: (l) => <StatusBadge status={l.status} /> },
                  { key: 'start_date', label: 'Start', type: 'date' }, { key: 'end_date', label: 'End', type: 'date' },
                  { key: 'rent_cents', label: 'Rent', type: 'money' }, { key: 'balance_cents', label: 'Balance', type: 'money' },
                ]} />
              </Card>
              <Card title="Work orders" tight>
                <DataTable search={false} rows={d.workOrders} onRowClick={(w) => nav(`/maintenance/work-orders/${w.id}`)} empty={<Empty icon="wrench" title="No work orders" />} columns={[{ key: 'title', label: 'Title' }, { key: 'vendor_name', label: 'Vendor' }, { key: 'status', label: 'Status', render: (w) => <StatusBadge status={w.status} /> }, { key: 'created_at', label: 'Created', type: 'date' }]} />
              </Card>
            </div>
            <div className="stack">
              <Card title="Unit details">
                <KV items={[['Bedrooms', d.unit.beds], ['Bathrooms', d.unit.baths], ['Square feet', d.unit.sqft?.toLocaleString()], ['Market rent', <Money cents={d.unit.market_rent_cents} />], ['Address', d.unit.address1], ['Features', d.unit.features], ['Description', d.unit.description]]} />
              </Card>
              <FilesPanel entity_type="unit" entity_id={id} />
              <NotesPanel entity_type="unit" entity_id={id} />
              <button className="btn sm danger" onClick={async () => { if (await confirm('Delete this unit?', { danger: true, ok: 'Delete' })) { if (await run(() => api.units.remove(id), 'Unit deleted')) nav(-1); } }}>Delete unit</button>
            </div>
          </div>
          {modal && <UnitModal unit={d.unit} onClose={() => setModal(false)} />}
        </>
      )}
    </Async>
  );
}

export function RentRoll() {
  const [pid, setPid] = useState<number | null>(null);
  return (
    <>
      <PageHeader title="Rent roll" sub="Units, tenants, rent and balances" actions={<Link className="btn" to={`/reports/rent_roll${pid ? `?property_id=${pid}` : ''}`}><Icon name="print" size={16} /> Printable report</Link>} />
      <Card tight><ReportTable id="rent_roll" params={{ property_id: pid }} toolbar={<div style={{ width: 260 }}><EntitySelect source="rentalProperty" value={pid} onChange={setPid} placeholder="All properties" /></div>} /></Card>
    </>
  );
}

export function Outstanding() {
  const [pid, setPid] = useState<number | null>(null);
  const { open } = useSession();
  return (
    <>
      <PageHeader title="Outstanding balances" sub="Resident balances aged by due date" actions={<><button className="btn" onClick={() => open('payment')}>Receive payment</button><Link className="btn" to="/communication/email?compose=1&template=Past due balance">Email delinquent tenants</Link></>} />
      <Card tight><ReportTable id="aged_receivables" params={{ property_id: pid }} toolbar={<div style={{ width: 260 }}><EntitySelect source="rentalProperty" value={pid} onChange={setPid} placeholder="All properties" /></div>} /></Card>
    </>
  );
}

export function TenantsList() {
  const ra = useRowActions();
  const [status, setStatus] = useState<'Current' | 'Future' | 'Past' | 'All'>('Current');
  const state = useData(() => api.tenants.list({ status }), [status]);
  const nav = useNavigate();
  return (
    <>
      <PageHeader title="Tenants" sub="Residents on rental leases" />
      <Card tight>
        <Async state={state}>
          {(rows) => (
            <DataTable rowMenu={(r: any) => [r.lease_id && { label: 'Open lease', to: `/leases/${r.lease_id}` }, r.lease_id && r.lease_status !== 'Past' && { label: 'Receive payment', onClick: () => ra.open('payment', { lease_id: r.lease_id }) }, r.lease_id && { label: 'Tenant statement', to: `/reports/tenant_ledger?lease_id=${r.lease_id}` }, { label: 'New task', onClick: () => ra.open('task', { defaults: { task_type: 'Resident request', requested_by_contact_id: r.id, property_id: r.property_id, unit_id: r.unit_id } }) }]} exportName="tenants" rows={rows} rowKey="lease_tenant_key" onRowClick={(r) => nav(`/rentals/tenants/${r.id}`)} toolbar={<Pills options={['Current', 'Future', 'Past', 'All']} value={status} onChange={(v) => setStatus(v as any)} />}
              columns={[
                { key: 'name', label: 'Name', render: (r) => <b>{r.name}</b> },
                { key: 'unit', label: 'Unit', value: (r) => `${r.property_name} - ${r.unit_number}` },
                { key: 'email', label: 'Email' }, { key: 'phone', label: 'Phone' },
                { key: 'lease_status', label: 'Lease', render: (r) => <StatusBadge status={r.lease_status} /> },
                { key: 'end_date', label: 'Lease ends', type: 'date' },
                { key: 'balance_cents', label: 'Balance', type: 'money', render: (r) => <Money cents={r.balance_cents} tone /> },
              ]} />
          )}
        </Async>
      </Card>
    </>
  );
}

export function TenantDetail() {
  const id = Number(useParams().id);
  const state = useData(() => api.tenants.get(id), [id]);
  const [edit, setEdit] = useState(false);
  const nav = useNavigate();
  const { open } = useSession();
  return (
    <Async state={state}>
      {(d) => {
        const c = d.contact;
        const active = d.leases.find((l: any) => l.status === 'Active');
        return (
          <>
            <PageHeader title={c.name} crumbs={[{ label: 'Tenants', to: '/rentals/tenants' }, { label: c.name }]} sub={<>{c.kind}{active ? <> · <Link to={`/leases/${active.id}`}>{active.property_name} - {active.unit_number}</Link></> : null}</>}
              actions={<>
                {active && <button className="btn primary" onClick={() => open('payment', { lease_id: active.id })}>Receive payment</button>}
                <Link className="btn" to={`/communication/email?compose=1&contact=${id}`}><Icon name="mail" size={16} /> Email</Link>
                <button className="btn" onClick={() => open('task', { defaults: { task_type: 'Resident request', requested_by_contact_id: id, property_id: active?.property_id, unit_id: active?.unit_id } })}>New request</button>
                <button className="btn" onClick={() => setEdit(true)}><Icon name="edit" size={16} /> Edit</button>
              </>} />
            <div className="grid g-side">
              <div className="stack">
                <Card title="Leases" tight>
                  <DataTable search={false} rows={d.leases} onRowClick={(l) => nav(`/leases/${l.id}`)} columns={[
                    { key: 'unit', label: 'Unit', value: (l) => `${l.property_name} - ${l.unit_number}` }, { key: 'status', label: 'Status', render: (l) => <StatusBadge status={l.status} /> },
                    { key: 'start_date', label: 'Start', type: 'date' }, { key: 'end_date', label: 'End', type: 'date' }, { key: 'rent_cents', label: 'Rent', type: 'money' }, { key: 'balance_cents', label: 'Balance', type: 'money' },
                  ]} />
                </Card>
                <Card title="Communication history" tight>
                  <DataTable search={false} rows={d.messages} empty={<Empty icon="mail" title="No messages" />} columns={[{ key: 'sent_at', label: 'Date', type: 'date' }, { key: 'channel', label: 'Type' }, { key: 'subject', label: 'Subject', value: (m) => m.subject || m.body?.slice(0, 60) }, { key: 'status', label: 'Status', render: (m) => <StatusBadge status={m.status} /> }]} />
                </Card>
                <Card title="Requests" tight>
                  <DataTable search={false} rows={d.tasks} onRowClick={(t) => nav(`/tasks/${t.id}`)} empty={<Empty icon="check" title="No requests" />} columns={[{ key: 'subject', label: 'Subject' }, { key: 'status', label: 'Status', render: (t) => <StatusBadge status={t.status} /> }, { key: 'created_at', label: 'Created', type: 'date' }]} />
                </Card>
              </div>
              <div className="stack">
                <Card title="Contact information">
                  <KV items={[['Email', c.email ? <a href={`mailto:${c.email}`}>{c.email}</a> : null], ['Phone', c.phone], ['Alt. phone', c.alt_phone], ['Address', [c.address1, c.city, c.state, c.zip].filter(Boolean).join(', ')], ['Date of birth', fmtDate(c.date_of_birth)], ['Emergency contact', [c.emergency_name, c.emergency_phone].filter(Boolean).join(' · ')], ['Vehicles', c.vehicles], ['Pets', c.pets], ['Notes', c.notes]]} />
                </Card>
                <FilesPanel entity_type="tenant" entity_id={id} />
                <NotesPanel entity_type="tenant" entity_id={id} />
              </div>
            </div>
            {edit && <ContactModal contact={c} title="Edit tenant" onClose={() => setEdit(false)} />}
          </>
        );
      }}
    </Async>
  );
}

export function OwnersList() {
  const ra = useRowActions();
  const state = useData(() => api.owners.list({}), []);
  const { open } = useSession();
  const nav = useNavigate();
  return (
    <>
      <PageHeader title="Rental owners" actions={<button className="btn primary" onClick={() => open('owner')}><Icon name="plus" size={16} /> Add owner</button>} />
      <Card tight>
        <Async state={state}>
          {(rows) => <DataTable rowMenu={(r: any) => [{ label: 'Edit owner', onClick: () => ra.open('owner', { owner: r }) }, { label: 'Owner distribution', onClick: () => ra.open('ownerDistribution', { defaults: { owner_id: r.id } }) }, { label: 'Owner contribution', onClick: () => ra.open('ownerContribution', { defaults: { owner_id: r.id } }) }, { label: 'Owner statement', to: `/reports/owner_statement?owner_id=${r.id}` }]} exportName="rental-owners" rows={rows} onRowClick={(r) => nav(`/rentals/owners/${r.id}`)} columns={[{ key: 'name', label: 'Name', render: (r) => <b>{r.name}</b> }, { key: 'email', label: 'Email' }, { key: 'phone', label: 'Phone' }, { key: 'property_names', label: 'Properties' }, { key: 'management_agreement_end', label: 'Agreement ends', type: 'date' }]} />}
        </Async>
      </Card>
    </>
  );
}

export function OwnerDetail() {
  const id = Number(useParams().id);
  const state = useData(() => api.owners.get(id), [id]);
  const [edit, setEdit] = useState(false);
  const { open } = useSession();
  const nav = useNavigate();
  const { run } = useAction();
  const confirm = useConfirm();
  return (
    <Async state={state}>
      {(d) => (
        <>
          <PageHeader title={d.owner.name} crumbs={[{ label: 'Rental owners', to: '/rentals/owners' }, { label: d.owner.name }]}
            actions={<>
              <button className="btn" onClick={() => open('ownerDistribution', { defaults: { owner_id: id, property_id: d.properties[0]?.id } })}>Owner draw</button>
              <button className="btn" onClick={() => open('ownerContribution', { defaults: { owner_id: id, property_id: d.properties[0]?.id } })}>Contribution</button>
              <Link className="btn" to={`/reports/owner_statement?owner_id=${id}`}><Icon name="report" size={16} /> Owner statement</Link>
              <button className="btn" onClick={() => setEdit(true)}><Icon name="edit" size={16} /> Edit</button>
            </>} />
          <div className="grid g-side">
            <div className="stack">
              <Card title="Properties" tight>
                <DataTable search={false} rows={d.properties} onRowClick={(p) => nav(`/rentals/properties/${p.id}`)} columns={[{ key: 'name', label: 'Property' }, { key: 'ownership_pct', label: 'Ownership', type: 'pct' }, { key: 'cash_cents', label: 'Property cash', type: 'money' }]} totals={{ name: 'Total', cash_cents: fmtMoney(sumBy(d.properties, (p: any) => p.cash_cents)) }} />
              </Card>
              <Card title="Contributions & distributions" tight>
                <DataTable search={false} rows={d.transactions} onRowClick={(t) => nav(`/accounting/transactions/${t.id}`)} empty={<Empty icon="dollar" title="No owner transactions yet" />} columns={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'type', label: 'Type' }, { key: 'property_name', label: 'Property' }, { key: 'reference', label: 'Ref' }, { key: 'total_cents', label: 'Amount', type: 'money' }]} />
              </Card>
            </div>
            <div className="stack">
              <Card title="Contact information">
                <KV items={[['Email', d.owner.email], ['Phone', d.owner.phone], ['Address', [d.owner.address1, d.owner.city, d.owner.state, d.owner.zip].filter(Boolean).join(', ')], ['Taxpayer ID', d.owner.tax_id ? `•••••${String(d.owner.tax_id).slice(-4)}` : null], ['Agreement', d.owner.management_agreement_start ? `${fmtDate(d.owner.management_agreement_start)} – ${fmtDate(d.owner.management_agreement_end) || 'ongoing'}` : null], ['Notes', d.owner.notes]]} />
              </Card>
              <FilesPanel entity_type="owner" entity_id={id} />
              <NotesPanel entity_type="owner" entity_id={id} />
              <button className="btn sm danger" onClick={async () => { if (await confirm(`Delete ${d.owner.name}?`, { danger: true, ok: 'Delete' })) { if (await run(() => api.owners.remove(id), 'Owner deleted')) nav('/rentals/owners'); } }}>Delete owner</button>
            </div>
          </div>
          {edit && <OwnerModal owner={d.owner} onClose={() => setEdit(false)} />}
        </>
      )}
    </Async>
  );
}

export { fullName };
