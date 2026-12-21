# Gold price every second (PAXGUSDT) and free deep gold history

## What changed
| Part | Before | Now |
|---|---|---|
| Gold price on the dashboard | one update per closed M5 bar (Yahoo / Twelve Data poll) | **every second** from Binance `PAXGUSDT` over the same WebSocket that already serves BTC / EUR |
| Gold signals, zones, SL / TP, tracking | XAUUSD M5 candles | **unchanged** (still XAUUSD candles; PAXG is never stored, never used by the engine) |
| Gold backtest history without `TWELVEDATA_API_KEY` | Yahoo only, ~55 days, sometimes 0 bars | last 55 days Yahoo (real spot gold) + everything older from PAXGUSDT (free, years); each source is the fallback of the other |

## Why a basis
PAXG is a token backed by 1 oz of gold, not spot gold. It sits a few dollars above or below XAUUSD and the gap drifts slowly. Every tick is therefore shifted:

    basis = median( XAUUSD M5 close - PAXG M5 close )   over the last bars both series have, then an EMA (alpha 0.3)
    shown = PAXG bid / ask + basis

* The basis is recomputed every ~60 s by `PriceStream` and saved in `settings` (`feed.paxg_basis`), so it survives a restart.
* **No price is shown** when: there is no basis yet (first ~10 minutes after deploy), the basis is older than 6 h, or gold is closed (Fri 22:00 - Sun 22:00 UTC; PAXG keeps trading, gold does not). The dashboard then falls back to the M5 price as before.
* `spread` is not sent for gold (PAXG's spread is not your broker's). The engine's spread / `feed.last_tick` are untouched.
* Turn it off: `GOLD_PAXG_TICK = "0"` in `wrangler.toml`.
* If Binance answers HTTP 451 from the Worker's region, gold simply keeps the old M5 price (see `/api/system/status` -> `stream.lastError`, `stream.gold`).

## Honest limits
* The live price is **an estimate of XAUUSD** (PAXG + basis), typically within the basis noise (cents to ~1-2 USD in fast markets). It is not your broker's quote. Do not use it to decide an exact entry; use the signal's own entry / SL / TP.
* Thin PAXG liquidity (Asian night) can print wicks that spot gold does not have.
* The PAXG part of the backtest history has one small step where it meets the Yahoo part. It is fine for the relative zone / trend logic, not for judging exact fills.

## Finding settings that actually work (run on your own PC)
No win rate or profit factor is claimed here: it needs your market data, and none was available when this was built.

    node --experimental-strip-types scripts/fetch-paxg.ts 365 candles.json     # one year of M5 (about 6 minutes)
    node --experimental-strip-types scripts/optimize-gold.ts candles.json quick # 36 settings, ~10 minutes per year of data
    node --experimental-strip-types scripts/optimize-gold.ts candles.json       # 144 settings

The optimizer cuts the data into 3 time folds and only recommends a setting that is profitable in **every** fold. If it prints "no stable edge", no setting is safe to trade. Put the winning variables in `wrangler.toml` and compare with the in-app backtest.
