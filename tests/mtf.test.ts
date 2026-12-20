import { test } from 'node:test';
import assert from 'node:assert/strict';
import { srZones, aggregateH4, nearH4KeyLevel, nearHtfKeyLevel, zoneStrength, evaluateMtf, describeContext, closedUpTo, buildViews, viewsFresh, structureRows, type TfView, type MtfViews } from '../src/engine/mtf.ts';
import type { PAResult, StructureEvent, Trend } from '../src/engine/pa.ts';
import type { SDZone } from '../src/engine/sd.ts';
import type { Timeframe, Candle } from '../src/types.ts';
import { path } from './helpers.ts';

const N = 60;
const sec = { M5: 300, M15: 900, H1: 3600 } as const;
const fakeCandles = (tf: Timeframe): Candle[] => path([100, 101], N - 1, 0.2, 1_800_000_000 - (1_800_000_000 % 3600), sec[tf]).map((c) => ({ ...c, tf }));
const ev = (kind: 'BOS' | 'CHOCH', direction: 'up' | 'down', idx: number, tf: Timeframe): StructureEvent =>
  ({ kind, direction, idx, ts: 1_800_000_000 + idx * sec[tf], level: 100, swingTs: 0, context: 'trend' });
const view = (tf: Timeframe, trend: Trend, events: StructureEvent[] = [], range: PAResult['range'] = null): TfView =>
  ({ tf, candles: fakeCandles(tf), pa: { swings: [], events, trend, range, ctxRange: 1 }, zones: [] });
const mk = (h1: TfView, m15: TfView, m5: TfView): MtfViews => ({ H1: h1, M15: m15, M5: m5 });
const Z = (side: 'DEMAND' | 'SUPPLY', tf: Timeframe, top = 101, bottom = 100): SDZone => ({ id: `z-${side}-${tf}`, tf, pattern: side === 'DEMAND' ? 'DBR' : 'RBD', side, top, bottom, baseCount: 2, departureStrength: 2, formedIdx: 1, formedTs: 1, touchCount: 2, touches: [], reactions: 1, status: 'ACTIVE' });
const BUY = (tf: Timeframe = 'M5') => ({ direction: 'BUY' as const, zone: Z('DEMAND', tf) });
const SELL = (tf: Timeframe = 'M5') => ({ direction: 'SELL' as const, zone: Z('SUPPLY', tf) });

