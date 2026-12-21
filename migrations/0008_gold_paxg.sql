-- Gold (XAUUSD) now runs on PAXG (Binance PAXGUSDT) alone: its candles are stored with source='binance'.
-- 1) The old gold cross-check (Yahoo vs Binance XAUUSDT) no longer exists, so no old discrepancy may keep suspending signals.
UPDATE feed_discrepancies SET resolved = 1 WHERE symbol = 'XAUUSD' AND resolved = 0;
-- 2) Leftovers of the removed Twelve Data / PAXG-basis logic.
DELETE FROM settings WHERE key IN ('feed.paxg_basis', 'feed.next_try');
-- Old XAUUSD candles (source 'yahoo', other price level) are NOT deleted: nothing reads them any more. Re-run "load history" for XAUUSD to build the PAXG series.
