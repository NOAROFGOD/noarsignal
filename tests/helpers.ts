import type { Candle } from '../src/types.ts';

/** Build synthetic M5 candles walking linearly through pivot prices (barsPerLeg bars per leg). SYNTHETIC test data. */
export function path(pivots: number[], barsPerLeg = 5, wick = 0.2, startTs = 1_800_000_000 - (1_800_000_000 % 3600), step = 300): Candle[] {
  const out: Candle[] = []; let ts = startTs; let prev = pivots[0];
  for (let p = 1; p < pivots.length; p++) {
    for (let b = 1; b <= barsPerLeg; b++) {
      const to = pivots[p - 1] + ((pivots[p] - pivots[p - 1]) * b) / barsPerLeg;
      out.push(bar(ts, prev, to, wick)); ts += step; prev = to;
    }
  }
  return out;
}
export function bar(ts: number, o: number, c: number, wick = 0.2, upW?: number, dnW?: number): Candle {
  const r = (x: number) => Math.round(x * 100) / 100;
  return { symbol: 'XAUUSD', tf: 'M5', ts, o: r(o), c: r(c), h: r(Math.max(o, c) + (upW ?? wick)), l: r(Math.min(o, c) - (dnW ?? wick)), source: 'test', closed: true };
}
