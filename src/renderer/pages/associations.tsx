import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useRowActions } from '../components/row-actions';
import { Async, Card, DataTable, Empty, KV, Money, PageHeader, Pills, Stat, StatusBadge, Tabs, useAction, useData } from '../components/ui';
import { EntitySelect, FormModal } from '../components/forms';
import { PropertyModal, UnitModal } from '../components/modals';
import { FilesPanel, NotesPanel } from '../components/panels';
import { useSession } from '../session';
import { fmtDate, fmtMoney, today } from '../../core/util';
import { Icon } from '../components/Icon';
import { LedgerCard } from './leases';
import { ReportTable } from './reports';

export function AssociationsList() {
  const state = useData(() => api.properties.list({ category: 'Association' }), []);
  const [add, setAdd] = useState(false);
  const nav = useNavigate();
  return (
    <>
      <PageHeader title="Associations" sub="Homeowner and condominium associations" actions={<button className="btn primary" onClick={() => setAdd(true)}><Icon name="plus" size={16} /> Add association</button>} />
      <Card tight>
        <Async state={state}>
          {(rows) => <DataTable rows={rows} onRowClick={(r) => nav(`/associations/${r.id}`)} empty={<Empty icon="community" title="No associations yet" />} columns={[
            { key: 'name', label: 'Association', render: (r) => <><b>{r.name}</b><div className="small muted">{[r.address1, r.city, r.state].filter(Boolean).join(', ')}</div></> },
            { key: 'unit_count', label: 'Units', type: 'number' }, { key: 'occupied_count', label: 'Owned units', type: 'number' },
            { key: 'dues_cents', label: 'Monthly dues', type: 'money' }, { key: 'reserve_cents', label: 'Reserve', type: 'money' }, { key: 'cash_cents', label: 'Cash', type: 'money' },
          ]} />}
        </Async>
      </Card>
      {add && <PropertyModal category="Association" onClose={() => setAdd(false)} />}
    </>
  );
}

