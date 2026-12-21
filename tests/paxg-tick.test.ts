import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BASIS_MAX_AGE_SECONDS, goldClosed, goldQuote, medianBasis, smoothBasis } from '../src/lib/paxg-basis.ts';
import { parseStreamMessage } from '../src/lib/binance-stream.ts';
import { LIVE_TICK_SYMBOLS, STREAMED, liveTickName, symbolFromBinance, symbolFromLiveTick, tickKey } from '../src/symbols.ts';

const WED = Date.UTC(2026, 11, 16, 10, 0, 0) / 1000;   // Wednesday 10:00 UTC: gold is open
const SAT = Date.UTC(2026, 11, 19, 10, 0, 0) / 1000;
const pair = (i: number, d: number) => ({ ts: WED + i * 300, xau: 4300 + i, paxg: 4300 + i - d });

test('basis = median of (XAU close - PAXG close): one bad bar does not move it', () => {
  assert.equal(medianBasis([pair(0, 3), pair(1, 3), pair(2, 3)]), 3);
  assert.ok(Math.abs(medianBasis([pair(0, 3), pair(1, 3.2), pair(2, 3.1), pair(3, 90), pair(4, 3)])! - 3.1) < 1e-6, 'the 90 outlier is ignored by the median');
  assert.equal(medianBasis([pair(0, 2), pair(1, 4)].concat(pair(2, 2), pair(3, 4))), 3, 'even count: mean of the two middle values');
});

test('basis is refused when there are too few pairs or the gap is implausible (> 2 % of price)', () => {
  assert.equal(medianBasis([pair(0, 3), pair(1, 3)]), null, 'two pairs are not enough');
  assert.equal(medianBasis([]), null);
  assert.equal(medianBasis([pair(0, 200), pair(1, 200), pair(2, 200)]), null, '200 on 4300 is 4.6 %: wrong series, not a basis');
  assert.equal(medianBasis([{ ts: 1, xau: NaN, paxg: 1 }, { ts: 2, xau: 0, paxg: 1 }, pair(3, 1)]), null, 'garbage rows are dropped before counting');
});

test('smoothing: first value is taken as is, then an EMA; a missing measurement keeps the old basis', () => {
  assert.equal(smoothBasis(null, 3), 3);
  assert.equal(smoothBasis(3, 4), 3.3);
  assert.equal(smoothBasis(3, null), 3);
  assert.equal(smoothBasis(null, null), null);
});

test('gold quote = PAXG book + basis, rounded to cents', () => {
  const q = goldQuote({ bid: 4301.114, ask: 4301.226 }, { value: 3.456, at: WED - 60 }, WED);
  assert.deepEqual(q, { bid: 4304.57, ask: 4304.68, basis: 3.46 });
});

test('no quote when gold is closed, when there is no basis, or when the basis is too old', () => {
  const book = { bid: 4300, ask: 4300.1 };
  assert.equal(goldQuote(book, { value: 3, at: SAT - 60 }, SAT), null, 'Saturday: PAXG trades, gold does not');
  assert.equal(goldQuote(book, null, WED), null);
  assert.equal(goldQuote(undefined, { value: 3, at: WED }, WED), null);
  assert.equal(goldQuote(book, { value: 3, at: WED - BASIS_MAX_AGE_SECONDS - 1 }, WED), null);
  assert.ok(goldQuote(book, { value: 3, at: WED - BASIS_MAX_AGE_SECONDS }, WED), 'exactly at the limit is still fine');
});

test('gold closed window: Fri 22:00 UTC to Sun 22:00 UTC', () => {
  const at = (d: number, h: number) => goldClosed(Date.UTC(2026, 11, d, h, 0, 0) / 1000);   // 2026-12-18 is a Friday
  assert.equal(at(18, 21), false); assert.equal(at(18, 22), true); assert.equal(at(20, 12), true); assert.equal(at(20, 21), true); assert.equal(at(20, 22), false);   // 12-20 is Sunday
});

test('PAXGUSDT is a display-only proxy: it maps to XAUUSD for ticks but is never a primary feed or a stored series', () => {
  assert.deepEqual(LIVE_TICK_SYMBOLS, ['XAUUSD']);
  assert.equal(liveTickName('XAUUSD'), 'paxgusdt');
  assert.equal(symbolFromLiveTick('PAXGUSDT'), 'XAUUSD');
  assert.equal(symbolFromLiveTick('BTCUSDT'), null);
  assert.equal(symbolFromBinance('PAXGUSDT'), null, 'bars of PAXG must never be ingested as XAUUSD candles');
  assert.ok(!STREAMED.includes('XAUUSD' as never), 'gold stays on the polled candle feed');
  assert.equal(tickKey('XAUUSD'), 'feed.last_tick', 'the key the engine reads the spread from is untouched');
});

test('the stream parser reads PAXGUSDT frames like any other symbol', () => {
  const b = parseStreamMessage(JSON.stringify({ stream: 'paxgusdt@bookTicker', data: { s: 'PAXGUSDT', b: '4300.10', a: '4300.30', B: '1', A: '1' } }));
  assert.deepEqual(b, { kind: 'book', binanceSymbol: 'PAXGUSDT', bid: 4300.1, ask: 4300.3 });
  const k = parseStreamMessage(JSON.stringify({ stream: 'paxgusdt@kline_5m', data: { e: 'kline', k: { t: WED * 1000, s: 'PAXGUSDT', i: '5m', o: '4300', h: '4302', l: '4299', c: '4301', v: '2', x: true } } }));
  assert.deepEqual(k, { kind: 'kline', binanceSymbol: 'PAXGUSDT', ts: WED, o: 4300, h: 4302, l: 4299, c: 4301, v: 2 });
});
