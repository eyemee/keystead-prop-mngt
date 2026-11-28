import React, { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { Async, Card, DataTable, DateInput, Field, PageHeader, Select, useData, type Col } from '../components/ui';
import { EntitySelect } from '../components/forms';
import { bridge } from '../platform';
import { fmtMoney, today } from '../../core/util';
import { Icon } from '../components/Icon';

export function ReportTable({ id, params, toolbar }: { id: string; params: Record<string, any>; toolbar?: React.ReactNode }) {
  const state = useData(() => api.reports.run({ id, params }), [id, JSON.stringify(params)]);
  const nav = useNavigate();
  return (
    <Async state={state}>
      {(r) => {
        const cols: Col[] = r.columns.map((c: any) => ({ key: c.key, label: c.label, type: c.type, sortable: !r.rows.some((x: any) => x._style) }));
        const totals = r.totals ? Object.fromEntries(Object.entries(r.totals).map(([k, v]) => { const c = r.columns.find((x: any) => x.key === k); return [k, c?.type === 'money' ? fmtMoney(v as number) : v as any]; })) : undefined;
        return (
          <div className="report-paper">
            <div style={{ padding: '14px 16px 0' }}><h2>{r.title}</h2>{r.subtitle && <div className="muted small">{r.subtitle}</div>}{r.notes && <div className={`small ${r.notes === 'Balanced' ? 'ok-text' : 'danger-text'}`}>{r.notes}</div>}</div>
            <DataTable columns={cols} rows={r.rows.map((x: any, i: number) => ({ ...x, id: i }))} pageSize={1000} search={!r.rows.some((x: any) => x._style)} exportName={id} toolbar={toolbar}
              rowClassName={(x) => x._style || ''} onRowClick={(x) => x._link && nav(x._link)} totals={totals} />
          </div>
        );
      }}
    </Async>
  );
}

export function ReportsPage() {
  const state = useData(() => api.reports.catalog(), []);
  const [q, setQ] = useState('');
  return (
    <>
      <PageHeader title="Reports" sub="Financial, rental, leasing and vendor reports" />
      <input type="search" placeholder="Find a report…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 320, marginBottom: 16 }} />
      <Async state={state}>
        {(cat) => {
          const list = cat.filter((r: any) => !q || `${r.name} ${r.description}`.toLowerCase().includes(q.toLowerCase()));
          const groups = [...new Set(list.map((r: any) => r.category))] as string[];
          return (
            <div className="grid g3">
              {groups.map((g) => (
                <Card key={g} title={g} tight>
                  <ul className="list">
                    {list.filter((r: any) => r.category === g).map((r: any) => (
                      <li key={r.id}><Icon name="report" size={16} className="muted" /><div className="grow"><div className="title"><Link to={`/reports/${r.id}`}>{r.name}</Link></div><div className="meta">{r.description}</div></div></li>
                    ))}
                  </ul>
                </Card>
              ))}
            </div>
          );
        }}
      </Async>
    </>
  );
}

function defaultFor(d?: string) {
  const t = today();
  if (d === 'today') return t;
  if (d === 'monthStart') return t.slice(0, 8) + '01';
  if (d === 'yearStart') return t.slice(0, 4) + '-01-01';
  if (d === 'thisYear') return t.slice(0, 4);
  return d ?? null;
}

export function ReportView() {
  const id = useParams().id!;
  const [sp] = useSearchParams();
  return <ReportViewInner key={id + sp.toString()} id={id} />;
}

function ReportViewInner({ id }: { id: string }) {
  const [sp] = useSearchParams();
  const catalog = useData(() => api.reports.catalog(), []);
  const def = catalog.data?.find((r: any) => r.id === id);
  const initial = useMemo(() => {
    if (!def) return null;
    const o: Record<string, any> = {};
    for (const p of def.params) {
      const v = sp.get(p.key);
      o[p.key] = v !== null ? (['property', 'owner', 'lease', 'account', 'budget'].includes(p.type) ? Number(v) : v) : defaultFor(p.default);
    }
    return o;
  }, [def]);
  const [params, setParams] = useState<Record<string, any> | null>(null);
  const [draft, setDraft] = useState<Record<string, any> | null>(null);
  if (!def || !initial) return <Async state={catalog}>{() => <div className="alert">Unknown report</div>}</Async>;
  const cur = draft ?? initial;
  const run = params ?? (def.params.every((p: any) => !p.required || initial[p.key]) ? initial : null);
  const set = (k: string, v: any) => setDraft({ ...cur, [k]: v });
  return (
    <>
      <PageHeader title={def.name} crumbs={[{ label: 'Reports', to: '/reports' }, { label: def.name }]} sub={def.description}
        actions={<><button className="btn" onClick={() => window.print()}><Icon name="print" size={16} /> Print</button><button className="btn" onClick={() => bridge.printToPDF({ name: def.id })}><Icon name="download" size={16} /> Save PDF</button></>} />
      {def.params.length > 0 && (
        <Card className="no-print">
          <div className="row wrap" style={{ alignItems: 'flex-end' }}>
            {def.params.map((p: any) => (
              <Field key={p.key} label={p.label} required={p.required}>
                <div style={{ minWidth: 200 }}>
                  {p.type === 'date' && <DateInput value={cur[p.key]} onChange={(v) => set(p.key, v)} />}
                  {p.type === 'year' && <input type="number" value={cur[p.key] ?? ''} onChange={(e) => set(p.key, e.target.value)} />}
                  {p.type === 'number' && <input type="number" value={cur[p.key] ?? ''} onChange={(e) => set(p.key, e.target.value)} />}
                  {p.type === 'select' && <Select value={cur[p.key]} options={p.options} onChange={(v) => set(p.key, v)} />}
                  {p.type === 'property' && <EntitySelect source="property" value={cur[p.key]} onChange={(v) => set(p.key, v)} placeholder="All" />}
                  {p.type === 'owner' && <EntitySelect source="owner" value={cur[p.key]} onChange={(v) => set(p.key, v)} />}
                  {p.type === 'lease' && <EntitySelect source="leaseAll" value={cur[p.key]} onChange={(v) => set(p.key, v)} />}
                  {p.type === 'account' && <EntitySelect source="account" value={cur[p.key]} onChange={(v) => set(p.key, v)} placeholder="All accounts" />}
                  {p.type === 'budget' && <EntitySelect source="budget" value={cur[p.key]} onChange={(v) => set(p.key, v)} />}
                </div>
              </Field>
            ))}
            <button className="btn primary" onClick={() => setParams({ ...cur })}>Run report</button>
          </div>
        </Card>
      )}
      <Card tight>{run ? <ReportTable id={id} params={run} /> : <div className="empty">Choose the required options and run the report.</div>}</Card>
    </>
  );
}
