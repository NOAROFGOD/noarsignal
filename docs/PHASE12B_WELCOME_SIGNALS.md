# Phase 12b: Welcome page + Signal System redesign

- Page 1 `Welcome` (id `overview`): greeting, the market card (live price), how it works, account, notice. No chart.
- Page 2 `Signal System` (id `live`): a BTCUSD card: BUY / SELL (or WAIT = NO TRADE), latest price, time of the last price update. No chart. "รายละเอียดสัญญาณ" opens the full signal (entry / SL / TP) in a dialog.
- Prices: BTCUSD comes from the Binance WebSocket ticks (~1/s, badge LIVE while the last tick is <= 15 s old, otherwise "ล่าช้า"). When the socket is down the page polls /api/system/status + last M5 candle every 10 s.
- Removed pages (front-end only; the API routes and engine are untouched): Market Analysis, Supply & Demand, Backtest, AI Learning, and the chart / zones / structure widgets.
- A BUY/SELL is shown only for a LIVE signal in state CONFIRMED / WAITING (not expired) / ACTIVE / TP1_HIT / TP2_HIT. Anything finished shows WAIT.

## Update: Apple-style Welcome, single Signal card, per-market profit and win rate
- Welcome: market dropdown + live price + SVG chart (M5 / H1), shortcut tiles, Win rate per market (LIVE).
- Signal System: ONE large card for the selected market (dropdown shared with the header selector). With no signal it shows the latest NO TRADE reason in Thai (from `no_trade_log`, per symbol in `/api/system/status` -> `symbols[SYM].lastNoTrade`).
- Signal History: loads all markets (filter by market / direction / TF / outcome / origin; default LIVE + PAPER via `origin=REAL`), shows result and P/L per row.
- Profit is in BTCUSD points of $1 (`src/lib/analytics.ts`: UNITS). `/api/analytics` returns `bySymbol` (win rate, Wilson interval, net pips/points, avg win/loss, profit factor); `/api/signals` rows carry `outcome` and `pnl`.
