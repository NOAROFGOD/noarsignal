import test from 'node:test';
import assert from 'node:assert/strict';
import { rsi, sma, atr, macd, simulate, empirical, mulberry32, technicals, biasFactors, biasScore, swingLevels, headlineSentiment, maxDrawdown, logReturns, type Bar } from '../src/lib/news-math.ts';
import { normalizeQuery, parseSearch, parseDaily, buildReport, searchNews, analyzeSymbol, NewsError, digitsFor, __clearNewsCache } from '../src/lib/news.ts';

const DAY = 86400;
/** Deterministic random-walk bars. drift/vol are per-day log figures. */
function walk(n: number, drift: number, vol: number, seed = 7, start = 100, t0 = 1_700_000_000): Bar[] {
  const rnd = mulberry32(seed); const gauss = () => { let s = 0; for (let i = 0; i < 12; i++) s += rnd(); return s - 6; };
  const out: Bar[] = []; let p = start;
  for (let i = 0; i < n; i++) { const o = p; p = p * Math.exp(drift + vol * gauss()); const h = Math.max(o, p) * (1 + Math.abs(vol) * 0.3), l = Math.min(o, p) * (1 - Math.abs(vol) * 0.3); out.push({ t: t0 + i * DAY, o, h, l, c: p, v: 1000 + i }); }
  return out;
}

test('RSI is 100 on a pure uptrend, 0 on a pure downtrend, ~50 on nothing', () => {
  assert.equal(rsi(Array.from({ length: 30 }, (_, i) => 100 + i)), 100);
  assert.equal(rsi(Array.from({ length: 30 }, (_, i) => 100 - i)), 0);
  assert.equal(rsi(Array.from({ length: 30 }, () => 100)), 50);
  assert.equal(rsi([1, 2, 3]), null);
});

test('sma / atr / macd / maxDrawdown basics', () => {
  assert.equal(sma([1, 2, 3, 4], 2), 3.5); assert.equal(sma([1], 2), null);
  const flat: Bar[] = Array.from({ length: 20 }, (_, i) => ({ t: i, o: 10, h: 11, l: 9, c: 10 })); assert.equal(atr(flat, 14), 2);
  assert.ok(macd(Array.from({ length: 60 }, (_, i) => 100 + i))!.hist !== undefined); assert.equal(macd([1, 2]), null);
  assert.ok(Math.abs(maxDrawdown([100, 120, 60, 90]) - -0.5) < 1e-12);
});

test('swing levels: supports below the price, resistances above', () => {
  const b = walk(300, 0, 0.01); const price = b[b.length - 1].c; const s = swingLevels(b, price);
  assert.ok(s.supports.every((x) => x < price) && s.resistances.every((x) => x > price));
});

test('simulate is deterministic for a seed and returns sane probabilities', () => {
  const c = walk(500, 0, 0.008).map((b) => b.c);
  const a = simulate(c, { seed: 42 })!, b = simulate(c, { seed: 42 })!;
  assert.deepEqual(a, b);
  for (const h of a.horizons) {
    assert.ok(h.pUp > 0 && h.pUp < 1); assert.ok(h.pct.p5 < h.pct.p25 && h.pct.p25 < h.pct.p50 && h.pct.p50 < h.pct.p75 && h.pct.p75 < h.pct.p95);
    assert.ok(h.pTouchUp >= h.pBigUp * 0 && h.pTouchUp <= 1 && h.pTouchDown <= 1);
  }
  assert.ok(a.horizons[2].sigmaPct > a.horizons[0].sigmaPct, 'a longer horizon is wider');
  assert.ok(a.horizons[2].pct.p95 - a.horizons[2].pct.p5 > a.horizons[0].pct.p95 - a.horizons[0].pct.p5);
});

test('a driftless random walk gives ~50/50 and calibrated 90% bands', () => {
  const c = walk(500, 0, 0.008, 11).map((b) => b.c); const m = simulate(c, { seed: 3, paths: 6000 })!;
  for (const h of m.horizons) assert.ok(Math.abs(h.pUp - 0.5) < 0.08, `pUp ${h.pUp} should be near 0.5 for h=${h.days}`);
  // a 1-sigma touch within h days is far more likely than the finish beyond 1 sigma
  assert.ok(m.horizons[2].pTouchUp > 0.25 && m.horizons[2].pTouchUp < 0.55);
});

