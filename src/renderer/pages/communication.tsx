import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useRowActions } from '../components/row-actions';
import { Async, Card, DataTable, Empty, Field, Modal, PageHeader, Pills, Select, StatusBadge, useAction, useConfirm, useData, useToast } from '../components/ui';
import { EntitySelect, FormModal, useOptions } from '../components/forms';
import { fmtDate } from '../../core/util';
import { Icon } from '../components/Icon';
import { bridge } from '../platform';

// ---------- recipients picker ----------
type Spec = { type?: 'contact' | 'owner' | 'vendor'; id?: number; group?: 'tenants' | 'owners' | 'association_owners' | 'vendors'; property_id?: number; label: string };

function RecipientPicker({ value, onChange }: { value: Spec[]; onChange: (v: Spec[]) => void }) {
  const contacts = useData(() => api.messages.contacts(), []);
  const props = useOptions('property');
  const [group, setGroup] = useState<string | null>(null);
  const [gprop, setGprop] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const preview = useData(() => (value.length ? api.messages.previewRecipients(value as any) : Promise.resolve([])), [JSON.stringify(value)]);
  const matches = useMemo(() => (q.trim().length < 1 ? [] : (contacts.data || []).filter((c: any) => c.name.toLowerCase().includes(q.toLowerCase())).slice(0, 8)), [q, contacts.data]);
  const GROUPS: Record<string, string> = { tenants: 'All current tenants', owners: 'All rental owners', association_owners: 'All association owners', vendors: 'All vendors' };
  return (
    <div className="stack">
      <div className="chips">
        {value.map((s, i) => <span className="chip" key={i}>{s.label}<button type="button" onClick={() => onChange(value.filter((_, j) => j !== i))}>×</button></span>)}
        {value.length === 0 && <span className="muted small">No recipients yet</span>}
      </div>
      <div className="row wrap">
        <div style={{ position: 'relative', flex: 1, minWidth: 220 }}>
          <input style={{ width: '100%' }} placeholder="Add a person by name…" value={q} onChange={(e) => setQ(e.target.value)} />
          {matches.length > 0 && <div className="search-results" style={{ top: 38 }}>{matches.map((c: any) => <a key={c.type + c.id} href="#" onMouseDown={(e) => { e.preventDefault(); onChange([...value, { type: c.type, id: c.id, label: c.name }]); setQ(''); }}><span className="type">{c.sub}</span><span>{c.name}<div className="small muted">{c.email || 'No email'}</div></span></a>)}</div>}
        </div>
        <Select value={group} onChange={setGroup} placeholder="Add a group…" options={Object.entries(GROUPS).map(([value, label]) => ({ value, label }))} />
        {group && group !== 'vendors' && <Select value={gprop} onChange={setGprop} placeholder="All properties" options={props} />}
        {group && <button type="button" className="btn sm" onClick={() => { onChange([...value, { group: group as any, property_id: gprop || undefined, label: `${GROUPS[group]}${gprop ? ' · ' + props.find((p) => p.value === gprop)?.label : ''}` }]); setGroup(null); setGprop(null); }}>Add group</button>}
      </div>
      {value.length > 0 && <div className="small muted">{preview.data?.length ?? '…'} recipients{preview.data ? ` · ${preview.data.filter((r: any) => !r.email).length} without email` : ''}</div>}
    </div>
  );
}

function TemplatePicker({ kind, onPick }: { kind: string; onPick: (t: any) => void }) {
  const t = useData(() => api.templates.list({ kind }), [kind]);
  return <Select value={null} placeholder="Insert template…" options={(t.data || []).map((x: any) => ({ value: x.id, label: x.name }))} onChange={(id) => { const tpl = t.data?.find((x: any) => x.id === id); if (tpl) onPick(tpl); }} />;
}

function MergeFields({ onInsert }: { onInsert: (f: string) => void }) {
  const f = useData(() => api.templates.fields(), []);
  return <div className="chips">{(f.data || []).map((x: string) => <button type="button" key={x} className="chip" style={{ border: 0, cursor: 'pointer' }} onClick={() => onInsert(`{{${x}}}`)}>{`{{${x}}}`}</button>)}</div>;
}

