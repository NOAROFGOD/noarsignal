import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCursor, extractLiveToken, originAllowed } from '../src/realtime/protocol.ts';
import { notificationFor, shouldNotify, DEFAULT_PREFS, NOTIFY_KINDS } from '../src/realtime/notify.ts';
import { broadcast, publishSignalUpdate } from '../src/lib/broadcast.ts';
import { evaluateFeed, runFeedWatch } from '../src/lib/feed-watch.ts';
import { D1Shim } from './d1-shim.ts';
import type { Env, SignalState } from '../src/types.ts';
import type { WireEvent } from '../src/realtime/protocol.ts';

const U = (q = '') => new URL('https://x.test/api/live' + q);

test('cursor parsing: valid, absent, and malformed values are never trusted', () => {
  assert.deepEqual(parseCursor(U()), { since: null, instance: null, market: false, invalid: false });
  assert.deepEqual(parseCursor(U('?since=42&instance=abcd1234-ef&market=1')), { since: 42, instance: 'abcd1234-ef', market: true, invalid: false });
  for (const bad of ['?since=-1', '?since=1.5', '?since=abc', '?since=1e9', '?since=' + '9'.repeat(16), '?since=1&instance=a b', '?since=1&instance=' + 'x'.repeat(65), '?since=1&instance=short'])
    assert.equal(parseCursor(U(bad)).invalid, true, bad);
});

test('WS token: subprotocol is preferred and echoes only noar.v1; the query param is a fallback; short or absent tokens are refused', () => {
  const T = 'k'.repeat(24);
  assert.deepEqual(extractLiveToken(`noar.v1, bearer.${T}`, U()), { token: T, via: 'subprotocol', echoProtocol: 'noar.v1' });
  assert.deepEqual(extractLiveToken(`noar.v1, bearer.${T}`, U('?token=' + 'q'.repeat(24))).via, 'subprotocol');
  assert.deepEqual(extractLiveToken(null, U('?token=' + T)), { token: T, via: 'query', echoProtocol: null });
  assert.equal(extractLiveToken(`bearer.${T}`, U()).token, null, 'a bearer subprotocol without noar.v1 cannot be echoed, so it is not accepted');
  assert.equal(extractLiveToken('noar.v1, bearer.short', U()).token, null); assert.equal(extractLiveToken(null, U()).token, null);
  assert.equal(extractLiveToken('noar.v1', U('?token=' + T)).echoProtocol, 'noar.v1');
});

test('Origin allowlist (CORS does not protect WebSockets): browsers must match, non-browser clients rely on the token', () => {
  const allow = 'https://a.example, https://b.example';
  assert.ok(originAllowed('https://b.example', allow)); assert.ok(!originAllowed('https://evil.example', allow)); assert.ok(!originAllowed('https://a.example.evil.com', allow));
  assert.ok(originAllowed(null, allow)); assert.ok(!originAllowed('https://a.example', ''));
});

function hubEnv(status = 200, throws = false) {
  const sent: Array<Record<string, unknown>> = [];
  return { sent, env: { LIVE_HUB: { idFromName: () => 'g', get: () => ({ fetch: async (u: string, init: { body: string }) => { if (throws) throw new Error('hub down'); sent.push({ u, ...JSON.parse(init.body) }); return new Response('{}', { status }); } }) } } as unknown as Env };
}

test('broadcast() reports success, but never throws when the hub is down or rejects', async () => {
  const ok = hubEnv(); assert.equal(await broadcast(ok.env, { channel: 'signal', type: 'x', data: 1 }), true); assert.equal(ok.sent[0].u, 'https://hub/broadcast');
  const orig = console.error; console.error = () => {};
  try { assert.equal(await broadcast(hubEnv(0, true).env, { channel: 'signal', type: 'x', data: 1 }), false); assert.equal(await broadcast(hubEnv(422).env, { channel: 'signal', type: 'x', data: 1 }), false); } finally { console.error = orig; }
});

test('publishSignalUpdate: only legal transitions, one dedupe key per (signal, state)', async () => {
  const h = hubEnv(); const base = { signalId: 'XAUUSD:abc', symbol: 'XAUUSD', price: 2000.5, ts: 1 };
  assert.equal(await publishSignalUpdate(h.env, { ...base, from: 'CONFIRMED', to: 'ACTIVE' }), true);
  assert.equal(await publishSignalUpdate(h.env, { ...base, from: 'ACTIVE', to: 'TP1_HIT' }), true);
  const orig = console.error; console.error = () => {};
  try { assert.equal(await publishSignalUpdate(h.env, { ...base, from: 'SL_HIT', to: 'ACTIVE' }), false); assert.equal(await publishSignalUpdate(h.env, { ...base, from: 'CONFIRMED', to: 'TP2_HIT' }), false); } finally { console.error = orig; }
  assert.equal(h.sent.length, 2); assert.deepEqual(h.sent.map((e) => e.dedupeKey), ['signal_update:XAUUSD:abc:ACTIVE', 'signal_update:XAUUSD:abc:TP1_HIT']); assert.ok(h.sent.every((e) => e.channel === 'signal' && e.type === 'signal_update'));
});

