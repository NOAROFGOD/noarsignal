> **v6 note:** Vision AI, position sizing and trailing-stop recommendations were removed (see STRATEGY.md). Any mention of them below is historical.

> **Superseded by strategy v5 (`docs/STRATEGY.md`).** The gate list, touch window (1..3), structure-room gate, opposing-zone gate and duplicate-per-zone rules below are no longer used. Entry / stop / TP mechanics (MARKET vs LIMIT, fixed SL, rounding, persistence) still apply.

# Phase 10 — Entry, Stop Loss, Take Profit and the Signal Generator

Files: `src/engine/signal.ts` (pure engine), `src/engine/sd.ts` (+`fineTouches`, `fineEntryEligibility`), `src/pipeline.ts` (load → gates → persist → broadcast),
`migrations/0003_signals.sql`, routes in `src/index.ts`, tests `tests/signal.test.ts`, `tests/pipeline.test.ts` (real SQLite with the real migrations via `tests/d1-shim.ts`). Run `npm test`.
This is a signal generator only. Nothing opens, modifies or closes an order.

## Gate order (first failing gate stops a candidate; the furthest-reaching failure becomes the NO TRADE reason)
1. **DATA** (caller): missing candle, stale (per timeframe), unresolved MT5/external discrepancy, wall-clock staleness → `NO TRADE`, and no zone/structure state is written from unreliable data.
2. **ZONE** (strategy v2): the last closed M5 candle must be inside an ACTIVE **M15** zone. H1 and M5 zones are no longer entry zones; they still count as opposing structure (RR room / opposing-zone conflict).
3. **TOUCH**: touches `ENTRY_MIN_TOUCH`..`ENTRY_MAX_TOUCH` (default 1..3), counted at **M5 resolution** while in progress on the last candle (`fineTouches`). Separation is scaled by the zone's timeframe (an M15 zone needs 3 M15 bars = 9 M5 bars away). One signal per zone per episode. Zones whose life is not fully covered by loaded M5 history, or that span a missing-candle gap, are refused (`TOUCH_HISTORY_INCOMPLETE/GAP`) because the touch count cannot be trusted.
4. **PA**: `paConfirmation` on the closed M5 candle, with context.
5. **MTF**: `evaluateMtf` (Phase 8). Anything ambiguous is NO TRADE.
6. **ENTRY / SL**: the fixed stop (gold 10.00 = 1000 points; BTC / EUR volatility or % stop), rounded outward. No structural stop: with none configured the result is `SL_NOT_CONFIGURED`.
6b. **DISCIPLINE**: no averaging (`NO_AVERAGING`) and no stacking on a zone that already has an open signal (`DUPLICATE_OPEN_ZONE`).
7. **RR**: TPs and minimum RR, room to opposing structure.
8. **VISION**: caution or veto only.

## Entry
`MARKET` when the signal candle closed inside the zone or within `MARKET_MAX_CTX` (0.5) context ranges beyond the proximal edge: entry = close (BUY adds the spread, because MT5 candles are bid). Otherwise `LIMIT` at the proximal edge (price already left; wait for a retest, expires with the signal). There is no fallback from one to the other: the method is chosen once from context.

## Stop loss (fixed)
SL = entry -/+ `SL_FIXED_DISTANCE` (gold 10.00 = 1000 points), rounded outward so it is never tighter than asked. TP1 = 0.5R (500 points), TP2 = 1R (1000 points), TP3 = TP2. BTCUSD / EURUSD: `*_SL_ATR_MULT` (clamped to a % band) or `*_SL_FIXED_PCT`, same RR. There is no structural stop and no SL min/max bound. See `docs/STRATEGY.md`.

## Take profit and RR
TP1/TP2/TP3 = entry ± `TP_RR` × actual risk (default 1.5 / 2.5 / 4), rounded so the realised RR is never below the target (TP1 is therefore ≥ `MIN_RR` after rounding). `signals.rr` stores RR to TP1; all three are in `details_json.rrTargets`.
Room check: the nearest opposing structure (opposing ACTIVE zone edge on any timeframe, unbroken M15/H1 swing) must leave ≥ `MIN_RR`·R, otherwise `RR_BLOCKED_BY_STRUCTURE`. If TP2/TP3 lie beyond that structure the signal is still valid but carries a caution and `tpBeyondStructure` flags. Entering inside an opposing zone is `INSIDE_OPPOSING_ZONE`.
Trailing: advisory data on the signal (`MOVE_SL_TO_ENTRY` after TP1; trail behind the latest confirmed M5 swing after TP2, never loosening, never past TP1). `trailRecommendation()` computes the level; Phase 13 tracking will call it.

