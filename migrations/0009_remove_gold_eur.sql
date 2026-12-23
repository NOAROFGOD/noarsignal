-- Remove all XAUUSD / EURUSD data. Order matters: rows that reference another table are deleted first.
DELETE FROM signal_events WHERE signal_id IN (SELECT id FROM signals WHERE symbol IN ('XAUUSD','EURUSD'));
DELETE FROM signals WHERE symbol IN ('XAUUSD','EURUSD');
DELETE FROM zone_touches WHERE zone_id IN (SELECT id FROM zones WHERE symbol IN ('XAUUSD','EURUSD'));
DELETE FROM zones WHERE symbol IN ('XAUUSD','EURUSD');
DELETE FROM candles WHERE symbol IN ('XAUUSD','EURUSD');
DELETE FROM structure_points WHERE symbol IN ('XAUUSD','EURUSD');
DELETE FROM no_trade_log WHERE symbol IN ('XAUUSD','EURUSD');
DELETE FROM ai_analyses WHERE symbol IN ('XAUUSD','EURUSD');
DELETE FROM chart_images WHERE symbol IN ('XAUUSD','EURUSD');
DELETE FROM feed_discrepancies WHERE symbol IN ('XAUUSD','EURUSD');
DELETE FROM backtest_runs WHERE symbol IN ('XAUUSD','EURUSD');
