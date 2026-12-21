import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LiveClient } from '../src/realtime/client.ts';
import type { LiveClientOptions, LiveStatus } from '../src/realtime/client.ts';
import { FakeClientSocket, FakeScheduler, flush } from './rt-helpers.ts';

const hello = (o: Record<string, unknown> = {}) => ({ kind: 'hello', v: 1, instance: 'inst-aaaaaaaa', seq: 10, serverTime: 0, market: false, replayed: 0, pingMs: 25_000, idleMs: 90_000, latestMarket: null, ...o });
const ev = (seq: number, o: Record<string, unknown> = {}) => ({ kind: 'event', channel: 'signal', type: 'signal_confirmed', seq, ts: 0, data: { id: `s${seq}` }, ...o });
const tick = (mseq: number) => ({ kind: 'event', channel: 'market', type: 'tick', seq: null, mseq, ts: 0, data: { bid: mseq } });

function setup(over: Partial<LiveClientOptions> = {}) {
  const sched = new FakeScheduler(); const socks: FakeClientSocket[] = [];
  const client = new LiveClient({ url: 'wss://x.test/api/live', getToken: () => 'T'.repeat(20), scheduler: sched, random: () => 1,
    createSocket: (u, p) => { const s = new FakeClientSocket(u, p); socks.push(s); return s; }, ...over });
  const log = { status: [] as LiveStatus[], events: [] as Array<Record<string, unknown>>, ready: [] as unknown[], resync: [] as unknown[], gaps: [] as unknown[] };
  client.on('status', (s) => log.status.push(s)); client.on('event', (e) => log.events.push(e as never)); client.on('ready', (r) => log.ready.push(r));
  client.on('resync', (r) => log.resync.push(r)); client.on('gap', (g) => log.gaps.push(g));
  return { client, sched, socks, log, last: () => socks[socks.length - 1] };
}
const connect = async (t: ReturnType<typeof setup>, h: Record<string, unknown> = {}) => { t.client.start(); await flush(); const s = t.last(); s.serverOpen(); s.serverSend(hello(h)); await flush(); return s; };

test('first connect: token travels in the subprotocol (not the URL), hello opens it and sets the cursor', async () => {
  const t = setup(); const s = await connect(t);
  assert.equal(s.url, 'wss://x.test/api/live'); assert.deepEqual(s.protocols, ['noar.v1', 'bearer.' + 'T'.repeat(20)]);
  assert.deepEqual(t.log.status, ['connecting', 'open']); assert.deepEqual(t.log.ready, [{ firstSync: true, replayed: 0, instance: 'inst-aaaaaaaa' }]);
  assert.deepEqual(t.client.getCursor(), { seq: 10, instance: 'inst-aaaaaaaa' });
});

test('tokenInQuery fallback and market flag go in the URL; setMarket sends a subscribe frame', async () => {
  const t = setup({ tokenInQuery: true, market: true }); const s = await connect(t, { market: true });
  assert.equal(s.url, 'wss://x.test/api/live?market=1&token=' + 'T'.repeat(20)); assert.deepEqual(s.protocols, ['noar.v1']);
  t.client.setMarket(false); assert.deepEqual(s.sent.map((x) => JSON.parse(x)), [{ type: 'subscribe', market: false }]);
});

test('if the hub did not apply the market preference, the client re-sends it', async () => {
  const t = setup({ market: true }); const s = await connect(t, { market: false });
  assert.deepEqual(s.sent.map((x) => JSON.parse(x)), [{ type: 'subscribe', market: true }]);
});

test('durable events are delivered once, in order; repeats are dropped', async () => {
  const t = setup(); const s = await connect(t);
  s.serverSend(ev(11)); s.serverSend(ev(11)); s.serverSend(ev(12)); s.serverSend(ev(9));
  assert.deepEqual(t.log.events.map((e) => e.seq), [11, 12]); assert.equal(t.client.stats.duplicates, 2); assert.equal(t.client.getCursor()!.seq, 12);
});

