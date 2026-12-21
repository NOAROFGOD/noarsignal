import './all-markets.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSymbol, validateCandle, dedupeCandles, findGaps, isStale, feedsDisagree, serverToUtc, isWeekendClosure } from '../src/lib/candles.ts';
import type { Candle } from '../src/types.ts';

const c = (ts: number, o = 2000, h = 2001, l = 1999, cl = 2000.5): Candle =>
  ({ symbol: 'XAUUSD', tf: 'M5', ts, o, h, l, c: cl, source: 'binance', closed: true });

test('symbol suffix normalization', () => {
  for (const s of ['XAUUSD', 'XAUUSD.m', 'xauusdpro', '#XAUUSD', 'XAUUSD_i']) assert.equal(normalizeSymbol(s), 'XAUUSD');
  assert.equal(normalizeSymbol('EURUSDT'), 'EURUSD'); assert.equal(normalizeSymbol('BTCUSDT'), 'BTCUSD'); assert.equal(normalizeSymbol('GBPUSD'), null);
});
test('candle validation catches bad OHLC, alignment, precision', () => {
  assert.deepEqual(validateCandle(c(300), 2), []);
  assert.ok(validateCandle(c(300, 2000, 1998, 1999, 2000), 2).includes('inconsistent OHLC'));
  assert.ok(validateCandle(c(301), 2).includes('timestamp not aligned to timeframe'));
  assert.ok(validateCandle(c(300, 2000.123), 2).includes('price exceeds symbol precision'));
});
test('dedupe keeps last and sorts', () => {
  const r = dedupeCandles([c(600), c(300), c(600, 2000, 2002, 1999, 2001)]);
  assert.equal(r.duplicates, 1); assert.deepEqual(r.candles.map((x) => x.ts), [300, 600]);
  assert.equal(r.candles[1].h, 2002);
});
test('gap detection', () => {
  assert.deepEqual(findGaps([c(300), c(1200)], 'M5'), [600, 900]);
  assert.deepEqual(findGaps([c(300), c(600)], 'M5'), []);
});
test('stale detection', () => {
  assert.equal(isStale(0, 'M5', 300 + 60, 90), false);
  assert.equal(isStale(0, 'M5', 300 + 91, 90), true);
});
test('feed discrepancy and server time conversion', () => {
  assert.equal(feedsDisagree(2000, 2000.4, 0.5), false);
  assert.equal(feedsDisagree(2000, 2001, 0.5), true);
  assert.equal(serverToUtc(10_000 + 7200, 7200), 10_000);
});
test('weekend closure helper', () => {
  assert.equal(isWeekendClosure(Date.UTC(2026, 11, 19, 12) / 1000), true);  // Saturday
  assert.equal(isWeekendClosure(Date.UTC(2026, 11, 21, 12) / 1000), false); // Monday
});
