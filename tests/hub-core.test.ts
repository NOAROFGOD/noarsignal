import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HubCore, validatePublish, DEFAULT_HUB_CONFIG } from '../src/realtime/hub-core.ts';
import type { HubConfig } from '../src/realtime/hub-core.ts';
import { FakeStorage, FakeHubSocket } from './rt-helpers.ts';

type Cur = { since: number | null; instance: string | null; market: boolean; invalid: boolean };
const NOCUR: Cur = { since: null, instance: null, market: false, invalid: false };
function mk(cfg: Partial<HubConfig> = {}, storage = new FakeStorage()) {
  const socks: FakeHubSocket[] = []; let t = 1_800_000_000_000; let n = 0;
  const core = new HubCore(storage, () => socks.filter((x) => !x.closed), { now: () => t, newId: () => `instance-${++n}-aaaaaaaa`, cfg });
  const add = (market = false, ready = true) => { const s = new FakeHubSocket(t, market, ready); socks.push(s); return s; };
  return { core, storage, socks, add, tick: (ms: number) => { t += ms; }, now: () => t };
}
const sig = (id: string) => ({ channel: 'signal' as const, type: 'signal_confirmed', dedupeKey: `signal:${id}`, data: { id } });

test('durable events get a gap-free seq and reach every ready socket in order', async () => {
  const { core, add } = mk(); const a = add(); const b = add(true);
  for (let i = 1; i <= 5; i++) { const r = await core.publish({ channel: 'candle_close', type: 'analysis', data: { i } }); assert.deepEqual([r.ok && r.seq, r.ok && r.delivered], [i, 2]); }
  assert.deepEqual(a.seqs(), [1, 2, 3, 4, 5]); assert.deepEqual(b.seqs(), [1, 2, 3, 4, 5]);
});

test('the event is persisted BEFORE it is sent (a client can never hold an event the ring does not)', async () => {
  const { core, add, storage } = mk(); const s = add(); const seenInStorage: boolean[] = [];
  s.onSend = (d) => { const e = JSON.parse(d); seenInStorage.push(storage.m.has(`e:${String(e.seq).padStart(12, '0')}`)); };
  await core.publish(sig('x')); assert.deepEqual(seenInStorage, [true]);
});

test('dedupeKey: a repeat is dropped, also after the hub restarts (hibernation / eviction)', async () => {
  const m = mk(); const s = m.add();
  const first = await m.core.publish(sig('A')); const again = await m.core.publish(sig('A'));
  assert.ok(first.ok && !first.duplicate); assert.ok(again.ok && again.duplicate && again.delivered === 0);
  const core2 = new HubCore(m.storage, () => m.socks, { now: m.now });            // same storage, new in-memory state
  const after = await core2.publish(sig('A')); assert.ok(after.ok && after.duplicate);
  const next = await core2.publish(sig('B')); assert.ok(next.ok && next.seq === 2, 'seq continues from the persisted value');
  assert.deepEqual(s.seqs(), [1, 2]);
});

test('market ticks never consume seq, never enter the ring and cannot evict signals or dedupe keys (Phase 3 bug)', async () => {
  const { core, add, storage } = mk({ ring: 5, dedupeMax: 5 }); const s = add(true);
  await core.publish(sig('S1'));
  for (let i = 1; i <= 2000; i++) await core.publish({ channel: 'market', type: 'tick', orderKey: i, data: { bid: i } });
  assert.equal(core.stats().seq, 1); assert.deepEqual(storage.eventKeys(), ['e:000000000001']);
  const dup = await core.publish(sig('S1')); assert.ok(dup.ok && dup.duplicate, 'signal dedupe survived 2000 ticks');
  assert.equal(s.events().filter((e) => e.channel === 'market').length, 2000);
});

test('market: older or equal orderKey is dropped, newer delivered; only subscribed sockets get ticks; mseq strictly increases', async () => {
  const { core, add } = mk(); const sub = add(true); const unsub = add(false);
  const a = await core.publish({ channel: 'market', type: 'tick', orderKey: 100, data: { n: 1 } });
  const old = await core.publish({ channel: 'market', type: 'tick', orderKey: 99, data: { n: 0 } });
  const eq = await core.publish({ channel: 'market', type: 'tick', orderKey: 100, data: { n: 1 } });
  const b = await core.publish({ channel: 'market', type: 'tick', orderKey: 101, data: { n: 2 } });
  assert.ok(a.ok && !a.duplicate && b.ok && !b.duplicate); assert.ok(old.ok && old.duplicate && eq.ok && eq.duplicate);
  const ms = sub.events().map((e) => e.mseq as number); assert.equal(ms.length, 2); assert.ok(ms[1] > ms[0]); assert.equal(unsub.events().length, 0);
});

