import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { DEFAULT_CFG, prepare, signalAt, toBars, type EngineCfg, type SymbolRules } from '../src/engine/noar.ts';
import { synth } from './synth.ts';

const require = createRequire(import.meta.url);
const V62 = require('./fixtures/v62-engine.cjs');   // the NOARSignal v62 engine, unchanged: the reference this engine was ported from

/** With the v7 strategy layer switched off, the port must make exactly the same decisions as v62 on the same bars. */
test('port reproduces v62 decisions bar by bar (strategy layer off)', () => {
  const candles = synth(5200, { seed: 11 }), bars = toBars(candles);
  const cfg: EngineCfg = { ...DEFAULT_CFG, m15Zones: false, mainTrendGate: false, chaseAtr: 0, ctExtra: 10, maxCostR: 0.065, minScore: 40, block: [] };
  const rules: SymbolRules = { kind: 'crypto', risk: { mode: 'structure' }, costPct: 0.00003, digits: 2 };
  Object.assign(V62.CFG, { block: [], minScore: 40, maxCostR: 0.065, spreadPct: 0.00003 });
  const a = V62.prepare({ m5: bars }, { kind: 'crypto' }), b = prepare(bars, rules, cfg);
  let signals = 0, compared = 0;
  for (let i = 150; i < bars.length - 1; i++) {
    const x = V62.signalAt(a, i, { zoneLast: [], coolUntil: 0, killUntil: 0 }), y = signalAt(b, i, { zoneLast: [] });
    compared++;
    if (x.dir) {
      signals++;
      assert.equal(y.status, 'signal', `bar ${i}: v62 signals ${x.dir} but port says ${y.status}`);
      const d = y.d!;
      assert.equal(d.dir, x.dir, `bar ${i} dir`); assert.equal(d.score, x.score, `bar ${i} score`); assert.equal(d.strat, x.strat, `bar ${i} strat`);
      for (const k of ['entry', 'sl', 'tp1', 'tp2'] as const) assert.ok(Math.abs((d as any)[k] - x[k]) < 1e-9, `bar ${i} ${k}: ${(d as any)[k]} vs ${x[k]}`);
    } else assert.notEqual(y.status, 'signal', `bar ${i}: port signals ${y.d?.dir} but v62 says ${x.status}`);
  }
  assert.ok(signals >= 20, `need a meaningful sample of signals, got ${signals} in ${compared} bars`);
});

test('gold fixed points mode matches v62 (SL 1000 / TP1 500 / TP2 1000 points, 1 point = 0.01)', () => {
  const bars = toBars(synth(4200, { seed: 5 }));
  const cfg: EngineCfg = { ...DEFAULT_CFG, m15Zones: false, mainTrendGate: false, chaseAtr: 0, ctExtra: 10, maxCostR: 0.065, minScore: 40, block: [] };
  const rules: SymbolRules = { kind: 'fx', risk: { mode: 'points', slDist: 10, tp1Dist: 5, tp2Dist: 10, minRoom: 2 }, costPct: 0.00003, digits: 2 };
  Object.assign(V62.CFG, { block: [], minScore: 40, maxCostR: 0.065, spreadPct: 0.00003 });
  const a = V62.prepare({ m5: bars }, { kind: 'fx', point: 0.01 }), b = prepare(bars, rules, cfg);
  let signals = 0;
  for (let i = 150; i < bars.length - 1; i++) {
    const x = V62.signalAt(a, i, { zoneLast: [], coolUntil: 0, killUntil: 0 }), y = signalAt(b, i, { zoneLast: [] });
    if (x.dir) { signals++; assert.equal(y.status, 'signal', `bar ${i}`); assert.equal(y.d!.dir, x.dir); assert.ok(Math.abs(y.d!.risk - 10) < 1e-9); assert.ok(Math.abs(Math.abs(y.d!.tp1 - y.d!.entry) - 5) < 1e-9); assert.ok(Math.abs(Math.abs(y.d!.tp2 - y.d!.entry) - 10) < 1e-9); }
    else assert.notEqual(y.status, 'signal', `bar ${i}`);
  }
  assert.ok(signals >= 10, `signals: ${signals}`);
});
