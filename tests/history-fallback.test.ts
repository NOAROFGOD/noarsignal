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

test('gold history without TWELVEDATA_API_KEY loads from Yahoo by time window (weekday data, weekend bars never stored)', async () => {
  const env = mkEnv(); const urls: string[] = [];
  const f = async (url: string) => {
    urls.push(url); const u = new URL(url); const p1 = Number(u.searchParams.get('period1')), p2 = Number(u.searchParams.get('period2'));
    const ts: number[] = [], o: number[] = [], h: number[] = [], l: number[] = [], c: number[] = [], v: number[] = [];
    for (let t = Math.ceil(p1 / 300) * 300; t < p2 && t + 300 <= WED; t += 300) { const d = new Date(t * 1000), dow = d.getUTCDay(); if (dow === 6 || (dow === 5 && d.getUTCHours() >= 22) || (dow === 0 && d.getUTCHours() < 22)) continue; const x = 4000 + ((t / 300) % 30) / 10; ts.push(t); o.push(x); h.push(x + 0.6); l.push(x - 0.6); c.push(x + 0.2); v.push(0); }
    return { status: 200, json: async () => ({ chart: { result: [{ timestamp: ts, indicators: { quote: [{ open: o, high: h, low: l, close: c, volume: v }] } }], error: null } }) };
  };
  const st = await startHistory(env as never, 'XAUUSD', 30, WED); assert.equal(st.ok, true);
  let job = await stepHistory(env as never, 'XAUUSD', { fetch: f as never, now: WED, pagesPerTick: 6 });
  for (let k = 0; k < 6 && !job!.done; k++) job = await stepHistory(env as never, 'XAUUSD', { fetch: f as never, now: WED, pagesPerTick: 6 });
  assert.equal(job!.error, null); assert.equal(job!.source, 'yahoo'); assert.ok(job!.stored > 2000, `stored ${job!.stored}`);
  assert.ok(urls.every((u) => u.includes('period1=') && u.includes('period2=')));
  const wk = await env.DB.prepare("SELECT COUNT(*) AS n FROM candles WHERE symbol='XAUUSD' AND tf='M5' AND source='yahoo' AND CAST(strftime('%w', ts, 'unixepoch') AS INTEGER)=6").first<{ n: number }>();
  assert.equal(wk!.n, 0, 'no Saturday bars');
  assert.ok((await getJob(env as never, 'XAUUSD'))!.done);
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
  for (let k = 0; k < 400; k++) { const ts = Math.floor(Date.UTC(2026, 11, 14, 0) / 1000) + k * 300; await env.DB.prepare("INSERT INTO candles(symbol,tf,ts,o,h,l,c,v,source,closed,received_at) VALUES('XAUUSD','M5',?,?,?,?,?,NULL,'yahoo',1,0)").bind(ts, 4000 + (k % 7), 4002 + (k % 7), 3998 + (k % 7), 4001 + (k % 7)).run(); }
  const r = await startBacktest(env as never, { symbol: 'XAUUSD', overrides: { minRoomTp1: 0.4 } }, WED); assert.equal(r.ok, true, JSON.stringify(r));
  const row = await env.DB.prepare('SELECT params_json AS p FROM backtest_runs ORDER BY created_at DESC LIMIT 1').first<{ p: string }>();
  assert.equal(JSON.parse(row!.p).rules.risk.minRoom, 2, 'override 0.4 x TP1 5.00 = 2.00');
  const bad = await startBacktest(env as never, { symbol: 'XAUUSD', overrides: { nonsense: 1 } }, WED); assert.equal(bad.ok, false);
});
