import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateSignal, parseSignalConfig, positionSize, trailRecommendation, signalId, DEFAULT_SIGNAL, type GenInput, type NoTrade, type GeneratedSignal, type SignalConfig } from '../src/engine/signal.ts';
import { analyzeZones, fineTouches, fineEntryEligibility } from '../src/engine/sd.ts';
import { analyzeStructure } from '../src/engine/pa.ts';
import type { VisionAssessment } from '../src/ai/vision-check.ts';
import type { Candle } from '../src/types.ts';
import { path, bar } from './helpers.ts';
import { retestCandles, bullEngulf, bearEngulfAtSupply, demandZone, supplyZone, makeViews, T0 } from './signal-fixtures.ts';

const asOf = (c: Candle[]) => c[c.length - 1].ts + 300;
function input(over: Partial<GenInput> & { m5?: Candle[]; zones?: Parameters<typeof makeViews>[3]; h1?: 'bullish' | 'bearish' | 'range'; m15?: 'bullish' | 'bearish' | 'range' } = {}): GenInput {
  const m5 = over.m5 ?? retestCandles(bullEngulf);
  const views = over.views ?? makeViews(m5, over.h1 ?? 'bullish', over.m15 ?? 'bullish', over.zones ?? { M5: [demandZone()] });
  return { symbol: 'XAUUSD', views, asOfTs: asOf(m5), data: { ok: true }, spread: 0.2, ...over, m5: undefined, zones: undefined, h1: undefined, m15: undefined } as GenInput;
}
const sig = (r: ReturnType<typeof generateSignal>): GeneratedSignal => { assert.equal(r.kind, 'SIGNAL', r.kind === 'NO_TRADE' ? `${r.code}: ${r.reason}` : ''); return r as GeneratedSignal; };
const nt = (r: ReturnType<typeof generateSignal>): NoTrade => { assert.equal(r.kind, 'NO_TRADE', r.kind === 'SIGNAL' ? 'expected NO TRADE' : ''); return r as NoTrade; };
const cfg = (o: Partial<SignalConfig>): SignalConfig => ({ ...DEFAULT_SIGNAL, ...o });

test('valid second-touch BUY: all required fields, TP/RR computed from the actual entry and SL', () => {
  const s = sig(generateSignal(input()));
  assert.equal(s.direction, 'BUY'); assert.equal(s.tf, 'M5'); assert.equal(s.state, 'CONFIRMED'); assert.equal(s.entryType, 'MARKET');
  const risk = s.entryPrice - s.sl; assert.ok(risk > 0);
  assert.ok(s.sl < 100, 'SL sits beyond the zone distal edge (structural)');
  for (const [k, tp] of [[0, s.tp1], [1, s.tp2], [2, s.tp3]] as const) {
    const target = DEFAULT_SIGNAL.tpRr[k]; const real = (tp - s.entryPrice) / risk;
    assert.ok(real >= target - 1e-9 && real < target + 0.02, `TP${k + 1} RR ${real} vs ${target}`);
  }
  assert.ok(s.tp1 < s.tp2 && s.tp2 < s.tp3); assert.ok(s.rr >= 1.5);
  assert.ok(s.entryLow <= s.entryHigh); assert.ok(s.expiresAt > s.createdAt);
  assert.ok(s.paExplanation && s.sdExplanation && s.mtfExplanation); assert.ok(s.invalidationConditions.length >= 3);
  assert.equal(s.zoneId, 'M5:DEMAND:DBR:test'); assert.match(s.strategyVersion, /^v1\./);
  assert.equal(s.id, signalId('XAUUSD', s.candleTs, 'BUY', s.zoneId, 'LIVE'));
  assert.equal(s.candleTs, asOf(retestCandles(bullEngulf)) - 300);
});

test('valid second-touch SELL mirrors BUY (SELL stop carries the spread)', () => {
  const m5 = retestCandles(bearEngulfAtSupply, [90, 119.4, 102, 119.4]);
  const z = supplyZone();
  const s = sig(generateSignal(input({ m5, zones: { M5: [z] }, h1: 'bearish', m15: 'bearish' })));
  assert.equal(s.direction, 'SELL'); assert.ok(s.sl > 120); assert.ok(s.tp1 < s.entryPrice && s.tp2 < s.tp1 && s.tp3 < s.tp2);
  const noSpread = sig(generateSignal(input({ m5, zones: { M5: [z] }, h1: 'bearish', m15: 'bearish', spread: 0 })));
  assert.ok(s.sl > noSpread.sl, 'spread widens the SELL stop');
});

