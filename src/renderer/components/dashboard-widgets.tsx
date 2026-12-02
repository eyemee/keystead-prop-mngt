import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { api } from '../api';
import { Card, ErrorBox, Loading, Money } from './ui';
import { addDays, addMonths, daysBetween, endOfMonth, fmtDate, startOfMonth } from '../../core/util';

/* Chart colours shared by the donut widgets. */
const C = { purple: '#8b5cf6', amber: '#f5a524', red: '#b4352b', orangeRed: '#e8603c', gray: '#8a8f94' };

function ViewAll({ to, label = 'View all' }: { to: string; label?: string }) {
  return <Link to={to} className="w-viewall">{label} →</Link>;
}

function WidgetEmpty({ children }: { children: React.ReactNode }) {
  return <div className="w-empty">{children}</div>;
}

function WTabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: React.ReactNode }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="w-tabs" role="tablist">
      {tabs.map((t) => <button key={t.id} role="tab" aria-selected={value === t.id} className={value === t.id ? 'active' : ''} onClick={() => onChange(t.id)}>{t.label}</button>)}
    </div>
  );
}

function ago(today: string, d: string) {
  const n = daysBetween(d.slice(0, 10), today);
  return n <= 0 ? 'Today' : n === 1 ? 'Yesterday' : `${n} days ago`;
}

interface Slice { key: string; label: string; value: number; color: string; to?: string }

function Donut({ slices, total, caption }: { slices: Slice[]; total: number; caption: string }) {
  const data = total ? slices.filter((s) => s.value > 0) : [{ key: 'none', label: 'None', value: 1, color: 'var(--border)' }];
  return (
    <div className="w-donut">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={data} dataKey="value" nameKey="label" innerRadius="68%" outerRadius="100%" startAngle={90} endAngle={-270} stroke="var(--surface)" strokeWidth={2} isAnimationActive={false}>
            {data.map((s) => <Cell key={s.key} fill={s.color} />)}
          </Pie>
          {total > 0 && <Tooltip formatter={(v: number, n: string) => [v, n]} />}
        </PieChart>
      </ResponsiveContainer>
      <div className="w-donut-center"><div className="n">{total}</div><div className="l">{caption}</div></div>
    </div>
  );
}

