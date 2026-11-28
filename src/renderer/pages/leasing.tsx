import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { Async, Badge, Card, DataTable, Empty, KV, Money, PageHeader, Pills, StatusBadge, useAction, useData } from '../components/ui';
import { FormModal } from '../components/forms';
import { ApplicantModal, LeaseModal } from '../components/modals';
import { FilesPanel } from '../components/panels';
import { useSession } from '../session';
import { fmtDate, fmtMoney, today, addDays } from '../../core/util';
import { Icon } from '../components/Icon';

export function Listings() {
  const state = useData(() => api.listings.list({}), []);
  const [sp] = useSearchParams();
  const [edit, setEdit] = useState<any>(null);
  const { run } = useAction();
  const { open } = useSession();
  useEffect(() => {
    const u = Number(sp.get('unit'));
    if (u && state.data) { const row = state.data.find((r: any) => r.unit_id === u); if (row) setEdit(row); }
  }, [sp, state.data]);
  return (
    <>
      <PageHeader title="Listings" sub="Vacant and soon-to-be-vacant units" />
      <Card tight>
        <Async state={state}>
          {(rows) => (
            <DataTable exportName="listings" rows={rows} rowKey="unit_id" columns={[
              { key: 'unit', label: 'Unit', value: (r) => `${r.property_name} - ${r.unit_number}`, render: (r) => <><Link to={`/rentals/units/${r.unit_id}`}><b>{r.property_name} - {r.unit_number}</b></Link><div className="small muted">{[r.address1, r.city].filter(Boolean).join(', ')}</div></> },
              { key: 'beds', label: 'Bed/Bath', value: (r) => `${r.beds ?? '—'} / ${r.baths ?? '—'}` },
              { key: 'rent', label: 'Rent', type: 'money', value: (r) => r.rent_cents ?? r.market_rent_cents },
              { key: 'available_date', label: 'Available', type: 'date' },
              { key: 'days_vacant', label: 'Days vacant', type: 'number' },
              { key: 'is_listed', label: 'Status', value: (r) => (r.is_listed ? 'Listed' : 'Not listed'), render: (r) => (r.is_listed ? <Badge tone="brand">Listed {fmtDate(r.listed_date)}</Badge> : <Badge tone="warn">Not listed</Badge>) },
              { key: 'open_applications', label: 'Applications', type: 'number' },
              { key: 'x', label: '', sortable: false, render: (r) => <div className="row">
                <button className="btn sm" onClick={() => setEdit(r)}>{r.is_listed ? 'Edit listing' : 'List unit'}</button>
                {r.is_listed && <button className="btn sm" onClick={() => run(() => api.listings.unlist(r.unit_id), 'Unit unlisted')}>Unlist</button>}
                <button className="btn sm" onClick={() => open('applicant', { unit_id: r.unit_id })}>Application</button>
                <button className="btn sm" onClick={() => open('lease', { unit_id: r.unit_id, property_id: r.property_id })}>Lease</button>
              </div> },
            ]} />
          )}
        </Async>
      </Card>
      {edit && (
        <FormModal title={`Listing: ${edit.property_name} - ${edit.unit_number}`} size="lg" onClose={() => setEdit(null)} submitLabel="Publish listing"
          initial={{ unit_id: edit.unit_id, rent_cents: edit.rent_cents ?? edit.market_rent_cents, deposit_cents: edit.deposit_cents ?? edit.market_rent_cents, available_date: edit.available_date ?? today(), title: edit.title ?? `${edit.beds ?? ''} bed${edit.beds === 1 ? '' : 's'} at ${edit.property_name}`, description: edit.description, is_published: 1 }}
          fields={[
            { name: 'title', label: 'Headline', span: 3 },
            { name: 'rent_cents', label: 'Rent', type: 'money', required: true },
            { name: 'deposit_cents', label: 'Deposit', type: 'money' },
            { name: 'available_date', label: 'Available on', type: 'date' },
            { name: 'lease_terms', label: 'Lease terms', placeholder: '12 months' },
            { name: 'pets_allowed', label: 'Pet policy' },
            { name: 'contact_name', label: 'Contact name' },
            { name: 'contact_phone', label: 'Contact phone' },
            { name: 'contact_email', label: 'Contact email' },
            { name: 'description', label: 'Description', type: 'textarea' },
          ]}
          onSubmit={(v) => api.listings.save(v)} />
      )}
    </>
  );
}

