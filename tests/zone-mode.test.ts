import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyseRange } from '../src/backtest/sim.ts';
import { buildRules, parseEngineCfg, varsFor } from '../src/engine/config.ts';

test('zone mode: weak zones close at TP1, only with-trend zones run to TP2', () => {
  let p = 2600, s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const c = Array.from({ length: 5000 }, (_, i) => { const o = p; p += (r() - 0.5) * (r() < 0.06 ? 20 : 4);   /* impulse candles form order blocks */ return { ts: 1700000100 + i * 300, o, h: Math.max(o, p) + r(), l: Math.min(o, p) - r(), c: p, v: 100, closed: 1 }; });
  const v = { ZONE_MODE: '1' }, cfg = parseEngineCfg(v);
  const { trades } = analyseRange(c as any, c[cfg.warm]!.ts, c.at(-1)!.ts, { symbol: 'XAUUSD', cfg, rules: buildRules('XAUUSD', v, p), spread: 0.3, slippage: 0.1, sessions: null, maxHoldBars: 288 }, [], null, { analysed: 0, noTrade: 0, skippedSession: 0 });
  assert.ok(trades.some((t) => t.sig.tp2 !== t.sig.tp1), 'some zones must qualify as strong');
  for (const t of trades) { if (t.sig.tp2 !== t.sig.tp1) assert.equal(t.sig.counterTrend, false); else if (t.maxTp >= 1) assert.ok(t.closedAt != null); }
  console.log('total', trades.length, 'strong', trades.filter((t) => t.sig.tp2 !== t.sig.tp1).length);
});

test('zone mode applies to BTC and EUR too', () => {
  for (const sym of ['XAUUSD', 'BTCUSD', 'EURUSD']) assert.equal(parseEngineCfg(varsFor(sym, { ZONE_MODE: '1' })).zoneMode, true);
});

test('extra entry filters are off unless switched on', () => {
  assert.equal(parseEngineCfg({}).skipBounce, false); assert.equal(parseEngineCfg({}).skipCtReversal, false);
  assert.equal(parseEngineCfg({ SKIP_BOUNCE: '1' }).skipBounce, true); assert.equal(parseEngineCfg({ SKIP_CT_REVERSAL: '1' }).skipCtReversal, true);
});

test('gold-only TP override gives TP1 10 / TP2 20 with SL 10', () => {
  const r: any = buildRules('XAUUSD', varsFor('XAUUSD', { TP_RR: '0.5,1', XAUUSD_TP_RR: '1,2', SL_FIXED_DISTANCE: '10.00' }), 2600);
  assert.deepEqual([r.risk.slDist, r.risk.tp1Dist, r.risk.tp2Dist], [10, 10, 20]);
});

test('confirmation: every entry bar breaks the previous bar in the trade direction', () => {
  let p = 2600, s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const c = Array.from({ length: 5000 }, (_, i) => { const o = p; p += (r() - 0.5) * (r() < 0.06 ? 20 : 4); return { ts: 1700000100 + i * 300, o, h: Math.max(o, p) + r(), l: Math.min(o, p) - r(), c: p, v: 100, closed: 1 }; });
  const run = (v: Record<string, string>) => { const cfg = parseEngineCfg(v); return analyseRange(c as any, c[cfg.warm]!.ts, c.at(-1)!.ts, { symbol: 'XAUUSD', cfg, rules: buildRules('XAUUSD', v, p), spread: 0.3, slippage: 0.1, sessions: null, maxHoldBars: 288 }, [], null, { analysed: 0, noTrade: 0, skippedSession: 0 }).trades; };
  const on = run({ CONFIRM_ENTRY: '1' }), off = run({});
  assert.ok(on.length > 0);
  for (const t of on) {
    const k = c.findIndex((x) => x.ts === t.sig.createdAt - 300), bar = c[k]!, prev = c[k - 1]!;
    assert.ok(t.sig.direction === 'BUY' ? bar.c > prev.h : bar.c < prev.l);
  }
  console.log('trades off', off.length, 'on', on.length);
});