test('a socket that has not finished its handshake receives no live event; publishes and handshakes are serialised', async () => {
  const st = new FakeStorage(); st.delayMs = 2; const { core, add } = mk({}, st);
  const early = add(); await core.publish(sig('1')); await core.publish(sig('2'));
  const late = add(false, false);                                           // accepted, not ready
  const p3 = core.publish(sig('3')); const conn = core.connect(late, { ...NOCUR }); const p4 = core.publish(sig('4'));
  await Promise.all([p3, conn, p4]);
  const kinds = late.msgs().map((m) => (m.kind === 'event' ? `e${m.seq}` : m.kind));
  assert.equal(kinds[0], 'hello', 'hello is always first');
  assert.deepEqual(kinds.slice(1), ['e4'], 'p3 ran before the handshake (covered by hello.seq=3), p4 after it: each exactly once');
  assert.equal((late.msgs()[0] as { seq: number }).seq, 3); assert.deepEqual(early.seqs(), [1, 2, 3, 4]); assert.ok(late.meta.ready);
});

test('reconnect with a cursor replays exactly what was missed, in order; hello says how many', async () => {
  const { core, add } = mk(); const old = add(); for (let i = 1; i <= 6; i++) await core.publish(sig(String(i)));
  const inst = core.stats().instance;
  const s = add(false, false); await core.connect(s, { since: 3, instance: inst, market: false, invalid: false });
  const m = s.msgs(); assert.equal(m[0].kind, 'hello'); assert.equal(m[0].replayed, 3); assert.equal(m[0].seq, 6);
  assert.deepEqual(s.seqs(), [4, 5, 6]); assert.ok(old);
  const s2 = add(false, false); await core.connect(s2, { since: 6, instance: inst, market: false, invalid: false });
  assert.deepEqual(s2.seqs(), [], 'up to date: nothing to replay'); assert.ok(s2.msgs().every((x) => x.kind !== 'resync_required'));
});

test('a cursor the hub cannot honour yields resync_required with the reason, never a silent gap', async () => {
  const m = mk({ ring: 5, replayMax: 4 }); for (let i = 1; i <= 12; i++) await m.core.publish(sig(String(i)));
  const inst = m.core.stats().instance; const reasons: Record<string, string | undefined> = {};
  const probe = async (name: string, cur: Cur) => { const s = m.add(false, false); await m.core.connect(s, cur); const r = s.msgs().find((x) => x.kind === 'resync_required'); reasons[name] = r?.reason as string | undefined; return s; };
  await probe('instance', { since: 3, instance: 'some-other-instance', market: false, invalid: false });
  await probe('no_instance', { since: 3, instance: null, market: false, invalid: false });
  await probe('ahead', { since: 99, instance: inst, market: false, invalid: false });
  await probe('too_far', { since: 7, instance: inst, market: false, invalid: false });          // need 5 > replayMax 4
  await probe('invalid', { since: null, instance: null, market: false, invalid: true });
  const ok = await probe('ok', { since: 9, instance: inst, market: false, invalid: false });   // need 3, within ring
  assert.deepEqual(reasons, { instance: 'instance_changed', no_instance: 'instance_changed', ahead: 'ahead', too_far: 'too_far', invalid: 'invalid_cursor', ok: undefined });
  assert.deepEqual(ok.seqs(), [10, 11, 12]);
  const resync = m.socks[3].msgs().find((x) => x.kind === 'resync_required')!; assert.equal(resync.seq, 12); assert.equal(resync.instance, inst);
  assert.ok(m.socks[3].meta.ready, 'a resynced socket is still connected and live');
});

test('replay refuses to trust a ring with a hole (lost key) and asks for resync', async () => {
  const m = mk(); for (let i = 1; i <= 6; i++) await m.core.publish(sig(String(i)));
  m.storage.m.delete('e:000000000004'); const s = m.add(false, false);
  await m.core.connect(s, { since: 2, instance: m.core.stats().instance, market: false, invalid: false });
  assert.equal(s.msgs().find((x) => x.kind === 'resync_required')?.reason, 'incomplete'); assert.deepEqual(s.seqs(), []);
});

test('ring is pruned to its size and stats report the oldest recoverable seq', async () => {
  const m = mk({ ring: 5 }); for (let i = 1; i <= 12; i++) await m.core.publish(sig(String(i)));
  assert.deepEqual(m.storage.eventKeys().length, 5); assert.equal(m.core.stats().oldestSeq, 8); assert.equal(m.core.stats().seq, 12);
});

test('state survives a restart; a wiped storage gets a NEW instance id so old cursors are rejected', async () => {
  const m = mk(); await m.core.publish(sig('1')); const inst = m.core.stats().instance;
  const again = new HubCore(m.storage, () => m.socks, { now: m.now }); await again.ready();
  assert.equal(again.stats().instance, inst); assert.equal(again.stats().seq, 1);
  const wiped = mk(); (wiped.core as unknown as { newId: () => string }).newId = () => 'a-brand-new-instance'; await wiped.core.ready(); assert.notEqual(wiped.core.stats().instance, inst);
  const s = wiped.add(false, false); await wiped.core.connect(s, { since: 1, instance: inst, market: false, invalid: false });
  assert.equal(s.msgs().find((x) => x.kind === 'resync_required')?.reason, 'instance_changed');
});

