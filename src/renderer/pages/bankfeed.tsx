import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { Async, Badge, Card, DataTable, Empty, Modal, Money, PageHeader, Pills, useAction, useData, useToast } from '../components/ui';
import { EntitySelect } from '../components/forms';
import { fmtDate } from '../../core/util';
import { Icon } from '../components/Icon';

const STATUSES = ['Unmatched', 'Matched', 'Excluded', 'All'];
const TONE: Record<string, 'ok' | 'warn' | undefined> = { Matched: 'ok', Unmatched: 'warn' };

/** Imported bank statement lines, matched by hand to ledger transactions. */
export function BankFeed() {
  const [status, setStatus] = useState('Unmatched');
  const [account, setAccount] = useState<number | null>(null);
  const state = useData(() => api.bankFeed.list({ status, bank_account_id: account ?? undefined }), [status, account]);
  const [matching, setMatching] = useState<any>(null);
  const [importing, setImporting] = useState(false);
  const { run } = useAction();
  return (
    <>
      <PageHeader title="Bank feed" sub="Match imported bank transactions to your books" crumbs={[{ label: 'Banking', to: '/accounting/banking' }, { label: 'Bank feed' }]}
        actions={<button className="btn primary" onClick={() => setImporting(true)}><Icon name="plus" size={16} /> Import statement (CSV)</button>} />
      <Card tight>
        <Async state={state}>
          {(rows) => (
            <DataTable exportName="bank-feed" rows={rows} rowMenu={(r: any) => [r.status === 'Unmatched' && { label: 'Match…', onClick: () => setMatching(r) }, r.status === 'Unmatched' && { label: 'Exclude', onClick: () => run(() => api.bankFeed.exclude(r.id), 'Excluded') }, r.transaction_id && { label: 'View matched transaction', to: `/accounting/transactions/${r.transaction_id}` }, r.status !== 'Unmatched' && { label: 'Move back to unmatched', onClick: () => run(() => api.bankFeed.unmatch(r.id), 'Moved back to unmatched') }]}
              toolbar={<div className="row"><Pills options={STATUSES} value={status} onChange={setStatus} /><div style={{ width: 240 }}><EntitySelect source="bank" value={account} onChange={setAccount} placeholder="All bank accounts" /></div></div>}
              empty={<Empty icon="bank" title={status === 'Unmatched' ? 'There are no unmatched transactions at this time.' : 'Nothing here'}>Import a CSV statement from your bank to start matching.</Empty>}
              columns={[
                { key: 'date', label: 'Date', type: 'date' },
                { key: 'description', label: 'Description', render: (r) => <><b>{r.description || '—'}</b>{r.reference && <div className="small muted">Ref {r.reference}</div>}</> },
                { key: 'bank_account_name', label: 'Account' },
                { key: 'status', label: 'Status', render: (r) => <><Badge tone={TONE[r.status]}>{r.status}</Badge>{r.transaction_id && <div className="small"><Link to={`/accounting/transactions/${r.transaction_id}`}>{r.matched_type} {r.matched_reference ? `#${r.matched_reference}` : ''} · {fmtDate(r.matched_date)}</Link></div>}</> },
                { key: 'amount_cents', label: 'Amount', type: 'money' },
                { key: 'x', label: '', sortable: false, render: (r) => (
                  <div className="row" style={{ justifyContent: 'flex-end' }}>
                    {r.status === 'Unmatched' && <button className="btn sm primary" onClick={() => setMatching(r)}>Match</button>}
                  </div>
                ) },
              ]} />
          )}
        </Async>
      </Card>
      {matching && <MatchModal line={matching} onClose={() => setMatching(null)} />}
      {importing && <ImportModal onClose={() => setImporting(false)} />}
    </>
  );
}

function MatchModal({ line, onClose }: { line: any; onClose: () => void }) {
  const state = useData(() => api.bankFeed.suggestMatches(line.id), [line.id], { live: false });
  const { run } = useAction();
  return (
    <Modal title="Match bank transaction" onClose={onClose} size="lg" footer={<button className="btn" onClick={onClose}>Close</button>}>
      <p><b>{line.description || 'Bank transaction'}</b> · {fmtDate(line.date)} · <Money cents={line.amount_cents} /></p>
      <p className="muted small">Transactions on {line.bank_account_name} for the same amount, within 10 days.</p>
      <Async state={state}>
        {(rows) => rows.length === 0 ? <Empty icon="bank" title="No matching transactions">Record the transaction in Accounting first (deposit, check, bill payment…), then match it here.</Empty> : (
          <ul className="list">
            {rows.map((t: any) => (
              <li key={t.id}>
                <div className="grow"><div className="title">{t.type} {t.reference ? `#${t.reference}` : ''}</div><div className="meta">{fmtDate(t.date)}{t.memo ? ` · ${t.memo}` : ''}</div></div>
                <Money cents={t.amount_cents} />
                <button className="btn sm primary" onClick={async () => { if ((await run(() => api.bankFeed.match({ id: line.id, transaction_id: t.id }), 'Matched')) !== undefined) onClose(); }}>Match</button>
              </li>
            ))}
          </ul>
        )}
      </Async>
    </Modal>
  );
}

function ImportModal({ onClose }: { onClose: () => void }) {
  const [account, setAccount] = useState<number | null>(null);
  const [csv, setCsv] = useState('');
  const [name, setName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const submit = async () => {
    if (!account) { setErr('Choose a bank account'); return; }
    if (!csv) { setErr('Choose a CSV file'); return; }
    setBusy(true); setErr(null);
    try {
      const r = await api.bankFeed.importCsv({ bank_account_id: account, csv });
      toast(`Imported ${r.added} transaction(s)${r.skipped ? `, skipped ${r.skipped} already imported` : ''}`, 'ok');
      onClose();
    } catch (e: any) { setErr(e?.message || String(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title="Import bank statement" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={submit}>{busy ? 'Importing…' : 'Import'}</button></>}>
      {err && <div className="alert">{err}</div>}
      <p className="muted small">Export a CSV from your bank with a header row: <b>Date</b>, <b>Description</b> and either <b>Amount</b> (negative for money out) or <b>Debit</b>/<b>Credit</b>. Lines already imported are skipped.</p>
      <div className="stack">
        <label>Bank account<EntitySelect source="bank" value={account} onChange={setAccount} /></label>
        <div className="row">
          <button type="button" className="btn" onClick={() => file.current?.click()}>Choose CSV file…</button>
          <span className="muted">{name || 'No file chosen'}</span>
          <input ref={file} type="file" accept=".csv,text/csv" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setName(f.name); setCsv(await f.text()); } }} />
        </div>
      </div>
    </Modal>
  );
}
