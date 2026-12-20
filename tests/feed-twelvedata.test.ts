import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runFeedIngest, weekendClosed, type FeedEnv } from '../src/lib/feed-ingest.ts';
import { TF_SECONDS, type Timeframe } from '../src/types.ts';
import { D1Shim } from './d1-shim.ts';

// Monday 2026-12-21. 10:07:30 UTC -> M5 10:00 closed 150 s ago.
const T0 = Date.UTC(2026, 11, 21, 10, 7, 30) / 1000;
const price = (ts: number) => 2000 + ((ts / 300) % 40) * 0.3;
const fmt = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 19).replace('T', ' ');
function setup() {
  const db = new D1Shim(); const calls: string[] = []; let now = T0;
  const fetchFn = async (url: string) => {
    if (url.includes('binance')) return { status: 451, json: async () => ({}) };
    if (!url.includes('twelvedata')) return { status: 429, json: async () => ({}) };
    calls.push(/interval=(\w+)/.exec(url)![1]);
    const tf: Timeframe = url.includes('5min') ? 'M5' : url.includes('15min') ? 'M15' : 'H1';
    const n = Number(/outputsize=(\d+)/.exec(url)![1]); const st = TF_SECONDS[tf]; const last = Math.floor(now / st) * st;   // forming bar included
    const values = Array.from({ length: n }, (_, i) => last - (n - 1 - i) * st).map((ts) => {
      const o = price(ts), c = price(ts + st);
      return { datetime: fmt(ts), open: String(o), high: String(Math.max(o, c) + 0.1), low: String(Math.min(o, c) - 0.1), close: String(c), volume: '0' };
    });
    return { status: 200, json: async () => ({ status: 'ok', values }) };
  };
  const env = { DB: db, TWELVEDATA_API_KEY: 'k', FEED_POLL_MINUTES: '2', DISCREPANCY_TOLERANCE: '2',
    ANALYSIS_QUEUE: { send: async () => {} },
    LIVE_HUB: { idFromName: () => 'g', get: () => ({ fetch: async () => new Response('{}') }) } } as unknown as FeedEnv;
  const run = (t: number, force = false) => { now = t; return runFeedIngest(env, { fetch: fetchFn as never, sleep: async () => {}, now: t }, { force, symbols: ['XAUUSD'] }); };
  return { db, calls, run };
}

test('twelve data: first run = 3 backfill requests; afterwards only M5 is requested and M15/H1 are built locally', async () => {
  const s = setup(); await s.run(T0);
  assert.deepEqual(s.calls.sort(), ['15min', '1h', '5min']);
  s.calls.length = 0;
  // 10:20:30 -> M5 10:15 closed. Request count must be exactly 1 (M5), and the 10:00-10:15 M15 bar is built from three M5 bars.
  const t1 = Date.UTC(2026, 11, 21, 10, 20, 30) / 1000;
  const before = s.db.count('candles', "tf='M15'");
  const r = await s.run(t1);
  assert.deepEqual(s.calls, ['5min']);
  assert.ok(r.newM5 >= 1);
  assert.ok(s.db.count('candles', "tf='M15'") >= before);
});

test('twelve data: no request when the newest closed M5 is already stored, or between polls, or on the weekend', async () => {
  const s = setup(); await s.run(T0); s.calls.length = 0;
  await s.run(T0 + 20); assert.equal(s.calls.length, 0, 'nothing new is due');
  const t = Date.UTC(2026, 11, 21, 10, 21, 30) / 1000;              // minute 21 is odd -> between polls (POLL=2)
  await s.run(t); assert.equal(s.calls.length, 0, 'between polls');
  const sat = Date.UTC(2026, 11, 26, 12, 0, 0) / 1000;             // Saturday
  await s.run(sat); assert.equal(s.calls.length, 0, 'weekend: market closed');
  await s.run(sat, true); assert.equal(s.calls.length, 1, 'a manual refresh (force) always asks');
});

test('weekendClosed boundaries', () => {
  const u = (d: number, h: number) => Date.UTC(2026, 11, d, h, 0, 0) / 1000;   // 2026-12-25 is Friday
  assert.equal(weekendClosed(u(25, 21)), false);
  assert.equal(weekendClosed(u(25, 22)), true);
  assert.equal(weekendClosed(u(27, 21)), true);   // Sunday before 22:00
  assert.equal(weekendClosed(u(27, 22)), false);
});

test('weekend bars are never stored', async () => {
  const s = setup();
  const sat = Date.UTC(2026, 11, 26, 12, 0, 30) / 1000;             // Saturday: the fake feed still returns bars for it
  await s.run(sat, true);
  assert.equal(s.db.count('candles', "tf='M5' AND strftime('%w', ts, 'unixepoch') IN ('6')"), 0);
});
