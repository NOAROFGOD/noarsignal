import { TF_SECONDS, type Candle, type Timeframe } from '../types.ts';
import { ProviderError, type FetchLike, type MarketProvider } from './types.ts';

/**
 * Bitstamp OHLC (free, no key, real USD pairs): the fallback for BTCUSD / EURUSD when Binance answers HTTP 451 / 403 (region-blocked from the
 * Cloudflare data centre that runs the Worker). Always asked with BOTH start and end, so the window is deterministic (never "latest N").
 * Bitstamp omits intervals with no trades, so a gap is possible on thin pairs; an incomplete M15 / H1 bucket is never built from it (see aggregate()).
 */
const PAIR: Record<string, string> = { BTCUSD: 'btcusd', EURUSD: 'eurusd' };
const BASE = 'https://www.bitstamp.net/api/v2/ohlc';
export const BITSTAMP_MAX = 1000;

export function parseBitstamp(body: unknown, symbol: string, tf: Timeframe, nowTs: number): Candle[] {
  const rows = (body as { data?: { ohlc?: unknown } } | null)?.data?.ohlc;
  if (!Array.isArray(rows)) throw new ProviderError('bad_data', 'bitstamp: missing ohlc array');
  const size = TF_SECONDS[tf], byTs = new Map<number, Candle>();
  for (const r of rows as Array<Record<string, unknown>>) {
    const ts = Number(r.timestamp); const [o, h, l, c] = [r.open, r.high, r.low, r.close].map(Number); const v = Number(r.volume);
    if (!Number.isInteger(ts) || ts % size !== 0 || ![o, h, l, c].every((x) => Number.isFinite(x) && x > 0) || h < Math.max(o, c) || l > Math.min(o, c)) continue;   // glitch row: dropped, never repaired
    byTs.set(ts, { symbol, tf, ts, o, h, l, c, v: Number.isFinite(v) && v > 0 ? v : undefined, source: 'bitstamp', closed: ts + size <= nowTs });
  }
  return [...byTs.values()].sort((a, b) => a.ts - b.ts);
}

function check(res: { status: number }): void {
  if (res.status === 429) throw new ProviderError('rate_limited', 'HTTP 429');
  if (res.status === 451 || res.status === 403) throw new ProviderError('auth', `HTTP ${res.status} (region blocked)`);
  if (res.status >= 400) throw new ProviderError('unavailable', `HTTP ${res.status}`);
}

/** Candles whose open time is in [start, start + (limit-1) * step]. May be empty (nothing traded / future window). */
export async function fetchBitstampWindow(symbol: string, tf: Timeframe, start: number, limit: number, nowTs: number, f: FetchLike): Promise<Candle[]> {
  const pair = PAIR[symbol]; if (!pair) throw new ProviderError('bad_data', 'unsupported symbol');
  const size = TF_SECONDS[tf], n = Math.min(Math.max(limit, 1), BITSTAMP_MAX);
  const res = await f(`${BASE}/${pair}/?step=${size}&limit=${n}&start=${start}&end=${start + (n - 1) * size}`);
  check(res);
  return parseBitstamp(await res.json(), symbol, tf, nowTs);
}

/** Live provider: the newest `count` bars, paged backwards (at most 3 pages = 3000 bars). */
export function bitstamp(): MarketProvider {
  return {
    id: 'bitstamp', role: 'primary', signalEligible: true,
    async fetchCandles(symbol, tf, count, nowTs, f: FetchLike) {
      if (!PAIR[symbol]) throw new ProviderError('bad_data', 'unsupported symbol');
      const size = TF_SECONDS[tf], all = new Map<number, Candle>();
      let start = Math.floor(nowTs / size) * size - (BITSTAMP_MAX - 1) * size;
      for (let page = 0; page < Math.min(3, Math.ceil(count / BITSTAMP_MAX)); page++) {
        const rows = await fetchBitstampWindow(symbol, tf, start, BITSTAMP_MAX, nowTs, f);
        if (!rows.length) break;
        for (const r of rows) all.set(r.ts, r);
        start -= BITSTAMP_MAX * size;
      }
      return [...all.values()].sort((a, b) => a.ts - b.ts).slice(-count);
    },
  };
}
