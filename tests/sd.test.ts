import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeZones, fineEntryEligibility, fineTouches, freshness, rankZones, primaryZones, distanceFromPrice, zoneRow, type SDZone } from '../src/engine/sd.ts';
import { path, bar } from './helpers.ts';
import type { Candle } from '../src/types.ts';

const B = 100;
/** Touch-window eligibility on M5 candles (strategy default: touches 1..3). */
const elig = (c: Candle[], min = 1, max = 3) => { const a = analyzeZones(c, 'M5'); const z = a.zones[0]; return fineEntryEligibility(z, fineTouches(z, c, 'M5', a.ctxRange), min, max); };
/** leg-in (5 bars) -> 2-bar base near B -> big departure bar. SYNTHETIC. Returns candles ending on the departure bar. */
function formation(legIn: 'up' | 'down', legOut: 'up' | 'down'): Candle[] {
  const lead = legIn === 'down' ? path([B + 10, B], 5) : path([B - 10, B], 5);
  const mkT = () => lead[lead.length - 1].ts;
  const b1 = bar(mkT() + 300, B, B + 0.1, 0.1), b2 = bar(mkT() + 600, B + 0.1, B - 0.05, 0.1);
  const dep = legOut === 'up' ? bar(mkT() + 900, B, B + 4.5, 0.1) : bar(mkT() + 900, B, B - 4.5, 0.1);
  return [...lead, b1, b2, dep];
}
const next = (c: Candle[], o: number, cl: number, upW = 0.1, dnW = 0.1) => { c.push(bar(c[c.length - 1].ts + 300, o, cl, 0.1, upW, dnW)); };

test('all four patterns classify to the right side', () => {
  const cases: Array<['up' | 'down', 'up' | 'down', string, string]> = [
    ['up', 'up', 'RBR', 'DEMAND'], ['down', 'down', 'DBD', 'SUPPLY'], ['up', 'down', 'RBD', 'SUPPLY'], ['down', 'up', 'DBR', 'DEMAND']];
  for (const [i, o, pat, side] of cases) {
    const z = analyzeZones(formation(i, o), 'M5').zones;
    assert.equal(z.length, 1, `${pat} count`); assert.equal(z[0].pattern, pat); assert.equal(z[0].side, side);
    assert.equal(z[0].baseCount, 2); assert.ok(z[0].departureStrength > 1);
  }
});

test('boundaries follow the formation (reversal includes the leg-in turning bar, continuation does not)', () => {
  const dbr = analyzeZones(formation('down', 'up'), 'M5').zones[0];
  const rbr = analyzeZones(formation('up', 'up'), 'M5').zones[0];
  assert.ok(dbr.top > dbr.bottom && rbr.top > rbr.bottom);
  assert.ok(Math.abs(dbr.top - (B + 0.1)) < 0.011);          // proximal = top of base bodies
  assert.ok(dbr.bottom <= B - 0.15);                          // distal = lowest low (leg-in bar low 99.8 for reversal)
  assert.ok(dbr.bottom < rbr.bottom + 1e-9);                  // reversal zone reaches at least as far as the continuation one
});

test('no zone without a real departure or without a base', () => {
  const weak = formation('down', 'up'); weak[weak.length - 1] = bar(weak[weak.length - 1].ts, B, B + 0.5, 0.1);
  assert.equal(analyzeZones(weak, 'M5').zones.length, 0);
  assert.equal(analyzeZones(path([110, 100, 112], 5), 'M5').zones.length, 0);   // straight legs, no consolidation
});

/** demand zone, then rally away, retests in separate episodes */
function scenario(): Candle[] {
  const c = formation('down', 'up');                       // zone top ~100.1, bottom ~99.8
  for (const [o, cl] of [[104.5, 106], [106, 108], [108, 110], [110, 111.5], [111.5, 112]]) next(c, o, cl);
  return c;
}
const pull = (c: Candle[], to: number) => { // two bars down into `to`
  const l = c[c.length - 1].c; next(c, l, (l + to) / 2 + 1); next(c, (l + to) / 2 + 1, to + 0.2, 0.1, 0.1);
};

