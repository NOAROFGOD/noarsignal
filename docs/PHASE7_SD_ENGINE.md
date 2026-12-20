# Phase 7 — Supply & Demand engine

Files: `src/engine/sd.ts`, tests in `tests/sd.test.ts` (46 tests across the project, all passing).

## Zone formation (closed candles only)
Leg-in (>= 0.75 context range over 3 bars) -> base (1..6 small-body candles; the engine takes the longest valid consolidation) -> departure candle
(body >= 1.2 context range and a CLOSE beyond the base). A zone exists from the close of the departure candle.
Patterns: RBR / DBR = DEMAND, DBD / RBD = SUPPLY.
Boundaries: proximal = edge of base bodies; distal = base extreme; for reversal patterns (DBR, RBD) the distal edge also includes the leg-in turning bar.
`departureStrength` = distance of the departure close beyond the base / context range.

## Touch episodes and the retest rule
A touch is an episode, not a candle: a new episode starts only after price has spent >= `sepBars` (3) candles fully outside the zone AND travelled
>= `sepDistCtx` (1.0) context ranges from the proximal edge. Candles that stay in / immediately re-enter the zone belong to the same episode.
The first return during the departure leg is not a touch. Touch 1 = record only; touch 2 = eligible (`entryEligibility`, still needs PA confirmation); touch 3+ = never.
`reactions` counts episodes followed by a real bounce away.

## Invalidation, expiry, ranking
- Invalidated when a candle CLOSES beyond the distal edge (a wick through it that closes back inside does not).
- Expires after `maxAgeBars`.
- Overlapping zones: deterministic order, no numeric score — active, aligned with trend, higher timeframe, stronger departure, fewer base candles, more recent.
  `primaryZones` returns the winner per overlapping group and lists shadowed ids.
- `freshness`, `distanceFromPrice`, `zoneRow` (maps to the D1 `zones` table).

## Tested
All four patterns, boundaries per formation, no zone on weak departure/no base, touch counting (one episode across several candles, brief exit = same episode,
entries on touches 1-3 by default, a configurable stricter window), invalidation by close vs wick, expiry, ranking/shadowing, and the causality property (prefix results equal full-run results).

## Limits (honest)
Synthetic candles only; thresholds are starting values, not tuned on XAUUSD. "Timeframe relevance" and "historical reactions" are captured as data (tf, reactions)
and used in ranking order, but their real predictive value is unknown until the Phase 14 backtest. Persistence of zones to D1 and the per-timeframe run
loop are wired in Phase 8/10. Not type-checked with `tsc` (no network here).
