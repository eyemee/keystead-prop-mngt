import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api, onAuthLost } from './api';
import { bridge } from './platform';
import { Icon, BrandMark } from './components/Icon';
import { Dropdown, Loading, Modal, initials, useData } from './components/ui';
import { SessionCtx, type SessionUser } from './session';
import { GlobalModals } from './components/modals';
import { Login, Setup } from './pages/Auth';
import { Dashboard } from './pages/Dashboard';
import * as Rentals from './pages/rentals';
import * as Leases from './pages/leases';
import * as Leasing from './pages/leasing';
import * as Assoc from './pages/associations';
import * as Acct from './pages/accounting';
import * as Banking from './pages/banking';
import * as Maint from './pages/maintenance';
import * as Tasks from './pages/tasks';
import * as Comm from './pages/communication';
import { FilesPage } from './pages/files';
import { ReportsPage, ReportView } from './pages/reports';
import { AnalyticsPage } from './pages/analytics';
import { SettingsPage } from './pages/settings';
import { InsuranceList } from './pages/insurance';
import { BankFeed } from './pages/bankfeed';
import { Listings, ListingDetail } from './pages/listings';

interface NavSection { id: string; label: string; icon: string; to?: string; items?: { to: string; label: string }[] }
export const NAV: NavSection[] = [
  { id: 'dashboard', label: 'Dashboard', icon: 'home', to: '/' },
  { id: 'rentals', label: 'Rentals', icon: 'building', items: [
    { to: '/rentals/properties', label: 'Properties' }, { to: '/rentals/rent-roll', label: 'Rent roll' }, { to: '/rentals/tenants', label: 'Tenants' },
    { to: '/rentals/owners', label: 'Rental owners' }, { to: '/rentals/outstanding', label: 'Outstanding balances' }, { to: '/rentals/leases', label: 'Leases' }, { to: '/rentals/insurance', label: 'Renters insurance' },
  ] },
  { id: 'leasing', label: 'Leasing', icon: 'key', items: [
    { to: '/leasing/listings', label: 'Listings' }, { to: '/leasing/applicants', label: 'Applicants' }, { to: '/leasing/drafts', label: 'Draft leases' }, { to: '/leasing/renewals', label: 'Lease renewals' },
  ] },
  { id: 'associations', label: 'Associations', icon: 'community', items: [
    { to: '/associations', label: 'Associations' }, { to: '/associations/accounts', label: 'Ownership accounts' }, { to: '/associations/owners', label: 'Association owners' },
    { to: '/associations/outstanding', label: 'Outstanding balances' }, { to: '/associations/violations', label: 'Violations' }, { to: '/associations/architectural', label: 'Architectural requests' },
  ] },
  { id: 'accounting', label: 'Accounting', icon: 'calculator', items: [
    { to: '/accounting/financials', label: 'Financials' }, { to: '/accounting/banking', label: 'Banking' }, { to: '/accounting/bank-feed', label: 'Bank feed' }, { to: '/accounting/bills', label: 'Bills' },
    { to: '/accounting/transactions', label: 'General ledger' }, { to: '/accounting/gl', label: 'Chart of accounts' }, { to: '/accounting/recurring', label: 'Recurring transactions' },
    { to: '/accounting/budgets', label: 'Budgets' }, { to: '/accounting/management-fees', label: 'Management fees' }, { to: '/accounting/owner-draws', label: 'Owner draws' },
  ] },
  { id: 'maintenance', label: 'Maintenance', icon: 'wrench', items: [
    { to: '/maintenance/work-orders', label: 'Work orders' }, { to: '/maintenance/vendors', label: 'Vendors' }, { to: '/maintenance/inspections', label: 'Inspections' },
  ] },
  { id: 'tasks', label: 'Tasks', icon: 'check', items: [
    { to: '/tasks?view=Open', label: 'All open tasks' }, { to: '/tasks?view=Mine', label: 'My tasks' }, { to: '/tasks?view=Unassigned', label: 'Unassigned' },
    { to: '/tasks?view=Open&type=Resident request', label: 'Resident requests' }, { to: '/tasks?view=Open&type=Rental owner request', label: 'Owner requests' }, { to: '/tasks?view=Completed', label: 'Completed' },
  ] },
  { id: 'communication', label: 'Communication', icon: 'mail', items: [
    { to: '/communication/announcements', label: 'Announcements' }, { to: '/communication/email', label: 'Emails' }, { to: '/communication/letters', label: 'Letters & mailings' },
    { to: '/communication/texts', label: 'Text messages' }, { to: '/communication/phone', label: 'Phone logs' }, { to: '/communication/templates', label: 'Templates' },
  ] },
  { id: 'files', label: 'Files', icon: 'folder', to: '/files' },
  { id: 'reports', label: 'Reports', icon: 'report', to: '/reports' },
  { id: 'analytics', label: 'Analytics hub', icon: 'chart', to: '/analytics' },
];

