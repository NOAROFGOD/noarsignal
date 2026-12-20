-- BTCUSD and EURUSD join XAUUSD: the dashboard now lists signals per symbol (WHERE symbol=? ORDER BY created_at DESC).
CREATE INDEX IF NOT EXISTS idx_signals_symbol ON signals(symbol, created_at DESC);
