import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runFeedIngest, type FeedEnv } from '../src/lib/feed-ingest.ts';
import { parseChart, rangeFor, windowQuery, YAHOO_ID } from '../src/providers/yahoo.ts';
import { parseKlines } from '../src/providers/binance.ts';
import { compareOffsets } from '../src/providers/manager.ts';
import { TF_SECONDS, type Timeframe } from '../src/types.ts';
import { D1Shim } from './d1-shim.ts';

// SYNTHETIC market: a deterministic price walk served in the shape of Yahoo's chart JSON and Binance's klines.
const NOW = Date.UTC(2026, 11, 21, 10, 7, 30) / 1000;            // Monday 10:07:30 UTC: the M5 bar 10:05 is forming, 10:00 just closed
const price = (ts: number) => 2000 + ((ts / 300) % 40) * 0.3;
const step = (tf: Timeframe) => TF_SECONDS[tf];
const bars = (tf: Timeframe, now: number, n = 60) => {
  const last = Math.floor(now / step(tf)) * step(tf);             // the forming bar's open time
  return Array.from({ length: n }, (_, i) => last - (n - 1 - i) * step(tf)).map((ts) => {
    const o = price(ts), c = price(ts + step(tf)); return { ts, o, c, h: Math.max(o, c) + 0.1, l: Math.min(o, c) - 0.1 };
  });
};
const yahooBody = (tf: Timeframe, now: number, tweak?: (b: ReturnType<typeof bars>) => ReturnType<typeof bars>) => {
  const b = (tweak ?? ((x) => x))(bars(tf, now));
  return { chart: { error: null, result: [{ timestamp: b.map((x) => x.ts), indicators: { quote: [{ open: b.map((x) => x.o + 1e-9), high: b.map((x) => x.h), low: b.map((x) => x.l), close: b.map((x) => x.c), volume: b.map(() => 0) }] } }] } };
};
interface World { now: number; yahoo: 'ok' | 429; binance: 'ok' | 451; basis: number; spikeTs?: number; yahooTweak?: (b: ReturnType<typeof bars>) => ReturnType<typeof bars> }
const fakeFetch = (w: World) => async (url: string) => {
  const tf = (u: string): Timeframe => /interval=(5m|5m)/.test(u) ? 'M5' : /interval=15m/.test(u) ? 'M15' : 'H1';
  if (url.includes('yahoo')) return w.yahoo === 429 ? { status: 429, json: async () => ({}) } : { status: 200, json: async () => yahooBody(tf(url), w.now, w.yahooTweak) };
  if (w.binance === 451) return { status: 451, json: async () => ({}) };
  return { status: 200, json: async () => bars(tf(url), w.now).map((b) => [b.ts * 1000, String(b.o + w.basis), String(b.h + w.basis), String(b.l + w.basis), String(b.c + w.basis + (b.ts === w.spikeTs ? 6 : 0)), '1']) };
};
function setup(over: Partial<World> = {}) {
  const w: World = { now: NOW, yahoo: 'ok', binance: 'ok', basis: 3, ...over };
  const db = new D1Shim(); const queued: unknown[] = []; const sent: Array<{ type: string; data: unknown }> = [];
  const env = { DB: db, DISCREPANCY_TOLERANCE: '2',
    ANALYSIS_QUEUE: { send: async (m: unknown) => { queued.push(m); } },
    LIVE_HUB: { idFromName: () => 'g', get: () => ({ fetch: async (_u: string, i: { body: string }) => { sent.push(JSON.parse(i.body)); return new Response('{}'); } }) } } as unknown as FeedEnv;
  const run = (now = w.now) => { w.now = now; return runFeedIngest(env, { fetch: fakeFetch(w) as never, sleep: async () => {}, now }, { symbols: ['XAUUSD'] }); };   // these tests are about the gold feed; BTC/EUR have their own tests (feed-binance.test.ts)
  return { w, db, queued, sent, run };
}

test('first run backfills CLOSED bars only (never the forming bar), queues the newest closed M5, records health and the price', async () => {
  const s = setup(); const r = await s.run();
  assert.ok(r.ok); assert.equal(r.queued, true);
  const open = Math.floor(NOW / 300) * 300;                         // forming M5 bar: 10:05
  assert.equal(s.db.count('candles', `tf='M5' AND ts=${open}`), 0, 'forming bar is not stored');
  assert.equal(s.db.count('candles', `tf='M5' AND ts=${open - 300}`), 1, '10:00 closed 150 s ago, past the 15 s grace');
  assert.equal(s.db.count('candles', `source != '${YAHOO_ID}'`), 0);
  assert.deepEqual(s.queued, [{ symbol: 'XAUUSD', tf: 'M5', candleTs: open - 300 }]);
  const h = s.db.raw.prepare('SELECT ok, detail FROM provider_health WHERE provider=\'feed\'').get() as { ok: number; detail: string };
  assert.equal(h.ok, 1); assert.equal(JSON.parse(h.detail).provider, 'yahoo');
  assert.ok(s.sent.some((e) => e.type === 'tick' && (e.data as { spread: unknown }).spread === null), 'price is published, spread is honestly null');
});

test('a bar is not trusted until 15 s after it closed, and a repeat run with nothing new queues nothing', async () => {
  const early = setup({ now: Math.floor(NOW / 300) * 300 + 5 });    // 10:05:05: bar 10:00 closed 5 s ago
  await early.run(); const justClosed = Math.floor(NOW / 300) * 300 - 300;
  assert.equal(early.db.count('candles', `tf='M5' AND ts=${justClosed}`), 0, 'closed 5 s ago: not trusted yet');
  assert.deepEqual(early.queued, [{ symbol: 'XAUUSD', tf: 'M5', candleTs: justClosed - 300 }], 'the previous bar is the newest trusted one');
  const s = setup(); await s.run(); const n = s.queued.length;
  const again = await s.run(NOW + 20); assert.equal(again.newM5, 0); assert.equal(s.queued.length, n, 'no duplicate analysis job');
  const next = await s.run(NOW + 300); assert.equal(next.newM5, 1); assert.equal(s.queued.length, n + 1);
});

