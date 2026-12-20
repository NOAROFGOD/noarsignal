# NOAR XAUUSD M5 Scalping Strategy v4 (`noar-xau-m5-scalp-v4.0.0`)

This replaces the earlier strategy (second-touch retest only, structural stop, TP1/TP2/TP3 at 1.5R/2.5R/4R, any M15 zone counted as a "higher timeframe zone" for counter-trend).
The text below is the strategy as specified; the table after it says where each line lives in the code.

## The strategy (source text)

- Entry: M5 scalping. Analyse the trend from M15, H1, H4 before entering.
- Higher TF: identify the main trend and the nearest important support/resistance on H4/H1.
- Direction: trade with the trend first (downtrend -> SELL).
- M15: find Supply/Demand zones, order blocks and minor support/resistance.
- Entry: wait for price to enter an important M15 area, wait for a confirmation candle (break through or continue), then enter on M5.
- Zone quality: judge zone strength, weighting the bigger timeframes.
- Counter-trend: only at genuinely important H4/H1 support/resistance, short in and out, never held long.
- Risk: SL 1,000 points; TP1 500 points (RR 1:0.5); TP2 1,000 points (RR 1:1).
- Discipline: do not chase price, do not average.
- Frequency: look for entries often and with several positions, but every one must pass the strategy's conditions.

Principle: trade with the big trend, find zones on M15, wait for confirmation, enter on M5.

## Where each rule lives

| Rule | Implementation |
|---|---|
| Trend from M15 / H1 / H4 | `buildViews` (`mtf.ts`): H4 is aggregated from closed H1 candles; PA structure per timeframe |
| Main trend + key S/R on H4/H1 | `nearHtfKeyLevel` (unbroken H4 swing, unbroken H1 swing, or an ACTIVE H1 zone on the same side); `nearestObstacle` (`signal.ts`) requires at least `MIN_RR` of room before the nearest opposing structure |
| Trade with the trend | `evaluateMtf`: with H1 bias allowed; against H4 or H1 refused unless a key level applies |
| M15 zones, order blocks, minor S/R | `analyzeZones` (an order block is a one-candle base), `srZones`, M15 only (`generateSignal`) |
| Break through **or** continue | Two setups, both entered on a closed M5 candle: **ZONE_REACTION** (price rejects the zone) and **BREAK_RETEST** (price closed through a zone with a real candle; the band is flipped by `retestZones` and entered on the retest, in the direction of the break) |
| Confirmation candle, then M5 entry | `paConfirmation` on the last closed M5 candle (reversal shapes need a preceding counter-move, continuation shapes count in the trade direction) |
| Zone quality, big timeframe weighs more | `zoneStrength` (`mtf.ts`): H4 x3, H1 x2, M15 x1 trend agreement (negative when against), key level +3 (H4) / +2 (H1), real S/D zone +1, strong departure +1. It ranks competing setups and is printed in `sdExplanation` / stored in `details_json` |
| Counter-trend only at key H4/H1 S/R | `evaluateMtf`: needs `nearHtfKeyLevel`, plus M15 turned and M5 resumed. Flagged `counterTrend`, auto-closed after `COUNTER_TREND_MAX_HOLD_BARS` M5 bars (36 = 3 h) |
| SL 1000 pts, TP1 500, TP2 1000 | `SL_FIXED_DISTANCE = 10.00`, `TP_RR = 0.5,1` (TP3 = TP2). The stop is mandatory: with no stop configured the result is NO TRADE `SL_NOT_CONFIGURED`. BTCUSD / EURUSD use a volatility or percentage stop with the same 0.5R / 1R targets |
| Do not chase | A close extended beyond the zone by more than `MARKET_MAX_CTX` (0.5 M5 ranges) is never entered at market: it becomes a LIMIT at the zone edge (wait for the retest). Break-and-retest enters on the retest, never on the break candle |
| Do not average | `DISCIPLINE` gate: refused when a same-direction signal is still open at a better entry price (`NO_AVERAGING`) or when the zone already has an open signal (`DUPLICATE_OPEN_ZONE`). The pipeline passes alive signals (CONFIRMED / ACTIVE / TP1_HIT / TP2_HIT); the backtest does the same |
| Frequent entries, several positions | Entries on touches 1..3 of a zone (`ENTRY_MIN_TOUCH` / `ENTRY_MAX_TOUCH`), one signal per touch episode, and every independent qualifying setup at an equal or better price may be taken. Each signal carries TP1 and TP2 (two exits) |

## Gate order

`ZONE -> TOUCH -> PA -> MTF -> ENTRY (+fixed SL) -> DISCIPLINE -> RR / structure room -> VISION (veto only)`.
Valid BUY and SELL setups on the same candle are a `STRATEGY_CONFLICT` NO TRADE.

## Things you must still check

- **Point size.** On a feed quoted to 2 decimals, 1,000 points = 10.00 and 500 points = 5.00. Confirm your broker's point convention before live use.
- **H4** is derived from H1 candles (needs 12 closed H4 bars, about 2 days, before H4 rules apply). No separate H4 feed or table exists.
- **BTCUSD / EURUSD** stop settings (`*_SL_ATR_*`) are placeholders, not calibrated.
- Vision AI stays disabled (`MODEL_VISION = ""`); the deterministic engine is the only signal authority.
- Strategy version changed to `v4.0.0`: old signals keep their old version string; the first run inserts the new `strategy_versions` row.
