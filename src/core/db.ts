import type { Database, SqlValue } from 'sql.js';

export type Row = Record<string, any>;
export type Params = SqlValue[] | Record<string, SqlValue>;

/**
 * Thin synchronous wrapper over a sql.js database. All amounts are stored as
 * integer cents. All dates are ISO strings (YYYY-MM-DD).
 */
export class DB {
  private depth = 0;
  public dirty = false;
  constructor(public raw: Database) {}

  all<T = Row>(sql: string, params: Params = []): T[] {
    const stmt = this.raw.prepare(sql);
    try {
      stmt.bind(normalize(params));
      const out: T[] = [];
      while (stmt.step()) out.push(stmt.getAsObject() as T);
      return out;
    } finally {
      stmt.free();
    }
  }

  get<T = Row>(sql: string, params: Params = []): T | undefined {
    return this.all<T>(sql, params)[0];
  }

  value<T = any>(sql: string, params: Params = []): T {
    const r = this.get(sql, params);
    return (r ? Object.values(r)[0] : null) as T;
  }

  run(sql: string, params: Params = []): number {
    this.raw.run(sql, normalize(params));
    this.dirty = true;
    return this.value<number>('SELECT last_insert_rowid()');
  }

  exec(sql: string) {
    this.raw.exec(sql);
    this.dirty = true;
  }

  /** Nested-safe transaction using savepoints. */
  tx<T>(fn: () => T): T {
    const name = `sp${this.depth++}`;
    this.raw.exec(`SAVEPOINT ${name}`);
    try {
      const r = fn();
      this.raw.exec(`RELEASE ${name}`);
      this.dirty = true;
      return r;
    } catch (e) {
      this.raw.exec(`ROLLBACK TO ${name}; RELEASE ${name}`);
      throw e;
    } finally {
      this.depth--;
    }
  }

  insert(table: string, data: Row): number {
    const keys = Object.keys(data).filter((k) => data[k] !== undefined);
    const sql = `INSERT INTO ${ident(table)} (${keys.map(ident).join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
    return this.run(sql, keys.map((k) => toSql(data[k])));
  }

  update(table: string, id: number, data: Row) {
    const keys = Object.keys(data).filter((k) => data[k] !== undefined && k !== 'id');
    if (!keys.length) return;
    const sql = `UPDATE ${ident(table)} SET ${keys.map((k) => `${ident(k)}=?`).join(',')} WHERE id=?`;
    this.run(sql, [...keys.map((k) => toSql(data[k])), id]);
  }

  delete(table: string, id: number) {
    this.run(`DELETE FROM ${ident(table)} WHERE id=?`, [id]);
  }

  export(): Uint8Array {
    return this.raw.export();
  }
}

function ident(s: string) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(s)) throw new Error(`Invalid identifier: ${s}`);
  return s;
}

function toSql(v: any): SqlValue {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v !== null && typeof v === 'object' && !(v instanceof Uint8Array)) return JSON.stringify(v);
  return v;
}

function normalize(p: Params): any {
  if (Array.isArray(p)) return p.map(toSql);
  const o: Record<string, SqlValue> = {};
  for (const [k, v] of Object.entries(p)) o[k.startsWith(':') || k.startsWith('$') || k.startsWith('@') ? k : `:${k}`] = toSql(v);
  return o;
}