test('a sequence gap is never delivered: the client reconnects from its last good seq', async () => {
  const t = setup(); const s = await connect(t); s.serverSend(ev(11)); s.serverSend(ev(13));
  assert.deepEqual(t.log.events.map((e) => e.seq), [11]); assert.deepEqual(t.log.gaps, [{ expected: 12, got: 13 }]); assert.equal((s.closedByClient as { code: number } | null)?.code, 4001);
  await t.sched.advance(600); const s2 = t.last(); assert.notEqual(s2, s); assert.match(s2.url, /since=11&instance=inst-aaaaaaaa/);
});

test('reconnect uses exponential backoff with jitter, capped, and resets only after a stable connection', async () => {
  const t = setup({ backoff: { baseMs: 500, maxMs: 4000, stableMs: 5000 } }); const s0 = await connect(t); void s0;
  const delays: number[] = [];
  for (let i = 0; i < 5; i++) {
    const before = t.socks.length; const s = t.last(); const t0 = t.sched.t; s.serverDrop();
    let waited = 0; while (t.socks.length === before && waited < 10_000) { await t.sched.advance(50); waited += 50; }
    delays.push(t.sched.t - t0);                                           // random()=1 -> ceiling of the equal-jitter window
    // the new socket fails before hello (server down): attempts keep growing
  }
  assert.deepEqual(delays, [500, 1000, 2000, 4000, 4000]);
  const s = t.last(); s.serverOpen(); s.serverSend(hello()); await flush(); await t.sched.advance(6000);           // stable for > 5 s
  const before = t.socks.length; const t1 = t.sched.t; s.serverDrop(); while (t.socks.length === before) await t.sched.advance(50);
  assert.equal(t.sched.t - t1, 500, 'backoff restarted from the base after a stable session');
});

test('equal jitter: delay is between half and the full ceiling, never zero', async () => {
  for (const r of [0, 0.5, 1]) {
    const t = setup({ random: () => r }); const s = await connect(t); const n = t.socks.length; const t0 = t.sched.t; s.serverDrop();
    while (t.socks.length === n) await t.sched.advance(10);
    assert.ok(t.sched.t - t0 >= 250 && t.sched.t - t0 <= 510, `r=${r} -> ${t.sched.t - t0}`);
  }
});

test('heartbeat: pings at the server-advised interval; a missing pong drops the socket and reconnects', async () => {
  const t = setup({ pongTimeoutMs: 10_000 }); const s = await connect(t, { pingMs: 20_000 });
  await t.sched.advance(20_000); assert.deepEqual(s.sent, ['ping']); s.serverSend('pong');
  await t.sched.advance(20_000); assert.deepEqual(s.sent, ['ping', 'ping']); assert.equal(s.closedByClient, null);
  await t.sched.advance(10_000); assert.equal((s.closedByClient as { code: number } | null)?.code, 4002, 'no pong within 10 s');
  assert.equal(t.client.getStatus(), 'reconnecting'); await t.sched.advance(600); assert.equal(t.socks.length, 2);
});

test('any server traffic counts as liveness (an event arriving instead of a pong keeps the socket)', async () => {
  const t = setup(); const s = await connect(t, { pingMs: 20_000 }); await t.sched.advance(20_000); s.serverSend(ev(11)); await t.sched.advance(10_000);
  assert.equal(s.closedByClient, null);
});

test('hello timeout: a socket that never says hello is dropped and retried', async () => {
  const t = setup({ helloTimeoutMs: 5000 }); t.client.start(); await flush(); const s = t.last(); s.serverOpen();
  await t.sched.advance(5000); assert.equal((s.closedByClient as { code: number } | null)?.code, 4000); await t.sched.advance(600); assert.equal(t.socks.length, 2);
});

test('resync_required moves the cursor to the hub head and tells the app to reload REST state', async () => {
  const t = setup({ cursor: { seq: 3, instance: 'old-instance' } }); t.client.start(); await flush(); const s = t.last();
  assert.match(s.url, /since=3&instance=old-instance/); s.serverOpen(); s.serverSend(hello({ seq: 50 })); s.serverSend({ kind: 'resync_required', reason: 'instance_changed', instance: 'inst-aaaaaaaa', seq: 50 }); await flush();
  assert.deepEqual(t.log.resync, [{ reason: 'instance_changed' }]); assert.deepEqual(t.client.getCursor(), { seq: 50, instance: 'inst-aaaaaaaa' });
  s.serverSend(ev(51)); assert.deepEqual(t.log.events.map((e) => e.seq), [51]);
  assert.deepEqual(t.log.ready[0], { firstSync: false, replayed: 0, instance: 'inst-aaaaaaaa' });
});

