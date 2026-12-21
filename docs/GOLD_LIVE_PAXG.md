# Gold = PAXG (Binance PAXGUSDT), end to end

## What changed
Gold (`XAUUSD` in the app) no longer uses Twelve Data or Yahoo. Everything for gold now comes from **one source: Binance spot `PAXGUSDT`**
(PAX Gold, a token backed by 1 oz of gold), exactly like BTCUSD / EURUSD use BTCUSDT / EURUSDT.

| Part | Now |
|---|---|
| Live price (every second) | PAXGUSDT bid / ask over the PriceStream WebSocket, **no basis shift** |
| M5 / M15 / H1 candles | PAXGUSDT bars stored the moment each M5 closes (`candles.source = 'binance'`); the cron only backfills what the socket missed |
| Signals, zones, SL / TP, tracking | the PAXG candles (same gold rules as before: fixed SL, 1 point = 0.01) |
| History + backtest | PAXGUSDT klines, years back (up to 730 days per load), free, no key |
| API keys | none. `TWELVEDATA_API_KEY` and the secrets / vars `TWELVEDATA_DAILY_BUDGET`, `FEED_POLL_MINUTES`, `GOLD_PAXG_TICK`, `DISCREPANCY_TOLERANCE` are gone |
| Cross-check (Yahoo vs XAUUSDT perp) | removed: there is no second gold feed any more |

## What stays the same
* Gold still has its weekend closure: PAXG trades 24/7, but bars from Fri 22:00 to Sun 22:00 UTC are **never stored**, so no signals are made on weekend PAXG moves.
* Gold keeps the fixed-point risk rules (`SL_FIXED_DISTANCE`, `XAUUSD_TP_RR`), BTC / EUR keep their ATR rules.

## Honest limits
* **PAXG is not spot gold.** It sits a few dollars above or below a broker's XAUUSD and the gap drifts. Entry / SL / TP in a signal are **PAXG prices**.
  If you trade the signal on a broker's gold, shift by the gap you see between PAXGUSDT and your broker (check it before you enter).
* Thin PAXG liquidity (Asian night) can print wicks that spot gold does not have. Spread is PAXG's own, not your broker's.
* If Binance REST answers HTTP 451 from the Worker's region, gold falls back to the real **PAXG/USD** markets: Coinbase (live + history, 300 bars a request) then Kraken (live only, newest 720 bars).
  Their price is USD, Binance's is USDT, so the series can have a small step where the source changes. Yahoo / Bitstamp are never used for gold (no PAXG / different series).
  See `/api/system/status` -> `stream.lastError`.
* Old XAUUSD candles from Yahoo / Twelve Data stay in the database but nothing reads them (different price level). Press "load history" for XAUUSD again to build the PAXG series.

## Upgrading an existing deployment
1. `wrangler d1 migrations apply noar-ai --remote` (migration `0008_gold_paxg.sql` clears old gold discrepancies that would otherwise suspend signals).
2. Deploy. Optionally `wrangler secret delete TWELVEDATA_API_KEY`.
3. Admin -> load history -> XAUUSD (the old gold history job is replaced).

## Finding settings that actually work (run on your own PC)
No win rate or profit factor is claimed here: it needs your market data.

    node --experimental-strip-types scripts/fetch-paxg.ts 365 candles.json     # one year of M5 (about 6 minutes)
    node --experimental-strip-types scripts/optimize-gold.ts candles.json quick # 36 settings, ~10 minutes per year of data
    node --experimental-strip-types scripts/optimize-gold.ts candles.json       # 144 settings

The optimizer cuts the data into 3 time folds and only recommends a setting that is profitable in **every** fold. If it prints "no stable edge", no setting is safe to trade.
