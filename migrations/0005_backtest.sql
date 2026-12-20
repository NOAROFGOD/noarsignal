-- Phase 14: historical backtests. Own tables: backtest results are NEVER written to `signals` (so they cannot mix with LIVE/PAPER numbers).
CREATE TABLE backtest_runs (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('RUNNING','DONE','FAILED','CANCELLED')),
  symbol TEXT NOT NULL,
  params_json TEXT NOT NULL,          -- spread, slippage, sessions, overrides, walk-forward sizes, effective config
  req_from INTEGER NOT NULL, req_to INTEGER NOT NULL,       -- what was asked
  from_ts INTEGER NOT NULL, to_ts INTEGER NOT NULL,         -- what the stored data actually allows
  cursor_ts INTEGER NOT NULL,         -- next M5 candle open to analyse
  bars_done INTEGER NOT NULL DEFAULT 0, ms_total INTEGER NOT NULL DEFAULT 0,
  data_json TEXT NOT NULL,            -- data-quality report taken at start
  error TEXT, created_at INTEGER NOT NULL, finished_at INTEGER
);
CREATE TABLE backtest_trades (
  run_id TEXT NOT NULL REFERENCES backtest_runs(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  candle_ts INTEGER NOT NULL, created_at INTEGER NOT NULL, direction TEXT NOT NULL, tf TEXT NOT NULL, entry_type TEXT NOT NULL,
  entry_high REAL NOT NULL, sl REAL NOT NULL, tp1 REAL NOT NULL, tp2 REAL NOT NULL, tp3 REAL NOT NULL, rr REAL NOT NULL,
  zone_id TEXT, pattern TEXT, side TEXT, zone_tf TEXT,
  state TEXT NOT NULL, max_tp INTEGER NOT NULL, entry_ts INTEGER, closed_at INTEGER, r REAL, ambiguous INTEGER NOT NULL DEFAULT 0, notes TEXT,
  PRIMARY KEY (run_id, id)
);
CREATE INDEX idx_bt_trades_time ON backtest_trades(run_id, candle_ts);