export function App() {
  const status = useData(() => api.auth.status(), [], { live: false });
  const [user, setUser] = useState<SessionUser | null>(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    api.auth.me().then((u) => { setUser(u as any); setChecked(true); }).catch(() => setChecked(true));
    return onAuthLost(() => setUser(null));
  }, []);

  if (!status.data || !checked) return <Loading />;
  if (status.data.needsSetup) return <Setup onDone={(u) => { status.reload(); setUser(u); }} />;
  if (!user) return <Login company={status.data.companyName} onLogin={setUser} />;
  return <Shell user={user} onLogout={async () => { await api.auth.logout(); setUser(null); }} />;
}

function Shell({ user, onLogout }: { user: SessionUser; onLogout: () => void }) {
  const settings = useData(() => api.settings.all(), []);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('ks-nav') === '1');
  const [theme, setThemeState] = useState<'light' | 'dark'>(() => (localStorage.getItem('ks-theme') as any) || 'light');
  const [modal, setModal] = useState<{ name: string; props?: any } | null>(null);
  const [showKeys, setShowKeys] = useState(false);
  const navigate = useNavigate();
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('ks-theme', theme); }, [theme]);
  useEffect(() => { localStorage.setItem('ks-nav', collapsed ? '1' : '0'); }, [collapsed]);
  useEffect(() => bridge.onMenu((ch) => {
    if (ch === 'search') searchRef.current?.focus();
    else if (ch === 'shortcuts') setShowKeys(true);
    else navigate(ch);
  }), [navigate]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); searchRef.current?.focus(); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  const open = useCallback((name: string, props?: any) => setModal({ name, props }), []);
  const session = { user, settings: settings.data || {}, refresh: settings.reload, logout: onLogout, open, theme, setTheme: setThemeState };

  return (
    <SessionCtx.Provider value={session}>
      <div className={`shell ${collapsed ? 'collapsed' : ''}`}>
        <Sidebar company={settings.data?.company_name} />
        <div className="main">
          <TopBar user={user} searchRef={searchRef} onToggleNav={() => setCollapsed((c) => !c)} onLogout={onLogout} />
          <div className="content" id="content">
            <Routes>
              <Route path="/" element={<Dashboard />} />
              <Route path="/rentals/properties" element={<Rentals.PropertiesList />} />
              <Route path="/rentals/properties/:id" element={<Rentals.PropertyDetail />} />
              <Route path="/rentals/units/:id" element={<Rentals.UnitDetail />} />
              <Route path="/rentals/rent-roll" element={<Rentals.RentRoll />} />
              <Route path="/rentals/tenants" element={<Rentals.TenantsList />} />
              <Route path="/rentals/tenants/:id" element={<Rentals.TenantDetail />} />
              <Route path="/rentals/owners" element={<Rentals.OwnersList />} />
              <Route path="/rentals/owners/:id" element={<Rentals.OwnerDetail />} />
              <Route path="/rentals/outstanding" element={<Rentals.Outstanding />} />
              <Route path="/rentals/leases" element={<Leases.LeasesList />} />
              <Route path="/rentals/insurance" element={<InsuranceList />} />
              <Route path="/leases/:id" element={<Leases.LeaseDetail />} />
              <Route path="/leasing/listings" element={<Listings />} />
              <Route path="/leasing/listings/:unitId" element={<ListingDetail />} />
              <Route path="/leasing/applicants" element={<Leasing.Applicants />} />
              <Route path="/leasing/applicants/:id" element={<Leasing.ApplicantDetail />} />
              <Route path="/leasing/drafts" element={<Leasing.DraftLeases />} />
              <Route path="/leasing/renewals" element={<Leasing.Renewals />} />
              <Route path="/associations" element={<Assoc.AssociationsList />} />
              <Route path="/associations/accounts" element={<Assoc.OwnershipAccounts />} />
              <Route path="/associations/accounts/:id" element={<Assoc.OwnershipAccountDetail />} />
              <Route path="/associations/owners" element={<Assoc.AssociationOwners />} />
              <Route path="/associations/outstanding" element={<Assoc.AssocOutstanding />} />
              <Route path="/associations/violations" element={<Assoc.Violations kind="Violation" />} />
              <Route path="/associations/architectural" element={<Assoc.Violations kind="Architectural request" />} />
              <Route path="/associations/:id" element={<Assoc.AssociationDetail />} />
              <Route path="/accounting/financials" element={<Acct.Financials />} />
              <Route path="/accounting/gl" element={<Acct.ChartOfAccounts />} />
              <Route path="/accounting/gl/:id" element={<Acct.AccountRegister />} />
              <Route path="/accounting/transactions" element={<Acct.TransactionsList />} />
              <Route path="/accounting/transactions/:id" element={<Acct.TransactionDetail />} />
              <Route path="/accounting/bills" element={<Acct.BillsList />} />
              <Route path="/accounting/bills/pay" element={<Acct.PayBills />} />
              <Route path="/accounting/bills/:id" element={<Acct.TransactionDetail />} />
              <Route path="/accounting/recurring" element={<Acct.Recurring />} />
              <Route path="/accounting/budgets" element={<Acct.Budgets />} />
              <Route path="/accounting/budgets/:id" element={<Acct.BudgetDetail />} />
              <Route path="/accounting/management-fees" element={<Acct.ManagementFees />} />
              <Route path="/accounting/owner-draws" element={<Acct.OwnerDraws />} />
              <Route path="/accounting/banking" element={<Banking.BankAccounts />} />
              <Route path="/accounting/bank-feed" element={<BankFeed />} />
              <Route path="/accounting/banking/deposit" element={<Banking.MakeDeposit />} />
              <Route path="/accounting/banking/:id" element={<Banking.BankRegister />} />
              <Route path="/accounting/reconcile/:id" element={<Banking.Reconcile />} />
              <Route path="/maintenance/vendors" element={<Maint.VendorsList />} />
              <Route path="/maintenance/vendors/:id" element={<Maint.VendorDetail />} />
              <Route path="/maintenance/work-orders" element={<Maint.WorkOrdersList />} />
              <Route path="/maintenance/work-orders/:id" element={<Maint.WorkOrderDetail />} />
              <Route path="/maintenance/inspections" element={<Maint.InspectionsList />} />
              <Route path="/maintenance/inspections/:id" element={<Maint.InspectionDetail />} />
              <Route path="/tasks" element={<Tasks.TasksList />} />
              <Route path="/tasks/:id" element={<Tasks.TaskDetail />} />
              <Route path="/communication/announcements" element={<Comm.Announcements />} />
              <Route path="/communication/email" element={<Comm.Emails />} />
              <Route path="/communication/letters" element={<Comm.Letters />} />
              <Route path="/communication/texts" element={<Comm.Texts />} />
              <Route path="/communication/phone" element={<Comm.PhoneLogs />} />
              <Route path="/communication/templates" element={<Comm.Templates />} />
              <Route path="/files" element={<FilesPage />} />
              <Route path="/reports" element={<ReportsPage />} />
              <Route path="/reports/:id" element={<ReportView />} />
              <Route path="/analytics" element={<AnalyticsPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="*" element={<div className="card card-b">Page not found. <Link to="/">Go to dashboard</Link></div>} />
            </Routes>
          </div>
        </div>
      </div>
      {modal && <GlobalModals name={modal.name} props={modal.props} onClose={() => setModal(null)} />}
      {showKeys && (
        <Modal title="Keyboard shortcuts" size="sm" onClose={() => setShowKeys(false)}>
          <dl className="kv">
            <dt><span className="kbd">Ctrl+K</span></dt><dd>Search everything</dd>
            <dt><span className="kbd">Ctrl+1</span></dt><dd>Dashboard</dd>
            <dt><span className="kbd">Ctrl+2</span></dt><dd>Properties</dd>
            <dt><span className="kbd">Ctrl+3</span></dt><dd>Leasing</dd>
            <dt><span className="kbd">Ctrl+4</span></dt><dd>Accounting</dd>
            <dt><span className="kbd">Ctrl+5</span></dt><dd>Tasks</dd>
            <dt><span className="kbd">Ctrl+6</span></dt><dd>Reports</dd>
            <dt><span className="kbd">Ctrl+P</span></dt><dd>Print current page</dd>
            <dt><span className="kbd">Ctrl+Shift+B</span></dt><dd>Back up company data</dd>
          </dl>
        </Modal>
      )}
    </SessionCtx.Provider>
  );
}

