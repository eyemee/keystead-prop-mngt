import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useRowActions } from '../components/row-actions';
import { Async, Badge, Card, DataTable, Empty, KV, Money, PageHeader, Pills, Stat, StatusBadge, Tabs, useAction, useConfirm, useData, Dropdown } from '../components/ui';
import { FormModal } from '../components/forms';
import { ApplyDepositModal, ContactModal, RecurringModal, RefundModal } from '../components/modals';
import { FilesPanel, NotesPanel } from '../components/panels';
import { useSession } from '../session';
import { addDays, addMonths, fmtDate, fmtMoney, today } from '../../core/util';
import { Icon } from '../components/Icon';
import { bridge } from '../platform';
import { LeaseInsuranceCard } from './insurance';

export function LeasesList() {
  const ra = useRowActions();
  const [status, setStatus] = useState('Active');
  const state = useData(() => api.leases.list({ status }), [status]);
  const nav = useNavigate();
  const { open } = useSession();
  return (
    <>
      <PageHeader title="Leases" actions={<button className="btn primary" onClick={() => open('lease')}><Icon name="plus" size={16} /> Add lease</button>} />
      <Card tight>
        <Async state={state}>
          {(rows) => (
            <DataTable rowMenu={(r: any) => r.status === 'Draft' ? [{ label: 'Activate lease', onClick: () => ra.ask('Activate this draft lease? Rent and the deposit will start posting.', () => api.leases.activateDraft(r.id), 'Lease activated', 'Activate', false) }] : [{ label: 'Receive payment', onClick: () => ra.open('payment', { lease_id: r.id }) }, { label: 'Post charge', onClick: () => ra.open('charge', { lease_id: r.id }) }, { label: 'Issue credit', onClick: () => ra.open('credit', { lease_id: r.id }) }, 'sep', { label: 'Tenant statement', to: `/reports/tenant_ledger?lease_id=${r.id}` }]} exportName="leases" rows={rows} onRowClick={(r) => nav(`/leases/${r.id}`)} toolbar={<Pills options={['Active', 'Future', 'Past', 'Draft', 'All']} value={status} onChange={setStatus} />}
              columns={[
                { key: 'unit', label: 'Lease', value: (r) => `${r.property_name} - ${r.unit_number}`, render: (r) => <><b>{r.property_name} - {r.unit_number}</b><div className="small muted">{r.tenant_names}</div></> },
                { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
                { key: 'lease_type', label: 'Type' },
                { key: 'start_date', label: 'Start', type: 'date' },
                { key: 'end_date', label: 'End', type: 'date' },
                { key: 'rent_cents', label: 'Rent', type: 'money' },
                { key: 'balance_cents', label: 'Balance', type: 'money', render: (r) => <Money cents={r.balance_cents} tone /> },
              ]} />
          )}
        </Async>
      </Card>
    </>
  );
}

export function LeaseDetail() {
  const id = Number(useParams().id);
  const state = useData(() => api.leases.get(id), [id]);
  const [tab, setTab] = useState('Summary');
  const [modal, setModal] = useState<string | null>(null);
  const { open } = useSession();
  const { run } = useAction();
  const confirm = useConfirm();
  const nav = useNavigate();
  return (
    <Async state={state}>
      {(d) => {
        const l = d.lease;
        const isDraft = l.status === 'Draft';
        return (
          <>
            <PageHeader title={`${d.property.name} - ${d.unit.unit_number}`} crumbs={[{ label: 'Leases', to: '/rentals/leases' }, { label: d.property.name, to: `/rentals/properties/${d.property.id}` }, { label: `Lease #${l.id}` }]}
              sub={<><StatusBadge status={l.status} /> {l.lease_type} · {fmtDate(l.start_date)} – {l.end_date ? fmtDate(l.end_date) : 'month-to-month'} {l.move_out_date && <Badge tone="warn">Moving out {fmtDate(l.move_out_date)}</Badge>} {l.renewal_status && <Badge tone="info">{l.renewal_status}</Badge>}</>}
              actions={isDraft ? <>
                <button className="btn primary" onClick={() => run(() => api.leases.activateDraft(id), 'Lease activated')}>Activate lease</button>
                <button className="btn danger" onClick={async () => { if (await confirm('Delete this draft lease?', { danger: true, ok: 'Delete' })) { if (await run(() => api.leases.remove(id), 'Draft deleted')) nav('/leasing/drafts'); } }}>Delete draft</button>
              </> : <>
                <button className="btn primary" onClick={() => open('payment', { lease_id: id })}><Icon name="dollar" size={16} /> Receive payment</button>
                <button className="btn" onClick={() => open('charge', { lease_id: id })}>Post charge</button>
                <Dropdown label={<>More <Icon name="chevron" size={14} /></>}>
                  {(close) => <>
                    <button onClick={() => { close(); open('credit', { lease_id: id }); }}>Issue credit</button>
                    <button onClick={() => { close(); setModal('refund'); }}>Issue refund</button>
                    <button onClick={() => { close(); setModal('applyDeposit'); }}>Apply deposit to balance</button>
                    <button onClick={() => { close(); setModal('recurring'); }}>Add recurring charge</button>
                    <div className="menu-sep" />
                    {(l.status === 'Active' || l.status === 'Future') && <button onClick={() => { close(); setModal('renew'); }}>Renew lease</button>}
                    {(l.status === 'Active' || l.status === 'Future') && !l.move_out_date && <button onClick={() => { close(); setModal('moveout'); }}>Record notice / move out</button>}
                    {l.move_out_date && <button onClick={() => { close(); run(() => api.leases.cancelMoveOut(id), 'Move-out cancelled'); }}>Cancel move-out</button>}
                    <button onClick={() => { close(); setModal('edit'); }}>Edit lease terms</button>
                    <button onClick={() => { close(); setModal('addTenant'); }}>Add tenant</button>
                    <div className="menu-sep" />
                    <button onClick={() => { close(); nav(`/reports/tenant_ledger?lease_id=${id}`); }}>Print tenant statement</button>
                    <button onClick={() => { close(); nav(`/communication/letters?lease=${id}`); }}>Generate letter</button>
                  </>}
                </Dropdown>
              </>} />
            <div className="grid g4" style={{ marginBottom: 16 }}>
              <Stat label="Balance" value={fmtMoney(d.balance_cents)} tone={d.balance_cents > 0 ? 'danger' : d.balance_cents < 0 ? 'ok' : undefined} hint={d.balance_cents < 0 ? 'Prepayment / credit' : d.aging.d30 + d.aging.d60 + d.aging.d90 > 0 ? `${fmtMoney(d.aging.d30 + d.aging.d60 + d.aging.d90)} over 30 days` : 'Current'} />
              <Stat label="Monthly rent" value={fmtMoney(l.rent_cents)} hint={`Due on day ${l.rent_due_day}`} />
              <Stat label="Deposits held" value={fmtMoney(d.deposits_held_cents)} hint={`${fmtMoney(l.deposit_cents)} on lease`} />
              <Stat label="Days remaining" value={d.days_remaining === null ? '—' : d.days_remaining < 0 ? 'Expired' : d.days_remaining} hint={l.end_date ? `Ends ${fmtDate(l.end_date)}` : 'Month-to-month'} />
            </div>
            <Tabs tabs={['Summary', 'Financials', 'Tenants', 'Files & notes']} value={tab} onChange={setTab} />
            {tab === 'Summary' && (
              <div className="grid g2">
                <Card title="Lease terms">
                  <KV items={[['Unit', <Link to={`/rentals/units/${d.unit.id}`}>{d.property.name} - {d.unit.unit_number}</Link>], ['Lease type', l.lease_type], ['Start', fmtDate(l.start_date)], ['End', l.end_date ? fmtDate(l.end_date) : 'Month-to-month'], ['Move-in', fmtDate(l.move_in_date)], ['Notice given', fmtDate(l.notice_date)], ['Move-out', fmtDate(l.move_out_date)], ['Signed', l.signed ? 'Yes' : 'No'], ['Late fees', l.late_fee_exempt ? 'Exempt' : 'Per company policy'], ['Terms', l.terms ? <span className="pre">{l.terms}</span> : null]]} />
                </Card>
                <div className="stack">
                  <Card title="Tenants">
                    <ul className="list" style={{ margin: -16 }}>
                      {d.tenants.map((t: any) => <li key={t.id}><div className="avatar">{(t.first_name?.[0] || '') + (t.last_name?.[0] || '')}</div><div className="grow"><div className="title"><Link to={`/rentals/tenants/${t.id}`}>{t.name}</Link></div><div className="meta">{[t.email, t.phone].filter(Boolean).join(' · ')}</div></div></li>)}
                    </ul>
                  </Card>
                  <RecurringCard rows={d.recurring} leaseId={id} />
                  {!isDraft && <LeaseInsuranceCard leaseId={id} required={!!l.insurance_required} />}
                </div>
              </div>
            )}
            {tab === 'Financials' && <LedgerCard ledger={d.ledger} />}
            {tab === 'Tenants' && <TenantsCard lease={d} />}
            {tab === 'Files & notes' && <div className="grid g2"><FilesPanel entity_type="lease" entity_id={id} title="Lease documents" /><NotesPanel entity_type="lease" entity_id={id} /></div>}

            {modal === 'refund' && <RefundModal lease_id={id} deposits={d.deposits_held_cents} balance={d.balance_cents} onClose={() => setModal(null)} />}
            {modal === 'applyDeposit' && <ApplyDepositModal lease_id={id} deposits={d.deposits_held_cents} balance={d.balance_cents} onClose={() => setModal(null)} />}
            {modal === 'recurring' && <RecurringModal defaults={{ kind: 'Charge', lease_id: id }} onClose={() => setModal(null)} />}
            {modal === 'renew' && <RenewModal lease={l} onClose={() => setModal(null)} />}
            {modal === 'moveout' && (
              <FormModal title="Record notice / move out" onClose={() => setModal(null)} initial={{ notice_date: today(), move_out_date: l.end_date || addDays(today(), 30) }}
                intro={<div className="alert info">Recurring charges stop after the move-out date. After move-out, apply or refund the security deposit from the Financials tab.</div>}
                fields={[{ name: 'notice_date', label: 'Notice date', type: 'date' }, { name: 'move_out_date', label: 'Move-out date', type: 'date', required: true }]}
                onSubmit={(v) => api.leases.moveOut({ lease_id: id, ...v })} />
            )}
            {modal === 'edit' && (
              <FormModal title="Edit lease terms" onClose={() => setModal(null)} initial={l}
                fields={[
                  { name: 'lease_type', label: 'Lease type', type: 'select', options: ['Fixed', 'Fixed w/rollover', 'At-will'] },
                  { name: 'end_date', label: 'End date', type: 'date' },
                  { name: 'rent_cents', label: 'Monthly rent', type: 'money', help: 'Updates the recurring rent charge' },
                  { name: 'rent_due_day', label: 'Rent due day', type: 'number', min: 1, max: 28 },
                  { name: 'deposit_cents', label: 'Security deposit (on lease)', type: 'money' },
                  { name: 'move_in_date', label: 'Move-in date', type: 'date' },
                  ...(isDraft ? [{ name: 'start_date', label: 'Start date', type: 'date' as const }] : []),
                  { name: 'signed', label: 'Signed', type: 'checkbox', help: 'Lease has been signed' },
                  { name: 'late_fee_exempt', label: 'Late fees', type: 'checkbox', help: 'Exempt from automatic late fees' },
                  { name: 'terms', label: 'Additional terms', type: 'textarea' },
                ]}
                onSubmit={(v) => api.leases.update({ ...v, id })} />
            )}
            {modal === 'addTenant' && (
              <FormModal title="Add tenant to lease" onClose={() => setModal(null)}
                fields={[{ name: 'contact_id', label: 'Existing contact', type: 'contact', placeholder: 'Or enter a new tenant below', span: 3 }, { name: 'first_name', label: 'First name', show: (v) => !v.contact_id }, { name: 'last_name', label: 'Last name', show: (v) => !v.contact_id }, { name: 'email', label: 'Email', type: 'email', show: (v) => !v.contact_id }, { name: 'phone', label: 'Phone', show: (v) => !v.contact_id }]}
                onSubmit={(v) => api.leases.addTenant({ lease_id: id, contact_id: v.contact_id, tenant: v.contact_id ? undefined : { first_name: v.first_name, last_name: v.last_name, email: v.email, phone: v.phone } })} />
            )}
          </>
        );
      }}
    </Async>
  );
}

function RenewModal({ lease, onClose }: { lease: any; onClose: () => void }) {
  const start = lease.end_date ? addDays(lease.end_date, 1) : today();
  return (
    <FormModal title="Renew lease" onClose={onClose} submitLabel="Renew lease" initial={{ start_date: start, end_date: addDays(addMonths(start, 12), -1), lease_type: 'Fixed w/rollover', rent_cents: Math.round((lease.rent_cents * 1.03) / 500) * 500 }}
      intro={<div className="alert info">Current rent {fmtMoney(lease.rent_cents)}. The new rent takes effect on the renewal start date; earlier charges are unchanged.</div>}
      fields={[
        { name: 'lease_type', label: 'Lease type', type: 'select', options: ['Fixed', 'Fixed w/rollover', 'At-will'] },
        { name: 'rent_cents', label: 'New monthly rent', type: 'money', required: true },
        { name: 'start_date', label: 'Renewal start', type: 'date', required: true },
        { name: 'end_date', label: 'Renewal end', type: 'date', show: (v) => v.lease_type !== 'At-will' },
      ]}
      onSubmit={(v) => api.leases.renew({ lease_id: lease.id, ...v })} />
  );
}

function RecurringCard({ rows, leaseId }: { rows: any[]; leaseId: number }) {
  const [edit, setEdit] = useState<any>(null);
  const { run } = useAction();
  const active = rows.filter((r) => r.is_active);
  return (
    <Card title="Recurring charges" tight actions={<button className="btn sm" onClick={() => setEdit({ kind: 'Charge', lease_id: leaseId })}><Icon name="plus" size={14} /> Add</button>}>
      {active.length === 0 ? <Empty icon="refresh" title="No recurring charges" /> : (
        <DataTable search={false} rows={active} columns={[
          { key: 'memo', label: 'Description', value: (r) => r.memo || r.gl_name },
          { key: 'gl_name', label: 'Account' },
          { key: 'frequency', label: 'Frequency' },
          { key: 'next_date', label: 'Next', type: 'date' },
          { key: 'end_date', label: 'Ends', type: 'date' },
          { key: 'amount_cents', label: 'Amount', type: 'money' },
          { key: 'x', label: '', sortable: false, render: (r) => <><button className="icon-btn" onClick={() => setEdit(r)}><Icon name="edit" size={15} /></button><button className="icon-btn" onClick={() => run(() => api.recurring.remove(r.id), 'Recurring charge stopped')}><Icon name="trash" size={15} /></button></> },
        ]} />
      )}
      {edit && <RecurringModal item={edit.id ? edit : undefined} defaults={edit.id ? undefined : edit} onClose={() => setEdit(null)} />}
    </Card>
  );
}

export function LedgerCard({ ledger }: { ledger: any[] }) {
  const nav = useNavigate();
  const { run } = useAction();
  const confirm = useConfirm();
  const [showVoid, setShowVoid] = useState(false);
  const rows = [...ledger].reverse().filter((r) => showVoid || !r.is_void);
  return (
    <Card title="Ledger" tight actions={<><label className="check small"><input type="checkbox" checked={showVoid} onChange={(e) => setShowVoid(e.target.checked)} /> Show voided</label><button className="btn sm no-print" onClick={() => bridge.printToPDF({ name: 'tenant-ledger' })}><Icon name="print" size={14} /> Print</button></>}>
      <DataTable rows={rows} exportName="ledger" rowClassName={(r) => (r.is_void ? 'void' : '')} onRowClick={(r) => nav(`/accounting/transactions/${r.id}`)} columns={[
        { key: 'date', label: 'Date', type: 'date' },
        { key: 'type', label: 'Type', render: (r) => <>{r.type}{r.is_void ? <> <Badge tone="danger">Void</Badge></> : null}</> },
        { key: 'memo', label: 'Memo' },
        { key: 'account_name', label: 'Account' },
        { key: 'reference', label: 'Ref' },
        { key: 'increase_cents', label: 'Charges', type: 'money' },
        { key: 'decrease_cents', label: 'Payments/credits', type: 'money' },
        { key: 'balance_cents', label: 'Balance', type: 'money', sortable: false },
        { key: 'x', label: '', sortable: false, render: (r) => !r.is_void && <button className="btn sm" onClick={async (e) => { e.stopPropagation(); if (await confirm(`Void this ${r.type.toLowerCase()} of ${fmtMoney(r.total_cents)}?`, { danger: true, ok: 'Void' })) run(() => api.transactions.void(r.id), 'Transaction voided'); }}>Void</button> },
      ]} />
    </Card>
  );
}

function TenantsCard({ lease }: { lease: any }) {
  const [edit, setEdit] = useState<any>(null);
  const { run } = useAction();
  return (
    <Card title="Tenants on this lease" tight>
      <DataTable search={false} rows={lease.tenants} columns={[
        { key: 'name', label: 'Name', render: (t) => <Link to={`/rentals/tenants/${t.id}`}>{t.name}</Link> },
        { key: 'email', label: 'Email' }, { key: 'phone', label: 'Phone' },
        { key: 'emergency', label: 'Emergency contact', value: (t) => [t.emergency_name, t.emergency_phone].filter(Boolean).join(' · ') },
        { key: 'x', label: '', sortable: false, render: (t) => <><button className="btn sm" onClick={() => setEdit(t)}>Edit</button> {lease.tenants.length > 1 && <button className="btn sm" onClick={() => run(() => api.leases.removeTenant({ lease_id: lease.lease.id, contact_id: t.id }), 'Tenant removed')}>Remove</button>}</> },
      ]} />
      {edit && <ContactModal contact={edit} title="Edit tenant" onClose={() => setEdit(null)} />}
    </Card>
  );
}
