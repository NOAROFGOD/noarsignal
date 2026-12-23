import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runFeedIngest, type FeedEnv } from '../src/lib/feed-ingest.ts';
import { parseChart, rangeFor, windowQuery, YAHOO_ID } from '../src/providers/yahoo.ts';
import { parseKlines } from '../src/providers/binance.ts';
import { TF_SECONDS, type Timeframe } from '../src/types.ts';
import { D1Shim } from './d1-shim.ts';

// SYNTHETIC market: a deterministic price walk served in the shape of Binance's klines (BTCUSDT).
const NOW = Date.UTC(2026, 11, 21, 10, 7, 30) / 1000;            // Monday 10:07:30 UTC: the M5 bar 10:05 is forming, 10:00 just closed
const price = (ts: number) => 60000 + ((ts / 300) % 40) * 0.3;
const step = (tf: Timeframe) => TF_SECONDS[tf];
const bars = (tf: Timeframe, now: number, n = 60) => {
  const last = Math.floor(now / step(tf)) * step(tf);             // the forming bar's open time
  return Array.from({ length: n }, (_, i) => last - (n - 1 - i) * step(tf)).map((ts) => {
    const o = price(ts), c = price(ts + step(tf)); return { ts, o, c, h: Math.max(o, c) + 0.1, l: Math.min(o, c) - 0.1 };
  });
};
interface World { now: number; binance: 'ok' | 451 | 429 }
const fakeFetch = (w: World, urls: string[] = []) => async (url: string) => {
  urls.push(url);
  const tf = (u: string): Timeframe => /interval=5m/.test(u) ? 'M5' : /interval=15m/.test(u) ? 'M15' : 'H1';
  if (!url.includes('binance')) return { status: 451, json: async () => ({}) };
  if (w.binance !== 'ok') return { status: w.binance, json: async () => ({}) };
  return { status: 200, json: async () => bars(tf(url), w.now).map((b) => [b.ts * 1000, String(b.o), String(b.h), String(b.l), String(b.c), '1']) };
};
function setup(over: Partial<World> = {}) {
  const w: World = { now: NOW, binance: 'ok', ...over }; const urls: string[] = [];
  const db = new D1Shim(); const queued: unknown[] = []; const sent: Array<{ type: string; data: unknown }> = [];
  const env = { DB: db,
    ANALYSIS_QUEUE: { send: async (m: unknown) => { queued.push(m); } },
    LIVE_HUB: { idFromName: () => 'g', get: () => ({ fetch: async (_u: string, i: { body: string }) => { sent.push(JSON.parse(i.body)); return new Response('{}'); } }) } } as unknown as FeedEnv;
  const run = (now = w.now) => { w.now = now; return runFeedIngest(env, { fetch: fakeFetch(w, urls) as never, sleep: async () => {}, now }, { symbols: ['BTCUSD'] }); };
  return { w, db, queued, sent, urls, run };
}

test('first run backfills CLOSED bars only (never the forming bar), queues the newest closed M5, records health', async () => {
  const s = setup(); const r = await s.run();
  assert.ok(r.ok); assert.equal(r.queued, true);
  const open = Math.floor(NOW / 300) * 300;                         // forming M5 bar: 10:05
  assert.equal(s.db.count('candles', `tf='M5' AND ts=${open}`), 0, 'forming bar is not stored');
  assert.equal(s.db.count('candles', `tf='M5' AND ts=${open - 300}`), 1, '10:00 closed 150 s ago');
  assert.equal(s.db.count('candles', "symbol='BTCUSD' AND source != 'binance'"), 0, 'candles are stored as the Binance series');
  assert.ok(s.urls.length > 0 && s.urls.every((u) => u.includes('symbol=BTCUSDT') && u.includes('/api/v3/klines')), 'only BTCUSDT is asked, from Binance, nothing else');
  assert.deepEqual(s.queued, [{ symbol: 'BTCUSD', tf: 'M5', candleTs: open - 300 }]);
  const h = s.db.raw.prepare('SELECT ok, detail FROM provider_health WHERE provider=\'feed\'').get() as { ok: number; detail: string };
  assert.equal(h.ok, 1); assert.equal(JSON.parse(h.detail).provider, 'binance');
});

test('a bar is trusted 1 s after it closed (Binance closes are final), and a repeat run with nothing new queues nothing', async () => {
  const open = Math.floor(NOW / 300) * 300;
  const early = setup({ now: open });                                // 10:05:00 exactly: bar 10:00 closes this very second
  await early.run();
  assert.equal(early.db.count('candles', `tf='M5' AND ts=${open - 300}`), 0, 'closing this second: not trusted yet');
  assert.deepEqual(early.queued, [{ symbol: 'BTCUSD', tf: 'M5', candleTs: open - 600 }], 'the previous bar is the newest trusted one');
  const s = setup(); await s.run(); const n = s.queued.length; const calls = s.urls.length;
  const again = await s.run(NOW + 20); assert.equal(again.newM5, 0); assert.equal(s.queued.length, n, 'no duplicate analysis job'); assert.equal(s.urls.length, calls, 'database current: zero requests');
  const next = await s.run(NOW + 300); assert.equal(next.newM5, 1); assert.equal(s.queued.length, n + 1);
});

test('Yahoo parsing: float noise rounded to 2 dp, null padding and glitch candles dropped (never repaired), forming bar flagged open', () => {
  const t = Date.UTC(2026, 11, 21, 10) / 1000;
  const body = { chart: { error: null, result: [{ timestamp: [t - 600, t - 300, t, t + 300], indicators: { quote: [{
    open: [4012.300048828125, 4000, 4001, null], high: [4013.1, 3990, 4002, null], low: [4011.9, 3999, 4000, null], close: [4012.7, 4001, 4001.5, null], volume: [0, 0, 0, null] }] } }] } };
  const c = parseChart(body, 'BTCUSD', 'M5', t + 120, 100);
  assert.deepEqual(c.map((x) => x.ts), [t - 600, t], 'bar 2 has high < open (glitch), bar 4 is null padding');
  assert.equal(c[0].o, 4012.3); assert.equal(c[0].closed, true); assert.equal(c[1].closed, false);
  assert.throws(() => parseChart({ chart: { error: { code: 'Not Found', description: 'x' }, result: null } }, 'BTCUSD', 'M5', t, 10));
  assert.throws(() => parseChart({}, 'BTCUSD', 'M5', t, 10));
});

test('Binance parsing and Yahoo range choice', () => {
  const t = Date.UTC(2026, 11, 21, 10) / 1000;
  const k = parseKlines([[t * 1000, '4000', '4002', '3999', '4001', '5'], [(t + 300) * 1000, '4001', '4003', '4000', '4002', '5']], 'BTCUSD', 'M5', t + 400);
  assert.equal(k.length, 2); assert.equal(k[0].closed, true); assert.equal(k[1].closed, false);
  assert.throws(() => parseKlines([[(t + 7) * 1000, '1', '1', '1', '1', '1']], 'BTCUSD', 'M5', t));
  assert.equal(rangeFor('M5', 300), '5d'); assert.equal(rangeFor('M5', 1500), '1mo'); assert.equal(rangeFor('H1', 300), '1mo'); assert.equal(rangeFor('M15', 300), '5d');
  assert.equal(windowQuery('M5', 8, 10_000), 'period1=7000&period2=10300'); assert.equal(windowQuery('M5', 1500, 10_000), 'range=1mo');
  assert.equal(YAHOO_ID, 'yahoo', 'the SQL queries hard-code source=\'yahoo\'');
});
