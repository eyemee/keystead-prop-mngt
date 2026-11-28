import { useEffect, useState } from 'react';
import { api } from '../api';
import { Async, Badge, Card, DataTable, Field, KV, MoneyInput, PageHeader, Select, Tabs, useAction, useData } from '../components/ui';
import { FormModal } from '../components/forms';
import { useSession, can } from '../session';
import { bridge } from '../platform';
import { Icon } from '../components/Icon';

export function SettingsPage() {
  const [tab, setTab] = useState('Company');
  const { user } = useSession();
  const admin = can(user, 'admin');
  return (
    <>
      <PageHeader title="Settings" sub={admin ? 'Company-wide configuration' : 'Only administrators can change settings'} />
      <Tabs tabs={['Company', 'Users', 'Rent & late fees', 'Lists', 'Email (SMTP)', 'Data & backup', 'Audit log']} value={tab} onChange={setTab} />
      {tab === 'Company' && <SettingsForm keys={['company_name', 'company_email', 'company_phone', 'company_address', 'default_payment_method', 'expiring_lease_window_days']} />}
      {tab === 'Users' && <Users />}
      {tab === 'Rent & late fees' && <LateFees />}
      {tab === 'Lists' && <Lists />}
      {tab === 'Email (SMTP)' && <SettingsForm keys={['smtp_host', 'smtp_port', 'smtp_secure', 'smtp_user', 'smtp_pass', 'smtp_from']} intro="Configure an SMTP server (e.g. Microsoft 365, Gmail with an app password) to deliver emails. Without SMTP, emails are saved to the communication log only." />}
      {tab === 'Data & backup' && <DataBackup />}
      {tab === 'Audit log' && <Audit />}
    </>
  );
}

const LABELS: Record<string, { label: string; type?: string; options?: string[]; help?: string }> = {
  company_name: { label: 'Company name' }, company_email: { label: 'Company email' }, company_phone: { label: 'Company phone' }, company_address: { label: 'Company mailing address' },
  default_payment_method: { label: 'Default payment method', type: 'select', options: ['Check', 'ACH', 'Cash', 'Money order', 'Credit card'] },
  expiring_lease_window_days: { label: 'Expiring lease window (days)', type: 'number' },
  smtp_host: { label: 'SMTP host', help: 'e.g. smtp.office365.com' }, smtp_port: { label: 'Port', type: 'number' }, smtp_secure: { label: 'Use SSL/TLS (port 465)', type: 'checkbox' },
  smtp_user: { label: 'Username' }, smtp_pass: { label: 'Password', type: 'password' }, smtp_from: { label: 'From address' },
};

function SettingsForm({ keys, intro }: { keys: string[]; intro?: string }) {
  const { settings, refresh, user } = useSession();
  const [v, setV] = useState<any>({});
  const { run, busy } = useAction();
  useEffect(() => setV(Object.fromEntries(keys.map((k) => [k, settings[k]]))), [settings]);
  const disabled = !can(user, 'admin');
  return (
    <Card>
      {intro && <div className="alert info">{intro}</div>}
      <div className="form-grid">
        {keys.map((k) => {
          const d = LABELS[k];
          return (
            <Field key={k} label={d.type === 'checkbox' ? undefined : d.label} help={d.help}>
              {d.type === 'select' ? <Select value={v[k]} options={d.options!} onChange={(x) => setV({ ...v, [k]: x })} disabled={disabled} />
                : d.type === 'checkbox' ? <label className="check"><input type="checkbox" checked={!!v[k]} onChange={(e) => setV({ ...v, [k]: e.target.checked })} disabled={disabled} /> {d.label}</label>
                : <input type={d.type || 'text'} value={v[k] ?? ''} onChange={(e) => setV({ ...v, [k]: d.type === 'number' ? Number(e.target.value) : e.target.value })} disabled={disabled} />}
            </Field>
          );
        })}
      </div>
      <div style={{ marginTop: 16 }}><button className="btn primary" disabled={busy || disabled} onClick={() => run(async () => { await api.settings.save(v); refresh(); }, 'Settings saved')}>Save</button></div>
    </Card>
  );
}

