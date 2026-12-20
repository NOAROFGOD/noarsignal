# NOAR M5 Scalping Strategy v6 (`noar-m5-scalp-v6.0.0`)

Rule-based signal engine. A signal is sent only when every condition below passes. There is no AI reading the chart, no position-size (lot) calculation and no order handling.
This replaces ALL earlier rules.

## The strategy

- Entry timeframe: M5 scalping. Read the big picture M15 -> H1 -> H4: which trend is it (for example a downtrend)?
- Higher timeframes (H4 / H1): find the main trend and the nearest important support / resistance.
- Direction: trade with the trend first (downtrend = mainly SELL).
- M15: play the Supply / Demand zones, order blocks and support / resistance of M15.
- Entry: wait for price to run to an M15 zone, wait for a confirmation candle (break through or continue), then enter on M5.
- Counter-trend: only at a truly important H4 / H1 support / resistance (if it breaks, it is a big move). Short in and out, never held long.
- Zone quality: judge whether the zone is strong enough, weighting the bigger timeframes.
- Risk: SL 1,000 points; TP1 500 points (RR 1:0.5); TP2 1,000 points (RR 1:1).
- Discipline: do not chase price, do not average.
- Frequency: enter often, with many positions.

## Where each rule lives

| Rule | Implementation |
|---|---|
| Trend M15 / H1 / H4 | `buildViews` (`mtf.ts`); H4 is aggregated from closed H1 candles |
| Main trend | `evaluateMtf`: H4 trend, else H1. No clear trend = the M15 zone is traded either way |
| With the trend | `evaluateMtf`: direction equal to the main trend is allowed |
| Key H4 / H1 support / resistance | `nearHtfKeyLevel`: unbroken H4 swing, unbroken H1 swing, or an ACTIVE H1 zone on the same side |
| Counter-trend | only at a key H4 / H1 level; flagged `counterTrend`, auto-closed after `COUNTER_TREND_MAX_HOLD_BARS` M5 bars (36 = 3 h) |
| M15 zones, OB, S/R | `analyzeZones`, `srZones`, M15 only |
| Break through or continue | `ZONE_REACTION` (zone holds) and `BREAK_RETEST` (zone broken, flipped, retest entered in the direction of the break) |
| Confirmation candle | `paConfirmation` on the last closed M5 candle |
| Zone strength | `zoneStrength`: H4 x3, H1 x2, M15 x1 trend agreement, key level +3 (H4) / +2 (H1), real S/D zone +1, strong departure +1 |
| SL 1000 / TP1 500 / TP2 1000 | `SL_FIXED_DISTANCE = 10.00` (gold), `TP_RR = 0.5,1` (TP3 = TP2). No stop configured = NO TRADE |
| No chasing | a close beyond the zone by more than `MARKET_MAX_CTX` becomes a LIMIT at the zone edge |
| No averaging | `NO_AVERAGING` |
| Many positions | no stacking limit; only `COOLDOWN_BARS` (3) per zone |

## Gate order

`ZONE (M15) -> PA confirmation (M5) -> MTF (trend / key level, zone strength) -> ENTRY + fixed SL -> DISCIPLINE -> TP / RR`.
Valid BUY and SELL setups of equal strength on the same candle = `STRATEGY_CONFLICT`, NO TRADE.

## Removed in v6

Vision AI (Workers AI binding, `MODEL_*`, `/api/analysis/vision`, `ai_status` events, AI chip and card in the UI), position sizing (`ACCOUNT_BALANCE`, `RISK_PCT`, `TICK_*`, `VOLUME_*`, `risk_json`), trailing-stop recommendations,
the opposing-structure caution and the H1-CHoCH invalidation text. Old DB columns (`ai_model`, `risk_json`, `trailing_json`, tables `ai_analyses`) stay for migration compatibility and are no longer written.

## Check before live use

- Point size: on a feed quoted to 2 decimals, 1,000 points = 10.00 and 500 points = 5.00. Confirm your broker's convention.
- BTCUSD / EURUSD stops (`*_SL_ATR_*`) are placeholders, not calibrated.
- With TP1 = 0.5R a full exit at TP1 needs a win rate above 66.7% to break even. Run the backtest and read the win rate.