test('all aligned: with-trend trade allowed; M5-zone countertrend blocked', () => {
  const v = mk(view('H1', 'bullish'), view('M15', 'bullish'), view('M5', 'bullish'));
  const b = evaluateMtf(v, BUY()); assert.equal(b.allowed, true); assert.equal(b.classification, 'ALIGNED');
  const s = evaluateMtf(v, SELL()); assert.equal(s.allowed, false); assert.equal(s.code, 'COUNTERTREND_UNSUPPORTED');
});
test('H1 bullish, M5 bearish: with-H1 BUY at a zone is a temporary pullback; SELL is blocked', () => {
  const v = mk(view('H1', 'bullish'), view('M15', 'bullish'), view('M5', 'bearish'));
  const b = evaluateMtf(v, BUY()); assert.equal(b.allowed, true); assert.equal(b.classification, 'TEMPORARY_PULLBACK');
  assert.deepEqual(b.conflicts, ['H1 bullish vs M5 bearish', 'M15 bullish vs M5 bearish']);
  assert.equal(evaluateMtf(v, SELL()).allowed, false);
});
test('M15 pullback against H1 needs M5 resumption', () => {
  const no = mk(view('H1', 'bullish'), view('M15', 'bearish'), view('M5', 'bearish'));
  assert.equal(evaluateMtf(no, BUY('M15')).allowed, false);
  const yes = mk(view('H1', 'bullish'), view('M15', 'bearish'), view('M5', 'bearish', [ev('BOS', 'up', N - 3, 'M5')]));
  const r = evaluateMtf(yes, BUY('M15')); assert.equal(r.allowed, true); assert.equal(r.classification, 'PULLBACK_ENDED_WITH_HTF');
});
test('counter-trend only at a KEY H4/H1 level, with M15 turned and M5 resumed (an M15 zone alone is not a key level)', () => {
  const v = mk(view('H1', 'bullish'), view('M15', 'bearish'), view('M5', 'bearish', [ev('BOS', 'down', N - 2, 'M5')]));
  assert.equal(evaluateMtf(v, SELL('M5')).allowed, false);          // M5 zone: not enough
  const m15 = evaluateMtf(v, SELL('M15')); assert.equal(m15.allowed, false); assert.equal(m15.code, 'COUNTERTREND_UNSUPPORTED'); assert.match(m15.reasons[0], /key support\/resistance/);
  const r = evaluateMtf(v, SELL('H1')); assert.equal(r.allowed, true); assert.equal(r.classification, 'COUNTERTREND_HTF_ZONE');
  // an M15 supply zone that sits on an ACTIVE H1 supply zone IS at a key level
  const withH1 = mk({ ...view('H1', 'bullish'), zones: [Z('SUPPLY', 'H1')] }, view('M15', 'bearish'), view('M5', 'bearish', [ev('BOS', 'down', N - 2, 'M5')]));
  const k = evaluateMtf(withH1, SELL('M15')); assert.equal(k.allowed, true); assert.equal(k.classification, 'COUNTERTREND_HTF_ZONE'); assert.match(k.reasons[0], /H1 supply zone/);
  const v2 = mk(view('H1', 'bullish'), view('M15', 'bullish'), view('M5', 'bearish', [ev('BOS', 'down', N - 2, 'M5')]));
  assert.equal(evaluateMtf(v2, SELL('H1')).allowed, false);          // M15 has not turned
});
test('nearHtfKeyLevel: unbroken H4 swing, unbroken H1 swing, overlapping H1 zone; a bare M15 zone is not a key level', () => {
  const sw = (type: 'high' | 'low', price: number, broken = false) => ({ type, price, ts: 1, idx: 1, confirmedIdx: 2, label: null, broken }) as unknown as PAResult['swings'][number];
  const base = mk(view('H1', 'bullish'), view('M15', 'bearish'), view('M5', 'bearish'));
  assert.equal(nearHtfKeyLevel(base, Z('SUPPLY', 'M15')).near, false);
  const h1sw = mk({ ...view('H1', 'bullish'), pa: { ...view('H1', 'bullish').pa, swings: [sw('high', 101.2)] } }, view('M15', 'bearish'), view('M5', 'bearish'));
  const a = nearHtfKeyLevel(h1sw, Z('SUPPLY', 'M15')); assert.equal(a.near, true); assert.equal(a.tf, 'H1');
  const broken = mk({ ...view('H1', 'bullish'), pa: { ...view('H1', 'bullish').pa, swings: [sw('high', 101.2, true)] } }, view('M15', 'bearish'), view('M5', 'bearish'));
  assert.equal(nearHtfKeyLevel(broken, Z('SUPPLY', 'M15')).near, false, 'a broken swing is no longer a key level');
  const wrongKind = mk({ ...view('H1', 'bullish'), pa: { ...view('H1', 'bullish').pa, swings: [sw('low', 100.5)] } }, view('M15', 'bearish'), view('M5', 'bearish'));
  assert.equal(nearHtfKeyLevel(wrongKind, Z('SUPPLY', 'M15')).near, false, 'a swing LOW does not back a supply zone');
  const h4 = { ...base, H4: { candles: [], pa: { swings: [sw('high', 100.8)], events: [], trend: 'bullish' as Trend, range: null, ctxRange: 1 } } };
  const b = nearHtfKeyLevel(h4, Z('SUPPLY', 'M15')); assert.equal(b.near, true); assert.equal(b.tf, 'H4');
});
test('zoneStrength weights the bigger timeframes: H4 x3, H1 x2, M15 x1, key levels add, and against-trend subtracts', () => {
  const h4 = (t: Trend) => ({ candles: [], pa: { swings: [], events: [], trend: t, range: null, ctxRange: 1 } });
  const bull = { ...mk(view('H1', 'bullish'), view('M15', 'bullish'), view('M5', 'bullish')), H4: h4('bullish') };
  const demand = zoneStrength(bull, Z('DEMAND', 'M15')), supply = zoneStrength(bull, Z('SUPPLY', 'M15'));
  assert.equal(demand.score, 3 + 2 + 1 + 1 + 1, 'all trends agree (+6), real S/D zone +1, strong departure +1');
  assert.equal(supply.score, -(3 + 2 + 1) + 1 + 1, 'the same zone shape against every trend scores far lower');
  assert.ok(demand.score > supply.score);
  const h4Only = { ...mk(view('H1', 'range'), view('M15', 'range'), view('M5', 'bullish')), H4: h4('bullish') };
  const hOnly = zoneStrength(h4Only, Z('DEMAND', 'M15')); const h1Only = zoneStrength(mk(view('H1', 'bullish'), view('M15', 'range'), view('M5', 'bullish')), Z('DEMAND', 'M15'));
  assert.ok(hOnly.score > h1Only.score, 'H4 agreement is worth more than H1 agreement');
  const sr = zoneStrength(bull, { ...Z('DEMAND', 'M15'), pattern: 'SR', departureStrength: 0 });
  assert.equal(sr.score, 6, 'minor S/R: trend points only, no zone or departure bonus');
});
test('H1 CHoCH: new direction needs M15 confirmation, old direction is blocked', () => {
  const choch = [ev('CHOCH', 'down', N - 4, 'H1')];
  const confirmed = mk(view('H1', 'bullish', choch), view('M15', 'bearish'), view('M5', 'bearish'));
  const s = evaluateMtf(confirmed, SELL('M15')); assert.equal(s.allowed, true); assert.equal(s.classification, 'STRUCTURAL_REVERSAL');
  assert.equal(evaluateMtf(confirmed, BUY('M15')).code, 'H1_CHOCH_AGAINST');
  const unconfirmed = mk(view('H1', 'bullish', choch), view('M15', 'bullish'), view('M5', 'bearish'));
  assert.equal(evaluateMtf(unconfirmed, SELL('M15')).code, 'H1_CHOCH_UNCONFIRMED');
  assert.equal(evaluateMtf(unconfirmed, BUY('M15')).allowed, false);
});
test('an old H1 CHoCH (outside the lookback) no longer blocks', () => {
  const v = mk(view('H1', 'bullish', [ev('CHOCH', 'down', 5, 'H1')]), view('M15', 'bullish'), view('M5', 'bullish'));
  assert.equal(evaluateMtf(v, BUY()).allowed, true);
});
test('recent M15 CHoCH against the trade vetoes it unless reclaimed', () => {
  const c = ev('CHOCH', 'down', N - 6, 'M15');
  const v = mk(view('H1', 'bullish'), view('M15', 'bullish', [c]), view('M5', 'bullish'));
  assert.equal(evaluateMtf(v, BUY()).code, 'M15_CHOCH_AGAINST');
  const reclaimed = mk(view('H1', 'bullish'), view('M15', 'bullish', [c]), view('M5', 'bullish', [{ ...ev('BOS', 'up', N - 2, 'M5'), ts: c.ts + 600 }]));   // later in real time than the M15 CHoCH
  assert.equal(evaluateMtf(reclaimed, BUY()).allowed, true);
});
test('H1 range: only matching edge, only M15/H1 zones, range must exist', () => {
  const range = { high: 110, low: 100 };
  const v = mk(view('H1', 'range', [], range), view('M15', 'range'), view('M5', 'bullish'));
  assert.equal(evaluateMtf(v, { direction: 'BUY', zone: Z('DEMAND', 'M15', 101, 100) }).classification, 'RANGE_EDGE');
  assert.equal(evaluateMtf(v, { direction: 'BUY', zone: Z('DEMAND', 'M15', 110, 108) }).code, 'RANGE_WRONG_HALF');
  assert.equal(evaluateMtf(v, BUY('M5')).code, 'RANGE_NEEDS_HTF_ZONE');
  const noRange = mk(view('H1', 'range'), view('M15', 'range'), view('M5', 'bullish'));
  assert.equal(evaluateMtf(noRange, BUY('M15')).code, 'RANGE_UNDEFINED');
});
test('zone side must match the direction', () => {
  const v = mk(view('H1', 'bullish'), view('M15', 'bullish'), view('M5', 'bullish'));
  assert.equal(evaluateMtf(v, { direction: 'BUY', zone: Z('SUPPLY', 'M5') }).code, 'ZONE_SIDE_MISMATCH');
});
test('describeContext reports per-timeframe trend and conflicts', () => {
  const d = describeContext(mk(view('H1', 'bullish'), view('M15', 'bearish'), view('M5', 'bearish')));
  assert.equal(d.timeframes.length, 3); assert.ok(d.conflicts.includes('H1 bullish vs M15 bearish'));
});

