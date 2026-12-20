import { TF_SECONDS, type Candle, type Timeframe } from '../types.ts';
import { buildViews, type TfView } from '../engine/mtf.ts';
import { generateSignal, type GenerationResult, type SignalConfig } from '../engine/signal.ts';
import { staleViews, m5Gaps, WINDOW } from '../pipeline.ts';
import { trackSignal } from '../lib/tracker.ts';
import { outcomeOf, sessionOf } from '../lib/analytics.ts';

/**
 * Historical simulator (requirement 19). It replays the SAME engine the live pipeline uses, one closed M5 candle at a time.
 * No look-ahead: for the bar analysed at close time T the engine receives only candles that closed at or before T (the same windows as live,
 * M5 1500 / M15 600 / H1 300). Outcomes are tracked afterwards with the live tracker rules, using later candles ONLY to resolve that
 * signal - never to decide whether to create one. Not simulated: the AI vision check (deterministic engine only), the live feed-discrepancy
 * gate, swaps, partial fills, requotes. Spread is one configured constant (historical spread is not stored); slippage is configured.
 */
export interface BtParams { symbol: string; cfg: SignalConfig; spread: number; slippage: number; sessions: string[] | null; maxHoldBars: number; staleToleranceSeconds: number }
export interface BtTrade {
  id: string; candleTs: number; createdAt: number; direction: 'BUY' | 'SELL'; tf: Timeframe; entryType: 'MARKET' | 'LIMIT'; entryHigh: number; sl: number; tp1: number; tp2: number; tp3: number; rr: number;
  zoneId: string; pattern: string; side: string; zoneTf: string; state: string; maxTp: number; entryTs: number | null; closedAt: number | null; r: number | null; ambiguous: boolean; notes: string;
}
export interface BarStats { analysed: number; noTrade: number; skippedSession: number; dataNotOk: number }
export const RECENT_SECONDS = 3 * 24 * 3600;
export const TRACK_HORIZON_BARS = (cfg: SignalConfig, maxHold: number) => cfg.expiryBars + maxHold + 5;

const upper = (a: Candle[], ts: number): number => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m].ts <= ts) lo = m + 1; else hi = m; } return lo; };   // count of candles with open ts <= ts

/** Realised R after costs. BUY entries already include the spread (generator); slippage is applied against the trader on MARKET entries and on stop exits. */
export function realisedR(t: Pick<BtTrade, 'direction' | 'entryType' | 'entryHigh' | 'sl' | 'tp1'>, outcome: 'WIN' | 'LOSS', slippage: number): number | null {
  const sgn = t.direction === 'BUY' ? 1 : -1;
  const fill = t.entryType === 'MARKET' ? t.entryHigh + sgn * slippage : t.entryHigh;
  const risk = Math.abs(fill - t.sl); if (!(risk > 0)) return null;
  return outcome === 'WIN' ? (sgn * (t.tp1 - fill)) / risk : (sgn * (t.sl - sgn * slippage - fill)) / risk;
}

