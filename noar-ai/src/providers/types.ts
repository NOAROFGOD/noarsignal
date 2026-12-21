import type { Candle, Timeframe } from '../types.ts';

export type ProviderRole = 'primary' | 'secondary' | 'historical';
export type FetchLike = (url: string, init?: { headers?: Record<string, string> }) => Promise<{ status: number; json(): Promise<unknown> }>;

export class ProviderError extends Error {
  kind: 'rate_limited' | 'auth' | 'bad_data' | 'unavailable';
  constructor(kind: ProviderError['kind'], msg: string) { super(msg); this.kind = kind; }
}

export interface MarketProvider {
  id: string;
  role: ProviderRole;
  /** Only the primary feed (Yahoo) may produce signal-eligible prices; secondary feeds only cross-check it. */
  signalEligible: boolean;
  fetchCandles(symbol: string, tf: Timeframe, count: number, nowTs: number, f: FetchLike): Promise<Candle[]>;
}
