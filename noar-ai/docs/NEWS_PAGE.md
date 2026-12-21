# News page (3rd menu item)

Search any instrument Yahoo Finance knows: forex pairs (`EURUSD`, `eur/usd`, `USDJPY`), gold/silver (`XAUUSD`), crypto (`BTCUSD`), stocks (`AAPL`, `PTT.BK`), indices (`^GSPC`), by ticker or by name.

- `GET /api/news/search?q=` (viewer): resolves a name/ticker to symbols + headlines. 30 requests/min/IP.
- `GET /api/news/analyze?symbol=` (viewer): ~2 years of daily bars -> technicals, bias score (-100..+100), support/resistance, headlines with a rough sentiment, and the probability model. Cached 2 minutes per symbol.
- Code: `src/lib/news-math.ts` (pure maths, tested), `src/lib/news.ts` (Yahoo + report), UI in `public/index.html` (`v-news`).

## Probability model
Filtered historical simulation, 2,000 seeded paths over 1 / 5 / 21 trading days:
1. EWMA volatility (lambda 0.94) blended 70/30 with long-run volatility.
2. The instrument's own returns, standardised by their EWMA volatility, are bootstrapped (keeps fat tails).
3. Drift = 25% of the historical mean, clamped to +/-0.15 sigma per day (past drift is a weak forecast).
4. Output: P(up), 5/25/50/75/95% price percentiles, P(touch +/-1 sigma), P(move >= +/-0.5 sigma), next to the plain historical frequency (overlapping windows are flagged: only n/h are independent).

Not modelled: scheduled events (rates, earnings), gaps from news, liquidity, spread. Same bars -> same numbers (seed = symbol + last bar time).
The data is Yahoo's unofficial feed: free, no SLA, may be delayed or rate-limited (the API then answers 503 with a Thai message).
CPU: one analysis is ~10-20 ms of simulation, so it needs the Workers Paid plan like the backtest does.
