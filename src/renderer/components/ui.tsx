import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';
import { onMutation } from '../api';
import { fmtDate, fmtMoney, centsToInput, toCents } from '../../core/util';

// ---------------- data hooks ----------------

/** Runs an async loader; re-runs on deps change and after any mutation anywhere in the app. */
export function useData<T>(fn: () => Promise<T>, deps: any[] = [], opts: { live?: boolean } = { live: true }) {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const reload = useCallback(() => {
    const my = ++seq.current;
    setLoading(true);
    fnRef.current().then(
      (d) => { if (my === seq.current) { setData(d); setError(null); setLoading(false); } },
      (e) => { if (my === seq.current) { setError(e?.message || String(e)); setLoading(false); } },
    );
  }, []);
  useEffect(reload, deps);
  useEffect(() => (opts.live === false ? undefined : onMutation(() => setTimeout(reload, 0))), [reload, opts.live]);
  return { data, error, loading, reload, setData };
}

// ---------------- toasts ----------------
type Toast = { id: number; text: string; kind: 'ok' | 'error' | 'info' };
const ToastCtx = createContext<(text: string, kind?: Toast['kind']) => void>(() => undefined);
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: Toast['kind'] = 'ok') => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, text, kind }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), kind === 'error' ? 6000 : 3200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts">{items.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}</div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/** Wrap an async action with toast + busy state. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(fn: () => Promise<T>, success?: string): Promise<T | undefined> => {
    setBusy(true);
    try {
      const r = await fn();
      if (success) toast(success, 'ok');
      return r;
    } catch (e: any) {
      toast(e?.message || String(e), 'error');
      return undefined;
    } finally {
      setBusy(false);
    }
  }, [toast]);
  return { run, busy };
}

// ---------------- confirm ----------------
const ConfirmCtx = createContext<(msg: string, opts?: { title?: string; danger?: boolean; ok?: string }) => Promise<boolean>>(async () => false);
export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<{ msg: string; title?: string; danger?: boolean; ok?: string; resolve: (v: boolean) => void } | null>(null);
  const ask = useCallback((msg: string, opts: any = {}) => new Promise<boolean>((resolve) => setState({ msg, ...opts, resolve })), []);
  const close = (v: boolean) => { state?.resolve(v); setState(null); };
  return (
    <ConfirmCtx.Provider value={ask}>
      {children}
      {state && (
        <Modal title={state.title || 'Please confirm'} size="sm" onClose={() => close(false)} footer={<><button className="btn" onClick={() => close(false)}>Cancel</button><button className={`btn ${state.danger ? 'danger solid' : 'primary'}`} autoFocus onClick={() => close(true)}>{state.ok || 'OK'}</button></>}>
          <p className="pre">{state.msg}</p>
        </Modal>
      )}
    </ConfirmCtx.Provider>
  );
}
export const useConfirm = () => useContext(ConfirmCtx);

// ---------------- layout primitives ----------------
export function PageHeader({ title, sub, crumbs, actions }: { title: React.ReactNode; sub?: React.ReactNode; crumbs?: { label: string; to?: string }[]; actions?: React.ReactNode }) {
  useEffect(() => { if (typeof title === 'string') document.title = `${title} · Keystead`; }, [title]);
  return (
    <div className="page-head">
      <div className="titles">
        {crumbs && <div className="crumbs">{crumbs.map((c, i) => <span key={i}>{c.to ? <Link to={c.to}>{c.label}</Link> : c.label}{i < crumbs.length - 1 ? ' › ' : ''}</span>)}</div>}
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
      </div>
      {actions && <div className="actions no-print">{actions}</div>}
    </div>
  );
}

export function Card({ title, actions, children, tight, className }: { title?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; tight?: boolean; className?: string }) {
  return (
    <div className={`card ${className || ''}`}>
      {(title || actions) && <div className="card-h">{typeof title === 'string' ? <h2>{title}</h2> : <div style={{ flex: 1 }}>{title}</div>}{actions}</div>}
      <div className={`card-b ${tight ? 'tight' : ''}`}>{children}</div>
    </div>
  );
}

export function Stat({ label, value, hint, to, tone }: { label: string; value: React.ReactNode; hint?: React.ReactNode; to?: string; tone?: 'danger' | 'ok' | 'warn' }) {
  const inner = <><div className="label">{label}</div><div className={`value ${tone ? tone + '-text' : ''}`}>{value}</div>{hint && <div className="hint">{hint}</div>}</>;
  return to ? <Link to={to} className="card stat">{inner}</Link> : <div className="card stat">{inner}</div>;
}