test('identical input -> identical signal and id (deterministic, idempotent insert key)', () => {
  assert.deepEqual(generateSignal(input()), generateSignal(input()));
});

test('no PA confirmation -> NO TRADE even inside a valid second touch', () => {
  const m5 = retestCandles((p) => bar(p.ts + 300, p.c, p.c - 0.05, 0.05));    // tiny drifting doji-like bar, no pattern
  const r = nt(generateSignal(input({ m5 })));
  assert.equal(r.code, 'PA_NOT_CONFIRMED'); assert.equal(r.stage, 'PA');
});

test('retest rule: fresh, first touch and third touch never produce a signal; only the second', () => {
  const fresh = nt(generateSignal(input({ m5: path([112, 110, 104, 103], 8, 0.2, T0, 300).concat([bar(T0 + 24 * 300, 103, 102.5, 0.1, 0.1, 0.1)]) })));
  assert.equal(fresh.code, 'NO_ZONE_INTERACTION');
  const first = nt(generateSignal(input({ m5: (() => { const c = path([112, 110, 100.6], 12, 0.2, T0, 300); c.push(bullEngulf(c[c.length - 1])); return c; })() })));
  assert.equal(first.code, 'TOUCH_FIRST');
  const third = nt(generateSignal(input({ m5: retestCandles(bullEngulf, [110, 100.6, 108, 100.6, 108, 100.6]) })));
  assert.equal(third.code, 'TOUCH_THIRD_PLUS'); assert.equal(third.stage, 'TOUCH');
});

test('second touch must be in progress on the last candle (no late entries after leaving the zone)', () => {
  const m5 = retestCandles((p) => bar(p.ts + 300, p.c, p.c + 3, 0.1));        // candle fully above the zone
  m5.push(bar(m5[m5.length - 1].ts + 300, m5[m5.length - 1].c, m5[m5.length - 1].c + 1.5, 0.1));
  assert.equal(nt(generateSignal(input({ m5 }))).code, 'NO_ZONE_INTERACTION');
});

test('structural SL distance constraint: violation is rejected, never forced to fit', () => {
  const s = sig(generateSignal(input()));
  const wide = nt(generateSignal(input({ cfg: cfg({ slMaxDistance: s.slDistance - 0.5 }) })));
  assert.equal(wide.code, 'SL_TOO_WIDE'); assert.match(wide.reason, /not forced to fit/);
  const tight = nt(generateSignal(input({ cfg: cfg({ slMinDistance: s.slDistance + 0.5 }) })));
  assert.equal(tight.code, 'SL_TOO_TIGHT');
  const ok = sig(generateSignal(input({ cfg: cfg({ slMinDistance: 1, slMaxDistance: s.slDistance + 0.5 }) })));
  assert.equal(ok.sl, s.sl); assert.ok(!ok.cautions.some((c) => /not configured/.test(c)));
  assert.ok(s.cautions.some((c) => /not configured/.test(c)), 'unconfigured constraint is disclosed, not invented');
});

test('minimum RR: a min RR the structure cannot satisfy gives NO TRADE', () => {
  const near = supplyZone({ id: 'M15:SUPPLY:RBD:near', tf: 'M15', top: 104, bottom: 102.6 });
  const r = nt(generateSignal(input({ zones: { M5: [demandZone()], M15: [near] } })));
  assert.equal(r.code, 'RR_BLOCKED_BY_STRUCTURE'); assert.equal(r.stage, 'RR');
  const rr = nt(generateSignal(input({ cfg: cfg({ minRr: 1.5, tpRr: [1.0, 2.5, 4] }) })));   // tpRr[0] below minRr, config not routed through parse
  assert.equal(rr.code, 'RR_BELOW_MIN');
});

test('opposing structure beyond TP1 is allowed but flagged for TP2/TP3', () => {
  const far = supplyZone({ id: 'M15:SUPPLY:RBD:far', tf: 'M15', top: 108, bottom: 106 });
  const s = sig(generateSignal(input({ zones: { M5: [demandZone()], M15: [far] } })));
  assert.equal(s.structureRoom.obstacle, 106); assert.deepEqual(s.structureRoom.tpBeyondStructure, [false, true, true]);
  assert.ok(s.cautions.some((c) => /beyond opposing structure/.test(c)));
});

test('entry inside an opposing zone is a Supply/Demand conflict', () => {
  const opp = supplyZone({ id: 'M15:SUPPLY:RBD:on', tf: 'M15', top: 103, bottom: 101.5 });
  assert.equal(nt(generateSignal(input({ zones: { M5: [demandZone()], M15: [opp] } }))).code, 'INSIDE_OPPOSING_ZONE');
});

