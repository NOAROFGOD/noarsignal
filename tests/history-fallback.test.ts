import './all-markets.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { D1Shim } from './d1-shim.ts';
import { getJob, startHistory, stepHistory } from '../src/lib/history.ts';
import { bitstamp, parseBitstamp } from '../src/providers/bitstamp.ts';
import { binanceSpot } from '../src/providers/binance.ts';
import { ProviderManager } from '../src/providers/manager.ts';
import { buildRules } from '../src/engine/config.ts';
import type { FeedEnv } from '../src/lib/feed-ingest.ts';

const WED = Date.UTC(2026, 11, 16, 14, 7, 30) / 1000;   // a Wednesday: gold is open
const mkEnv = (extra: Record<string, unknown> = {}) => ({ DB: new D1Shim(), ANALYSIS_QUEUE: { send: async () => {} }, LIVE_HUB: { idFromName: () => 'g', get: () => ({ fetch: async () => new Response('{}') }) }, ...extra }) as unknown as FeedEnv & Record<string, unknown>;
const bsRows = (start: number, end: number, now: number, base = 100000) => { const rows: unknown[] = []; for (let ts = start; ts <= end && ts + 300 <= now; ts += 300) { const o = base + (ts / 300) % 40; rows.push({ timestamp: String(ts), open: String(o), high: String(o + 5), low: String(o - 5), close: String(o + 2), volume: '1.2' }); } return rows; };
/** Binance is region-blocked (HTTP 451) on both hosts; Bitstamp answers. */
const blockedBinance = (calls: string[], now: number) => async (url: string) => {
  calls.push(url);
  if (url.includes('binance')) return { status: 451, json: async () => ({}) };
  const u = new URL(url); return { status: 200, json: async () => ({ data: { pair: 'BTC/USD', ohlc: bsRows(Number(u.searchParams.get('start')), Number(u.searchParams.get('end')), now) } }) };
};

test('BTC history: Binance 451 on every host falls back to Bitstamp, so the backtest data is not 0 bars', async () => {
  const env = mkEnv(); const calls: string[] = [];
  await startHistory(env as never, 'BTCUSD', 7, WED);
  const job = await stepHistory(env as never, 'BTCUSD', { fetch: blockedBinance(calls, WED) as never, now: WED });
  assert.equal(job!.error, null); assert.equal(job!.source, 'bitstamp'); assert.ok(job!.stored > 996, 'M5 plus M15/H1 stored'); assert.ok(job!.cursor > job!.from, 'the cursor advanced');
  assert.ok(calls.some((u) => u.includes('bitstamp.net/api/v2/ohlc/btcusd/') && u.includes('step=300') && u.includes('start=') && u.includes('end=')), 'window asked with both start and end');
  const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM candles WHERE symbol='BTCUSD' AND tf='M5' AND source='binance'").first<{ n: number }>();
  assert.ok(n!.n >= 996, 'stored under the symbol primary source label, where the engine and the backtest read');
});

test('BTC history: when Binance AND Bitstamp both fail the job records both reasons and keeps its cursor', async () => {
  const env = mkEnv(); await startHistory(env as never, 'BTCUSD', 7, WED);
  const job = await stepHistory(env as never, 'BTCUSD', { fetch: (async () => ({ status: 451, json: async () => ({}) })) as never, now: WED });
  assert.equal(job!.done, false); assert.match(job!.error!, /binance.*bitstamp/); assert.equal(job!.cursor, job!.from);
});

