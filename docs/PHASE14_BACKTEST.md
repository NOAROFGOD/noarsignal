> **v6 note:** Vision AI, position sizing and trailing-stop recommendations were removed (see STRATEGY.md). Any mention of them below is historical.

# Phase 14 — Historical backtesting

Files: `migrations/0005_backtest.sql` (backtest_runs, backtest_trades), `src/backtest/sim.ts` (simulator), `summary.ts` (walk-forward + analytics), `run.ts` (D1 orchestration), routes in `src/index.ts`, "Backtest" screen in the dashboard.

## API
- `POST /api/backtest/runs` (admin): `{symbol, from?, to?, spread?, slippage?, sessions?, overrides?, isDays?, oosDays?}` -> 202 + run id. Refused with 422 on bad input.
- `GET /api/backtest/runs`, `GET /api/backtest/runs/:id` (progress, data-quality report, params, analytics, walk-forward), `GET .../trades`, `POST .../cancel` (admin).
- `overrides` accepts only `minRr, slBufferCtx, marketMaxCtx, expiryBars, slMinDistance, slMaxDistance` (so Phase 15 can compare a proposed rule with the baseline).

## How it avoids the listed biases
- **Look-ahead:** for the bar analysed at close T the engine receives only candles closed at or before T, in the same windows as live (M5 1500 / M15 600 / H1 300). Later candles are used afterwards, solely to resolve that signal with the live tracker rules. A test changes the future (clear winner vs clear loser) and proves the signal itself is identical.
- **Data leakage:** no parameter is fitted anywhere; the signal cooldown (`recentSignals`) uses only earlier signals of the same run.
- **Duplicates:** the candles primary key forbids them; loaders also skip equal timestamps and the report states the count. External-feed candles are excluded and counted.
- **Unrealistic fills:** same conservative tracker (stop first on ambiguous bars, no target credit on a limit's fill bar). Costs: BUY entries include the configured spread; MARKET entries and stop exits suffer the configured slippage; LIMIT fills at its price (no improvement assumed).
- **Survivorship:** one instrument (XAUUSD), nothing is dropped from the universe; stated rather than "handled".
- **Separation:** results live in their own tables; nothing is written to `signals`; each run is analysed alone. LIVE, PAPER and BACKTEST are never combined.

## Period
Uses exactly the MT5 history stored in D1 (clamped to what exists) and reports it: first/last candle, years, gaps (weekends excluded), largest gap, `fiveYearTargetMet`. If under five years, the report says so; nothing is extrapolated.

## Walk-forward
Rules are fixed, so no training happens inside a window. In-sample = the preceding `isDays` (default 180), out-of-sample = the next `oosDays` (default 60), rolled by `oosDays`, out-of-sample windows never overlap; the aggregate OOS result and the count of profitable windows show stability across consecutive unseen periods. Too-short periods say "no walk-forward possible". A rule tuned on the whole history has no valid out-of-sample; compare candidates on these OOS segments.

## Execution model (read this)
A Worker cannot run years of M5 in one request, so a run advances in the **cron tick (1/min)** for up to `BACKTEST_BUDGET_MS` (20 s), checkpointing every chunk; a killed tick loses only the work since the last checkpoint. The dashboard shows ms/bar and an ETA after the first tick. Per-bar cost on real Workers is **not measured yet**: five years is roughly 360,000 bars, so a run may take hours. It needs the Workers Paid plan (free plan CPU limit ~10 ms/run); start with a short period to measure.

## Not simulated / limits
AI vision check (deterministic engine only), feed-discrepancy gate, swaps, partial fills, requotes; historical spread is not stored, so one constant is used; SELL ignores ask-bid on targets (as live); gaps in stored candles are reported but can hide touches. Not run on real Workers: 184 tests pass on SQLite fixtures (synthetic data prove the rules, not profitability); `tsc` was not available, so run `npm run typecheck`. Needs `wrangler d1 migrations apply` for 0005 before deploy. The history must first be loaded into D1 through the EA's candle upload; the backtest cannot create data.
