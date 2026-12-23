import type { Env, Role } from '../types.ts';
import { safeEqual } from './auth.ts';

/**
 * Key login (ported from NOARSignal).
 *  - Admin Key (env.ADMIN_KEY, falls back to env.TOKEN_ADMIN)  -> role "admin" immediately.
 *  - License Key stored in KV as `key:<KEY>`                   -> role "viewer".
 * A login creates `sess:<id>` in KV and an HttpOnly cookie. Bearer tokens keep working for scripts.
 */
export const COOKIE_NAME = 'noar_session';
const MAX_AGE = 86400;      // 24 h
const CACHE_MS = 20_000;    // a deleted key / rotated admin key stops working within this window

export type UserRole = Extract<Role, 'viewer' | 'admin'>;
export interface Me { plan: 'pro' | 'normal'; role: UserRole; name: string; key: string; activated: string | null; expires: string | null }
interface Stored { dev?: string | null; role?: UserRole; key?: string; name?: string; expires?: string | null; fp?: string }
interface KeyMeta { banned?: boolean; dev?: string; ip?: string; ua?: string; seen?: string; plan?: string; name?: string; note?: string; created?: string; activated?: string; expires?: string | null }

export type LoginResult =
  | { ok: true; sid: string; maxAge: number; me: Me }
  | { ok: false; status: number; error: string };

const hex = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const mask = (k: string) => (k.length > 8 ? k.slice(0, 4) + '••••' + k.slice(-4) : '••••');

export const adminSecret = (env: Env): string => env.ADMIN_KEY || env.TOKEN_ADMIN || '';

export function sessionIdFrom(req: Request): string | null {
  return /(?:^|;\s*)noar_session=([\w-]+)/.exec(req.headers.get('cookie') ?? '')?.[1] ?? null;
}

