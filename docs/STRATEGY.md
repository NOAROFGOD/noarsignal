# NOAR strategy v7.1 (`noar-v7.1-m5-topdown`)

The old rule engine (M15 zone gates, PA/S&D/MTF modules, `signal.ts`) is **deleted**. The engine is now `src/engine/noar.ts`, a TypeScript port of the NOARSignal **v62** engine
(many trades, score based) with the top-down rules below. `tests/noar-parity.test.ts` proves the port makes the same decision as v62, bar by bar, when the v7 layer is switched off.

## Rules (กลยุทธ์)
| Rule | Where |
|---|---|
| Enter on **M5** (closed candle: pin bar / engulfing / reclaim / bounce at a zone) | `evalDir` |
| Top-down **H4 → H1 → M15** trend (EMA20 + slope per timeframe, built from closed M5 bars) | `biasAt`, `ctxFeat` |
| Main trend = H4, else H1; none = the zone is traded both ways | `evalDir` (`mt`) |
| Zones = Supply / Demand / S&R / Order Block / FVG: M5 + **M15** + H1 + H4 pivots clustered, bigger timeframe = more weight, zone life-cycle (tested, weakening, swept, broken…) | `buildZones`, `zoneLife`, `confl` |
| **With the trend** by default | score `wBiasWith`, `wH4With` |
| **Counter-trend only at a key H4 / H1 zone** (strength ≥ `CT_MIN_ZONE_STRENGTH`), short hold `COUNTER_TREND_MAX_HOLD_BARS` (36 bars = 3 h) | `counter` gate |
| Zone strength judged mostly from the bigger timeframes | `wHtf` (+2 H1, +4 H4), `htf*3` priority |
| Stop = 5 × M5 ATR clamped to a % of price; TP1 0.5R, TP2 1R (**placeholders, not calibrated**) | `buildRules` |
| **No chasing**: candle closed > 1 ATR beyond the zone → skipped | `CHASE_ATR` |
| **No averaging, no hedging** (checked against still-open signals) | `generateSignal` |
| **Many trades**: `MIN_SCORE 40`, no regime/zone blocks, only a 6-bar cooldown per zone, several positions allowed in the same direction | v62 "many trades" profile |
| Win = TP1 reached (stop then moves to entry). Loss = original stop. Held too long = TIMEOUT (not counted in win rate) | `tracker.ts`, `analytics.ts` |

## Data
BTCUSD from **Binance** (BTCUSDT); when Binance answers HTTP 451 / 403 (region-blocked from the Cloudflare data centre) the feed and the history loader fall back to **Bitstamp** (real USD pair), then Yahoo (live only). M15 / H1 / H4 are built from the M5 bars.
Bitstamp / Binance USDT differ by a small basis: the series can step slightly at the moment the source changes.

## History and win rate (ดูย้อนหลัง)
* Page **History**: for *today / 7 days / 30 days / all*: number of trades, wins, losses, win rate; BUY vs SELL; with-trend vs counter-trend; day by day. Source selector: LIVE + PAPER, LIVE, PAPER or **BACKTEST**.
* Backtest: Admin → "โหลดข้อมูลย้อนหลัง" loads M5 history (free from Binance) and then replays the *same engine and the same tracker* over it. Trades are stored with origin `BACKTEST` and never mixed with live numbers. API: `GET /api/history/summary?origin=BACKTEST`.
* Old-strategy rows (`noar-m5-scalp-v6*`) stay in the database but are ignored by every statistic and by the discipline checks.

## Be honest about the numbers
* No real market data was available when this was built; tests use synthetic prices, so **no win rate is claimed here**. Run the backtest on your own history first.
* Backtests assume spread/slippage constants and enter at the signal candle's close; the live pipeline does the same, but real fills differ.
* Replay uses up to ~3,000 M5 bars of context, live uses 2,400, so a few signals can differ slightly.
