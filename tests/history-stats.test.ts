import test from 'node:test';
import assert from 'node:assert/strict';
import { D1Shim } from './d1-shim.ts';
import { historyDaily, historySummary } from '../src/lib/history-stats.ts';
import { startBacktest, backtestTick, getRun } from '../src/backtest/run.ts';
import { synth } from './synth.ts';
import type { Candle } from '../src/types.ts';

function seeded() {
  const db = new D1Shim(), c = synth(5200, { seed: 9 });
  for (const x of c) db.raw.prepare('INSERT INTO candles(symbol,tf,ts,o,h,l,c,v,source,closed,received_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run('BTCUSD', 'M5', x.ts, x.o, x.h, x.l, x.c, null, 'binance', 1, 0);
  return { db, c: c as Candle[], env: { DB: db, TP_RR: '0.5,1', COST_SPREAD: '0.3', COST_SLIPPAGE: '0.1', BACKTEST_BUDGET_MS: '60000' } as never };
}

test('backtest writes trades to the history; trade count and win rate add up', async () => {
  const { db, c, env } = seeded();
  const st = await startBacktest(env, { symbol: 'BTCUSD', spread: 0.3, slippage: 0.1, from: c[200].ts, to: c[c.length - 1].ts }); assert.ok(st.ok, JSON.stringify(st));
  for (let k = 0; k < 20; k++) { const r = await backtestTick(env, 60000); if (r.status !== 'RUNNING') break; }
  const run = await getRun(env, (st as { id: string }).id); assert.equal(run!.status, 'DONE', String(run!.error));
  const n = db.count('signals', "origin='BACKTEST'"); assert.ok(n >= 50, `backtest trades: ${n}`);
  const sum = await historySummary(env, 'BACKTEST', ['BTCUSD'], c[c.length - 1].ts + 60);
  const all = sum.all.find((r) => r.symbol === 'BTCUSD')!;
  assert.equal(all.total, n); assert.equal(all.wins + all.losses + all.timeouts + all.open <= all.total, true);
  const wins = db.count('signals', "origin='BACKTEST' AND max_tp>=1"), losses = db.count('signals', "origin='BACKTEST' AND max_tp=0 AND state='SL_HIT'");
  assert.equal(all.wins, wins); assert.equal(all.losses, losses); assert.ok(Math.abs(all.winRate! - wins / (wins + losses)) < 1e-12);
  assert.equal(all.buy.n + all.sell.n, all.resolved); assert.equal(all.withTrend.n + all.counterTrend.n, all.resolved);
  assert.equal(sum.all.find((r) => r.symbol === 'ALL')!.total, n);
  const live = await historySummary(env, 'REAL', ['BTCUSD'], c[c.length - 1].ts); assert.equal(live.all[0].total, 0, 'backtest never leaks into the live numbers');
  const daily = await historyDaily(env, 'BACKTEST', 'BTCUSD', 365, c[c.length - 1].ts + 60); assert.equal(daily.reduce((a, d) => a + d.total, 0), n);
  // a second run replaces the first one (one consistent history)
  const st2 = await startBacktest(env, { symbol: 'BTCUSD', spread: 0.3, slippage: 0.1, from: c[200].ts, to: c[c.length - 1].ts }); assert.ok(st2.ok); assert.equal(db.count('signals', "origin='BACKTEST'"), 0);
});

test('instant replay (no job): counts trades and win rate straight from stored candles', async () => {
  const { c, env } = seeded();
  const { replayHistory } = await import('../src/backtest/replay.ts');
  const r = await replayHistory(env, 'BTCUSD', 12000, c[c.length - 1].ts + 60);
  assert.ok(r.bars >= 5000); const a = r.periods.all; assert.ok(a.total >= 50, `trades ${a.total}`); assert.ok(a.wins > 0 && a.losses > 0);
  assert.ok(Math.abs(a.winRate! - a.wins / (a.wins + a.losses)) < 1e-12); assert.equal(a.buy.n + a.sell.n, a.resolved);
  assert.equal(r.daily.reduce((s, d) => s + d.total, 0), Math.min(a.total, r.daily.reduce((s, d) => s + d.total, 0)));
  const empty = await replayHistory({ ...(env as object), DB: new D1Shim() } as never, 'BTCUSD'); assert.equal(empty.periods.all.total, 0);
});
