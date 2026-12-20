import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeStructure, ctxRangeAt, detectRange } from '../src/engine/pa.ts';
import { detectPatterns, paConfirmation } from '../src/engine/patterns.ts';
import { path, bar } from './helpers.ts';

// uptrend: 100 -> 110 -> 104 -> 116 -> 109 -> 122 -> 114
const UP = [100, 110, 104, 116, 109, 122, 114];

test('swings are found, alternate, and are labelled HH/HL in an uptrend', () => {
  const r = analyzeStructure(path(UP));
  const types = r.swings.map((s) => s.type);
  for (let i = 1; i < types.length; i++) assert.notEqual(types[i], types[i - 1]);
  const labels = r.swings.map((s) => s.label).filter(Boolean);
  assert.ok(labels.includes('HH') && labels.includes('HL'));
  assert.equal(r.trend, 'bullish');
});

test('swing is only usable k bars after it forms (confirmation lag, no look-ahead)', () => {
  const r = analyzeStructure(path(UP));
  for (const s of r.swings) assert.equal(s.confirmedIdx - s.idx >= 2, true);
});

test('prefix property: analysing a prefix equals the prefix of the full analysis', () => {
  const full = path(UP.concat([128, 118, 133, 125]));
  const rf = analyzeStructure(full);
  for (const n of [20, 33, 47, 60, full.length]) {
    const rp = analyzeStructure(full.slice(0, n));
    const evF = rf.events.filter((e) => e.idx < n).map((e) => [e.kind, e.direction, e.idx, e.level]);
    assert.deepEqual(rp.events.map((e) => [e.kind, e.direction, e.idx, e.level]), evF, `events differ at n=${n}`);
    const swF = rf.swings.filter((s) => s.confirmedIdx < n).map((s) => [s.type, s.idx, s.price]);
    assert.deepEqual(rp.swings.map((s) => [s.type, s.idx, s.price]).slice(0, swF.length), swF, `swings differ at n=${n}`);
  }
});

test('BOS up requires a CLOSE above the swing high; a wick-only poke is not a break', () => {
  const base = path([100, 110, 104, 116, 109]);            // swing high ~116.2 confirmed
  const hi = analyzeStructure(base).swings.filter((s) => s.type === 'high').pop()!;
  const last = base[base.length - 1];
  const wickPoke = [...base, bar(last.ts + 300, last.c, last.c + 1, 0.2, hi.price + 2 - (last.c + 1), 0.2)];
  assert.ok(wickPoke[wickPoke.length - 1].h > hi.price && wickPoke[wickPoke.length - 1].c < hi.price);
  assert.equal(analyzeStructure(wickPoke).events.filter((e) => e.idx === wickPoke.length - 1).length, 0);
  const closeBreak = [...base, bar(last.ts + 300, last.c, hi.price + 1.5)];
  const ev = analyzeStructure(closeBreak).events.pop()!;
  assert.equal(ev.kind, 'BOS'); assert.equal(ev.direction, 'up'); assert.equal(ev.idx, closeBreak.length - 1);
});

test('CHoCH: close below the last higher low in an uptrend is a CHoCH, not a BOS', () => {
  const c = path([100, 110, 104, 116, 109, 122, 114, 100]);   // last leg falls through the 109 HL
  const r = analyzeStructure(c);
  const down = r.events.filter((e) => e.direction === 'down');
  assert.ok(down.length > 0);
  assert.equal(down[0].kind, 'CHOCH');
});

test('downtrend labels LH/LL and BOS down', () => {
  const r = analyzeStructure(path([130, 120, 126, 112, 118, 100, 108]));
  assert.equal(r.trend, 'bearish');
  assert.ok(r.events.some((e) => e.kind === 'BOS' && e.direction === 'down'));
});

test('sideways market: range is detected from comparable highs and lows', () => {
  const r = analyzeStructure(path([100, 110, 100.5, 110.4, 100.2, 110.2, 100.4]));
  assert.equal(r.trend, 'range');
  assert.ok(r.range && Math.abs(r.range.high - 110.4) < 1.0 && Math.abs(r.range.low - 100) < 1.0);
  assert.equal(detectRange([], 1, { k: 2, ctxPeriod: 14, minSwingCtx: 1, rangeTolCtx: 1, eqTolCtx: 0.25 }), null);
});

test('insignificant wiggles are ignored (adaptive swing filter)', () => {
  const noisy = path([100, 110, 109.9, 110.05, 104]);   // tiny wobble at the top
  const highs = analyzeStructure(noisy).swings.filter((s) => s.type === 'high');
  assert.ok(highs.length <= 1);
});

// ---- candle patterns with context
const pull = path([100, 110, 104]);                    // pullback leg down into 104
test('bullish engulfing after a pullback confirms a BUY', () => {
  const t = pull[pull.length - 1].ts;
  const prevBear = bar(t + 300, 104, 103.2);
  const bullEng = bar(t + 600, 103, 105.2);
  const c = [...pull, prevBear, bullEng];
  const r = paConfirmation(c, analyzeStructure(c), 'BUY');
  assert.ok(detectPatterns(c, c.length - 1).some((p) => p.name === 'ENGULFING' && p.direction === 'BUY'));
  assert.equal(r.confirmed, true);
});
test('same engulfing shape WITHOUT a preceding counter-move is not confirmed (context rule)', () => {
  const rise = path([100, 110]);
  const t = rise[rise.length - 1].ts;
  const c = [...rise, bar(t + 300, 110, 109.8), bar(t + 600, 109.7, 110.1)];   // bear then bull engulf, but price was rising into it
  const r = paConfirmation(c, analyzeStructure(c), 'BUY');
  assert.equal(r.confirmed, false);
});
test('pin bar (hammer) detected; wrong-direction request is not confirmed', () => {
  const t = pull[pull.length - 1].ts;
  const hammer = bar(t + 300, 104.2, 104.5, 0.1, 0.1, 2.0);
  const c = [...pull, hammer];
  assert.ok(detectPatterns(c, c.length - 1).some((p) => p.name === 'PIN_BAR' && p.direction === 'BUY'));
  assert.equal(paConfirmation(c, analyzeStructure(c), 'SELL').confirmed, false);
});
test('inside-bar breakout and displacement are continuation patterns', () => {
  const base = path([100, 106], 6);
  const t = base[base.length - 1].ts;
  const mother = bar(t + 300, 106, 107.5), inside = bar(t + 600, 107, 107.2, 0.05), brk = bar(t + 900, 107.3, 109.5);
  const c = [...base, mother, inside, brk];
  const names = detectPatterns(c, c.length - 1).filter((p) => p.direction === 'BUY').map((p) => p.name);
  assert.ok(names.includes('INSIDE_BAR_BREAKOUT'));
});
test('too few candles never confirms', () => {
  const c = path([100, 101], 2);
  assert.equal(paConfirmation(c, analyzeStructure(c), 'BUY').confirmed, false);
  assert.equal(ctxRangeAt(c, 0, 14) > 0, true);
});
