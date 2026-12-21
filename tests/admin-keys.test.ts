import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createKeys, deleteKey, genKey, KeyError, listKeys, updateKey } from '../src/lib/keys.ts';
import { login } from '../src/lib/session.ts';

function fakeKv() {
  const m = new Map<string, { value: string; metadata: unknown }>();
  return { m,
    async get(k: string) { return m.get(k)?.value ?? null; },
    async getWithMetadata(k: string) { const x = m.get(k); return { value: x?.value ?? null, metadata: x?.metadata ?? null }; },
    async put(k: string, v: string, o?: { metadata?: unknown }) { m.set(k, { value: v, metadata: o?.metadata ?? null }); },
    async delete(k: string) { m.delete(k); },
    async list(o: { prefix?: string }) { return { keys: [...m.entries()].filter(([k]) => k.startsWith(o.prefix ?? '')).map(([name, x]) => ({ name, metadata: x.metadata })), list_complete: true }; } };
}
const env = () => ({ KEYS: fakeKv(), ADMIN_KEY: 'secret-admin' }) as any;

test('generated keys are unambiguous and well formed', () => {
  for (let i = 0; i < 200; i++) assert.match(genKey(), /^NOAR-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
});

test('create -> list -> the new key can log in as a viewer, first use marks it ACTIVE', async () => {
  const e = env(); const [k] = await createKeys(e, { name: 'Somchai', days: 30, count: 1 });
  assert.equal(k.status, 'UNUSED'); assert.ok(k.expires);
  assert.equal((await listKeys(e)).length, 1);
  const r = await login(e, k.key.toLowerCase());
  assert.equal(r.ok, true); if (r.ok) assert.equal(r.me.role, 'viewer');
  assert.equal((await listKeys(e))[0].status, 'ACTIVE');
});

test('quantity, name and days are validated', async () => {
  const e = env();
  await assert.rejects(createKeys(e, { count: 21 }), KeyError);
  await assert.rejects(createKeys(e, { count: 0 }), KeyError);
  await assert.rejects(createKeys(e, { days: 0 }), KeyError);
  await assert.rejects(createKeys(e, { name: 'x'.repeat(41) }), KeyError);
  assert.equal((await createKeys(e, { days: '' }))[0].expires, null);
  assert.equal((await createKeys(e, { count: 3 })).length, 3);
});

test('update: rename, set a past date (disables the key), clear expiry; unknown key is 404', async () => {
  const e = env(); const [k] = await createKeys(e, { name: 'A', days: 30 });
  assert.equal((await updateKey(e, k.key, { name: 'B' })).name, 'B');
  const past = await updateKey(e, k.key, { expires: '2020-01-01' });
  assert.equal(past.status, 'EXPIRED'); assert.equal((await login(e, k.key)).ok, false);
  assert.equal((await updateKey(e, k.key, { expires: null })).expires, null);
  assert.equal((await login(e, k.key)).ok, true);
  await assert.rejects(updateKey(e, 'NOAR-NOPE-NOPE-NOPE', { name: 'x' }), (x: any) => x.status === 404);
  await assert.rejects(updateKey(e, k.key, { expires: 'tomorrow' }), (x: any) => x.status === 422);
});

test('delete removes the key so it can no longer log in; deleting twice is 404', async () => {
  const e = env(); const [k] = await createKeys(e, { days: 7 });
  await deleteKey(e, k.key);
  assert.equal((await listKeys(e)).length, 0); assert.equal((await login(e, k.key)).ok, false);
  await assert.rejects(deleteKey(e, k.key), (x: any) => x.status === 404);
  await assert.rejects(deleteKey(e, '../x'), (x: any) => x.status === 422);
});

test('plan: keys are normal by default, Pro can be created and changed', async () => {
  const e = env();
  const [n] = await createKeys(e, {}); const [p] = await createKeys(e, { plan: 'pro' });
  assert.equal(n.plan, 'normal'); assert.equal(p.plan, 'pro');
  const r = await login(e, p.key); assert.ok(r.ok && r.me.plan === 'pro');
  assert.equal((await updateKey(e, n.key, { plan: 'pro' })).plan, 'pro');
  await assert.rejects(createKeys(e, { plan: 'gold' }), KeyError);
});
