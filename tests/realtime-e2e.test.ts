import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HubCore } from '../src/realtime/hub-core.ts';
import type { HubSocket, SocketMeta } from '../src/realtime/hub-core.ts';
import { LiveClient } from '../src/realtime/client.ts';
import { parseCursor } from '../src/realtime/protocol.ts';
import { FakeStorage, FakeScheduler, FakeClientSocket, flush } from './rt-helpers.ts';

/** Real HubCore + real LiveClient joined in memory: the only fakes are the network wire, storage and the clock. */
function world(opts: { ring?: number; market?: boolean } = {}) {
  const sched = new FakeScheduler(); const storage = new FakeStorage(); const live: Array<{ hub: HubSocket & { alive: boolean }; client: FakeClientSocket }> = [];
  let idn = 0;
  const makeCore = (st: FakeStorage) => new HubCore(st, () => live.filter((l) => l.hub.alive).map((l) => l.hub), { now: () => sched.t, newId: () => `instance-${++idn}-xxxxxxxx`, cfg: { ring: opts.ring ?? 500 } });
  let core = makeCore(storage);
  const received: Array<Record<string, unknown>> = []; const resyncs: string[] = []; const statuses: string[] = [];
  const client = new LiveClient({
    url: 'wss://hub.test/api/live', getToken: () => 'T'.repeat(20), scheduler: sched, random: () => 0, market: opts.market,
    createSocket: (url, protocols) => {
      const c = new FakeClientSocket(url, protocols); let meta: SocketMeta = { connectedAt: sched.t, lastMsgAt: 0, ready: false, market: new URL(url).searchParams.get('market') === '1', errors: 0 };
      const hub = { alive: true, send: (d: string) => { if (hub.alive) queueMicrotask(() => c.serverSend(d)); }, close: () => { hub.alive = false; },
        getMeta: () => meta, setMeta: (m: SocketMeta) => { meta = { ...m }; }, lastActivity: () => sched.t };
      c.onSendHook = (d) => { if (d === 'ping') queueMicrotask(() => c.serverSend('pong')); else core.onMessage(hub, d); };
      live.push({ hub, client: c });
      queueMicrotask(() => { c.serverOpen(); void core.connect(hub, parseCursor(new URL(url))); });
      return c;
    },
  });
  client.on('event', (e) => received.push(e as never)); client.on('resync', (r) => resyncs.push(r.reason)); client.on('status', (s) => statuses.push(s));
  const sever = () => { const l = live[live.length - 1]; l.hub.alive = false; l.client.serverDrop(); };       // network failure: both ends lose the socket
  const sig = (n: number) => core.publish({ channel: 'signal', type: 'signal_confirmed', dedupeKey: `s${n}`, data: { n } });
  return { sched, storage, client, received, resyncs, statuses, sever, sig, get core() { return core; }, restartHubWith: (st: FakeStorage) => { core = makeCore(st); }, live };
}
const ns = (r: Array<Record<string, unknown>>) => r.filter((e) => e.channel === 'signal').map((e) => (e.data as { n: number }).n);

test('E2E: live delivery, then a network drop: the client reconnects by itself and receives what it missed exactly once, in order', async () => {
  const w = world(); w.client.start(); await flush();
  assert.equal(w.client.getStatus(), 'open'); await w.sig(1); await w.sig(2); await flush(); assert.deepEqual(ns(w.received), [1, 2]);
  w.sever(); await flush(); assert.equal(w.client.getStatus(), 'reconnecting');
  await w.sig(3); await w.sig(4); await w.sig(5);                                    // published while nobody is connected
  await w.sched.advance(1000); await flush();
  assert.equal(w.client.getStatus(), 'open'); assert.deepEqual(ns(w.received), [1, 2, 3, 4, 5], 'no loss, no duplicates, correct order');
  await w.sig(6); await flush(); assert.deepEqual(ns(w.received), [1, 2, 3, 4, 5, 6]); assert.deepEqual(w.resyncs, []);
  assert.equal(w.client.stats.gaps, 0); assert.equal(w.client.stats.duplicates, 0);
});

