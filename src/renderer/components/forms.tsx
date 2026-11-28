import React, { useEffect, useMemo, useState } from 'react';
import { api, onMutation } from '../api';
import { DateInput, Field, Modal, MoneyInput, Select, useToast, type Option } from './ui';
import { today } from '../../core/util';

// ---------------- option sources with cache ----------------
const cache = new Map<string, Promise<any[]>>();
onMutation(() => cache.clear());
function cached(key: string, fn: () => Promise<any[]>) {
  if (!cache.has(key)) cache.set(key, fn().catch((e) => { cache.delete(key); throw e; }));
  return cache.get(key)!;
}

export type Source = 'property' | 'rentalProperty' | 'association' | 'unit' | 'lease' | 'leaseAll' | 'account' | 'bank' | 'vendor' | 'user' | 'owner' | 'tenant' | 'contact' | 'ownershipAccount' | 'budget';

export function loadOptions(src: Source, p: { types?: string[]; property_id?: number | null } = {}): Promise<{ value: number; label: string; raw?: any }[]> {
  switch (src) {
    case 'property': return cached('prop', () => api.properties.options({})).then((r) => r.map((x) => ({ value: x.id, label: x.name, raw: x })));
    case 'rentalProperty': return cached('rprop', () => api.properties.options({ category: 'Rentals' })).then((r) => r.map((x) => ({ value: x.id, label: x.name, raw: x })));
    case 'association': return cached('aprop', () => api.properties.options({ category: 'Association' })).then((r) => r.map((x) => ({ value: x.id, label: x.name, raw: x })));
    case 'unit': return cached('units', () => api.units.list({})).then((r) => r.filter((u) => !p.property_id || u.property_id === p.property_id).map((u) => ({ value: u.id, label: p.property_id ? u.unit_number : `${u.property_name} - ${u.unit_number}`, raw: u })));
    case 'lease': return cached('leases', () => api.leases.options({})).then((r) => r.map((x) => ({ value: x.id, label: x.name })));
    case 'leaseAll': return cached('leasesAll', () => api.leases.options({ status: 'All' })).then((r) => r.map((x) => ({ value: x.id, label: x.name })));
    case 'account': return cached('gl:' + (p.types || []).join(','), () => api.glAccounts.options({ types: p.types })).then((r) => r.map((x) => ({ value: x.id, label: x.label, raw: x })));
    case 'bank': return cached('bank', () => api.glAccounts.options({ bank: true })).then((r) => r.map((x) => ({ value: x.id, label: x.label, raw: x })));
    case 'vendor': return cached('vendors', () => api.vendors.options()).then((r) => r.map((x) => ({ value: x.id, label: x.name, raw: x })));
    case 'user': return cached('users', () => api.users.list()).then((r) => r.filter((u: any) => u.is_active).map((u: any) => ({ value: u.id, label: `${u.first_name} ${u.last_name}` })));
    case 'owner': return cached('owners', () => api.owners.options()).then((r) => r.map((x) => ({ value: x.id, label: x.name })));
    case 'tenant': return cached('tenants', () => api.tenants.options({ kind: 'Tenant' })).then((r) => r.map((x) => ({ value: x.id, label: x.name + (x.email ? ` (${x.email})` : '') })));
    case 'contact': return cached('contacts', () => api.tenants.options({})).then((r) => r.map((x) => ({ value: x.id, label: x.name })));
    case 'ownershipAccount': return cached('oa', () => api.ownershipAccounts.options()).then((r) => r.map((x) => ({ value: x.id, label: x.name })));
    case 'budget': return cached('budgets', () => api.budgets.list()).then((r) => r.map((x: any) => ({ value: x.id, label: `${x.name} (${x.fiscal_year})` })));
  }
}

export function useOptions(src: Source, p: { types?: string[]; property_id?: number | null } = {}) {
  const [opts, setOpts] = useState<{ value: number; label: string; raw?: any }[]>([]);
  const key = `${src}|${(p.types || []).join(',')}|${p.property_id ?? ''}`;
  useEffect(() => {
    let alive = true;
    const load = () => loadOptions(src, p).then((o) => alive && setOpts(o)).catch(() => undefined);
    load();
    const off = onMutation(() => setTimeout(load, 0));
    return () => { alive = false; off(); };
  }, [key]);
  return opts;
}

export function EntitySelect({ source, value, onChange, placeholder = 'Select…', types, propertyId, disabled, id }: { source: Source; value: any; onChange: (v: number | null, raw?: any) => void; placeholder?: string; types?: string[]; propertyId?: number | null; disabled?: boolean; id?: string }) {
  const opts = useOptions(source, { types, property_id: propertyId });
  return <Select id={id} disabled={disabled} value={value} placeholder={placeholder} options={opts} onChange={(v) => onChange(v, opts.find((o) => o.value === v)?.raw)} />;
}

// ---------------- declarative forms ----------------
export interface FieldDef {
  name: string;
  label?: string;
  type?: 'text' | 'email' | 'tel' | 'number' | 'money' | 'date' | 'textarea' | 'select' | 'checkbox' | 'percent' | 'password' | 'section' | Source;
  required?: boolean;
  options?: Option[];
  span?: 1 | 2 | 3;
  help?: string;
  placeholder?: string;
  show?: (v: any) => boolean;
  types?: string[]; // account filter
  propertyField?: string; // for unit picker: filter by this property field
  disabled?: boolean;
  min?: number; max?: number; step?: number;
}

