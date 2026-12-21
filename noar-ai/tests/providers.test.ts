import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTimeSeries, parseTdDatetime, twelveData } from '../src/providers/twelvedata.ts';
import { ProviderManager, withBackoff, DailyBudget, compareFeeds, signalsAllowed } from '../src/providers/manager.ts';
import { ProviderError, type MarketProvider } from '../src/providers/types.ts';
import type { Candle } from '../src/types.ts';

// SYNTHETIC fixtures (not real market data) shaped like the Twelve Data time_series response.
const NOW = Date.UTC(2026, 11, 21, 10, 7, 0) / 1000;
const body = { status: 'ok', values: [
  { datetime: '2026-12-21 10:05:00', open: '2000.10', high: '2000.90', low: '1999.80', close: '2000.50', volume: '0' },
  { datetime: '2026-12-21 10:00:00', open: '2000.00', high: '2001.00', low: '1999.50', close: '2000.10' },
] };

test('twelvedata parsing: UTC, sorted, forming candle flagged open', () => {
  assert.equal(parseTdDatetime('2026-12-21 10:00:00'), Date.UTC(2026, 11, 21, 10) / 1000);
  assert.equal(parseTdDatetime('nonsense'), null);
  const c = parseTimeSeries(body, 'XAUUSD', 'M5', NOW, 'twelvedata');
  assert.equal(c.length, 2); assert.ok(c[0].ts < c[1].ts);
  assert.equal(c[0].closed, true); assert.equal(c[1].closed, false);   // 10:05 candle closes at 10:10 > now
});
test('twelvedata error mapping', () => {
  assert.throws(() => parseTimeSeries({ code: 429, status: 'error' }, 'XAUUSD', 'M5', NOW, 'x'), (e: any) => e.kind === 'rate_limited');
  assert.throws(() => parseTimeSeries({ code: 401, status: 'error' }, 'XAUUSD', 'M5', NOW, 'x'), (e: any) => e.kind === 'auth');
  assert.throws(() => parseTimeSeries({ status: 'ok' }, 'XAUUSD', 'M5', NOW, 'x'), (e: any) => e.kind === 'bad_data');
  assert.throws(() => parseTimeSeries({ values: [{ datetime: '2026-12-21 10:00:00', open: 'x', high: '1', low: '1', close: '1' }] }, 'XAUUSD', 'M5', NOW, 'x'), (e: any) => e.kind === 'bad_data');
});
test('twelvedata provider is never signal-eligible and builds the expected URL', async () => {
  let seen = '';
  const p = twelveData('KEY123');
  assert.equal(p.signalEligible, false);
  await p.fetchCandles('XAUUSD', 'M15', 10, NOW, async (u) => { seen = u; return { status: 200, json: async () => body }; });
  assert.ok(seen.includes('symbol=XAU/USD') && seen.includes('interval=15min') && seen.includes('timezone=UTC'));
});

const noSleep = async () => {};
const mk = (id: string, behaviour: () => Promise<Candle[]>): MarketProvider => ({ id, role: 'primary', signalEligible: false, fetchCandles: behaviour });
const ok: Candle[] = [{ symbol: 'XAUUSD', tf: 'M5', ts: 300, o: 1, h: 2, l: 1, c: 1.5, source: 's', closed: true }];

test('backoff retries only transient failures', async () => {
  let n = 0;
  const r = await withBackoff(async () => { if (++n < 3) throw new ProviderError('unavailable', 'x'); return 'ok'; }, { retries: 3, baseMs: 1, sleep: noSleep });
  assert.equal(r, 'ok'); assert.equal(n, 3);
  let m = 0;
  await assert.rejects(withBackoff(async () => { m++; throw new ProviderError('auth', 'x'); }, { retries: 3, baseMs: 1, sleep: noSleep }));
  assert.equal(m, 1);
});
test('failover: rate-limited primary cools down, secondary serves', async () => {
  const a = mk('A', async () => { throw new ProviderError('rate_limited', 'x'); });
  const b = mk('B', async () => ok);
  const mgr = new ProviderManager([a, b], async () => ({ status: 200, json: async () => ({}) }), noSleep);
  const r1 = await mgr.fetch('XAUUSD', 'M5', 1, 1000);
  assert.equal(r1.provider, 'B'); assert.equal(r1.signalEligible, false);
  const r2 = await mgr.fetch('XAUUSD', 'M5', 1, 1010);   // same minute: A still cooling down
  assert.equal(r2.attempts[0].error, 'cooling down');
  assert.ok(mgr.health().A.cooldownUntil > 1010);
});
test('all providers failing raises, never fabricates data', async () => {
  const a = mk('A', async () => { throw new ProviderError('auth', 'x'); });
  const mgr = new ProviderManager([a], async () => ({ status: 200, json: async () => ({}) }), noSleep);
  await assert.rejects(mgr.fetch('XAUUSD', 'M5', 1, 1000));
});
test('daily budget blocks calls beyond the cap and resets next UTC day', () => {
  const b = new DailyBudget(2);
  assert.ok(b.tryConsume(100)); assert.ok(b.tryConsume(101)); assert.ok(!b.tryConsume(102));
  assert.ok(b.tryConsume(86400 + 5));
});
test('feed comparison and signal gating', () => {
  const mt5 = [{ ...ok[0], ts: 300, c: 2000.0, source: 'mt5' }, { ...ok[0], ts: 600, c: 2001, source: 'mt5' }];
  const ext = [{ ...ok[0], ts: 300, c: 2000.2 }, { ...ok[0], ts: 600, c: 2003 }, { ...ok[0], ts: 900, c: 5 }];
  const r = compareFeeds(mt5, ext, 0.5);
  assert.equal(r.compared, 2); assert.equal(r.discrepancies.length, 1); assert.equal(r.discrepancies[0].ts, 600);
  assert.equal(signalsAllowed({ hasFreshMt5: true, unresolvedDiscrepancies: 0 }).allowed, true);
  assert.equal(signalsAllowed({ hasFreshMt5: true, unresolvedDiscrepancies: 1 }).reason, 'FEED_DISCREPANCY');
  assert.equal(signalsAllowed({ hasFreshMt5: false, unresolvedDiscrepancies: 0 }).reason, 'NO_FRESH_MT5_DATA');
});
