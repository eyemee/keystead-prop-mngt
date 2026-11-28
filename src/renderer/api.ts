import type { Services } from '../core/api';
import { bridge } from './platform';

type ClientFn<F> = F extends (ctx: any, ...args: infer A) => infer R ? (...args: A) => Promise<Awaited<R>> : F extends () => infer R ? () => Promise<Awaited<R>> : never;
type Client<T> = { [K in keyof T]: { [M in keyof T[K]]: ClientFn<T[K][M]> } };

export class ApiError extends Error {
  constructor(message: string, public code: string) { super(message); }
}

type Listener = () => void;
const mutationListeners = new Set<Listener>();
const authListeners = new Set<Listener>();
export function onMutation(fn: Listener) { mutationListeners.add(fn); return () => { mutationListeners.delete(fn); }; }
export function onAuthLost(fn: Listener) { authListeners.add(fn); return () => { authListeners.delete(fn); }; }

const READ = /^(list|get|options|status|me|all|summary|search|analytics|notifications|run|catalog|info|auditLog|register|accounts|undepositedFunds|reconciliation|reconciliations|expiring|calculate|suggest|vsActual|previewRecipients|contacts|fields|types|roles|boardMembers|download|ledger)([A-Z]|$)/;

export async function call<T = any>(method: string, arg?: any): Promise<T> {
  const r = await bridge.call(method, arg ?? null);
  if (!r.ok) {
    if (r.code === 'AUTH' && method !== 'auth.login') authListeners.forEach((f) => f());
    throw new ApiError(r.error, r.code);
  }
  if (!READ.test(method.split('.')[1] || '')) mutationListeners.forEach((f) => f());
  return r.data as T;
}

export const api: Client<Services> = new Proxy({} as any, {
  get: (_t, ns: string) => new Proxy({}, { get: (_t2, fn: string) => (arg?: any) => call(`${ns}.${fn}`, arg) }),
});