test('multi-timeframe conflict blocks the entry (H1+M15 bearish vs an M5 demand zone)', () => {
  const r = nt(generateSignal(input({ h1: 'bearish', m15: 'bearish' })));
  assert.equal(r.stage, 'MTF'); assert.match(r.code, /^MTF_/);
});

test('entry method follows context: close far above the zone -> LIMIT at the proximal edge', () => {
  const m5 = retestCandles((p) => bar(p.ts + 300, p.c - 0.1, p.c + 3.2, 0.1, 0.05, 0.3));
  const s = sig(generateSignal(input({ m5 })));
  assert.equal(s.entryType, 'LIMIT'); assert.equal(s.entryPrice, 101);
  assert.ok(s.invalidationConditions.some((x) => /before the limit entry/.test(x)));
  const risk = s.entryPrice - s.sl; assert.ok((s.tp1 - s.entryPrice) / risk >= 1.5 - 1e-9);
});

test('data problems suspend signals with the caller-supplied reason (stale / discrepancy)', () => {
  const r = nt(generateSignal(input({ data: { ok: false, code: 'FEED_DISCREPANCY', reason: 'MT5 and external feed disagree' } })));
  assert.equal(r.code, 'FEED_DISCREPANCY'); assert.equal(r.stage, 'DATA');
  const m5 = retestCandles(bullEngulf);
  assert.equal(nt(generateSignal(input({ m5, asOfTs: asOf(m5) + 300 }))).code, 'CANDLE_MISMATCH');
  assert.equal(nt(generateSignal(input({ m5: m5.slice(0, 10) }))).code, 'NOT_ENOUGH_DATA');
});

test('no zone interaction gives a clear NO TRADE', () => {
  const r = nt(generateSignal(input({ zones: { M5: [demandZone({ top: 60, bottom: 59 })] } })));
  assert.equal(r.code, 'NO_ZONE_INTERACTION'); assert.ok(r.reason.length > 10);
});

test('duplicate prevention: one signal per zone per second-touch episode', () => {
  const m5 = retestCandles(bullEngulf); const t2 = fineTouches(demandZone(), m5, 'M5', 1.3).touches[1].firstTs;
  const dup = nt(generateSignal(input({ recentSignals: [{ zoneId: 'M5:DEMAND:DBR:test', candleTs: t2 + 300 }] })));
  assert.equal(dup.code, 'DUPLICATE_IN_EPISODE');
  const earlier = sig(generateSignal(input({ recentSignals: [{ zoneId: 'M5:DEMAND:DBR:test', candleTs: t2 - 3600 }] })));
  assert.equal(earlier.kind, 'SIGNAL');
});

const vis = (status: VisionAssessment['status'], extra: Partial<VisionAssessment> = {}): VisionAssessment =>
  ({ status, tf: 'M5', score: 0.5, trendAgrees: null, zoneMatches: [], aiOnlyZones: 0, cautions: [], ...extra });
test('vision can only add caution or veto: it never creates or alters a trade', () => {
  const base = sig(generateSignal(input()));
  const agrees = sig(generateSignal(input({ vision: { M5: vis('AGREES') }, aiModel: 'test-model' })));
  assert.equal(agrees.aiModel, 'test-model');
  for (const k of ['entryPrice', 'sl', 'tp1', 'tp2', 'tp3', 'rr', 'direction', 'zoneId'] as const) assert.equal(agrees[k], base[k], `${k} unchanged by vision`);
  assert.equal(nt(generateSignal(input({ vision: { M5: vis('DISAGREES') } }))).code, 'VISION_DISAGREES');
  const withCaution = sig(generateSignal(input({ vision: { M15: vis('PARTIAL', { tf: 'M15', cautions: ['2 zone(s) seen only on the image (ignored for trading)'] }) } })));
  assert.ok(withCaution.cautions.some((c) => /M15 chart/.test(c)));
  const rejected = sig(generateSignal(input({ vision: { M5: vis('REJECTED', { reason: 'LOW_CONFIDENCE' }) } })));
  assert.ok(rejected.cautions.some((c) => /rejected/.test(c)) && rejected.aiModel === null);
  assert.equal(nt(generateSignal(input({ cfg: cfg({ requireVision: true }), vision: { M5: vis('UNAVAILABLE', { reason: 'no image' }) } }))).code, 'VISION_REQUIRED');
  // vision AGREES on a setup the engine rejected is still NO TRADE
  assert.equal(nt(generateSignal(input({ h1: 'bearish', m15: 'bearish', vision: { M5: vis('AGREES') } }))).stage, 'MTF');
});