function useInitialRecipients(): [Spec[], (s: Spec[]) => void] {
  const [sp] = useSearchParams();
  const [r, setR] = useState<Spec[]>([]);
  useEffect(() => {
    const c = Number(sp.get('contact')), v = Number(sp.get('vendor'));
    if (c) api.tenants.get(c).then((d) => setR([{ type: 'contact', id: c, label: d.contact.name }])).catch(() => undefined);
    if (v) api.vendors.get(v).then((d) => setR([{ type: 'vendor', id: v, label: d.vendor.name }])).catch(() => undefined);
    if (sp.get('template') === 'Past due balance') {
      api.reports.run({ id: 'aged_receivables', params: {} }).then(async (rep) => {
        const ids = rep.rows.map((x: any) => Number(String(x._link).split('/').pop()));
        const specs: Spec[] = [];
        for (const lid of ids) { const l = await api.leases.get(lid); l.tenants.forEach((t: any) => specs.push({ type: 'contact', id: t.id, label: t.name })); }
        setR(specs);
      });
    }
    if (sp.get('template') === 'Lease renewal offer') {
      api.renewals.expiring({ days: 90 }).then(async (rows) => {
        const specs: Spec[] = [];
        for (const row of rows) { const l = await api.leases.get(row.id); l.tenants.forEach((t: any) => specs.push({ type: 'contact', id: t.id, label: t.name })); }
        setR(specs);
      });
    }
  }, []);
  return [r, setR];
}

// ---------- pages ----------

export function Emails() {
  const [sp] = useSearchParams();
  const [compose, setCompose] = useState(sp.get('compose') === '1');
  const state = useData(() => api.messages.list({ channel: 'Email' }), []);
  const [view, setView] = useState<any>(null);
  return (
    <>
      <PageHeader title="Emails" sub="Send merge emails to tenants, owners and vendors (configure SMTP in Settings)" actions={<button className="btn primary" onClick={() => setCompose(true)}><Icon name="mail" size={16} /> Compose email</button>} />
      <MessageLog state={state} onOpen={setView} />
      {compose && <ComposeEmail onClose={() => setCompose(false)} template={sp.get('template')} />}
      {view && <Modal title={view.subject || view.channel} onClose={() => setView(null)}><div className="small muted" style={{ marginBottom: 10 }}>To {view.recipient_name} &lt;{view.recipient_address || '—'}&gt; · {new Date(view.sent_at + 'Z').toLocaleString()} · <StatusBadge status={view.status} /> {view.error}</div><div className="pre">{view.body}</div></Modal>}
    </>
  );
}

function ComposeEmail({ onClose, template }: { onClose: () => void; template?: string | null }) {
  const [recips, setRecips] = useInitialRecipients();
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const { run, busy } = useAction();
  const toast = useToast();
  useEffect(() => {
    if (template) api.templates.list({ kind: 'Email' }).then((t) => { const x = t.find((y: any) => y.name === template); if (x) { setSubject(x.subject); setBody(x.body); } });
  }, [template]);
  return (
    <Modal title="Compose email" size="lg" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={async () => { const r = await run(() => api.messages.sendEmail({ recipients: recips as any, subject, body })); if (r) { toast(`${r.total} emails: ${r.sent} sent, ${r.logged} logged, ${r.failed} failed`, r.failed ? 'error' : 'ok'); onClose(); } }}>{busy ? 'Sending…' : 'Send'}</button></>}>
      <div className="stack">
        <Field label="To"><RecipientPicker value={recips} onChange={setRecips} /></Field>
        <div className="row"><div style={{ flex: 1 }}><Field label="Subject"><input value={subject} onChange={(e) => setSubject(e.target.value)} /></Field></div><Field label="Template"><TemplatePicker kind="Email" onPick={(t) => { setSubject(t.subject || ''); setBody(t.body || ''); }} /></Field></div>
        <Field label="Message"><textarea style={{ minHeight: 220 }} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
        <Field label="Merge fields (click to insert)"><MergeFields onInsert={(f) => setBody((b) => b + f)} /></Field>
      </div>
    </Modal>
  );
}

