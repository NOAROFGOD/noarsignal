import type { Timeframe } from './types.ts';

/**
 * One place that says what each tradable symbol is. Everything that used to hard-code XAUUSD / source='yahoo' / gold weekend hours asks this instead.
 *  - primarySource: the `source` value of the candles the analysis engine reads (the primary series).
 *  - XAUUSD keeps its existing behaviour (Twelve Data/Yahoo primary, Binance XAUUSDT perp as cross-check).
 *  - BTCUSD / EURUSD come from Binance SPOT (BTCUSDT / EURUSDT): the quote is USDT, not USD, so the price can differ from a broker's USD quote by the USDT basis.
 */
export type SymbolId = 'XAUUSD' | 'BTCUSD' | 'EURUSD';
export interface SymbolProfile {
  id: SymbolId;
  digits: number;                 // price precision for signal rounding / display
  primarySource: 'yahoo' | 'binance';
  binanceSymbol: string;          // Binance market used for the cross-check (XAUUSD) or as the primary feed (others)
  market: 'forex-hours' | '24x7'; // 24x7: no weekend gap, never filtered as a closure
  graceSeconds: number;           // a bar is trusted this long after its close (Binance closes are final at once)
  stream: boolean;                // streamed live through the PriceStream Durable Object
  btSpread: number; btSlippage: number;   // backtest cost defaults in PRICE UNITS. PLACEHOLDERS: calibrate against the spread/slippage you actually get
}

export const SYMBOLS: Record<SymbolId, SymbolProfile> = {
  XAUUSD: { id: 'XAUUSD', digits: 2, primarySource: 'yahoo', binanceSymbol: 'XAUUSDT', market: 'forex-hours', graceSeconds: 15, stream: false, btSpread: 0.3, btSlippage: 0.1 },
  BTCUSD: { id: 'BTCUSD', digits: 2, primarySource: 'binance', binanceSymbol: 'BTCUSDT', market: '24x7', graceSeconds: 1, stream: true, btSpread: 2, btSlippage: 1 },
  EURUSD: { id: 'EURUSD', digits: 5, primarySource: 'binance', binanceSymbol: 'EURUSDT', market: '24x7', graceSeconds: 1, stream: true, btSpread: 0.0001, btSlippage: 0.00005 },
};
export const SYMBOL_IDS = Object.keys(SYMBOLS) as SymbolId[];
export const DEFAULT_SYMBOL: SymbolId = 'XAUUSD';
export const STREAMED = SYMBOL_IDS.filter((s) => SYMBOLS[s].stream);

export const profile = (symbol: string): SymbolProfile => SYMBOLS[symbol as SymbolId] ?? SYMBOLS[DEFAULT_SYMBOL];
export const primarySource = (symbol: string): string => profile(symbol).primarySource;
export const isSymbol = (s: string): s is SymbolId => s in SYMBOLS;
/** settings key holding the latest tick (XAUUSD keeps the original key so existing rows and tests keep working). */
export const tickKey = (symbol: string): string => (symbol === 'XAUUSD' ? 'feed.last_tick' : `feed.last_tick.${symbol}`);
export const nextTryKey = (symbol: string): string => (symbol === 'XAUUSD' ? 'feed.next_try' : `feed.next_try.${symbol}`);
export const binanceStreamName = (symbol: string): string => profile(symbol).binanceSymbol.toLowerCase();
export const symbolFromBinance = (binanceSymbol: string): SymbolId | null => SYMBOL_IDS.find((s) => SYMBOLS[s].binanceSymbol === binanceSymbol.toUpperCase() && SYMBOLS[s].primarySource === 'binance') ?? null;

/** Per-symbol view of the env: digits come from the profile (gold keeps PRICE_DIGITS), SL bounds from `<SYMBOL>_SL_MIN_DISTANCE` / `_MAX_DISTANCE` (gold keeps the unprefixed ones). */
export function symbolEnv<T extends object>(env: T, symbol: string): T {
  if (symbol === 'XAUUSD') return env;
  const e = env as unknown as Record<string, string | undefined>;
  const tickBased = ['ACCOUNT_BALANCE', 'RISK_PCT', 'MAX_RISK_AMOUNT', 'ACCOUNT_CURRENCY', 'TICK_SIZE', 'TICK_VALUE', 'VOLUME_MIN', 'VOLUME_STEP', 'VOLUME_MAX'];
  const out: Record<string, string | undefined> = { ...e, PRICE_DIGITS: String(profile(symbol).digits), SL_MIN_DISTANCE: e[`${symbol}_SL_MIN_DISTANCE`] ?? '', SL_MAX_DISTANCE: e[`${symbol}_SL_MAX_DISTANCE`] ?? '',
    SL_FIXED_DISTANCE: e[`${symbol}_SL_FIXED_DISTANCE`] ?? '', SL_FIXED_PCT: e[`${symbol}_SL_FIXED_PCT`] ?? '',
    SL_ATR_MULT: e[`${symbol}_SL_ATR_MULT`] ?? '', SL_ATR_MIN_PCT: e[`${symbol}_SL_ATR_MIN_PCT`] ?? '', SL_ATR_MAX_PCT: e[`${symbol}_SL_ATR_MAX_PCT`] ?? '' };   // gold's fixed stop must never apply to BTC / EUR
  for (const k of tickBased) out[k] = e[`${symbol}_${k}`] ?? '';   // gold's contract figures must never size a BTC or EUR position
  return out as unknown as T;
}

export const TFS: Timeframe[] = ['M5', 'M15', 'H1'];