test('cross-check: a steady basis between the feeds is ignored; a spike on a fresh bar suspends signals; a clean check resolves it', async () => {
  const s = setup(); const r = await s.run(); assert.equal(r.crossCheck, 'ok', 'basis +3 is not a discrepancy');
  assert.equal(s.db.count('feed_discrepancies'), 0);
  const t1 = NOW + 300; const spike = Math.floor(t1 / 300) * 300 - 300;
  s.w.spikeTs = spike; const bad = await s.run(t1); assert.equal(bad.crossCheck, 'discrepancy');
  assert.equal(s.db.count('feed_discrepancies', 'resolved=0'), 1);
  const row = s.db.raw.prepare('SELECT ts, other_source, diff FROM feed_discrepancies').get() as { ts: number; other_source: string; diff: number };
  assert.equal(row.ts, spike); assert.equal(row.other_source, 'binance'); assert.ok(Math.abs(row.diff + 6) < 0.01, 'primary minus other, basis removed');
  s.w.spikeTs = undefined; const ok = await s.run(NOW + 900); assert.equal(ok.crossCheck, 'ok');
  assert.equal(s.db.count('feed_discrepancies', 'resolved=0'), 0, 'resolved once the newest bars agree again');
});

test('Binance blocked (451) = cross-check unavailable, primary data still flows; Yahoo 429 = failure recorded, nothing stored or queued', async () => {
  const a = setup({ binance: 451 }); const ra = await a.run();
  assert.ok(ra.ok); assert.equal(ra.crossCheck, 'unavailable'); assert.equal(a.queued.length, 1);
  const b = setup({ yahoo: 429 }); const rb = await b.run();
  assert.ok(!rb.ok); assert.equal(b.db.count('candles'), 0); assert.equal(b.queued.length, 0);
  assert.equal((b.db.raw.prepare('SELECT ok FROM provider_health WHERE provider=\'feed\'').get() as { ok: number }).ok, 0, 'watchdog sees the provider failing');
  assert.ok(rb.errors.some((e) => e.includes('rate_limited')));
});

test('Yahoo parsing: float noise rounded to 2 dp, null padding and glitch candles dropped (never repaired), forming bar flagged open', () => {
  const t = Date.UTC(2026, 11, 21, 10) / 1000;
  const body = { chart: { error: null, result: [{ timestamp: [t - 600, t - 300, t, t + 300], indicators: { quote: [{
    open: [4012.300048828125, 4000, 4001, null], high: [4013.1, 3990, 4002, null], low: [4011.9, 3999, 4000, null], close: [4012.7, 4001, 4001.5, null], volume: [0, 0, 0, null] }] } }] } };
  const c = parseChart(body, 'XAUUSD', 'M5', t + 120, 100);
  assert.deepEqual(c.map((x) => x.ts), [t - 600, t], 'bar 2 has high < open (glitch), bar 4 is null padding');
  assert.equal(c[0].o, 4012.3); assert.equal(c[0].closed, true); assert.equal(c[1].closed, false);
  assert.throws(() => parseChart({ chart: { error: { code: 'Not Found', description: 'x' }, result: null } }, 'XAUUSD', 'M5', t, 10));
  assert.throws(() => parseChart({}, 'XAUUSD', 'M5', t, 10));
});

test('Binance parsing and Yahoo range choice', () => {
  const t = Date.UTC(2026, 11, 21, 10) / 1000;
  const k = parseKlines([[t * 1000, '4000', '4002', '3999', '4001', '5'], [(t + 300) * 1000, '4001', '4003', '4000', '4002', '5']], 'XAUUSD', 'M5', t + 400);
  assert.equal(k.length, 2); assert.equal(k[0].closed, true); assert.equal(k[1].closed, false);
  assert.throws(() => parseKlines([[(t + 7) * 1000, '1', '1', '1', '1', '1']], 'XAUUSD', 'M5', t));
  assert.equal(rangeFor('M5', 300), '5d'); assert.equal(rangeFor('M5', 1500), '1mo'); assert.equal(rangeFor('H1', 300), '1mo'); assert.equal(rangeFor('M15', 300), '5d');
  assert.equal(windowQuery('M5', 8, 10_000), 'period1=7000&period2=10300'); assert.equal(windowQuery('M5', 1500, 10_000), 'range=1mo');
  assert.equal(YAHOO_ID, 'yahoo', 'the SQL queries hard-code source=\'yahoo\'');
});

test('compareOffsets: too little overlap never counts as agreement; only the newest bars can raise a discrepancy', () => {
  const mk = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => ({ ts: i * 300, c: f(i) }));
  const a = mk(10, () => 2000);
  assert.equal(compareOffsets(a, mk(4, () => 1997), 1).medianOffset, null);
  assert.equal(compareOffsets(a, mk(10, () => 1997), 1).discrepancies.length, 0, 'constant basis');
  const old = compareOffsets(a, mk(10, (i) => (i === 2 ? 1990 : 1997)), 1); assert.equal(old.discrepancies.length, 0, 'an old spike is not a current discrepancy');
  const fresh = compareOffsets(a, mk(10, (i) => (i === 9 ? 1990 : 1997)), 1); assert.equal(fresh.discrepancies.length, 1); assert.equal(fresh.discrepancies[0].ts, 9 * 300);
});
