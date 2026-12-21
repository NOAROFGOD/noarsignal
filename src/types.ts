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
  // Strategy v7.1 (docs/STRATEGY.md). Empty = default. Gold: fixed risk SL_FIXED_DISTANCE (10.00 = 1000 points); BTC / EUR: <SYMBOL>_SL_ATR_*.
  TP_RR?: string; SL_FIXED_DISTANCE?: string; MIN_SCORE?: string; COOLDOWN_BARS?: string; HOLD_BARS?: string; COUNTER_TREND_MAX_HOLD_BARS?: string; CT_MIN_ZONE_STRENGTH?: string; CHASE_ATR?: string; MAX_COST_R?: string;
  BTCUSD_SL_ATR_MULT?: string; BTCUSD_SL_ATR_MIN_PCT?: string; BTCUSD_SL_ATR_MAX_PCT?: string; EURUSD_SL_ATR_MULT?: string; EURUSD_SL_ATR_MIN_PCT?: string; EURUSD_SL_ATR_MAX_PCT?: string;
  
  WS_MAX_CLIENTS?: string; WS_IDLE_SECONDS?: string; WS_PING_SECONDS?: string; FEED_MAX_AGE_SECONDS?: string;
  MAX_TRACK_BARS?: string;
  GOLD_PAXG_TICK?: string;     // "0" turns off the per-second gold price from PAXGUSDT (default on)
  BACKTEST_BUDGET_MS?: string;
}

export interface AnalysisJob { symbol: string; tf: Timeframe; candleTs: number; }