function MessageLog({ state, onOpen }: { state: any; onOpen: (m: any) => void }) {
  return (
    <Card tight>
      <Async state={state}>
        {(rows: any[]) => <DataTable exportName="messages" rows={rows} onRowClick={onOpen} empty={<Empty icon="mail" title="No messages yet" />} columns={[
          { key: 'sent_at', label: 'Date', type: 'date' }, { key: 'recipient_name', label: 'Recipient' }, { key: 'recipient_address', label: 'Address' },
          { key: 'subject', label: 'Subject', value: (m) => m.subject || (m.body || '').slice(0, 80) }, { key: 'direction', label: 'Direction' }, { key: 'sender', label: 'Sent by' },
          { key: 'status', label: 'Status', render: (m) => <StatusBadge status={m.status} /> },
        ]} />}
      </Async>
    </Card>
  );
}

export function Letters() {
  const [sp] = useSearchParams();
  const [recips, setRecips] = useState<Spec[]>([]);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [letters, setLetters] = useState<any[] | null>(null);
  const { run, busy } = useAction();
  const history = useData(() => api.messages.list({ channel: 'Letter' }), []);
  useEffect(() => {
    const lid = Number(sp.get('lease'));
    if (lid) api.leases.get(lid).then((l) => setRecips(l.tenants.map((t: any) => ({ type: 'contact', id: t.id, label: t.name }))));
  }, []);
  if (letters) {
    return (
      <>
        <div className="page-head no-print"><div className="titles"><h1>{letters.length} letters ready</h1><div className="sub">Print or save as PDF. Each letter prints on its own page.</div></div><div className="actions"><button className="btn" onClick={() => setLetters(null)}>Back</button><button className="btn" onClick={() => window.print()}><Icon name="print" size={16} /> Print</button><button className="btn primary" onClick={() => bridge.printToPDF({ name: 'letters' })}>Save as PDF</button></div></div>
        {letters.map((l, i) => <div className="letter" key={i}>{l.subject ? <b>{l.subject}{'\n\n'}</b> : null}{l.body}</div>)}
      </>
    );
  }
  return (
    <>
      <PageHeader title="Letters & mailings" sub="Mail-merge printable letters and notices" />
      <div className="grid g-side">
        <Card title="New letter">
          <div className="stack">
            <Field label="Recipients"><RecipientPicker value={recips} onChange={setRecips} /></Field>
            <div className="row"><div style={{ flex: 1 }}><Field label="Heading"><input value={subject} onChange={(e) => setSubject(e.target.value)} /></Field></div><Field label="Template"><TemplatePicker kind="Letter" onPick={(t) => { setSubject(t.subject || ''); setBody(t.body || ''); }} /></Field></div>
            <Field label="Letter body"><textarea style={{ minHeight: 260, fontFamily: 'Georgia, serif' }} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
            <MergeFields onInsert={(f) => setBody((b) => b + f)} />
            <div><button className="btn primary" disabled={busy || !recips.length || !body.trim()} onClick={async () => { const r = await run(() => api.messages.generateLetters({ recipients: recips as any, subject, body })); if (r) setLetters(r); }}>Generate letters</button></div>
          </div>
        </Card>
        <Card title="Recently generated" tight>
          <Async state={history}>{(rows: any[]) => <DataTable search={false} pageSize={15} rows={rows} empty={<Empty icon="file" title="No letters yet" />} columns={[{ key: 'sent_at', label: 'Date', type: 'date' }, { key: 'recipient_name', label: 'Recipient' }, { key: 'subject', label: 'Heading' }]} />}</Async>
        </Card>
      </div>
    </>
  );
}