test('config parsing: defaults, validation, no silent fallback on bad risk rules', () => {
  const d = parseSignalConfig({}); assert.equal(d.minRr, 1.5); assert.equal(d.slMaxDistance, null); assert.deepEqual(d.tpRr, [1.5, 2.5, 4]);
  const c = parseSignalConfig({ MIN_RR: '2', TP_RR: '1.5,3,5', SL_MIN_DISTANCE: '1', SL_MAX_DISTANCE: '4' });
  assert.equal(c.tpRr[0], 2, 'TP1 target is raised to the minimum RR'); assert.equal(c.slMaxDistance, 4);
  assert.throws(() => parseSignalConfig({ TP_RR: '3,2,1' })); assert.throws(() => parseSignalConfig({ MIN_RR: 'abc' }));
  assert.throws(() => parseSignalConfig({ SL_MIN_DISTANCE: '5', SL_MAX_DISTANCE: '2' })); assert.throws(() => parseSignalConfig({ MIN_RR: '0.5' }));
});

test('position sizing: only with complete broker/account data, floored to the lot step, never rounded up past the risk', () => {
  const spec = { balance: 10_000, riskPct: 1, currency: 'USD', tickSize: 0.01, tickValue: 1, volumeMin: 0.01, volumeStep: 0.01, volumeMax: 50 };
  const r = positionSize(spec, 2.5)!;                       // risk 100 USD; loss/lot = 250 USD -> 0.4 lot
  assert.equal(r.lots, 0.4); assert.equal(r.actualRisk, 100); assert.equal(r.lossPerLot, 250);
  assert.equal(positionSize({ ...spec, tickValue: undefined }, 2.5), null);
  assert.equal(positionSize({ ...spec, currency: '' }, 2.5), null); assert.equal(positionSize(null, 2.5), null);
  assert.equal(positionSize({ ...spec, maxRiskAmount: 50 }, 2.5)!.lots, 0.2);
  const small = positionSize({ ...spec, balance: 100 }, 2.5)!; assert.equal(small.lots, null); assert.match(small.note!, /below one minimum lot/);
  assert.equal(positionSize({ ...spec, volumeStep: 0.1, volumeMin: 0.1 }, 2.5)!.lots, 0.4);
  const s = sig(generateSignal(input({ risk: spec }))); assert.ok(s.risk && s.risk.actualRisk! <= 100 + 1e-9);
});

test('trailing stop recommendation: breakeven after TP1, confirmed M5 swing after TP2, never loosens', () => {
  const m5 = retestCandles(bullEngulf); const pa = analyzeStructure(m5);
  const s = sig(generateSignal(input()));
  assert.deepEqual(trailRecommendation(s, 'TP1_HIT', pa, s.sl), { level: s.entryPrice, basis: 'breakeven after TP1' });
  assert.equal(trailRecommendation(s, 'TP1_HIT', pa, s.entryPrice), null, 'already at breakeven');
  const t2 = trailRecommendation(s, 'TP2_HIT', pa, s.entryPrice); assert.ok(t2 && t2.level > s.entryPrice && t2.level <= s.tp1);
  assert.equal(trailRecommendation(s, 'ACTIVE', pa, s.sl), null);
  const sellLike = { ...s, direction: 'SELL' as const, entryPrice: 100, tp1: 97 };
  assert.equal(trailRecommendation(sellLike, 'TP1_HIT', pa, 98), null, 'a SELL stop already below breakeven is never loosened');
  assert.deepEqual(trailRecommendation(sellLike, 'TP1_HIT', pa, 102), { level: 100, basis: 'breakeven after TP1' });
});

// ---------- fine-resolution touch counting ----------
const B = 100;
const nextBar = (c: Candle[], o: number, cl: number, upW = 0.1, dnW = 0.1) => { c.push(bar(c[c.length - 1].ts + 300, o, cl, 0.1, upW, dnW)); };
function sdScenario(): Candle[] {
  const lead = path([B + 10, B], 5); const t = lead[lead.length - 1].ts;
  const c = [...lead, bar(t + 300, B, B + 0.1, 0.1), bar(t + 600, B + 0.1, B - 0.05, 0.1), bar(t + 900, B, B + 4.5, 0.1)];
  for (const [o, cl] of [[104.5, 106], [106, 108], [108, 110], [110, 111.5], [111.5, 112]]) nextBar(c, o, cl);
  return c;
}
const pullTo = (c: Candle[], to: number) => { const l = c[c.length - 1].c; nextBar(c, l, (l + to) / 2 + 1); nextBar(c, (l + to) / 2 + 1, to + 0.2, 0.1, 0.1); };