export function Applicants() {
  const [status, setStatus] = useState('Active');
  const state = useData(() => api.applicants.list({ status: status === 'Active' ? undefined : status }), [status]);
  const nav = useNavigate();
  const { open } = useSession();
  return (
    <>
      <PageHeader title="Applicants" sub="Rental applications and screening" actions={<button className="btn primary" onClick={() => open('applicant')}><Icon name="plus" size={16} /> New application</button>} />
      <Card tight>
        <Async state={state}>
          {(rows0) => {
            const rows = status === 'Active' ? rows0.filter((r: any) => ['New', 'Undecided', 'Approved'].includes(r.status)) : rows0;
            return (
              <DataTable exportName="applicants" rows={rows} onRowClick={(r) => nav(`/leasing/applicants/${r.id}`)} toolbar={<Pills options={['Active', 'New', 'Undecided', 'Approved', 'Rejected', 'Converted', 'All']} value={status} onChange={setStatus} />}
                columns={[
                  { key: 'name', label: 'Applicant', render: (r) => <b>{r.name}</b> },
                  { key: 'unit', label: 'Unit', value: (r) => (r.property_name ? `${r.property_name} - ${r.unit_number}` : '') },
                  { key: 'application_date', label: 'Applied', type: 'date' },
                  { key: 'desired_move_in', label: 'Move-in', type: 'date' },
                  { key: 'monthly_income_cents', label: 'Income', type: 'money' },
                  { key: 'credit_score', label: 'Credit', type: 'number' },
                  { key: 'screening_status', label: 'Screening' },
                  { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
                ]} />
            );
          }}
        </Async>
      </Card>
    </>
  );
}

export function ApplicantDetail() {
  const id = Number(useParams().id);
  const state = useData(() => api.applicants.get(id), [id]);
  const [modal, setModal] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const { run } = useAction();
  return (
    <Async state={state}>
      {(d) => {
        const a = d.applicant;
        return (
          <>
            <PageHeader title={d.contact.name} crumbs={[{ label: 'Applicants', to: '/leasing/applicants' }, { label: d.contact.name }]} sub={<><StatusBadge status={a.status} /> Applied {fmtDate(a.application_date)}{d.unit ? ` for ${d.unit.property_name} - ${d.unit.unit_number}` : ''}</>}
              actions={<>
                {['New', 'Undecided'].includes(a.status) && <>
                  <button className="btn primary" onClick={() => run(() => api.applicants.decide({ id, status: 'Approved', note }), 'Applicant approved')}>Approve</button>
                  <button className="btn danger" onClick={() => run(() => api.applicants.decide({ id, status: 'Rejected', note }), 'Applicant rejected')}>Reject</button>
                  {a.status === 'New' && <button className="btn" onClick={() => run(() => api.applicants.decide({ id, status: 'Undecided' }), 'Marked undecided')}>Mark undecided</button>}
                </>}
                {a.status === 'Approved' && <button className="btn primary" onClick={() => setModal('lease')}>Create lease</button>}
                {a.lease_id && <Link className="btn" to={`/leases/${a.lease_id}`}>View lease</Link>}
                {a.screening_status !== 'Completed' && <button className="btn" onClick={() => setModal('screen')}>Record screening</button>}
                <button className="btn" onClick={() => setModal('edit')}><Icon name="edit" size={16} /> Edit</button>
              </>} />
            <div className="grid g-side">
              <div className="stack">
                <Card title="Application">
                  <KV items={[
                    ['Unit', d.unit ? <Link to={`/rentals/units/${d.unit.id}`}>{d.unit.property_name} - {d.unit.unit_number}</Link> : null], ['Desired move-in', fmtDate(a.desired_move_in)],
                    ['Employer', a.employer], ['Monthly income', a.monthly_income_cents ? <Money cents={a.monthly_income_cents} /> : null],
                    ['Income-to-rent', d.incomeRatio ? <span className={d.incomeRatio < 3 ? 'warn-text' : 'ok-text'}>{d.incomeRatio.toFixed(1)}× {d.incomeRatio < 3 ? '(below 3× guideline)' : ''}</span> : null],
                    ['Current address', a.current_address], ['Current landlord', [a.current_landlord, a.current_landlord_phone].filter(Boolean).join(' · ')], ['Current rent', a.current_rent_cents ? <Money cents={a.current_rent_cents} /> : null],
                    ['Application fee', a.application_fee_cents ? `${fmtMoney(a.application_fee_cents)} ${a.application_fee_paid ? '(paid)' : '(unpaid)'}` : null],
                    ['Co-applicants', d.group.length ? d.group.map((g: any) => <div key={g.id}><Link to={`/leasing/applicants/${g.id}`}>{g.name}</Link> <StatusBadge status={g.status} /></div>) : null],
                    ['Notes', a.notes],
                  ]} />
                </Card>
                <Card title="Screening">
                  <KV items={[['Status', <StatusBadge status={a.screening_status} />], ['Credit score', a.credit_score ? <span className={a.credit_score < 620 ? 'danger-text' : a.credit_score < 680 ? 'warn-text' : 'ok-text'}>{a.credit_score}</span> : null], ['Background', a.background_result]]} />
                </Card>
                <Card title="Decision notes">
                  <div className="row" style={{ marginBottom: 10 }}><input style={{ flex: 1 }} placeholder="Add a note (included with approve/reject)…" value={note} onChange={(e) => setNote(e.target.value)} /><button className="btn" disabled={!note.trim()} onClick={() => run(async () => { await api.applicants.addNote({ id, body: note }); setNote(''); }, 'Note added')}>Add note</button></div>
                  {d.notes.length === 0 ? <div className="muted small">No notes.</div> : <ul className="timeline">{d.notes.map((n: any) => <li key={n.id}><div className="small muted">{n.author} · {new Date(n.created_at + 'Z').toLocaleString()}</div><div className="pre">{n.body}</div></li>)}</ul>}
                </Card>
              </div>
              <div className="stack">
                <Card title="Contact"><KV items={[['Email', d.contact.email], ['Phone', d.contact.phone]]} /></Card>
                <FilesPanel entity_type="applicant" entity_id={id} title="Application documents" />
              </div>
            </div>
            {modal === 'edit' && <ApplicantModal applicant={a} onClose={() => setModal(null)} />}
            {modal === 'screen' && <FormModal title="Record screening results" onClose={() => setModal(null)} fields={[{ name: 'credit_score', label: 'Credit score', type: 'number', min: 300, max: 850 }, { name: 'background_result', label: 'Background / eviction result', span: 2 }]} onSubmit={(v) => api.applicants.screen({ id, ...v })} />}
            {modal === 'lease' && <LeaseModal applicant={{ id, name: d.contact.name }} unit_id={a.unit_id} property_id={d.unit?.property_id} onClose={() => setModal(null)} />}
          </>
        );
      }}
    </Async>
  );
}

export function DraftLeases() {
  const state = useData(() => api.leases.list({ status: 'Draft' }), []);
  const nav = useNavigate();
  const { open } = useSession();
  return (
    <>
      <PageHeader title="Draft leases" sub="Leases being prepared that haven't started charging" actions={<button className="btn primary" onClick={() => open('lease', { draft: true })}><Icon name="plus" size={16} /> New draft lease</button>} />
      <Card tight>
        <Async state={state}>
          {(rows) => <DataTable rows={rows} onRowClick={(r) => nav(`/leases/${r.id}`)} empty={<Empty icon="key" title="No draft leases" />} columns={[
            { key: 'unit', label: 'Unit', value: (r) => `${r.property_name} - ${r.unit_number}` }, { key: 'tenant_names', label: 'Tenants' },
            { key: 'start_date', label: 'Start', type: 'date' }, { key: 'end_date', label: 'End', type: 'date' }, { key: 'rent_cents', label: 'Rent', type: 'money' }, { key: 'signed', label: 'Signed', value: (r) => (r.signed ? 'Yes' : 'No') },
          ]} />}
        </Async>
      </Card>
    </>
  );
}

export function Renewals() {
  const [days, setDays] = useState('90');
  const state = useData(() => api.renewals.expiring({ days: Number(days) }), [days]);
  const nav = useNavigate();
  const { run } = useAction();
  const STATUSES = ['Not started', 'Offer sent', 'Renewal accepted', 'Not renewing', 'Month-to-month'];
  return (
    <>
      <PageHeader title="Lease renewals" sub="Fixed-term leases approaching their end date" actions={<Link className="btn" to="/communication/email?compose=1&template=Lease renewal offer">Email renewal offers</Link>} />
      <Async state={state}>
        {(rows) => {
          const buckets = ['Expired', '0-30 days', '31-60 days', '61-90 days'];
          return (
            <div className="stack">
              <div className="grid g4">{buckets.map((b) => <div className="card stat" key={b}><div className="label">{b}</div><div className={`value ${b === 'Expired' && rows.some((r: any) => r.bucket === b) ? 'danger-text' : ''}`}>{rows.filter((r: any) => r.bucket === b).length}</div></div>)}</div>
              <Card tight>
                <DataTable exportName="lease-renewals" rows={rows} onRowClick={(r) => nav(`/leases/${r.id}`)} toolbar={<Pills options={['30', '60', '90', '180']} value={days} onChange={setDays} />} empty={<Empty icon="key" title="No leases expiring in this window" />}
                  columns={[
                    { key: 'label', label: 'Lease' }, { key: 'end_date', label: 'Ends', type: 'date' }, { key: 'days_left', label: 'Days left', type: 'number' },
                    { key: 'rent_cents', label: 'Rent', type: 'money' },
                    { key: 'renewal_status', label: 'Renewal status', render: (r) => <select value={r.renewal_status} onClick={(e) => e.stopPropagation()} onChange={(e) => run(() => api.leases.setRenewalStatus({ lease_id: r.id, renewal_status: e.target.value }), 'Renewal status updated')}>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select> },
                  ]} />
              </Card>
            </div>
          );
        }}
      </Async>
    </>
  );
}

export { addDays };