const wire = (channel: string, type: string, data: unknown): WireEvent => ({ kind: 'event', channel, type, seq: 1, ts: 0, data } as WireEvent);
test('notification mapping covers every kind in requirement 25 and nothing the platform did not emit', () => {
  const upd = (to: SignalState) => notificationFor(wire('signal', 'signal_update', { signalId: 's1', symbol: 'XAUUSD', from: 'ACTIVE', to, price: 2010.5, ts: 1 }));
  const got = [
    notificationFor(wire('signal', 'signal_confirmed', { id: 's1', symbol: 'XAUUSD', direction: 'BUY', tf: 'M5', entryPrice: 2000, zoneId: 'z' }))?.kind,
    upd('ACTIVE')?.kind, upd('TP1_HIT')?.kind, upd('TP2_HIT')?.kind, upd('TP3_HIT')?.kind, upd('SL_HIT')?.kind, upd('INVALIDATED')?.kind,
    notificationFor(wire('system', 'feed_status', { source: 'feed', status: 'DISCONNECTED', lastHeartbeat: 1, ageSeconds: 200, reason: 'r' }))?.kind,
    notificationFor(wire('system', 'ai_status', { status: 'FAILED', symbol: 'XAUUSD', candleTs: 1, tf: 'M5', reason: 'r' }))?.kind,
  ];
  assert.deepEqual(got, [...NOTIFY_KINDS]);
  assert.equal(upd('SL_HIT')!.level, 'error'); assert.equal(upd('TP2_HIT')!.level, 'success');
  assert.equal(upd('EXPIRED'), null, 'EXPIRED is not a listed notification');
  assert.equal(notificationFor(wire('system', 'feed_status', { source: 'feed', status: 'OK', lastHeartbeat: 1, ageSeconds: 1, reason: 'ok' })), null, 'recovery is not an alarm');
  assert.equal(notificationFor(wire('market', 'tick', { bid: 1 })), null); assert.equal(notificationFor(wire('signal', 'mystery', {})), null); assert.equal(notificationFor(wire('signal', 'signal_update', null)), null);
  const n = upd('SL_HIT'); assert.ok(shouldNotify(n, DEFAULT_PREFS)); assert.ok(!shouldNotify(n, { sl_hit: false })); assert.ok(!shouldNotify(null, DEFAULT_PREFS));
});

test('feed verdicts: never reported, silent, terminal offline, healthy', () => {
  assert.equal(evaluateFeed(null, 1000, 100).status, 'DISCONNECTED');
  assert.equal(evaluateFeed({ ts: 800, ok: 1 }, 1000, 100).status, 'DISCONNECTED'); assert.equal(evaluateFeed({ ts: 900, ok: 1 }, 1000, 100).status, 'OK', 'exactly at the limit is still healthy');
  assert.equal(evaluateFeed({ ts: 990, ok: 0 }, 1000, 100).status, 'TERMINAL_DOWN'); assert.equal(evaluateFeed({ ts: 990, ok: 1 }, 1000, 100).ageSeconds, 10);
});

test('feed watchdog: announces transitions only, is silent on first OK, persists state, and applies retention', async () => {
  const db = new D1Shim(); const h = hubEnv(); const env = { DB: db, LIVE_HUB: h.env.LIVE_HUB, FEED_MAX_AGE_SECONDS: '100' } as unknown as Env & { FEED_MAX_AGE_SECONDS: string };
  const beat = (ts: number, ok = 1) => db.raw.prepare('INSERT OR REPLACE INTO provider_health(provider,ts,ok) VALUES(\'feed\',?,?)').run(ts, ok);
  const T = 1_800_000_030;                                                  // not on an hour boundary
  beat(T - 10); assert.equal((await runFeedWatch(env, T)).status, 'OK'); assert.equal(h.sent.length, 0, 'first OK is not announced');
  await runFeedWatch(env, T + 30); assert.equal(h.sent.length, 0);
  assert.equal((await runFeedWatch(env, T + 200)).status, 'DISCONNECTED'); assert.equal(h.sent.length, 1);
  await runFeedWatch(env, T + 260); await runFeedWatch(env, T + 320); assert.equal(h.sent.length, 1, 'no repeat while the outage persists');
  assert.deepEqual([h.sent[0].channel, h.sent[0].type, (h.sent[0].data as { status: string }).status], ['system', 'feed_status', 'DISCONNECTED']);
  beat(T + 330); assert.equal((await runFeedWatch(env, T + 335)).status, 'OK'); assert.equal(h.sent.length, 2); assert.equal((h.sent[1].data as { status: string }).status, 'OK');
  beat(T + 340, 0); await runFeedWatch(env, T + 345); assert.equal((h.sent[2].data as { status: string }).status, 'TERMINAL_DOWN'); assert.equal(h.sent.length, 3);
  assert.equal(new Set(h.sent.map((e) => e.dedupeKey)).size, 3, 'each transition has its own dedupe key');
  const never = new D1Shim(); const h2 = hubEnv(); await runFeedWatch({ DB: never, LIVE_HUB: h2.env.LIVE_HUB } as unknown as Env, T);
  assert.equal(h2.sent.length, 1, 'a sender that never reported is announced'); assert.equal((h2.sent[0].data as { status: string }).status, 'DISCONNECTED');
  const hour = 1_800_000_000 - (1_800_000_000 % 3600) + 3600; beat(hour - 8 * 86400); beat(hour - 60);
  await runFeedWatch(env, hour); assert.equal(db.count('provider_health', `ts < ${hour - 7 * 86400}`), 0, 'rows older than 7 days are pruned on the hour'); assert.ok(db.count('provider_health') >= 1);
});