/** A recent backtest signal. direction / entryPrice / closedAt (null = still open at the end of its tracking horizon) feed the no-averaging discipline, exactly as live. */
export interface RecentSignal { zoneId: string; candleTs: number; direction?: 'BUY' | 'SELL'; entryPrice?: number; closedAt?: number | null }
export function analyseBars(m5: Candle[], m15: Candle[], h1: Candle[], fromTs: number, toTs: number, p: BtParams, recent: RecentSignal[],
  memo: Map<string, TfView>, deadline: number | null, stats: BarStats): { trades: BtTrade[]; nextTs: number | null } {
  const trades: BtTrade[] = []; const horizon = TRACK_HORIZON_BARS(p.cfg, p.maxHoldBars);
  const cfg: SignalConfig = { ...p.cfg, requireVision: false };
  for (let i = upper(m5, fromTs - 1); i < m5.length; i++) {
    const t = m5[i].ts; if (t > toTs) return { trades, nextTs: null };
    if (deadline != null && Date.now() > deadline) return { trades, nextTs: t };
    const asOf = t + TF_SECONDS.M5;
    const w5 = m5.slice(Math.max(0, i + 1 - WINDOW.M5), i + 1);
    const n15 = upper(m15, asOf - TF_SECONDS.M15), n1 = upper(h1, asOf - TF_SECONDS.H1);
    const views = buildViews({ M5: w5, M15: m15.slice(Math.max(0, n15 - WINDOW.M15), n15), H1: h1.slice(Math.max(0, n1 - WINDOW.H1), n1) }, asOf, undefined, undefined, memo);
    const stale = staleViews(views, asOf, p.staleToleranceSeconds);
    const data = stale.length ? { ok: false, code: 'STALE_DATA', reason: `${stale.join(', ')} candles are behind` } : { ok: true };
    if (!data.ok) stats.dataNotOk++;
    stats.analysed++;
    const res: GenerationResult = generateSignal({ symbol: p.symbol, views, asOfTs: asOf, spread: p.spread, data, recentSignals: recent.filter((r) => r.candleTs !== t), openSignals: recent.filter((r) => r.direction && r.entryPrice != null && r.candleTs < t && (r.closedAt == null || r.closedAt > asOf)).map((r) => ({ zoneId: r.zoneId, direction: r.direction!, entryPrice: r.entryPrice! })), origin: 'PAPER', risk: null, cfg, m5Gaps: m5Gaps(w5, p.symbol) });
    if (res.kind !== 'SIGNAL') { stats.noTrade++; continue; }
    if (p.sessions && !p.sessions.includes(sessionOf(res.createdAt))) { stats.skippedSession++; continue; }
    const zone = views[res.zoneTf].zones.find((z) => z.id === res.zoneId);
    const future = m5.slice(i + 1, i + 1 + horizon).map((c) => ({ ts: c.ts, o: c.o, h: c.h, l: c.l, c: c.c }));
    const lastBar = future.length ? future[future.length - 1].ts + TF_SECONDS.M5 : asOf;
    const out = trackSignal({ direction: res.direction, entryType: res.entryType, entry: res.entryHigh, sl: res.sl, tps: [res.tp1, res.tp2, res.tp3], state: 'CONFIRMED', currentSl: null, entryTs: null, maxTp: 0,
      candleTs: t, expiresAt: res.expiresAt, trackedUntil: null, zoneInvalidated: false, maxHoldBars: res.maxHoldBars != null ? Math.min(res.maxHoldBars, p.maxHoldBars) : p.maxHoldBars, zoneDistal: zone ? (res.direction === 'BUY' ? zone.bottom : zone.top) : null }, future, lastBar);
    recent.push({ zoneId: res.zoneId, candleTs: t, direction: res.direction, entryPrice: res.entryHigh, closedAt: out.closedAt });
    while (recent.length && recent[0].candleTs < t - RECENT_SECONDS) recent.shift();
    const base = { direction: res.direction, entryType: res.entryType, entryHigh: res.entryHigh, sl: res.sl, tp1: res.tp1 };
    const oc = outcomeOf({ state: out.state, max_tp: out.maxTp, entry_ts: out.entryTs });
    trades.push({ id: res.id, candleTs: t, createdAt: res.createdAt, direction: res.direction, tf: res.tf, entryType: res.entryType, entryHigh: res.entryHigh, sl: res.sl, tp1: res.tp1, tp2: res.tp2, tp3: res.tp3, rr: res.rr,
      zoneId: res.zoneId, pattern: zone?.pattern ?? '', side: zone?.side ?? '', zoneTf: res.zoneTf, state: out.state, maxTp: out.maxTp, entryTs: out.entryTs, closedAt: out.closedAt,
      r: oc === 'WIN' || oc === 'LOSS' ? realisedR(base, oc, p.slippage) : null, ambiguous: out.steps.some((s) => s.note === 'AMBIGUOUS_SL_TP_SAME_BAR'), notes: [...new Set(out.steps.map((s) => s.note).filter(Boolean))].join(',') });
  }
  return { trades, nextTs: null };
}