function LateFees() {
  const { settings, refresh, user } = useSession();
  const [v, setV] = useState<any>(settings);
  const { run, busy } = useAction();
  useEffect(() => setV(settings), [settings]);
  const disabled = !can(user, 'admin');
  return (
    <Card title="Automatic rent posting & late fees">
      <div className="form-grid">
        <label className="check span3"><input type="checkbox" checked={!!v.auto_post_recurring} onChange={(e) => setV({ ...v, auto_post_recurring: e.target.checked })} disabled={disabled} /> Automatically post recurring rent, charges and bills on their due date</label>
        <label className="check span3"><input type="checkbox" checked={!!v.rollover_to_month_to_month} onChange={(e) => setV({ ...v, rollover_to_month_to_month: e.target.checked })} disabled={disabled} /> Roll expired fixed-term leases to month-to-month</label>
        <label className="check span3"><input type="checkbox" checked={!!v.late_fee_enabled} onChange={(e) => setV({ ...v, late_fee_enabled: e.target.checked })} disabled={disabled} /> Automatically assess late fees</label>
        <Field label="Late fee type"><Select value={v.late_fee_type} options={['Flat', 'Percent']} onChange={(x) => setV({ ...v, late_fee_type: x })} disabled={disabled} /></Field>
        {v.late_fee_type === 'Percent'
          ? <Field label="Percent of monthly rent"><input type="number" value={v.late_fee_percent ?? 5} onChange={(e) => setV({ ...v, late_fee_percent: Number(e.target.value) })} disabled={disabled} /></Field>
          : <Field label="Flat late fee"><MoneyInput value={v.late_fee_amount} onChange={(c) => setV({ ...v, late_fee_amount: c })} disabled={disabled} /></Field>}
        <Field label="Grace period (days after due date)"><input type="number" value={v.late_fee_grace_days ?? 5} onChange={(e) => setV({ ...v, late_fee_grace_days: Number(e.target.value) })} disabled={disabled} /></Field>
        <Field label="Maximum late fee (0 = no cap)"><MoneyInput value={v.late_fee_max_cents} onChange={(c) => setV({ ...v, late_fee_max_cents: c })} disabled={disabled} /></Field>
      </div>
      <div className="row" style={{ marginTop: 16 }}>
        <button className="btn primary" disabled={busy || disabled} onClick={() => run(async () => { await api.settings.save({ auto_post_recurring: v.auto_post_recurring, rollover_to_month_to_month: v.rollover_to_month_to_month, late_fee_enabled: v.late_fee_enabled, late_fee_type: v.late_fee_type, late_fee_percent: v.late_fee_percent, late_fee_amount: v.late_fee_amount, late_fee_grace_days: v.late_fee_grace_days, late_fee_max_cents: v.late_fee_max_cents }); refresh(); }, 'Policies saved')}>Save policies</button>
        <button className="btn" onClick={() => run(async () => { const r = await api.system.runDaily(); return r; }, 'Daily processing complete')}><Icon name="refresh" size={16} /> Run daily processing now</button>
      </div>
    </Card>
  );
}

function Lists() {
  const { settings, refresh, user } = useSession();
  const { run } = useAction();
  const lists = [['vendor_categories', 'Vendor categories'], ['task_categories', 'Task categories'], ['file_categories', 'File categories']];
  return (
    <div className="grid g3">
      {lists.map(([k, label]) => <ListEditor key={k} label={label} items={settings[k] || []} disabled={!can(user, 'admin')} onSave={(items) => run(async () => { await api.settings.save({ [k]: items }); refresh(); }, 'Saved')} />)}
    </div>
  );
}

function ListEditor({ label, items, onSave, disabled }: { label: string; items: string[]; onSave: (i: string[]) => void; disabled: boolean }) {
  const [text, setText] = useState(items.join('\n'));
  useEffect(() => setText(items.join('\n')), [items.join('|')]);
  return (
    <Card title={label}>
      <textarea style={{ width: '100%', minHeight: 240 }} value={text} onChange={(e) => setText(e.target.value)} disabled={disabled} />
      <div className="small muted">One per line</div>
      <button className="btn primary sm" style={{ marginTop: 8 }} disabled={disabled} onClick={() => onSave(text.split('\n').map((s) => s.trim()).filter(Boolean))}>Save</button>
    </Card>
  );
}