test('Bitstamp parser drops glitch rows and the live provider is a working fallback behind two blocked Binance hosts', async () => {
  const rows = [{ timestamp: '1800000000', open: '10', high: '12', low: '9', close: '11', volume: '1' }, { timestamp: '1800000300', open: '10', high: '9', low: '9', close: '11', volume: '1' }, { timestamp: '1800000333', open: '1', high: '2', low: '1', close: '1', volume: '1' }];
  assert.equal(parseBitstamp({ data: { ohlc: rows } }, 'BTCUSD', 'M5', 1900000000).length, 1, 'inconsistent OHLC and misaligned rows are dropped');
  assert.throws(() => parseBitstamp({}, 'BTCUSD', 'M5', 1), /missing ohlc/);
  const calls: string[] = [];
  const m = new ProviderManager([binanceSpot('binance-spot'), binanceSpot('binance-vision'), bitstamp()], blockedBinance(calls, WED) as never, async () => {});
  const out = await m.fetch('BTCUSD', 'M5', 50, WED);
  assert.equal(out.provider, 'bitstamp'); assert.equal(out.candles.length, 50); assert.ok(out.candles.every((c, i, a) => i === 0 || c.ts - a[i - 1].ts === 300));
  await assert.rejects(() => bitstamp().fetchCandles('XAUUSD', 'M5', 5, WED, (async () => ({ status: 200, json: async () => ({}) })) as never), /unsupported symbol/);
});

test('gold room rule: a strong opposing zone closer than TP1 blocks the entry (default), the old $2 rule is one variable away', () => {
  const r = (v: Record<string, string> = {}) => buildRules('XAUUSD', { SL_FIXED_DISTANCE: '10', TP_RR: '0.5,1', ...v }, 4000).risk as { minRoom: number; tp1Dist: number };
  assert.equal(r().tp1Dist, 5); assert.equal(r().minRoom, 5);
  assert.equal(r({ MIN_ROOM_TP1: '0.4' }).minRoom, 2); assert.equal(r({ MIN_ROOM_TP1: '0' }).minRoom, 0);
  assert.throws(() => r({ MIN_ROOM_TP1: '-1' }), /MIN_ROOM_TP1/);
});

test('backtest accepts the gold room override and stores it in the run rules', async () => {
  const { startBacktest } = await import('../src/backtest/run.ts');
  const env = mkEnv({ SL_FIXED_DISTANCE: '10', TP_RR: '0.5,1' }) as unknown as { DB: D1Shim } & Record<string, unknown>;
  for (let k = 0; k < 400; k++) { const ts = Math.floor(Date.UTC(2026, 11, 14, 0) / 1000) + k * 300; await env.DB.prepare("INSERT INTO candles(symbol,tf,ts,o,h,l,c,v,source,closed,received_at) VALUES('XAUUSD','M5',?,?,?,?,?,NULL,'binance',1,0)").bind(ts, 4000 + (k % 7), 4002 + (k % 7), 3998 + (k % 7), 4001 + (k % 7)).run(); }
  const r = await startBacktest(env as never, { symbol: 'XAUUSD', overrides: { minRoomTp1: 0.4 } }, WED); assert.equal(r.ok, true, JSON.stringify(r));
  const row = await env.DB.prepare('SELECT params_json AS p FROM backtest_runs ORDER BY created_at DESC LIMIT 1').first<{ p: string }>();
  assert.equal(JSON.parse(row!.p).rules.risk.minRoom, 2, 'override 0.4 x TP1 5.00 = 2.00');
  const bad = await startBacktest(env as never, { symbol: 'XAUUSD', overrides: { nonsense: 1 } }, WED); assert.equal(bad.ok, false);
});

/** Fake network: Binance klines for PAXGUSDT (24/7, so Saturday / Sunday bars exist and must be dropped by the store). Anything that is not Binance fails the test. */
const goldNet = (calls: string[], now: number, binanceStatus = 200) => async (url: string) => {
  calls.push(url); const u = new URL(url);
  if (!url.includes('binance')) throw new Error('gold must only be asked from Binance: ' + url);
  if (binanceStatus !== 200) return { status: binanceStatus, json: async () => ({}) };
  const rows: unknown[] = []; const lim = Number(u.searchParams.get('limit'));
  for (let t = Math.ceil(Number(u.searchParams.get('startTime')) / 1000 / 300) * 300; rows.length < lim && t + 300 <= now; t += 300) { const x = 4003 + ((t / 300) % 30) / 10; rows.push([t * 1000, String(x), String(x + 0.6), String(x - 0.6), String(x + 0.1), '5']); }
  return { status: 200, json: async () => rows };
};
const runGold = async (env: ReturnType<typeof mkEnv>, days: number, f: unknown) => {
  await startHistory(env as never, 'XAUUSD', days, WED);
  let job = await stepHistory(env as never, 'XAUUSD', { fetch: f as never, now: WED, pagesPerTick: 12 });
  for (let k = 0; k < 40 && !job!.done && !job!.error; k++) job = await stepHistory(env as never, 'XAUUSD', { fetch: f as never, now: WED, pagesPerTick: 12 });
  return job!;
};