function Legend({ groups }: { groups: { title: string; items: Slice[] }[] }) {
  return (
    <div className="w-legend">
      {groups.map((g) => (
        <div key={g.title}>
          <div className="w-legend-h">{g.title}</div>
          {g.items.map((s) => (
            <div key={s.key} className="w-legend-i">
              <span className="dot" style={{ background: s.color }} />
              {s.to ? <Link to={s.to}><b>{s.value}</b> {s.label}</Link> : <span><b>{s.value}</b> {s.label}</span>}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function RentersInsuranceWidget({ d }: { d: { msi: number; third_party: number; uninsured_required: number; uninsured_not_required: number; total: number } }) {
  const to = (c: string) => `/rentals/insurance?category=${encodeURIComponent(c)}`;
  const insured: Slice[] = [
    { key: 'msi', label: 'MSI policy', value: d.msi, color: C.purple, to: to('MSI') },
    { key: 'tp', label: 'Third party', value: d.third_party, color: C.amber, to: to('Third party') },
  ];
  const uninsured: Slice[] = [
    { key: 'ur', label: 'Uninsured and required', value: d.uninsured_required, color: C.red, to: to('Uninsured required') },
    { key: 'un', label: 'Uninsured and not required', value: d.uninsured_not_required, color: C.gray, to: to('Uninsured not required') },
  ];
  return (
    <Card title="Renters insurance" className="widget" tight>
      <div className="w-body">
        {d.total === 0 ? <WidgetEmpty>There are no active leases.</WidgetEmpty> : (
          <div className="w-split"><Donut slices={[...insured, ...uninsured]} total={d.total} caption="Total" /><Legend groups={[{ title: 'Insured', items: insured }, { title: 'Uninsured', items: uninsured }]} /></div>
        )}
      </div>
      <div className="w-foot"><ViewAll to="/rentals/insurance" /></div>
    </Card>
  );
}

export function RentalListingsWidget({ d }: { d: { total: number; vacant_unlisted: number; vacant_listed: number; occupied_unlisted: number; occupied_listed: number } }) {
  const vacant: Slice[] = [
    { key: 'vu', label: 'unlisted', value: d.vacant_unlisted, color: C.red, to: '/leasing/listings?view=Unlisted' },
    { key: 'vl', label: 'listed', value: d.vacant_listed, color: C.orangeRed, to: '/leasing/listings?view=Listed' },
  ];
  const occupied: Slice[] = [
    { key: 'ou', label: 'unlisted', value: d.occupied_unlisted, color: C.amber, to: '/rentals/rent-roll' },
    { key: 'ol', label: 'listed', value: d.occupied_listed, color: C.purple, to: '/leasing/listings?view=Listed' },
  ];
  return (
    <Card title="Rental listings" className="widget" tight>
      <div className="w-body">
        {d.total === 0 ? <WidgetEmpty>There are no rental units yet.</WidgetEmpty> : (
          <div className="w-split"><Donut slices={[...vacant, ...occupied]} total={d.total} caption="Total units" /><Legend groups={[{ title: 'Vacant units', items: vacant }, { title: 'Occupied units', items: occupied }]} /></div>
        )}
      </div>
      <div className="w-foot"><ViewAll to="/leasing/listings" /></div>
    </Card>
  );
}

type AppTab = 'New' | 'Undecided' | 'Approved';
export function RentalApplicationsWidget({ d, today }: { d: Record<AppTab, { count: number; list: any[] }>; today: string }) {
  const [tab, setTab] = useState<AppTab>(d.New.count ? 'New' : d.Undecided.count ? 'Undecided' : 'New');
  const cur = d[tab];
  return (
    <Card title="Rental applications" className="widget" tight>
      <WTabs tabs={(['New', 'Undecided', 'Approved'] as AppTab[]).map((t) => ({ id: t, label: `${t} (${d[t].count})` }))} value={tab} onChange={setTab} />
      <div className="w-body">
        {cur.list.length === 0 ? <WidgetEmpty>There are no {tab.toLowerCase()} applications in the last 30 days.</WidgetEmpty> : (
          <ul className="w-rows">
            {cur.list.map((a) => (
              <li key={a.id}><Link to={`/leasing/applicants/${a.id}`}>{a.name}{a.unit_number ? ` - ${a.unit_number}` : ''}</Link><span className="muted small">{ago(today, a.application_date)}</span></li>
            ))}
          </ul>
        )}
      </div>
      <div className="w-foot"><span className="muted">Showing {cur.list.length} of {cur.count} in last month</span><ViewAll to={`/leasing/applicants?status=${tab}`} /></div>
    </Card>
  );
}

export function AssociationBalancesWidget({ d }: { d: { total: number; count: number; top: any[] } }) {
  return (
    <Card title="Outstanding balances - associations" className="widget" tight>
      <div className="w-total"><span className="amt"><Money cents={d.total} /></span><span className="muted">Outstanding balances</span></div>
      <div className="w-body">
        {d.top.length === 0 ? <WidgetEmpty>All association owners are paid up.</WidgetEmpty> : (
          <ul className="w-rows">
            {d.top.map((r) => <li key={r._link}><Link to={r._link}>{r.lease}</Link><span className="num"><Money cents={r.total} /></span></li>)}
          </ul>
        )}
      </div>
      <div className="w-foot"><span className="muted">Showing {d.top.length} of {d.count}</span><ViewAll to="/associations/outstanding" /></div>
    </Card>
  );
}

type VTab = 'unresolved' | 'overdue';
export function ViolationsWidget({ d, today }: { d: { unresolved: any[]; unresolvedCount: number; overdue: any[]; overdueCount: number }; today: string }) {
  const [tab, setTab] = useState<VTab>('unresolved');
  const list = tab === 'unresolved' ? d.unresolved : d.overdue;
  const count = tab === 'unresolved' ? d.unresolvedCount : d.overdueCount;
  return (
    <Card title="Violations" className="widget" tight>
      <WTabs tabs={[{ id: 'unresolved', label: `Unresolved (${d.unresolvedCount})` }, { id: 'overdue', label: `Overdue (${d.overdueCount})` }]} value={tab} onChange={setTab} />
      <div className="w-body">
        {list.length === 0 ? <WidgetEmpty>{tab === 'unresolved' ? 'There are no violations in your associations.' : 'There are no overdue violations.'}</WidgetEmpty> : (
          <ul className="w-rows">
            {list.map((v) => (
              <li key={v.id}>
                <div className="grow"><Link to="/associations/violations">{v.title}</Link><div className="muted small">{v.property_name}{v.unit_number ? ` - ${v.unit_number}` : ''} · {v.status}</div></div>
                {v.due_date && <span className={`small ${v.due_date < today ? 'danger-text' : 'muted'}`}>Due {fmtDate(v.due_date)}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="w-foot"><span className="muted">Showing {list.length} of {count}</span><ViewAll to="/associations/violations" /></div>
    </Card>
  );
}

export function BankFeedWidget({ d }: { d: { count: number; total: number; list: any[] } }) {
  return (
    <Card title="Bank feed" className="widget" tight>
      <div className="w-body">
        {d.list.length === 0 ? <WidgetEmpty>There are no unmatched transactions at this time.</WidgetEmpty> : (
          <ul className="w-rows">
            {d.list.map((b) => (
              <li key={b.id}>
                <div className="grow"><span className="w-ellipsis">{b.description || b.reference || 'Bank transaction'}</span><div className="muted small">{fmtDate(b.date)} · {b.bank_account_name}</div></div>
                <span className="num"><Money cents={b.amount_cents} /></span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="w-foot"><span className="muted">{d.count ? `${d.count} unmatched` : ''}</span><ViewAll to="/accounting/bank-feed" label={d.count ? 'Review and match' : 'Bank feed'} /></div>
    </Card>
  );
}

const RANGES = ['Today', 'Last 7 days', 'Last 30 days', 'This month', 'Last month'] as const;
type Range = (typeof RANGES)[number];
function rangeDates(r: Range, today: string): [string, string] {
  switch (r) {
    case 'Today': return [today, today];
    case 'Last 7 days': return [addDays(today, -6), today];
    case 'Last 30 days': return [addDays(today, -29), today];
    case 'This month': return [startOfMonth(today), today];
    case 'Last month': { const m = addMonths(startOfMonth(today), -1); return [m, endOfMonth(m)]; }
  }
}
const short = (s: string) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;

export function RecentActivityWidget({ today }: { today: string }) {
  const [range, setRange] = useState<Range>('Last 7 days');
  const [state, setState] = useState<{ loading: boolean; error: string | null; data: any | null }>({ loading: false, error: null, data: null });
  const [from, to] = rangeDates(range, today);
  const load = async (f = from, t = to) => {
    setState({ loading: true, error: null, data: null });
    try { setState({ loading: false, error: null, data: await api.dashboard.listActivity({ from: f, to: t }) }); }
    catch (e: any) { setState({ loading: false, error: e?.message || String(e), data: null }); }
  };
  const change = (r: Range) => {
    setRange(r);
    if (state.data) { const [f, t] = rangeDates(r, today); load(f, t); }
  };
  return (
    <Card title="Recent activity" className="widget" tight>
      <div className="w-toolbar">
        <select value={range} onChange={(e) => change(e.target.value as Range)} aria-label="Date range">
          {RANGES.map((r) => { const [f, t] = rangeDates(r, today); return <option key={r} value={r}>{r} — {f === t ? short(f) : `${short(f)} - ${short(t)}`}</option>; })}
        </select>
      </div>
      <div className="w-body">
        {state.loading ? <Loading /> : state.error ? <div style={{ padding: 12 }}><ErrorBox error={state.error} /></div> : !state.data ? (
          <div className="w-cta"><div className="h">Ready for an update?</div><button className="btn" onClick={() => load()}>Load recent activity</button></div>
        ) : state.data.items.length === 0 ? <WidgetEmpty>No activity between {fmtDate(state.data.from)} and {fmtDate(state.data.to)}.</WidgetEmpty> : (
          <ul className="w-rows w-scroll">
            {state.data.items.map((e: any, i: number) => (
              <li key={i}>
                <div className="grow"><Link to={e.link}>{e.title}</Link><div className="muted small">{e.detail} · {fmtDate(e.at.slice(0, 10))}</div></div>
                {e.amount_cents ? <span className="num small"><Money cents={e.amount_cents} /></span> : null}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="w-foot">
        {state.data ? <span className="muted">Showing {state.data.items.length} of {state.data.total}</span> : <span className="muted">View communication activity in <Link to="/communication/email">Communication</Link>.</span>}
        {state.data && <button className="btn sm ghost" onClick={() => load()}>Refresh</button>}
      </div>
    </Card>
  );
}

