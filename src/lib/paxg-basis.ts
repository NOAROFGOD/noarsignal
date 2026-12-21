/**
 * Per-second gold price from PAXGUSDT (Binance spot, a token backed by 1 oz of gold, trades 24/7).
 * PAXG is NOT spot gold: it sits a few dollars above / below XAUUSD and the gap moves slowly. So every tick is shifted by a measured BASIS:
 *     basis = median( XAUUSD M5 close - PAXG M5 close ) over the recent bars both series have, smoothed with an EMA.
 * Used for the dashboard price only. Signals, zones, SL / TP and tracking still come from the XAUUSD candles (Twelve Data / Yahoo): this module never touches them.
 * Pure (no I/O) so Node tests can run it.
 */
export interface Pair { ts: number; xau: number; paxg: number }
export interface BasisState { value: number; at: number }

export const BASIS_MIN_PAIRS = 3;          // matching M5 bars needed before a basis is trusted
export const BASIS_MAX_PCT = 0.02;         // |basis| above 2 % of the price = something is wrong (wrong series, bad bar): refuse
export const BASIS_MAX_AGE_SECONDS = 6 * 3600;   // an older basis is not used: no price is better than a drifted one
export const BASIS_ALPHA = 0.3;            // EMA weight of the newest median

/** Median of (xau - paxg) over bars present in both series; null when there are too few pairs or the result is implausible. */
export function medianBasis(pairs: Pair[]): number | null {
  const d = pairs.filter((p) => Number.isFinite(p.xau) && Number.isFinite(p.paxg) && p.xau > 0 && p.paxg > 0).map((p) => p.xau - p.paxg).sort((a, b) => a - b);
  if (d.length < BASIS_MIN_PAIRS) return null;
  const m = d.length % 2 ? d[(d.length - 1) / 2] : (d[d.length / 2 - 1] + d[d.length / 2]) / 2;
  const ref = pairs[pairs.length - 1].xau;
  return Math.abs(m) <= ref * BASIS_MAX_PCT ? m : null;
}

export const smoothBasis = (prev: number | null, next: number | null, alpha = BASIS_ALPHA): number | null =>
  next === null ? prev : prev === null ? next : prev + alpha * (next - prev);

/** Gold spot is closed from Friday 22:00 UTC to Sunday 22:00 UTC (same rule as the candle feed). PAXG keeps trading then: its ticks are not gold's price and are not shown. */
export function goldClosed(nowSec: number): boolean {
  const d = new Date(nowSec * 1000), day = d.getUTCDay(), h = d.getUTCHours();
  return day === 6 || (day === 5 && h >= 22) || (day === 0 && h < 22);
}

/** The quote to show for XAUUSD, or null when there is nothing trustworthy to show (market closed, no basis yet, basis too old). */
export function goldQuote(book: { bid: number; ask: number } | undefined, basis: BasisState | null, nowSec: number): { bid: number; ask: number; basis: number } | null {
  if (!book || !basis || goldClosed(nowSec) || nowSec - basis.at > BASIS_MAX_AGE_SECONDS || !(basis.value === basis.value)) return null;
  const r = (x: number) => Math.round(x * 100) / 100;
  return { bid: r(book.bid + basis.value), ask: r(book.ask + basis.value), basis: r(basis.value) };
}