test('gold history is PAXGUSDT only: 120 days from Binance, stored as the Binance series, no weekend bars, no Yahoo / Twelve Data request', async () => {
  const env = mkEnv(); const calls: string[] = [];
  const job = await runGold(env, 120, goldNet(calls, WED));
  assert.equal(job.error, null); assert.equal(job.done, true); assert.equal(job.source, 'binance');
  assert.ok(calls.length > 0 && calls.every((u) => u.includes('symbol=PAXGUSDT') && u.includes('interval=5m')), 'only PAXGUSDT klines were requested');
  assert.ok(!calls.some((u) => u.includes('yahoo') || u.includes('twelvedata') || u.includes('XAUUSDT')), 'no other gold source, never the perpetual');
  const r = await env.DB.prepare("SELECT MIN(ts) AS a, COUNT(*) AS n FROM candles WHERE symbol='XAUUSD' AND tf='M5' AND source='binance'").first<{ a: number; n: number }>();
  assert.ok(WED - r!.a > 100 * 86400, `history reaches back past 100 days (got ${Math.round((WED - r!.a) / 86400)})`); assert.ok(r!.n > 20000, `stored ${r!.n}`);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM candles WHERE symbol='XAUUSD' AND source!='binance'").first<{ n: number }>())!.n, 0);
  const wk = await env.DB.prepare("SELECT COUNT(*) AS n FROM candles WHERE symbol='XAUUSD' AND tf='M5' AND CAST(strftime('%w', ts, 'unixepoch') AS INTEGER)=6").first<{ n: number }>();
  assert.equal(wk!.n, 0, 'PAXG trades on Saturday, gold does not: those bars are never stored');
  assert.ok((await getJob(env as never, 'XAUUSD'))!.done);
});

test('gold history: Binance blocked (451) continues from Coinbase PAXG-USD; with Coinbase blocked too it is an honest error that keeps its cursor', async () => {
  const cb = (calls: string[], now: number) => async (url: string) => {
    calls.push(url); if (url.includes('binance')) return { status: 451, json: async () => ({}) };
    const u = new URL(url); const st = Date.parse(u.searchParams.get('start')!) / 1000, en = Date.parse(u.searchParams.get('end')!) / 1000; const rows: number[][] = [];
    for (let t = st; t < en && t + 300 <= now; t += 300) { const x = 4000 + ((t / 300) % 30) / 10; rows.push([t, x - 0.6, x + 0.6, x, x + 0.1, 1]); }
    return { status: 200, json: async () => rows.reverse() };
  };
  const env = mkEnv(); const calls: string[] = [];
  const job = await runGold(env, 30, cb(calls, WED));
  assert.equal(job.error, null); assert.equal(job.done, true); assert.equal(job.source, 'coinbase'); assert.ok(job.stored > 2000, `stored ${job.stored}`);
  assert.ok(calls.filter((u) => !u.includes('binance')).every((u) => u.includes('products/PAXG-USD/candles') && u.includes('granularity=300')), 'only Coinbase PAXG-USD after Binance');
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM candles WHERE symbol='XAUUSD' AND source!='binance'").first<{ n: number }>())!.n, 0);
  const env2 = mkEnv(); const job2 = await runGold(env2, 120, async () => ({ status: 451, json: async () => ({}) }));
  assert.equal(job2.done, false); assert.match(job2.error!, /PAXGUSDT|451/); assert.equal(job2.stored, 0); assert.equal(job2.cursor, job2.from);
});