## Risk / position size
`positionSize` returns a result only when balance, risk %, tick size, tick value, volume min/step/max and currency are ALL configured. Lots are floored to the step and never rounded up past the risk; below one minimum lot gives `lots: null` with a note. `MAX_RISK_AMOUNT` caps the risk. Nothing assumes a broker's contract.

## Vision contract (from Phase 9)
Called only once a deterministic candidate exists (M5 + the zone's timeframe, cached per candle). `DISAGREES` vetoes (`VISION_DISAGREES`, set `VISION_VETO=false` to downgrade to a caution); `REJECTED/UNAVAILABLE` add a caution; `REQUIRE_VISION=true` makes a usable reading mandatory. Vision never changes entry, SL, TP or direction (tested).

## Persistence and broadcast
Signal + its `CONFIRMED` event are written in one batch (`INSERT OR IGNORE`, id is deterministic from symbol, candle, direction, zone and origin), so queue retries cannot duplicate. NO TRADE is logged once per candle with stage and per-candidate reasons. Zones (with M5-resolution touch counts and episodes) and structure points are upserted. Broadcasts: `signal/signal_confirmed` (dedupeKey `signal:<id>`) and `candle_close/analysis` for every analysed candle; the hub drops repeated keys. A failed broadcast never fails the analysis.
Spread comes from the EA tick stored at each closed M5 (`settings.mt5.last_tick`, one write per 5 minutes, used only if within 120 s of the candle close); unknown spread is disclosed as a caution.

## API
`GET /api/signals` (filters: state, origin, direction, tf, before, limit) · `GET /api/signals/:id` (with events) · `GET /api/zones` · `GET /api/structure` (viewer) · `POST /api/analysis/run {symbol, candleTs?}` (admin; always origin `PAPER`, skips the wall-clock freshness check).

## Design decisions you may want to change
- All new signals start `CONFIRMED`. `WAITING` stays in the state machine but is not produced here; Phase 13 decides when a LIMIT signal becomes `ACTIVE`.
- If valid BUY and SELL setups coexist on one candle the engine returns `STRATEGY_CONFLICT`. I could not construct that case with the current entry rules (the opposing-zone check removes it first), so that branch is defensive and **untested**.
- One signal per zone per touch episode. Several open signals are allowed only as independent setups at an equal or better price (no averaging, no stacking on one zone); there is no global cap on open signals.

## Not verified (be aware)
- No `tsc` run (workers-types not installable here): run `npm install && npm run typecheck`.
- Not run against real D1, Queues or the Durable Object. Pipeline tests use real SQLite (`node:sqlite`) with the actual migrations, but D1-specific behaviour (batch limits, subrequest counts per invocation) is untested. A Worker invocation does ~10 D1 calls plus batches of up to 80 statements; check the limits of your plan.
- The HTTP routes in `index.ts` have no automated tests (the file imports `cloudflare:workers`, which Node cannot load).
- All fixtures are synthetic. The tests prove rule enforcement, not that the strategy is profitable. Defaults (`slBufferCtx`, `marketMaxCtx`, TP multiples, 12-bar expiry) are my starting values for Phase 14 to evaluate.
- The window (1500 M5 / 600 M15 / 300 H1 bars) means zones older than ~5 days of M5 are refused rather than guessed.

## Fixed-stop rule (wrangler.toml)
Gold: SL 1000 points (1 point = 0.01, so 10.00 USD), TP1 500 points (0.5R), TP2 1000 points (1R), TP3 1.5R. `MIN_RR=0.5`, `TP_RR=0.5,1,1.5`, `SL_FIXED_DISTANCE=10.00`.
BTCUSD / EURUSD: same RR ratios; the stop is a volatility stop (`*_SL_ATR_*`) or a percentage of the entry (`*_SL_FIXED_PCT`). Gold's fixed stop never applies to them.
Break-even win rate when a trade exits fully at TP1 (0.5R) is 1/(1+0.5) = 66.7%.

### Volatility stop for BTCUSD / EURUSD
SL = `SL_ATR_MULT` x M5 ATR(14) of the moment, clamped to `SL_ATR_MIN_PCT`..`SL_ATR_MAX_PCT` percent of the current entry price (per symbol: `BTCUSD_...`, `EURUSD_...`). TP1 / TP2 / TP3 stay 0.5R / 1R / 1.5R of that stop. Gold keeps the fixed 10.00. Multiplier and bands are uncalibrated placeholders.
