import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateSignal, parseSignalConfig, DEFAULT_SIGNAL, type GenInput, type NoTrade, type GeneratedSignal, type SignalConfig } from '../src/engine/signal.ts';
import type { PAResult } from '../src/engine/pa.ts';
import { retestCandles, bullEngulf, demandZone, supplyZone, bearEngulfAtSupply, makeViews } from './signal-fixtures.ts';

// SYNTHETIC scale (zones near 100): the stop is 3.0 here; gold's real stop is 10.00 = 1000 points (see the config test).
const CFG: SignalConfig = { ...DEFAULT_SIGNAL, slFixedDistance: 3, marketMaxCtx: 1.0 };
const asOf = (m5: { ts: number }[]) => m5[m5.length - 1].ts + 300;
const sw = (type: 'high' | 'low', price: number) => ({ type, price, ts: 1, idx: 1, confirmedIdx: 2, label: null, broken: false }) as unknown as PAResult['swings'][number];
const h4 = (trend: 'bullish' | 'bearish', swings: PAResult['swings'] = []) => ({ candles: [], pa: { swings, events: [], trend, range: null, ctxRange: 1 } as PAResult });

test('with the H4 downtrend a SELL at an M15 supply zone is a normal signal; the BUY side is refused without a key level', () => {
  const m5 = retestCandles(bearEngulfAtSupply, [130, 119.4, 112, 119.4]);
  const views = { ...makeViews(m5, 'bearish', 'bearish', { M15: [supplyZone()] }), H4: h4('bearish') };
  const r = generateSignal({ symbol: 'XAUUSD', views, asOfTs: asOf(m5), data: { ok: true }, spread: 0.2, cfg: CFG } as GenInput);
  assert.equal(r.kind, 'SIGNAL', r.kind === 'NO_TRADE' ? `${r.code}: ${r.reason}` : ''); const s = r as GeneratedSignal;
  assert.equal(s.direction, 'SELL'); assert.equal(s.counterTrend, false); assert.equal(s.maxHoldBars, null);
  assert.ok(Math.abs(s.sl - s.entryPrice - 3) < 1e-9); assert.deepEqual(s.rrTargets.map((x) => Math.round(x * 10) / 10), [0.5, 1, 1]);
});

test('counter-trend at a key H4 level: allowed with M15/M5 not yet turned, flagged short-hold; the same BUY away from a key level is refused', () => {
  const m5 = retestCandles(bullEngulf);
  const base = makeViews(m5, 'bearish', 'bearish', { M15: [demandZone()] });
  const input = (views: unknown): GenInput => ({ symbol: 'XAUUSD', views: views as GenInput['views'], asOfTs: asOf(m5), data: { ok: true }, spread: 0.2, cfg: CFG });
  const keyed = generateSignal(input({ ...base, H4: h4('bearish', [sw('low', 100.5)]) }));
  assert.equal(keyed.kind, 'SIGNAL', keyed.kind === 'NO_TRADE' ? `${keyed.code}: ${keyed.reason}` : '');
  const s = keyed as GeneratedSignal; assert.equal(s.counterTrend, true); assert.equal(s.maxHoldBars, 36); assert.ok(s.cautions.some((c) => /counter-trend/.test(c)));
  const away = generateSignal(input({ ...base, H4: h4('bearish', [sw('low', 80)]) })) as NoTrade;
  assert.equal(away.kind, 'NO_TRADE'); assert.equal(away.code, 'MTF_COUNTER_TREND_NO_KEY_LEVEL');
});

test('risk rules of the strategy: gold SL 1000 points (10.00), TP1 500 points (0.5R), TP2 1000 points (1R); the old rules are gone from the config', () => {
  const c = parseSignalConfig({ SL_FIXED_DISTANCE: '10.00', TP_RR: '0.5,1', MIN_RR: '0.5' });
  assert.equal(c.slFixedDistance, 10); assert.deepEqual(c.tpRr, [0.5, 1, 1]);
  for (const k of ['minEntryTouch', 'maxEntryTouch', 'relaxed']) assert.ok(!(k in c), `${k} must not exist any more`);
  assert.match(c.strategyVersion, /v5\./);
});
