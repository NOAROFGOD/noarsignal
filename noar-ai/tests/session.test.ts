import { test } from 'node:test';
import assert from 'node:assert/strict';
import { login, resolveSession, logout, sessionIdFrom, sessionCookie, sameOrigin } from '../src/lib/session.ts';
import type { Env } from '../src/types.ts';

/** Minimal Workers-KV look-alike: get / getWithMetadata / put (value + metadata) / delete. TTLs are recorded, not enforced. */
class KvShim {
  m = new Map<string, { value: string; metadata: unknown; ttl?: number }>();
  async get(k: string) { return this.m.get(k)?.value ?? null; }
  async getWithMetadata<T>(k: string) { const e = this.m.get(k); return { value: e?.value ?? null, metadata: (e?.metadata ?? null) as T | null }; }
  async put(k: string, value: string, o?: { metadata?: unknown; expirationTtl?: number }) { this.m.set(k, { value, metadata: o?.metadata ?? null, ttl: o?.expirationTtl }); }
  async delete(k: string) { this.m.delete(k); }
}
const ADMIN = 'Adm1n-Key-Mixed-Case-0123456789';
function mk(extra: Partial<Env> = {}) { const kv = new KvShim(); return { kv, env: { KEYS: kv, ADMIN_KEY: ADMIN, ...extra } as unknown as Env }; }

test('admin key logs in as admin immediately (case-sensitive, exact)', async () => {
  const { env, kv } = mk();
  const r = await login(env, `  ${ADMIN}  `);
  assert.ok(r.ok); if (!r.ok) return;
  assert.equal(r.me.role, 'admin');
  assert.equal((await resolveSession(env, r.sid))?.role, 'admin');
  assert.ok(!JSON.stringify([...kv.m.entries()]).includes(ADMIN), 'the admin key itself is never stored');
  const bad = await login(env, ADMIN.toUpperCase());
  assert.ok(!bad.ok);
});

test('ADMIN_KEY unset -> TOKEN_ADMIN is the admin key; nothing set -> nobody is admin', async () => {
  const a = mk({ ADMIN_KEY: undefined, TOKEN_ADMIN: 't'.repeat(24) });
  const r = await login(a.env, 't'.repeat(24)); assert.ok(r.ok && r.me.role === 'admin');
  const b = mk({ ADMIN_KEY: undefined, TOKEN_ADMIN: undefined as unknown as string });
  assert.ok(!(await login(b.env, '')).ok);
  assert.ok(!(await login(b.env, 'anything')).ok);
});

test('license key (any case) -> viewer, records first activation, name comes from the key', async () => {
  const { env, kv } = mk();
  await kv.put('key:ABCD-EFGH-JKLM-NPQR', '1', { metadata: { name: 'Somchai', created: '2026-01-01T00:00:00.000Z', expires: null } });
  const r = await login(env, 'abcd-efgh-jklm-npqr');
  assert.ok(r.ok); if (!r.ok) return;
  assert.equal(r.me.role, 'viewer'); assert.equal(r.me.name, 'Somchai'); assert.equal(r.me.key, 'ABCD••••NPQR');
  assert.ok((kv.m.get('key:ABCD-EFGH-JKLM-NPQR')!.metadata as { activated?: string }).activated, 'activated is stamped');
  assert.equal((await resolveSession(env, r.sid))?.role, 'viewer');
});

test('wrong, empty, oversized and expired keys are rejected with the right status', async () => {
  const { env, kv } = mk();
  await kv.put('key:OLD-KEY', '1', { metadata: { expires: '2020-01-01T00:00:00.000Z' } });
  assert.deepEqual(await login(env, 'nope'), { ok: false, status: 401, error: 'คีย์ไม่ถูกต้อง' });
  assert.equal((await login(env, '   ')).ok, false);
  assert.equal((await login(env, 'x'.repeat(257)) as { status: number }).status, 400);
  assert.equal((await login(env, 'x'.repeat(100)) as { status: number }).status, 401);
  assert.equal((await login(env, 'old-key') as { status: number }).status, 403);
});