export function sessionCookie(sid: string, maxAge: number, secure: boolean): string {
  return `${COOKIE_NAME}=${sid}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

/** Browsers always send Origin on POST. A different host means a cross-site request riding on our cookie. No Origin = not a browser. */
export function sameOrigin(req: Request, url: URL): boolean {
  const o = req.headers.get('origin');
  if (!o) return true;
  try { return new URL(o).host === url.host; } catch { return false; }
}

/** What the request tells us about the machine signing in. `device` is the long-lived random id held in an HttpOnly cookie. */
export interface Client { device: string; ip: string; ua: string }
export const deviceIdFrom = (req: Request): string | null => /(?:^|;\s*)noar_device=([\w-]{16,64})/.exec(req.headers.get('cookie') ?? '')?.[1] ?? null;
export const deviceCookie = (id: string, secure: boolean): string => `noar_device=${id}; Path=/; HttpOnly; SameSite=Strict; Max-Age=34560000${secure ? '; Secure' : ''}`;

export async function login(env: Env, raw: string, client?: Client): Promise<LoginResult> {
  const input = raw.trim();
  if (!input || input.length > 256) return { ok: false, status: 400, error: 'กรุณากรอกคีย์' };
  const kv = env.KEYS;
  if (!kv) return { ok: false, status: 500, error: 'ยังไม่ได้ผูก KV ชื่อ KEYS ใน wrangler.toml' };
  const sid = crypto.randomUUID();

  const admin = adminSecret(env);
  if (admin && (await safeEqual(input, admin))) {
    await kv.put('sess:' + sid, JSON.stringify({ role: 'admin', name: 'Admin', expires: null, fp: await hex(admin) }), { expirationTtl: MAX_AGE });
    return { ok: true, sid, maxAge: MAX_AGE, me: { plan: 'pro', role: 'admin', name: 'Admin', key: 'ADMIN', activated: null, expires: null } };
  }

  const key = input.toUpperCase();
  if (key.length > 64) return { ok: false, status: 401, error: 'คีย์ไม่ถูกต้อง' };
  const { value, metadata } = await kv.getWithMetadata<KeyMeta>('key:' + key);
  if (value === null) return { ok: false, status: 401, error: 'คีย์ไม่ถูกต้อง' };
  if ((metadata as { banned?: boolean } | null)?.banned) return { ok: false, status: 403, error: 'บัญชีนี้ถูกแบน' };
  const exp = metadata?.expires ? Date.parse(metadata.expires) : null;
  if (exp && exp <= Date.now()) return { ok: false, status: 403, error: 'License Key หมดอายุแล้ว' };

  let meta: KeyMeta = metadata ?? {};
  const dev = client ? await hex(client.device) : undefined;
  if (dev && meta.dev && meta.dev !== dev) return { ok: false, status: 403, error: 'คีย์นี้ผูกกับเครื่องอื่นแล้ว กรุณาติดต่อผู้ดูแลเพื่อรีเซ็ตเครื่อง' };
  if (!meta.activated || client) {
    const now = new Date().toISOString();
    meta = { ...meta, activated: meta.activated || now, ...(client ? { dev, ip: client.ip, ua: client.ua.slice(0, 60), seen: now } : {}) };
    await kv.put('key:' + key, value, { metadata: meta });
  }
  const name = String(meta.name || meta.note || '').slice(0, 40);
  const maxAge = exp ? Math.max(60, Math.min(MAX_AGE, Math.floor((exp - Date.now()) / 1000))) : MAX_AGE;
  await kv.put('sess:' + sid, JSON.stringify({ role: 'viewer', key, name, expires: meta.expires ?? null, dev: meta.dev ?? null }), { expirationTtl: maxAge, metadata: { key } });
  return { ok: true, sid, maxAge, me: { plan: meta.plan === 'pro' ? 'pro' : 'normal', role: 'viewer', name, key: mask(key), activated: meta.activated ?? null, expires: meta.expires ?? null } };
}

const cache = new Map<string, { me: Me | null; until: number }>();

async function load(env: Env, sid: string, now: number): Promise<Me | null> {
  const kv = env.KEYS!;
  const raw = await kv.get('sess:' + sid);
  if (!raw) return null;
  let s: Stored; try { s = JSON.parse(raw); } catch { return null; }
  if (s.expires && Date.parse(s.expires) <= now) return null;
  if (s.role === 'admin') {
    const a = adminSecret(env);
    if (!a || s.fp !== (await hex(a))) return null;                 // admin key rotated -> every admin session dies
    return { plan: 'pro', role: 'admin', name: s.name || 'Admin', key: 'ADMIN', activated: null, expires: null };
  }
  if (!s.key) return null;
  const { value, metadata } = await kv.getWithMetadata<KeyMeta>('key:' + s.key);
  if (value === null) return null;                                   // key deleted -> kicked out
  const m = metadata ?? {};
  if (m.banned) return null;
  if (m.dev && s.dev !== m.dev) return null;                          // signed in before the key was locked to another device
  if (m.expires && Date.parse(m.expires) <= now) return null;
  return { plan: m.plan === 'pro' ? 'pro' : 'normal', role: 'viewer', name: String(m.name || m.note || s.name || '').slice(0, 40), key: mask(s.key), activated: m.activated || m.created || null, expires: m.expires || null };
}

/** The signed-in user for this session id, or null. Cached briefly so a dashboard's burst of API calls costs one KV round trip. */
export async function resolveSession(env: Env, sid: string | null, now = Date.now()): Promise<Me | null> {
  if (!sid || !env.KEYS) return null;
  const hit = cache.get(sid);
  if (hit && hit.until > now) return hit.me;
  const me = await load(env, sid, now);
  if (cache.size > 2000) for (const [k, v] of cache) if (v.until <= now) cache.delete(k);
  cache.set(sid, { me, until: now + CACHE_MS });
  return me;
}

export async function logout(env: Env, sid: string | null): Promise<void> {
  if (!sid) return;
  cache.delete(sid);
  if (env.KEYS) await env.KEYS.delete('sess:' + sid);
}
