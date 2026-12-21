import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stockGates } from '../src/lib/stock-gates.ts';

const tech = (o: object = {}) => ({ price: 100, sma20: 98, sma50: 95, sma200: 85, ema12: null, ema26: null, rsi14: 55, macd: { macd: 1, signal: 0.5, hist: 0.5 }, atr14: 2, atrPct: 2, bollinger: null, roc21: 3, roc63: 8, roc126: 12, vol20Annual: 25, vol60Annual: 25, maxDrawdown1y: -15, high52: 110, low52: 70, posIn52: 0.75, volumeRatio: 1.1, supports: [96, 90], resistances: [108, 115], ...o });
const rep = (o: object = {}) => ({ symbol: 'TEST', name: 'Test Co', currency: 'USD', digits: 2, asOf: 1, price: 100, technicals: tech(o), newsSentiment: { avg: 0.1, n: 5, label: '' }, warnings: [] }) as any;
const fin = { symbol: 'TEST', news: null, fin: { currency: 'USD', years: [
  { date: '2023', TotalRevenue: 900, NetIncome: 80, GrossProfit: 300, StockholdersEquity: 500, TotalDebt: 200, FreeCashFlow: 70 },
  { date: '2024', TotalRevenue: 1000, NetIncome: 100, GrossProfit: 350, StockholdersEquity: 520, TotalDebt: 200, FreeCashFlow: 90 }] } };

test('strong stock passes every gate -> BUY', () => {
  const r = stockGates(rep(), fin);
  assert.equal(r.passed, r.evaluated); assert.equal(r.verdict, 'BUY'); assert.equal(r.score, 100);
});
test('failed trend gate blocks any buy signal', () => {
  const r = stockGates(rep({ sma50: 105 }), fin);
  assert.equal(r.gates.find((g) => g.id === 'trend')!.pass, false);
  assert.ok(!['BUY', 'ACCUMULATE'].includes(r.verdict));
});
test('missing company data: gates are null, not counted', () => {
  const r = stockGates(rep(), null);
  assert.equal(r.gates.filter((g) => g.group === 'company').every((g) => g.pass === null), true);
  assert.equal(r.evaluated, r.total - 7);
});
test('too little data -> INSUFFICIENT DATA', () => {
  const r = stockGates(rep({ sma50: null, sma200: null, roc63: null, macd: null, rsi14: null, volumeRatio: null, vol20Annual: null, supports: [], resistances: [] }), null);
  assert.equal(r.verdict, 'INSUFFICIENT DATA');
});