test('E2E: repeated flapping while events keep arriving never loses or duplicates anything', async () => {
  const w = world(); w.client.start(); await flush(); let n = 0;
  for (let round = 0; round < 6; round++) {
    await w.sig(++n); await flush(); w.sever(); await w.sig(++n); await w.sig(++n); await w.sched.advance(2000); await flush();
  }
  await w.sig(++n); await flush();
  assert.deepEqual(ns(w.received), Array.from({ length: n }, (_, i) => i + 1)); assert.equal(w.client.getStatus(), 'open');
});

test('E2E: away longer than the ring can cover -> resync_required, the app reloads REST, and live delivery continues from the head', async () => {
  const w = world({ ring: 5 }); w.client.start(); await flush(); await w.sig(1); await flush();
  w.sever(); for (let i = 2; i <= 20; i++) await w.sig(i);
  await w.sched.advance(1000); await flush();
  assert.deepEqual(w.resyncs, ['incomplete']); assert.deepEqual(ns(w.received), [1], 'the stale tail is NOT replayed as if it were complete');
  await w.sig(21); await flush(); assert.deepEqual(ns(w.received), [1, 21]); assert.equal(w.client.getCursor()!.seq, 21);
});

test('E2E: the hub loses its storage (new instance) -> the client is told to resync and carries on with the new instance', async () => {
  const w = world(); w.client.start(); await flush(); await w.sig(1); await flush(); const before = w.client.getCursor()!.instance;
  w.sever(); w.restartHubWith(new FakeStorage()); await w.sig(100); await w.sched.advance(1000); await flush();
  assert.deepEqual(w.resyncs, ['instance_changed']); assert.notEqual(w.client.getCursor()!.instance, before);
  await w.sig(101); await flush(); assert.deepEqual(ns(w.received), [1, 101]);
});

test('E2E: market ticks are latest-value and independent of the durable stream; toggling subscription works live', async () => {
  const w = world({ market: false }); w.client.start(); await flush();
  await w.core.publish({ channel: 'market', type: 'tick', orderKey: 1, data: { bid: 1 } }); await flush(); assert.equal(w.received.length, 0, 'not subscribed: no ticks');
  w.client.setMarket(true); await flush();
  await w.core.publish({ channel: 'market', type: 'tick', orderKey: 2, data: { bid: 2 } }); await w.sig(1); await w.core.publish({ channel: 'market', type: 'tick', orderKey: 3, data: { bid: 3 } }); await flush();
  assert.deepEqual(w.received.map((e) => e.channel), ['market', 'signal', 'market']); assert.equal(w.client.getCursor()!.seq, 1);
  w.sever(); await w.core.publish({ channel: 'market', type: 'tick', orderKey: 4, data: { bid: 4 } }); await w.core.publish({ channel: 'market', type: 'tick', orderKey: 5, data: { bid: 5 } }); await w.sched.advance(1000); await flush();
  const ticks = w.received.filter((e) => e.channel === 'market').map((e) => (e.data as { bid: number }).bid);
  assert.deepEqual(ticks, [2, 3, 5], 'after the outage the hello carries only the LATEST tick; intermediate ticks are never replayed');
});

test('E2E: heartbeat keeps an idle connection alive for minutes; a silent network death is detected and healed', async () => {
  const w = world(); w.client.start(); await flush(); await w.sig(1); await flush();
  await w.sched.advance(5 * 60_000); assert.equal(w.client.getStatus(), 'open'); assert.equal(w.live.length, 1, 'pings were answered: no reconnect');
  const dead = w.live[0]; dead.client.onSendHook = () => { /* black hole: pings vanish, nothing comes back */ };
  await w.sched.advance(26_000 + 11_000); await flush();
  assert.equal(dead.client.closedByClient?.code, 4002); await w.sig(2); await w.sched.advance(2000); await flush();
  assert.equal(w.live.length, 2); assert.deepEqual(ns(w.received), [1, 2]);
});
