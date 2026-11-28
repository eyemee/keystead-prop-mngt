import { useState } from 'react';
import { api } from '../api';
import { BrandMark } from '../components/Icon';
import { Field } from '../components/ui';

export function Login({ company, onLogin }: { company?: string; onLogin: (u: any) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try { onLogin(await api.auth.login({ email, password })); } catch (ex: any) { setErr(ex.message); } finally { setBusy(false); }
  };
  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <div className="brand"><BrandMark size={40} /><div>Keystead<small style={{ color: 'var(--muted)' }}>{company || 'Property Manager'}</small></div></div>
        <h2 style={{ marginBottom: 16 }}>Sign in</h2>
        {err && <div className="alert">{err}</div>}
        <div className="stack">
          <Field label="Email"><input type="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
          <Field label="Password"><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
          <button className="btn primary" style={{ width: '100%', justifyContent: 'center', padding: 10 }} disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </div>
      </form>
    </div>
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
    <div className="login-wrap">
      <form className="login-card" style={{ maxWidth: 520 }} onSubmit={submit}>
        <div className="brand"><BrandMark size={40} /><div>Welcome to Keystead<small style={{ color: 'var(--muted)' }}>Let's set up your company</small></div></div>
        {err && <div className="alert">{err}</div>}
        <div className="form-grid">
          <Field label="Company name" required className="span3"><input autoFocus value={v.company_name} onChange={(e) => set('company_name', e.target.value)} required /></Field>
          <Field label="Your first name" required><input value={v.first_name} onChange={(e) => set('first_name', e.target.value)} required /></Field>
          <Field label="Your last name" required><input value={v.last_name} onChange={(e) => set('last_name', e.target.value)} required /></Field>
          <Field label="Email (used to sign in)" required className="span3"><input type="email" value={v.email} onChange={(e) => set('email', e.target.value)} required /></Field>
          <Field label="Password" required help="At least 8 characters"><input type="password" value={v.password} onChange={(e) => set('password', e.target.value)} required minLength={8} /></Field>
          <Field label="Confirm password" required><input type="password" value={v.confirm} onChange={(e) => set('confirm', e.target.value)} required /></Field>
          <label className="check span3"><input type="checkbox" checked={v.seed} onChange={(e) => set('seed', e.target.checked)} /> Load a sample portfolio so I can explore (properties, tenants, 9 months of history)</label>
        </div>
        <button className="btn primary" style={{ width: '100%', justifyContent: 'center', padding: 10, marginTop: 18 }} disabled={busy}>{busy ? 'Setting up…' : 'Create company'}</button>
      </form>
    </div>
  );
}
