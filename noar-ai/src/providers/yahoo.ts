import { TF_SECONDS, type Candle, type Timeframe } from '../types.ts';
import { validateCandle } from '../lib/candles.ts';
import { ProviderError, type FetchLike, type MarketProvider } from './types.ts';

/**
 * Yahoo Finance chart endpoint (free, no key, UNOFFICIAL: no SLA and no published rate limit). Spot gold = XAUUSD=X.
 * Intraday history limits (community-verified): 5m/15m about 58 days, 60m about 730 days. Volume for FX is 0/absent.
 * Prices come back with float noise (4012.300048828125), so they are rounded to the symbol's 2 decimals.
 */
export const YAHOO_ID = 'yahoo';   // MUST equal the `source` literal used by the candle queries (pipeline.ts, track-run.ts, backtest/run.ts)
const INTERVAL: Record<Timeframe, string> = { M5: '5m', M15: '15m', H1: '60m' };
const BARS_PER_DAY: Record<Timeframe, number> = { M5: 276, M15: 92, H1: 23 };   // gold trades ~23h/day
const DIGITS = 2;
const rd = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;
/** Yahoo tickers per symbol. BTC-USD / EURUSD=X are the REST fallback for BTCUSD / EURUSD when Binance REST is region-blocked from the Worker's data centre (HTTP 451/403). */
const TICKERS: Record<string, { ticker: string; digits: number; perDay: Record<Timeframe, number> }> = {
  XAUUSD: { ticker: 'XAUUSD=X', digits: 2, perDay: BARS_PER_DAY },
  BTCUSD: { ticker: 'BTC-USD', digits: 2, perDay: { M5: 288, M15: 96, H1: 24 } },
  EURUSD: { ticker: 'EURUSD=X', digits: 5, perDay: BARS_PER_DAY },
};

/** Smallest Yahoo `range` that still covers `count` bars (a day of margin for market closures). Yahoo accepts 5d and 1mo for intraday. */
export function rangeFor(tf: Timeframe, count: number, perDay: Record<Timeframe, number> = BARS_PER_DAY): string {
  return Math.ceil(count / perDay[tf]) + 1 <= 5 ? '5d' : '1mo';
}

/** A few recent bars (the every-minute case) are asked for by time window, so the response stays tiny; a backfill uses `range`. */
export function windowQuery(tf: Timeframe, count: number, nowTs: number, perDay: Record<Timeframe, number> = BARS_PER_DAY): string {
  return count > 60 ? `range=${rangeFor(tf, count, perDay)}` : `period1=${nowTs - (count + 2) * TF_SECONDS[tf]}&period2=${nowTs + TF_SECONDS[tf]}`;
}

export function parseChart(body: unknown, symbol: string, tf: Timeframe, nowTs: number, count: number, digits: number = DIGITS): Candle[] {
  const chart = (body as { chart?: { result?: unknown[]; error?: { code?: string; description?: string } | null } } | null)?.chart;
  if (!chart) throw new ProviderError('bad_data', 'missing chart object');
  if (chart.error) throw new ProviderError(/too many|rate/i.test(`${chart.error.code} ${chart.error.description}`) ? 'rate_limited' : 'unavailable', `yahoo error ${String(chart.error.code ?? '').slice(0, 40)}`);
  const res = chart.result?.[0] as { timestamp?: unknown; indicators?: { quote?: Array<Record<string, unknown>> } } | undefined;
  const q = res?.indicators?.quote?.[0];
  if (!res || !Array.isArray(res.timestamp) || !q) throw new ProviderError('bad_data', 'missing timestamp/quote arrays');
  const ts = res.timestamp as unknown[];
  const arr = (k: string) => { const a = q[k]; if (a !== undefined && !Array.isArray(a)) throw new ProviderError('bad_data', `${k} is not an array`); return a as unknown[] | undefined; };
  const [O, H, L, C, V] = [arr('open'), arr('high'), arr('low'), arr('close'), arr('volume')];
  if (!O || !H || !L || !C || [O, H, L, C].some((a) => a!.length !== ts.length)) throw new ProviderError('bad_data', 'array length mismatch');

  const out: Candle[] = [];
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i], vals = [O[i], H[i], L[i], C[i]];
    if (typeof t !== 'number' || vals.some((x) => typeof x !== 'number' || !Number.isFinite(x))) continue;   // Yahoo pads gaps / the forming bar with nulls
    const [o, h, l, c] = (vals as number[]).map((x) => rd(x, digits));
    const v = V?.[i]; const cd: Candle = { symbol, tf, ts: t, o, h, l, c, v: typeof v === 'number' && v > 0 ? v : undefined,
      source: YAHOO_ID, closed: t + TF_SECONDS[tf] <= nowTs };
    if (validateCandle(cd, digits).length) continue;   // glitch candle: dropped, never repaired. The resulting gap makes the engine say NO TRADE.
    out.push(cd);
  }
  if (!out.length) throw new ProviderError('bad_data', 'no usable candles');
  return out.sort((a, b) => a.ts - b.ts).slice(-count);
}

export function yahoo(id: string = YAHOO_ID): MarketProvider {
  return {
    id, role: 'primary', signalEligible: true,
    async fetchCandles(symbol, tf, count, nowTs, f: FetchLike) {
      const y = TICKERS[symbol]; if (!y) throw new ProviderError('bad_data', 'unsupported symbol');
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(y.ticker)}?interval=${INTERVAL[tf]}&${windowQuery(tf, count, nowTs, y.perDay)}&includePrePost=false`;
      const res = await f(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; noar-ai)', accept: 'application/json' } });
      if (res.status === 429) throw new ProviderError('rate_limited', 'HTTP 429');
      if (res.status === 401 || res.status === 403) throw new ProviderError('auth', `HTTP ${res.status}`);
      if (res.status >= 400) throw new ProviderError('unavailable', `HTTP ${res.status}`);
      return parseChart(await res.json(), symbol, tf, nowTs, count, y.digits);
    },
  };
}

/**
 * History by explicit time window (period1 / period2), for the backfill of a symbol that has no better source (gold without a Twelve Data key).
 * Yahoo serves 5m bars only for the last ~60 days, so older windows are refused by Yahoo (HTTP 422) and surface as an error, never as "no data".
 * An answer with no usable bar is an EMPTY list (a closed-market window); every other failure throws.
 */
export async function fetchYahooWindow(symbol: string, tf: Timeframe, from: number, to: number, nowTs: number, f: FetchLike): Promise<Candle[]> {
  const y = TICKERS[symbol]; if (!y) throw new ProviderError('bad_data', 'unsupported symbol');
  const res = await f(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(y.ticker)}?interval=${INTERVAL[tf]}&period1=${from}&period2=${to}&includePrePost=false`,
    { headers: { 'user-agent': 'Mozilla/5.0 (compatible; noar-ai)', accept: 'application/json' } });
  if (res.status === 429) throw new ProviderError('rate_limited', 'HTTP 429');
  if (res.status === 401 || res.status === 403) throw new ProviderError('auth', `HTTP ${res.status}`);
  if (res.status >= 400) throw new ProviderError('unavailable', `HTTP ${res.status} (Yahoo serves 5m history for about 60 days only)`);
  try { return parseChart(await res.json(), symbol, tf, nowTs, 1_000_000, y.digits); }
  catch (e) { if (e instanceof ProviderError && e.message === 'no usable candles') return []; throw e; }
}