export function Tabs({ tabs, value, onChange }: { tabs: (string | { id: string; label: React.ReactNode })[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="tabs">
      {tabs.map((t) => { const id = typeof t === 'string' ? t : t.id; return <button key={id} className={value === id ? 'active' : ''} onClick={() => onChange(id)}>{typeof t === 'string' ? t : t.label}</button>; })}
    </div>
  );
}

export function Pills({ options, value, onChange }: { options: string[]; value: string; onChange: (v: string) => void }) {
  return <div className="pills">{options.map((o) => <button key={o} className={o === value ? 'active' : ''} onClick={() => onChange(o)}>{o}</button>)}</div>;
}

export function Badge({ children, tone }: { children: React.ReactNode; tone?: 'ok' | 'warn' | 'danger' | 'info' | 'brand' }) {
  return <span className={`badge ${tone === 'brand' ? 'accent' : tone || ''}`}>{children}</span>;
}

const STATUS_TONE: Record<string, any> = {
  Active: 'ok', Occupied: 'ok', Paid: 'ok', Completed: 'ok', Approved: 'ok', Sent: 'ok', Finished: 'ok', Resolved: 'ok', Closed: 'info', Converted: 'info', Listed: 'brand',
  Future: 'info', 'In progress': 'info', Scheduled: 'info', Undecided: 'warn', 'Partially paid': 'warn', Deferred: 'warn', Logged: 'info', Expiring: 'warn', 'Pending review': 'warn', 'Not started': '', Generated: 'info',
  Past: '', Draft: 'warn', Vacant: 'warn', New: 'brand', Open: 'warn', Unpaid: 'warn',
  Overdue: 'danger', Rejected: 'danger', Failed: 'danger', Expired: 'danger', Cancelled: '', Denied: 'danger', High: 'danger', Low: '', Normal: 'info',
};
export function StatusBadge({ status }: { status?: string | null }) {
  if (!status) return null;
  return <Badge tone={STATUS_TONE[status]}>{status}</Badge>;
}

export function Empty({ icon = 'folder', title, children }: { icon?: string; title: string; children?: React.ReactNode }) {
  return <div className="empty"><Icon name={icon} size={36} /><div style={{ fontWeight: 600, color: 'var(--text)' }}>{title}</div>{children && <div style={{ marginTop: 6 }}>{children}</div>}</div>;
}

export function Loading() {
  return <div className="loading"><span className="spinner" /></div>;
}

export function ErrorBox({ error }: { error: string }) {
  return <div className="alert">{error}</div>;
}

/** Shows loading/error states then renders children with data. */
export function Async<T>({ state, children }: { state: { data?: T; error: string | null; loading: boolean }; children: (d: T) => React.ReactNode }) {
  if (state.error && state.data === undefined) return <ErrorBox error={state.error} />;
  if (state.data === undefined) return <Loading />;
  return <>{children(state.data)}</>;
}

export function Money({ cents, parens, tone }: { cents: number | null | undefined; parens?: boolean; tone?: boolean }) {
  const c = Number(cents || 0);
  return <span className={`mono ${tone && c > 0 ? 'danger-text' : ''}`}>{fmtMoney(c, { parens })}</span>;
}

// ---------------- modal ----------------
export function Modal({ title, children, footer, onClose, size }: { title: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode; onClose: () => void; size?: 'sm' | 'lg' | 'xl' }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${size || ''}`} role="dialog" aria-modal="true">
        <div className="modal-h"><h2>{title}</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" /></button></div>
        <div className="modal-b">{children}</div>
        {footer && <div className="modal-f">{footer}</div>}
      </div>
    </div>
  );
}

// ---------------- inputs ----------------
export function MoneyInput({ value, onChange, allowNegative, ...rest }: { value: number | null | undefined; onChange: (cents: number) => void; allowNegative?: boolean } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [text, setText] = useState(centsToInput(value ?? null));
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setText(value === null || value === undefined ? '' : centsToInput(value)); }, [value]);
  return (
    <div className="money-input">
      <span>$</span>
      <input {...rest} inputMode="decimal" value={text}
        onFocus={() => { focused.current = true; }}
        onChange={(e) => { const v = e.target.value; if (/^-?[\d,]*\.?\d{0,2}$/.test(v) || v === '') { setText(v); let c = toCents(v); if (!allowNegative) c = Math.abs(c); onChange(c); } }}
        onBlur={() => { focused.current = false; setText(text === '' ? '' : centsToInput(toCents(text))); }} />
    </div>
  );
}

export type Option = { value: any; label: string } | string;
export function Select({ value, onChange, options, placeholder, ...rest }: { value: any; onChange: (v: any) => void; options: Option[]; placeholder?: string } & Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange'>) {
  const norm = options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o));
  const isNum = norm.length > 0 && typeof norm[0].value === 'number';
  return (
    <select {...rest} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : isNum ? Number(e.target.value) : e.target.value)}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {norm.map((o) => <option key={String(o.value)} value={o.value}>{o.label}</option>)}
    </select>
  );
}

export function Field({ label, required, help, children, className }: { label?: React.ReactNode; required?: boolean; help?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <div className={`field ${className || ''}`}>
      {label && <label>{label}{required && <span className="req"> *</span>}</label>}
      {children}
      {help && <div className="help">{help}</div>}
    </div>
  );
}

export function DateInput({ value, onChange, ...rest }: { value: string | null | undefined; onChange: (v: string | null) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  return <input type="date" {...rest} value={value || ''} onChange={(e) => onChange(e.target.value || null)} />;
}

// ---------------- data table ----------------
export interface Col<T = any> {
  key: string;
  label: React.ReactNode;
  type?: 'money' | 'date' | 'number' | 'pct' | 'text';
  render?: (row: T) => React.ReactNode;
  value?: (row: T) => any; // for sort/search/export
  width?: number | string;
  className?: string;
  sortable?: boolean;
  exportable?: boolean;
}

export function cellValue(row: any, c: Col) {
  return c.value ? c.value(row) : row[c.key];
}

export function formatCell(v: any, type?: Col['type']) {
  if (v === null || v === undefined || v === '') return '';
  if (type === 'money') return fmtMoney(v);
  if (type === 'date') return fmtDate(v);
  if (type === 'pct') return `${v}%`;
  if (type === 'number') return Number(v).toLocaleString();
  return String(v);
}

export function toCSV(cols: Col[], rows: any[]) {
  const esc = (s: any) => { const t = s === null || s === undefined ? '' : String(s); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const exportCols = cols.filter((c) => c.exportable !== false && typeof c.label === 'string');
  const head = exportCols.map((c) => esc(c.label)).join(',');
  const body = rows.map((r) => exportCols.map((c) => { const v = cellValue(r, c); return esc(c.type === 'money' ? (v === null || v === undefined || v === '' ? '' : (Number(v) / 100).toFixed(2)) : c.type === 'date' ? fmtDate(v) : v); }).join(','));
  return [head, ...body].join('\r\n');
}

export function DataTable<T extends Record<string, any>>({ columns, rows, onRowClick, rowClassName, search = true, exportName, pageSize = 50, toolbar, empty, totals, initialSort, selectable, selected, onSelect, rowKey = 'id', rowMenu, openLabel = 'Open', rowLabel }: {
  columns: Col<T>[]; rows: T[]; onRowClick?: (r: T) => void; rowClassName?: (r: T) => string; search?: boolean; exportName?: string; pageSize?: number; toolbar?: React.ReactNode; empty?: React.ReactNode; totals?: Record<string, React.ReactNode>; initialSort?: { key: string; dir: 1 | -1 };
  selectable?: boolean; selected?: Set<any>; onSelect?: (s: Set<any>) => void; rowKey?: string;
  /** Extra ⋯ menu actions per row. Tables with onRowClick get an "Open" item automatically; pass false to hide the ⋯ column. */
  rowMenu?: ((r: T) => RowAction[]) | false; openLabel?: string;
  /** Names the row for screen readers, e.g. "Actions for Oakwood - 101". Defaults to the first column's value. */
  rowLabel?: (r: T) => string;
}) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(initialSort ?? null);
  const [page, setPage] = useState(0);
  useEffect(() => setPage(0), [q, rows]);
  const filtered = useMemo(() => {
    let r = rows;
    if (q.trim()) {
      const s = q.toLowerCase();
      r = r.filter((row) => columns.some((c) => { const v = cellValue(row, c); return v !== null && v !== undefined && String(c.type === 'money' ? (v / 100).toFixed(2) : c.type === 'date' ? fmtDate(v) : v).toLowerCase().includes(s); }));
    }
    if (sort) {
      const c = columns.find((x) => x.key === sort.key);
      if (c) r = [...r].sort((a, b) => { const av = cellValue(a, c), bv = cellValue(b, c); if (av === bv) return 0; if (av === null || av === undefined || av === '') return 1; if (bv === null || bv === undefined || bv === '') return -1; return (typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv), undefined, { numeric: true })) * sort.dir; });
    }
    return r;
  }, [rows, q, sort, columns]);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const view = filtered.slice(page * pageSize, page * pageSize + pageSize);
  const exportCsv = () => {
    const blob = new Blob(['﻿' + toCSV(columns, filtered)], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${exportName}.csv`;
    a.click();
  };
  const allSel = selectable && view.length > 0 && view.every((r) => selected?.has(r[rowKey]));
  const hasMenu = rowMenu !== false && !!(rowMenu || onRowClick);
  const menuFor = (r: T): RowAction[] => [onRowClick && { label: openLabel, onClick: () => onRowClick(r) }, ...(rowMenu ? ['sep' as const, ...rowMenu(r)] : [])];
  const nameOf = (r: T) => { if (rowLabel) return rowLabel(r); const c = columns[0]; const v = c ? cellValue(r, c) : ''; return `Actions for ${c?.type ? formatCell(v, c.type) : String(v ?? '')}`.trim(); };
  return (
    <div>
      {(search || exportName || toolbar) && (
        <div className="tbl-toolbar">
          {search && <input type="search" placeholder="Search this list…" value={q} onChange={(e) => setQ(e.target.value)} />}
          {toolbar}
          <div className="spacer" />
          <span className="muted small">{filtered.length.toLocaleString()} {filtered.length === 1 ? 'row' : 'rows'}</span>
          {exportName && <button className="btn sm" onClick={exportCsv}><Icon name="download" size={14} /> Export CSV</button>}
        </div>
      )}
      <div className="table-wrap">
        <table className="tbl">
          <thead>
            <tr>
              {selectable && <th style={{ width: 32 }}><input type="checkbox" checked={!!allSel} onChange={(e) => { const s = new Set(selected); view.forEach((r) => (e.target.checked ? s.add(r[rowKey]) : s.delete(r[rowKey]))); onSelect?.(s); }} /></th>}
              {columns.map((c) => {
                const num = c.type === 'money' || c.type === 'number' || c.type === 'pct';
                const sortable = c.sortable !== false;
                return (
                  <th key={c.key} style={{ width: c.width }} className={`${num ? 'num' : ''} ${sortable ? 'sortable' : ''}`} onClick={() => sortable && setSort((s) => (s?.key === c.key ? { key: c.key, dir: (s.dir * -1) as 1 | -1 } : { key: c.key, dir: num || c.type === 'date' ? -1 : 1 }))}>
                    {c.label}{sort?.key === c.key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
                  </th>
                );
              })}
              {hasMenu && <th className="col-menu"><span className="sr-only">Actions</span></th>}
            </tr>
          </thead>
          <tbody>
            {view.map((r, i) => (
              <tr key={r[rowKey] ?? i} className={`${onRowClick ? 'click' : ''} ${rowClassName?.(r) || ''} ${selected?.has(r[rowKey]) ? 'selected' : ''}`} onClick={() => onRowClick?.(r)}>
                {selectable && <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={!!selected?.has(r[rowKey])} onChange={(e) => { const s = new Set(selected); e.target.checked ? s.add(r[rowKey]) : s.delete(r[rowKey]); onSelect?.(s); }} /></td>}
                {columns.map((c) => {
                  const num = c.type === 'money' || c.type === 'number' || c.type === 'pct';
                  return <td key={c.key} className={`${num ? 'num' : ''} ${c.className || ''}`}>{c.render ? c.render(r) : formatCell(cellValue(r, c), c.type)}</td>;
                })}
                {hasMenu && <td className="col-menu"><RowMenu items={menuFor(r)} label={nameOf(r)} /></td>}
              </tr>
            ))}
          </tbody>
          {totals && filtered.length > 0 && (
            <tfoot><tr>{selectable && <td />}{columns.map((c) => <td key={c.key} className={c.type === 'money' || c.type === 'number' ? 'num' : ''}>{totals[c.key] ?? ''}</td>)}{hasMenu && <td />}</tr></tfoot>
          )}
        </table>
      </div>
      {filtered.length === 0 && (empty ?? <Empty title={q ? 'No matches' : 'Nothing here yet'} />)}
      {pages > 1 && (
        <div className="tbl-foot">
          <button className="btn sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
          Page {page + 1} of {pages}
          <button className="btn sm" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </div>
  );
}


// ---------------- row actions (⋯) ----------------

/** One entry in a row's ⋯ menu. `'sep'` draws a divider; falsy entries are skipped so callers can use `cond && {...}`. */
export type RowAction = { label: string; onClick?: () => void; to?: string; danger?: boolean; disabled?: boolean } | 'sep' | false | null | undefined;

/** The round ⋯ button at the end of a table row. The menu is portalled so a scrolling table never clips it. */
export function RowMenu({ items, label = 'Row actions' }: { items: RowAction[]; label?: string }) {
  const list = items.filter(Boolean).filter((x, i, a) => !(x === 'sep' && (i === 0 || i === a.length - 1 || a[i - 1] === 'sep'))) as (Exclude<RowAction, false | null | undefined>)[];
  const [pos, setPos] = useState<{ top: number; left: number; up: boolean } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const nav = useNavigate();
  const close = useCallback((focus = true) => { setPos(null); if (focus) btn.current?.focus(); }, []);
  const openMenu = () => {
    const r = btn.current!.getBoundingClientRect();
    const h = Math.min(list.length * 38 + 12, 400);
    const up = r.bottom + h + 8 > window.innerHeight && r.top - h - 8 > 0;
    setPos({ top: up ? r.top - h - 4 : r.bottom + 4, left: Math.max(8, r.right - 220), up });
  };
  useEffect(() => {
    if (!pos) return;
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus();
    const down = (e: MouseEvent) => { if (!menu.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) close(false); };
    const opened = performance.now();
    // ignore the scroll that a click near the edge triggers while the menu opens
    const away = () => { if (performance.now() - opened > 250) close(false); };
    document.addEventListener('mousedown', down);
    window.addEventListener('scroll', away, true);
    window.addEventListener('resize', away);
    return () => { document.removeEventListener('mousedown', down); window.removeEventListener('scroll', away, true); window.removeEventListener('resize', away); };
  }, [pos, close]);
  if (!list.length) return null;
  const onKey = (e: React.KeyboardEvent) => {
    const els = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])];
    const i = els.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); els[(i + 1) % els.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); els[(i - 1 + els.length) % els.length]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); els[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); els[els.length - 1]?.focus(); }
    else if (e.key === 'Tab') close(false);
  };
  return (
    <span className="row-menu" onClick={(e) => e.stopPropagation()}>
      <button ref={btn} type="button" className="row-menu-btn" aria-label={label} aria-haspopup="menu" aria-expanded={!!pos} onClick={() => (pos ? close() : openMenu())}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="5" cy="10" r="1.6" /><circle cx="10" cy="10" r="1.6" /><circle cx="15" cy="10" r="1.6" /></svg>
      </button>
      {pos && createPortal(
        <div ref={menu} className="menu row-menu-pop" role="menu" aria-label={label} style={{ top: pos.top, left: pos.left }} onKeyDown={onKey}>
          {list.map((it, i) => it === 'sep'
            ? <div key={i} className="menu-sep" role="separator" />
            : <button key={i} type="button" role="menuitem" disabled={it.disabled} className={it.danger ? 'danger' : ''} onClick={() => { close(false); if (it.to) nav(it.to); else it.onClick?.(); }}>{it.label}</button>)}
        </div>,
        document.body,
      )}
    </span>
  );
}

export function sumBy<T>(rows: T[], f: (r: T) => number) {
  return rows.reduce((s, r) => s + (Number(f(r)) || 0), 0);
}

export function Dropdown({ label, children, align = 'right', className }: { label: React.ReactNode; children: (close: () => void) => React.ReactNode; align?: 'left' | 'right'; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as any)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);
  return (
    <div className="dropdown" ref={ref}>
      <button className={className || 'btn'} onClick={() => setOpen((o) => !o)}>{label}</button>
      {open && <div className={`menu ${align === 'left' ? 'left' : ''}`}>{children(() => setOpen(false))}</div>}
    </div>
  );
}

export function KV({ items }: { items: [React.ReactNode, React.ReactNode][] }) {
  return <dl className="kv">{items.filter(([, v]) => v !== undefined).map(([k, v], i) => <React.Fragment key={i}><dt>{k}</dt><dd>{v === null || v === '' ? <span className="faint">—</span> : v}</dd></React.Fragment>)}</dl>;
}

export function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((s) => s[0]?.toUpperCase()).join('') || '?';
}
