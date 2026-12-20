import { TF_SECONDS, type Candle, type Timeframe } from '../types.ts';
import { ProviderError, type FetchLike, type MarketProvider } from './types.ts';

const INTERVAL: Record<Timeframe, string> = { M5: '5min', M15: '15min', H1: '1h' };

/** "2026-12-19 14:05:00" (requested with timezone=UTC) -> unix seconds. */
export function parseTdDatetime(s: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}):(\d{2}))?$/.exec(s);
  if (!m) return null;
  return Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)) / 1000);
}

export function parseTimeSeries(body: unknown, symbol: string, tf: Timeframe, nowTs: number, source: string): Candle[] {
  const b = body as Record<string, unknown> | null;
  if (!b || typeof b !== 'object') throw new ProviderError('bad_data', 'non-object response');
  if (b.status === 'error' || typeof b.code === 'number') {
    const code = Number(b.code);
    if (code === 429) throw new ProviderError('rate_limited', 'rate limit');
    if (code === 401 || code === 403) throw new ProviderError('auth', 'auth/plan error');
    throw new ProviderError('unavailable', `provider error ${code}`);
  }
  if (!Array.isArray(b.values)) throw new ProviderError('bad_data', 'missing values');
  const out: Candle[] = [];
  for (const v of b.values as Array<Record<string, string>>) {
    const ts = parseTdDatetime(String(v.datetime));
    const [o, h, l, c] = [v.open, v.high, v.low, v.close].map(Number);
    if (ts == null || ![o, h, l, c].every(Number.isFinite)) throw new ProviderError('bad_data', 'unparseable candle');
    const vol = v.volume != null ? Number(v.volume) : undefined;
    out.push({ symbol, tf, ts, o, h, l, c, v: vol != null && Number.isFinite(vol) ? vol : undefined,
      source, closed: ts + TF_SECONDS[tf] <= nowTs });   // forming candle is flagged open
  }
  return out.sort((a, z) => a.ts - z.ts);
}

export function twelveData(apiKey: string, role: 'primary' | 'secondary' | 'historical' = 'primary'): MarketProvider {
  return {
    id: 'twelvedata', role, signalEligible: false,
    async fetchCandles(symbol, tf, count, nowTs, f: FetchLike) {
      if (symbol !== 'XAUUSD') throw new ProviderError('bad_data', 'unsupported symbol');
      const url = `https://api.twelvedata.com/time_series?symbol=XAU/USD&interval=${INTERVAL[tf]}` +
        `&outputsize=${Math.min(Math.max(count, 1), 5000)}&timezone=UTC&order=ASC&apikey=${encodeURIComponent(apiKey)}`;
      const res = await f(url);
      if (res.status === 429) throw new ProviderError('rate_limited', 'HTTP 429');
      if (res.status >= 500) throw new ProviderError('unavailable', `HTTP ${res.status}`);
      return parseTimeSeries(await res.json(), symbol, tf, nowTs, 'twelvedata');
    },
  };
}
