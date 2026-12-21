> **Gold data update:** gold (XAUUSD) now runs only on Binance PAXGUSDT. Wherever this document mentions Twelve Data, Yahoo or the PAXG basis for gold, read `docs/GOLD_LIVE_PAXG.md` instead.

> **v6 note:** Vision AI, position sizing and trailing-stop recommendations were removed (see STRATEGY.md). Any mention of them below is historical.

# Market data without the MT5 EA

## What changed
| Before | Now |
|---|---|
| MT5 EA pushed candles, ticks, heartbeats and chart screenshots (`/api/market/ingest`, `/api/chart/upload`, `/api/sender/heartbeat`) | The Worker pulls candles itself every minute (`src/lib/feed-ingest.ts`). Those three endpoints, the EA file, the R2 bucket and `TOKEN_SENDER` are gone |
| Source = your broker | **Primary: Yahoo Finance `XAUUSD=X`** (spot gold, free, no key). **Cross-check: Binance `XAUUSDT`** (free, no key) |
| Vision AI read a screenshot | The AI reads the last 80 candles as a **text table** and returns the same validated JSON; it is still only corroboration or veto |
| Spread from the EA | No spread is available from a free feed: signals carry the caution "spread unknown" |

## Flow (every minute)
1. Fetch M5, M15, H1 from Yahoo. Only bars closed for 15+ seconds are stored (`candles.source = 'yahoo'`). The forming bar is never stored. Glitch bars (high below open, etc.) are dropped, never repaired; the resulting gap makes the engine answer NO TRADE.
2. If a new M5 closed: compare the newest 3 shared M5 closes with Binance. The steady spot/perpetual basis is removed (median offset); a deviation larger than `DISCREPANCY_TOLERANCE` writes `feed_discrepancies` and **suspends signals** until a later check is clean. If Binance is unreachable the check is "unavailable": it neither blocks nor approves.
3. Write a health row (`provider_health`, provider `feed`). The watchdog reports DISCONNECTED when the job stops, and TERMINAL_DOWN (name kept for the UI/notifications) when Yahoo is failing.
4. Queue analysis of the newest closed M5: deterministic PA + Supply and Demand engine, then the AI reading as second opinion, then signal or NO TRADE.

## Do these first
1. `wrangler d1 migrations apply noar-ai --remote` (no new migration is needed) and remove the old R2 bucket binding if it still exists in your dashboard.
2. Deploy, then call `POST /api/feed/refresh` with an admin token. It backfills ~5 days of M5 and returns `{ok, stored, crossCheck, errors}`. **This is the first time the real Yahoo and Binance responses are seen: they could not be tested from the build sandbox (no network).** If `errors` mentions `bad_data` for H1, Yahoo's 60m bars are not aligned to the hour for gold and `src/providers/yahoo.ts` needs a small adjustment.
3. If `crossCheck` is `unavailable` with Binance blocked (HTTP 451), the Cloudflare data centre running the cron is in a region Binance refuses. Signals still run, but without the accuracy check.

## Honest limits
* Yahoo's chart endpoint is **unofficial**: no SLA, no published rate limit, and its terms do not grant commercial redistribution. It can change or block without notice. Binance public data is free but is a perpetual contract, not spot.
* No free feed equals your broker's prices. Expect differences of cents to a few dollars on gold, larger in news spikes. Entries, SL and TP are computed on Yahoo prices; check them against your broker's chart before trading.
* Stored history is only what the job has collected (plus the first backfill, 60 days at most for M5/M15 on Yahoo). The five-year backtest target is **not** reachable from this feed; the backtest report states the real period.
* `DISCREPANCY_TOLERANCE` (2.00) and `STALE_CANDLE_SECONDS` (150) are starting values to tune from real data.

## Left in place on purpose (not part of this request)
`sender` role in `auth.ts`, Twelve Data adapter, `compareFeeds`/`signalsAllowed`, `serverToUtc`, the `idempotency_keys` and `chart_images` tables, the column name `feed_discrepancies.mt5_close` (now the primary feed's close), and the model setting name `MODEL_VISION`.
