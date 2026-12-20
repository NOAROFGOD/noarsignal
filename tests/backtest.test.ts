import { test } from 'node:test';
import assert from 'node:assert/strict';
import { D1Shim } from './d1-shim.ts';
import { realScenario, realScenarioM15, htfUptrend } from './signal-fixtures.ts';
import { analyseBars, realisedR, type BtParams, type BarStats, type RecentSignal } from '../src/backtest/sim.ts';
import { walkForward } from '../src/backtest/summary.ts';
import { startBacktest, backtestTick, getRun, listTrades, cancelRun } from '../src/backtest/run.ts';
import { DEFAULT_SIGNAL } from '../src/engine/signal.ts';
import type { Candle, Env } from '../src/types.ts';

const m5 = realScenario('signal'); const last = m5[m5.length - 1]; const asOf = last.ts + 300;
const m15 = realScenarioM15('signal'), h1 = htfUptrend('H1', asOf);
const P: BtParams = { symbol: 'XAUUSD', cfg: { ...DEFAULT_SIGNAL }, spread: 0.2, slippage: 0.1, sessions: null, maxHoldBars: 288, staleToleranceSeconds: 90 };
const fresh = (): BarStats => ({ analysed: 0, noTrade: 0, skippedSession: 0, dataNotOk: 0 });
// The v2 entry in this fixture is a LIMIT at the zone's proximal edge, so the future first dips back through it (the fill), then walks from `from` by `step` per bar.
const future = (n: number, from: number, step: number): Candle[] => [{ symbol: 'XAUUSD', tf: 'M5' as const, ts: last.ts + 300, o: last.c, c: 100.2, h: last.c, l: 99.95, source: 'yahoo', closed: true },
  ...Array.from({ length: n }, (_, k) => ({ symbol: 'XAUUSD', tf: 'M5' as const, ts: last.ts + 300 * (k + 2), o: from + step * k, c: from + step * (k + 1),
    h: Math.max(from + step * k, from + step * (k + 1)) + 0.1, l: Math.min(from + step * k, from + step * (k + 1)) - 0.1, source: 'yahoo', closed: true }))];
const run = (a: Candle[], from = a[0].ts, to = a[a.length - 1].ts) => analyseBars(a, m15, h1, from, to, P, [], new Map(), null, fresh());

test('the simulator finds the live engine\'s signal on the same candle and the result is not influenced by later candles (no look-ahead)', () => {
  const base = run(m5, last.ts); assert.equal(base.trades.length, 1); const t = base.trades[0]; assert.equal(t.candleTs, last.ts); assert.equal(t.direction, 'BUY');
  // 1) future candles that make the trade a clear winner / clear loser must not change WHETHER or HOW the signal is created
  const up = run([...m5, ...future(40, 100.2, 0.4)], last.ts, last.ts), dn = run([...m5, ...future(40, 100.2, -0.6)], last.ts, last.ts);
  const core = (x: typeof t) => ({ id: x.id, dir: x.direction, entry: x.entryHigh, sl: x.sl, tp1: x.tp1, tp2: x.tp2, tp3: x.tp3, rr: x.rr, type: x.entryType, zone: x.zoneId });
  assert.deepEqual(core(up.trades[0]), core(t)); assert.deepEqual(core(dn.trades[0]), core(t));
  // ... while the OUTCOME does use them (and only them)
  assert.ok(up.trades[0].maxTp >= 1 && up.trades[0].r! > 0); assert.equal(dn.trades[0].state, 'SL_HIT'); assert.ok(dn.trades[0].r! < 0);
  assert.equal(base.trades[0].state, 'CONFIRMED', 'no future data -> unresolved, not guessed');
  assert.equal(base.trades[0].r, null);
  // 2) analysing a bar BEFORE the signal bar yields nothing even though the signal exists later in the array
  const early = run(m5, m5[0].ts, last.ts - 600); assert.ok(!early.trades.some((x) => x.candleTs >= last.ts), 'no signal can appear on a bar the analysis has not reached');
});

