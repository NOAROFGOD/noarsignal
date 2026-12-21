import './all-markets.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trackSignal, type TrackInput, type Bar } from '../src/lib/tracker.ts';
import { runTracker } from '../src/lib/track-run.ts';
import { computeAnalytics, outcomeOf, rAtTp1, wilson, type SigRow } from '../src/lib/analytics.ts';
import { D1Shim } from './d1-shim.ts';
import type { Env } from '../src/types.ts';

const T0 = 1_800_000_000 - (1_800_000_000 % 300);           // signal candle open
const bar = (i: number, o: number, h: number, l: number, c: number): Bar => ({ ts: T0 + 300 * i, o, h, l, c });   // i=1 is the first tracked bar
const buy = (o: Partial<TrackInput> = {}): TrackInput => ({ direction: 'BUY', entryType: 'MARKET', entry: 100, sl: 99, tps: [101.5, 102.5, 104], state: 'CONFIRMED', currentSl: null, entryTs: null, maxTp: 0,
  candleTs: T0, expiresAt: T0 + 300 * 12, trackedUntil: null, zoneInvalidated: false, maxHoldBars: 288, ...o });
const sell = (o: Partial<TrackInput> = {}): TrackInput => buy({ direction: 'SELL', sl: 101, tps: [98.5, 97.5, 96], ...o });
const to = (r: ReturnType<typeof trackSignal>) => r.steps.map((s) => s.to);

