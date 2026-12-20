# Phase 12b: Welcome page + Signal System redesign

- Page 1 `Welcome` (id `overview`): greeting, three market cards (live price), how it works, account, notice. No chart.
- Page 2 `Signal System` (id `live`): one card per market (XAUUSD, BTCUSD, EURUSD): BUY / SELL (or WAIT = NO TRADE), latest price, time of the last price update. No chart. "รายละเอียดสัญญาณ" opens the full signal (entry / SL / TP) in a dialog.
- Prices: BTCUSD / EURUSD come from the Binance WebSocket ticks (~1/s, badge LIVE while the last tick is <= 15 s old, otherwise "ล่าช้า"). XAUUSD is unchanged (M5 feed / stored tick, badge M5 FEED). When the socket is down the page polls /api/system/status + last M5 candle every 10 s.
- Removed pages (front-end only; the API routes and engine are untouched): Market Analysis, Supply & Demand, Backtest, AI Learning, and the chart / zones / structure widgets.
- A BUY/SELL is shown only for a LIVE signal in state CONFIRMED / WAITING (not expired) / ACTIVE / TP1_HIT / TP2_HIT. Anything finished shows WAIT.
