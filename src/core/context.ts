import type { DB } from './db';

export interface FileStorage {
  save(key: string, bytes: Uint8Array): Promise<void>;
  read(key: string): Promise<Uint8Array>;
  remove(key: string): Promise<void>;
}

export interface Mailer {
  send(opts: { to: string; subject: string; html: string; text: string; from: string; smtp: any }): Promise<void>;
}

export interface Ctx {
  db: DB;
  userId: number | null;
  storage: FileStorage;
  mailer?: Mailer;
  now?: () => string; // override "today" for tests
}

export class MemoryStorage implements FileStorage {
  private m = new Map<string, Uint8Array>();
  async save(k: string, b: Uint8Array) { this.m.set(k, b); }
  async read(k: string) {
    const b = this.m.get(k);
    if (!b) throw new Error('File not found');
    return b;
  }
  async remove(k: string) { this.m.delete(k); }
}
