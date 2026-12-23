import { computeAnalytics, outcomeOf, sampleLabel, type SigRow } from '../lib/analytics.ts';

export interface Seg { trades: number; resolved: number; wins: number; winRate: number | null; sumR: number; profitFactorR: number | null; sample: string }
export interface WfWindow { index: number; isFrom: number; oosFrom: number; oosTo: number; inSample: Seg; outOfSample: Seg }

function seg(rows: SigRow[]): Seg {
  const res = rows.filter((t) => { const o = outcomeOf(t); return o === 'WIN' || o === 'LOSS'; });
  const rs = res.map((t) => t.r).filter((x): x is number => x != null);
  const gw = rs.filter((x) => x > 0).reduce((a, b) => a + b, 0), gl = -rs.filter((x) => x < 0).reduce((a, b) => a + b, 0), wins = res.filter((t) => t.max_tp >= 1).length;
  return { trades: rows.length, resolved: res.length, wins, winRate: res.length ? wins / res.length : null, sumR: Number(rs.reduce((a, b) => a + b, 0).toFixed(3)), profitFactorR: gl > 0 ? gw / gl : null, sample: sampleLabel(res.length) };
}

/** Walk-forward report. The rules have no fitted parameters, so "in-sample" is just the preceding `isDays` and "out-of-sample" the next `oosDays`: it shows whether results are stable across consecutive unseen periods. */
export function walkForward(rows: SigRow[], from: number, to: number, isDays: number, oosDays: number) {
  const DAY = 86400, windows: WfWindow[] = [];
  for (let k = 0, o = from + isDays * DAY; o + oosDays * DAY <= to; k++, o += oosDays * DAY)
    windows.push({ index: k, isFrom: o - isDays * DAY, oosFrom: o, oosTo: o + oosDays * DAY, inSample: seg(rows.filter((t) => t.created_at >= o - isDays * DAY && t.created_at < o)), outOfSample: seg(rows.filter((t) => t.created_at >= o && t.created_at < o + oosDays * DAY)) });
  if (!windows.length) return { windows, aggregateOos: null, note: `period shorter than one in-sample (${isDays}d) + out-of-sample (${oosDays}d) window: no walk-forward possible` };
  const oos = rows.filter((t) => windows.some((w) => t.created_at >= w.oosFrom && t.created_at < w.oosTo));
  return { windows, aggregateOos: { ...seg(oos), windows: windows.length, profitableWindows: windows.filter((w) => w.outOfSample.sumR > 0).length }, note: 'Fixed rules, no parameter fitting inside the loop: this measures stability across unseen consecutive periods.' };
}

export function summarize(rows: SigRow[], from: number, to: number, wf: { isDays: number; oosDays: number }) {
  const amb = new Set(rows.filter((r) => (r as SigRow & { ambiguous?: boolean }).ambiguous).map((r) => r.id));
  return { total: seg(rows), analytics: computeAnalytics(rows, amb), walkForward: walkForward(rows, from, to, wf.isDays, wf.oosDays),
    notes: ['Win = TP1 reached (a later breakeven stop does not undo it); loss = stopped at the original stop. R = after spread and slippage, full exit at TP1 or at the stop.', 'Trades still unresolved at the end of the stored data are OPEN and excluded from win rate.', 'LIVE, PAPER and BACKTEST are separate populations; this number must not be combined with them.'] };
}
