import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useRowActions } from '../components/row-actions';
import { Async, Badge, Card, DataTable, DateInput, Empty, Field, Money, MoneyInput, PageHeader, Stat, StatusBadge, useAction, useData, sumBy } from '../components/ui';
import { EntitySelect, FormModal } from '../components/forms';
import { useSession } from '../session';
import { addMonths, fmtDate, fmtMoney, today } from '../../core/util';
import { Icon } from '../components/Icon';

export function BankAccounts() {
  const ra = useRowActions();
  const state = useData(() => api.banking.accounts(), []);
  const und = useData(() => api.banking.undepositedFunds(), []);
  const { open } = useSession();
  const nav = useNavigate();
  const [rec, setRec] = useState<any>(null);
  return (
    <>
      <PageHeader title="Banking" actions={<>
        <Link className="btn primary" to="/accounting/banking/deposit">Record deposit</Link>
        <button className="btn" onClick={() => open('check')}>Write check</button>
        <button className="btn" onClick={() => open('transfer')}>Transfer</button>
        <Link className="btn" to="/accounting/bank-feed">Bank feed</Link>
        <Link className="btn" to="/accounting/gl">Add bank account</Link>
      </>} />
      {und.data && und.data.length > 0 && <div className="alert info row"><Icon name="bank" /> <span>{und.data.length} payments totaling <b>{fmtMoney(sumBy(und.data, (x: any) => x.amount_cents))}</b> are in Undeposited Funds.</span><div className="spacer" /><Link className="btn sm primary" to="/accounting/banking/deposit">Deposit now</Link></div>}
      <Card tight>
        <Async state={state}>
          {(rows) => <DataTable rowMenu={(r: any) => [{ label: 'Reconcile', onClick: () => setRec(r) }, { label: 'Record deposit', to: '/accounting/banking/deposit' }, { label: 'Write check', onClick: () => ra.open('check') }, { label: 'Bank feed', to: '/accounting/bank-feed' }]} search={false} rows={rows} onRowClick={(r) => nav(`/accounting/banking/${r.id}`)} columns={[
            { key: 'name', label: 'Account', render: (r) => <><b>{r.number} {r.name}</b><div className="small muted">{r.bank_name}{r.account_last4 ? ` ••${r.account_last4}` : ''} · {r.bank_account_type}</div></> },
            { key: 'last_reconciled', label: 'Last reconciled', type: 'date' },
            { key: 'uncleared_cents', label: 'Uncleared', type: 'money' },
            { key: 'balance_cents', label: 'Balance', type: 'money', render: (r) => <b><Money cents={r.balance_cents} /></b> },
            { key: 'x', label: '', sortable: false, render: (r) => <button className="btn sm" onClick={(e) => { e.stopPropagation(); setRec(r); }}>Reconcile</button> },
          ]} />}
        </Async>
      </Card>
      {rec && <StartReconcile account={rec} onClose={() => setRec(null)} />}
    </>
  );
}

function StartReconcile({ account, onClose }: { account: any; onClose: () => void }) {
  const nav = useNavigate();
  return (
    <FormModal title={`Reconcile ${account.name}`} onClose={onClose} submitLabel="Start reconciliation" initial={{ statement_date: today().slice(0, 8) + '01' > today() ? today() : addMonths(today().slice(0, 8) + '01', 0) }}
      intro={<p className="muted">Enter the ending balance and date from your bank statement. If a reconciliation is already in progress it will be resumed.</p>}
      fields={[{ name: 'statement_date', label: 'Statement ending date', type: 'date', required: true }, { name: 'statement_ending_cents', label: 'Statement ending balance', type: 'money', required: true }]}
      onSubmit={async (v) => { const id = await api.banking.startReconciliation({ bank_account_id: account.id, ...v }); nav(`/accounting/reconcile/${id}`); }} />
  );
}