export function AssociationDetail() {
  const id = Number(useParams().id);
  const state = useData(() => api.properties.get(id), [id]);
  const board = useData(() => api.associationOwners.boardMembers(id), [id]);
  const [tab, setTab] = useState('Summary');
  const [modal, setModal] = useState<any>(null);
  const nav = useNavigate();
  const { open } = useSession();
  return (
    <Async state={state}>
      {(d) => (
        <>
          <PageHeader title={d.property.name} crumbs={[{ label: 'Associations', to: '/associations' }, { label: d.property.name }]} sub={[d.property.address1, d.property.city, d.property.state].filter(Boolean).join(', ')}
            actions={<>
              <button className="btn" onClick={() => setModal({ t: 'unit' })}><Icon name="plus" size={16} /> Add unit</button>
              <button className="btn" onClick={() => setModal({ t: 'oa' })}>Add ownership account</button>
              <button className="btn" onClick={() => open('bill', { defaults: { property_id: id } })}>Enter bill</button>
              <button className="btn" onClick={() => setModal({ t: 'edit' })}><Icon name="edit" size={16} /> Edit</button>
            </>} />
          <div className="grid g4" style={{ marginBottom: 16 }}>
            <Stat label="Operating cash" value={fmtMoney(d.financials.cash_cents)} />
            <Stat label="Reserve" value={fmtMoney(d.financials.reserve_cents)} />
            <Stat label="Owner balances due" value={fmtMoney(d.financials.outstanding_cents)} tone={d.financials.outstanding_cents ? 'danger' : undefined} />
            <Stat label="Monthly dues" value={fmtMoney(d.property.dues_cents)} hint={`${d.units.length} units`} />
          </div>
          <Tabs tabs={['Summary', 'Units & owners', 'Violations', 'Files & notes']} value={tab} onChange={setTab} />
          {tab === 'Summary' && (
            <div className="grid g2">
              <Card title="Board members" tight>
                {board.data?.length === 0 ? <Empty icon="users" title="No board members" >Mark owners as board members from their ownership account.</Empty> : <DataTable search={false} rows={board.data || []} columns={[{ key: 'name', label: 'Name' }, { key: 'board_position', label: 'Position' }, { key: 'unit_number', label: 'Unit' }, { key: 'email', label: 'Email' }]} />}
              </Card>
              <Card title="Association details"><KV items={[['Type', d.property.subtype], ['Fiscal year end', d.property.fiscal_year_end], ['Manager', d.manager?.name ?? null], ['Description', d.property.description]]} />
                <div className="row" style={{ marginTop: 12 }}><Link className="btn sm" to={`/reports/income_statement?property_id=${id}`}>Income statement</Link><Link className="btn sm" to={`/reports/balance_sheet?property_id=${id}`}>Balance sheet</Link><Link className="btn sm" to={`/reports/association_balances?property_id=${id}`}>Owner balances</Link></div>
              </Card>
            </div>
          )}
          {tab === 'Units & owners' && (
            <Card tight>
              <DataTable rows={d.units} onRowClick={(u) => (u.ownership_account_id ? nav(`/associations/accounts/${u.ownership_account_id}`) : setModal({ t: 'oa', unit_id: u.id }))} columns={[
                { key: 'unit_number', label: 'Unit', render: (u) => <b>{u.unit_number}</b> },
                { key: 'occupants', label: 'Owners', value: (u) => u.occupants.map((o: any) => o.name).join(', ') || '—' },
                { key: 'status', label: 'Status', value: (u) => (u.ownership_account_id ? 'Owned' : 'No owner'), render: (u) => <StatusBadge status={u.ownership_account_id ? 'Active' : 'Vacant'} /> },
                { key: 'sqft', label: 'Sq ft', type: 'number' },
                { key: 'balance_cents', label: 'Balance', type: 'money', render: (u) => <Money cents={u.balance_cents} tone /> },
              ]} />
            </Card>
          )}
          {tab === 'Violations' && <ViolationsTable propertyId={id} />}
          {tab === 'Files & notes' && <div className="grid g2"><FilesPanel entity_type="property" entity_id={id} /><NotesPanel entity_type="property" entity_id={id} /></div>}
          {modal?.t === 'edit' && <PropertyModal property={d.property} onClose={() => setModal(null)} />}
          {modal?.t === 'unit' && <UnitModal property_id={id} onClose={() => setModal(null)} />}
          {modal?.t === 'oa' && <OwnershipAccountModal propertyId={id} unitId={modal.unit_id} dues={d.property.dues_cents} onClose={() => setModal(null)} />}
        </>
      )}
    </Async>
  );
}

function OwnershipAccountModal({ propertyId, unitId, dues, onClose }: { propertyId: number; unitId?: number; dues?: number; onClose: () => void }) {
  const nav = useNavigate();
  return (
    <FormModal title="New ownership account" onClose={onClose} initial={{ unit_id: unitId, property_id: propertyId, dues_cents: dues, date_of_purchase: today(), dues_start: today().slice(0, 8) + '01', is_occupied_by_owner: 1 }}
      fields={[
        { name: 'unit_id', label: 'Unit', type: 'unit', propertyField: 'property_id', required: true },
        { name: 'date_of_purchase', label: 'Date of purchase', type: 'date' },
        { name: 'dues_cents', label: 'Monthly dues', type: 'money' },
        { name: 'dues_start', label: 'Dues start', type: 'date' },
        { name: 'owner_id', label: 'Existing owner', type: 'contact', placeholder: 'Or enter a new owner' },
        { name: 'is_occupied_by_owner', label: 'Occupancy', type: 'checkbox', help: 'Owner occupies the unit' },
        { name: 'first_name', label: 'Owner first name', show: (v) => !v.owner_id },
        { name: 'last_name', label: 'Owner last name', show: (v) => !v.owner_id },
        { name: 'email', label: 'Email', type: 'email', show: (v) => !v.owner_id },
        { name: 'phone', label: 'Phone', show: (v) => !v.owner_id },
      ]}
      onSubmit={async (v) => {
        const id = await api.ownershipAccounts.create({ unit_id: v.unit_id, date_of_purchase: v.date_of_purchase, dues_cents: v.dues_cents, dues_start: v.dues_start, is_occupied_by_owner: !!v.is_occupied_by_owner, owner_ids: v.owner_id ? [v.owner_id] : [], new_owners: v.owner_id ? [] : [{ first_name: v.first_name, last_name: v.last_name, email: v.email, phone: v.phone }] });
        nav(`/associations/accounts/${id}`);
      }} />
  );
}