function Sidebar({ company }: { company?: string }) {
  const loc = useLocation();
  const path = loc.pathname;
  const activeSection = NAV.find((s) => (s.to === '/' ? path === '/' : s.to ? path.startsWith(s.to) : s.items?.some((i) => path.startsWith(i.to.split('?')[0]) && i.to.split('?')[0] !== '/')))?.id
    ?? (path.startsWith('/leases') ? 'rentals' : undefined);
  const [open, setOpen] = useState<string | undefined>(activeSection);
  useEffect(() => { if (activeSection) setOpen(activeSection); }, [activeSection]);
  const full = path + loc.search;
  return (
    <aside className="sidebar">
      <div className="brand"><BrandMark /><div className="brand-text">Keystead<small>{company || 'Property Manager'}</small></div></div>
      <nav className="nav">
        {NAV.map((s) =>
          s.to ? (
            <NavLink key={s.id} to={s.to} end={s.to === '/'} className={() => `nav-item ${activeSection === s.id ? 'active' : ''}`} title={s.label}>
              <Icon name={s.icon} /><span className="nav-label">{s.label}</span>
            </NavLink>
          ) : (
            <div key={s.id}>
              <div className={`nav-item ${activeSection === s.id ? 'active' : ''} ${open === s.id ? 'open' : ''}`} title={s.label} onClick={() => setOpen(open === s.id ? undefined : s.id)}>
                <Icon name={s.icon} /><span className="nav-label">{s.label}</span><Icon name="chevron" size={14} className="chev" />
              </div>
              {open === s.id && (
                <div className="nav-sub">
                  {s.items!.map((i) => {
                    const base = i.to.split('?')[0];
                    const active = i.to.includes('?') ? full === i.to || (full.startsWith(i.to) && full.length === i.to.length) : path === base || (path.startsWith(base + '/') && !s.items!.some((o) => o !== i && o.to.split('?')[0] !== base && path.startsWith(o.to.split('?')[0])));
                    return <Link key={i.to} to={i.to} className={active ? 'active' : ''}>{i.label}</Link>;
                  })}
                </div>
              )}
            </div>
          ),
        )}
      </nav>
      <div className="sidebar-foot nav-label">Keystead Property Manager</div>
    </aside>
  );
}