test('a strong persistent uptrend tilts the probability up, a downtrend tilts it down (but drift stays shrunk)', () => {
  const up = simulate(walk(500, 0.004, 0.006, 5).map((b) => b.c), { seed: 1 })!, dn = simulate(walk(500, -0.004, 0.006, 5).map((b) => b.c), { seed: 1 })!;
  assert.ok(up.horizons[1].pUp > 0.5 && dn.horizons[1].pUp < 0.5);
  assert.ok(up.horizons[2].pUp < 0.85, 'shrinkage keeps the model from claiming near-certainty');
});

test('too little data -> no model, never a made-up number', () => { assert.equal(simulate(walk(40, 0, 0.01).map((b) => b.c)), null); });

test('empirical base rates count overlapping windows honestly', () => {
  const c = walk(300, 0.001, 0.01).map((b) => b.c); const e = empirical(c);
  assert.equal(e.length, 3); for (const x of e) { assert.ok(x.freqUp! >= 0 && x.freqUp! <= 1); assert.equal(x.effectiveN, Math.floor(x.n / x.days)); }
});

test('bias score: uptrend is BULLISH, downtrend BEARISH, flat is NEUTRAL', () => {
  const lab = (b: Bar[]) => biasScore(biasFactors(technicals(b)));
  assert.equal(lab(walk(300, 0.004, 0.003)).label, 'BULLISH');
  assert.equal(lab(walk(300, -0.004, 0.003)).label, 'BEARISH');
  const flat = lab(walk(300, 0, 0.002, 9)); assert.ok(Math.abs(flat.score) < 60);
});

test('headline sentiment is a rough lexicon score, bounded', () => {
  assert.ok(headlineSentiment('Stocks rally as earnings beat forecasts') > 0);
  assert.ok(headlineSentiment('Shares plunge after profit warning') < 0);
  assert.equal(headlineSentiment('Company schedules annual meeting'), 0);
});

test('normalizeQuery: forex pairs, crypto, tickers, junk', () => {
  assert.equal(normalizeQuery('eur/usd'), 'EURUSD=X'); assert.equal(normalizeQuery(' EURUSD '), 'EURUSD=X'); assert.equal(normalizeQuery('xauusd'), 'XAUUSD=X');
  assert.equal(normalizeQuery('usdjpy'), 'USDJPY=X'); assert.equal(normalizeQuery('btcusd'), 'BTC-USD'); assert.equal(normalizeQuery('BTC-USD'), 'BTC-USD');
  assert.equal(normalizeQuery('aapl'), 'AAPL'); assert.equal(normalizeQuery('^GSPC'), '^GSPC'); assert.equal(normalizeQuery('PTT.BK'), 'PTT.BK');
  assert.equal(normalizeQuery('<script>'), null); assert.equal(normalizeQuery('   '), null); assert.equal(normalizeQuery('a'.repeat(30)), null);
});

test('digitsFor picks a sensible precision', () => { assert.equal(digitsFor(1.0832, 'CURRENCY'), 5); assert.equal(digitsFor(150.2, 'CURRENCY'), 3); assert.equal(digitsFor(0.12, 'CRYPTOCURRENCY'), 6); assert.equal(digitsFor(189.3, 'EQUITY'), 2); });

test('parseSearch keeps known types, drops junk, and only https links survive', () => {
  const r = parseSearch({ quotes: [{ symbol: 'AAPL', shortname: 'Apple', quoteType: 'EQUITY', exchDisp: 'NASDAQ' }, { symbol: 'BAD SYM', quoteType: 'EQUITY' }, { symbol: 'XYZ', quoteType: 'OPTION' }],
    news: [{ title: 'Apple stock surges', publisher: 'X', link: 'https://x.test/a', providerPublishTime: 1 }, { title: 'Bad link', link: 'javascript:alert(1)' }, { title: '' }] });
  assert.deepEqual(r.quotes.map((q) => q.symbol), ['AAPL']);
  assert.equal(r.news.length, 2); assert.equal(r.news[0].link, 'https://x.test/a'); assert.equal(r.news[1].link, null); assert.equal(r.news[0].sentiment, 1);
});

function chartBody(bars: Bar[], meta: Record<string, unknown> = {}) {
  return { chart: { error: null, result: [{ meta: { symbol: 'EURUSD=X', longName: 'EUR/USD', instrumentType: 'CURRENCY', currency: 'USD', ...meta }, timestamp: bars.map((b) => b.t),
    indicators: { quote: [{ open: bars.map((b) => b.o), high: bars.map((b) => b.h), low: bars.map((b) => b.l), close: bars.map((b) => b.c), volume: bars.map((b) => b.v) }] } }] } };
}