export function OwnershipAccounts() {
  const ra = useRowActions();
  const [status, setStatus] = useState('Active');
  const state = useData(() => api.ownershipAccounts.list({ status }), [status]);
  const nav = useNavigate();
  return (
    <>
      <PageHeader title="Ownership accounts" />
      <Card tight>
        <Async state={state}>
          {(rows) => <DataTable rowMenu={(r: any) => [{ label: 'Receive payment', onClick: () => ra.open('payment', { ownership_account_id: r.id }) }, { label: 'Post charge', onClick: () => ra.open('charge', { ownership_account_id: r.id }) }, { label: 'Issue credit', onClick: () => ra.open('credit', { ownership_account_id: r.id }) }]} exportName="ownership-accounts" rows={rows} onRowClick={(r) => nav(`/associations/accounts/${r.id}`)} toolbar={<Pills options={['Active', 'Past', 'All']} value={status} onChange={setStatus} />} columns={[
            { key: 'unit', label: 'Unit', value: (r) => `${r.property_name} - ${r.unit_number}` }, { key: 'owner_names', label: 'Owners' },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> }, { key: 'date_of_purchase', label: 'Purchased', type: 'date' },
            { key: 'dues_cents', label: 'Dues', type: 'money' }, { key: 'balance_cents', label: 'Balance', type: 'money', render: (r) => <Money cents={r.balance_cents} tone /> },
          ]} />}
        </Async>
      </Card>
    </>
  );
}

export function OwnershipAccountDetail() {
  const id = Number(useParams().id);
  const state = useData(() => api.ownershipAccounts.get(id), [id]);
  const [modal, setModal] = useState<string | null>(null);
  const { open } = useSession();
  const { run } = useAction();
  return (
    <Async state={state}>
      {(d) => (
        <>
          <PageHeader title={d.label} crumbs={[{ label: 'Associations', to: '/associations' }, { label: d.property.name, to: `/associations/${d.property.id}` }, { label: d.unit.unit_number }]} sub={<><StatusBadge status={d.account.status} /> Purchased {fmtDate(d.account.date_of_purchase)}{d.account.date_of_sale ? ` · Sold ${fmtDate(d.account.date_of_sale)}` : ''}</>}
            actions={<>
              <button className="btn primary" onClick={() => open('payment', { ownership_account_id: id })}>Receive payment</button>
              <button className="btn" onClick={() => open('charge', { ownership_account_id: id })}>Post charge</button>
              <button className="btn" onClick={() => open('credit', { ownership_account_id: id })}>Issue credit</button>
              <button className="btn" onClick={() => setModal('edit')}>Edit dues</button>
              {d.account.status === 'Active' && <button className="btn" onClick={() => setModal('sale')}>Record sale</button>}
            </>} />
          <div className="grid g4" style={{ marginBottom: 16 }}>
            <Stat label="Balance" value={fmtMoney(d.balance_cents)} tone={d.balance_cents > 0 ? 'danger' : undefined} />
            <Stat label="Monthly dues" value={fmtMoney(d.account.dues_cents)} />
            <Stat label="Over 30 days" value={fmtMoney(d.aging.d30 + d.aging.d60 + d.aging.d90)} />
            <Stat label="Open violations" value={d.violations.filter((v: any) => v.status === 'Open').length} />
          </div>
          <div className="grid g-side">
            <div className="stack">
              <LedgerCard ledger={d.ledger} />
            </div>
            <div className="stack">
              <Card title="Owners" tight>
                <ul className="list">
                  {d.owners.map((o: any) => (
                    <li key={o.id}><div className="grow"><div className="title">{o.name}</div><div className="meta">{[o.email, o.phone].filter(Boolean).join(' · ')}</div></div>
                      <select value={o.is_board_member ? o.board_position || 'Member' : ''} onChange={(e) => run(() => api.ownershipAccounts.setBoardMember({ ownership_account_id: id, contact_id: o.id, is_board_member: !!e.target.value, board_position: e.target.value || undefined }), 'Board membership updated')}>
                        <option value="">Not on board</option>{['President', 'Vice President', 'Treasurer', 'Secretary', 'Member'].map((p) => <option key={p}>{p}</option>)}
                      </select>
                    </li>
                  ))}
                </ul>
              </Card>
              <Card title="Violations" tight>
                {d.violations.length === 0 ? <Empty icon="alert" title="No violations" /> : <DataTable search={false} rows={d.violations} columns={[{ key: 'title', label: 'Title' }, { key: 'status', label: 'Status', render: (v) => <StatusBadge status={v.status} /> }, { key: 'reported_date', label: 'Reported', type: 'date' }]} />}
              </Card>
              <NotesPanel entity_type="ownership_account" entity_id={id} />
            </div>
          </div>
          {modal === 'edit' && <FormModal title="Edit ownership account" onClose={() => setModal(null)} initial={d.account} fields={[{ name: 'dues_cents', label: 'Monthly dues', type: 'money', help: 'Updates the recurring dues charge' }, { name: 'date_of_purchase', label: 'Date of purchase', type: 'date' }, { name: 'is_occupied_by_owner', label: 'Occupancy', type: 'checkbox', help: 'Owner occupied' }]} onSubmit={(v) => api.ownershipAccounts.update({ ...v, id })} />}
          {modal === 'sale' && <FormModal title="Record sale" onClose={() => setModal(null)} initial={{ date_of_sale: today() }} intro={<div className="alert info">Dues stop after the sale date. Create a new ownership account for the buyer afterwards.</div>} fields={[{ name: 'date_of_sale', label: 'Date of sale', type: 'date', required: true }]} onSubmit={(v) => api.ownershipAccounts.recordSale({ id, ...v })} />}
        </>
      )}
    </Async>
  );
}