function TopBar({ user, searchRef, onToggleNav, onLogout }: { user: SessionUser; searchRef: React.RefObject<HTMLInputElement>; onToggleNav: () => void; onLogout: () => void }) {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<any[]>([]);
  const [sel, setSel] = useState(0);
  const [focus, setFocus] = useState(false);
  const notes = useData(() => api.dashboard.notifications(), []);
  const { open, theme, setTheme } = React.useContext(SessionCtx);

  useEffect(() => {
    if (q.trim().length < 2) { setResults([]); return; }
    const t = setTimeout(() => api.dashboard.search(q).then((r) => { setResults(r); setSel(0); }), 150);
    return () => clearTimeout(t);
  }, [q]);

  const go = (r: any) => { navigate(r.link); setQ(''); setResults([]); searchRef.current?.blur(); };

  return (
    <header className="topbar">
      <button className="icon-btn" onClick={onToggleNav} title="Toggle navigation"><Icon name="menu" /></button>
      <div className="search">
        <Icon name="search" size={16} />
        <input ref={searchRef} placeholder="Search properties, people, vendors, tasks…  (Ctrl+K)" value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => setFocus(true)} onBlur={() => setTimeout(() => setFocus(false), 150)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, results.length - 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
            if (e.key === 'Enter' && results[sel]) go(results[sel]);
            if (e.key === 'Escape') { setQ(''); searchRef.current?.blur(); }
          }} />
        {focus && q.trim().length >= 2 && (
          <div className="search-results">
            {results.length === 0 && <div className="empty small">No results for “{q}”</div>}
            {results.map((r, i) => (
              <a key={r.type + r.id + i} href="#" className={i === sel ? 'sel' : ''} onMouseDown={(e) => { e.preventDefault(); go(r); }}>
                <span className="type">{r.type}</span><span><div>{r.title}</div><div className="small muted">{r.subtitle}</div></span>
              </a>
            ))}
          </div>
        )}
      </div>
      <div className="top-actions">
        <Dropdown label={<><Icon name="plus" size={16} /> New</>} className="btn primary">
          {(close) => {
            const item = (label: string, fn: () => void) => <button onClick={() => { close(); fn(); }}>{label}</button>;
            return (
              <div className="menu-grid">
                <div>
                  <div className="menu-h">Rentals</div>
                  {item('Receive payment', () => open('payment'))}
                  {item('Post charge', () => open('charge'))}
                  {item('Issue credit', () => open('credit'))}
                  {item('Add lease', () => open('lease'))}
                  {item('Add property', () => open('property'))}
                  {item('Add rental owner', () => open('owner'))}
                </div>
                <div>
                  <div className="menu-h">Accounting</div>
                  {item('Enter bill', () => open('bill'))}
                  {item('Pay bills', () => navigate('/accounting/bills/pay'))}
                  {item('Record deposit', () => navigate('/accounting/banking/deposit'))}
                  {item('Write check', () => open('check'))}
                  {item('Bank transfer', () => open('transfer'))}
                  {item('Journal entry', () => open('journal'))}
                  {item('Owner contribution', () => open('ownerContribution'))}
                </div>
                <div>
                  <div className="menu-h">Tasks & more</div>
                  {item('Task', () => open('task'))}
                  {item('Work order', () => open('workOrder'))}
                  {item('Vendor', () => open('vendor'))}
                  {item('Applicant', () => open('applicant'))}
                  {item('Announcement', () => navigate('/communication/announcements?new=1'))}
                  {item('Email', () => navigate('/communication/email?compose=1'))}
                </div>
              </div>
            );
          }}
        </Dropdown>
        <Dropdown label={<><Icon name="bell" />{(notes.data?.length ?? 0) > 0 && <span className="dot">{notes.data!.length}</span>}</>} className="icon-btn">
          {(close) => (
            <div style={{ width: 360 }}>
              <div className="menu-h">Notifications</div>
              {notes.data?.length === 0 && <div className="empty small">You're all caught up.</div>}
              {notes.data?.map((n, i) => (
                <button key={i} onClick={() => { close(); navigate(n.link); }} style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                  <Icon name={n.level === 'info' ? 'bell' : 'alert'} size={16} className={n.level === 'danger' ? 'danger-text' : n.level === 'warn' ? 'warn-text' : 'muted'} />
                  <span>{n.text}</span>
                </button>
              ))}
            </div>
          )}
        </Dropdown>
        <button className="icon-btn" title="Toggle dark mode" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}><Icon name={theme === 'dark' ? 'sun' : 'moon'} /></button>
        <Dropdown label={<div className="avatar">{initials(`${user.first_name} ${user.last_name}`)}</div>} className="icon-btn">
          {(close) => (
            <>
              <div style={{ padding: '8px 14px' }}><div style={{ fontWeight: 600 }}>{user.first_name} {user.last_name}</div><div className="small muted">{user.email} · {user.role}</div></div>
              <div className="menu-sep" />
              <button onClick={() => { close(); navigate('/settings'); }}>Settings</button>
              <button onClick={() => { close(); open('changePassword'); }}>Change password</button>
              <button onClick={() => { close(); bridge.backup(); }}>Back up data…</button>
              <div className="menu-sep" />
              <button onClick={() => { close(); onLogout(); }}>Sign out</button>
            </>
          )}
        </Dropdown>
      </div>
    </header>
  );
}
