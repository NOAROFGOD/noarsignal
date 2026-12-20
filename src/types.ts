export type Timeframe = 'M5' | 'M15' | 'H1';
export const TF_SECONDS: Record<Timeframe, number> = { M5: 300, M15: 900, H1: 3600 };

export type SignalState =
  | 'WAITING' | 'CONFIRMED' | 'ACTIVE' | 'TP1_HIT' | 'TP2_HIT' | 'TP3_HIT'
  | 'SL_HIT' | 'INVALIDATED' | 'EXPIRED';

export interface Candle {
  symbol: string; tf: Timeframe; ts: number;
  o: number; h: number; l: number; c: number; v?: number;
  source: string; closed: boolean;
}

export type Role = 'sender' | 'viewer' | 'admin';

export interface Env {
  DB: D1Database;
  AI: Ai;
  LIVE_HUB: DurableObjectNamespace;
  PRICE_STREAM: DurableObjectNamespace;   // Binance WebSocket client for BTCUSD / EURUSD (src/price-stream.ts)
  ANALYSIS_QUEUE: Queue<AnalysisJob>;
  ASSETS: Fetcher;
  TOKEN_SENDER?: string; TOKEN_VIEWER: string; TOKEN_ADMIN: string;
  KEYS?: KVNamespace;          // License Keys + login sessions (same namespace NOARSignal uses)
  ADMIN_KEY?: string;          // login key that grants role admin; falls back to TOKEN_ADMIN
  ALLOWED_ORIGINS: string;
  STALE_CANDLE_SECONDS: string; DISCREPANCY_TOLERANCE: string; TWELVEDATA_DAILY_BUDGET: string;
  TWELVEDATA_API_KEY?: string;
  FEED_POLL_MINUTES?: string;
  MODEL_VISION: string; MODEL_REASONING: string; MODEL_EXPLAIN: string; MODEL_LEARNING: string;
  VISION_MIN_CONFIDENCE?: string; VISION_TIMEOUT_MS?: string;
  // Phase 10 signal rules. Empty string = not configured. SL distance bounds are deliberately never defaulted.
  MIN_RR?: string; ENTRY_MIN_TOUCH?: string; ENTRY_MAX_TOUCH?: string; COUNTER_TREND_MAX_HOLD_BARS?: string; TP_RR?: string; SL_MIN_DISTANCE?: string; SL_MAX_DISTANCE?: string; SL_FIXED_DISTANCE?: string; SL_FIXED_PCT?: string; SL_ATR_MULT?: string; SL_ATR_MIN_PCT?: string; SL_ATR_MAX_PCT?: string; SL_BUFFER_CTX?: string; MARKET_MAX_CTX?: string;
  SIGNAL_EXPIRY_BARS?: string; PRICE_DIGITS?: string; REQUIRE_VISION?: string; VISION_VETO?: string;
  ACCOUNT_BALANCE?: string; RISK_PCT?: string; MAX_RISK_AMOUNT?: string; ACCOUNT_CURRENCY?: string;
  WS_MAX_CLIENTS?: string; WS_IDLE_SECONDS?: string; WS_PING_SECONDS?: string; FEED_MAX_AGE_SECONDS?: string;
  MAX_TRACK_BARS?: string;
  BACKTEST_BUDGET_MS?: string;
  TICK_SIZE?: string; TICK_VALUE?: string; VOLUME_MIN?: string; VOLUME_STEP?: string; VOLUME_MAX?: string;
}

export interface AnalysisJob { symbol: string; tf: Timeframe; candleTs: number; }
