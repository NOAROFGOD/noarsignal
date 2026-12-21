import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { D1Shim } from './d1-shim.ts';

// index.ts pulls in `cloudflare:workers` (Durable Object base class) through live-hub.ts: stub just that module so the real Worker runs in Node.
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(s, c, next) { if (s === 'cloudflare:workers') return { url: 'data:text/javascript,export class DurableObject {}', shortCircuit: true }; return next(s, c); }`));

class Kv {
  m = new Map<string, { value: string; metadata: unknown }>();
  async get(k: string) { return this.m.get(k)?.value ?? null; }
  async getWithMetadata<T>(k: string) { const e = this.m.get(k); return { value: e?.value ?? null, metadata: (e?.metadata ?? null) as T | null }; }
  async put(k: string, value: string, o?: { metadata?: unknown }) { this.m.set(k, { value, metadata: o?.metadata ?? null }); }
  async delete(k: string) { this.m.delete(k); }
}
const ADMIN = 'Adm1n-Login-Key-0123456789ab';
const ORIGIN = 'https://noar.test';
let worker: { fetch(req: Request, env: unknown): Promise<Response> };
let env: Record<string, unknown>; let kv: Kv;
before(async () => {
  worker = (await import('../src/index.ts')).default as typeof worker;
  kv = new Kv(); kv.m.set('key:USER-ONE', { value: '1', metadata: { name: 'Somchai' } });
  env = { DB: new D1Shim(), KEYS: kv, ADMIN_KEY: ADMIN, TOKEN_VIEWER: 'v'.repeat(24), TOKEN_SENDER: 's'.repeat(24), TOKEN_ADMIN: 'a'.repeat(24),
    ALLOWED_ORIGINS: ORIGIN, MAX_BODY_BYTES: '262144', MAX_IMAGE_BYTES: '1000', ASSETS: { fetch: async () => new Response('asset') } };
});

const call = (path: string, init: RequestInit & { cookie?: string; origin?: string | null; ip?: string } = {}) => {
  const h = new Headers(init.headers); if (init.cookie) h.set('cookie', init.cookie);
  if (init.origin !== null) h.set('origin', init.origin ?? ORIGIN); h.set('cf-connecting-ip', init.ip ?? '1.1.1.1');
  return worker.fetch(new Request(ORIGIN + path, { ...init, headers: h }), env);
};
const signIn = async (key: string, ip = '2.2.2.2') => {
  const r = await call('/api/login', { method: 'POST', body: JSON.stringify({ key }), headers: { 'content-type': 'application/json' }, ip });
  return { r, body: await r.json() as Record<string, unknown>, cookie: (r.headers.get('set-cookie') ?? '').split(';')[0] };
};

test('admin key -> role admin + HttpOnly Secure SameSite=Strict cookie; /api/me says admin', async () => {
  const { r, body, cookie } = await signIn(ADMIN);
  assert.equal(r.status, 200); assert.equal(body.role, 'admin');
  const sc = r.headers.get('set-cookie')!; assert.match(sc, /HttpOnly/); assert.match(sc, /Secure/); assert.match(sc, /SameSite=Strict/);
  const me = await (await call('/api/me', { cookie })).json() as { role: string };
  assert.equal(me.role, 'admin');
});

test('license key -> viewer: can read data, cannot use admin endpoints', async () => {
  const { body, cookie } = await signIn('user-one'); assert.equal(body.role, 'viewer'); assert.equal(body.name, 'Somchai');
  for (const p of ['/api/signals', '/api/history/summary', '/api/analytics', '/api/backtest/runs']) assert.equal((await call(p, { cookie })).status, 403, 'normal key gets no signal data: ' + p);
  assert.equal((await call('/api/system/status', { cookie })).status, 200);
  const bt = await call('/api/backtest/runs', { method: 'POST', cookie, body: '{}', headers: { 'content-type': 'application/json' } });
  assert.equal(bt.status, 401, 'viewer must not start a backtest');
  assert.equal((await call('/api/analysis/run', { method: 'POST', cookie, body: '{"symbol":"XAUUSD"}' })).status, 401);
});

test('admin session passes the admin gate (/api/analysis/run reaches validation instead of 401)', async () => {
  const { cookie } = await signIn(ADMIN);
  const r = await call('/api/analysis/run', { method: 'POST', cookie, body: '{}' });
  assert.equal(r.status, 422, 'passed auth, rejected by validation (need symbol)');
});

test('no cookie / garbage cookie / wrong key -> 401, nothing leaks', async () => {
  assert.equal((await call('/api/me')).status, 401);
  assert.equal((await call('/api/signals')).status, 401);
  assert.equal((await call('/api/signals', { cookie: 'noar_session=not-a-session' })).status, 401);
  const bad = await signIn('wrong-key', '3.3.3.3'); assert.equal(bad.r.status, 401); assert.equal(bad.r.headers.get('set-cookie'), null);
});

test('cross-site POST riding on the cookie is blocked (CSRF), same-origin and non-browser are fine', async () => {
  const { cookie } = await signIn(ADMIN);
  const evil = await call('/api/analysis/run', { method: 'POST', cookie, origin: 'https://evil.example', body: '{}' });
  assert.equal(evil.status, 403);
  assert.equal((await call('/api/login', { method: 'POST', origin: 'https://evil.example', body: '{"key":"x"}' })).status, 403);
  assert.equal((await call('/api/analysis/run', { method: 'POST', cookie, origin: null, body: '{}' })).status, 422);
});

test('logout clears the cookie and kills the session at once', async () => {
  const { cookie } = await signIn(ADMIN);
  assert.equal((await call('/api/me', { cookie })).status, 200);
  const out = await call('/api/logout', { method: 'POST', cookie });
  assert.equal(out.status, 200); assert.match(out.headers.get('set-cookie')!, /Max-Age=0/);
  assert.equal((await call('/api/me', { cookie })).status, 401);
  assert.equal((await call('/api/logout')).status, 405);
});

test('login is rate limited per IP (8/min) and still validates input', async () => {
  const ip = '9.9.9.9'; let last = 0;
  for (let i = 0; i < 9; i++) last = (await signIn('guess-' + i, ip)).r.status;
  assert.equal(last, 429);
  assert.equal((await call('/api/login', { method: 'POST', body: '{bad json', ip: '8.8.8.8' })).status, 400);
  assert.equal((await call('/api/login', { ip: '8.8.8.8' })).status, 405);
});

test('bearer tokens still work (scripts) and beat a cookie; a bad bearer is not rescued by a cookie', async () => {
  assert.equal((await call('/api/signals', { headers: { authorization: 'Bearer ' + 'v'.repeat(24) }, origin: null })).status, 200);
  assert.equal((await call('/api/feed/refresh', { method: 'POST', headers: { authorization: 'Bearer ' + 'v'.repeat(24) }, body: '{}', origin: null })).status, 401, 'viewer token cannot trigger the feed job');
  const { cookie } = await signIn(ADMIN);
  assert.equal((await call('/api/signals', { cookie, headers: { authorization: 'Bearer ' + 'z'.repeat(24) }, origin: null })).status, 401);
  const me = await (await call('/api/me', { headers: { authorization: 'Bearer ' + 'v'.repeat(24) }, origin: null })).json() as { role: string; name: string };
  assert.equal(me.role, 'viewer'); assert.equal(me.name, 'API token');
});

test('feed refresh is admin-only: a viewer session is refused, no session is refused', async () => {
  const viewer = await signIn('user-one', '4.4.4.4');
  assert.equal((await call('/api/feed/refresh', { method: 'POST', cookie: viewer.cookie, body: '{}' })).status, 401);
  assert.equal((await call('/api/feed/refresh', { method: 'POST', body: '{}' })).status, 401);
});
