import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { Async, Badge, Card, DataTable, Empty, Money, PageHeader, Pills, useAction, useConfirm, useData } from '../components/ui';
import { FormModal } from '../components/forms';
import { fmtDate } from '../../core/util';
import { Icon } from '../components/Icon';

const CATEGORIES = ['All', 'MSI', 'Third party', 'Uninsured required', 'Uninsured not required'];
const TONE: Record<string, 'ok' | 'info' | 'danger' | undefined> = { MSI: 'ok', 'Third party': 'info', 'Uninsured required': 'danger' };

/** Renters insurance coverage across all active leases. */
export function InsuranceList() {
  const [sp, setSp] = useSearchParams();
  const category = CATEGORIES.includes(sp.get('category') || '') ? sp.get('category')! : 'All';
  const state = useData(() => api.insurance.list({ category }), [category]);
  const nav = useNavigate();
  return (
    <>
      <PageHeader title="Renters insurance" sub="Coverage on active leases" crumbs={[{ label: 'Rentals', to: '/rentals/properties' }, { label: 'Renters insurance' }]} />
      <Card tight>
        <Async state={state}>
          {(rows) => (
            <DataTable exportName="renters-insurance" rows={rows} onRowClick={(r) => nav(`/leases/${r.id}`)}
              toolbar={<Pills options={CATEGORIES} value={category} onChange={(v) => setSp(v === 'All' ? {} : { category: v })} />}
              empty={<Empty icon="key" title="No leases in this category" />}
              columns={[
                { key: 'lease', label: 'Lease', render: (r) => <b>{r.lease}</b> },
                { key: 'category', label: 'Coverage', render: (r) => <Badge tone={TONE[r.category]}>{r.category}</Badge> },
                { key: 'required', label: 'Required', value: (r) => (r.required ? 'Yes' : 'No') },
                { key: 'provider', label: 'Provider' },
                { key: 'policy_number', label: 'Policy #' },
                { key: 'expiration_date', label: 'Expires', type: 'date' },
              ]} />
          )}
        </Async>
      </Card>
    </>
  );
}

/** Lease page card: insurance requirement and the residents' policies. */
export function LeaseInsuranceCard({ leaseId, required }: { leaseId: number; required: boolean }) {
  const state = useData(() => api.insurance.listPolicies({ lease_id: leaseId }), [leaseId]);
  const [edit, setEdit] = useState<any>(null);
  const { run } = useAction();
  const confirm = useConfirm();
  return (
    <Card title="Renters insurance" actions={<button className="btn sm" onClick={() => setEdit({ lease_id: leaseId, source: 'Third party' })}><Icon name="plus" size={14} /> Add policy</button>}>
      <label className="row" style={{ marginBottom: 12 }}>
        <input type="checkbox" checked={required} onChange={(e) => run(() => api.insurance.setRequired({ lease_id: leaseId, required: e.target.checked }), e.target.checked ? 'Insurance now required' : 'Insurance no longer required')} />
        <span>Renters insurance required on this lease</span>
      </label>
      <Async state={state}>
        {(rows) => rows.length === 0 ? <div className="muted"><i>No policies on file.</i></div> : (
          <ul className="list" style={{ margin: '0 -16px -16px' }}>
            {rows.map((p: any) => (
              <li key={p.id}>
                <div className="grow">
                  <div className="title">{p.provider || p.source} {p.policy_number ? `#${p.policy_number}` : ''}</div>
                  <div className="meta">{p.source} · {fmtDate(p.effective_date) || 'no start'} – {fmtDate(p.expiration_date) || 'no end'}{p.liability_cents ? <> · <Money cents={p.liability_cents} /> liability</> : null}</div>
                </div>
                <Badge tone={p.in_force ? 'ok' : 'warn'}>{p.in_force ? 'In force' : 'Not in force'}</Badge>
                <button className="btn sm ghost" onClick={() => setEdit(p)}>Edit</button>
                <button className="btn sm ghost" onClick={async () => { if (await confirm('Remove this policy?', { danger: true, ok: 'Remove' })) run(() => api.insurance.removePolicy(p.id), 'Policy removed'); }}>Remove</button>
              </li>
            ))}
          </ul>
        )}
      </Async>
      {edit && (
        <FormModal title={edit.id ? 'Edit policy' : 'Add renters insurance policy'} initial={edit} onClose={() => setEdit(null)} onSubmit={(v) => api.insurance.savePolicy(v)} cols={2}
          fields={[
            { name: 'source', label: 'Source', type: 'select', required: true, options: [{ value: 'MSI', label: 'MSI' }, { value: 'Third party', label: 'Third party' }] },
            { name: 'provider', label: 'Provider' },
            { name: 'policy_number', label: 'Policy number' },
            { name: 'liability_cents', label: 'Liability coverage', type: 'money' },
            { name: 'effective_date', label: 'Effective date', type: 'date' },
            { name: 'expiration_date', label: 'Expiration date', type: 'date' },
            { name: 'notes', label: 'Notes', type: 'textarea', span: 2 },
          ]} />
      )}
    </Card>
  );
}

