> **v6 note:** Vision AI, position sizing and trailing-stop recommendations were removed (see STRATEGY.md). Any mention of them below is historical.

# BTCUSD from Binance (real time)

| Symbol | Binance market | Series the engine reads | Hours |
|---|---|---|---|
| BTCUSD | Binance **spot** `BTCUSDT` | `source='binance'` | 24/7 |

`src/symbols.ts` is the single table (digits, source, backtest cost defaults).

## Caveats you should know
- **The quote is USDT, not USD.** BTCUSDT tracks BTC/USD closely but not exactly.
- Binance can be region-blocked (HTTP 451). Both the REST and WebSocket clients fall back from `api/stream.binance.com` to `data-api/data-stream.binance.vision`. If both are blocked from the Cloudflare data centre, the error shows in `/api/system/status` (`stream.lastError`) and in the feed heartbeat.
- There is no cross-check feed. The stale-data gate (`STALE_CANDLE_SECONDS`) applies.

## How real time works
1. `PriceStream` (Durable Object `binance`) holds one outbound WebSocket: `bookTicker` + `kline_5m` for each streamed symbol.
2. Ticks go to the dashboard hub at most once per second per symbol (bid, ask, spread). The latest tick with spread is also written to D1 every 30 s and at every bar close (`feed.last_tick.<SYMBOL>`), which is what the signal engine reads as spread.
3. When a kline closes (`x=true`) the bar is stored instantly, M15/H1 are built from M5, and the analysis of that bar is queued: no waiting for the next cron minute.
4. The 1-minute cron calls `/ensure` (reconnects a dead socket) and then runs a REST backfill that makes **zero requests** while the database is current, and fetches only what was missed after a reconnect. The socket is recycled every 5 minutes and when silent for 20 s.

## Configuration
Stop: `BTCUSD_SL_ATR_MULT` / `_SL_ATR_MIN_PCT` / `_SL_ATR_MAX_PCT` (volatility stop). Backtest cost defaults in `symbols.ts` are placeholders: calibrate them.

## Deploy
`wrangler deploy` (applies Durable Object migration `v2` for `PriceStream`), then `npm run db:migrate:remote`. No new secrets. First cron run backfills M5, M15 and H1.

## REST fallback when Binance is region-blocked
If both `api.binance.com` and `data-api.binance.vision` answer 451/403 from the Worker's data centre, the backfill falls back to Bitstamp, then Yahoo (`BTC-USD`, provider id `yahoo-spot`). Bars are stored under the same series (`source='binance'`). Binance quotes in USDT and the others in USD, so bars can differ slightly.
