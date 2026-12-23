import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addFile, setCover, removeFile } from '../src/lib/library.ts';

test('e-book cover is stored as JPEG only and removed with the book', async () => {
  const m = new Map<string, any>();
  const env: any = { KEYS: { get: async (k: string) => m.get(k) ?? null, put: async (k: string, v: any) => { m.set(k, v); }, delete: async (k: string) => { m.delete(k); } } };
  const [f] = await addFile(env, new URLSearchParams({ name: 'a.pdf', title: 'A' }), new TextEncoder().encode('%PDF-1').buffer as ArrayBuffer);
  await assert.rejects(setCover(env, f.id, new TextEncoder().encode('<svg>').buffer as ArrayBuffer));
  const list = await setCover(env, f.id, new Uint8Array([0xff, 0xd8, 0xff, 0]).buffer);
  assert.equal(list[0].cover, true);
  await removeFile(env, f.id);
  assert.equal(m.has('cover:' + f.id), false);
});