test('discipline in the backtest mirrors live: signals are remembered with their entry, an open BUY at a worse price blocks, a closed one does not', () => {
  const recent: RecentSignal[] = [];
  const r = analyseBars(m5, m15, h1, last.ts, last.ts, P, recent, new Map(), null, fresh());
  assert.equal(r.trades.length, 1); assert.equal(recent.length, 1);
  assert.equal(recent[0].direction, 'BUY'); assert.equal(recent[0].entryPrice, r.trades[0].entryHigh); assert.equal(recent[0].closedAt, null, 'unresolved at the end of the data: still open');
  const open = (closedAt: number | null): RecentSignal[] => [{ zoneId: 'M15:DEMAND:DBR:other', candleTs: last.ts - 3600, direction: 'BUY', entryPrice: 500, closedAt }];
  assert.equal(analyseBars(m5, m15, h1, last.ts, last.ts, P, open(null), new Map(), null, fresh()).trades.length, 0, 'averaging a BUY opened at 500 is refused');
  assert.equal(analyseBars(m5, m15, h1, last.ts, last.ts, P, open(last.ts - 1800), new Map(), null, fresh()).trades.length, 1, 'closed before this candle: no longer blocks');
});

test('costs: slippage hurts every trade, spread is the configured constant; sessions and deadline are honoured', () => {
  const sell = { direction: 'SELL' as const, entryType: 'MARKET' as const, entryHigh: 100, sl: 101, tp1: 98.5 };
  assert.equal(realisedR(sell, 'WIN', 0), 1.5); assert.ok(Math.abs(realisedR(sell, 'WIN', 0.1)! - 1.4 / 1.1) < 1e-9);
  assert.ok(Math.abs(realisedR(sell, 'LOSS', 0.1)! - -(1.1 + 0.1) / 1.1) < 1e-9);
  const lim = { ...sell, entryType: 'LIMIT' as const }; assert.equal(realisedR(lim, 'WIN', 0.1), 1.5);                // limit fills at its price
  const buy = { direction: 'BUY' as const, entryType: 'MARKET' as const, entryHigh: 100, sl: 99, tp1: 101.5 };
  assert.ok(realisedR(buy, 'LOSS', 0.1)! < -1);
  const asia = analyseBars(m5, m15, h1, m5[0].ts, last.ts, { ...P, sessions: ['Asia', 'Late NY'].filter((s) => s !== 'x') }, [], new Map(), null, fresh());
  const sessionOfTrade = new Date(run(m5).trades[0].createdAt * 1000).getUTCHours();
  const inAsia = sessionOfTrade < 7 || sessionOfTrade >= 21; assert.equal(asia.trades.length, inAsia ? 1 : 0);
  const none = analyseBars(m5, m15, h1, m5[0].ts, last.ts, P, [], new Map(), Date.now() - 1, fresh()); assert.equal(none.trades.length, 0); assert.equal(none.nextTs, m5[0].ts);
});

test('walk-forward: rolling non-overlapping out-of-sample windows, honest message when the period is too short', () => {
  const D = 86400, mk = (day: number, r: number) => ({ id: 'a' + day, candleTs: day * D, createdAt: day * D, direction: 'BUY' as const, tf: 'M5' as const, entryType: 'MARKET' as const, entryHigh: 100, sl: 99, tp1: 101.5, tp2: 102, tp3: 103, rr: 1.5,
    zoneId: 'z', pattern: 'DBR', side: 'DEMAND', zoneTf: 'M5', state: r > 0 ? 'TP1_HIT' : 'SL_HIT', maxTp: r > 0 ? 1 : 0, entryTs: day * D, closedAt: day * D, r, ambiguous: false, notes: '' });
  const trades = [mk(10, 1.5), mk(100, -1), mk(200, 1.5), mk(250, -1), mk(300, 1.5)];
  const wf = walkForward(trades, 0, 360 * D, 180, 60); assert.equal(wf.windows.length, 3);
  assert.deepEqual(wf.windows.map((w) => [w.oosFrom / D, w.oosTo / D]), [[180, 240], [240, 300], [300, 360]]);
  assert.equal(wf.windows[0].outOfSample.trades, 1); assert.equal(wf.windows[1].outOfSample.trades, 1); assert.equal(wf.windows[2].outOfSample.trades, 1);
  assert.equal(wf.aggregateOos!.resolved, 3); assert.match(wf.aggregateOos!.sample, /INSUFFICIENT/);
  const short = walkForward(trades, 0, 100 * D, 180, 60); assert.equal(short.windows.length, 0); assert.match(short.note, /no walk-forward possible/);
});