test('20 concurrent publishes keep call order and the same order on the wire', async () => {
  const st = new FakeStorage(); st.delayMs = 1; const m = mk({}, st); const s = m.add();
  await Promise.all(Array.from({ length: 20 }, (_, i) => m.core.publish({ channel: 'candle_close', type: 'analysis', data: { i } })));
  assert.deepEqual(s.seqs(), Array.from({ length: 20 }, (_, i) => i + 1));
  assert.deepEqual(s.events().map((e) => (e.data as { i: number }).i), Array.from({ length: 20 }, (_, i) => i));
});

test('storage failure: nothing is sent, seq does not advance, and the retry succeeds with the same seq', async () => {
  const m = mk(); const s = m.add(); await m.core.publish(sig('1'));
  m.storage.failPuts = 1; await assert.rejects(m.core.publish(sig('2')));
  assert.deepEqual(s.seqs(), [1]); assert.equal(m.core.stats().seq, 1);
  const r = await m.core.publish(sig('2')); assert.ok(r.ok && !r.duplicate && r.seq === 2, 'the failed key was not remembered as seen');
});

test('a socket whose send throws is closed; the others still get the event', async () => {
  const m = mk(); const bad = m.add(); const good = m.add(); bad.throwOnSend = true;
  const r = await m.core.publish(sig('1')); assert.ok(r.ok && r.delivered === 1); assert.equal((bad.closed as { code: number } | null)?.code, 1011); assert.deepEqual(good.seqs(), [1]);
});

test('client messages: subscribe toggles market; garbage is counted and refused; 5 strikes closes; oversize and binary are refused', async () => {
  const m = mk(); const s = m.add(false);
  m.core.onMessage(s, JSON.stringify({ type: 'subscribe', market: true })); assert.equal(s.meta.market, true); assert.equal(s.msgs().at(-1)!.kind, 'subscribed');
  await m.core.publish({ channel: 'market', type: 'tick', data: {} }); assert.equal(s.events().length, 1);
  m.core.onMessage(s, JSON.stringify({ type: 'subscribe', market: false })); await m.core.publish({ channel: 'market', type: 'tick', data: {} }); assert.equal(s.events().length, 1);
  for (let i = 0; i < 4; i++) m.core.onMessage(s, 'not json'); assert.equal(s.closed, null); assert.equal(s.msgs().at(-1)!.code, 'invalid_json');
  m.core.onMessage(s, JSON.stringify({ type: 'publish', channel: 'signal' })); assert.equal((s.closed as { code: number } | null)?.code, 1008, 'clients can never publish');
  const big = m.add(); m.core.onMessage(big, 'x'.repeat(DEFAULT_HUB_CONFIG.maxMessageBytes + 1)); assert.equal((big.closed as { code: number } | null)?.code, 1009);
  const bin = m.add(); m.core.onMessage(bin, new ArrayBuffer(4)); assert.equal(bin.msgs().at(-1)!.code, 'binary_not_supported');
});

test('sweep closes idle sockets and sockets that never finished the handshake, keeps live ones', async () => {
  const m = mk({ idleMs: 90_000, handshakeMs: 15_000 }); const live = m.add(); const idle = m.add(); const stuck = m.add(false, false);
  m.tick(60_000); live.activity = m.now();                                 // the runtime's pong auto-response counts as activity
  assert.deepEqual(m.core.sweep(), { closed: 1, remaining: 2 }); assert.equal(stuck.closed?.reason, 'handshake timeout'); assert.equal(idle.closed, null);
  m.tick(40_000); live.activity = m.now();
  assert.deepEqual(m.core.sweep(), { closed: 1, remaining: 1 }); assert.equal((idle.closed as { code: number } | null)?.code, 4408); assert.equal(live.closed, null);
});

test('maxClients is enforced and publish input is validated', async () => {
  const m = mk({ maxClients: 2 }); m.add(); assert.ok(m.core.canAccept()); m.add(); assert.ok(!m.core.canAccept());
  const c = DEFAULT_HUB_CONFIG; const bad = (x: unknown) => validatePublish(x as never, c);
  assert.equal(bad({ channel: 'nope', type: 'x', data: 1 }), 'unknown channel'); assert.equal(bad({ channel: 'signal', type: 'Bad Type', data: 1 }), 'invalid type');
  assert.equal(bad({ channel: 'signal', type: 'ok' }), 'data required'); assert.equal(bad({ channel: 'signal', type: 'ok', data: 1, dedupeKey: '' }), 'invalid dedupeKey');
  assert.equal(bad({ channel: 'signal', type: 'ok', data: 'x'.repeat(c.maxEventBytes + 1) }), 'event too large'); assert.equal(bad({ channel: 'signal', type: 'ok', data: { a: 1 } }), null);
  const r = await m.core.publish({ channel: 'signal', type: 'Bad Type', data: 1 }); assert.deepEqual(r, { ok: false, error: 'invalid type' });
});
