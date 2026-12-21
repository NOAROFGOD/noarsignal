import { TF_SECONDS, type Candle, type Timeframe } from '../types.ts';
import { ProviderError, type FetchLike, type MarketProvider } from './types.ts';

/**
 * PAXG (gold token) from exchanges OTHER than Binance, used only when Binance REST answers HTTP 451 / 403 from the Worker's data centre.
 * Both are free, no key, real PAXG/USD markets (Binance's is PAXG/USDT, so the price can differ by the USDT basis: a small step when the source changes).
 *   - Coinbase Exchange: /products/PAXG-USD/candles, max 300 bars per request, any window (so it can also serve history).
 *   - Kraken: /0/public/OHLC?pair=PAXGUSD, only the newest 720 bars (live backfill only, no history).
 */
const CB_GRAN: Record<Timeframe, number> = { M5: 300, M15: 900, H1: 3600 };
const KR_INTERVAL: Record<Timeframe, number> = { M5: 5, M15: 15, H1: 60 };
export const COINBASE_MAX = 300;
const UA = { headers: { 'user-agent': 'Mozilla/5.0 (compatible; noar-ai)', accept: 'application/json' } };

function check(res: { status: number }): void {
  if (res.status === 429) throw new ProviderError('rate_limited', 'HTTP 429');
  if (res.status === 451 || res.status === 403) throw new ProviderError('auth', `HTTP ${res.status} (region blocked)`);
  if (res.status >= 400) throw new ProviderError('unavailable', `HTTP ${res.status}`);
}
const sane = (o: number, h: number, l: number, c: number) => [o, h, l, c].every((x) => Number.isFinite(x) && x > 0) && h >= Math.max(o, c) && l <= Math.min(o, c);

/** Coinbase rows: [time, low, high, open, close, volume], newest first. Glitch rows are dropped, never repaired. */
export function parseCoinbase(body: unknown, symbol: string, tf: Timeframe, nowTs: number): Candle[] {
  if (!Array.isArray(body)) throw new ProviderError('bad_data', 'coinbase: not an array');
  const size = TF_SECONDS[tf], byTs = new Map<number, Candle>();
  for (const r of body) {
    if (!Array.isArray(r) || r.length < 5) continue;
    const ts = Number(r[0]); const [l, h, o, c] = [r[1], r[2], r[3], r[4]].map(Number); const v = Number(r[5]);
    if (!Number.isInteger(ts) || ts % size !== 0 || !sane(o, h, l, c)) continue;
    byTs.set(ts, { symbol, tf, ts, o, h, l, c, v: Number.isFinite(v) && v > 0 ? v : undefined, source: 'coinbase', closed: ts + size <= nowTs });
  }
  return [...byTs.values()].sort((a, b) => a.ts - b.ts);
}

/** Bars whose open time is in [start, start + (limit-1) * step]. May be empty. */
export async function fetchCoinbaseWindow(symbol: string, tf: Timeframe, start: number, limit: number, nowTs: number, f: FetchLike): Promise<Candle[]> {
  if (symbol !== 'XAUUSD') throw new ProviderError('bad_data', 'unsupported symbol');
  const size = TF_SECONDS[tf], n = Math.min(Math.max(limit, 1), COINBASE_MAX);
  const iso = (t: number) => new Date(t * 1000).toISOString().slice(0, 19) + 'Z';
  const res = await f(`https://api.exchange.coinbase.com/products/PAXG-USD/candles?granularity=${CB_GRAN[tf]}&start=${iso(start)}&end=${iso(start + n * size)}`, UA);
  check(res);
  return parseCoinbase(await res.json(), symbol, tf, nowTs).filter((c) => c.ts >= start && c.ts < start + n * size);
}

export function coinbasePaxg(): MarketProvider {
  return {
    id: 'coinbase-paxg', role: 'primary', signalEligible: true,
    async fetchCandles(symbol, tf, count, nowTs, f: FetchLike) {
      const size = TF_SECONDS[tf], n = Math.min(Math.max(count, 1), COINBASE_MAX);
      return fetchCoinbaseWindow(symbol, tf, Math.floor(nowTs / size) * size - (n - 1) * size, n, nowTs, f);
    },
  };
}

/** Kraken rows: [time, open, high, low, close, vwap, volume, count]; the last row is the forming bar. */
export function parseKraken(body: unknown, symbol: string, tf: Timeframe, nowTs: number): Candle[] {
  const b = body as { error?: unknown[]; result?: Record<string, unknown> } | null;
  if (b?.error && Array.isArray(b.error) && b.error.length) throw new ProviderError('unavailable', `kraken: ${String(b.error[0]).slice(0, 60)}`);
  const key = b?.result ? Object.keys(b.result).find((k) => k !== 'last') : undefined;
  const rows = key ? b!.result![key] : null;
  if (!Array.isArray(rows)) throw new ProviderError('bad_data', 'kraken: missing result');
  const size = TF_SECONDS[tf], byTs = new Map<number, Candle>();
  for (const r of rows) {
    if (!Array.isArray(r) || r.length < 7) continue;
    const ts = Number(r[0]); const [o, h, l, c] = [r[1], r[2], r[3], r[4]].map(Number); const v = Number(r[6]);
    if (!Number.isInteger(ts) || ts % size !== 0 || !sane(o, h, l, c)) continue;
    byTs.set(ts, { symbol, tf, ts, o, h, l, c, v: Number.isFinite(v) && v > 0 ? v : undefined, source: 'kraken', closed: ts + size <= nowTs });
  }
  return [...byTs.values()].sort((a, b) => a.ts - b.ts);
}

export function krakenPaxg(): MarketProvider {
  return {
    id: 'kraken-paxg', role: 'primary', signalEligible: true,
    async fetchCandles(symbol, tf, count, nowTs, f: FetchLike) {
      if (symbol !== 'XAUUSD') throw new ProviderError('bad_data', 'unsupported symbol');
      const size = TF_SECONDS[tf];
      const res = await f(`https://api.kraken.com/0/public/OHLC?pair=PAXGUSD&interval=${KR_INTERVAL[tf]}&since=${nowTs - (Math.min(count, 700) + 1) * size}`, UA);
      check(res);
      return parseKraken(await res.json(), symbol, tf, nowTs).slice(-count);
    },
  };
}