function seeded() {
  const db = new D1Shim(); const ins = db.raw.prepare('INSERT INTO candles(symbol,tf,ts,o,h,l,c,v,source,closed,received_at) VALUES(?,?,?,?,?,?,?,?,?,?,0)');
  for (const c of [...m5, ...future(40, 100.2, 0.4)]) ins.run('XAUUSD', 'M5', c.ts, c.o, c.h, c.l, c.c, null, 'yahoo', 1);
  for (const c of [...m15, ...h1]) ins.run('XAUUSD', c.tf, c.ts, c.o, c.h, c.l, c.c, null, 'yahoo', 1);
  ins.run('XAUUSD', 'M5', m5[0].ts, 1, 1, 1, 1, null, 'twelvedata', 1);                 // an external-feed candle must be ignored and reported
  return { db, env: { DB: db, STALE_CANDLE_SECONDS: '90', SL_FIXED_DISTANCE: '3' } as unknown as Env };   // fixed stop sized to the synthetic price scale
}
test('D1 run: data-quality report, chunked execution, trade stored with cost-adjusted R, idempotent ticks', async () => {
  const { db, env } = seeded();
  const bad = await startBacktest(env, { symbol: 'XAUUSD', overrides: { evil: 1 } }); assert.equal(bad.ok, false);
  assert.equal((await startBacktest(env, { symbol: 'XAUUSD', spread: -1 })).ok, false); assert.equal((await startBacktest(env, { symbol: 'XAUUSD', sessions: ['Mars'] })).ok, false);
  assert.equal((await startBacktest(env, { symbol: 'EURUSD' })).ok, false);
  const s = await startBacktest(env, { symbol: 'XAUUSD', from: m5[0].ts - 999999, to: last.ts + 300 * 40 + 999999, isDays: 7, oosDays: 7 }); assert.ok(s.ok); if (!s.ok) return;
  const r0 = await getRun(env, s.id) as any;
  assert.equal(r0.dataQuality.duplicateTimestamps, 0); assert.equal(r0.dataQuality.externalFeedCandlesExcluded, 1); assert.equal(r0.dataQuality.fiveYearTargetMet, false); assert.match(r0.dataQuality.note, /not five years/);
  assert.equal(r0.range.from, m5[0].ts, 'range is clamped to the data that actually exists'); assert.ok(r0.range.requestedFrom < r0.range.from);
  assert.equal(r0.status, 'RUNNING'); assert.equal(r0.partial, true);
  const t = await backtestTick(env as never, 60000); assert.equal(t.status, 'DONE');
  const r = await getRun(env, s.id) as any;
  assert.equal(r.status, 'DONE'); assert.ok(r.tradeCount >= 1, 'the rules are light: the walk through the zone can give several signals'); assert.equal(r.summary.analytics.total, r.tradeCount); assert.ok(r.summary.analytics.wins >= 1); assert.match(r.summary.analytics.sample, /INSUFFICIENT/);
  const trades = await listTrades(env, s.id); assert.equal(trades.length, r.tradeCount); assert.ok(trades.every((x) => x.r === null || (x.r! < x.tp1 - x.sl && x.r! > -2)), 'R is cost-adjusted and bounded');
  assert.ok(trades.some((x) => x.r !== null && x.r > 0));
  assert.equal(db.count('signals'), 0, 'backtests never write to the live signals table');
  assert.deepEqual(await backtestTick(env as never, 60000), { ran: false });
  // a restricted baseline: the same history with an impossible RR floor produces no trades
  const s2 = await startBacktest(env, { symbol: 'XAUUSD', overrides: { minRr: 50 } }); assert.ok(s2.ok); if (!s2.ok) return;
  await backtestTick(env as never, 60000); const r2 = await getRun(env, s2.id) as any; assert.equal(r2.tradeCount, 0); assert.equal(r2.params.effective.minRr, 50);
  // cancel
  const s3 = await startBacktest(env, { symbol: 'XAUUSD' }); assert.ok(s3.ok); if (!s3.ok) return;
  assert.equal(await cancelRun(env, s3.id), true); assert.equal(await cancelRun(env, s3.id), false); assert.deepEqual(await backtestTick(env as never, 60000), { ran: false });
});
test('a run needs real stored history', async () => {
  const db = new D1Shim(); const r = await startBacktest({ DB: db } as never, { symbol: 'XAUUSD' }); assert.equal(r.ok, false);
});
