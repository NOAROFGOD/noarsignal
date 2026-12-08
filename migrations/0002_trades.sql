CREATE TABLE IF NOT EXISTS trades (
  id TEXT PRIMARY KEY, symbol TEXT NOT NULL, strategy TEXT NOT NULL, side INTEGER NOT NULL, status TEXT NOT NULL,
  zlo REAL, zhi REAL, reason TEXT, created INTEGER, entry_ts INTEGER, entry REAL, sl REAL, tp REAL, qty REAL,
  exit_ts INTEGER, exit_price REAL, r REAL, review TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS one_active ON trades(symbol) WHERE status IN ('pre','open');
CREATE TABLE IF NOT EXISTS state (symbol TEXT PRIMARY KEY, ts INTEGER, regime TEXT, note TEXT);