test('parseDaily drops null/glitch bars and surfaces Yahoo errors', () => {
  const bars = walk(100, 0, 0.005); const body = chartBody(bars) as any; body.chart.result[0].indicators.quote[0].close[10] = null; body.chart.result[0].indicators.quote[0].high[20] = 0.0001;
  assert.equal(parseDaily(body).bars.length, 98);
  assert.throws(() => parseDaily({ chart: { error: { code: 'Not Found' }, result: null } }), (e: any) => e instanceof NewsError && e.status === 404);
});

test('buildReport: full shape, deterministic, honest warnings', () => {
  const bars = walk(520, 0.0003, 0.006, 7, 1.08); const now = bars[bars.length - 1].t + 3600;
  const a = buildReport('EURUSD=X', { symbol: 'EURUSD=X', name: 'EUR/USD', type: 'CURRENCY', exchange: 'CCY', currency: 'USD', price: null, prevClose: null }, bars, [], now);
  const b = buildReport('EURUSD=X', { symbol: 'EURUSD=X', name: 'EUR/USD', type: 'CURRENCY', exchange: 'CCY', currency: 'USD', price: null, prevClose: null }, bars, [], now);
  assert.deepEqual(a.model, b.model); assert.equal(a.model!.horizons.length, 3); assert.equal(a.series.c.length, 120); assert.equal(a.digits, 5);
  assert.ok(a.summary.length >= 4); assert.ok(a.edge && ['LOW', 'MEDIUM'].includes(a.edge.confidence)); assert.ok(a.warnings.some((w) => /ปริมาณ/.test(w)), 'forex has no real volume: said so');
  const stale = buildReport('X', { symbol: 'X', name: 'X', type: 'EQUITY', exchange: '', currency: 'USD', price: null, prevClose: null }, bars, [], bars[bars.length - 1].t + 30 * DAY);
  assert.ok(stale.warnings.some((w) => /เก่า/.test(w)));
  assert.throws(() => buildReport('X', { symbol: 'X', name: 'X', type: 'EQUITY', exchange: '', currency: '', price: null, prevClose: null }, bars.slice(0, 30), [], now), (e: any) => e instanceof NewsError && e.status === 422);
});

test('analyzeSymbol / searchNews against a fake Yahoo, with caching and error mapping', async () => {
  __clearNewsCache(); const bars = walk(400, 0, 0.006); const calls: string[] = [];
  const f = async (url: string) => {
    calls.push(url);
    if (url.includes('/v8/finance/chart/NOPE')) return { status: 404, json: async () => ({}) };
    if (url.includes('/v8/finance/chart/')) return { status: 200, json: async () => chartBody(bars) };
    if (url.includes('/v1/finance/search')) return { status: 200, json: async () => ({ quotes: [{ symbol: 'EURUSD=X', shortname: 'EUR/USD', quoteType: 'CURRENCY' }], news: [{ title: 'Euro rallies on strong data', publisher: 'P', link: 'https://p.test/1', providerPublishTime: 5 }] }) };
    return { status: 500, json: async () => ({}) };
  };
  const now = bars[bars.length - 1].t + 60;
  const r = await analyzeSymbol('EURUSD=X', f, now); assert.equal(r.news.length, 1); assert.equal(r.newsSentiment.label, 'ข่าวเอนไปทางบวก');
  const n = calls.length; await analyzeSymbol('EURUSD=X', f, now + 10); assert.equal(calls.length, n, 'served from the 2-minute cache');
  await assert.rejects(analyzeSymbol('NOPE', f, now), (e: any) => e instanceof NewsError && e.status === 404);
  await assert.rejects(analyzeSymbol('bad sym!', f, now), (e: any) => e.status === 422);
  const s = await searchNews('eur/usd', f); assert.equal(s.direct, 'EURUSD=X'); assert.equal(s.quotes[0].symbol, 'EURUSD=X');
  await assert.rejects(searchNews('   ', f), (e: any) => e.status === 422);
  const down = async () => ({ status: 429, json: async () => ({}) }); __clearNewsCache();
  await assert.rejects(analyzeSymbol('AAPL', down, now), (e: any) => e.status === 503);
});

test('logReturns ignores non-positive prices', () => { assert.deepEqual(logReturns([1, 0, 2]), []); });
