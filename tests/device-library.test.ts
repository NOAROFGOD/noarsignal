import { test } from 'node:test';
import assert from 'node:assert/strict';
import { login, resolveSession } from '../src/lib/session.ts';
import { resetDevice, listKeys } from '../src/lib/keys.ts';
import { addFile, listFiles, removeFile } from '../src/lib/library.ts';

function env() {
  const m = new Map<string, { value: any; metadata: any }>();
  return { KEYS: {
    get: async (k: string) => m.get(k)?.value ?? null,
    getWithMetadata: async (k: string) => ({ value: m.get(k)?.value ?? null, metadata: m.get(k)?.metadata ?? null }),
    put: async (k: string, value: any, o?: any) => { m.set(k, { value, metadata: o?.metadata ?? null }); },
    delete: async (k: string) => { m.delete(k); },
    list: async ({ prefix }: any) => ({ keys: [...m].filter(([k]) => k.startsWith(prefix)).map(([name, v]) => ({ name, metadata: v.metadata })), list_complete: true }),
  } } as any;
}
const client = (device: string) => ({ device, ip: '1.2.3.4', ua: 'iPhone' });

test('a key is locked to its first device until reset', async () => {
  const e = env(); await e.KEYS.put('key:ABCDEF', '1', { metadata: {} });
  const a = await login(e, 'ABCDEF', client('device-a'));
  assert.ok(a.ok);
  assert.equal((await login(e, 'ABCDEF', client('device-b'))).ok, false);
  assert.equal((await login(e, 'ABCDEF', client('device-a'))).ok, true);
  assert.equal((await listKeys(e))[0].ip, '1.2.3.4');
  await resetDevice(e, 'ABCDEF');
  assert.equal((await login(e, 'ABCDEF', client('device-b'))).ok, true);
  assert.equal(await resolveSession(e, a.ok ? a.sid : '', Date.now() + 60_000), null);   // old device is signed out
});

test('library accepts pdf / pine only and deletes', async () => {
  const e = env(); const bytes = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
  await assert.rejects(addFile(e, new URLSearchParams({ title: 'x', name: 'a.html' }), bytes('<b>')));
  await assert.rejects(addFile(e, new URLSearchParams({ title: 'x', name: 'a.pdf' }), bytes('nope')));
  const l = await addFile(e, new URLSearchParams({ title: 'x', name: 'a.pine', desc: 'd' }), bytes('//@version=5'));
  assert.equal(l[0].desc, 'd');
  await removeFile(e, l[0].id);
  assert.equal((await listFiles(e)).length, 0);
});
