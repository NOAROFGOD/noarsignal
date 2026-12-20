import type { Candle } from '../types.ts';

/**
 * Price Action structure engine. Pure, deterministic, causal (no look-ahead):
 * the result for candles[0..k] is identical to the first part of the result for any longer series.
 * Operates on CLOSED candles only; the caller must not pass a forming candle.
 *
 * "Context range" below is the average true range of recent bars. It is used ONLY to size swing
 * significance, range tolerance and candle thresholds (market-context adaptation). It is never an
 * entry condition.
 */
export interface PAConfig {
  k: number;               // bars on each side to confirm a swing (confirmation lag = k bars)
  ctxPeriod: number;       // bars in the context-range average
  minSwingCtx: number;     // a swing must be at least this many context-ranges away from the previous opposite swing
  rangeTolCtx: number;     // sideways range: top/bottom pairs must agree within this many context-ranges
  eqTolCtx: number;        // swings closer than this many context-ranges to the previous same-side swing are EQH/EQL, not HH/LH/HL/LL
}
export const DEFAULT_PA: PAConfig = { k: 2, ctxPeriod: 14, minSwingCtx: 1.0, rangeTolCtx: 1.0, eqTolCtx: 0.25 };

export type SwingLabel = 'HH' | 'LH' | 'EQH' | 'HL' | 'LL' | 'EQL' | null;
export interface Swing {
  type: 'high' | 'low'; idx: number; ts: number; price: number;
  confirmedIdx: number; label: SwingLabel; broken: boolean;
}
export interface StructureEvent {
  kind: 'BOS' | 'CHOCH'; direction: 'up' | 'down'; idx: number; ts: number; level: number; swingTs: number;
  context: 'trend' | 'range';       // BOS in a range is a range breakout
}
export type Trend = 'bullish' | 'bearish' | 'range';
export interface PAResult {
  swings: Swing[]; events: StructureEvent[]; trend: Trend;
  range: { high: number; low: number } | null; ctxRange: number;
}

export function trueRange(cur: Candle, prev?: Candle): number {
  if (!prev) return cur.h - cur.l;
  return Math.max(cur.h - cur.l, Math.abs(cur.h - prev.c), Math.abs(cur.l - prev.c));
}
/** Average true range over up to `period` bars ending at index i (inclusive). Causal. */
export function ctxRangeAt(c: Candle[], i: number, period: number): number {
  const from = Math.max(0, i - period + 1); let s = 0;
  for (let j = from; j <= i; j++) s += trueRange(c[j], c[j - 1]);
  return s / (i - from + 1);
}

function labelFor(swings: Swing[], pos: number, tol: number): SwingLabel {
  const s = swings[pos];
  for (let j = pos - 1; j >= 0; j--) {
    if (swings[j].type !== s.type) continue;
    let d = s.price - swings[j].price;
    if (Math.abs(d) <= tol) d = 0;
    if (s.type === 'high') return d > 0 ? 'HH' : d < 0 ? 'LH' : 'EQH';
    return d > 0 ? 'HL' : d < 0 ? 'LL' : 'EQL';
  }
  return null;
}

function trendOf(swings: Swing[]): Trend {
  const hs = swings.filter((s) => s.type === 'high' && s.label); const ls = swings.filter((s) => s.type === 'low' && s.label);
  const h = hs[hs.length - 1]?.label, l = ls[ls.length - 1]?.label;
  if (h === 'HH' && l === 'HL') return 'bullish';
  if (h === 'LH' && l === 'LL') return 'bearish';
  return 'range';
}

export function detectRange(swings: Swing[], ctx: number, cfg: PAConfig): { high: number; low: number } | null {
  const hs = swings.filter((s) => s.type === 'high').slice(-2), ls = swings.filter((s) => s.type === 'low').slice(-2);
  if (hs.length < 2 || ls.length < 2) return null;
  const tol = cfg.rangeTolCtx * ctx;
  if (Math.abs(hs[0].price - hs[1].price) > tol || Math.abs(ls[0].price - ls[1].price) > tol) return null;
  const high = Math.max(hs[0].price, hs[1].price), low = Math.min(ls[0].price, ls[1].price);
  return high > low ? { high, low } : null;
}

export function analyzeStructure(c: Candle[], cfg: PAConfig = DEFAULT_PA): PAResult {
  const swings: Swing[] = []; const events: StructureEvent[] = [];
  const k = cfg.k;
  for (let i = 0; i < c.length; i++) {
    // 1) confirm a swing at p = i - k, using only bars <= i
    const p = i - k;
    if (p >= k) {
      let isHigh = true, isLow = true;
      for (let j = p - k; j < p; j++) { if (c[j].h >= c[p].h) isHigh = false; if (c[j].l <= c[p].l) isLow = false; }
      for (let j = p + 1; j <= p + k; j++) { if (c[j].h > c[p].h) isHigh = false; if (c[j].l < c[p].l) isLow = false; }
      const ctx = ctxRangeAt(c, i, cfg.ctxPeriod);
      for (const type of ['high', 'low'] as const) {
        if (type === 'high' ? !isHigh : !isLow) continue;
        const price = type === 'high' ? c[p].h : c[p].l;
        const last = swings[swings.length - 1];
        if (last && last.type === type) {                       // same side twice in a row: keep the more extreme
          const more = type === 'high' ? price > last.price : price < last.price;
          if (more) { Object.assign(last, { idx: p, ts: c[p].ts, price, confirmedIdx: i, broken: false }); last.label = labelFor(swings, swings.length - 1, cfg.eqTolCtx * ctx); }
          continue;
        }
        if (last && Math.abs(price - last.price) < cfg.minSwingCtx * ctx) continue;   // insignificant wiggle
        swings.push({ type, idx: p, ts: c[p].ts, price, confirmedIdx: i, label: null, broken: false });
        swings[swings.length - 1].label = labelFor(swings, swings.length - 1, cfg.eqTolCtx * ctx);
      }
    }
    // 2) structure break by CLOSE against the latest unbroken swing on each side
    const lastHigh = [...swings].reverse().find((s) => s.type === 'high');
    const lastLow = [...swings].reverse().find((s) => s.type === 'low');
    const trend = trendOf(swings);
    if (lastHigh && !lastHigh.broken && c[i].c > lastHigh.price) {
      lastHigh.broken = true;
      events.push({ kind: trend === 'bearish' ? 'CHOCH' : 'BOS', direction: 'up', idx: i, ts: c[i].ts, level: lastHigh.price, swingTs: lastHigh.ts, context: trend === 'range' ? 'range' : 'trend' });
    } else if (lastLow && !lastLow.broken && c[i].c < lastLow.price) {
      lastLow.broken = true;
      events.push({ kind: trend === 'bullish' ? 'CHOCH' : 'BOS', direction: 'down', idx: i, ts: c[i].ts, level: lastLow.price, swingTs: lastLow.ts, context: trend === 'range' ? 'range' : 'trend' });
    }
  }
  const ctx = c.length ? ctxRangeAt(c, c.length - 1, cfg.ctxPeriod) : 0;
  const trend = trendOf(swings);
  return { swings, events, trend, range: trend === 'range' ? detectRange(swings, ctx, cfg) : null, ctxRange: ctx };
}