test('fineTouches reproduces analyzeZones touch counting for an M5 zone on M5 candles', () => {
  const c = sdScenario();
  const checks: number[] = [];
  const probe = () => { const a = analyzeZones(c, 'M5'); const z = a.zones[0]; const f = fineTouches(z, c, 'M5', a.ctxRange); assert.equal(f.touchCount, z.touchCount); checks.push(z.touchCount); return { z, f }; };
  probe(); pullTo(c, 100.6); nextBar(c, 100.6, 100.4, 0.1, 0.5); nextBar(c, 100.4, 100.3, 0.1, 0.2); probe();
  for (const [o, cl] of [[100.3, 103], [103, 106], [106, 109], [109, 111]]) nextBar(c, o, cl);
  probe(); pullTo(c, 100.6); nextBar(c, 100.6, 100.4, 0.1, 0.5);
  const { z, f } = probe(); assert.equal(f.touchCount, 2); assert.equal(fineEntryEligibility(z, f).eligible, true);
  for (const [o, cl] of [[100.4, 103], [103, 106], [106, 109], [109, 111]]) nextBar(c, o, cl);
  pullTo(c, 100.6); nextBar(c, 100.6, 100.4, 0.1, 0.5);
  const third = probe(); assert.equal(third.f.touchCount, 3); assert.equal(fineEntryEligibility(third.z, third.f).code, 'TOUCH_THIRD_PLUS');
  assert.deepEqual(checks, [0, 1, 1, 2, 3]);
});

test('HTF zone separation scales with the zone timeframe (an H1 zone is not re-touched by M5 noise)', () => {
  const flat = (n: number, px: number, from: number): Candle[] => Array.from({ length: n }, (_, k) => bar(from + k * 300, px, px + (k % 2 ? 0.1 : -0.1), 0.1));
  const lead = flat(40, 108, T0);                                         // 40 M5 bars away: enough for an H1 zone's first touch (needs 36)
  const L = (pv: number[]) => path(pv, 8, 0.2, lead[lead.length - 1].ts + 300, 300);
  const h1 = demandZone({ id: 'H1:DEMAND:DBR:test', tf: 'H1', formedTs: T0 - 3600 }), m5z = demandZone();
  const shortLeave = [...lead, ...L([108, 100.6, 104, 100.6])];           // leaves for 8 M5 bars then returns
  assert.equal(fineTouches(h1, shortLeave, 'M5', 1.3).touchCount, 1, 'H1 zone: a short excursion is the same episode');
  assert.equal(fineTouches(m5z, shortLeave, 'M5', 1.3).touchCount, 2, 'M5 zone: the same excursion is a new episode');
  const t1 = [...lead, ...L([108, 100.6])]; const gap = flat(40, 108, t1[t1.length - 1].ts + 300);
  const back = path([108, 100.6], 8, 0.2, gap[gap.length - 1].ts + 300, 300);
  assert.equal(fineTouches(h1, [...t1, ...gap, ...back], 'M5', 1.3).touchCount, 2, 'a separation of >= 3 H1 bars starts a new H1-zone episode');
});

test('a close beyond the distal edge invalidates the zone for entry purposes', () => {
  const c = retestCandles(bullEngulf); c.push(bar(c[c.length - 1].ts + 300, 100.5, 99.0, 0.1));
  const f = fineTouches(demandZone(), c, 'M5', 1.3); assert.ok(f.invalidatedTs); assert.equal(fineEntryEligibility(demandZone(), f).code, 'ZONE_NOT_ACTIVE');
});

test('touch history must be complete: zones older than the M5 window or spanning a data gap are not tradable', () => {
  const m5 = retestCandles(bullEngulf);
  const old = demandZone({ formedTs: T0 - 10 * 3600 });                 // formed before the first loaded M5 candle
  assert.equal(nt(generateSignal(input({ zones: { M5: [old] } }))).code, 'TOUCH_HISTORY_INCOMPLETE');
  const gap = nt(generateSignal(input({ m5Gaps: [T0 + 5 * 300] })));
  assert.equal(gap.code, 'TOUCH_HISTORY_GAP');
  assert.equal(sig(generateSignal(input({ m5Gaps: [T0 - 600] }))).kind, 'SIGNAL', 'a gap before the zone formed does not matter');
  assert.equal(m5.length > 20, true);
});

test('unknown spread is disclosed rather than assumed to be zero', () => {
  const s = sig(generateSignal(input({ spread: undefined })));
  assert.ok(s.cautions.some((c) => /spread unknown/.test(c)));
});
