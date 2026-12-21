-- Phase 10: signal generator persistence.
ALTER TABLE signals ADD COLUMN zone_tf TEXT;
ALTER TABLE signals ADD COLUMN trailing_json TEXT;
ALTER TABLE signals ADD COLUMN risk_json TEXT;          -- null unless broker/account figures were configured
ALTER TABLE signals ADD COLUMN cautions_json TEXT;
ALTER TABLE signals ADD COLUMN details_json TEXT;       -- rrTargets, structureRoom, alternatives, slDistance
ALTER TABLE no_trade_log ADD COLUMN stage TEXT;
ALTER TABLE no_trade_log ADD COLUMN details_json TEXT;  -- per-candidate gate results (capped)
-- A queue retry or a manual re-run must not duplicate the NO TRADE record of a candle.
CREATE UNIQUE INDEX idx_notrade_unique ON no_trade_log(symbol, candle_ts, strategy_version);
CREATE INDEX idx_signals_zone ON signals(zone_id, candle_ts DESC);
