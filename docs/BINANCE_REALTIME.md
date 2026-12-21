> **Gold data update:** gold (XAUUSD) now runs only on Binance PAXGUSDT. Wherever this document mentions Twelve Data, Yahoo or the PAXG basis for gold, read `docs/GOLD_LIVE_PAXG.md` instead.

> **v6 note:** Vision AI, position sizing and trailing-stop recommendations were removed (see STRATEGY.md). Any mention of them below is historical.

# BTCUSD / EURUSD from Binance (real time)

| Symbol | Binance market | Series the engine reads | Hours |
|---|---|---|---|
| XAUUSD | Yahoo / Twelve Data primary; Binance `XAUUSDT` perp = cross-check only (unchanged) | `source='yahoo'` | gold hours (weekend closed) |
| BTCUSD | Binance **spot** `BTCUSDT` | `source='binance'` | 24/7 |
| EURUSD | Binance **spot** `EURUSDT` | `source='binance'` | 24/7 |

`src/symbols.ts` is the single table (digits, source, hours, backtest cost defaults). Anything that used to say `XAUUSD` / `source='yahoo'` asks it.

## Caveats you should know
- **The quote is USDT, not USD.** BTCUSDT tracks BTC/USD closely; EURUSDT is EUR priced in a stablecoin, so it can drift a few pips from a broker's EURUSD, and on weekends it keeps trading while the interbank market is shut (thin, wider spread). Signals for EURUSD are signals on *Binance's* EURUSDT.
- Binance can be region-blocked (HTTP 451). Both the REST and WebSocket clients fall back from `api/stream.binance.com` to `data-api/data-stream.binance.vision`. If both are blocked from the Cloudflare data centre, the symbol shows the error in `/api/system/status` (`stream.lastError`) and in the feed heartbeat, and no signals are produced for it. Gold is unaffected.
- No cross-check feed exists for BTC/EUR, so `FEED_DISCREPANCY` never fires for them. The stale-data gate (`STALE_CANDLE_SECONDS`) still applies.

## How real time works
1. `PriceStream` (Durable Object `binance`) holds one outbound WebSocket: `bookTicker` + `kline_5m` for each streamed symbol.
2. Ticks go to the dashboard hub at most once per second per symbol (bid, ask, spread). The latest tick with spread is also written to D1 every 30 s and at every bar close (`feed.last_tick.<SYMBOL>`), which is what the signal engine reads as spread.
3. When a kline closes (`x=true`) the bar is stored instantly, M15/H1 are built from M5, and the analysis of that bar is queued: no waiting for the next cron minute.
4. The 1-minute cron calls `/ensure` (reconnects a dead socket) and then runs a REST backfill that makes **zero requests** while the database is current, and fetches only what was missed after a reconnect. The socket is recycled every 5 minutes and when silent for 20 s.

## Per-symbol configuration
The stop is required for a symbol to trade: `<SYMBOL>_SL_ATR_MULT` / `_SL_ATR_MIN_PCT` / `_SL_ATR_MAX_PCT` (volatility stop) or `<SYMBOL>_SL_FIXED_PCT` / `_SL_FIXED_DISTANCE`. Optional: contract figures `<SYMBOL>_TICK_SIZE`, `_TICK_VALUE`, `_ACCOUNT_BALANCE`, `_RISK_PCT`, `_ACCOUNT_CURRENCY`, `_VOLUME_MIN/_STEP/_MAX` (e.g. `BTCUSD_TICK_SIZE`). Gold's values are **never** inherited: unset means "not configured" and the signal says so (no lot size). Backtest cost defaults for BTC/EUR in `symbols.ts` are placeholders: calibrate them.

## Deploy
`wrangler deploy` (applies Durable Object migration `v2` for `PriceStream`), then `npm run db:migrate:remote` (index `0007`). No new secrets. First cron run backfills ~5 days of M5, M15 and H1 for each symbol. Backtests for BTC/EUR can only cover the history stored since then.

## REST fallback when Binance is region-blocked
If both `api.binance.com` and `data-api.binance.vision` answer 451/403 from the Worker's data centre, the backfill falls back to Yahoo (`BTC-USD`, `EURUSD=X`, provider id `yahoo-spot`) so the chart and engine are not empty. Bars are stored under the symbol's own series (`source='binance'`). Caveat: Binance quotes in USDT, Yahoo in USD, so bars from the two feeds can differ slightly (EURUSD more than BTC). Yahoo FX has no weekend bars, so EURUSD can show gaps on weekends. Prefer fixing the block (different region / proxy) if you want a single-source series.