test('no look-ahead across timeframes: forming higher-TF candles are excluded', () => {
  const h1 = path([100, 101], 9, 0.2, 7200, 3600).map((c) => ({ ...c, tf: 'H1' as const }));   // opens at 7200, 10800, ...
  const asOf = 7200 + 3 * 3600 + 300;                                                         // 5 minutes into the 4th H1 candle
  const closed = closedUpTo(h1, 'H1', asOf);
  assert.equal(closed.length, 3); assert.ok(closed.every((c) => c.ts + 3600 <= asOf));
  assert.equal(closedUpTo(h1, 'H1', 7200 + 3 * 3600).length, 3);                              // exactly closing: included
});
test('buildViews runs the full stack on synthetic data and respects asOf', () => {
  const t0 = 1_800_000_000 - (1_800_000_000 % 3600);
  const m5 = path([100, 110, 104, 116, 109, 122, 114, 125, 117], 6, 0.2, t0, 300);
  const m15 = path([100, 110, 104, 116, 109, 122, 114], 6, 0.2, t0, 900);
  const h1 = path([100, 110, 104, 116], 6, 0.2, t0, 3600);
  const asOf = m5[m5.length - 1].ts + 300;
  const v = buildViews({ M5: m5, M15: m15, H1: h1 }, asOf);
  assert.ok(v.M5.candles.length === m5.length && v.H1.candles.length <= h1.length);
  assert.ok(v.M5.pa.swings.length > 0);
  for (const tf of ['H1', 'M15', 'M5'] as const) assert.ok(v[tf].candles.every((c) => c.ts + sec[tf] <= asOf));
  const early = buildViews({ M5: m5, M15: m15, H1: h1 }, m5[10].ts + 300);
  assert.ok(early.M5.candles.length === 11);
});
test('staleness detection of views', () => {
  const v = mk(view('H1', 'bullish'), view('M15', 'bullish'), view('M5', 'bullish'));
  const lastM5 = v.M5.candles[v.M5.candles.length - 1].ts + 300;
  assert.equal(viewsFresh(v, lastM5 + 30, 90).stale.includes('M5'), false);
  assert.equal(viewsFresh(v, lastM5 + 500, 90).stale.includes('M5'), true);
});
test('structure rows map to the D1 table shape', () => {
  const pa: PAResult = { swings: [{ type: 'high', idx: 1, ts: 10, price: 5, confirmedIdx: 3, label: 'HH', broken: false }, { type: 'low', idx: 2, ts: 11, price: 4, confirmedIdx: 4, label: 'EQL', broken: false }],
    events: [ev('BOS', 'up', 5, 'M5')], trend: 'bullish', range: null, ctxRange: 1 };
  const rows = structureRows(pa, 'XAUUSD', 'M5', 'v1');
  assert.deepEqual(rows.map((r) => r.kind), ['HH', 'BOS']);
});

