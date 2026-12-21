-- Phase 13: signal tracking state. tracked_until = open time of the last M5 candle already evaluated for this signal.
ALTER TABLE signals ADD COLUMN tracked_until INTEGER;   -- NULL = nothing evaluated yet (starts after candle_ts)
ALTER TABLE signals ADD COLUMN current_sl REAL;         -- NULL = still the original sl
ALTER TABLE signals ADD COLUMN entry_ts INTEGER;        -- when the entry was reached (NULL = never filled)
ALTER TABLE signals ADD COLUMN max_tp INTEGER NOT NULL DEFAULT 0;   -- highest take-profit reached (0..3)
ALTER TABLE signals ADD COLUMN closed_at INTEGER;       -- when the signal reached a terminal state
CREATE INDEX idx_signals_open ON signals(state, origin);
