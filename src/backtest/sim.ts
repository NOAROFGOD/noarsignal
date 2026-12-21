import { TF_SECONDS, type Candle } from '../types.ts';
import { generateSignal, prepare, toBars, type EngineCfg, type GeneratedSignal, type SymbolRules } from '../engine/noar.ts';
import { trackSignal } from '../lib/tracker.ts';
import { outcomeOf, sessionOf } from '../lib/analytics.ts';

/**
 * Historical simulator. It replays the SAME engine the live pipeline uses, one closed M5 bar at a time, then resolves each signal with the SAME tracker the live system uses
 * (MARKET entry at the signal candle's close, SL, TP1 -> stop to entry, TP2 final, MAX_HOLD). Decisions use only bars up to the analysed bar (the engine is causal, see
 * tests/noar-engine.test.ts); later bars are used ONLY to resolve a signal that already exists. Not simulated: the feed-discrepancy gate, swaps, partial fills, requotes.
 * Spread and slippage are fixed constants per symbol (historical spread is not stored).
 */
export interface BtParams { symbol: string; cfg: EngineCfg; rules: SymbolRules; spread: number; slippage: number; sessions: string[] | null; maxHoldBars: number }
export interface BtTrade {
  sig: GeneratedSignal; state: string; maxTp: number; entryTs: number | null; closedAt: number | null; trackedUntil: number; currentSl: number | null; r: number | null; ambiguous: boolean; notes: string;
}
export interface BarStats { analysed: number; noTrade: number; skippedSession: number }
export interface Recent { zmid: number; candleTs: number; direction: 'BUY' | 'SELL'; entryPrice: number; closedAt: number | null }
export const RECENT_SECONDS = 2 * 24 * 3600;
export const horizonBars = (maxHoldBars: number) => maxHoldBars + 5;
const COOL_SECONDS = 12 * TF_SECONDS.M5;

/** Realised R after costs. BUY entries already include the spread (the generator); slippage is applied against the trader on the entry and on stop exits. Full exit at TP1 or at the stop. */
export function realisedR(t: { direction: 'BUY' | 'SELL'; entryHigh: number; sl: number; tp1: number }, outcome: 'WIN' | 'LOSS', slippage: number): number | null {
  const sgn = t.direction === 'BUY' ? 1 : -1, fill = t.entryHigh + sgn * slippage, risk = Math.abs(fill - t.sl); if (!(risk > 0)) return null;
  return outcome === 'WIN' ? (sgn * (t.tp1 - fill)) / risk : (sgn * (t.sl - sgn * slippage - fill)) / risk;
}

/** `candles` = warm-up bars before `fromTs`, the range itself, and up to `horizonBars` after `toTs` (used only to resolve signals). `recent` is carried between calls (and pruned here). */
export function analyseRange(candles: Candle[], fromTs: number, toTs: number, p: BtParams, recent: Recent[], deadline: number | null, stats: BarStats): { trades: BtTrade[]; nextTs: number | null } {
  const trades: BtTrade[] = [], horizon = horizonBars(p.maxHoldBars), ctx = prepare(toBars(candles), p.rules, p.cfg);
  for (let i = 0; i < candles.length; i++) {
    const t = candles[i].ts; if (t < fromTs || i < p.cfg.warm) continue; if (t > toTs) return { trades, nextTs: null };
    if (deadline != null && Date.now() > deadline) return { trades, nextTs: t };
    const asOf = t + TF_SECONDS.M5; stats.analysed++;
    const res = generateSignal({ symbol: p.symbol, bars: [], ctx, index: i, asOfTs: asOf, rules: p.rules, cfg: p.cfg, spread: p.spread, data: { ok: true }, origin: 'BACKTEST',
      recentSignals: recent.filter((r) => r.candleTs < t && t - r.candleTs <= COOL_SECONDS).map((r) => ({ zmid: r.zmid, candleTs: r.candleTs })),
      openSignals: recent.filter((r) => r.candleTs < t && (r.closedAt == null || r.closedAt > asOf)).map((r) => ({ direction: r.direction, entryPrice: r.entryPrice })) });
    if (res.kind !== 'SIGNAL') { stats.noTrade++; continue; }
    if (p.sessions && !p.sessions.includes(sessionOf(res.createdAt))) { stats.skippedSession++; continue; }
    const future = candles.slice(i + 1, i + 1 + horizon).map((c) => ({ ts: c.ts, o: c.o, h: c.h, l: c.l, c: c.c })), lastBar = future.length ? future[future.length - 1].ts + TF_SECONDS.M5 : asOf;
    const out = trackSignal({ direction: res.direction, entryType: 'MARKET', entry: res.entryHigh, sl: res.sl, tps: [res.tp1, res.tp2, res.tp3], state: 'CONFIRMED', currentSl: null, entryTs: null, maxTp: 0, candleTs: t,
      expiresAt: res.expiresAt, trackedUntil: null, zoneInvalidated: false, maxHoldBars: Math.min(res.maxHoldBars, p.maxHoldBars) }, future, lastBar);
    recent.push({ zmid: res.zmid, candleTs: t, direction: res.direction, entryPrice: res.entryHigh, closedAt: out.closedAt });
    while (recent.length && recent[0].candleTs < t - RECENT_SECONDS) recent.shift();
    const oc = outcomeOf({ state: out.state, max_tp: out.maxTp, entry_ts: out.entryTs });
    trades.push({ sig: res, state: out.state, maxTp: out.maxTp, entryTs: out.entryTs, closedAt: out.closedAt, trackedUntil: out.trackedUntil, currentSl: out.currentSl,
      r: oc === 'WIN' || oc === 'LOSS' ? realisedR({ direction: res.direction, entryHigh: res.entryHigh, sl: res.sl, tp1: res.tp1 }, oc, p.slippage) : null,
      ambiguous: out.steps.some((s) => s.note === 'AMBIGUOUS_SL_TP_SAME_BAR'), notes: [...new Set(out.steps.map((s) => s.note).filter(Boolean))].join(',') });
  }
  return { trades, nextTs: null };
}
