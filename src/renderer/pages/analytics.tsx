import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../api';
import { Async, Card, DataTable, PageHeader, Pills, Stat, useData } from '../components/ui';
import { EntitySelect } from '../components/forms';
import { useSession } from '../session';
import { fmtMoney } from '../../core/util';

// Categorical slots from the validated reference palette (light / dark steps).
const PALETTE = {
  light: { s1: '#257de0', s2: '#f47230', s3: '#00b894', grid: '#e6eaee', text: '#5e6c77', surface: '#ffffff' },
  dark: { s1: '#338ced', s2: '#e76624', s3: '#00a888', grid: '#253945', text: '#9bb0bd', surface: '#15232c' },
};

const money0 = (c: number) => (Math.abs(c) >= 100000000 ? `$${(c / 100000000).toFixed(1)}M` : Math.abs(c) >= 100000 ? `$${Math.round(c / 100000)}k` : `$${Math.round(c / 100)}`);
const monthLabel = (m: string) => new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1).toLocaleString('en-US', { month: 'short', year: '2-digit' });

export function AnalyticsPage() {
  const [months, setMonths] = useState('12');
  const [pid, setPid] = useState<number | null>(null);
  const [view, setView] = useState('Charts');
  const state = useData(() => api.dashboard.analytics({ months: Number(months), property_id: pid || undefined }), [months, pid]);
  const { theme } = useSession();
  const c = PALETTE[theme];
  const axis = { stroke: c.grid, tick: { fill: c.text, fontSize: 12 }, tickLine: false };
  const tip = { contentStyle: { background: c.surface, border: `1px solid ${c.grid}`, borderRadius: 8, color: 'var(--text)' }, cursor: { fill: c.grid, opacity: 0.5 } };
  return (
    <>
      <PageHeader title="Analytics hub" sub="Portfolio performance trends" actions={<><div style={{ width: 240 }}><EntitySelect source="property" value={pid} onChange={setPid} placeholder="All properties" /></div><Pills options={['6', '12', '24']} value={months} onChange={setMonths} /><Pills options={['Charts', 'Table']} value={view} onChange={setView} /></>} />
      <Async state={state}>
        {(d) => {
          const s = d.series.map((x: any) => ({ ...x, label: monthLabel(x.month) }));
          const ti = s.reduce((a: number, x: any) => a + x.income, 0);
          const te = s.reduce((a: number, x: any) => a + x.expense, 0);
          const tc = s.reduce((a: number, x: any) => a + x.charged, 0);
          const tcol = s.reduce((a: number, x: any) => a + x.collected, 0);
          const last = s.at(-1);
          if (view === 'Table') {
            return (
              <Card tight>
                <DataTable exportName="analytics" rowKey="month" rows={s} search={false} columns={[
                  { key: 'label', label: 'Month' }, { key: 'income', label: 'Income', type: 'money' }, { key: 'expense', label: 'Expenses', type: 'money' }, { key: 'noi', label: 'NOI', type: 'money' },
                  { key: 'charged', label: 'Charged', type: 'money' }, { key: 'collected', label: 'Collected', type: 'money' }, { key: 'occupancy', label: 'Occupancy', type: 'pct' },
                ]} />
              </Card>
            );
          }
          return (
            <div className="stack">
              <div className="grid g4">
                <Stat label={`Income (${months} mo)`} value={fmtMoney(ti)} />
                <Stat label="Net operating income" value={fmtMoney(ti - te)} hint={ti ? `${Math.round(((ti - te) / ti) * 100)}% margin` : undefined} />
                <Stat label="Collection rate" value={tc ? `${Math.round((tcol / tc) * 1000) / 10}%` : '—'} hint={`${fmtMoney(tcol)} of ${fmtMoney(tc)}`} />
                <Stat label="Occupancy (latest)" value={`${last?.occupancy ?? 0}%`} hint={d.avgDaysToComplete !== null ? `Avg ${d.avgDaysToComplete} days to complete work orders` : undefined} />
              </div>
              <div className="grid g2">
                <Card title="Income vs. expenses">
                  <ResponsiveContainer width="100%" height={280}>
                    <BarChart data={s} barGap={2} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke={c.grid} />
                      <XAxis dataKey="label" {...axis} />
                      <YAxis {...axis} axisLine={false} tickFormatter={money0} width={60} />
                      <Tooltip {...tip} formatter={(v: any) => fmtMoney(v)} />
                      <Legend wrapperStyle={{ color: c.text, fontSize: 12 }} />
                      <Bar dataKey="income" name="Income" fill={c.s1} radius={[4, 4, 0, 0]} maxBarSize={18} />
                      <Bar dataKey="expense" name="Expenses" fill={c.s2} radius={[4, 4, 0, 0]} maxBarSize={18} />
                    </BarChart>
                  </ResponsiveContainer>
                </Card>
                <Card title="Net operating income">
                  <ResponsiveContainer width="100%" height={280}>
                    <LineChart data={s} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke={c.grid} />
                      <XAxis dataKey="label" {...axis} />
                      <YAxis {...axis} axisLine={false} tickFormatter={money0} width={60} />
                      <Tooltip {...tip} cursor={{ stroke: c.text, strokeDasharray: '3 3' }} formatter={(v: any) => fmtMoney(v)} />
                      <Line type="monotone" dataKey="noi" name="NOI" stroke={c.s1} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, stroke: c.surface }} activeDot={{ r: 6 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </Card>
                <Card title="Charged vs. collected">
                  <ResponsiveContainer width="100%" height={280}>
                    <BarChart data={s} barGap={2} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke={c.grid} />
                      <XAxis dataKey="label" {...axis} />
                      <YAxis {...axis} axisLine={false} tickFormatter={money0} width={60} />
                      <Tooltip {...tip} formatter={(v: any) => fmtMoney(v)} />
                      <Legend wrapperStyle={{ color: c.text, fontSize: 12 }} />
                      <Bar dataKey="charged" name="Charged" fill={c.s1} radius={[4, 4, 0, 0]} maxBarSize={18} />
                      <Bar dataKey="collected" name="Collected" fill={c.s3} radius={[4, 4, 0, 0]} maxBarSize={18} />
                    </BarChart>
                  </ResponsiveContainer>
                </Card>
                <Card title="Occupancy rate">
                  <ResponsiveContainer width="100%" height={280}>
                    <LineChart data={s} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke={c.grid} />
                      <XAxis dataKey="label" {...axis} />
                      <YAxis {...axis} axisLine={false} domain={[0, 100]} tickFormatter={(v) => `${v}%`} width={48} />
                      <Tooltip {...tip} cursor={{ stroke: c.text, strokeDasharray: '3 3' }} formatter={(v: any) => `${v}%`} />
                      <Line type="monotone" dataKey="occupancy" name="Occupancy" stroke={c.s1} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, stroke: c.surface }} activeDot={{ r: 6 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </Card>
                <Card title="Expenses by category">
                  <ResponsiveContainer width="100%" height={Math.max(200, d.byExpense.length * 30)}>
                    <BarChart data={d.byExpense} layout="vertical" margin={{ top: 0, right: 16, left: 8, bottom: 0 }}>
                      <CartesianGrid horizontal={false} stroke={c.grid} />
                      <XAxis type="number" {...axis} tickFormatter={money0} />
                      <YAxis type="category" dataKey="name" {...axis} axisLine={false} width={170} />
                      <Tooltip {...tip} formatter={(v: any) => fmtMoney(v)} />
                      <Bar dataKey="amt" name="Expense" fill={c.s2} radius={[0, 4, 4, 0]} maxBarSize={16} />
                    </BarChart>
                  </ResponsiveContainer>
                </Card>
                <Card title="Performance by property" tight>
                  <DataTable search={false} rows={d.byProperty} columns={[
                    { key: 'name', label: 'Property' }, { key: 'income', label: 'Income', type: 'money' }, { key: 'expense', label: 'Expenses', type: 'money' },
                    { key: 'noi', label: 'NOI', type: 'money', value: (r) => r.income - r.expense },
                    { key: 'margin', label: 'Margin', type: 'pct', value: (r) => (r.income ? Math.round(((r.income - r.expense) / r.income) * 100) : null) },
                  ]} />
                </Card>
              </div>
            </div>
          );
        }}
      </Async>
    </>
  );
}