test('touch counting: first touch recorded, same-episode candles count once, entries on touches 1-3 (strict 2..2 and 1..2 windows are configurable)', () => {
  const c = scenario(); assert.equal(analyzeZones(c, 'M5').zones[0].touchCount, 0);
  assert.equal(freshness(analyzeZones(c, 'M5').zones[0]), 'FRESH');
  pull(c, 100.6);                                    // into the zone (low reaches ~100.5 <= top? make it enter)
  next(c, 100.6, 100.4, 0.1, 0.5);                   // dips inside the zone (low ~99.9)
  next(c, 100.4, 100.3, 0.1, 0.2);                   // another candle in the SAME episode
  let z = analyzeZones(c, 'M5').zones[0];
  assert.equal(z.touchCount, 1); assert.equal(elig(c).eligible, true, 'touch 1 is tradable by default'); assert.equal(elig(c, 2, 2).code, 'TOUCH_FIRST');
  // leave for 4 bars, > 1 context range away
  for (const [o, cl] of [[100.3, 103], [103, 106], [106, 109], [109, 111]]) next(c, o, cl);
  z = analyzeZones(c, 'M5').zones[0];
  assert.equal(z.touchCount, 1); assert.ok(z.reactions >= 1);
  pull(c, 100.6); next(c, 100.6, 100.4, 0.1, 0.5);   // second touch
  z = analyzeZones(c, 'M5').zones[0];
  assert.equal(z.touchCount, 2); assert.equal(z.status, 'ACTIVE');
  const e = elig(c); assert.equal(e.eligible, true, e.reason); assert.equal(elig(c, 2, 2).eligible, true);
  for (const [o, cl] of [[100.4, 103], [103, 106], [106, 109], [109, 111]]) next(c, o, cl);
  pull(c, 100.6); next(c, 100.6, 100.4, 0.1, 0.5);   // third touch
  z = analyzeZones(c, 'M5').zones[0];
  assert.equal(z.touchCount, 3); assert.equal(elig(c).eligible, true, 'touch 3 is still inside the default window'); assert.equal(elig(c, 1, 2).code, 'TOUCH_THIRD_PLUS');
  assert.equal(freshness(z), 'WORN');
});

test('leaving the zone only briefly and coming back is the same episode, not a new touch', () => {
  const c = scenario(); pull(c, 100.6); next(c, 100.6, 100.4, 0.1, 0.5);
  next(c, 100.4, 101.6);                               // one bar out
  next(c, 101.6, 100.5, 0.1, 0.8);                     // back in
  assert.equal(analyzeZones(c, 'M5').zones[0].touchCount, 1);
});

test('a close beyond the distal edge invalidates the zone; nothing counts afterwards', () => {
  const c = scenario(); pull(c, 100.6); next(c, 100.6, 100.4, 0.1, 0.5);
  next(c, 100.4, 98.9, 0.1, 0.1);                      // closes below bottom (~99.8)
  let z = analyzeZones(c, 'M5').zones[0];
  assert.equal(z.status, 'INVALIDATED'); assert.equal(z.invalidationReason, 'CLOSE_BEYOND_DISTAL');
  const before = z.touchCount;
  for (const [o, cl] of [[98.9, 103], [103, 106], [106, 109], [109, 111]]) next(c, o, cl);
  pull(c, 100.6);
  z = analyzeZones(c, 'M5').zones[0];
  assert.equal(z.touchCount, before); assert.equal(elig(c).eligible, false);
});

test('a wick through the distal edge that closes back inside does not invalidate', () => {
  const c = scenario(); pull(c, 100.6);
  next(c, 100.6, 100.0, 0.1, 1.2);                     // low ~98.7 but close 100.0 inside the zone
  assert.equal(analyzeZones(c, 'M5').zones[0].status, 'ACTIVE');
});

test('expiry by age', () => {
  const c = scenario();
  const z = analyzeZones(c, 'M5', { maxBase: 6, baseBodyCtx: 0.6, baseRangeCtx: 2, legInCtx: 0.75, departBodyCtx: 1.2, sepBars: 3, sepDistCtx: 1, maxAgeBars: 3, period: 14 }).zones[0];
  assert.equal(z.status, 'EXPIRED');
});

