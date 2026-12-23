import { test } from 'node:test';
import assert from 'node:assert/strict';
import { D1Shim } from './d1-shim.ts';
import { startHistory, stepHistory } from '../src/lib/history.ts';
import { bitstamp, parseBitstamp } from '../src/providers/bitstamp.ts';
import { binanceSpot } from '../src/providers/binance.ts';
import { ProviderManager } from '../src/providers/manager.ts';
import type { FeedEnv } from '../src/lib/feed-ingest.ts';

const WED = Date.UTC(2026, 11, 16, 14, 7, 30) / 1000;   // fixed test clock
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
  await assert.rejects(() => bitstamp().fetchCandles('DOGE', 'M5', 5, WED, (async () => ({ status: 200, json: async () => ({}) })) as never), /unsupported symbol/);
});

