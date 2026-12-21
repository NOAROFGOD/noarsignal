import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';

/** Minimal D1 look-alike on node:sqlite (real SQLite, real migrations, foreign keys ON). Covers prepare/bind/first/all/run/batch. */
class Stmt {
  db: DatabaseSync; sql: string; args: unknown[];
  constructor(db: DatabaseSync, sql: string, args: unknown[] = []) { this.db = db; this.sql = sql; this.args = args; }
  bind(...a: unknown[]) { return new Stmt(this.db, this.sql, a); }
  p() { return this.db.prepare(this.sql); }
  async first<T = Record<string, unknown>>(): Promise<T | null> { return (this.p().get(...(this.args as never[])) as T | undefined) ?? null; }
  async all<T = Record<string, unknown>>() { return { results: this.p().all(...(this.args as never[])) as T[], success: true, meta: {} }; }
  async run() { const r = this.p().run(...(this.args as never[])); return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; }
  exec() { return this.p().run(...(this.args as never[])); }
}
export class D1Shim {
  readonly raw = new DatabaseSync(':memory:');
  constructor() {
    this.raw.exec('PRAGMA foreign_keys = ON');
    for (const f of readdirSync(new URL('../migrations/', import.meta.url)).filter((x) => x.endsWith('.sql')).sort())
      this.raw.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
  }
  prepare(sql: string) { return new Stmt(this.raw, sql); }
  async batch(stmts: Stmt[]) {
    const out: Array<{ success: boolean; meta: { changes: number } }> = [];
    this.raw.exec('BEGIN');
    try { for (const s of stmts) { const r = s.exec(); out.push({ success: true, meta: { changes: Number(r.changes) } }); } this.raw.exec('COMMIT'); }
    catch (e) { this.raw.exec('ROLLBACK'); throw e; }
    return out;
  }
  count(table: string, where = '1=1') { return (this.raw.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get() as { n: number }).n; }
}