export function Texts() {
  const state = useData(() => api.messages.list({ channel: 'Text' }), []);
  const [compose, setCompose] = useState(false);
  const [recips, setRecips] = useState<Spec[]>([]);
  const [body, setBody] = useState('');
  const { run, busy } = useAction();
  return (
    <>
      <PageHeader title="Text messages" sub="Log text messages sent to residents (connect an SMS provider to deliver them)" actions={<button className="btn primary" onClick={() => setCompose(true)}><Icon name="message" size={16} /> New text</button>} />
      <MessageLog state={state} onOpen={() => undefined} />
      {compose && (
        <Modal title="New text message" onClose={() => setCompose(false)} footer={<><button className="btn" onClick={() => setCompose(false)}>Cancel</button><button className="btn primary" disabled={busy} onClick={async () => { if (await run(() => api.messages.logText({ recipients: recips as any, body }), 'Text messages logged')) setCompose(false); }}>Log texts</button></>}>
          <div className="stack">
            <Field label="To"><RecipientPicker value={recips} onChange={setRecips} /></Field>
            <Field label="Template"><TemplatePicker kind="Text" onPick={(t) => setBody(t.body || '')} /></Field>
            <Field label="Message" help={`${body.length}/160 characters`}><textarea value={body} onChange={(e) => setBody(e.target.value)} /></Field>
          </div>
        </Modal>
      )}
    </>
  );
}

export function PhoneLogs() {
  const state = useData(() => api.messages.list({ channel: 'Phone' }), []);
  const contacts = useData(() => api.messages.contacts(), []);
  const [add, setAdd] = useState(false);
  const [view, setView] = useState<any>(null);
  return (
    <>
      <PageHeader title="Phone logs" actions={<button className="btn primary" onClick={() => setAdd(true)}><Icon name="phone" size={16} /> Log a call</button>} />
      <MessageLog state={state} onOpen={setView} />
      {add && <FormModal title="Log phone call" onClose={() => setAdd(false)} initial={{ direction: 'Incoming' }} fields={[
        { name: 'who', label: 'Contact', type: 'select', required: true, span: 3, options: (contacts.data || []).map((c: any) => ({ value: `${c.type}:${c.id}`, label: `${c.name} (${c.sub})` })) },
        { name: 'direction', label: 'Direction', type: 'select', options: ['Incoming', 'Outgoing'] },
        { name: 'subject', label: 'Subject', required: true },
        { name: 'body', label: 'Notes', type: 'textarea' },
      ]} onSubmit={(v) => { const [t, id] = String(v.who).split(':'); return api.messages.logPhoneCall({ recipient_type: t as any, recipient_id: Number(id), direction: v.direction, subject: v.subject, body: v.body }); }} />}
      {view && <Modal title={view.subject} onClose={() => setView(null)}><div className="small muted">{view.direction} call · {view.recipient_name} · {new Date(view.sent_at + 'Z').toLocaleString()}</div><p className="pre" style={{ marginTop: 10 }}>{view.body}</p></Modal>}
    </>
  );
}

export function Announcements() {
  const ra = useRowActions();
  const [sp] = useSearchParams();
  const state = useData(() => api.announcements.list({}), []);
  const [edit, setEdit] = useState<any>(sp.get('new') ? {} : null);
  const { run } = useAction();
  const confirm = useConfirm();
  const props = useOptions('property');
  return (
    <>
      <PageHeader title="Announcements" sub="Notices posted to residents of selected properties" actions={<button className="btn primary" onClick={() => setEdit({})}><Icon name="megaphone" size={16} /> New announcement</button>} />
      <Card tight>
        <Async state={state}>
          {(rows: any[]) => <DataTable rowMenu={(r: any) => [{ label: 'Delete', danger: true, onClick: () => ra.ask(`Delete "${r.subject}"?`, () => api.announcements.remove(r.id), 'Announcement deleted') }]} openLabel="Edit" rows={rows} onRowClick={setEdit} empty={<Empty icon="megaphone" title="No announcements" />} columns={[
            { key: 'subject', label: 'Subject', render: (a) => <><b>{a.subject}</b><div className="small muted">{(a.body || '').slice(0, 100)}</div></> },
            { key: 'property_names', label: 'Properties' }, { key: 'posted_date', label: 'Posted', type: 'date' }, { key: 'expiration_date', label: 'Expires', type: 'date' },
            { key: 'is_active', label: 'Status', render: (a) => <StatusBadge status={a.is_active ? 'Active' : 'Expired'} /> },
            { key: 'x', label: '', sortable: false, render: (a) => <><button className="btn sm" onClick={(e) => { e.stopPropagation(); run(() => api.messages.sendEmail({ recipients: a.property_ids.length ? a.property_ids.map((p: number) => ({ group: 'tenants', property_id: p })) : [{ group: 'tenants' }], subject: a.subject, body: a.body }), 'Announcement emailed to residents'); }}>Email residents</button> <button className="icon-btn" onClick={async (e) => { e.stopPropagation(); if (await confirm('Delete this announcement?', { danger: true, ok: 'Delete' })) run(() => api.announcements.remove(a.id)); }}><Icon name="trash" size={16} /></button></> },
          ]} />}
        </Async>
      </Card>
      {edit && (
        <FormModal title={edit.id ? 'Edit announcement' : 'New announcement'} size="lg" onClose={() => setEdit(null)} initial={edit.id ? edit : { posted_date: new Date().toISOString().slice(0, 10) }} fields={[
          { name: 'subject', label: 'Subject', required: true, span: 3 }, { name: 'body', label: 'Message', type: 'textarea' },
          { name: 'posted_date', label: 'Post on', type: 'date' }, { name: 'expiration_date', label: 'Expires', type: 'date' },
        ]} onSubmit={(v) => api.announcements.save(v)}>
          {(v, set) => (
            <Field label="Properties (none selected = all properties)" className="span3">
              <div className="sel-box" style={{ marginTop: 10 }}>{props.map((p) => <label key={p.value}><input type="checkbox" checked={(v.property_ids || []).includes(p.value)} onChange={(e) => set('property_ids', e.target.checked ? [...(v.property_ids || []), p.value] : (v.property_ids || []).filter((x: number) => x !== p.value))} /> {p.label}</label>)}</div>
            </Field>
          )}
        </FormModal>
      )}
    </>
  );
}