export function AssociationOwners() {
  const ra = useRowActions();
  const state = useData(() => api.associationOwners.list({}), []);
  const nav = useNavigate();
  return (
    <>
      <PageHeader title="Association owners" />
      <Card tight>
        <Async state={state}>
          {(rows) => <DataTable rowMenu={(r: any) => [{ label: 'Receive payment', onClick: () => ra.open('payment', { ownership_account_id: r.ownership_account_id }) }, { label: 'Post charge', onClick: () => ra.open('charge', { ownership_account_id: r.ownership_account_id }) }]} exportName="association-owners" rows={rows} rowKey="ownership_account_id" onRowClick={(r) => nav(`/associations/accounts/${r.ownership_account_id}`)} columns={[
            { key: 'name', label: 'Name', render: (r) => <b>{r.name}</b> }, { key: 'unit', label: 'Unit', value: (r) => `${r.property_name} - ${r.unit_number}` },
            { key: 'email', label: 'Email' }, { key: 'phone', label: 'Phone' }, { key: 'board_position', label: 'Board', value: (r) => (r.is_board_member ? r.board_position || 'Member' : '') },
            { key: 'account_status', label: 'Status', render: (r) => <StatusBadge status={r.account_status} /> }, { key: 'balance_cents', label: 'Balance', type: 'money' },
          ]} />}
        </Async>
      </Card>
    </>
  );
}

export function AssocOutstanding() {
  const [pid, setPid] = useState<number | null>(null);
  return (
    <>
      <PageHeader title="Association outstanding balances" />
      <Card tight><ReportTable id="association_balances" params={{ property_id: pid }} toolbar={<div style={{ width: 260 }}><EntitySelect source="association" value={pid} onChange={setPid} placeholder="All associations" /></div>} /></Card>
    </>
  );
}

const VIOLATION_STATUSES = ['Open', 'In progress', 'Resolved', 'Closed'];
const ARCH_STATUSES = ['Pending review', 'Approved', 'Denied', 'Closed'];

