import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { DateInput, Field, Modal, Money, MoneyInput, Select, useToast } from './ui';
import { EntitySelect, FormFields, FormModal, PAYMENT_METHODS, addressFields, useOptions, FREQUENCIES, type FieldDef } from './forms';
import { useSession } from '../session';
import { addDays, addMonths, fmtMoney, today } from '../../core/util';
import { Icon } from './Icon';

/** Wraps submit/close & error display for custom (non-declarative) modals. */
function useSubmit(onClose: () => void, after?: (r: any) => void) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const submit = async (fn: () => Promise<any>, msg = 'Saved') => {
    setBusy(true);
    setErr(null);
    try {
      const r = await fn();
      toast(msg);
      onClose();
      after?.(r);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  return { err, busy, submit, setErr };
}

function Foot({ onClose, busy, onSave, label = 'Save' }: { onClose: () => void; busy: boolean; onSave: () => void; label?: string }) {
  return <><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={onSave}>{busy ? 'Saving…' : label}</button></>;
}

// ---------------- resident ledger transactions ----------------

function ResidentPicker({ v, set }: { v: any; set: (k: string, x: any) => void }) {
  return (
    <>
      <Field label="Account type" className="span3">
        <div className="pills" style={{ alignSelf: 'flex-start' }}>
          <button type="button" className={!v.ownership ? 'active' : ''} onClick={() => { set('ownership', false); set('ownership_account_id', null); }}>Rental lease</button>
          <button type="button" className={v.ownership ? 'active' : ''} onClick={() => { set('ownership', true); set('lease_id', null); }}>Association ownership account</button>
        </div>
      </Field>
      {v.ownership
        ? <Field label="Ownership account" required className="span3"><EntitySelect source="ownershipAccount" value={v.ownership_account_id} onChange={(x) => set('ownership_account_id', x)} /></Field>
        : <Field label="Lease" required className="span3"><EntitySelect source="lease" value={v.lease_id} onChange={(x) => set('lease_id', x)} /></Field>}
    </>
  );
}

function useBalance(v: any) {
  const [bal, setBal] = useState<{ balance: number; deposits: number } | null>(null);
  useEffect(() => {
    setBal(null);
    if (v.lease_id) api.leases.get(v.lease_id).then((l) => setBal({ balance: l.balance_cents, deposits: l.deposits_held_cents }));
    else if (v.ownership_account_id) api.ownershipAccounts.get(v.ownership_account_id).then((o) => setBal({ balance: o.balance_cents, deposits: 0 }));
  }, [v.lease_id, v.ownership_account_id]);
  return bal;
}

export function PaymentModal({ onClose, lease_id, ownership_account_id }: { onClose: () => void; lease_id?: number; ownership_account_id?: number }) {
  const { settings } = useSession();
  const [v, setV] = useState<any>({ lease_id, ownership_account_id, ownership: !!ownership_account_id, date: today(), payment_method: settings.default_payment_method || 'Check', deposit_to_account_id: null });
  const set = (k: string, x: any) => setV((s: any) => ({ ...s, [k]: x }));
  const bal = useBalance(v);
  useEffect(() => { if (bal && v.amount_cents === undefined && bal.balance > 0) set('amount_cents', bal.balance); }, [bal]);
  const { err, busy, submit } = useSubmit(onClose);
  const save = () => submit(() => (v.ownership ? api.ownershipAccounts.payment(v) : api.leases.payment(v)), 'Payment recorded');
  return (
    <Modal title="Receive payment" onClose={onClose} footer={<Foot onClose={onClose} busy={busy} onSave={save} label="Record payment" />}>
      {err && <div className="alert">{err}</div>}
      <div className="form-grid">
        {!lease_id && !ownership_account_id && <ResidentPicker v={v} set={set} />}
        {bal && <div className="span3 alert info">Current balance: <b>{fmtMoney(bal.balance)}</b>{bal.deposits ? ` · Deposits held: ${fmtMoney(bal.deposits)}` : ''}</div>}
        <Field label="Amount" required><MoneyInput value={v.amount_cents} onChange={(c) => set('amount_cents', c)} autoFocus /></Field>
        <Field label="Date" required><DateInput value={v.date} onChange={(d) => set('date', d)} /></Field>
        <Field label="Payment method"><Select value={v.payment_method} options={PAYMENT_METHODS} onChange={(x) => set('payment_method', x)} /></Field>
        <Field label="Reference / check #"><input value={v.reference || ''} onChange={(e) => set('reference', e.target.value)} /></Field>
        <Field label="Deposit to" className="span3" help="Payments go to Undeposited Funds until you record a bank deposit, or straight into a bank account.">
          <BankOrUndeposited value={v.deposit_to_account_id} onChange={(x) => set('deposit_to_account_id', x)} />
        </Field>
        <Field label="Memo" className="span3"><input value={v.memo || ''} onChange={(e) => set('memo', e.target.value)} placeholder="Payment" /></Field>
      </div>
    </Modal>
  );
}

function BankOrUndeposited({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  const banks = useOptions('bank');
  return <Select value={value} onChange={onChange} placeholder="Undeposited funds (deposit later)" options={banks} />;
}

export function ChargeModal({ onClose, lease_id, ownership_account_id }: { onClose: () => void; lease_id?: number; ownership_account_id?: number }) {
  const [v, setV] = useState<any>({ lease_id, ownership_account_id, ownership: !!ownership_account_id, date: today() });
  const set = (k: string, x: any) => setV((s: any) => ({ ...s, [k]: x }));
  const bal = useBalance(v);
  const { err, busy, submit } = useSubmit(onClose);
  const save = () => submit(() => {
    if (!v.gl_account_id) throw new Error('Choose an account');
    return v.ownership ? api.ownershipAccounts.charge(v) : api.leases.charge(v);
  }, 'Charge posted');
  return (
    <Modal title="Post charge" onClose={onClose} footer={<Foot onClose={onClose} busy={busy} onSave={save} label="Post charge" />}>
      {err && <div className="alert">{err}</div>}
      <div className="form-grid">
        {!lease_id && !ownership_account_id && <ResidentPicker v={v} set={set} />}
        {bal && <div className="span3 alert info">Current balance: <b>{fmtMoney(bal.balance)}</b></div>}
        <Field label="Account" required className="span3" help="Income account for the charge, or Security Deposit Liability for deposits."><EntitySelect source="account" types={['Income', 'Liability']} value={v.gl_account_id} onChange={(x) => set('gl_account_id', x)} /></Field>
        <Field label="Amount" required><MoneyInput value={v.amount_cents} onChange={(c) => set('amount_cents', c)} /></Field>
        <Field label="Date" required><DateInput value={v.date} onChange={(d) => set('date', d)} /></Field>
        <Field label="Memo" className="span3"><input value={v.memo || ''} onChange={(e) => set('memo', e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

export function CreditModal({ onClose, lease_id, ownership_account_id }: { onClose: () => void; lease_id?: number; ownership_account_id?: number }) {
  const [v, setV] = useState<any>({ lease_id, ownership_account_id, ownership: !!ownership_account_id, date: today() });
  const set = (k: string, x: any) => setV((s: any) => ({ ...s, [k]: x }));
  const { err, busy, submit } = useSubmit(onClose);
  const save = () => submit(() => {
    if (!v.gl_account_id) throw new Error('Choose an account');
    return v.ownership ? api.ownershipAccounts.credit(v) : api.leases.credit(v);
  }, 'Credit issued');
  return (
    <Modal title="Issue credit" onClose={onClose} footer={<Foot onClose={onClose} busy={busy} onSave={save} label="Issue credit" />}>
      {err && <div className="alert">{err}</div>}
      <div className="form-grid">
        {!lease_id && !ownership_account_id && <ResidentPicker v={v} set={set} />}
        <Field label="Account" required className="span3" help="Usually Concessions or the income account being waived (e.g. Late Fee Income)."><EntitySelect source="account" types={['Income', 'Expense']} value={v.gl_account_id} onChange={(x) => set('gl_account_id', x)} /></Field>
        <Field label="Amount" required><MoneyInput value={v.amount_cents} onChange={(c) => set('amount_cents', c)} /></Field>
        <Field label="Date" required><DateInput value={v.date} onChange={(d) => set('date', d)} /></Field>
        <Field label="Memo" className="span3"><input value={v.memo || ''} onChange={(e) => set('memo', e.target.value)} placeholder="Credit" /></Field>
      </div>
    </Modal>
  );
}

export function RefundModal({ onClose, lease_id, deposits, balance }: { onClose: () => void; lease_id: number; deposits: number; balance: number }) {
  return (
    <FormModal title="Issue refund" onClose={onClose} submitLabel="Issue refund"
      intro={<div className="alert info">Deposits held: <b>{fmtMoney(deposits)}</b> · Credit balance (prepayments): <b>{fmtMoney(Math.max(0, -balance))}</b></div>}
      initial={{ source: deposits > 0 ? 'Deposit' : 'Balance', amount_cents: deposits > 0 ? deposits : Math.max(0, -balance), date: today() }}
      fields={[
        { name: 'source', label: 'Refund from', type: 'select', options: [{ value: 'Deposit', label: 'Security deposit' }, { value: 'Balance', label: 'Credit balance' }], required: true },
        { name: 'bank_account_id', label: 'Pay from bank account', type: 'bank', required: true },
        { name: 'amount_cents', label: 'Amount', type: 'money', required: true },
        { name: 'date', label: 'Date', type: 'date', required: true },
        { name: 'reference', label: 'Check #' },
        { name: 'memo', label: 'Memo' },
      ]}
      onSubmit={(v) => api.leases.refund({ ...v, lease_id })} />
  );
}

export function ApplyDepositModal({ onClose, lease_id, deposits, balance }: { onClose: () => void; lease_id: number; deposits: number; balance: number }) {
  return (
    <FormModal title="Apply security deposit" onClose={onClose} submitLabel="Apply deposit"
      intro={<div className="alert info">Deposits held: <b>{fmtMoney(deposits)}</b> · Balance due: <b>{fmtMoney(balance)}</b></div>}
      initial={{ amount_cents: Math.min(deposits, Math.max(0, balance)), date: today() }}
      fields={[{ name: 'amount_cents', label: 'Amount to apply', type: 'money', required: true }, { name: 'date', label: 'Date', type: 'date', required: true }, { name: 'memo', label: 'Memo', span: 3 }]}
      onSubmit={(v) => api.leases.applyDeposit({ ...v, lease_id })} />
  );
}

// ---------------- leases ----------------

export function LeaseModal({ onClose, unit_id, property_id, draft, applicant }: { onClose: () => void; unit_id?: number; property_id?: number; draft?: boolean; applicant?: { id: number; name: string } }) {
  const navigate = useNavigate();
  const start = addDays(today().slice(0, 8) + '01', 0) < today() ? addMonths(today().slice(0, 8) + '01', 1) : today();
  const [v, setV] = useState<any>({ property_id, unit_id, lease_type: 'Fixed w/rollover', start_date: start, end_date: addDays(addMonths(start, 12), -1), rent_due_day: 1, prorate: true, status: draft ? 'Draft' : 'Active', tenant_ids: [], new_tenants: applicant ? [] : [{ first_name: '', last_name: '', email: '', phone: '' }], recurring_charges: [] });
  const set = (k: string, x: any) => setV((s: any) => ({ ...s, [k]: x }));
  const unitOpts = useOptions('unit', { property_id: v.property_id });
  const tenants = useOptions('tenant');
  useEffect(() => {
    if (v.unit_id && v.rent_cents === undefined) {
      const u = unitOpts.find((o) => o.value === v.unit_id)?.raw;
      if (u?.market_rent_cents) setV((s: any) => ({ ...s, rent_cents: u.market_rent_cents, deposit_cents: s.deposit_cents ?? u.market_rent_cents, property_id: s.property_id ?? u.property_id }));
    }
  }, [v.unit_id, unitOpts]);
  const { err, busy, submit } = useSubmit(onClose, (id) => navigate(`/leases/${id}`));
  const save = () => submit(() => {
    const payload = { ...v, new_tenants: v.new_tenants.filter((t: any) => t.first_name || t.last_name) };
    if (applicant) return api.applicants.convertToLease({ ...payload, id: applicant.id });
    return api.leases.create(payload);
  }, draft ? 'Draft lease saved' : 'Lease created');
  const setNt = (i: number, k: string, x: string) => set('new_tenants', v.new_tenants.map((t: any, j: number) => (j === i ? { ...t, [k]: x } : t)));
  return (
    <Modal title={applicant ? `Create lease for ${applicant.name}` : draft ? 'New draft lease' : 'Add lease'} size="lg" onClose={onClose} footer={<Foot onClose={onClose} busy={busy} onSave={save} label={draft ? 'Save draft' : 'Create lease'} />}>
      {err && <div className="alert">{err}</div>}
      <div className="form-grid cols3">
        <div className="form-section">Property & term</div>
        <Field label="Property" required><EntitySelect source="rentalProperty" value={v.property_id} onChange={(x) => setV((s: any) => ({ ...s, property_id: x, unit_id: null, rent_cents: undefined }))} /></Field>
        <Field label="Unit" required><Select value={v.unit_id} placeholder="Select unit…" options={unitOpts.map((o) => ({ value: o.value, label: `${o.label}${o.raw?.status === 'Occupied' ? ' (occupied)' : ''}` }))} onChange={(x) => setV((s: any) => ({ ...s, unit_id: x, rent_cents: undefined }))} /></Field>
        <Field label="Lease type"><Select value={v.lease_type} options={[{ value: 'Fixed', label: 'Fixed term' }, { value: 'Fixed w/rollover', label: 'Fixed w/ rollover to month-to-month' }, { value: 'At-will', label: 'At-will (month-to-month)' }]} onChange={(x) => set('lease_type', x)} /></Field>
        <Field label="Start date" required><DateInput value={v.start_date} onChange={(d) => setV((s: any) => ({ ...s, start_date: d, end_date: d && s.lease_type !== 'At-will' ? addDays(addMonths(d, 12), -1) : s.end_date }))} /></Field>
        {v.lease_type !== 'At-will' && <Field label="End date" required><DateInput value={v.end_date} onChange={(d) => set('end_date', d)} /></Field>}
        {!applicant && <Field label="Status"><Select value={v.status} options={[{ value: 'Active', label: 'Active / future (post charges)' }, { value: 'Draft', label: 'Draft (no charges yet)' }]} onChange={(x) => set('status', x)} /></Field>}
        <div className="form-section">Rent & deposit</div>
        <Field label="Monthly rent" required><MoneyInput value={v.rent_cents} onChange={(c) => set('rent_cents', c)} /></Field>
        <Field label="Rent due day"><input type="number" min={1} max={28} value={v.rent_due_day} onChange={(e) => set('rent_due_day', Number(e.target.value))} /></Field>
        <Field label="Security deposit"><MoneyInput value={v.deposit_cents} onChange={(c) => set('deposit_cents', c)} /></Field>
        <label className="check span3"><input type="checkbox" checked={v.prorate} onChange={(e) => set('prorate', e.target.checked)} /> Prorate the first month's rent if the lease starts after the due day</label>
        <div className="span3">
          <div className="row" style={{ marginBottom: 6 }}><b>Additional recurring charges</b><div className="spacer" /><button type="button" className="btn sm" onClick={() => set('recurring_charges', [...v.recurring_charges, { frequency: 'Monthly' }])}><Icon name="plus" size={14} /> Add charge</button></div>
          {v.recurring_charges.map((rc: any, i: number) => (
            <div key={i} className="row" style={{ marginBottom: 6 }}>
              <div style={{ flex: 2 }}><EntitySelect source="account" types={['Income']} value={rc.gl_account_id} onChange={(x) => set('recurring_charges', v.recurring_charges.map((r: any, j: number) => (j === i ? { ...r, gl_account_id: x } : r)))} /></div>
              <div style={{ flex: 1 }}><MoneyInput value={rc.amount_cents} onChange={(c) => set('recurring_charges', v.recurring_charges.map((r: any, j: number) => (j === i ? { ...r, amount_cents: c } : r)))} /></div>
              <input style={{ flex: 2 }} placeholder="Memo (e.g. Parking)" value={rc.memo || ''} onChange={(e) => set('recurring_charges', v.recurring_charges.map((r: any, j: number) => (j === i ? { ...r, memo: e.target.value } : r)))} />
              <Select value={rc.frequency} options={FREQUENCIES} onChange={(x) => set('recurring_charges', v.recurring_charges.map((r: any, j: number) => (j === i ? { ...r, frequency: x } : r)))} />
              <button type="button" className="icon-btn" onClick={() => set('recurring_charges', v.recurring_charges.filter((_: any, j: number) => j !== i))}><Icon name="trash" size={16} /></button>
            </div>
          ))}
        </div>
        {!applicant && (
          <>
            <div className="form-section">Tenants</div>
            <Field label="Existing tenants / contacts" className="span3">
              <div className="chips" style={{ marginBottom: 6 }}>
                {v.tenant_ids.map((id: number) => <span key={id} className="chip">{tenants.find((t) => t.value === id)?.label}<button type="button" onClick={() => set('tenant_ids', v.tenant_ids.filter((x: number) => x !== id))}>×</button></span>)}
              </div>
              <Select value={null} placeholder="Add an existing contact…" options={tenants.filter((t) => !v.tenant_ids.includes(t.value))} onChange={(x) => x && set('tenant_ids', [...v.tenant_ids, x])} />
            </Field>
            {v.new_tenants.map((t: any, i: number) => (
              <React.Fragment key={i}>
                <Field label={`New tenant ${i + 1} first name`}><input value={t.first_name} onChange={(e) => setNt(i, 'first_name', e.target.value)} /></Field>
                <Field label="Last name"><input value={t.last_name} onChange={(e) => setNt(i, 'last_name', e.target.value)} /></Field>
                <Field label="Email"><input type="email" value={t.email} onChange={(e) => setNt(i, 'email', e.target.value)} /></Field>
                <Field label="Phone"><input value={t.phone} onChange={(e) => setNt(i, 'phone', e.target.value)} /></Field>
              </React.Fragment>
            ))}
            <div className="span3"><button type="button" className="btn sm" onClick={() => set('new_tenants', [...v.new_tenants, { first_name: '', last_name: '', email: '', phone: '' }])}><Icon name="plus" size={14} /> Add another new tenant</button></div>
          </>
        )}
      </div>
    </Modal>
  );
}

// ---------------- properties & people ----------------

export const PROPERTY_SUBTYPES: Record<string, string[]> = {
  Residential: ['Single-Family', 'Multi-Family', 'Condo', 'Townhome', 'Duplex', 'Mobile home', 'Other'],
  Commercial: ['Office', 'Retail', 'Industrial', 'Shopping center', 'Warehouse', 'Parking', 'Other'],
  Association: ['Homeowners association', 'Condominium association', 'Co-op'],
};

export function PropertyModal({ onClose, property, category }: { onClose: () => void; property?: any; category?: string }) {
  const navigate = useNavigate();
  const isNew = !property;
  const [unitsText, setUnitsText] = useState('');
  return (
    <FormModal title={isNew ? (category === 'Association' ? 'Add association' : 'Add property') : `Edit ${property.name}`} size="lg" onClose={onClose}
      initial={property ?? { category: category || 'Residential', subtype: category === 'Association' ? 'Homeowners association' : 'Multi-Family', state: '', management_fee_pct: 0 }}
      fields={[
        { name: 'name', label: 'Name', required: true, span: 2 },
        { name: 'category', label: 'Type', type: 'select', options: ['Residential', 'Commercial', 'Association'], required: true, disabled: !isNew },
        { name: 'subtype', label: 'Subtype', type: 'select', options: [...new Set(Object.values(PROPERTY_SUBTYPES).flat())] },
        { name: 'year_built', label: 'Year built', type: 'number' },
        ...addressFields(),
        { name: 's1', type: 'section', label: 'Management & accounting' },
        { name: 'manager_user_id', label: 'Property manager', type: 'user' },
        { name: 'owner_id', label: 'Rental owner', type: 'owner', show: (v) => isNew && v.category !== 'Association' },
        { name: 'operating_account_id', label: 'Operating bank account', type: 'bank', placeholder: 'Default operating account' },
        { name: 'deposit_account_id', label: 'Deposit trust account', type: 'bank', placeholder: 'Default deposit account' },
        { name: 'reserve_cents', label: 'Property reserve', type: 'money', help: 'Cash held back from owner distributions' },
        { name: 'management_fee_pct', label: 'Management fee %', type: 'percent', help: 'Percent of collected income', show: (v) => v.category !== 'Association' },
        { name: 'management_fee_min_cents', label: 'Minimum monthly fee', type: 'money', show: (v) => v.category !== 'Association' },
        { name: 'dues_cents', label: 'Default monthly dues', type: 'money', show: (v) => v.category === 'Association' },
        { name: 'fiscal_year_end', label: 'Fiscal year end (MM-DD)', show: (v) => v.category === 'Association', placeholder: '12-31' },
        { name: 'description', label: 'Description', type: 'textarea' },
        { name: 'amenities', label: 'Amenities', type: 'textarea' },
      ]}
      onSubmit={async (v) => {
        const units = unitsText.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean).map((u) => ({ unit_number: u, market_rent_cents: v.default_rent_cents || 0 }));
        const id = await api.properties.save({ ...v, units: isNew ? (units.length ? units : [{ unit_number: v.category === 'Association' ? '1' : 'Main', market_rent_cents: v.default_rent_cents || 0 }]) : undefined });
        if (isNew) navigate(v.category === 'Association' ? `/associations/${id}` : `/rentals/properties/${id}`);
      }}>
      {(v, set) => isNew && (
        <div className="form-grid" style={{ marginTop: 14 }}>
          <div className="form-section">Units</div>
          <Field label="Unit numbers" className="span2" help="Separate with commas or new lines, e.g. 101, 102, 103. Leave blank for a single unit."><textarea value={unitsText} onChange={(e) => setUnitsText(e.target.value)} placeholder="101, 102, 103, 201, 202" /></Field>
          <Field label="Market rent per unit"><MoneyInput value={v.default_rent_cents} onChange={(c) => set('default_rent_cents', c)} /></Field>
        </div>
      )}
    </FormModal>
  );
}

export function UnitModal({ onClose, unit, property_id }: { onClose: () => void; unit?: any; property_id?: number }) {
  return (
    <FormModal title={unit ? `Edit unit ${unit.unit_number}` : 'Add unit'} onClose={onClose} initial={unit ?? { property_id }}
      fields={[
        { name: 'property_id', label: 'Property', type: 'property', required: true, disabled: !!unit },
        { name: 'unit_number', label: 'Unit number / name', required: true },
        { name: 'beds', label: 'Bedrooms', type: 'number', step: 1 },
        { name: 'baths', label: 'Bathrooms', type: 'number', step: 0.5 },
        { name: 'sqft', label: 'Square feet', type: 'number' },
        { name: 'market_rent_cents', label: 'Market rent', type: 'money' },
        { name: 'address1', label: 'Unit address (if different)', span: 2 },
        { name: 'features', label: 'Features', type: 'textarea', placeholder: 'Dishwasher, in-unit laundry…' },
        { name: 'description', label: 'Description', type: 'textarea' },
      ]}
      onSubmit={(v) => api.units.save(v)} />
  );
}

export function OwnerModal({ onClose, owner }: { onClose: () => void; owner?: any }) {
  const navigate = useNavigate();
  return (
    <FormModal title={owner ? 'Edit rental owner' : 'Add rental owner'} size="lg" onClose={onClose} initial={owner ?? { is_company: 0 }}
      fields={[
        { name: 'is_company', label: 'Company', type: 'checkbox', help: 'This owner is a company' },
        { name: 'company_name', label: 'Company name', show: (v) => !!v.is_company },
        { name: 'first_name', label: 'First name' },
        { name: 'last_name', label: 'Last name' },
        { name: 'email', label: 'Email', type: 'email' },
        { name: 'phone', label: 'Phone', type: 'tel' },
        { name: 'alt_phone', label: 'Alternate phone', type: 'tel' },
        ...addressFields(),
        { name: 's', type: 'section', label: 'Management agreement & tax' },
        { name: 'management_agreement_start', label: 'Agreement start', type: 'date' },
        { name: 'management_agreement_end', label: 'Agreement end', type: 'date' },
        { name: 'tax_id', label: 'Taxpayer ID (SSN/EIN)' },
        { name: 'notes', label: 'Notes', type: 'textarea' },
      ]}
      onSubmit={async (v) => { const id = await api.owners.save(v); if (!owner) navigate(`/rentals/owners/${id}`); }} />
  );
}

export const contactFields: FieldDef[] = [
  { name: 'first_name', label: 'First name', required: true },
  { name: 'last_name', label: 'Last name' },
  { name: 'email', label: 'Email', type: 'email' },
  { name: 'phone', label: 'Phone', type: 'tel' },
  { name: 'alt_email', label: 'Alternate email', type: 'email' },
  { name: 'alt_phone', label: 'Alternate phone', type: 'tel' },
  { name: 'date_of_birth', label: 'Date of birth', type: 'date' },
  ...addressFields(),
  { name: 's', type: 'section', label: 'Emergency contact & other' },
  { name: 'emergency_name', label: 'Emergency contact name' },
  { name: 'emergency_phone', label: 'Emergency contact phone', type: 'tel' },
  { name: 'vehicles', label: 'Vehicles', placeholder: 'Make, model, plate' },
  { name: 'pets', label: 'Pets' },
  { name: 'notes', label: 'Notes', type: 'textarea' },
];

export function ContactModal({ onClose, contact, title }: { onClose: () => void; contact: any; title?: string }) {
  return <FormModal title={title || 'Edit contact'} size="lg" onClose={onClose} initial={contact} fields={contactFields} onSubmit={(v) => api.tenants.save(v)} />;
}

// ---------------- vendors / tasks / work orders ----------------

export function VendorModal({ onClose, vendor }: { onClose: () => void; vendor?: any }) {
  const navigate = useNavigate();
  const { settings } = useSession();
  return (
    <FormModal title={vendor ? 'Edit vendor' : 'Add vendor'} size="lg" onClose={onClose} initial={vendor ?? {}}
      fields={[
        { name: 'company_name', label: 'Company name', span: 2 },
        { name: 'category', label: 'Category', type: 'select', options: settings.vendor_categories || [] },
        { name: 'first_name', label: 'Contact first name' },
        { name: 'last_name', label: 'Contact last name' },
        { name: 'email', label: 'Email', type: 'email' },
        { name: 'phone', label: 'Phone', type: 'tel' },
        { name: 'alt_phone', label: 'Alternate phone', type: 'tel' },
        { name: 'website', label: 'Website' },
        ...addressFields(),
        { name: 's', type: 'section', label: 'Accounting & compliance' },
        { name: 'default_gl_account_id', label: 'Default expense account', type: 'account', types: ['Expense'] },
        { name: 'account_number', label: 'Account # with vendor' },
        { name: 'tax_id', label: 'Taxpayer ID' },
        { name: 'is_1099', label: '1099', type: 'checkbox', help: 'Eligible for a 1099-NEC' },
        { name: 'insurance_provider', label: 'Insurance provider' },
        { name: 'insurance_policy', label: 'Policy #' },
        { name: 'insurance_expiration', label: 'Insurance expiration', type: 'date' },
        { name: 'notes', label: 'Notes', type: 'textarea' },
      ]}
      onSubmit={async (v) => { const id = await api.vendors.save(v); if (!vendor) navigate(`/maintenance/vendors/${id}`); }} />
  );
}

export function TaskModal({ onClose, task, defaults }: { onClose: () => void; task?: any; defaults?: any }) {
  const navigate = useNavigate();
  const { settings, user } = useSession();
  return (
    <FormModal title={task ? 'Edit task' : 'New task'} size="lg" onClose={onClose} initial={task ?? { task_type: 'To do', priority: 'Normal', status: 'New', assigned_user_id: user.id, category: 'General', ...defaults }}
      fields={[
        { name: 'task_type', label: 'Type', type: 'select', options: ['To do', 'Resident request', 'Rental owner request', 'Contact request'], required: true },
        { name: 'category', label: 'Category', type: 'select', options: settings.task_categories || [] },
        { name: 'subject', label: 'Subject', required: true, span: 3 },
        { name: 'description', label: 'Description', type: 'textarea' },
        { name: 'property_id', label: 'Property', type: 'property' },
        { name: 'unit_id', label: 'Unit', type: 'unit', propertyField: 'property_id' },
        { name: 'requested_by_contact_id', label: 'Requested by', type: 'contact', show: (v) => v.task_type === 'Resident request' || v.task_type === 'Contact request' },
        { name: 'requested_by_owner_id', label: 'Requested by owner', type: 'owner', show: (v) => v.task_type === 'Rental owner request' },
        { name: 'assigned_user_id', label: 'Assigned to', type: 'user', placeholder: 'Unassigned' },
        { name: 'status', label: 'Status', type: 'select', options: ['New', 'In progress', 'Completed', 'Deferred', 'Closed'], required: true },
        { name: 'priority', label: 'Priority', type: 'select', options: ['Low', 'Normal', 'High'], required: true },
        { name: 'due_date', label: 'Due date', type: 'date' },
        { name: 'recurrence', label: 'Repeats', type: 'select', options: ['None', 'Daily', 'Weekly', 'Monthly', 'Quarterly', 'Yearly'], placeholder: 'Does not repeat' },
        { name: 'entry_permission', label: 'Entry permission', type: 'select', options: ['Entry allowed', 'Call before entering', 'Do not enter'], show: (v) => v.task_type === 'Resident request' },
      ]}
      onSubmit={async (v) => { const id = await api.tasks.save(v); if (!task) navigate(`/tasks/${id}`); }} />
  );
}

export function WorkOrderModal({ onClose, wo, defaults }: { onClose: () => void; wo?: any; defaults?: any }) {
  const navigate = useNavigate();
  const [parts, setParts] = useState<any[]>(wo?.parts ?? []);
  return (
    <FormModal title={wo ? `Edit work order #${wo.id}` : 'New work order'} size="lg" onClose={onClose} initial={wo ?? { status: 'New', priority: 'Normal', entry_allowed: 'Yes', ...defaults }}
      fields={[
        { name: 'title', label: 'Work to be performed', required: true, span: 3 },
        { name: 'description', label: 'Description', type: 'textarea' },
        { name: 'property_id', label: 'Property', type: 'property', required: true },
        { name: 'unit_id', label: 'Unit', type: 'unit', propertyField: 'property_id' },
        { name: 'vendor_id', label: 'Vendor', type: 'vendor', placeholder: 'Unassigned' },
        { name: 'status', label: 'Status', type: 'select', options: ['New', 'In progress', 'Completed', 'Deferred', 'Closed', 'Cancelled'], required: true },
        { name: 'priority', label: 'Priority', type: 'select', options: ['Low', 'Normal', 'High'], required: true },
        { name: 'due_date', label: 'Due date', type: 'date' },
        { name: 'scheduled_date', label: 'Scheduled date', type: 'date' },
        { name: 'entry_allowed', label: 'Entry allowed', type: 'select', options: ['Yes', 'No', 'Call first'] },
        { name: 'invoice_number', label: 'Vendor invoice #' },
        { name: 'entry_notes', label: 'Entry notes', type: 'textarea' },
        { name: 'vendor_notes', label: 'Notes to vendor', type: 'textarea' },
      ]}
      onSubmit={async (v) => { const id = await api.workOrders.save({ ...v, parts }); if (!wo) navigate(`/maintenance/work-orders/${id}`); }}>
      {() => (
        <div style={{ marginTop: 16 }}>
          <div className="row" style={{ marginBottom: 6 }}><b>Parts & labor</b><div className="spacer" /><button type="button" className="btn sm" onClick={() => setParts([...parts, { quantity: 1 }])}><Icon name="plus" size={14} /> Add line</button></div>
          {parts.length > 0 && (
            <table className="tbl lines-table">
              <thead><tr><th>Description</th><th style={{ width: 80 }}>Qty</th><th style={{ width: 140 }}>Unit price</th><th style={{ width: 220 }}>Account</th><th style={{ width: 110 }} className="num">Total</th><th style={{ width: 40 }} /></tr></thead>
              <tbody>
                {parts.map((p, i) => {
                  const upd = (k: string, x: any) => setParts(parts.map((q, j) => (j === i ? { ...q, [k]: x } : q)));
                  return (
                    <tr key={i}>
                      <td><input value={p.description || ''} onChange={(e) => upd('description', e.target.value)} /></td>
                      <td><input type="number" value={p.quantity ?? 1} onChange={(e) => upd('quantity', Number(e.target.value))} /></td>
                      <td><MoneyInput value={p.unit_price_cents} onChange={(c) => upd('unit_price_cents', c)} /></td>
                      <td><EntitySelect source="account" types={['Expense']} value={p.gl_account_id} onChange={(x) => upd('gl_account_id', x)} placeholder="Vendor default" /></td>
                      <td className="num"><Money cents={Math.round((p.quantity || 0) * (p.unit_price_cents || 0))} /></td>
                      <td><button type="button" className="icon-btn" onClick={() => setParts(parts.filter((_, j) => j !== i))}><Icon name="trash" size={16} /></button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}
    </FormModal>
  );
}

export function ApplicantModal({ onClose, applicant, unit_id }: { onClose: () => void; applicant?: any; unit_id?: number }) {
  const navigate = useNavigate();
  return (
    <FormModal title={applicant ? 'Edit application' : 'New rental application'} size="lg" onClose={onClose}
      initial={applicant ?? { unit_id, status: 'New', application_date: today() }}
      fields={[
        { name: 's0', type: 'section', label: 'Applicant' },
        { name: 'c_first_name', label: 'First name', required: !applicant },
        { name: 'c_last_name', label: 'Last name' },
        { name: 'c_email', label: 'Email', type: 'email' },
        { name: 'c_phone', label: 'Phone', type: 'tel' },
        { name: 's1', type: 'section', label: 'Application' },
        { name: 'unit_id', label: 'Unit applying for', type: 'unit' },
        { name: 'application_date', label: 'Application date', type: 'date' },
        { name: 'desired_move_in', label: 'Desired move-in', type: 'date' },
        { name: 'status', label: 'Status', type: 'select', options: ['New', 'Undecided', 'Approved', 'Rejected', 'Cancelled'] },
        { name: 'employer', label: 'Employer' },
        { name: 'monthly_income_cents', label: 'Monthly income', type: 'money' },
        { name: 'current_address', label: 'Current address', span: 2 },
        { name: 'current_landlord', label: 'Current landlord' },
        { name: 'current_landlord_phone', label: 'Landlord phone', type: 'tel' },
        { name: 'current_rent_cents', label: 'Current rent', type: 'money' },
        { name: 'application_fee_cents', label: 'Application fee', type: 'money', show: () => !applicant },
        { name: 'application_fee_paid', label: 'Fee paid', type: 'checkbox', help: 'Record the application fee as received', show: () => !applicant },
        { name: 'notes', label: 'Notes', type: 'textarea' },
      ].filter((f) => !applicant || !f.name.startsWith('c_')) as FieldDef[]}
      onSubmit={async (v) => {
        const contact = Object.fromEntries(Object.entries(v).filter(([k]) => k.startsWith('c_')).map(([k, x]) => [k.slice(2), x]));
        const id = await api.applicants.save({ ...v, contact: applicant ? undefined : contact, contact_id: applicant?.contact_id });
        if (!applicant) navigate(`/leasing/applicants/${id}`);
      }} />
  );
}

// ---------------- accounting entry ----------------

interface Line { gl_account_id?: number | null; property_id?: number | null; unit_id?: number | null; amount_cents?: number; memo?: string; debit?: number; credit?: number }

function LinesEditor({ lines, setLines, accountTypes, journal }: { lines: Line[]; setLines: (l: Line[]) => void; accountTypes?: string[]; journal?: boolean }) {
  const upd = (i: number, k: string, x: any) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: x } : l)));
  const total = lines.reduce((s, l) => s + (l.amount_cents || 0), 0);
  const dr = lines.reduce((s, l) => s + (l.debit || 0), 0), cr = lines.reduce((s, l) => s + (l.credit || 0), 0);
  return (
    <div>
      <table className="tbl lines-table">
        <thead><tr><th style={{ width: '28%' }}>Account</th><th style={{ width: '20%' }}>Property</th><th style={{ width: '14%' }}>Unit</th><th>Memo</th>{journal ? <><th style={{ width: 120 }}>Debit</th><th style={{ width: 120 }}>Credit</th></> : <th style={{ width: 130 }}>Amount</th>}<th style={{ width: 36 }} /></tr></thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td><EntitySelect source="account" types={accountTypes} value={l.gl_account_id} onChange={(x) => upd(i, 'gl_account_id', x)} /></td>
              <td><EntitySelect source="property" value={l.property_id} onChange={(x) => setLines(lines.map((q, j) => (j === i ? { ...q, property_id: x, unit_id: null } : q)))} placeholder={journal ? 'Company' : 'Select…'} /></td>
              <td><EntitySelect source="unit" propertyId={l.property_id} value={l.unit_id} onChange={(x) => upd(i, 'unit_id', x)} placeholder="—" disabled={!l.property_id} /></td>
              <td><input value={l.memo || ''} onChange={(e) => upd(i, 'memo', e.target.value)} /></td>
              {journal
                ? <><td><MoneyInput value={l.debit} onChange={(c) => setLines(lines.map((q, j) => (j === i ? { ...q, debit: c, credit: c ? 0 : q.credit } : q)))} /></td><td><MoneyInput value={l.credit} onChange={(c) => setLines(lines.map((q, j) => (j === i ? { ...q, credit: c, debit: c ? 0 : q.debit } : q)))} /></td></>
                : <td><MoneyInput value={l.amount_cents} onChange={(c) => upd(i, 'amount_cents', c)} /></td>}
              <td><button type="button" className="icon-btn" onClick={() => setLines(lines.filter((_, j) => j !== i))} disabled={lines.length <= 1}><Icon name="trash" size={16} /></button></td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr><td colSpan={4}><button type="button" className="btn sm" onClick={() => setLines([...lines, { property_id: lines.at(-1)?.property_id }])}><Icon name="plus" size={14} /> Add line</button></td>
            {journal ? <><td className="num"><Money cents={dr} /></td><td className="num"><Money cents={cr} /></td></> : <td className="num"><Money cents={total} /></td>}<td /></tr>
          {journal && dr !== cr && <tr><td colSpan={7} className="danger-text">Out of balance by {fmtMoney(Math.abs(dr - cr))}</td></tr>}
        </tfoot>
      </table>
    </div>
  );
}

export function BillModal({ onClose, bill, defaults }: { onClose: () => void; bill?: any; defaults?: any }) {
  const navigate = useNavigate();
  const [h, setH] = useState<any>(bill ? { ...bill.transaction } : { date: today(), due_date: addDays(today(), 30), ...defaults });
  const [lines, setLines] = useState<Line[]>(bill ? bill.lines.filter((l: any) => l.amount_cents > 0).map((l: any) => ({ gl_account_id: l.gl_account_id, property_id: l.property_id, unit_id: l.unit_id, amount_cents: l.amount_cents, memo: l.memo })) : [{ property_id: defaults?.property_id }]);
  const vendors = useOptions('vendor');
  const set = (k: string, x: any) => setH((s: any) => ({ ...s, [k]: x }));
  const { err, busy, submit } = useSubmit(onClose, (id) => !bill && navigate(`/accounting/bills/${id}`));
  const save = () => submit(() => {
    const payload = { id: bill?.transaction.id, vendor_id: h.vendor_id, date: h.date, due_date: h.due_date, reference: h.reference, memo: h.memo, lines: lines.map((l) => ({ ...l, amount_cents: l.amount_cents || 0 })) as any };
    return bill ? api.bills.update(payload) : api.bills.create(payload);
  }, bill ? 'Bill updated' : 'Bill saved');
  return (
    <Modal title={bill ? 'Edit bill' : 'Enter bill'} size="xl" onClose={onClose} footer={<Foot onClose={onClose} busy={busy} onSave={save} label="Save bill" />}>
      {err && <div className="alert">{err}</div>}
      <div className="form-grid cols3" style={{ marginBottom: 16 }}>
        <Field label="Vendor" required><Select value={h.vendor_id} placeholder="Select vendor…" options={vendors} onChange={(x) => {
          set('vendor_id', x);
          const def = vendors.find((v) => v.value === x)?.raw?.default_gl_account_id;
          if (def) setLines(lines.map((l) => ({ ...l, gl_account_id: l.gl_account_id || def })));
        }} /></Field>
        <Field label="Bill date" required><DateInput value={h.date} onChange={(d) => set('date', d)} /></Field>
        <Field label="Due date" required><DateInput value={h.due_date} onChange={(d) => set('due_date', d)} /></Field>
        <Field label="Reference / invoice #"><input value={h.reference || ''} onChange={(e) => set('reference', e.target.value)} /></Field>
        <Field label="Memo" className="span2"><input value={h.memo || ''} onChange={(e) => set('memo', e.target.value)} /></Field>
      </div>
      <LinesEditor lines={lines} setLines={setLines} accountTypes={['Expense', 'Asset', 'Liability']} />
    </Modal>
  );
}

export function CheckModal({ onClose }: { onClose: () => void }) {
  const [h, setH] = useState<any>({ date: today(), payee_type: 'vendor' });
  const [lines, setLines] = useState<Line[]>([{}]);
  const set = (k: string, x: any) => setH((s: any) => ({ ...s, [k]: x }));
  const { err, busy, submit } = useSubmit(onClose);
  const save = () => submit(() => api.banking.check({ ...h, lines: lines as any }), 'Check recorded');
  return (
    <Modal title="Write check / record expense" size="xl" onClose={onClose} footer={<Foot onClose={onClose} busy={busy} onSave={save} label="Record check" />}>
      {err && <div className="alert">{err}</div>}
      <div className="form-grid cols3" style={{ marginBottom: 16 }}>
        <Field label="Bank account" required><EntitySelect source="bank" value={h.bank_account_id} onChange={(x) => set('bank_account_id', x)} /></Field>
        <Field label="Date" required><DateInput value={h.date} onChange={(d) => set('date', d)} /></Field>
        <Field label="Check # (blank = next number)"><input value={h.reference || ''} onChange={(e) => set('reference', e.target.value)} /></Field>
        <Field label="Payee type"><Select value={h.payee_type} options={[{ value: 'vendor', label: 'Vendor' }, { value: 'owner', label: 'Rental owner' }, { value: 'other', label: 'Other' }]} onChange={(x) => set('payee_type', x)} /></Field>
        {h.payee_type === 'vendor' && <Field label="Vendor"><EntitySelect source="vendor" value={h.vendor_id} onChange={(x) => set('vendor_id', x)} /></Field>}
        {h.payee_type === 'owner' && <Field label="Owner"><EntitySelect source="owner" value={h.owner_id} onChange={(x) => set('owner_id', x)} /></Field>}
        {h.payee_type === 'other' && <Field label="Payee name"><input value={h.payee || ''} onChange={(e) => set('payee', e.target.value)} /></Field>}
        <Field label="Memo"><input value={h.memo || ''} onChange={(e) => set('memo', e.target.value)} /></Field>
      </div>
      <LinesEditor lines={lines} setLines={setLines} accountTypes={['Expense', 'Asset', 'Liability', 'Equity']} />
    </Modal>
  );
}

export function JournalModal({ onClose }: { onClose: () => void }) {
  const [h, setH] = useState<any>({ date: today() });
  const [lines, setLines] = useState<Line[]>([{}, {}]);
  const { err, busy, submit } = useSubmit(onClose);
  const save = () => submit(() => api.transactions.journalEntry({ ...h, lines: lines.map((l) => ({ gl_account_id: l.gl_account_id!, property_id: l.property_id, unit_id: l.unit_id, memo: l.memo, amount_cents: (l.debit || 0) - (l.credit || 0) })) }), 'Journal entry posted');
  return (
    <Modal title="Journal entry" size="xl" onClose={onClose} footer={<Foot onClose={onClose} busy={busy} onSave={save} label="Post entry" />}>
      {err && <div className="alert">{err}</div>}
      <div className="form-grid cols3" style={{ marginBottom: 16 }}>
        <Field label="Date" required><DateInput value={h.date} onChange={(d) => setH({ ...h, date: d })} /></Field>
        <Field label="Reference"><input value={h.reference || ''} onChange={(e) => setH({ ...h, reference: e.target.value })} /></Field>
        <Field label="Memo"><input value={h.memo || ''} onChange={(e) => setH({ ...h, memo: e.target.value })} /></Field>
      </div>
      <LinesEditor lines={lines} setLines={setLines} journal />
    </Modal>
  );
}

export function TransferModal({ onClose }: { onClose: () => void }) {
  return (
    <FormModal title="Bank transfer" onClose={onClose} submitLabel="Record transfer" initial={{ date: today() }}
      fields={[
        { name: 'from_account_id', label: 'From account', type: 'bank', required: true },
        { name: 'to_account_id', label: 'To account', type: 'bank', required: true },
        { name: 'amount_cents', label: 'Amount', type: 'money', required: true },
        { name: 'date', label: 'Date', type: 'date', required: true },
        { name: 'property_id', label: 'Property', type: 'property', placeholder: 'Company level' },
        { name: 'memo', label: 'Memo' },
      ]}
      onSubmit={(v) => api.banking.transfer(v)} />
  );
}

export function OwnerFundsModal({ onClose, kind, defaults }: { onClose: () => void; kind: 'contribution' | 'distribution'; defaults?: any }) {
  return (
    <FormModal title={kind === 'contribution' ? 'Owner contribution' : 'Owner distribution'} onClose={onClose} submitLabel="Record" initial={{ date: today(), payment_method: 'Check', ...defaults }}
      fields={[
        { name: 'owner_id', label: 'Rental owner', type: 'owner', required: true },
        { name: 'property_id', label: 'Property', type: 'rentalProperty', required: true },
        { name: 'bank_account_id', label: 'Bank account', type: 'bank', required: true },
        { name: 'amount_cents', label: 'Amount', type: 'money', required: true },
        { name: 'date', label: 'Date', type: 'date', required: true },
        { name: 'payment_method', label: 'Method', type: 'select', options: PAYMENT_METHODS, show: () => kind === 'distribution' },
        { name: 'reference', label: 'Reference / check #' },
        { name: 'memo', label: 'Memo' },
      ]}
      onSubmit={(v) => (kind === 'contribution' ? api.banking.ownerContribution(v) : api.banking.ownerDistribution(v))} />
  );
}

export function RecurringModal({ onClose, item, defaults }: { onClose: () => void; item?: any; defaults?: any }) {
  const kind = item?.kind || defaults?.kind || 'Charge';
  return (
    <FormModal title={item ? 'Edit recurring transaction' : `New recurring ${kind.toLowerCase()}`} onClose={onClose} initial={item ?? { kind, frequency: 'Monthly', next_date: addMonths(today().slice(0, 8) + '01', 1), ...defaults }}
      fields={[
        { name: 'kind', label: 'Type', type: 'select', options: ['Charge', 'Credit', 'Bill'], required: true, disabled: !!item },
        { name: 'lease_id', label: 'Lease', type: 'lease', show: (v) => v.kind !== 'Bill' && !v.ownership_account_id, span: 2 },
        { name: 'vendor_id', label: 'Vendor', type: 'vendor', show: (v) => v.kind === 'Bill', required: kind === 'Bill' },
        { name: 'property_id', label: 'Property', type: 'property', show: (v) => v.kind === 'Bill' },
        { name: 'gl_account_id', label: 'Account', type: 'account', required: true, span: 2 },
        { name: 'amount_cents', label: 'Amount', type: 'money', required: true },
        { name: 'frequency', label: 'Frequency', type: 'select', options: FREQUENCIES, required: true },
        { name: 'next_date', label: 'Next date', type: 'date', required: true },
        { name: 'end_date', label: 'End date', type: 'date' },
        { name: 'post_days_in_advance', label: 'Post days in advance', type: 'number' },
        { name: 'memo', label: 'Memo', span: 2 },
      ]}
      onSubmit={(v) => api.recurring.save(v)} />
  );
}

export function ChangePasswordModal({ onClose }: { onClose: () => void }) {
  return (
    <FormModal title="Change password" size="sm" onClose={onClose} submitLabel="Change password"
      fields={[{ name: 'current', label: 'Current password', type: 'password', required: true, span: 3 }, { name: 'next', label: 'New password', type: 'password', required: true, span: 3, help: 'At least 8 characters' }, { name: 'confirm', label: 'Confirm new password', type: 'password', required: true, span: 3 }]}
      validate={(v) => (v.next !== v.confirm ? 'Passwords do not match' : null)}
      onSubmit={(v) => api.auth.changePassword(v)} />
  );
}

export function GlobalModals({ name, props, onClose }: { name: string; props?: any; onClose: () => void }) {
  const p = { ...(props || {}), onClose };
  switch (name) {
    case 'payment': return <PaymentModal {...p} />;
    case 'charge': return <ChargeModal {...p} />;
    case 'credit': return <CreditModal {...p} />;
    case 'lease': return <LeaseModal {...p} />;
    case 'property': return <PropertyModal {...p} />;
    case 'owner': return <OwnerModal {...p} />;
    case 'bill': return <BillModal {...p} />;
    case 'check': return <CheckModal {...p} />;
    case 'transfer': return <TransferModal {...p} />;
    case 'journal': return <JournalModal {...p} />;
    case 'ownerContribution': return <OwnerFundsModal kind="contribution" {...p} />;
    case 'ownerDistribution': return <OwnerFundsModal kind="distribution" {...p} />;
    case 'task': return <TaskModal {...p} />;
    case 'workOrder': return <WorkOrderModal {...p} />;
    case 'vendor': return <VendorModal {...p} />;
    case 'applicant': return <ApplicantModal {...p} />;
    case 'changePassword': return <ChangePasswordModal {...p} />;
    default: return null;
  }
}

export { useSubmit, Foot, LinesEditor, useMemo };