export function Templates() {
  const ra = useRowActions();
  const [kind, setKind] = useState('Email');
  const state = useData(() => api.templates.list({ kind }), [kind]);
  const [edit, setEdit] = useState<any>(null);
  const { run } = useAction();
  const confirm = useConfirm();
  return (
    <>
      <PageHeader title="Templates" sub="Reusable emails, letters and texts with merge fields" actions={<button className="btn primary" onClick={() => setEdit({ kind })}><Icon name="plus" size={16} /> New template</button>} />
      <Card tight>
        <Async state={state}>
          {(rows: any[]) => <DataTable rowMenu={(r: any) => [{ label: 'Delete template', danger: true, onClick: () => ra.ask(`Delete the template "${r.name}"?`, () => api.templates.remove(r.id), 'Template deleted') }]} openLabel="Edit" rows={rows} onRowClick={setEdit} toolbar={<Pills options={['Email', 'Letter', 'Text']} value={kind} onChange={setKind} />} columns={[
            { key: 'name', label: 'Name', render: (t) => <b>{t.name}</b> }, { key: 'category', label: 'Category' }, { key: 'subject', label: 'Subject' },
            { key: 'x', label: '', sortable: false, render: (t) => <button className="icon-btn" onClick={async (e) => { e.stopPropagation(); if (await confirm(`Delete template "${t.name}"?`, { danger: true, ok: 'Delete' })) run(() => api.templates.remove(t.id)); }}><Icon name="trash" size={16} /></button> },
          ]} />}
        </Async>
      </Card>
      {edit && (
        <FormModal title={edit.id ? `Edit ${edit.name}` : 'New template'} size="lg" onClose={() => setEdit(null)} initial={edit} fields={[
          { name: 'kind', label: 'Type', type: 'select', options: ['Email', 'Letter', 'Text'], required: true }, { name: 'name', label: 'Name', required: true }, { name: 'category', label: 'Category' },
          { name: 'subject', label: 'Subject / heading', span: 3, show: (v) => v.kind !== 'Text' }, { name: 'body', label: 'Body', type: 'textarea' },
        ]} onSubmit={(v) => api.templates.save(v)}>
          {(_v, set) => <div style={{ marginTop: 10 }}><div className="small muted" style={{ marginBottom: 6 }}>Merge fields</div><MergeFields onInsert={(f) => set('body', (_v.body || '') + f)} /></div>}
        </FormModal>
      )}
    </>
  );
}

export { fmtDate, EntitySelect };
