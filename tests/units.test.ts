import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAnalytics, computeBySymbol, pnlPips, unitOf, type SigRow } from '../src/lib/analytics.ts';

const row = (o: Partial<SigRow>): SigRow => ({ id: Math.random().toString(36), symbol: 'BTCUSD', tf: 'M5', direction: 'BUY', entry_type: 'MARKET', entry_high: 2000, sl: 1995, tp1: 2007.5, rr: 1.5, state: 'TP1_HIT', max_tp: 1, entry_ts: 1, created_at: 1, ...o });

test('points: 1 BTC point is 1.00 USD', () => {
  assert.equal(unitOf('BTCUSD').pip, 1); assert.equal(unitOf('BTCUSD').unit, 'points');
});

test('a win is the target distance and a loss is minus the stop distance, in points', () => {
  const win = row({ entry_high: 46000, sl: 45800, tp1: 46300 });
  assert.ok(Math.abs(pnlPips(win)! - 300) < 1e-6);
  const loss = row({ entry_high: 46000, sl: 45800, tp1: 46300, state: 'SL_HIT', max_tp: 0 });
  assert.ok(Math.abs(pnlPips(loss)! + 200) < 1e-6);
});

test('open / not filled signals have no profit', () => {
  assert.equal(pnlPips(row({ state: 'ACTIVE', max_tp: 0 })), null);
  assert.equal(pnlPips(row({ state: 'EXPIRED', max_tp: 0, entry_ts: null })), null);
});

test('win rate and profit per symbol', () => {
  const w = () => row({ entry_high: 46000, sl: 45800, tp1: 46300 });
  const rows = [w(), w(), row({ entry_high: 46000, sl: 45800, tp1: 46300, state: 'SL_HIT', max_tp: 0 })];
  const [btc] = computeBySymbol(rows);
  assert.equal(btc.symbol, 'BTCUSD'); assert.ok(Math.abs(btc.winRate! - 2 / 3) < 1e-9); assert.ok(Math.abs(btc.netPips - 400) < 1e-6);
  const all = computeAnalytics(rows);
  assert.equal(all.mixedSymbols, false); assert.ok(all.slDistribution.slDistancePrice);
});
