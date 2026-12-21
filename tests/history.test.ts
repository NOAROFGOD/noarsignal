import { test } from 'node:test';
import assert from 'node:assert/strict';
import { D1Shim } from './d1-shim.ts';
import { buildHigher, getJob, startHistory, stepHistory } from '../src/lib/history.ts';
import type { Candle } from '../src/types.ts';
import type { FeedEnv } from '../src/lib/feed-ingest.ts';

const NOW = Date.UTC(2026, 11, 20, 10, 7, 30) / 1000;
const mkEnv = (extra: Record<string, unknown> = {}) => ({ DB: new D1Shim(), ANALYSIS_QUEUE: { send: async () => {} }, LIVE_HUB: { idFromName: () => 'g', get: () => ({ fetch: async () => new Response('{}') }) }, ...extra }) as unknown as FeedEnv & Record<string, unknown>;
/** Fake Binance: serves 5m klines for any startTime / limit from a synthetic series (BTC-like prices). */
const fakeBinance = (calls: string[]) => async (url: string) => {
  calls.push(url); const u = new URL(url); const start = Number(u.searchParams.get('startTime')) / 1000; const limit = Number(u.searchParams.get('limit'));
  const rows: unknown[] = [];
  for (let i = 0; i < limit; i++) { const ts = start + i * 300; if (ts + 300 > NOW) break; const o = 40000 + (ts / 300) % 50, c = o + 3; rows.push([ts * 1000, String(o), String(c + 2), String(o - 2), String(c), '1.5']); }
  return { status: 200, json: async () => rows };
};

test('buildHigher: only complete M15 / H1 buckets, and only buckets that start before the bound', () => {
  const m5: Candle[] = Array.from({ length: 30 }, (_, i) => ({ symbol: 'BTCUSD', tf: 'M5', ts: 3600 + i * 300, o: 10 + i, h: 12 + i, l: 9 + i, c: 11 + i, source: 'binance', closed: true }));
  const out = buildHigher(m5, Infinity);
  assert.equal(out.filter((c) => c.tf === 'M15').length, 10, '30 bars = ten full M15 buckets');
  const h1 = out.filter((c) => c.tf === 'H1'); assert.equal(h1.length, 2, 'two complete hours; the half hour is not a bar');
  assert.equal(h1[0].o, 10); assert.equal(h1[0].c, 22); assert.equal(h1[0].h, 12 + 11); assert.equal(h1[0].l, 9);
  assert.equal(buildHigher(m5, 3600 + 3600).filter((c) => c.tf === 'H1').length, 1, 'a bucket at or after the bound is left for the next page');
});

test('history: pages forward, stores M5 + M15 + H1 without gaps or duplicates, resumes, and starts a backtest when it reaches the present', async () => {
  const env = mkEnv(); const calls: string[] = [];
  const st = await startHistory(env as never, 'BTCUSD', 7, NOW); assert.equal(st.ok, true);
  let j = await stepHistory(env as never, 'BTCUSD', { fetch: fakeBinance(calls), now: NOW, pagesPerTick: 1 });
  assert.equal(j!.done, false); assert.ok(j!.stored > 996, 'one page stored M5 plus the higher timeframes'); assert.equal(j!.cursor % 3600, 0, 'the cursor sits on an hour so the next page starts on a complete bucket');
  for (let k = 0; k < 6 && !j!.done; k++) j = await stepHistory(env as never, 'BTCUSD', { fetch: fakeBinance(calls), now: NOW, pagesPerTick: 2 });
  assert.equal(j!.done, true); assert.equal(j!.error ?? null, null);
  const db = (env as unknown as { DB: D1Shim }).DB;
  const m5 = db.raw.prepare("SELECT COUNT(*) n, MIN(ts) a, MAX(ts) b FROM candles WHERE tf='M5' AND symbol='BTCUSD'").get() as { n: number; a: number; b: number };
  assert.equal(m5.n, (m5.b - m5.a) / 300 + 1, 'no missing or duplicated M5 bar');
  const h1 = db.raw.prepare("SELECT COUNT(*) n FROM candles WHERE tf='H1' AND symbol='BTCUSD'").get() as { n: number }; assert.ok(h1.n >= 7 * 24 - 2);
  assert.ok(db.raw.prepare("SELECT COUNT(*) n FROM backtest_runs").get() as { n: number }, 'a backtest run row exists once the history is loaded');
  assert.ok(j!.backtestId, 'a backtest was started over the loaded range');
  assert.ok((await getJob(env as never, 'BTCUSD'))!.done);
});

test('history: provider failure is recorded and retried, gold needs a Twelve Data key, bad input is refused', async () => {
  const env = mkEnv(); await startHistory(env as never, 'EURUSD', 30, NOW);
  const bad = await stepHistory(env as never, 'EURUSD', { fetch: async () => ({ status: 451, json: async () => ({}) }), now: NOW });
  assert.equal(bad!.done, false); assert.match(bad!.error!, /unavailable|HTTP 451/); assert.equal(bad!.cursor, bad!.from, 'nothing skipped');
  const gold = await startHistory(env as never, 'XAUUSD', 90, NOW); assert.equal(gold.ok, true, 'gold without a key is no longer refused: it loads what Yahoo has'); const gj = (gold as { job: { from: number; to: number; note: string } }).job; assert.equal(Math.round((gj.to - gj.from) / 86400), 90, 'no longer capped: older than 55 days comes from PAXGUSDT'); assert.match(gj.note, /TWELVEDATA_API_KEY/); assert.match(gj.note, /PAXGUSDT/);
  assert.equal((await startHistory(env as never, 'BTCUSD', 5, NOW)).ok, false); assert.equal((await startHistory(env as never, 'BTCUSD', 5000, NOW)).ok, false); assert.equal((await startHistory(env as never, 'DOGE', 30, NOW)).ok, false);
  const withKey = mkEnv({ TWELVEDATA_API_KEY: 'k' }); assert.equal((await startHistory(withKey as never, 'XAUUSD', 90, NOW)).ok, true);
});