export function MakeDeposit() {
  const state = useData(() => api.banking.undepositedFunds(), []);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [bank, setBank] = useState<number | null>(null);
  const [date, setDate] = useState<string | null>(today());
  const [memo, setMemo] = useState('');
  const { run, busy } = useAction();
  const nav = useNavigate();
  return (
    <>
      <PageHeader title="Record bank deposit" crumbs={[{ label: 'Banking', to: '/accounting/banking' }, { label: 'Deposit' }]} sub="Move payments from Undeposited Funds into a bank account" />
      <Card>
        <div className="form-grid cols3">
          <Field label="Deposit to" required><EntitySelect source="bank" value={bank} onChange={setBank} /></Field>
          <Field label="Deposit date" required><DateInput value={date} onChange={setDate} /></Field>
          <Field label="Memo"><input value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="Bank deposit" /></Field>
        </div>
      </Card>
      <Card tight>
        <Async state={state}>
          {(rows) => {
            const total = sumBy(rows.filter((r: any) => sel.has(r.id)), (r: any) => r.amount_cents);
            return (
              <>
                <DataTable rows={rows} selectable selected={sel} onSelect={setSel} empty={<Empty icon="bank" title="No undeposited payments" />} columns={[
                  { key: 'date', label: 'Date', type: 'date' }, { key: 'party', label: 'Received from' }, { key: 'property_names', label: 'Property' },
                  { key: 'payment_method', label: 'Method' }, { key: 'reference', label: 'Ref' }, { key: 'amount_cents', label: 'Amount', type: 'money' },
                ]} />
                <div className="tbl-foot" style={{ fontSize: 15 }}>
                  <button className="btn sm" onClick={() => setSel(new Set(rows.map((r: any) => r.id)))}>Select all</button>
                  <span>{sel.size} selected · Deposit total <b><Money cents={total} /></b></span>
                  <button className="btn primary" disabled={busy || !sel.size || !bank || !date} onClick={async () => { const id = await run(() => api.banking.deposit({ bank_account_id: bank!, date: date!, payment_ids: [...sel], memo: memo || undefined }), 'Deposit recorded'); if (id) nav(`/accounting/transactions/${id}`); }}>Record deposit</button>
                </div>
              </>
            );
          }}
        </Async>
      </Card>
    </>
  );
}

export function BankRegister() {
  const id = Number(useParams().id);
  const [from, setFrom] = useState<string | null>(addMonths(today(), -2));
  const [to, setTo] = useState<string | null>(today());
  const state = useData(() => api.banking.register({ account_id: id, from: from || undefined, to: to || undefined }), [id, from, to]);
  const recs = useData(() => api.banking.reconciliations(id), [id]);
  const nav = useNavigate();
  const { open } = useSession();
  const [rec, setRec] = useState(false);
  return (
    <Async state={state}>
      {(d) => (
        <>
          <PageHeader title={d.account.name} crumbs={[{ label: 'Banking', to: '/accounting/banking' }, { label: d.account.name }]} sub={`${d.account.bank_name || ''}${d.account.account_last4 ? ` ••${d.account.account_last4}` : ''}`}
            actions={<><button className="btn" onClick={() => open('check')}>Write check</button><button className="btn" onClick={() => open('transfer')}>Transfer</button><button className="btn primary" onClick={() => setRec(true)}>Reconcile</button></>} />
          <div className="grid g3" style={{ marginBottom: 16 }}>
            <Stat label="Balance at start" value={fmtMoney(d.opening_cents)} hint={fmtDate(from)} />
            <Stat label="Net activity" value={fmtMoney(d.closing_cents - d.opening_cents)} />
            <Stat label="Balance at end" value={fmtMoney(d.closing_cents)} hint={fmtDate(to)} />
          </div>
          <Card tight>
            <DataTable exportName={`bank-register-${d.account.number}`} rows={[...d.rows].reverse()} onRowClick={(r) => nav(`/accounting/transactions/${r.id}`)} toolbar={<><DateInput value={from} onChange={setFrom} /> to <DateInput value={to} onChange={setTo} /></>} columns={[
              { key: 'date', label: 'Date', type: 'date' }, { key: 'type', label: 'Type' }, { key: 'reference', label: 'Ref' }, { key: 'party', label: 'Name' }, { key: 'memo', label: 'Memo' },
              { key: 'cleared', label: '✓', render: (r) => (r.reconciliation_id ? <Badge tone="ok">R</Badge> : r.cleared ? <Badge tone="info">C</Badge> : null) },
              { key: 'dep', label: 'Deposit', type: 'money', value: (r) => (r.amount_cents > 0 ? r.amount_cents : null) },
              { key: 'wd', label: 'Withdrawal', type: 'money', value: (r) => (r.amount_cents < 0 ? -r.amount_cents : null) },
              { key: 'balance_cents', label: 'Balance', type: 'money', sortable: false },
            ]} />
          </Card>
          <Card title="Reconciliations" tight>
            {recs.data?.length === 0 ? <Empty icon="bank" title="Never reconciled" /> : <DataTable search={false} rows={recs.data || []} onRowClick={(r) => nav(`/accounting/reconcile/${r.id}`)} columns={[{ key: 'statement_date', label: 'Statement date', type: 'date' }, { key: 'statement_ending_cents', label: 'Ending balance', type: 'money' }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> }]} />}
          </Card>
          {rec && <StartReconcile account={d.account} onClose={() => setRec(false)} />}
        </>
      )}
    </Async>
  );
}

