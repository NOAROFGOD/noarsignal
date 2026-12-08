CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY, ts INTEGER NOT NULL, market_ts INTEGER, symbol TEXT,
  timeframe TEXT CHECK (timeframe IN ('M1','M5') OR timeframe IS NULL),
  category TEXT NOT NULL, strategy TEXT, strategy_version TEXT, source TEXT,
  snapshot_ref TEXT, model_version TEXT, data TEXT NOT NULL DEFAULT '{}',
  related TEXT NOT NULL DEFAULT '[]', schema_version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS events_symbol_ts ON events (symbol, ts);
CREATE INDEX IF NOT EXISTS events_category_ts ON events (category, ts);
CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT, 'append-only'); END;
CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT, 'append-only'); END;
