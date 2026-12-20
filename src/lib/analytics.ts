/**
 * Performance analytics (requirement 22). Pure. Uses ONLY tracker outcomes; LIVE, PAPER and BACKTEST are always computed separately
 * (the caller passes one origin's rows) and are never merged into one number.
 *  WIN  = at least one take-profit reached (max_tp >= 1). A later stop at breakeven does not undo it.
 *  LOSS = stopped out at the original stop before any target.
 *  Not resolved (excluded from win rate): OPEN, NOT_FILLED (limit never filled / invalidated / expired first), TIMEOUT (held too long, nothing reached).
 *  R at TP1 = |TP1 - entry| / |entry - stop| for a win, -1 for a loss: a SIMPLIFICATION (one full exit at the first target). Partial exits are not modelled.
 */
export interface SigRow { id: string; symbol?: string; tf: string; direction: string; entry_type: string; entry_high: number; sl: number; tp1: number; rr: number; state: string; max_tp: number; entry_ts: number | null; created_at: number; pattern?: string | null; side?: string | null;
  /** backtests: realised R after spread/slippage, computed by the simulator. Absent for live/paper (then the TP1-or-stop model is used). */ r?: number | null }
/**
 * Profit units differ per market, so profit is NEVER summed across symbols (a gold pip, a BTC dollar and a EUR pip are not the same thing).
 *  XAUUSD: price in USD per ounce, 1 pip = 0.10 (the usual broker convention).  BTCUSD: price in USD, 1 point = 1.00.  EURUSD: 1 pip = 0.0001.
 * Win / loss COUNTS are unit-free, but they are still reported per symbol so one market's streak never hides another's.
 */
export interface UnitSpec { pip: number; unit: 'pips' | 'points'; digits: number }
export const UNITS: Record<string, UnitSpec> = {
  XAUUSD: { pip: 0.1, unit: 'pips', digits: 1 },
  BTCUSD: { pip: 1, unit: 'points', digits: 0 },
  EURUSD: { pip: 0.0001, unit: 'pips', digits: 1 },
};
export const unitOf = (symbol?: string | null): UnitSpec => UNITS[symbol ?? 'XAUUSD'] ?? UNITS.XAUUSD;
export type Outcome = 'WIN' | 'LOSS' | 'OPEN' | 'NOT_FILLED' | 'TIMEOUT';
const TERMINAL = ['TP3_HIT', 'SL_HIT', 'INVALIDATED', 'EXPIRED'];

export function outcomeOf(s: Pick<SigRow, 'state' | 'max_tp' | 'entry_ts'>): Outcome {
  if (s.max_tp >= 1) return 'WIN';
  if (s.state === 'SL_HIT') return 'LOSS';
  if (!TERMINAL.includes(s.state)) return 'OPEN';
  return s.entry_ts == null ? 'NOT_FILLED' : 'TIMEOUT';
}
export const rAtTp1 = (s: SigRow) => { const o = outcomeOf(s); if (s.r !== undefined) return o === 'WIN' || o === 'LOSS' ? s.r : null; if (o === 'LOSS') return -1; if (o !== 'WIN') return null; const risk = Math.abs(s.entry_high - s.sl); return risk > 0 ? Math.abs(s.tp1 - s.entry_high) / risk : null; };
/** Realised price distance of a resolved signal (+ for a win at TP1, - for a loss at the stop). Same one-full-exit model as rAtTp1. null while unresolved. */
export const pnlDistance = (s: SigRow): number | null => {
  const o = outcomeOf(s); if (o !== 'WIN' && o !== 'LOSS') return null;
  const risk = Math.abs(s.entry_high - s.sl);
  if (s.r !== undefined && s.r !== null) return s.r * risk;
  return o === 'LOSS' ? -risk : Math.abs(s.tp1 - s.entry_high);
};
export const pnlPips = (s: SigRow): number | null => { const d = pnlDistance(s); return d === null ? null : d / unitOf(s.symbol).pip; };
export const sessionOf = (ts: number) => { const h = new Date(ts * 1000).getUTCHours(); return h < 7 ? 'Asia' : h < 12 ? 'London' : h < 16 ? 'London/NY' : h < 21 ? 'New York' : 'Late NY'; };
export const sampleLabel = (n: number) => (n < 30 ? 'INSUFFICIENT (<30 resolved): not reliable evidence' : n < 100 ? 'LOW (30-99 resolved)' : 'MODERATE (100+ resolved)');

/** Wilson 95% interval for a win rate: makes small samples visibly uncertain. */
export function wilson(w: number, n: number): [number, number] | null {
  if (n === 0) return null; const z = 1.96, p = w / n, d = 1 + z * z / n, c = p + z * z / (2 * n), m = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)];
}
function group(rows: SigRow[], key: (s: SigRow) => string | null) {
  const m = new Map<string, { resolved: number; wins: number }>();
  for (const s of rows) { const o = outcomeOf(s); if (o !== 'WIN' && o !== 'LOSS') continue; const k = key(s) ?? 'unknown'; const g = m.get(k) ?? { resolved: 0, wins: 0 }; g.resolved++; if (o === 'WIN') g.wins++; m.set(k, g); }
  return [...m].map(([k, g]) => ({ key: k, resolved: g.resolved, wins: g.wins, losses: g.resolved - g.wins, winRate: g.wins / g.resolved, sample: sampleLabel(g.resolved) })).sort((a, b) => b.resolved - a.resolved);
}