// ---- H4 (main trend and key levels) ----
const h4 = (trend: Trend, swings: PAResult['swings'] = []) => ({ candles: [], pa: { swings, events: [], trend, range: null, ctxRange: 1 } as PAResult });
const sw = (type: 'high' | 'low', price: number, broken = false) => ({ type, idx: 1, ts: 1, price, confirmedIdx: 2, label: null, broken });

test('aggregateH4 builds UTC-aligned 4h candles, only from closed buckets with at least 2 H1 bars', () => {
  const t0 = Math.floor(1_800_000_000 / 14400) * 14400;
  const h1c = [0, 1, 2, 3, 4, 5].map((i) => ({ symbol: 'X', tf: 'H1' as const, ts: t0 + i * 3600, o: 100 + i, h: 110 + i, l: 90 - i, c: 101 + i, source: 't', closed: true }));
  const out = aggregateH4(h1c, t0 + 6 * 3600);                      // second bucket (t0+4h..t0+8h) is still forming
  assert.equal(out.length, 1); assert.equal(out[0].ts, t0); assert.equal(out[0].o, 100); assert.equal(out[0].c, 104); assert.equal(out[0].h, 113); assert.equal(out[0].l, 87);
  assert.equal(aggregateH4(h1c, t0 + 8 * 3600).length, 2);
});
test('H4 bearish: a with-trend SELL is unaffected, a BUY needs a key H4 level plus M15/M5 turned', () => {
  const base = mk(view('H1', 'bullish'), view('M15', 'bullish'), view('M5', 'bullish', [ev('BOS', 'up', N - 2, 'M5')]));
  const noLevel = { ...base, H4: h4('bearish') };
  const r = evaluateMtf(noLevel, BUY('M15')); assert.equal(r.allowed, false); assert.equal(r.code, 'H4_AGAINST');
  const atLevel = { ...base, H4: h4('bearish', [sw('low', 100.5)]) };
  assert.equal(nearH4KeyLevel(atLevel, Z('DEMAND', 'M15')).near, true);
  assert.equal(evaluateMtf(atLevel, BUY('M15')).allowed, true);
  const broken = { ...base, H4: h4('bearish', [sw('low', 100.5, true)]) };
  assert.equal(evaluateMtf(broken, BUY('M15')).code, 'H4_AGAINST');
  const notTurned = { ...atLevel, M5: view('M5', 'bearish', [ev('BOS', 'down', N - 2, 'M5')]) };
  assert.equal(evaluateMtf(notTurned, BUY('M15')).code, 'H4_COUNTER_NO_TURN');
  const bear = { ...mk(view('H1', 'bearish'), view('M15', 'bearish'), view('M5', 'bearish')), H4: h4('bearish') };
  assert.equal(evaluateMtf(bear, SELL('M15')).allowed, true);
});
test('no H4 data: behaviour is unchanged (H4 is optional context)', () => {
  const v = mk(view('H1', 'bullish'), view('M15', 'bullish'), view('M5', 'bullish'));
  assert.equal(evaluateMtf(v, BUY()).allowed, true);
});

test('srZones: unbroken swings become small M15 zones; broken ones and ones inside an existing zone are skipped', () => {
  const cs = fakeCandles('M15');
  const swing = (type: 'high' | 'low', price: number, idx: number, broken = false) => ({ type, idx, ts: cs[idx].ts, price, confirmedIdx: idx + 2, label: null, broken });
  const pa = { swings: [swing('low', 100, 10), swing('high', 110, 20), swing('low', 95, 30, true), swing('low', 100.1, 40)], events: [], trend: 'range', range: null, ctxRange: 2 } as PAResult;
  const out = srZones(cs, pa, 'M15', []);
  assert.deepEqual(out.map((z) => z.side + z.pattern).sort(), ['DEMANDSR', 'DEMANDSR', 'SUPPLYSR']);
  const demand = out.filter((z) => z.side === 'DEMAND')[0]; assert.ok(demand.top - demand.bottom > 0 && /:SR:/.test(demand.id));
  assert.equal(srZones(cs, pa, 'M15', [Z('DEMAND', 'M15', 101, 99)]).filter((z) => z.side === 'DEMAND').length, 0, 'sits inside an active demand zone');
});