test('prefix property: zones and touches depend only on past candles', () => {
  const c = scenario(); pull(c, 100.6); next(c, 100.6, 100.4, 0.1, 0.5);
  for (const [o, cl] of [[100.4, 103], [103, 106], [106, 109], [109, 111]]) next(c, o, cl);
  pull(c, 100.6); next(c, 100.6, 100.4, 0.1, 0.5);
  const full = analyzeZones(c, 'M5').zones;
  for (let n = 12; n <= c.length; n++) {
    const p = analyzeZones(c.slice(0, n), 'M5').zones; const lastTs = c[n - 1].ts;
    assert.deepEqual(p.map((z) => z.id), full.filter((z) => z.formedIdx < n).map((z) => z.id), `ids n=${n}`);
    for (const z of p) {
      const f = full.find((x) => x.id === z.id)!;
      assert.deepEqual(z.touches.map((t) => t.firstTs), f.touches.filter((t) => t.firstTs <= lastTs).map((t) => t.firstTs), `touches n=${n}`);
    }
  }
});

const Z = (o: Partial<SDZone>): SDZone => ({ id: 'z', tf: 'M5', pattern: 'DBR', side: 'DEMAND', top: 101, bottom: 100, baseCount: 2, departureStrength: 2, formedIdx: 1, formedTs: 1, touchCount: 0, touches: [], reactions: 0, status: 'ACTIVE', ...o });
test('overlapping zones are ranked deterministically; shadowed ones reported', () => {
  const h1 = Z({ id: 'h1', tf: 'H1' }), m5 = Z({ id: 'm5', tf: 'M5', departureStrength: 9 }), far = Z({ id: 'far', top: 120, bottom: 119 });
  const r = rankZones([m5, far, h1], 'range'); assert.equal(r[0].id, 'h1');
  const pz = primaryZones([m5, h1, far], 'range');
  assert.deepEqual(pz.primary.map((z) => z.id).sort(), ['far', 'h1']); assert.deepEqual(pz.shadowed, ['m5']);
  const sup = Z({ id: 'sup', side: 'SUPPLY', tf: 'M5' }), dem = Z({ id: 'dem', side: 'DEMAND', tf: 'M5' });
  assert.equal(rankZones([sup, dem], 'bearish')[0].id, 'sup'); assert.equal(rankZones([sup, dem], 'bullish')[0].id, 'dem');
  assert.equal(rankZones([Z({ id: 'dead', status: 'INVALIDATED', tf: 'H1' }), m5], 'range')[0].id, 'm5');
});
test('distance and DB row mapping', () => {
  const z = Z({}); assert.equal(distanceFromPrice(z, 105), 4); assert.equal(distanceFromPrice(z, 100.5), 0); assert.equal(distanceFromPrice(z, 98), 2);
  const row = zoneRow(z, 'XAUUSD', 'v1'); assert.equal(row.side, 'DEMAND'); assert.equal(row.strategy_version, 'v1'); assert.equal(row.invalidated_ts, null);
});

test('rankZones: H4 alignment outweighs H1 alignment; a minor S/R level ranks below a real zone', () => {
  const z = (id: string, side: 'DEMAND' | 'SUPPLY', pattern: any = 'DBR') => ({ id, tf: 'M15', pattern, side, top: 2, bottom: 1, baseCount: 1, departureStrength: 2, formedIdx: 1, formedTs: 1, touchCount: 0, touches: [], reactions: 0, status: 'ACTIVE' }) as any;
  const buy = z('buy', 'DEMAND'), sell = z('sell', 'SUPPLY', 'RBD');
  assert.equal(rankZones([buy, sell], 'bullish', 'bearish')[0].id, 'sell');       // H4 bearish (x2) beats H1 bullish (x1)
  assert.equal(rankZones([buy, sell], 'bullish')[0].id, 'buy');                    // without H4 the old order holds
  assert.equal(rankZones([z('sr', 'DEMAND', 'SR'), buy], 'bullish')[0].id, 'buy');
});