test('market ticks: latest-value only; stale mseq dropped, also across reconnects', async () => {
  const t = setup({ market: true }); const s = await connect(t, { market: true, latestMarket: tick(100) });
  s.serverSend(tick(101)); s.serverSend(tick(99)); s.serverSend(tick(101));
  assert.deepEqual(t.log.events.map((e) => e.mseq), [100, 101]); assert.equal(t.client.getCursor()!.seq, 10, 'ticks never move the durable cursor');
  s.serverDrop(); await t.sched.advance(600); const s2 = t.last(); s2.serverOpen(); s2.serverSend(hello({ market: true, latestMarket: tick(101) })); await flush();
  assert.deepEqual(t.log.events.map((e) => e.mseq), [100, 101], 'the replayed latest tick is not delivered twice');
});

test('an event before hello is a protocol error', async () => {
  const t = setup(); t.client.start(); await flush(); const s = t.last(); s.serverOpen(); s.serverSend(ev(1)); assert.equal((s.closedByClient as { code: number } | null)?.code, 4001); assert.equal(t.log.events.length, 0);
});

test('offline: closes at once, does not retry blindly, reconnects immediately when back online', async () => {
  const t = setup(); const s = await connect(t); t.client.notifyOnline(false);
  assert.equal(t.client.getStatus(), 'offline'); assert.ok(s.closedByClient); await t.sched.advance(120_000); assert.equal(t.socks.length, 1, 'no retry storm while offline');
  t.client.notifyOnline(true); await flush(); assert.equal(t.socks.length, 2); assert.match(t.last().url, /since=10/);
});

test('auth probe: after repeated handshake failures a 401 stops the retry loop; "unknown" keeps retrying', async () => {
  let verdict: 'ok' | 'unauthorized' | 'unknown' = 'unknown'; let probes = 0;
  const t = setup({ probeAuth: async () => { probes++; return verdict; }, probeAfterFailures: 3, helloTimeoutMs: 1e9 });
  t.client.start(); await flush();
  for (let i = 0; i < 3; i++) { t.last().serverDrop(); await t.sched.advance(40_000); }
  await t.sched.advance(40_000);                                           // the probe answered 'unknown': retrying continues
  assert.equal(probes, 1); assert.notEqual(t.client.getStatus(), 'unauthorized'); assert.equal(t.socks.length, 4);
  verdict = 'unauthorized'; for (let i = 0; i < 3; i++) { t.last().serverDrop(); await t.sched.advance(40_000); }
  assert.equal(t.client.getStatus(), 'unauthorized'); const m = t.socks.length; await t.sched.advance(300_000); assert.equal(t.socks.length, m, 'stopped retrying');
});

test('stop() ends everything: no reconnect, late messages from the old socket are ignored', async () => {
  const t = setup(); const s = await connect(t); t.client.stop(); assert.equal(t.client.getStatus(), 'stopped');
  s.serverSend(ev(11)); s.serverDrop(); await t.sched.advance(120_000); assert.equal(t.socks.length, 1); assert.equal(t.log.events.length, 0); assert.equal(t.sched.pending(), 0);
});

test('token provider failures are retried; reconnectNow skips backoff and replaces the socket', async () => {
  let fail = 2; const t = setup({ helloTimeoutMs: 1e9, getToken: async () => { if (fail-- > 0) throw new Error('no token yet'); return 'T'.repeat(20); } });
  t.client.start(); await flush(); await t.sched.advance(60_000); assert.equal(t.socks.length, 1, 'connected after the provider recovered');
  const s = t.last(); s.serverOpen(); s.serverSend(hello()); await flush(); t.client.reconnectNow(); await flush();
  assert.equal(t.socks.length, 2); assert.equal((s.closedByClient as { code: number } | null)?.code, 4003);
});

test('a throwing listener cannot break event delivery to the others', async () => {
  const t = setup(); t.client.on('event', () => { throw new Error('ui bug'); }); const orig = console.error; console.error = () => {};
  try { const s = await connect(t); s.serverSend(ev(11)); } finally { console.error = orig; }
  assert.deepEqual(t.log.events.map((e) => e.seq), [11]);
});
