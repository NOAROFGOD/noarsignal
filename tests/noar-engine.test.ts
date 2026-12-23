import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CFG, generateSignal, prepare, signalAt, toBars } from '../src/engine/noar.ts';
import { buildRules } from '../src/engine/config.ts';
import { analyseRange, type BtParams, type Recent } from '../src/backtest/sim.ts';
import { synth } from './synth.ts';

const rules = buildRules('BTCUSD', { TP_RR: '0.5,1', COST_SPREAD: '0.3', COST_SLIPPAGE: '0.1' }, 3500);
const candles = synth(4200, { seed: 21 });

test('engine is causal: the decision at bar i is identical with or without the bars after it', () => {
  const full = prepare(toBars(candles), rules);
  let signals = 0;
  for (const i of [900, 1400, 1900, 2500, 3100, 3600]) {
    const cut = prepare(toBars(candles.slice(0, i + 1)), rules);
    for (let k = i - 30; k <= i; k++) { const a = signalAt(full, k, { zoneLast: [] }), b = signalAt(cut, k, { zoneLast: [] }); assert.equal(a.status, b.status, `bar ${k} (cut at ${i})`); if (a.d) { signals++; assert.equal(a.d.score, b.d!.score); assert.equal(a.d.entry, b.d!.entry); } }
  }
  assert.ok(signals >= 0);
});

test('volatility stop stays inside its percent clamp, TP1 is 0.5R and TP2 is 1R; no chasing past the zone', () => {
  const ctx = prepare(toBars(candles), rules); const seen: number[] = [];
  for (let i = 200; i < candles.length - 1; i++) {
    const r = signalAt(ctx, i, { zoneLast: [] }); if (!r.d) continue; seen.push(i); const d = r.d;
    assert.ok(d.risk >= candles[i].c * 0.003 - 0.02 && d.risk <= candles[i].c * 0.015 + 0.02, `risk ${d.risk}`); assert.ok(Math.abs(Math.abs(d.tp1 - d.entry) - d.risk * 0.5) < 0.02); assert.ok(Math.abs(Math.abs(d.tp2 - d.entry) - d.risk) < 0.02);
    assert.equal(d.dir > 0, d.sl < d.entry, 'stop is on the losing side'); assert.equal(d.dir > 0, d.tp1 > d.entry);
    const px = candles[i].c, a = ctx.atr[i]; if (d.dir > 0) assert.ok(px - d.zone.hi <= DEFAULT_CFG.chaseAtr * a + 1e-9, 'BUY candle closed within 1 ATR of the zone'); else assert.ok(d.zone.lo - px <= DEFAULT_CFG.chaseAtr * a + 1e-9);
  }
  assert.ok(seen.length >= 10, `expected many signals on 4,200 bars, got ${seen.length}`);
});

test('counter-trend signals only come from a key H1 / H4 zone and carry the short hold', () => {
  const ctx = prepare(toBars(candles), rules); let ct = 0, wt = 0;
  for (let i = 200; i < candles.length - 1; i++) {
    const d = signalAt(ctx, i, { zoneLast: [] }).d; if (!d) continue;
    if (d.counterTrend) { ct++; assert.ok(d.zone.tf === 'H1' || d.zone.tf === 'H4'); assert.ok(d.zone.strength >= DEFAULT_CFG.ctMinZone); assert.equal(d.hold, DEFAULT_CFG.ctHoldBars); assert.equal(d.mainTrend, -d.dir); }
    else { wt++; assert.equal(d.hold, DEFAULT_CFG.holdBars); }
  }
  assert.ok(wt > 0);
});

test('discipline: no hedging, no averaging, zone cooldown', () => {
  const ctx = prepare(toBars(candles), rules); let hit: number | null = null, dir: 1 | -1 = 1;
  for (let i = 200; i < candles.length - 1 && hit == null; i++) { const d = signalAt(ctx, i, { zoneLast: [] }).d; if (d) { hit = i; dir = d.dir; } }
  assert.ok(hit != null); const i = hit!, asOf = candles[i].ts + 300, base = { symbol: 'BTCUSD', bars: [], ctx, index: i, asOfTs: asOf, rules: rules, data: { ok: true } };
  const free = generateSignal(base); assert.equal(free.kind, 'SIGNAL'); const e = (free as { entryPrice: number }).entryPrice;
  const opp = generateSignal({ ...base, openSignals: [{ direction: dir > 0 ? 'SELL' : 'BUY', entryPrice: e }] }); assert.equal((opp as { code: string }).code, 'NO_HEDGING');
  const worse = generateSignal({ ...base, openSignals: [{ direction: dir > 0 ? 'BUY' : 'SELL', entryPrice: e + dir * 3 }] }); assert.equal((worse as { code: string }).code, 'NO_AVERAGING');
  const better = generateSignal({ ...base, openSignals: [{ direction: dir > 0 ? 'BUY' : 'SELL', entryPrice: e - dir * 3 }] }); assert.equal(better.kind, 'SIGNAL', 'adding at an equal or better price is allowed: many positions are fine');
  const sig = free as { zmid: number }; const cool = generateSignal({ ...base, recentSignals: [{ zmid: sig.zmid, candleTs: candles[i].ts - 600 }] }); assert.equal(cool.kind, 'NO_TRADE');
});

test('backtest replay: many trades, each resolved by the tracker, win rate consistent with the counts', () => {
  const p: BtParams = { symbol: 'BTCUSD', cfg: DEFAULT_CFG, rules, spread: 0.3, slippage: 0.1, sessions: null, maxHoldBars: 288 };
  const recent: Recent[] = [], stats = { analysed: 0, noTrade: 0, skippedSession: 0 };
  const out = analyseRange(candles, candles[300].ts, candles[candles.length - 400].ts, p, recent, null, stats);
  const t = out.trades; assert.ok(t.length >= 30, `trades ${t.length}`);
  const wins = t.filter((x) => x.maxTp >= 1).length, losses = t.filter((x) => x.maxTp === 0 && x.state === 'SL_HIT').length;
  assert.ok(wins > 0 && losses > 0); assert.ok(wins + losses <= t.length);
  // never both sides at once: while a trade is open, no signal in the opposite direction
  for (const a of t) for (const b of t) if (a !== b && a.sig.direction !== b.sig.direction && b.sig.candleTs > a.sig.candleTs && (a.closedAt == null || b.sig.candleTs + 300 < a.closedAt)) assert.fail('opened an opposite trade while one was open');
});