export function Reconcile() {
  const id = Number(useParams().id);
  const state = useData(() => api.banking.reconciliation(id), [id]);
  const { run, busy } = useAction();
  const nav = useNavigate();
  const [editEnd, setEditEnd] = useState<number | null>(null);
  return (
    <Async state={state}>
      {(d) => {
        const r = d.reconciliation;
        const finished = r.status === 'Finished';
        const clearedIds = new Set(d.items.filter((i: any) => i.reconciliation_id === id).map((i: any) => i.line_id));
        const toggle = (lineIds: number[], cleared: boolean) => run(() => api.banking.toggleCleared({ reconciliation_id: id, line_ids: lineIds, cleared }));
        return (
          <>
            <PageHeader title={`Reconcile ${d.account.name}`} crumbs={[{ label: 'Banking', to: '/accounting/banking' }, { label: d.account.name, to: `/accounting/banking/${d.account.id}` }, { label: 'Reconcile' }]} sub={<>Statement ending {fmtDate(r.statement_date)} <StatusBadge status={r.status} /></>}
              actions={!finished && <button className="btn primary" disabled={busy || d.difference_cents !== 0} onClick={async () => { if (await run(() => api.banking.finishReconciliation(id), 'Reconciliation finished')) nav(`/accounting/banking/${d.account.id}`); }}>Finish reconciliation</button>} />
            <div className="grid g4" style={{ marginBottom: 16 }}>
              <Stat label="Beginning balance" value={fmtMoney(d.beginning_cents)} hint={d.lastFinished ? `From ${fmtDate(d.lastFinished.statement_date)}` : 'First reconciliation'} />
              <div className="card stat"><div className="label">Statement ending balance</div>
                {finished ? <div className="value">{fmtMoney(r.statement_ending_cents)}</div> : <div className="row" style={{ marginTop: 6 }}><MoneyInput allowNegative value={editEnd ?? r.statement_ending_cents} onChange={setEditEnd} /><button className="btn sm" disabled={editEnd === null} onClick={() => run(async () => { await api.banking.updateReconciliation({ id, statement_ending_cents: editEnd! }); setEditEnd(null); })}>Update</button></div>}
              </div>
              <Stat label="Cleared balance" value={fmtMoney(d.cleared_balance_cents)} />
              <Stat label="Difference" value={fmtMoney(d.difference_cents)} tone={d.difference_cents === 0 ? 'ok' : 'danger'} hint={d.difference_cents === 0 ? 'Balanced — ready to finish' : 'Clear items until this is $0.00'} />
            </div>
            <Card tight>
              <DataTable rows={d.items} rowKey="line_id" pageSize={500} selectable={!finished} selected={clearedIds} onSelect={(s) => {
                const add = [...s].filter((x) => !clearedIds.has(x));
                const remove = [...clearedIds].filter((x) => !s.has(x));
                if (add.length) toggle(add as number[], true);
                if (remove.length) toggle(remove as number[], false);
              }} columns={[
                { key: 'date', label: 'Date', type: 'date' }, { key: 'type', label: 'Type' }, { key: 'reference', label: 'Ref' }, { key: 'memo', label: 'Memo' },
                { key: 'dep', label: 'Deposits', type: 'money', value: (i) => (i.amount_cents > 0 ? i.amount_cents : null) },
                { key: 'wd', label: 'Withdrawals', type: 'money', value: (i) => (i.amount_cents < 0 ? -i.amount_cents : null) },
              ]} />
            </Card>
          </>
        );
      }}
    </Async>
  );
}
