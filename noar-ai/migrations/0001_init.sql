-- NOAR AI schema v1. Times are unix epoch seconds (UTC). Prices are REAL.
-- MT5 broker candles are authoritative; every row records its source.

CREATE TABLE candles (
  symbol TEXT NOT NULL,
  tf TEXT NOT NULL CHECK (tf IN ('M5','M15','H1')),
  ts INTEGER NOT NULL,              -- candle open time, UTC seconds
  o REAL NOT NULL, h REAL NOT NULL, l REAL NOT NULL, c REAL NOT NULL,
  v REAL,
  source TEXT NOT NULL,             -- 'mt5' | provider id
  closed INTEGER NOT NULL DEFAULT 1,
  received_at INTEGER NOT NULL,
  PRIMARY KEY (symbol, tf, ts, source)
);
CREATE INDEX idx_candles_lookup ON candles(symbol, tf, ts DESC);

CREATE TABLE structure_points (
  id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL, tf TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('HH','HL','LH','LL','BOS','CHOCH')),
  direction TEXT, price REAL NOT NULL, ts INTEGER NOT NULL,
  strategy_version TEXT NOT NULL
);
CREATE INDEX idx_struct ON structure_points(symbol, tf, ts DESC);

CREATE TABLE zones (
  id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL, tf TEXT NOT NULL,
  pattern TEXT NOT NULL CHECK (pattern IN ('RBR','DBD','RBD','DBR')),
  side TEXT NOT NULL CHECK (side IN ('SUPPLY','DEMAND')),
  top REAL NOT NULL, bottom REAL NOT NULL,
  base_count INTEGER NOT NULL, departure_strength REAL,
  formed_ts INTEGER NOT NULL,
  touch_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INVALIDATED','EXPIRED')),
  invalidated_ts INTEGER, invalidation_reason TEXT,
  strategy_version TEXT NOT NULL
);
CREATE INDEX idx_zones_active ON zones(symbol, status, tf);

CREATE TABLE zone_touches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  zone_id TEXT NOT NULL REFERENCES zones(id),
  episode INTEGER NOT NULL,         -- touch-episode number (1,2,3...)
  first_ts INTEGER NOT NULL, last_ts INTEGER NOT NULL,
  UNIQUE (zone_id, episode)
);

CREATE TABLE signals (
  id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('BUY','SELL')),
  tf TEXT NOT NULL,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('MARKET','LIMIT')),
  entry_low REAL NOT NULL, entry_high REAL NOT NULL,
  sl REAL NOT NULL, tp1 REAL NOT NULL, tp2 REAL NOT NULL, tp3 REAL NOT NULL,
  rr REAL NOT NULL,
  pa_explanation TEXT NOT NULL, sd_explanation TEXT NOT NULL, mtf_explanation TEXT NOT NULL,
  zone_id TEXT NOT NULL REFERENCES zones(id),
  strategy_version TEXT NOT NULL,
  ai_model TEXT,
  state TEXT NOT NULL CHECK (state IN
    ('WAITING','CONFIRMED','ACTIVE','TP1_HIT','TP2_HIT','TP3_HIT','SL_HIT','INVALIDATED','EXPIRED')),
  origin TEXT NOT NULL CHECK (origin IN ('LIVE','PAPER','BACKTEST')),
  invalidation_conditions TEXT NOT NULL,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  candle_ts INTEGER NOT NULL,       -- closed candle that produced it
  UNIQUE (symbol, tf, candle_ts, direction, zone_id, origin)  -- duplicate prevention
);
CREATE INDEX idx_signals_state ON signals(state, created_at DESC);
CREATE INDEX idx_signals_origin ON signals(origin, created_at DESC);

CREATE TABLE signal_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  signal_id TEXT NOT NULL REFERENCES signals(id),
  from_state TEXT, to_state TEXT NOT NULL,
  price REAL, ts INTEGER NOT NULL,
  note TEXT                         -- e.g. 'AMBIGUOUS_SL_TP_SAME_BAR'
);
CREATE INDEX idx_sigevents ON signal_events(signal_id, ts);

CREATE TABLE no_trade_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  symbol TEXT NOT NULL, candle_ts INTEGER NOT NULL,
  reason_code TEXT NOT NULL, reason_text TEXT NOT NULL,
  strategy_version TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX idx_notrade ON no_trade_log(symbol, candle_ts DESC);

CREATE TABLE ai_analyses (
  id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL, tf TEXT NOT NULL, candle_ts INTEGER NOT NULL,
  kind TEXT NOT NULL,               -- 'vision' | 'reasoning' | 'explain' | 'learning'
  model TEXT NOT NULL,
  input_ref TEXT,                   -- R2 key
  output_json TEXT, valid INTEGER NOT NULL, error TEXT,
  latency_ms INTEGER, created_at INTEGER NOT NULL
);

CREATE TABLE chart_images (
  r2_key TEXT PRIMARY KEY,
  symbol TEXT NOT NULL, tf TEXT NOT NULL, candle_ts INTEGER NOT NULL,
  bytes INTEGER NOT NULL, sha256 TEXT NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE (symbol, tf, candle_ts, sha256)
);

CREATE TABLE strategy_versions (
  version TEXT PRIMARY KEY,
  params_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','RETIRED','DRAFT')),
  created_at INTEGER NOT NULL, approved_by TEXT, parent_version TEXT
);

CREATE TABLE learning_proposals (
  id TEXT PRIMARY KEY,
  current_rule TEXT NOT NULL, proposed_rule TEXT NOT NULL,
  evidence TEXT NOT NULL, sample_size INTEGER NOT NULL,
  expected_impact TEXT, risks TEXT, backtest_comparison TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
  created_at INTEGER NOT NULL, decided_at INTEGER, decided_by TEXT
);

CREATE TABLE provider_health (
  provider TEXT NOT NULL, ts INTEGER NOT NULL,
  ok INTEGER NOT NULL, latency_ms INTEGER, detail TEXT,
  PRIMARY KEY (provider, ts)
);

CREATE TABLE feed_discrepancies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  symbol TEXT NOT NULL, tf TEXT NOT NULL, ts INTEGER NOT NULL,
  mt5_close REAL NOT NULL, other_source TEXT NOT NULL, other_close REAL NOT NULL,
  diff REAL NOT NULL, resolved INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT
);

CREATE TABLE idempotency_keys (
  key TEXT PRIMARY KEY, response_json TEXT, created_at INTEGER NOT NULL
);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT,
  detail TEXT, ip_hash TEXT, ts INTEGER NOT NULL
);
CREATE INDEX idx_audit ON audit_log(ts DESC);
