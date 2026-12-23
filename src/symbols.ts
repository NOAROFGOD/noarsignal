import type { Timeframe } from './types.ts';

/**
 * One place that says what each tradable symbol is. The build trades BTCUSD only.
 *  - primarySource: the `source` value of the candles the analysis engine reads (the primary series).
 *  - BTCUSD comes from Binance SPOT (BTCUSDT): the quote is USDT, not USD, so the price can differ from a broker's USD quote by the USDT basis.
 */
export type SymbolId = 'BTCUSD';
export interface SymbolProfile {
  id: SymbolId;
  digits: number;                 // price precision for signal rounding / display
  primarySource: 'binance';
  binanceSymbol: string;          // Binance SPOT market that is the primary feed
  graceSeconds: number;           // a bar is trusted this long after its close (Binance closes are final at once)
  stream: boolean;                // streamed live through the PriceStream Durable Object (bars + ticks)
  btSpread: number; btSlippage: number;   // backtest cost defaults in PRICE UNITS. PLACEHOLDERS: calibrate against the spread/slippage you actually get
}

export const SYMBOLS: Record<SymbolId, SymbolProfile> = {
  BTCUSD: { id: 'BTCUSD', digits: 2, primarySource: 'binance', binanceSymbol: 'BTCUSDT', graceSeconds: 1, stream: true, btSpread: 2, btSlippage: 1 },
};
export const SYMBOL_IDS: SymbolId[] = ['BTCUSD'];
export const DEFAULT_SYMBOL: SymbolId = 'BTCUSD';
export const STREAMED = SYMBOL_IDS.filter((s) => SYMBOLS[s].stream);

export const profile = (symbol: string): SymbolProfile => SYMBOLS[symbol as SymbolId] ?? SYMBOLS.BTCUSD;
export const primarySource = (symbol: string): string => profile(symbol).primarySource;
export const isSymbol = (s: string): s is SymbolId => SYMBOL_IDS.includes(s as SymbolId);
/** settings keys holding the latest tick / next fetch time. */
export const tickKey = (symbol: string): string => `feed.last_tick.${symbol}`;
export const nextTryKey = (symbol: string): string => `feed.next_try.${symbol}`;
export const binanceStreamName = (symbol: string): string => profile(symbol).binanceSymbol.toLowerCase();
export const symbolFromBinance = (binanceSymbol: string): SymbolId | null => SYMBOL_IDS.find((s) => SYMBOLS[s].binanceSymbol === binanceSymbol.toUpperCase()) ?? null;


export const TFS: Timeframe[] = ['M5', 'M15', 'H1'];