function Users() {
  const state = useData(() => api.users.list(), []);
  const roles = useData(() => api.users.roles(), []);
  const [edit, setEdit] = useState<any>(null);
  const { user } = useSession();
  return (
    <Card title="Staff users" tight actions={can(user, 'admin') && <button className="btn primary sm" onClick={() => setEdit({ role: 'Property manager', is_active: 1 })}><Icon name="plus" size={14} /> Add user</button>}>
      <Async state={state}>
        {(rows: any[]) => <DataTable search={false} rows={rows} onRowClick={(r) => can(user, 'admin') && setEdit(r)} columns={[
          { key: 'name', label: 'Name', value: (r) => `${r.first_name} ${r.last_name}` }, { key: 'email', label: 'Email' }, { key: 'role', label: 'Role' },
          { key: 'is_active', label: 'Status', render: (r) => (r.is_active ? <Badge tone="ok">Active</Badge> : <Badge>Inactive</Badge>) },
          { key: 'last_login', label: 'Last sign-in', render: (r) => (r.last_login ? new Date(r.last_login + 'Z').toLocaleString() : 'Never') },
        ]} />}
      </Async>
      {edit && <FormModal title={edit.id ? 'Edit user' : 'Add user'} onClose={() => setEdit(null)} initial={edit} fields={[
        { name: 'first_name', label: 'First name', required: true }, { name: 'last_name', label: 'Last name', required: true },
        { name: 'email', label: 'Email', type: 'email', required: true }, { name: 'phone', label: 'Phone' },
        { name: 'role', label: 'Role', type: 'select', options: roles.data || [], required: true, help: 'Read only users cannot change data; Maintenance users cannot change accounting.' },
        { name: 'is_active', label: 'Active', type: 'checkbox', help: 'Can sign in' },
        { name: 'password', label: edit.id ? 'New password (leave blank to keep)' : 'Password', type: 'password', required: !edit.id },
      ]} onSubmit={(v) => api.users.save(v)} />}
    </Card>
  );
}

function DataBackup() {
  const info = useData(() => api.system.info(), []);
  const app = useData(() => bridge.info(), []);
  const { run } = useAction();
  return (
    <div className="grid g2">
      <Card title="Backup & restore">
        <p className="muted">A backup contains every record and uploaded file in a single portable file. Keystead also keeps an automatic daily copy for 14 days in the data folder.</p>
        <div className="row wrap">
          <button className="btn primary" onClick={() => run(() => bridge.backup(), 'Backup saved')}><Icon name="download" size={16} /> Back up now</button>
          <button className="btn" onClick={() => run(() => bridge.restore())}><Icon name="upload" size={16} /> Restore from backup…</button>
          <button className="btn" onClick={() => bridge.openDataFolder()}><Icon name="folder" size={16} /> Open data folder</button>
        </div>
      </Card>
      <Card title="About">
        <Async state={info}>
          {(i: any) => <KV items={[['Version', app.data?.version], ['Data location', app.data?.dataDir], ['Schema', i.schema], ['Last daily run', i.lastDailyRun ? new Date(i.lastDailyRun).toLocaleString() : 'Never'], ...Object.entries(i.counts).map(([k, n]) => [k[0].toUpperCase() + k.slice(1), String(n)] as [string, string])]} />}
        </Async>
      </Card>
    </div>
  );
}

function Audit() {
  const state = useData(() => api.system.auditLog(), []);
  return (
    <Card tight>
      <Async state={state}>{(rows: any[]) => <DataTable exportName="audit-log" rows={rows} columns={[{ key: 'created_at', label: 'When', render: (r) => new Date(r.created_at + 'Z').toLocaleString() }, { key: 'user_name', label: 'User' }, { key: 'action', label: 'Action' }, { key: 'entity_type', label: 'Record type' }, { key: 'entity_id', label: 'ID' }]} />}</Async>
    </Card>
  );
}