const SOURCES = new Set(['property', 'rentalProperty', 'association', 'unit', 'lease', 'leaseAll', 'account', 'bank', 'vendor', 'user', 'owner', 'tenant', 'contact', 'ownershipAccount', 'budget']);

export function FormFields({ fields, values, set, cols = 2 }: { fields: FieldDef[]; values: any; set: (name: string, v: any) => void; cols?: 2 | 3 }) {
  return (
    <div className={`form-grid ${cols === 3 ? 'cols3' : ''}`}>
      {fields.filter((f) => !f.show || f.show(values)).map((f) => {
        if (f.type === 'section') return <div key={f.name} className="form-section">{f.label}</div>;
        const span = f.span === 3 || f.type === 'textarea' ? 'span3' : f.span === 2 ? 'span2' : '';
        const id = `f-${f.name}`;
        const v = values[f.name];
        let input: React.ReactNode;
        const t = f.type || 'text';
        if (t === 'money') input = <MoneyInput id={id} value={v} onChange={(c) => set(f.name, c)} disabled={f.disabled} />;
        else if (t === 'date') input = <DateInput id={id} value={v} onChange={(d) => set(f.name, d)} disabled={f.disabled} />;
        else if (t === 'textarea') input = <textarea id={id} value={v ?? ''} placeholder={f.placeholder} onChange={(e) => set(f.name, e.target.value)} disabled={f.disabled} />;
        else if (t === 'select') input = <Select id={id} value={v} options={f.options || []} placeholder={f.required ? undefined : f.placeholder ?? ''} onChange={(x) => set(f.name, x)} disabled={f.disabled} />;
        else if (t === 'checkbox') input = <label className="check"><input id={id} type="checkbox" checked={!!v} onChange={(e) => set(f.name, e.target.checked ? 1 : 0)} disabled={f.disabled} /> {f.help}</label>;
        else if (SOURCES.has(t)) input = <EntitySelect id={id} source={t as Source} value={v} types={f.types} propertyId={f.propertyField ? values[f.propertyField] : undefined} onChange={(x) => set(f.name, x)} disabled={f.disabled} placeholder={f.placeholder ?? 'Select…'} />;
        else if (t === 'number' || t === 'percent') input = <input id={id} type="number" value={v ?? ''} min={f.min} max={f.max} step={f.step ?? (t === 'percent' ? 0.01 : 'any')} onChange={(e) => set(f.name, e.target.value === '' ? null : Number(e.target.value))} disabled={f.disabled} />;
        else input = <input id={id} type={t} value={v ?? ''} placeholder={f.placeholder} onChange={(e) => set(f.name, e.target.value)} disabled={f.disabled} autoComplete="off" />;
        return <Field key={f.name} label={t === 'checkbox' ? f.label : f.label} required={f.required} help={t === 'checkbox' ? undefined : f.help} className={span}>{input}</Field>;
      })}
    </div>
  );
}

export function useForm<T extends Record<string, any>>(initial: T) {
  const [values, setValues] = useState<T>(initial);
  const set = (name: string, v: any) => setValues((s) => ({ ...s, [name]: v }));
  return { values, set, setValues };
}

/** Modal with a declarative form; resolves submit errors inline. */
export function FormModal({ title, fields, initial, onSubmit, onClose, submitLabel = 'Save', size, cols, intro, children, validate }: {
  title: string; fields: FieldDef[]; initial?: any; onSubmit: (v: any) => Promise<any>; onClose: () => void; submitLabel?: string; size?: 'sm' | 'lg' | 'xl'; cols?: 2 | 3; intro?: React.ReactNode; children?: (values: any, set: (k: string, v: any) => void) => React.ReactNode; validate?: (v: any) => string | null;
}) {
  const defaults = useMemo(() => {
    const d: any = {};
    for (const f of fields) if (f.type === 'date' && f.required && !(initial && f.name in initial)) d[f.name] = today();
    return { ...d, ...(initial || {}) };
  }, []);
  const { values, set } = useForm(defaults);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    for (const f of fields) {
      if (f.required && (!f.show || f.show(values)) && (values[f.name] === undefined || values[f.name] === null || values[f.name] === '')) { setErr(`${f.label} is required`); return; }
    }
    const v = validate?.(values);
    if (v) { setErr(v); return; }
    setBusy(true);
    setErr(null);
    try {
      await onSubmit(values);
      toast('Saved');
      onClose();
    } catch (ex: any) {
      setErr(ex?.message || String(ex));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={title} onClose={onClose} size={size} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={() => submit()}>{busy ? 'Saving…' : submitLabel}</button></>}>
      <form onSubmit={submit}>
        {err && <div className="alert">{err}</div>}
        {intro}
        <FormFields fields={fields} values={values} set={set} cols={cols} />
        {children?.(values, set)}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

export const US_STATES = ['AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY'];

export const addressFields = (prefix = ''): FieldDef[] => [
  { name: `${prefix}address1`, label: 'Street address', span: 2 },
  { name: `${prefix}address2`, label: 'Address line 2', span: 2 },
  { name: `${prefix}city`, label: 'City' },
  { name: `${prefix}state`, label: 'State', type: 'select', options: US_STATES },
  { name: `${prefix}zip`, label: 'ZIP' },
];

export const PAYMENT_METHODS = ['Check', 'ACH', 'Cash', 'Money order', 'Cashier check', 'Credit card', 'Debit card', 'Other'];
export const FREQUENCIES = ['Monthly', 'Weekly', 'Every two weeks', 'Quarterly', 'Every six months', 'Yearly', 'One time'];
