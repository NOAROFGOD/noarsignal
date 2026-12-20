# Phase 8 — Multi-Timeframe engine

File: `src/engine/mtf.ts`, tests in `tests/mtf.test.ts` (60 tests across the project, all passing).

## Roles
H1 = context. M15 = intermediate structure and zones. M5 = entry timing. The engine never follows H1 blindly.

## No cross-timeframe look-ahead
`closedUpTo` / `buildViews(raw, asOfTs)` keep only candles that are fully CLOSED at the M5 close time, so a still-forming M15/H1 candle can never leak into the analysis
(essential for honest backtests). `viewsFresh` rejects views whose last candle is stale.

## Decision rules (`evaluateMtf(views, {direction, zone})`)
Zone side must match the direction (BUY<-DEMAND, SELL<-SUPPLY). Then, in order:
1. **H1 CHoCH in the last 12 H1 bars** = trend-change warning. Trading the old direction is blocked. The new direction is allowed only if M15 confirms it (`STRUCTURAL_REVERSAL`), otherwise blocked.
2. **With the H1 bias:**
   - recent M15 CHoCH against the trade, not reclaimed -> blocked;
   - M15 against H1 -> allowed only after M5 breaks back in the H1 direction (`PULLBACK_ENDED_WITH_HTF`), else blocked;
   - M5 against, M15 intact -> `TEMPORARY_PULLBACK` (allowed);
   - everything agrees -> `ALIGNED`.
3. **Against the H1 bias (no H1 CHoCH):** allowed only from an H1/M15 zone with M15 already turned and M5 resumed (`COUNTERTREND_HTF_ZONE`); otherwise blocked.
4. **H1 sideways:** needs a defined H1 range, an M15/H1 zone at the matching edge (BUY lower half, SELL upper half) and M15 not against (`RANGE_EDGE`); otherwise blocked.
Anything not matching a rule is `UNCLEAR` = not allowed, which becomes NO TRADE with a reason code in Phase 10.

`describeContext` returns per-timeframe trend/range/recent event/active zones and the list of structure conflicts for the dashboard.
`structureRows` maps swings and BOS/CHoCH events to the D1 `structure_points` table.

## Tested
Aligned vs countertrend, H1-bullish/M5-bearish pullback, M15 pullback with and without M5 resumption, countertrend from H1 vs M5 zones, H1 CHoCH confirmed/unconfirmed,
expired CHoCH, M15 CHoCH veto and reclaim, range edges/halves/undefined range, zone-side mismatch, conflict list, no-look-ahead slicing, full `buildViews` stack, staleness, row mapping.

## Limits (honest)
The lookbacks (12/16/24 bars) and rule thresholds are my starting design, not tuned or proven on XAUUSD; the Phase 14 backtest will show whether they help.
The rules are tested with hand-built structure states plus a synthetic end-to-end run, not real market data. Not type-checked with `tsc` (no network here).