test('MARKET BUY walks ACTIVE -> TP1 -> TP2 -> TP3 across bars, stop moves to entry after TP1', () => {
  const r = trackSignal(buy(), [bar(1, 100, 101, 99.5, 100.8), bar(2, 100.8, 101.6, 100.5, 101.4), bar(3, 101.4, 102.6, 101, 102.5), bar(4, 102.5, 104.2, 102.4, 104)], T0 + 5000);
  assert.deepEqual(to(r), ['ACTIVE', 'TP1_HIT', 'TP2_HIT', 'TP3_HIT']); assert.equal(r.maxTp, 3); assert.equal(r.closedAt, T0 + 300 * 5);
});
test('initial stop hit -> SL_HIT, no ambiguity note when no target was touched', () => {
  const r = trackSignal(buy(), [bar(1, 100, 100.4, 98.9, 99.2)], T0 + 5000);
  assert.deepEqual(to(r), ['ACTIVE', 'SL_HIT']); assert.equal(r.steps[1].note, undefined); assert.equal(r.maxTp, 0);
});
test('a bar touching both the stop and TP1 is SL_HIT (stop assumed first) and says so', () => {
  const r = trackSignal(buy(), [bar(1, 100, 101.7, 98.8, 100)], T0 + 5000);
  assert.equal(r.state, 'SL_HIT'); assert.equal(r.steps.at(-1)!.note, 'AMBIGUOUS_SL_TP_SAME_BAR'); assert.equal(r.maxTp, 0);
});
test('stop moves to entry only from the bar AFTER TP1; later touch = SL_HIT at breakeven, TP1 still counted', () => {
  const a = trackSignal(buy(), [bar(1, 100, 101.6, 99.5, 101.2)], T0 + 5000);              // TP1 bar also dips below entry: stop NOT yet at entry
  assert.equal(a.state, 'TP1_HIT'); assert.equal(a.currentSl, 100);
  const b = trackSignal(buy({ state: 'TP1_HIT', maxTp: 1, currentSl: 100, entryTs: T0 + 300, trackedUntil: T0 + 300 }), [bar(2, 101.2, 101.3, 99.9, 100.1)], T0 + 5000);
  assert.equal(b.state, 'SL_HIT'); assert.equal(b.steps[0].note, 'STOPPED_AT_BREAKEVEN'); assert.equal(b.maxTp, 1);
  assert.equal(outcomeOf({ state: b.state, max_tp: b.maxTp, entry_ts: b.entryTs }), 'WIN');
});
test('multiple targets in one bar are credited in order', () => {
  const r = trackSignal(buy(), [bar(1, 100, 102.7, 99.8, 102.6)], T0 + 5000);
  assert.deepEqual(to(r), ['ACTIVE', 'TP1_HIT', 'TP2_HIT']);
});
test('SELL mirrors BUY', () => {
  assert.deepEqual(to(trackSignal(sell(), [bar(1, 100, 100.2, 98.4, 98.6)], T0 + 5000)), ['ACTIVE', 'TP1_HIT']);
  assert.deepEqual(to(trackSignal(sell(), [bar(1, 100, 101.2, 99.8, 100.9)], T0 + 5000)), ['ACTIVE', 'SL_HIT']);
});
test('LIMIT: not filled -> stays CONFIRMED; fill bar ignores a target touch but honours the stop', () => {
  const lim = (o: Partial<TrackInput> = {}) => buy({ entryType: 'LIMIT', entry: 100, ...o });
  assert.equal(trackSignal(lim(), [bar(1, 100.9, 101.2, 100.4, 100.6)], T0 + 600).state, 'CONFIRMED');
  const f = trackSignal(lim(), [bar(1, 100.9, 101.6, 99.9, 101)], T0 + 600);
  assert.deepEqual(to(f), ['ACTIVE']); assert.equal(f.maxTp, 0);                                  // TP1 touched on the fill bar is NOT credited
  const s = trackSignal(lim(), [bar(1, 100.5, 100.6, 98.9, 99.1)], T0 + 600);
  assert.deepEqual(to(s), ['ACTIVE', 'SL_HIT']); assert.equal(s.steps[1].note, 'FILL_BAR');
  const nextBar = trackSignal(lim(), [bar(1, 100.9, 101.6, 99.9, 101), bar(2, 101, 101.7, 100.8, 101.6)], T0 + 600);
  assert.deepEqual(to(nextBar), ['ACTIVE', 'TP1_HIT']);
});
test('LIMIT invalidation: TP1 before fill, close beyond stop, zone invalidated; expiry with or without candles', () => {
  const lim = (o: Partial<TrackInput> = {}) => buy({ entryType: 'LIMIT', entry: 100, ...o });
  assert.equal(trackSignal(lim(), [bar(1, 101, 101.6, 100.5, 101.4)], T0).steps[0].note, 'TP1_BEFORE_FILL');
  assert.equal(trackSignal(sell({ entryType: 'LIMIT', entry: 100 }), [bar(1, 99, 99.5, 98.4, 98.6)], T0).state, 'INVALIDATED');
  assert.equal(trackSignal(lim({ sl: 100.2 }), [bar(1, 100.9, 101, 100.5, 100.1)], T0).steps[0].note, 'CLOSE_BEYOND_STOP');
  assert.equal(trackSignal(lim({ zoneInvalidated: true }), [bar(1, 100.9, 101, 100.5, 100.6)], T0).steps[0].note, 'ZONE_INVALIDATED');
  assert.equal(trackSignal(lim(), [], T0 + 300 * 13).state, 'EXPIRED');                          // weekend: no candles, wall clock passed expiry
  assert.equal(trackSignal(lim(), [bar(13, 100.9, 101, 100.5, 100.6)], T0).state, 'EXPIRED');
});
test('a filled signal is not expired by expires_at, but by MAX_HOLD; re-running adds nothing', () => {
  const r = trackSignal(buy({ maxHoldBars: 3 }), [bar(1, 100, 100.5, 99.8, 100.2), bar(2, 100.2, 100.6, 99.8, 100.2), bar(3, 100.2, 100.6, 99.8, 100.2), bar(4, 100.2, 100.6, 99.8, 100.2)], T0);
  assert.equal(r.state, 'EXPIRED'); assert.equal(r.steps.at(-1)!.note, 'MAX_HOLD');
  const again = trackSignal(buy({ state: r.state, entryTs: r.entryTs, trackedUntil: r.trackedUntil }), [bar(1, 100, 100.5, 99.8, 100.2)], T0);
  assert.equal(again.steps.length, 0);
  const done = trackSignal(buy({ state: 'ACTIVE', entryTs: T0 + 300, trackedUntil: T0 + 300 * 2 }), [bar(1, 100, 105, 90, 100), bar(2, 100, 105, 90, 100)], T0);
  assert.equal(done.steps.length, 0, 'already-evaluated bars are skipped');
});

