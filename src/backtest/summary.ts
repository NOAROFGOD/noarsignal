import { computeAnalytics, outcomeOf, sampleLabel, type SigRow } from '../lib/analytics.ts';
import type { BtTrade } from './sim.ts';

export const toSigRow = (t: BtTrade): SigRow => ({ id: t.id, tf: t.tf, direction: t.direction, entry_type: t.entryType, entry_high: t.entryHigh, sl: t.sl, tp1: t.tp1, rr: t.rr, state: t.state, max_tp: t.maxTp,
  entry_ts: t.entryTs, created_at: t.createdAt, pattern: t.pattern, side: t.side, r: t.r });

export interface WfWindow { index: number; isFrom: number; oosFrom: number; oosTo: number; inSample: Seg; outOfSample: Seg }
export interface Seg { trades: number; resolved: number; wins: number; winRate: number | null; sumR: number; profitFactorR: number | null; sample: string }

function seg(rows: BtTrade[]): Seg {
  const res = rows.filter((t) => { const o = outcomeOf({ state: t.state, max_tp: t.maxTp, entry_ts: t.entryTs }); return o === 'WIN' || o === 'LOSS'; });
  const rs = res.map((t) => t.r).filter((x): x is number => x != null);
  const gw = rs.filter((x) => x > 0).reduce((a, b) => a + b, 0), gl = -rs.filter((x) => x < 0).reduce((a, b) => a + b, 0);
  const wins = res.filter((t) => t.maxTp >= 1).length;
  return { trades: rows.length, resolved: res.length, wins, winRate: res.length ? wins / res.length : null, sumR: Number(rs.reduce((a, b) => a + b, 0).toFixed(3)), profitFactorR: gl > 0 ? gw / gl : null, sample: sampleLabel(res.length) };
}

/**
 * Walk-forward report. The engine has NO fitted parameters (rules are fixed), so nothing is trained inside a window: "in-sample" is the
 * preceding `isDays` and "out-of-sample" the next `oosDays`, and the report shows whether results are stable across consecutive unseen periods.
 * Rolling by `oosDays`, so out-of-sample segments never overlap and their union is the aggregate OOS result. When a change to the rules is proposed
 * (Phase 15), compare candidate vs baseline on these same out-of-sample segments; a rule tuned on the whole history has no valid out-of-sample.
 */
export function walkForward(trades: BtTrade[], from: number, to: number, isDays: number, oosDays: number) {
  const DAY = 86400, windows: WfWindow[] = [];
  for (let k = 0, o = from + isDays * DAY; o + oosDays * DAY <= to; k++, o += oosDays * DAY)
    windows.push({ index: k, isFrom: o - isDays * DAY, oosFrom: o, oosTo: o + oosDays * DAY,
      inSample: seg(trades.filter((t) => t.candleTs >= o - isDays * DAY && t.candleTs < o)), outOfSample: seg(trades.filter((t) => t.candleTs >= o && t.candleTs < o + oosDays * DAY)) });
  if (!windows.length) return { windows, aggregateOos: null, note: `period shorter than one in-sample (${isDays}d) + out-of-sample (${oosDays}d) window: no walk-forward possible` };
  const oosTrades = trades.filter((t) => windows.some((w) => t.candleTs >= w.oosFrom && t.candleTs < w.oosTo));
  const profitable = windows.filter((w) => w.outOfSample.sumR > 0).length;
  return { windows, aggregateOos: { ...seg(oosTrades), windows: windows.length, profitableWindows: profitable }, note: 'Fixed rules, no parameter fitting inside the loop: this measures stability across unseen consecutive periods.' };
}

export function summarize(trades: BtTrade[], from: number, to: number, wf: { isDays: number; oosDays: number }) {
  return { analytics: computeAnalytics(trades.map(toSigRow), new Set(trades.filter((t) => t.ambiguous).map((t) => t.id))), walkForward: walkForward(trades, from, to, wf.isDays, wf.oosDays),
    notes: ['R = after spread and slippage, full exit at TP1 or at the stop (partial exits not modelled).', 'Trades still unresolved at the end of the stored data are OPEN and excluded from win rate.', 'LIVE, PAPER and BACKTEST are separate populations; this number must not be combined with them.'] };
}
