import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useRowActions } from '../components/row-actions';
import { Async, Badge, Card, DataTable, DateInput, Empty, Field, KV, Money, MoneyInput, PageHeader, Pills, Select, Stat, StatusBadge, useAction, useConfirm, useData, sumBy } from '../components/ui';
import { EntitySelect, FormModal, PAYMENT_METHODS } from '../components/forms';
import { BillModal, RecurringModal } from '../components/modals';
import { useSession } from '../session';
import { addMonths, fmtDate, fmtMoney, today } from '../../core/util';
import { Icon } from '../components/Icon';
import { ReportTable } from './reports';
import { FilesPanel } from '../components/panels';

export function Financials() {
  const [pid, setPid] = useState<number | null>(null);
  const [view, setView] = useState('Income statement');
  const t = today();
  const params = view === 'Balance sheet' ? { as_of: t, property_id: pid } : { from: t.slice(0, 4) + '-01-01', to: t, property_id: pid };
  const id = view === 'Balance sheet' ? 'balance_sheet' : view === 'Cash flow' ? 'cash_flow' : 'income_statement';
  const { open } = useSession();
  return (
    <>
      <PageHeader title="Financials" sub="Year-to-date company and property financial statements" actions={<>
        <button className="btn" onClick={() => open('journal')}>Journal entry</button>
        <Link className="btn" to="/reports">All reports</Link>
      </>} />
      <Card tight>
        <ReportTable id={id} params={params} toolbar={<><Pills options={['Income statement', 'Balance sheet', 'Cash flow']} value={view} onChange={setView} /><div style={{ width: 240 }}><EntitySelect source="property" value={pid} onChange={setPid} placeholder="All properties" /></div><Link className="btn sm" to={`/reports/${id}${pid ? `?property_id=${pid}` : ''}`}>Customize</Link></>} />
      </Card>
    </>
  );
}

