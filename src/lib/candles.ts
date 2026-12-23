import { TF_SECONDS, type Candle, type Timeframe } from '../types.ts';
import { SYMBOL_IDS, profile } from '../symbols.ts';

/** Strip broker suffixes/prefixes: "BTCUSD.m", "BTCUSDpro", "#BTCUSD" -> "BTCUSD". */
export function normalizeSymbol(raw: string, canonical: readonly string[] = SYMBOL_IDS): string | null {
  const s = String(raw).toUpperCase().replace(/[^A-Z0-9]/g, '');
  for (const c of canonical) if (s.includes(c)) return c;
  return null;
}

export function alignedOpenTime(ts: number, tf: Timeframe): boolean {
  return Number.isInteger(ts) && ts % TF_SECONDS[tf] === 0;
}

/**
 * Convert a broker-server timestamp to UTC using the offset the sender reports
 * (serverUtcOffsetSeconds = serverTime - utcTime). Never guess the offset.
 */
export function serverToUtc(serverTs: number, serverUtcOffsetSeconds: number): number {
  return serverTs - serverUtcOffsetSeconds;
}

export function validateCandle(c: Candle, digits: number): string[] {
  const errs: string[] = [];
  const { o, h, l, c: cl } = c;
  if (![o, h, l, cl].every((x) => Number.isFinite(x) && x > 0)) errs.push('non-positive or non-finite price');
  if (h < Math.max(o, cl) || l > Math.min(o, cl) || h < l) errs.push('inconsistent OHLC');
  if (!alignedOpenTime(c.ts, c.tf)) errs.push('timestamp not aligned to timeframe');
  const f = 10 ** digits;
  for (const x of [o, h, l, cl]) if (Math.abs(Math.round(x * f) / f - x) > 1e-9) { errs.push('price exceeds symbol precision'); break; }
  return errs;
}

/** Sort ascending and drop duplicate (ts) entries, keeping the last received. */
export function dedupeCandles(list: Candle[]): { candles: Candle[]; duplicates: number } {
  const m = new Map<number, Candle>();
  for (const c of list) m.set(c.ts, c);
  const candles = [...m.values()].sort((a, b) => a.ts - b.ts);
  return { candles, duplicates: list.length - candles.length };
}

/** Find missing candle open times between consecutive candles. */
export function findGaps(sorted: Candle[], tf: Timeframe): number[] {
  const step = TF_SECONDS[tf]; const missing: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    for (let t = sorted[i - 1].ts + step; t < sorted[i].ts; t += step) missing.push(t);
  }
  return missing;
}

/** A closed candle is stale if its close time is older than maxAgeSeconds. */
export function isStale(lastCandleOpenTs: number, tf: Timeframe, nowTs: number, maxAgeSeconds: number): boolean {
  return nowTs - (lastCandleOpenTs + TF_SECONDS[tf]) > maxAgeSeconds;
}
