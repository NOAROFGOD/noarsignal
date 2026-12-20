import { TF_SECONDS, type Candle, type Timeframe } from '../types.ts';
import { ProviderError, type FetchLike, type MarketProvider } from './types.ts';

/**
 * Binance USDT-margined perpetual XAUUSDT (launched 2026-01): free, no key, public market data. CROSS-CHECK ONLY.
 * It is a perpetual (a basis against spot gold exists), it trades on weekends, and it is geo-restricted (HTTP 451 from
 * some regions, which can include the Cloudflare data centre that runs the cron). So it is compared by OFFSET, never mixed into the signal series.
 */
const INTERVAL: Record<Timeframe, string> = { M5: '5m', M15: '15m', H1: '1h' };

export function parseKlines(body: unknown, symbol: string, tf: Timeframe, nowTs: number): Candle[] {
  if (!Array.isArray(body)) throw new ProviderError('bad_data', 'klines is not an array');
  const out: Candle[] = [];
  for (const k of body) {
    if (!Array.isArray(k) || k.length < 6) throw new ProviderError('bad_data', 'malformed kline');
    const ts = Math.floor(Number(k[0]) / 1000); const [o, h, l, c] = [k[1], k[2], k[3], k[4]].map(Number);
    if (!Number.isInteger(ts) || ts % TF_SECONDS[tf] !== 0 || ![o, h, l, c].every((x) => Number.isFinite(x) && x > 0)) throw new ProviderError('bad_data', 'unparseable kline');
    out.push({ symbol, tf, ts, o, h, l, c, source: 'binance', closed: ts + TF_SECONDS[tf] <= nowTs });
  }
  return out.sort((a, b) => a.ts - b.ts);
}

export function binance(): MarketProvider {
  return {
    id: 'binance', role: 'secondary', signalEligible: false,
    async fetchCandles(symbol, tf, count, nowTs, f: FetchLike) {
      if (symbol !== 'XAUUSD') throw new ProviderError('bad_data', 'unsupported symbol');
      const res = await f(`https://fapi.binance.com/fapi/v1/klines?symbol=XAUUSDT&interval=${INTERVAL[tf]}&limit=${Math.min(Math.max(count, 1), 1500)}`);
      if (res.status === 429 || res.status === 418) throw new ProviderError('rate_limited', `HTTP ${res.status}`);
      if (res.status === 451 || res.status === 403) throw new ProviderError('auth', `HTTP ${res.status} (region blocked)`);
      if (res.status >= 400) throw new ProviderError('unavailable', `HTTP ${res.status}`);
      return parseKlines(await res.json(), symbol, tf, nowTs);
    },
  };
}