export function ChartOfAccounts() {
  const [type, setType] = useState('All');
  const state = useData(() => api.glAccounts.list({ type: type === 'All' ? undefined : type, includeInactive: true }), [type]);
  const [edit, setEdit] = useState<any>(null);
  const nav = useNavigate();
  return (
    <>
      <PageHeader title="Chart of accounts" actions={<button className="btn primary" onClick={() => setEdit({ type: 'Expense', is_active: 1 })}><Icon name="plus" size={16} /> Add account</button>} />
      <Card tight>
        <Async state={state}>
          {(rows) => <DataTable exportName="chart-of-accounts" rows={rows} pageSize={200} onRowClick={(r) => nav(`/accounting/gl/${r.id}`)} toolbar={<Pills options={['All', 'Asset', 'Liability', 'Equity', 'Income', 'Expense']} value={type} onChange={setType} />} columns={[
            { key: 'number', label: 'Number', width: 90 }, { key: 'name', label: 'Name', render: (r) => <>{r.name} {r.is_bank ? <Badge tone="info">Bank</Badge> : null} {r.is_system ? <Badge>System</Badge> : null} {!r.is_active ? <Badge tone="warn">Inactive</Badge> : null}</> },
            { key: 'type', label: 'Type' }, { key: 'subtype', label: 'Subtype' },
            { key: 'balance_cents', label: 'Balance', type: 'money', value: (r) => (['Liability', 'Equity', 'Income'].includes(r.type) ? -r.balance_cents : r.balance_cents) },
            { key: 'x', label: '', sortable: false, render: (r) => <button className="btn sm" onClick={(e) => { e.stopPropagation(); setEdit(r); }}>Edit</button> },
          ]} />}
        </Async>
      </Card>
      {edit && <AccountModal account={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function AccountModal({ account, onClose }: { account: any; onClose: () => void }) {
  return (
    <FormModal title={account.id ? `Edit ${account.number} ${account.name}` : 'Add GL account'} onClose={onClose} initial={account}
      fields={[
        { name: 'number', label: 'Account number', required: true },
        { name: 'name', label: 'Name', required: true },
        { name: 'type', label: 'Type', type: 'select', options: ['Asset', 'Liability', 'Equity', 'Income', 'Expense'], required: true, disabled: !!account.is_system },
        { name: 'subtype', label: 'Subtype' },
        { name: 'is_bank', label: 'Bank account', type: 'checkbox', help: 'This is a bank account', show: (v) => v.type === 'Asset' },
        { name: 'bank_name', label: 'Bank name', show: (v) => !!v.is_bank },
        { name: 'bank_account_type', label: 'Account type', type: 'select', options: ['Checking', 'Savings', 'Money market', 'Trust'], show: (v) => !!v.is_bank },
        { name: 'account_last4', label: 'Last 4 of account #', show: (v) => !!v.is_bank },
        { name: 'routing_number', label: 'Routing number', show: (v) => !!v.is_bank },
        { name: 'check_next', label: 'Next check number', type: 'number', show: (v) => !!v.is_bank },
        { name: 'is_active', label: 'Active', type: 'checkbox', help: 'Account is active', disabled: !!account.is_system },
        { name: 'description', label: 'Description', type: 'textarea' },
      ]}
      onSubmit={(v) => api.glAccounts.save(v)} />
  );
}

export function AccountRegister() {
  const id = Number(useParams().id);
  const [from, setFrom] = useState<string | null>(addMonths(today(), -3));
  const [to, setTo] = useState<string | null>(today());
  const state = useData(() => api.banking.register({ account_id: id, from: from || undefined, to: to || undefined }), [id, from, to]);
  const nav = useNavigate();
  return (
    <Async state={state}>
      {(d) => (
        <>
          <PageHeader title={`${d.account.number} ${d.account.name}`} crumbs={[{ label: 'Chart of accounts', to: '/accounting/gl' }, { label: d.account.name }]} sub={`${d.account.type}${d.account.subtype ? ' · ' + d.account.subtype : ''}`} />
          <div className="grid g3" style={{ marginBottom: 16 }}>
            <Stat label="Opening balance" value={fmtMoney(d.opening_cents)} />
            <Stat label="Net change" value={fmtMoney(d.closing_cents - d.opening_cents)} />
            <Stat label="Closing balance" value={fmtMoney(d.closing_cents)} />
          </div>
          <Card tight>
            <DataTable exportName={`register-${d.account.number}`} rows={[...d.rows].reverse()} onRowClick={(r) => nav(`/accounting/transactions/${r.id}`)} toolbar={<><DateInput value={from} onChange={setFrom} /> to <DateInput value={to} onChange={setTo} /></>} columns={[
              { key: 'date', label: 'Date', type: 'date' }, { key: 'type', label: 'Type' }, { key: 'reference', label: 'Ref' }, { key: 'party', label: 'Name' }, { key: 'memo', label: 'Memo' },
              { key: 'debit', label: 'Debit', type: 'money', value: (r) => (r.amount_cents > 0 ? r.amount_cents : null) },
              { key: 'credit', label: 'Credit', type: 'money', value: (r) => (r.amount_cents < 0 ? -r.amount_cents : null) },
              { key: 'balance_cents', label: 'Balance', type: 'money', sortable: false },
            ]} />
          </Card>
        </>
      )}
    </Async>
  );
}

export function TransactionsTable({ filter }: { filter: any }) {
  const ra = useRowActions();
  const state = useData(() => api.transactions.list(filter), [JSON.stringify(filter)]);
  const nav = useNavigate();
  return (
    <Async state={state}>
      {(rows) => <DataTable rowMenu={(r: any) => [!r.is_void && { label: 'Void transaction', danger: true, onClick: () => ra.ask('Void this transaction? A voided transaction stays in the books with zero effect and cannot be edited.', () => api.transactions.void(r.id), 'Transaction voided', 'Void') }]} exportName="transactions" rows={rows} onRowClick={(r) => nav(`/accounting/transactions/${r.id}`)} rowClassName={(r) => (r.is_void ? 'void' : '')} columns={[
        { key: 'date', label: 'Date', type: 'date' }, { key: 'type', label: 'Type' }, { key: 'reference', label: 'Ref' },
        { key: 'party', label: 'Name' }, { key: 'property_names', label: 'Property' }, { key: 'memo', label: 'Memo' },
        { key: 'total_cents', label: 'Amount', type: 'money' },
      ]} />}
    </Async>
  );
}

export function TransactionsList() {
  const [sp] = useSearchParams();
  const types = useData(() => api.transactions.types(), []);
  const [type, setType] = useState<string | null>(sp.get('type'));
  const [from, setFrom] = useState<string | null>(addMonths(today(), -1));
  const [to, setTo] = useState<string | null>(today());
  const [pid, setPid] = useState<number | null>(null);
  const [showVoid, setShowVoid] = useState(false);
  const { open } = useSession();
  return (
    <>
      <PageHeader title="General ledger" sub="Every posted transaction" actions={<><button className="btn" onClick={() => open('journal')}>Journal entry</button><Link className="btn" to="/reports/general_ledger">GL detail report</Link></>} />
      <div className="filters">
        <Select value={type} onChange={setType} placeholder="All types" options={types.data || []} />
        <div style={{ width: 220 }}><EntitySelect source="property" value={pid} onChange={setPid} placeholder="All properties" /></div>
        <DateInput value={from} onChange={setFrom} /> to <DateInput value={to} onChange={setTo} />
        <label className="check"><input type="checkbox" checked={showVoid} onChange={(e) => setShowVoid(e.target.checked)} /> Include voided</label>
      </div>
      <Card tight><TransactionsTable filter={{ type: type || undefined, from: from || undefined, to: to || undefined, property_id: pid || undefined, includeVoid: showVoid }} /></Card>
    </>
  );
}

export function TransactionDetail() {
  const id = Number(useParams().id);
  const state = useData(() => api.transactions.get(id), [id]);
  const [edit, setEdit] = useState(false);
  const { run } = useAction();
  const confirm = useConfirm();
  const nav = useNavigate();
  const { open } = useSession();
  return (
    <Async state={state}>
      {(d) => {
        const t = d.transaction;
        const isBill = t.type === 'Bill';
        const paid = d.payments.filter((p: any) => !p.is_void).reduce((s: number, p: any) => s + p.applied_cents, 0);
        return (
          <>
            <PageHeader title={`${t.type}${t.reference ? ` #${t.reference}` : ''}`} crumbs={[{ label: isBill ? 'Bills' : 'General ledger', to: isBill ? '/accounting/bills' : '/accounting/transactions' }, { label: `${t.type} ${t.id}` }]}
              sub={<>{fmtDate(t.date)} · <Money cents={t.total_cents} /> {t.is_void ? <Badge tone="danger">Void</Badge> : null} {isBill && !t.is_void ? <StatusBadge status={paid >= t.total_cents ? 'Paid' : paid > 0 ? 'Partially paid' : t.due_date < today() ? 'Overdue' : 'Unpaid'} /> : null}</>}
              actions={!t.is_void && <>
                {isBill && paid < t.total_cents && <button className="btn primary" onClick={() => nav(`/accounting/bills/pay?bill=${id}`)}>Pay bill</button>}
                {isBill && paid === 0 && <button className="btn" onClick={() => setEdit(true)}><Icon name="edit" size={16} /> Edit</button>}
                {t.lease_id && <Link className="btn" to={`/leases/${t.lease_id}`}>Open lease</Link>}
                {t.type === 'Payment' && !t.deposit_id && <button className="btn" onClick={() => nav('/accounting/banking/deposit')}>Deposit</button>}
                <button className="btn danger" onClick={async () => { if (await confirm(`Void this ${t.type.toLowerCase()}? A voided transaction stays in history but no longer affects balances.`, { danger: true, ok: 'Void' })) run(() => api.transactions.void(id), 'Transaction voided'); }}>Void</button>
              </>} />
            <div className="grid g-side">
              <div className="stack">
                <Card title="Journal lines" tight>
                  <DataTable search={false} rows={d.lines} columns={[
                    { key: 'gl', label: 'Account', value: (l) => `${l.gl_number} ${l.gl_name}`, render: (l) => <Link to={`/accounting/gl/${l.gl_account_id}`}>{l.gl_number} {l.gl_name}</Link> },
                    { key: 'property', label: 'Property', value: (l) => [l.property_name, l.unit_number].filter(Boolean).join(' - ') },
                    { key: 'memo', label: 'Memo' },
                    { key: 'debit', label: 'Debit', type: 'money', value: (l) => (l.amount_cents > 0 ? l.amount_cents : null) },
                    { key: 'credit', label: 'Credit', type: 'money', value: (l) => (l.amount_cents < 0 ? -l.amount_cents : null) },
                  ]} totals={{ gl: 'Total', debit: fmtMoney(sumBy(d.lines, (l: any) => Math.max(0, l.amount_cents))), credit: fmtMoney(sumBy(d.lines, (l: any) => Math.max(0, -l.amount_cents))) }} />
                </Card>
                {isBill && (
                  <Card title="Payments" tight>
                    {d.payments.length === 0 ? <Empty icon="dollar" title="No payments yet" /> : <DataTable search={false} rows={d.payments} onRowClick={(p) => nav(`/accounting/transactions/${p.id}`)} rowClassName={(p) => (p.is_void ? 'void' : '')} columns={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'payment_method', label: 'Method' }, { key: 'reference', label: 'Ref' }, { key: 'applied_cents', label: 'Applied', type: 'money' }]} />}
                  </Card>
                )}
                {t.type === 'Deposit' && (
                  <Card title="Payments in this deposit" tight>
                    <DataTable search={false} rows={d.deposited} onRowClick={(p) => nav(`/accounting/transactions/${p.id}`)} columns={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'party', label: 'From' }, { key: 'payment_method', label: 'Method' }, { key: 'reference', label: 'Ref' }, { key: 'total_cents', label: 'Amount', type: 'money' }]} />
                  </Card>
                )}
              </div>
              <div className="stack">
                <Card title="Details">
                  <KV items={[['Type', t.type], ['Date', fmtDate(t.date)], ['Due date', t.due_date && t.due_date !== t.date ? fmtDate(t.due_date) : undefined], ['Name', t.party || null], ['Properties', t.property_names], ['Reference', t.reference], ['Payment method', t.payment_method], ['Memo', t.memo], ['Deposited', t.deposit_id ? <Link to={`/accounting/transactions/${t.deposit_id}`}>Deposit #{t.deposit_id}</Link> : undefined], ['Created', new Date(t.created_at + 'Z').toLocaleString()]]} />
                </Card>
                <FilesPanel entity_type="transaction" entity_id={id} title="Attachments" />
                {t.vendor_id && <button className="btn sm" onClick={() => open('bill', { defaults: { vendor_id: t.vendor_id } })}>New bill for this vendor</button>}
              </div>
            </div>
            {edit && <BillModal bill={d} onClose={() => setEdit(false)} />}
          </>
        );
      }}
    </Async>
  );
}

export function BillsList() {
  const ra = useRowActions();
  const [sp] = useSearchParams();
  const [status, setStatus] = useState<any>(sp.get('status') || 'Unpaid');
  const state = useData(() => api.bills.list({ status }), [status]);
  const nav = useNavigate();
  const { open } = useSession();
  return (
    <>
      <PageHeader title="Bills" sub="Accounts payable" actions={<><button className="btn primary" onClick={() => open('bill')}><Icon name="plus" size={16} /> Enter bill</button><Link className="btn" to="/accounting/bills/pay">Pay bills</Link><Link className="btn" to="/accounting/recurring">Recurring bills</Link></>} />
      <Card tight>
        <Async state={state}>
          {(rows) => <DataTable rowMenu={(r: any) => [r.status !== 'Paid' && { label: 'Pay bills', to: '/accounting/bills/pay' }, !r.is_void && r.status !== 'Paid' && { label: 'Void bill', danger: true, onClick: () => ra.ask('Void this bill?', () => api.transactions.void(r.id), 'Bill voided', 'Void') }]} exportName="bills" rows={rows} onRowClick={(r) => nav(`/accounting/bills/${r.id}`)} toolbar={<Pills options={['Unpaid', 'Overdue', 'Paid', 'All']} value={status} onChange={setStatus} />} totals={{ vendor_name: 'Total', total_cents: fmtMoney(sumBy(rows, (r: any) => r.total_cents)), remaining_cents: fmtMoney(sumBy(rows, (r: any) => r.remaining_cents)) }} columns={[
            { key: 'due_date', label: 'Due', type: 'date' }, { key: 'date', label: 'Bill date', type: 'date' }, { key: 'vendor_name', label: 'Vendor' }, { key: 'reference', label: 'Ref' },
            { key: 'property_names', label: 'Property' }, { key: 'memo', label: 'Memo' }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            { key: 'total_cents', label: 'Amount', type: 'money' }, { key: 'remaining_cents', label: 'Remaining', type: 'money' },
          ]} />}
        </Async>
      </Card>
    </>
  );
}

export function PayBills() {
  const [sp] = useSearchParams();
  const state = useData(() => api.bills.list({ status: 'Unpaid' }), []);
  const [sel, setSel] = useState<Record<number, number>>({});
  const [h, setH] = useState<any>({ date: today(), payment_method: 'Check' });
  const { run, busy } = useAction();
  const nav = useNavigate();
  useEffect(() => {
    const b = Number(sp.get('bill'));
    if (b && state.data) { const r = state.data.find((x: any) => x.id === b); if (r) setSel({ [b]: r.remaining_cents }); }
  }, [state.data]);
  const total = Object.values(sel).reduce((s, v) => s + v, 0);
  return (
    <>
      <PageHeader title="Pay bills" crumbs={[{ label: 'Bills', to: '/accounting/bills' }, { label: 'Pay bills' }]} sub="Select bills and amounts. One payment is created per vendor." />
      <Card>
        <div className="form-grid cols3" style={{ gridTemplateColumns: 'repeat(4, minmax(0,1fr))' }}>
          <Field label="Pay from" required><EntitySelect source="bank" value={h.bank_account_id} onChange={(x) => setH({ ...h, bank_account_id: x })} /></Field>
          <Field label="Payment date" required><DateInput value={h.date} onChange={(d) => setH({ ...h, date: d })} /></Field>
          <Field label="Method"><Select value={h.payment_method} options={PAYMENT_METHODS} onChange={(x) => setH({ ...h, payment_method: x })} /></Field>
          <Field label="Starting check # (optional)"><input value={h.reference || ''} onChange={(e) => setH({ ...h, reference: e.target.value })} /></Field>
        </div>
      </Card>
      <Card tight>
        <Async state={state}>
          {(rows) => <DataTable rows={rows} selectable selected={new Set(Object.keys(sel).map(Number))} onSelect={(s) => setSel(Object.fromEntries([...s].map((id) => [id, sel[id] ?? rows.find((r: any) => r.id === id)!.remaining_cents])))} empty={<Empty icon="dollar" title="No unpaid bills" />} columns={[
            { key: 'due_date', label: 'Due', type: 'date', render: (r) => <span className={r.status === 'Overdue' ? 'danger-text' : ''}>{fmtDate(r.due_date)}</span> }, { key: 'vendor_name', label: 'Vendor' }, { key: 'reference', label: 'Ref' }, { key: 'property_names', label: 'Property' },
            { key: 'remaining_cents', label: 'Remaining', type: 'money' },
            { key: 'pay', label: 'Amount to pay', sortable: false, render: (r) => sel[r.id] !== undefined ? <div style={{ width: 140 }} onClick={(e) => e.stopPropagation()}><MoneyInput value={sel[r.id]} onChange={(c) => setSel({ ...sel, [r.id]: Math.min(c, r.remaining_cents) })} /></div> : null },
          ]} />}
        </Async>
        <div className="tbl-foot" style={{ fontSize: 15 }}>
          <span>{Object.keys(sel).length} bills selected · Total <b><Money cents={total} /></b></span>
          <button className="btn primary" disabled={busy || !total || !h.bank_account_id} onClick={async () => { const r = await run(() => api.bills.pay({ ...h, items: Object.entries(sel).map(([bill_id, amount_cents]) => ({ bill_id: Number(bill_id), amount_cents })) }), 'Bills paid'); if (r) nav('/accounting/bills?status=Paid'); }}>Pay {fmtMoney(total)}</button>
        </div>
      </Card>
    </>
  );
}

export function Recurring() {
  const ra = useRowActions();
  const [kind, setKind] = useState('All');
  const state = useData(() => api.recurring.list({ kind: kind === 'All' ? undefined : kind }), [kind]);
  const [edit, setEdit] = useState<any>(null);
  const { run } = useAction();
  const confirm = useConfirm();
  return (
    <>
      <PageHeader title="Recurring transactions" sub="Charges, credits and bills that post automatically" actions={<>
        <button className="btn" onClick={() => run(() => api.system.runDaily(), 'Recurring transactions processed')}><Icon name="refresh" size={16} /> Process now</button>
        <button className="btn primary" onClick={() => setEdit({ kind: 'Bill' })}><Icon name="plus" size={16} /> Recurring bill</button>
        <button className="btn" onClick={() => setEdit({ kind: 'Charge' })}><Icon name="plus" size={16} /> Recurring charge</button>
      </>} />
      <Card tight>
        <Async state={state}>
          {(rows) => <DataTable rowMenu={(r: any) => [r.is_active && { label: 'Stop recurring', danger: true, onClick: () => ra.ask('Stop this recurring item? Nothing already posted changes.', () => api.recurring.remove(r.id), 'Stopped', 'Stop') }]} openLabel="Edit" exportName="recurring" rows={rows} onRowClick={(r) => setEdit(r)} toolbar={<Pills options={['All', 'Charge', 'Credit', 'Bill']} value={kind} onChange={setKind} />} columns={[
            { key: 'kind', label: 'Type' }, { key: 'party', label: 'Lease / vendor' }, { key: 'memo', label: 'Memo' }, { key: 'gl_name', label: 'Account' },
            { key: 'frequency', label: 'Frequency' }, { key: 'next_date', label: 'Next date', type: 'date' }, { key: 'end_date', label: 'End', type: 'date' }, { key: 'amount_cents', label: 'Amount', type: 'money' },
            { key: 'x', label: '', sortable: false, render: (r) => <button className="icon-btn" onClick={async (e) => { e.stopPropagation(); if (await confirm('Stop this recurring transaction?', { danger: true, ok: 'Stop' })) run(() => api.recurring.remove(r.id), 'Stopped'); }}><Icon name="trash" size={16} /></button> },
          ]} />}
        </Async>
      </Card>
      {edit && <RecurringModal item={edit.id ? edit : undefined} defaults={edit.id ? undefined : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

export function Budgets() {
  const ra = useRowActions();
  const state = useData(() => api.budgets.list(), []);
  const [add, setAdd] = useState(false);
  const nav = useNavigate();
  return (
    <>
      <PageHeader title="Budgets" actions={<button className="btn primary" onClick={() => setAdd(true)}><Icon name="plus" size={16} /> New budget</button>} />
      <Card tight>
        <Async state={state}>
          {(rows) => <DataTable rowMenu={(r: any) => [{ label: 'Budget vs. actual', to: `/reports/budget_vs_actual?budget_id=${r.id}` }, 'sep', { label: 'Delete budget', danger: true, onClick: () => ra.ask(`Delete the budget "${r.name}"?`, () => api.budgets.remove(r.id), 'Budget deleted') }]} rows={rows} onRowClick={(r) => nav(`/accounting/budgets/${r.id}`)} empty={<Empty icon="chart" title="No budgets yet" />} columns={[{ key: 'name', label: 'Budget' }, { key: 'property_name', label: 'Property', value: (r) => r.property_name || 'All properties' }, { key: 'fiscal_year', label: 'Year' }, { key: 'total_cents', label: 'Budgeted total', type: 'money' }]} />}
        </Async>
      </Card>
      {add && <FormModal title="New budget" onClose={() => setAdd(false)} initial={{ fiscal_year: Number(today().slice(0, 4)) }} fields={[{ name: 'name', label: 'Name', required: true, span: 2 }, { name: 'property_id', label: 'Property', type: 'property', placeholder: 'All properties' }, { name: 'fiscal_year', label: 'Fiscal year', type: 'number', required: true }]} onSubmit={async (v) => { const id = await api.budgets.save(v); nav(`/accounting/budgets/${id}`); }} />}
    </>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function BudgetDetail() {
  const id = Number(useParams().id);
  const state = useData(() => api.budgets.get(id), [id], { live: false });
  const vs = useData(() => api.budgets.vsActual(id), [id]);
  const [grid, setGrid] = useState<Record<number, number[]> | null>(null);
  const [view, setView] = useState('Edit budget');
  const { run, busy } = useAction();
  const confirm = useConfirm();
  const nav = useNavigate();
  useEffect(() => { if (state.data) setGrid(state.data.grid); }, [state.data]);
  return (
    <Async state={state}>
      {(d) => (
        <>
          <PageHeader title={d.budget.name} crumbs={[{ label: 'Budgets', to: '/accounting/budgets' }, { label: d.budget.name }]} sub={`Fiscal year ${d.budget.fiscal_year}`} actions={<>
            <Pills options={['Edit budget', 'Budget vs. actual']} value={view} onChange={setView} />
            {view === 'Edit budget' && <button className="btn primary" disabled={busy} onClick={() => run(() => api.budgets.save({ ...d.budget, grid: grid as any }), 'Budget saved')}>Save budget</button>}
            <button className="btn danger" onClick={async () => { if (await confirm('Delete this budget?', { danger: true, ok: 'Delete' })) { await run(() => api.budgets.remove(id)); nav('/accounting/budgets'); } }}>Delete</button>
          </>} />
          {view === 'Edit budget' && grid && (
            <Card tight>
              <div className="table-wrap">
                <table className="tbl lines-table">
                  <thead><tr><th>Account</th>{MONTHS.map((m) => <th key={m} className="num">{m}</th>)}<th className="num">Total</th><th /></tr></thead>
                  <tbody>
                    {['Income', 'Expense'].map((type) => (
                      <BudgetSection key={type} type={type} accounts={d.accounts.filter((a: any) => a.type === type)} grid={grid} setGrid={setGrid} />
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
          {view === 'Budget vs. actual' && <Card tight><ReportTable id="budget_vs_actual" params={{ budget_id: id }} /></Card>}
          {vs.error && <div className="alert">{vs.error}</div>}
        </>
      )}
    </Async>
  );
}

function BudgetSection({ type, accounts, grid, setGrid }: { type: string; accounts: any[]; grid: Record<number, number[]>; setGrid: (g: Record<number, number[]>) => void }) {
  const [showAll, setShowAll] = useState(false);
  const visible = accounts.filter((a) => showAll || grid[a.id].some((x) => x));
  const total = useMemo(() => accounts.reduce((s, a) => s + grid[a.id].reduce((x, y) => x + y, 0), 0), [grid, accounts]);
  return (
    <>
      <tr className="header"><td colSpan={15}>{type} <button className="btn link small" onClick={() => setShowAll(!showAll)}>{showAll ? 'Hide empty accounts' : 'Show all accounts'}</button></td></tr>
      {visible.map((a) => (
        <tr key={a.id}>
          <td className="nowrap">{a.number} {a.name}</td>
          {grid[a.id].map((v, i) => (
            <td key={i} style={{ minWidth: 92 }}><MoneyInput value={v || null} onChange={(c) => setGrid({ ...grid, [a.id]: grid[a.id].map((x, j) => (j === i ? c : x)) })} /></td>
          ))}
          <td className="num"><Money cents={grid[a.id].reduce((s, x) => s + x, 0)} /></td>
          <td><button className="btn sm" title="Copy January to all months" onClick={() => setGrid({ ...grid, [a.id]: Array(12).fill(grid[a.id][0]) })}>Fill →</button></td>
        </tr>
      ))}
      <tr className="subtotal"><td>Total {type.toLowerCase()}</td><td colSpan={12} /><td className="num"><Money cents={total} /></td><td /></tr>
    </>
  );
}

export function ManagementFees() {
  const [month, setMonth] = useState(today().slice(0, 7));
  const state = useData(() => api.managementFees.calculate({ month }), [month]);
  const { run, busy } = useAction();
  return (
    <>
      <PageHeader title="Management fees" sub="Fees calculated as a percentage of income collected per property" actions={<input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />} />
      <Card tight>
        <Async state={state}>
          {(rows) => {
            const pending = rows.filter((r: any) => !r.posted_id && r.fee_cents > 0);
            return (
              <>
                <DataTable search={false} rows={rows} rowKey="property_id" columns={[
                  { key: 'property_name', label: 'Property' }, { key: 'pct', label: 'Fee %', type: 'pct' }, { key: 'collected_cents', label: 'Collected', type: 'money' }, { key: 'fee_cents', label: 'Fee', type: 'money' },
                  { key: 'posted', label: 'Status', render: (r) => (r.posted_id ? <Link to={`/accounting/transactions/${r.posted_id}`}><StatusBadge status="Paid" /></Link> : r.fee_cents ? <StatusBadge status="Unpaid" /> : <span className="faint">No fee</span>) },
                ]} totals={{ property_name: 'Total', collected_cents: fmtMoney(sumBy(rows, (r: any) => r.collected_cents)), fee_cents: fmtMoney(sumBy(rows, (r: any) => r.fee_cents)) }} />
                <div className="tbl-foot"><button className="btn primary" disabled={busy || !pending.length} onClick={() => run(() => api.managementFees.post({ month, property_ids: pending.map((r: any) => r.property_id) }), `Posted ${pending.length} management fees`)}>Post {pending.length} fee{pending.length === 1 ? '' : 's'} ({fmtMoney(sumBy(pending, (r: any) => r.fee_cents))})</button></div>
              </>
            );
          }}
        </Async>
      </Card>
    </>
  );
}

export function OwnerDraws() {
  const state = useData(() => api.ownerDraws.suggest(), []);
  const { open } = useSession();
  return (
    <>
      <PageHeader title="Owner draws" sub="Cash available to distribute after reserves, unpaid bills and deposits held" />
      <Card tight>
        <Async state={state}>
          {(rows) => <DataTable search={false} rows={rows} rowKey="property_id" columns={[
            { key: 'property_name', label: 'Property', render: (r) => <Link to={`/rentals/properties/${r.property_id}`}>{r.property_name}</Link> },
            { key: 'owners', label: 'Owners', value: (r) => r.owners.map((o: any) => `${o.name} (${o.ownership_pct}%)`).join(', ') },
            { key: 'cash_cents', label: 'Cash', type: 'money' }, { key: 'reserve_cents', label: 'Reserve', type: 'money' }, { key: 'unpaid_bills_cents', label: 'Unpaid bills', type: 'money' }, { key: 'deposits_held_cents', label: 'Deposits held', type: 'money' },
            { key: 'available_cents', label: 'Available', type: 'money', render: (r) => <b><Money cents={r.available_cents} /></b> },
            { key: 'x', label: '', sortable: false, render: (r) => r.available_cents > 0 && r.owners.length ? <button className="btn sm primary" onClick={() => open('ownerDistribution', { defaults: { property_id: r.property_id, owner_id: r.owners[0].id, bank_account_id: r.operating_account_id, amount_cents: Math.round((r.available_cents * r.owners[0].ownership_pct) / 100) } })}>Distribute</button> : null },
          ]} />}
        </Async>
      </Card>
    </>
  );
}
