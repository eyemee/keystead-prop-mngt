import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { Async, Badge, Card, Empty, Money, Stat, StatusBadge, useData } from '../components/ui';
import { useSession } from '../session';
import { fmtDate, fmtMoney } from '../../core/util';
import { Icon } from '../components/Icon';

export function Dashboard() {
  const state = useData(() => api.dashboard.summary(), []);
  const { user, open } = useSession();
  const nav = useNavigate();
  const hour = new Date().getHours();
  return (
    <Async state={state}>
      {(d) => (
        <div className="stack">
          <div className="page-head">
            <div className="titles">
              <h1>Good {hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'}, {user.first_name}</h1>
              <div className="sub">{d.company} · {fmtDate(d.today)}</div>
            </div>
            <div className="actions">
              <button className="btn" onClick={() => open('payment')}><Icon name="dollar" size={16} /> Receive payment</button>
              <button className="btn" onClick={() => open('task')}><Icon name="check" size={16} /> New task</button>
              <button className="btn" onClick={() => open('workOrder')}><Icon name="wrench" size={16} /> Work order</button>
            </div>
          </div>

          <div className="grid g4">
            <Stat label="Occupancy" value={`${Math.round(d.occupancy.rate * 1000) / 10}%`} hint={`${d.occupancy.occupied} of ${d.occupancy.units} units occupied`} to="/rentals/rent-roll" />
            <Stat label="Outstanding balances" value={fmtMoney(d.outstanding.total)} tone={d.outstanding.total > 0 ? 'danger' : undefined} hint={`${d.outstanding.count} resident accounts`} to="/rentals/outstanding" />
            <Stat label="Collected this month" value={fmtMoney(d.collections.collected)} hint={`${fmtMoney(d.collections.charged)} charged`} to="/reports/cash_flow" />
            <Stat label="Undeposited funds" value={fmtMoney(d.banking.undeposited_cents)} hint={`${d.banking.undeposited_count} payments to deposit`} to="/accounting/banking/deposit" />
          </div>

          <div className="grid g3">
            <Card title="Tasks" actions={<Link to="/tasks?view=Open" className="btn sm ghost">View all</Link>} tight>
              <div className="bucket-row" style={{ borderBottom: '1px solid var(--border)' }}>
                <Link to="/tasks?view=Open"><div className="n">{d.tasks.incomingCount}</div><div className="l">Incoming requests</div></Link>
                <Link to="/tasks?view=Mine"><div className="n">{d.tasks.mineCount}</div><div className="l">Assigned to me</div></Link>
                <Link to="/tasks?view=Overdue"><div className={`n ${d.tasks.overdueCount ? 'danger-text' : ''}`}>{d.tasks.overdueCount}</div><div className="l">Overdue</div></Link>
                <Link to="/tasks?view=Unassigned"><div className="n">{d.tasks.open}</div><div className="l">All open</div></Link>
              </div>
              <TaskList items={[...d.tasks.overdue, ...d.tasks.mine.filter((m: any) => !m.is_overdue)].slice(0, 6)} empty="No overdue tasks or tasks assigned to you." />
            </Card>

            <Card title="Expiring leases" actions={<Link to="/leasing/renewals" className="btn sm ghost">Renewals</Link>} tight>
              <div className="bucket-row" style={{ borderBottom: '1px solid var(--border)' }}>
                {['0-30 days', '31-60 days', '61-90 days', 'Expired'].map((b) => (
                  <Link key={b} to="/leasing/renewals"><div className={`n ${b === 'Expired' && d.expiring.buckets[b] ? 'danger-text' : ''}`}>{d.expiring.buckets[b] || 0}</div><div className="l">{b}</div></Link>
                ))}
              </div>
              {d.expiring.list.length === 0 ? <Empty icon="key" title="No leases expiring in 90 days" /> : (
                <ul className="list">
                  {d.expiring.list.slice(0, 5).map((l: any) => (
                    <li key={l.id}><div className="grow"><div className="title"><Link to={`/leases/${l.id}`}>{l.label}</Link></div><div className="meta">Ends {fmtDate(l.end_date)} · {l.days_left} days</div></div><StatusBadge status={l.renewal_status} /></li>
                  ))}
                </ul>
              )}
            </Card>

            <Card title="Outstanding balances" actions={<Link to="/rentals/outstanding" className="btn sm ghost">View all</Link>} tight>
              <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border)' }}>
                <AgingBar o={d.outstanding} />
              </div>
              {d.outstanding.top.length === 0 ? <Empty icon="dollar" title="Everyone is paid up" /> : (
                <ul className="list">
                  {d.outstanding.top.slice(0, 5).map((r: any) => (
                    <li key={r._link}><div className="grow"><div className="title"><Link to={r._link}>{r.lease}</Link></div><div className="meta">{r.d90 ? '90+ days' : r.d60 ? '61-90 days' : r.d30 ? '31-60 days' : '0-30 days'}</div></div><Money cents={r.total} tone /></li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <div className="grid g3">
            <Card title="Work orders" actions={<Link to="/maintenance/work-orders" className="btn sm ghost">View all</Link>} tight>
              {d.workOrders.list.length === 0 ? <Empty icon="wrench" title="No open work orders" /> : (
                <ul className="list">
                  {d.workOrders.list.slice(0, 6).map((w: any) => (
                    <li key={w.id}><div className="grow"><div className="title"><Link to={`/maintenance/work-orders/${w.id}`}>{w.title}</Link></div><div className="meta">{[w.property_name, w.unit_number].filter(Boolean).join(' - ')} · {w.vendor_name || 'No vendor'}{w.due_date ? ` · due ${fmtDate(w.due_date)}` : ''}</div></div>{w.is_overdue ? <Badge tone="danger">Overdue</Badge> : <StatusBadge status={w.status} />}</li>
                  ))}
                </ul>
              )}
            </Card>

            <Card title="Rental applications" actions={<Link to="/leasing/applicants" className="btn sm ghost">Applicants</Link>} tight>
              <div className="bucket-row" style={{ gridTemplateColumns: 'repeat(3,1fr)', borderBottom: '1px solid var(--border)' }}>
                <Link to="/leasing/listings"><div className="n">{d.listings.vacant}</div><div className="l">Vacant units</div></Link>
                <Link to="/leasing/listings"><div className="n">{d.listings.listed}</div><div className="l">Listed</div></Link>
                <Link to="/leasing/listings"><div className={`n ${d.listings.unlisted ? 'warn-text' : ''}`}>{d.listings.unlisted}</div><div className="l">Not listed</div></Link>
              </div>
              {d.applications.list.length === 0 ? <Empty icon="users" title="No applications awaiting a decision" /> : (
                <ul className="list">
                  {d.applications.list.slice(0, 5).map((a: any) => (
                    <li key={a.id}><div className="grow"><div className="title"><Link to={`/leasing/applicants/${a.id}`}>{a.name}</Link></div><div className="meta">{a.property_name ? `${a.property_name} - ${a.unit_number}` : 'No unit'} · applied {fmtDate(a.application_date)}</div></div><StatusBadge status={a.status} /></li>
                  ))}
                </ul>
              )}
            </Card>

            <Card title="Banking" actions={<Link to="/accounting/banking" className="btn sm ghost">Accounts</Link>} tight>
              <ul className="list">
                {d.banking.accounts.map((a: any) => (
                  <li key={a.id}><div className="grow"><div className="title"><Link to={`/accounting/banking/${a.id}`}>{a.name}</Link></div><div className="meta">{a.bank_name || 'Bank'}{a.account_last4 ? ` ••${a.account_last4}` : ''}{a.last_reconciled ? ` · reconciled ${fmtDate(a.last_reconciled)}` : ' · never reconciled'}</div></div><Money cents={a.balance_cents} /></li>
                ))}
                <li><div className="grow"><div className="title">Unpaid bills</div><div className="meta">{d.bills.count} bills{d.bills.overdue ? ` · ${d.bills.overdue} overdue` : ''}</div></div><Link to="/accounting/bills"><Money cents={d.bills.total} /></Link></li>
              </ul>
              {d.banking.undeposited_count > 0 && <div style={{ padding: 12 }}><button className="btn primary sm" onClick={() => nav('/accounting/banking/deposit')}>Deposit {d.banking.undeposited_count} payments</button></div>}
            </Card>
          </div>

          <div className="grid g2">
            <Card title="Recent payments" actions={<Link to="/accounting/transactions?type=Payment" className="btn sm ghost">View all</Link>} tight>
              {d.recentPayments.length === 0 ? <Empty icon="dollar" title="No payments yet" /> : (
                <ul className="list">
                  {d.recentPayments.map((p: any) => (
                    <li key={p.id}><div className="grow"><div className="title"><Link to={p.lease_id ? `/leases/${p.lease_id}` : `/accounting/transactions/${p.id}`}>{p.label}</Link></div><div className="meta">{fmtDate(p.date)} · {p.payment_method}{p.reference ? ` #${p.reference}` : ''}</div></div><Money cents={p.total_cents} /></li>
                  ))}
                </ul>
              )}
            </Card>
            <Card title="Compliance & alerts" tight>
              <ul className="list">
                {d.insuranceExpiring.map((v: any) => (
                  <li key={v.id}><Icon name="alert" size={16} className={v.insurance_expiration < d.today ? 'danger-text' : 'warn-text'} /><div className="grow"><div className="title"><Link to={`/maintenance/vendors/${v.id}`}>{v.name}</Link></div><div className="meta">Liability insurance {v.insurance_expiration < d.today ? 'expired' : 'expires'} {fmtDate(v.insurance_expiration)}</div></div></li>
                ))}
                <li><Icon name="megaphone" size={16} className="muted" /><div className="grow"><div className="title"><Link to="/communication/announcements">Active announcements</Link></div></div><Badge>{d.announcementsActive}</Badge></li>
                <li><Icon name="community" size={16} className="muted" /><div className="grow"><div className="title"><Link to="/associations/violations">Open association violations</Link></div></div><Badge tone={d.violationsOpen ? 'warn' : undefined}>{d.violationsOpen}</Badge></li>
              </ul>
            </Card>
          </div>
        </div>
      )}
    </Async>
  );
}

function AgingBar({ o }: { o: any }) {
  const parts = [
    { k: 'current', label: '0-30', color: '#f0b429' },
    { k: 'd30', label: '31-60', color: '#e8833a' },
    { k: 'd60', label: '61-90', color: '#d64545' },
    { k: 'd90', label: '90+', color: '#8a1c1c' },
  ];
  const total = parts.reduce((s, p) => s + Math.max(0, o[p.k]), 0) || 1;
  return (
    <div>
      <div className="bar" style={{ height: 12 }}>{parts.map((p) => <div key={p.k} style={{ width: `${(Math.max(0, o[p.k]) / total) * 100}%`, background: p.color }} title={`${p.label}: ${fmtMoney(o[p.k])}`} />)}</div>
      <div className="row wrap small" style={{ marginTop: 8, gap: 14 }}>
        {parts.map((p) => <span key={p.k}><span style={{ display: 'inline-block', width: 9, height: 9, borderRadius: 2, background: p.color, marginRight: 5 }} />{p.label}: <b>{fmtMoney(o[p.k])}</b></span>)}
      </div>
    </div>
  );
}

function TaskList({ items, empty }: { items: any[]; empty: string }) {
  if (!items.length) return <Empty icon="check" title={empty} />;
  return (
    <ul className="list">
      {items.map((t) => (
        <li key={t.id}><div className="grow"><div className="title"><Link to={`/tasks/${t.id}`}>{t.subject}</Link></div><div className="meta">{t.task_type}{t.property_name ? ` · ${t.property_name}` : ''}{t.due_date ? ` · due ${fmtDate(t.due_date)}` : ''}</div></div>{t.is_overdue ? <Badge tone="danger">Overdue</Badge> : <StatusBadge status={t.priority} />}</li>
      ))}
    </ul>
  );
}