const row = (o: Partial<SigRow>): SigRow => ({ id: 'x' + Math.random(), tf: 'M5', direction: 'BUY', entry_type: 'MARKET', entry_high: 100, sl: 99, tp1: 101.5, rr: 1.5, state: 'SL_HIT', max_tp: 0, entry_ts: 1, created_at: 1_800_000_000, pattern: 'DBR', side: 'DEMAND', ...o });
test('analytics: outcomes, R model, drawdown, streaks, sample labelling', () => {
  const rows = [row({ state: 'TP1_HIT', max_tp: 1, created_at: 1 }), row({ state: 'TP3_HIT', max_tp: 3, created_at: 2 }), row({ created_at: 3 }), row({ created_at: 4 }), row({ state: 'CONFIRMED', entry_ts: null, created_at: 5 }),
    row({ state: 'EXPIRED', entry_ts: null, created_at: 6 }), row({ state: 'SL_HIT', max_tp: 1, created_at: 7 })];
  const a = computeAnalytics(rows, new Set(['a']));
  assert.equal(a.total, 7); assert.equal(a.resolved, 5); assert.equal(a.wins, 3); assert.equal(a.losses, 2); assert.equal(a.open, 1); assert.equal(a.notFilled, 1);
  assert.equal(a.maxConsecutiveLosses, 2); assert.equal(a.maxConsecutiveWins, 2);
  assert.ok(Math.abs(a.maxDrawdownR! - 2) < 1e-9); assert.ok(Math.abs(a.profitFactorR! - 4.5 / 2) < 1e-9);   // wins 3 x 1.5R, losses 2 x 1R
  assert.match(a.sample, /INSUFFICIENT/); assert.equal(a.slDistribution.ambiguousSameBar, 1); assert.equal(a.slDistribution.stoppedAtBreakevenAfterTp1, 1);
  assert.equal(a.tpDistribution.reachedTp3, 1); assert.equal(a.byContext.zone[0].key, 'DEMAND DBR');
  assert.equal(rAtTp1(row({ state: 'CONFIRMED', entry_ts: null })), null);
  const w = wilson(9, 10)!; assert.ok(w[0] < 0.6 && w[1] > 0.95, 'a 90% win rate over 10 trades is wide: ' + w);
  assert.equal(computeAnalytics([]).winRate, null);
});

function env(db: D1Shim, sent: unknown[]) {
  return { DB: db, LIVE_HUB: { idFromName: () => 'x', get: () => ({ fetch: async (_u: string, i: { body: string }) => { sent.push(JSON.parse(i.body)); return new Response('{}'); } }) } } as unknown as Env;
}
function seed(db: D1Shim, origin: 'LIVE' | 'PAPER') {
  db.raw.prepare("INSERT INTO zones(id,symbol,tf,pattern,side,top,bottom,base_count,formed_ts,strategy_version) VALUES('z1','XAUUSD','M5','DBR','DEMAND',100,99.5,1,1,'v')").run();
  db.raw.prepare(`INSERT INTO signals(id,symbol,direction,tf,entry_type,entry_low,entry_high,sl,tp1,tp2,tp3,rr,pa_explanation,sd_explanation,mtf_explanation,zone_id,strategy_version,state,origin,invalidation_conditions,created_at,expires_at,candle_ts)
    VALUES('s1','XAUUSD','BUY','M5','MARKET',100,100,99,101.5,102.5,104,1.5,'a','b','c','z1','v','CONFIRMED',?,'[]',?,?,?)`).run(origin, T0 + 300, T0 + 3600, T0);
  const ins = db.raw.prepare("INSERT INTO candles(symbol,tf,ts,o,h,l,c,v,source,closed,received_at) VALUES('XAUUSD','M5',?,?,?,?,?,NULL,'binance',?,0)");
  [[1, 100, 100.4, 99.8, 100.2, 1], [2, 100.2, 101.6, 100, 101.4, 1], [3, 101.4, 101.5, 101, 101.2, 0]].forEach(([i, o, h, l, c, cl]) => ins.run(T0 + 300 * i, o, h, l, c, cl));   // bar 3 is still forming: must be ignored
}
test('runTracker: persists state + events, broadcasts LIVE updates once, is idempotent, ignores forming bars', async () => {
  const db = new D1Shim(); const sent: any[] = []; seed(db, 'LIVE');
  const a = await runTracker(env(db, sent), T0 + 1000);
  assert.equal(a.changed, 1);
  const s = db.raw.prepare('SELECT state,max_tp,entry_ts,current_sl,tracked_until FROM signals').get() as any;
  assert.equal(s.state, 'TP1_HIT'); assert.equal(s.max_tp, 1); assert.equal(s.current_sl, 100); assert.equal(s.tracked_until, T0 + 600);   // forming bar 3 untouched
  assert.deepEqual(db.raw.prepare('SELECT to_state FROM signal_events ORDER BY id').all().map((r: any) => r.to_state), ['ACTIVE', 'TP1_HIT']);   // 'ACTIVE','TP1_HIT' (no CONFIRMED row: seeded directly)
  assert.deepEqual(sent.map((m) => m.data.to), ['ACTIVE', 'TP1_HIT']); assert.ok(sent.every((m) => m.channel === 'signal' && m.type === 'signal_update'));
  const b = await runTracker(env(db, sent), T0 + 1000);
  assert.equal(b.changed, 0); assert.equal(sent.length, 2); assert.equal(db.count('signal_events'), 2);
});
test('runTracker: PAPER signals are tracked but never notified', async () => {
  const db = new D1Shim(); const sent: any[] = []; seed(db, 'PAPER');
  await runTracker(env(db, sent), T0 + 1000);
  assert.equal((db.raw.prepare('SELECT state FROM signals').get() as any).state, 'TP1_HIT'); assert.equal(sent.length, 0);
});
