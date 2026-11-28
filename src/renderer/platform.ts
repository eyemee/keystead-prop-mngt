// Bridges the UI to the core. In the Windows app the core runs in the Electron main
// process (IPC). In a plain browser (dev / preview) it runs in-page with IndexedDB storage.
import type { RpcResult } from '../core/host';

export interface Bridge {
  call(method: string, arg: any): Promise<RpcResult>;
  info(): Promise<{ version: string; dataDir: string; platform: string }>;
  backup(): Promise<string | false>;
  restore(): Promise<boolean>;
  openDataFolder(): Promise<void>;
  openExternal(url: string): Promise<void>;
  saveFile(p: { name: string; data_base64: string }): Promise<string | null>;
  openFile(p: { name: string; data_base64: string }): Promise<any>;
  pickFiles(): Promise<{ name: string; size: number; mime_type: string; data_base64: string }[]>;
  printToPDF(p: { name: string }): Promise<string | null>;
  onMenu(cb: (channel: string) => void): () => void;
  isDesktop: boolean;
}

declare global {
  interface Window { keystead?: Omit<Bridge, 'isDesktop'> }
}

// ---------------- browser fallback ----------------
const IDB = 'keystead';
function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(IDB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('kv'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function kvGet(key: string): Promise<any> {
  const db = await idb();
  return new Promise((res, rej) => {
    const q = db.transaction('kv').objectStore('kv').get(key);
    q.onsuccess = () => res(q.result);
    q.onerror = () => rej(q.error);
  });
}
async function kvSet(key: string, val: any) {
  const db = await idb();
  return new Promise<void>((res, rej) => {
    const tx = db.transaction('kv', 'readwrite');
    if (val === undefined) tx.objectStore('kv').delete(key); else tx.objectStore('kv').put(val, key);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

function b64(bytes: Uint8Array) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(s: string) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

let browserHost: Promise<any> | null = null;
async function getBrowserHost() {
  if (!browserHost) {
    browserHost = (async () => {
      const [{ default: initSqlJs }, { CoreHost }, wasm] = await Promise.all([import('sql.js'), import('../core/host'), import('sql.js/dist/sql-wasm.wasm?url')]);
      const SQL = await initSqlJs({ locateFile: () => wasm.default });
      const data = (await kvGet('db')) as Uint8Array | undefined;
      const storage = {
        save: (k: string, b: Uint8Array) => kvSet('file:' + k, b),
        read: async (k: string) => { const v = await kvGet('file:' + k); if (!v) throw new Error('File not found'); return v; },
        remove: (k: string) => kvSet('file:' + k, undefined),
      };
      const h = new CoreHost({ SQL, data: data ?? null, storage, persist: (bytes: Uint8Array) => kvSet('db', bytes) });
      if (!data) await h.flush();
      return h;
    })();
  }
  return browserHost;
}

const browserBridge: Bridge = {
  isDesktop: false,
  async call(method, arg) { return (await getBrowserHost()).call(method, arg); },
  async info() { return { version: 'web preview', dataDir: 'Browser storage (IndexedDB)', platform: 'web' }; },
  async backup() {
    const h = await getBrowserHost();
    downloadBlob(`keystead-backup-${new Date().toISOString().slice(0, 10)}.db`, new Blob([h.export()]));
    return 'downloaded';
  },
  async restore() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.db';
    const file: File | undefined = await new Promise((res) => { input.onchange = () => res(input.files?.[0]); input.click(); });
    if (!file) return false;
    const h = await getBrowserHost();
    h.load(new Uint8Array(await file.arrayBuffer()));
    await h.flush();
    location.reload();
    return true;
  },
  async openDataFolder() { alert('In the browser preview, data is stored in this browser.'); },
  async openExternal(url) { window.open(url, '_blank'); },
  async saveFile(p) { downloadBlob(p.name, new Blob([unb64(p.data_base64)])); return p.name; },
  async openFile(p) { downloadBlob(p.name, new Blob([unb64(p.data_base64)])); return true; },
  async pickFiles() {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    const files: File[] = await new Promise((res) => { input.onchange = () => res([...(input.files || [])]); input.click(); });
    return Promise.all(files.map(async (f) => ({ name: f.name, size: f.size, mime_type: f.type || 'application/octet-stream', data_base64: b64(new Uint8Array(await f.arrayBuffer())) })));
  },
  async printToPDF() { window.print(); return null; },
  onMenu() { return () => undefined; },
};

export const bridge: Bridge = window.keystead ? { ...(window.keystead as any), isDesktop: true } : browserBridge;
export { b64, unb64 };
