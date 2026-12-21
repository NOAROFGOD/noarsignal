import type { Timeframe } from './types.ts';

/**
 * One place that says what each tradable symbol is. Everything that used to hard-code XAUUSD / source='yahoo' / gold weekend hours asks this instead.
 *  - primarySource: the `source` value of the candles the analysis engine reads (the primary series).
 *  - XAUUSD is traded on PAXG: Binance SPOT PAXGUSDT, a token backed by 1 oz of gold. Candles, live ticks, signals, zones, SL / TP, tracking and backtest all use it.
 *    It is NOT spot gold: it sits a few dollars off a broker's XAUUSD (see docs/GOLD_LIVE_PAXG.md). Twelve Data and Yahoo are no longer used for it.
 *  - BTCUSD / EURUSD come from Binance SPOT (BTCUSDT / EURUSDT): the quote is USDT, not USD, so the price can differ from a broker's USD quote by the USDT basis.
 */
export type SymbolId = 'XAUUSD' | 'BTCUSD' | 'EURUSD';
export interface SymbolProfile {
  id: SymbolId;
  digits: number;                 // price precision for signal rounding / display
  primarySource: 'binance';
  binanceSymbol: string;          // Binance SPOT market that is the primary feed (XAUUSD: PAXGUSDT)
  market: 'forex-hours' | '24x7'; // 24x7: no weekend gap, never filtered as a closure
  graceSeconds: number;           // a bar is trusted this long after its close (Binance closes are final at once)
  stream: boolean;                // streamed live through the PriceStream Durable Object (bars + ticks; the Binance series is the primary feed)
  btSpread: number; btSlippage: number;   // backtest cost defaults in PRICE UNITS. PLACEHOLDERS: calibrate against the spread/slippage you actually get
}

export const SYMBOLS: Record<SymbolId, SymbolProfile> = {
  XAUUSD: { id: 'XAUUSD', digits: 2, primarySource: 'binance', binanceSymbol: 'PAXGUSDT', market: 'forex-hours', graceSeconds: 1, stream: true, btSpread: 0.3, btSlippage: 0.1 },
  BTCUSD: { id: 'BTCUSD', digits: 2, primarySource: 'binance', binanceSymbol: 'BTCUSDT', market: '24x7', graceSeconds: 1, stream: true, btSpread: 2, btSlippage: 1 },
  EURUSD: { id: 'EURUSD', digits: 5, primarySource: 'binance', binanceSymbol: 'EURUSDT', market: '24x7', graceSeconds: 1, stream: true, btSpread: 0.0001, btSlippage: 0.00005 },
};
export const SYMBOL_IDS: SymbolId[] = ['BTCUSD'];   // active markets; the other profiles only describe old stored rows
export const DEFAULT_SYMBOL: SymbolId = 'BTCUSD';
export const STREAMED = SYMBOL_IDS.filter((s) => SYMBOLS[s].stream);

export const profile = (symbol: string): SymbolProfile => SYMBOLS[symbol as SymbolId] ?? SYMBOLS.BTCUSD;
export const primarySource = (symbol: string): string => profile(symbol).primarySource;
export const isSymbol = (s: string): s is SymbolId => SYMBOL_IDS.includes(s as SymbolId);
/** settings key holding the latest tick (XAUUSD keeps the original key so existing rows and tests keep working). */
export const tickKey = (symbol: string): string => (symbol === 'XAUUSD' ? 'feed.last_tick' : `feed.last_tick.${symbol}`);
export const nextTryKey = (symbol: string): string => (symbol === 'XAUUSD' ? 'feed.next_try' : `feed.next_try.${symbol}`);
export const binanceStreamName = (symbol: string): string => profile(symbol).binanceSymbol.toLowerCase();
export const symbolFromBinance = (binanceSymbol: string): SymbolId | null => SYMBOL_IDS.find((s) => SYMBOLS[s].binanceSymbol === binanceSymbol.toUpperCase()) ?? null;


export const TFS: Timeframe[] = ['M5', 'M15', 'H1'];
