import type { Env } from '../types.ts';

/** License-key management over the same KV namespace the login uses: `key:<KEY>` with metadata {name,note,created,activated,expires}. */
export type Plan = 'pro' | 'normal';
export interface KeyRow { ip?: string; ua?: string; seen?: string; locked?: boolean; banned?: boolean; plan: Plan; key: string; name: string; note: string; created: string | null; activated: string | null; expires: string | null; status: 'ACTIVE' | 'UNUSED' | 'EXPIRED' }
interface Meta { dev?: string; ip?: string; ua?: string; seen?: string; banned?: boolean; plan?: string; name?: string; note?: string; created?: string; activated?: string; expires?: string | null }
export class KeyError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no I/O/0/1: keys get read aloud and typed on phones
const KEY_RE = /^[A-Z0-9-]{6,64}$/;
const DAY_MS = 86_400_000;

export function genKey(): string {
  const b = new Uint8Array(12); crypto.getRandomValues(b);
  const s = [...b].map((x) => ALPHABET[x % 32]).join('');
  return `NOAR-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}

const kv = (env: Env): KVNamespace => { if (!env.KEYS) throw new KeyError(500, 'KV namespace KEYS is not bound'); return env.KEYS; };
export const normKey = (raw: unknown): string => {
  const k = String(raw ?? '').trim().toUpperCase();
  if (!KEY_RE.test(k)) throw new KeyError(422, 'invalid key');
  return k;
};
const text = (v: unknown, max: number, field: string): string => {
  const s = String(v ?? '').trim();
  if (s.length > max) throw new KeyError(422, `${field} is too long (max ${max})`);
  return s;
};
/** 'YYYY-MM-DD' (end of that UTC day) | null (never). */
function parseExpiry(v: unknown): string | null {
  if (v == null || v === '') return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) throw new KeyError(422, 'expires must be YYYY-MM-DD or null');
  return `${v}T23:59:59.000Z`;
}
function statusOf(m: Meta, now: number): KeyRow['status'] {
  if (m.expires && Date.parse(m.expires) <= now) return 'EXPIRED';
  return m.activated ? 'ACTIVE' : 'UNUSED';
}
const parsePlan = (v: unknown): Plan => {
  if (v == null || v === '') return 'normal';
  if (v !== 'pro' && v !== 'normal') throw new KeyError(422, 'plan must be pro or normal');
  return v;
};
const row = (key: string, m: Meta, now: number): KeyRow => ({ plan: m.plan === 'pro' ? 'pro' : 'normal', key, name: m.name ?? '', note: m.note ?? '', created: m.created ?? null, activated: m.activated ?? null, expires: m.expires ?? null, status: statusOf(m, now), ...(m.banned ? { banned: true } : {}), ...(m.ip ? { ip: m.ip, ua: m.ua, seen: m.seen } : {}), ...(m.dev ? { locked: true } : {}) });

export async function listKeys(env: Env, now = Date.now()): Promise<KeyRow[]> {
  const out: KeyRow[] = []; let cursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    const r = await kv(env).list<Meta>({ prefix: 'key:', cursor });
    for (const k of r.keys) out.push(row(k.name.slice(4), k.metadata ?? {}, now));
    if (r.list_complete) break; cursor = (r as { cursor?: string }).cursor;
  }
  return out.sort((a, b) => String(b.created ?? '').localeCompare(String(a.created ?? '')));
}

export async function createKeys(env: Env, o: { name?: unknown; note?: unknown; days?: unknown; count?: unknown; plan?: unknown }, now = Date.now()): Promise<KeyRow[]> {
  const count = o.count == null ? 1 : Number(o.count);
  if (!Number.isInteger(count) || count < 1 || count > 20) throw new KeyError(422, 'count must be 1-20');
  const name = text(o.name, 40, 'name'), note = text(o.note, 120, 'note');
  const plan = parsePlan(o.plan);
  let expires: string | null = null;
  if (o.days != null && o.days !== '') {
    const d = Number(o.days);
    if (!Number.isInteger(d) || d < 1 || d > 3650) throw new KeyError(422, 'days must be 1-3650 (or empty for no expiry)');
    expires = new Date(now + d * DAY_MS).toISOString();
  }
  const out: KeyRow[] = [];
  for (let i = 0; i < count; i++) {
    let key = genKey();
    for (let t = 0; t < 5 && (await kv(env).get('key:' + key)) !== null; t++) key = genKey();   // collision is astronomically unlikely; never overwrite anyway
    const meta: Meta = { name, note, plan, created: new Date(now).toISOString(), expires };
    await kv(env).put('key:' + key, '1', { metadata: meta });
    out.push(row(key, meta, now));
  }
  return out;
}

export async function updateKey(env: Env, rawKey: unknown, o: { name?: unknown; note?: unknown; expires?: unknown; plan?: unknown }, now = Date.now()): Promise<KeyRow> {
  const key = normKey(rawKey);
  const { value, metadata } = await kv(env).getWithMetadata<Meta>('key:' + key);
  if (value === null) throw new KeyError(404, 'key not found');
  const meta: Meta = { ...(metadata ?? {}) };
  if (o.name !== undefined) meta.name = text(o.name, 40, 'name');
  if (o.note !== undefined) meta.note = text(o.note, 120, 'note');
  if (o.plan !== undefined) meta.plan = parsePlan(o.plan);
  if (o.expires !== undefined) meta.expires = parseExpiry(o.expires);
  await kv(env).put('key:' + key, value, { metadata: meta });
  return row(key, meta, now);
}

/** Existing sessions of a deleted key end within the session cache window (about 20 s). */
export async function deleteKey(env: Env, rawKey: unknown): Promise<string> {
  const key = normKey(rawKey);
  const { value } = await kv(env).getWithMetadata<Meta>('key:' + key);
  if (value === null) throw new KeyError(404, 'key not found');
  await kv(env).delete('key:' + key);
  return key;
}

export async function setBan(env: Env, rawKey: unknown, banned: boolean): Promise<string> {
  const key = normKey(rawKey);
  const { value, metadata } = await kv(env).getWithMetadata<Meta>('key:' + key);
  if (value === null) throw new KeyError(404, 'key not found');
  await kv(env).put('key:' + key, value, { metadata: { ...(metadata ?? {}), banned } });
  return key;
}

/** Unbinds the key from its device; the next login binds it again. */
export async function resetDevice(env: Env, rawKey: unknown): Promise<string> {
  const key = normKey(rawKey);
  const { value, metadata } = await kv(env).getWithMetadata<Meta>('key:' + key);
  if (value === null) throw new KeyError(404, 'key not found');
  const { dev: _dev, ...rest } = metadata ?? {};
  await kv(env).put('key:' + key, value, { metadata: rest });
  return key;
}
