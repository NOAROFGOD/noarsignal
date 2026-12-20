import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAnalytics, computeBySymbol, pnlPips, unitOf, type SigRow } from '../src/lib/analytics.ts';

const row = (o: Partial<SigRow>): SigRow => ({ id: Math.random().toString(36), symbol: 'XAUUSD', tf: 'M5', direction: 'BUY', entry_type: 'MARKET', entry_high: 2000, sl: 1995, tp1: 2007.5, rr: 1.5, state: 'TP1_HIT', max_tp: 1, entry_ts: 1, created_at: 1, ...o });

test('pip sizes: gold 0.10, BTC 1.00, EURUSD 0.0001', () => {
  assert.equal(unitOf('XAUUSD').pip, 0.1); assert.equal(unitOf('BTCUSD').pip, 1); assert.equal(unitOf('EURUSD').pip, 0.0001);
});

test('the same R-multiple is a different number of pips in each market', () => {
  const gold = row({ symbol: 'XAUUSD', entry_high: 2000, sl: 1995, tp1: 2007.5 });                    // risk 5.0 $, win 7.5 $ = 75 pips
  const btc = row({ symbol: 'BTCUSD', entry_high: 46000, sl: 45800, tp1: 46300 });                    // risk 200, win 300 = 300 points
  const eur = row({ symbol: 'EURUSD', entry_high: 1.1, sl: 1.0990, tp1: 1.1015 });                    // risk 10 pips, win 15 pips
  assert.ok(Math.abs(pnlPips(gold)! - 75) < 1e-6);
  assert.ok(Math.abs(pnlPips(btc)! - 300) < 1e-6);
  assert.ok(Math.abs(pnlPips(eur)! - 15) < 1e-6);
});

test('a loss is minus the stop distance in that market\'s own unit', () => {
  const l = row({ symbol: 'EURUSD', entry_high: 1.1, sl: 1.099, tp1: 1.1015, state: 'SL_HIT', max_tp: 0 });
  assert.ok(Math.abs(pnlPips(l)! + 10) < 1e-6);
});

test('open / not filled signals have no profit', () => {
  assert.equal(pnlPips(row({ state: 'ACTIVE', max_tp: 0 })), null);
  assert.equal(pnlPips(row({ state: 'EXPIRED', max_tp: 0, entry_ts: null })), null);
});

test('win rate and profit are computed per symbol and never summed across markets', () => {
  const rows = [
    row({ symbol: 'XAUUSD' }), row({ symbol: 'XAUUSD', state: 'SL_HIT', max_tp: 0 }),                     // gold 1/2
    row({ symbol: 'BTCUSD', entry_high: 46000, sl: 45800, tp1: 46300 }), row({ symbol: 'BTCUSD', entry_high: 46000, sl: 45800, tp1: 46300 }),   // btc 2/2
    row({ symbol: 'EURUSD', entry_high: 1.1, sl: 1.099, tp1: 1.1015, state: 'SL_HIT', max_tp: 0 }),       // eur 0/1
  ];
  const by = Object.fromEntries(computeBySymbol(rows).map((s) => [s.symbol, s]));
  assert.equal(by.XAUUSD.winRate, 0.5); assert.equal(by.BTCUSD.winRate, 1); assert.equal(by.EURUSD.winRate, 0);
  assert.ok(Math.abs(by.XAUUSD.netPips - (75 - 50)) < 1e-6);          // +75 pips, -50 pips
  assert.ok(Math.abs(by.BTCUSD.netPips - 600) < 1e-6);
  assert.ok(Math.abs(by.EURUSD.netPips + 10) < 1e-6);
  const all = computeAnalytics(rows);
  assert.equal(all.mixedSymbols, true); assert.equal(all.slDistribution.slDistancePrice, null);   // distances of different markets are not comparable
  assert.ok(Math.abs(all.winRate! - 3 / 5) < 1e-9);                   // counts are unit-free
  const one = computeAnalytics(rows.filter((r) => r.symbol === 'BTCUSD'));
  assert.equal(one.mixedSymbols, false); assert.ok(one.slDistribution.slDistancePrice);
});