export function Violations({ kind }: { kind: 'Violation' | 'Architectural request' }) {
  const [add, setAdd] = useState(false);
  return (
    <>
      <PageHeader title={kind === 'Violation' ? 'Violations' : 'Architectural requests'} sub={kind === 'Violation' ? 'CC&R violations and notices' : 'Owner requests to modify their property'} actions={<button className="btn primary" onClick={() => setAdd(true)}><Icon name="plus" size={16} /> New {kind === 'Violation' ? 'violation' : 'request'}</button>} />
      <ViolationsTable kind={kind} />
      {add && <ViolationModal kind={kind} onClose={() => setAdd(false)} />}
    </>
  );
}

function ViolationsTable({ kind, propertyId }: { kind?: string; propertyId?: number }) {
  const ra = useRowActions();
  const [status, setStatus] = useState('All');
  const state = useData(() => api.violations.list({ kind, status, property_id: propertyId }), [kind, status, propertyId]);
  const [edit, setEdit] = useState<any>(null);
  return (
    <Card tight>
      <Async state={state}>
        {(rows) => <DataTable rowMenu={(r: any) => [{ label: 'Delete', danger: true, onClick: () => ra.ask(`Delete "${r.title}"?`, () => api.violations.remove(r.id), 'Deleted') }]} openLabel="Edit" exportName="violations" rows={rows} onRowClick={setEdit} toolbar={<Pills options={['All', ...(kind === 'Architectural request' ? ARCH_STATUSES : VIOLATION_STATUSES)]} value={status} onChange={setStatus} />} empty={<Empty icon="alert" title="Nothing recorded" />} columns={[
          { key: 'title', label: 'Title', render: (r) => <><b>{r.title}</b><div className="small muted">{r.category}</div></> },
          ...(kind ? [] : [{ key: 'kind', label: 'Type' }]),
          { key: 'unit', label: 'Unit', value: (r: any) => `${r.property_name}${r.unit_number ? ' - ' + r.unit_number : ''}` },
          { key: 'owner_names', label: 'Owner' }, { key: 'stage', label: 'Stage' },
          { key: 'status', label: 'Status', render: (r: any) => <StatusBadge status={r.status} /> },
          { key: 'reported_date', label: 'Reported', type: 'date' as const }, { key: 'due_date', label: 'Due', type: 'date' as const },
        ]} />}
      </Async>
      {edit && <ViolationModal kind={edit.kind} item={edit} onClose={() => setEdit(null)} />}
    </Card>
  );
}

function ViolationModal({ kind, item, onClose }: { kind: string; item?: any; onClose: () => void }) {
  const isV = kind === 'Violation';
  return (
    <FormModal title={item ? `Edit ${kind.toLowerCase()}` : `New ${kind.toLowerCase()}`} size="lg" onClose={onClose} initial={item ?? { kind, status: isV ? 'Open' : 'Pending review', reported_date: today(), stage: isV ? 'First notice' : undefined }}
      fields={[
        { name: 'property_id', label: 'Association', type: 'association', required: true },
        { name: 'unit_id', label: 'Unit', type: 'unit', propertyField: 'property_id' },
        { name: 'title', label: 'Title', required: true, span: 2 },
        { name: 'category', label: 'Category', type: 'select', options: isV ? ['Landscaping', 'Trash', 'Parking', 'Noise', 'Pets', 'Exterior maintenance', 'Signage', 'Other'] : ['Exterior', 'Landscaping', 'Fence', 'Solar', 'Paint', 'Addition', 'Other'] },
        { name: 'status', label: 'Status', type: 'select', options: isV ? VIOLATION_STATUSES : ARCH_STATUSES, required: true },
        { name: 'stage', label: 'Stage', type: 'select', options: ['First notice', 'Second notice', 'Final notice', 'Hearing', 'Fined'], show: () => isV },
        { name: 'reported_date', label: isV ? 'Reported' : 'Submitted', type: 'date' },
        { name: 'due_date', label: isV ? 'Cure by' : 'Decision due', type: 'date' },
        { name: 'resolved_date', label: 'Resolved', type: 'date' },
        { name: 'fine_cents', label: 'Fine', type: 'money', show: () => isV },
        { name: 'charge_fine', label: 'Charge fine', type: 'checkbox', help: "Post the fine to the owner's ledger now", show: () => isV && !item },
        { name: 'description', label: 'Description', type: 'textarea' },
      ]}
      onSubmit={(v) => api.violations.save({ ...v, kind })} />
  );
}