test('a viewer key can never become admin; deleting the key kicks the session out', async () => {
  const { env, kv } = mk();
  await kv.put('key:USER-1', '1', { metadata: {} });
  const r = await login(env, 'USER-1'); assert.ok(r.ok); if (!r.ok) return;
  const t0 = Date.now();
  assert.equal((await resolveSession(env, r.sid, t0))?.role, 'viewer');
  await kv.delete('key:USER-1');
  assert.equal((await resolveSession(env, r.sid, t0 + 1_000))?.role, 'viewer', 'cached for a few seconds');
  assert.equal(await resolveSession(env, r.sid, t0 + 60_000), null, 'gone after the cache window');
});

test('rotating the admin key ends existing admin sessions; expired key ends a viewer session', async () => {
  const { env, kv } = mk();
  const r = await login(env, ADMIN); assert.ok(r.ok); if (!r.ok) return;
  const t0 = Date.now();
  assert.equal((await resolveSession(env, r.sid, t0))?.role, 'admin');
  (env as { ADMIN_KEY?: string }).ADMIN_KEY = 'a-brand-new-admin-key-123456';
  assert.equal(await resolveSession(env, r.sid, t0 + 60_000), null);

  await kv.put('key:SOON', '1', { metadata: { expires: new Date(Date.now() + 5_000).toISOString() } });
  const v = await login(env, 'soon'); assert.ok(v.ok); if (!v.ok) return;
  assert.equal(await resolveSession(env, v.sid, Date.now() + 120_000), null);
});

test('logout deletes the session immediately; unknown / missing / malformed ids resolve to null', async () => {
  const { env, kv } = mk();
  const r = await login(env, ADMIN); assert.ok(r.ok); if (!r.ok) return;
  assert.ok(await resolveSession(env, r.sid));
  await logout(env, r.sid);
  assert.equal(kv.m.has('sess:' + r.sid), false);
  assert.equal(await resolveSession(env, r.sid), null);
  assert.equal(await resolveSession(env, 'does-not-exist'), null);
  assert.equal(await resolveSession(env, null), null);
  kv.m.set('sess:broken', { value: '{not json', metadata: null });
  assert.equal(await resolveSession(env, 'broken'), null);
  kv.m.set('sess:nokey', { value: JSON.stringify({ role: 'viewer' }), metadata: null });
  assert.equal(await resolveSession(env, 'nokey'), null);
  await logout(env, null); // no-op
});

test('without a KV binding login fails clearly instead of throwing', async () => {
  const env = { ADMIN_KEY: ADMIN } as unknown as Env;
  const r = await login(env, ADMIN); assert.ok(!r.ok && r.status === 500);
  assert.equal(await resolveSession(env, 'abc'), null);
});

test('cookie helpers and same-origin check', () => {
  const c = sessionCookie('abc-123', 86400, true);
  assert.match(c, /^noar_session=abc-123; Path=\/; HttpOnly; SameSite=Strict; Max-Age=86400; Secure$/);
  assert.ok(!sessionCookie('x', 1, false).includes('Secure'));
  assert.match(sessionCookie('', 0, true), /Max-Age=0/);
  const req = (h: Record<string, string>) => new Request('https://noar.example/api/x', { headers: h });
  assert.equal(sessionIdFrom(req({ cookie: 'a=1; noar_session=abc-123; b=2' })), 'abc-123');
  assert.equal(sessionIdFrom(req({ cookie: 'a=1' })), null);
  const u = new URL('https://noar.example/api/x');
  assert.ok(sameOrigin(req({}), u));
  assert.ok(sameOrigin(req({ origin: 'https://noar.example' }), u));
  assert.ok(!sameOrigin(req({ origin: 'https://evil.example' }), u));
  assert.ok(!sameOrigin(req({ origin: 'null' }), u));
});
