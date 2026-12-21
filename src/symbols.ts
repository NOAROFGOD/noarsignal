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
  stream: boolean;                // streamed live through the PriceStream Durable Object (bars + ticks; the Binance series is the primary feed)
  liveTick?: string;              // Binance SPOT market used ONLY for the per-second dashboard price (gold: PAXGUSDT, a gold-backed token). Never stored as candles, never used for signals.
  btSpread: number; btSlippage: number;   // backtest cost defaults in PRICE UNITS. PLACEHOLDERS: calibrate against the spread/slippage you actually get
}

export const SYMBOLS: Record<SymbolId, SymbolProfile> = {
  XAUUSD: { id: 'XAUUSD', digits: 2, primarySource: 'yahoo', binanceSymbol: 'XAUUSDT', market: 'forex-hours', graceSeconds: 15, stream: false, liveTick: 'PAXGUSDT', btSpread: 0.3, btSlippage: 0.1 },
  BTCUSD: { id: 'BTCUSD', digits: 2, primarySource: 'binance', binanceSymbol: 'BTCUSDT', market: '24x7', graceSeconds: 1, stream: true, btSpread: 2, btSlippage: 1 },
  EURUSD: { id: 'EURUSD', digits: 5, primarySource: 'binance', binanceSymbol: 'EURUSDT', market: '24x7', graceSeconds: 1, stream: true, btSpread: 0.0001, btSlippage: 0.00005 },
};
export const SYMBOL_IDS = Object.keys(SYMBOLS) as SymbolId[];
export const DEFAULT_SYMBOL: SymbolId = 'XAUUSD';
export const STREAMED = SYMBOL_IDS.filter((s) => SYMBOLS[s].stream);
/** Symbols whose dashboard price comes from a proxy market (gold <- PAXGUSDT) shifted by a measured basis, see lib/paxg-basis.ts. */
export const LIVE_TICK_SYMBOLS = SYMBOL_IDS.filter((s) => SYMBOLS[s].liveTick);
export const liveTickName = (symbol: string): string => (profile(symbol).liveTick ?? '').toLowerCase();
export const symbolFromLiveTick = (binanceSymbol: string): SymbolId | null => LIVE_TICK_SYMBOLS.find((s) => SYMBOLS[s].liveTick === binanceSymbol.toUpperCase()) ?? null;

export const profile = (symbol: string): SymbolProfile => SYMBOLS[symbol as SymbolId] ?? SYMBOLS[DEFAULT_SYMBOL];
export const primarySource = (symbol: string): string => profile(symbol).primarySource;
export const isSymbol = (s: string): s is SymbolId => s in SYMBOLS;
/** settings key holding the latest tick (XAUUSD keeps the original key so existing rows and tests keep working). */
export const tickKey = (symbol: string): string => (symbol === 'XAUUSD' ? 'feed.last_tick' : `feed.last_tick.${symbol}`);
export const nextTryKey = (symbol: string): string => (symbol === 'XAUUSD' ? 'feed.next_try' : `feed.next_try.${symbol}`);
export const binanceStreamName = (symbol: string): string => profile(symbol).binanceSymbol.toLowerCase();
export const symbolFromBinance = (binanceSymbol: string): SymbolId | null => SYMBOL_IDS.find((s) => SYMBOLS[s].binanceSymbol === binanceSymbol.toUpperCase() && SYMBOLS[s].primarySource === 'binance') ?? null;


export const TFS: Timeframe[] = ['M5', 'M15', 'H1'];