export function computeBySymbol(rows: SigRow[]) {
  const by = new Map<string, SigRow[]>();
  for (const s of rows) { const k = s.symbol ?? 'XAUUSD'; by.set(k, [...(by.get(k) ?? []), s]); }
  return [...by].map(([symbol, list]) => {
    const u = unitOf(symbol); const res = list.filter((s) => { const o = outcomeOf(s); return o === 'WIN' || o === 'LOSS'; });
    const wins = res.filter((s) => outcomeOf(s) === 'WIN'), losses = res.filter((s) => outcomeOf(s) === 'LOSS');
    const sum = (a: SigRow[]) => a.reduce((t, s) => t + (pnlDistance(s) ?? 0), 0);
    const gw = sum(wins), gl = -sum(losses);
    return { symbol, unit: u.unit, pipSize: u.pip, total: list.length, resolved: res.length, wins: wins.length, losses: losses.length,
      open: list.filter((s) => outcomeOf(s) === 'OPEN').length, winRate: res.length ? wins.length / res.length : null, winRateCI95: wilson(wins.length, res.length), sample: sampleLabel(res.length),
      netDistance: sum(res), netPips: sum(res) / u.pip, avgWinPips: wins.length ? gw / wins.length / u.pip : null, avgLossPips: losses.length ? gl / losses.length / u.pip : null,
      profitFactor: gl > 0 ? gw / gl : null };
  }).sort((a, b) => b.resolved - a.resolved);
}

export function computeAnalytics(rows: SigRow[], ambiguousIds: Set<string> = new Set()) {
  const sorted = [...rows].sort((a, b) => a.created_at - b.created_at);
  const resolved = sorted.filter((s) => { const o = outcomeOf(s); return o === 'WIN' || o === 'LOSS'; });
  const wins = resolved.filter((s) => outcomeOf(s) === 'WIN').length, losses = resolved.length - wins;
  let eq = 0, peak = 0, dd = 0, gw = 0, gl = 0, cw = 0, cl = 0, mw = 0, ml = 0; const equity: number[] = [];
  for (const s of resolved) {
    const r = rAtTp1(s); if (r === null) continue; eq += r; equity.push(Number(eq.toFixed(4))); peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq);
    if (r > 0) { gw += r; cw++; cl = 0; } else { gl += -r; cl++; cw = 0; } mw = Math.max(mw, cw); ml = Math.max(ml, cl);
  }
  const bySymbol = computeBySymbol(sorted); const mixed = bySymbol.length > 1;
  const dist = mixed ? [] : sorted.map((s) => Math.abs(s.entry_high - s.sl)).sort((a, b) => a - b);   // price distances of different markets are not comparable
  const count = (f: (s: SigRow) => boolean) => sorted.filter(f).length;
  return {
    total: sorted.length, resolved: resolved.length, wins, losses, bySymbol, mixedSymbols: mixed,
    open: count((s) => outcomeOf(s) === 'OPEN'), notFilled: count((s) => outcomeOf(s) === 'NOT_FILLED'), timeout: count((s) => outcomeOf(s) === 'TIMEOUT'),
    winRate: resolved.length ? wins / resolved.length : null, winRateCI95: wilson(wins, resolved.length), sample: sampleLabel(resolved.length),
    avgPlannedRR: sorted.length ? sorted.reduce((a, s) => a + s.rr, 0) / sorted.length : null,
    profitFactorR: resolved.length === 0 ? null : gl === 0 ? null : gw / gl, noLosses: resolved.length > 0 && gl === 0,
    maxDrawdownR: resolved.length ? dd : null, equityR: equity, rModel: 'R at TP1 (full exit at the first target) or -1 at the stop; partial exits not modelled',
    maxConsecutiveWins: mw, maxConsecutiveLosses: ml,
    tpDistribution: { reachedTp1: count((s) => s.max_tp >= 1), reachedTp2: count((s) => s.max_tp >= 2), reachedTp3: count((s) => s.max_tp >= 3) },
    slDistribution: { stoppedAtOriginalStop: losses, stoppedAtBreakevenAfterTp1: count((s) => s.state === 'SL_HIT' && s.max_tp >= 1), ambiguousSameBar: ambiguousIds.size,
      slDistancePrice: dist.length ? { min: dist[0], median: dist[Math.floor(dist.length / 2)], max: dist[dist.length - 1] } : null },
    byTimeframe: group(sorted, (s) => s.tf), bySession: group(sorted, (s) => sessionOf(s.created_at)),
    byContext: { zone: group(sorted, (s) => (s.pattern && s.side ? `${s.side} ${s.pattern}` : null)), entryType: group(sorted, (s) => s.entry_type), direction: group(sorted, (s) => s.direction) },
  };
}
