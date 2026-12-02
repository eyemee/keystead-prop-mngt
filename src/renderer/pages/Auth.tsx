import { useState } from 'react';
import { api } from '../api';
import { Icon } from '../components/Icon';
import aerial from '../assets/signin-aerial.jpg';

const REMEMBER_KEY = 'keystead.rememberedEmail';

function readRemembered(): string {
  try { return localStorage.getItem(REMEMBER_KEY) || ''; } catch { return ''; }
}
function writeRemembered(email: string | null) {
  try { email ? localStorage.setItem(REMEMBER_KEY, email) : localStorage.removeItem(REMEMBER_KEY); } catch { /* storage unavailable */ }
}

function AuthShell({ children, wide }: { children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="auth">
      <main className="auth-panel">
        <div className={`auth-inner ${wide ? 'wide' : ''}`}>
          <div className="auth-brand">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11 12 4l9 7" /><path d="M6 10v10h12V10" /><circle cx="12" cy="14" r="2" /><path d="M12 16v3" /></svg>
            Keystead
          </div>
          {children}
        </div>
      </main>
      <aside className="auth-art">
        <img src={aerial} alt="Aerial view of an apartment community surrounded by trees" />
        <span className="auth-credit">Photo: IVProduced on Pexels</span>
      </aside>
    </div>
  );
}

function PasswordInput({ id, value, onChange, autoComplete, minLength, placeholder }: { id: string; value: string; onChange: (v: string) => void; autoComplete: string; minLength?: number; placeholder?: string }) {
  const [show, setShow] = useState(false);
  return (
    <div className="auth-pw">
      <input id={id} type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} required minLength={minLength} autoComplete={autoComplete} placeholder={placeholder} />
      <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}><Icon name="eye" size={18} /></button>
    </div>
  );
}

export function Login({ company, onLogin }: { company?: string; onLogin: (u: any) => void }) {
  const remembered = readRemembered();
  const [email, setEmail] = useState(remembered);
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(!!remembered);
  const [forgot, setForgot] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const u = await api.auth.login({ email, password });
      writeRemembered(remember ? email.trim() : null);
      onLogin(u);
    } catch (ex: any) { setErr(ex.message); } finally { setBusy(false); }
  };
  return (
    <AuthShell>
      <h1>Sign in</h1>
      {company && <p className="auth-sub">to <b>{company}</b></p>}
      <form onSubmit={submit} noValidate={false}>
        {err && <div className="auth-alert" role="alert">{err}</div>}
        <label className="auth-label" htmlFor="email">Email address</label>
        <input id="email" type="email" autoFocus={!remembered} value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" placeholder="you@company.com" />
        <label className="auth-label" htmlFor="password">Password</label>
        <PasswordInput id="password" value={password} onChange={setPassword} autoComplete="current-password" placeholder="Your password" />
        <div className="auth-row">
          <label className="auth-check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember my email</label>
          <button type="button" className="auth-link" onClick={() => setForgot((f) => !f)} aria-expanded={forgot}>Forgot password?</button>
        </div>
        {forgot && <div className="auth-note">Ask an administrator in your company to set a new password for you in <b>Settings → Users</b>. Your data never leaves this computer, so passwords can't be reset by email.</div>}
        <button className="auth-submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </AuthShell>
  );
}

export function Setup({ onDone }: { onDone: (u: any) => void }) {
  const [v, setV] = useState({ company_name: '', first_name: '', last_name: '', email: '', password: '', confirm: '', seed: true });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: string, val: any) => setV((s) => ({ ...s, [k]: val }));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (v.password !== v.confirm) { setErr('Passwords do not match'); return; }
    setBusy(true);
    setErr(null);
    try {
      await api.auth.setup(v);
      onDone(await api.auth.me());
    } catch (ex: any) { setErr(ex.message); } finally { setBusy(false); }
  };
  return (
    <AuthShell wide>
      <h1>Create your company</h1>
      <p className="auth-sub">You'll be the administrator. You can add your team later.</p>
      <form onSubmit={submit}>
        {err && <div className="auth-alert" role="alert">{err}</div>}
        <label className="auth-label" htmlFor="company">Company name</label>
        <input id="company" autoFocus value={v.company_name} onChange={(e) => set('company_name', e.target.value)} required autoComplete="organization" />
        <div className="auth-two">
          <div><label className="auth-label" htmlFor="first">First name</label><input id="first" value={v.first_name} onChange={(e) => set('first_name', e.target.value)} required autoComplete="given-name" /></div>
          <div><label className="auth-label" htmlFor="last">Last name</label><input id="last" value={v.last_name} onChange={(e) => set('last_name', e.target.value)} required autoComplete="family-name" /></div>
        </div>
        <label className="auth-label" htmlFor="semail">Email address <span>used to sign in</span></label>
        <input id="semail" type="email" value={v.email} onChange={(e) => set('email', e.target.value)} required autoComplete="username" />
        <div className="auth-two">
          <div><label className="auth-label" htmlFor="spw">Password <span>8+ characters</span></label><PasswordInput id="spw" value={v.password} onChange={(x) => set('password', x)} autoComplete="new-password" minLength={8} /></div>
          <div><label className="auth-label" htmlFor="spw2">Confirm password</label><PasswordInput id="spw2" value={v.confirm} onChange={(x) => set('confirm', x)} autoComplete="new-password" minLength={8} /></div>
        </div>
        <label className="auth-check block"><input type="checkbox" checked={v.seed} onChange={(e) => set('seed', e.target.checked)} /> Load a sample portfolio so I can explore (properties, tenants, 9 months of history)</label>
        <button className="auth-submit" disabled={busy}>{busy ? 'Setting up…' : 'Create company'}</button>
      </form>
    </AuthShell>
  );
}
