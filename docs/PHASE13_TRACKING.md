# Phase 13 — Signal tracking and analytics

Migration `0004_tracking.sql` (tracked_until, current_sl, entry_ts, max_tp, closed_at). Code: `src/lib/tracker.ts` (pure rules), `src/lib/track-run.ts` (D1 + broadcast), `src/lib/analytics.ts`, `GET /api/analytics`.
Runs after every M5 analysis in the queue consumer and every minute from the cron (a weekend expiry needs no candle). Tracks LIVE and PAPER signals; only LIVE ones notify dashboards. BACKTEST is Phase 14.

## Deterministic rules (BUY; SELL mirrored) — M5 OHLC can't show the order of touches inside a bar, so every ambiguity resolves the same conservative way and is written into the event note
- Only CLOSED M5 candles after the signal candle; each is evaluated once (`tracked_until`).
- MARKET: ACTIVE at the signal candle's close. LIMIT: ACTIVE on the first bar whose low <= entry.
- Fill bar: a stop touch counts (`FILL_BAR`), a target touch does NOT (the high may precede the fill).
- Bar touching stop AND next target: SL_HIT, note `AMBIGUOUS_SL_TP_SAME_BAR`.
- Several targets in one bar: credited in order. After TP1 the stop moves to the entry from the NEXT bar; a later touch = SL_HIT note `STOPPED_AT_BREAKEVEN` (TP1 still counts as a win).
- Unfilled LIMIT: INVALIDATED on `TP1_BEFORE_FILL`, `CLOSE_BEYOND_STOP`, `ZONE_INVALIDATED`; EXPIRED at `expires_at`.
- Filled but unresolved after `MAX_TRACK_BARS` (288 = 24h): EXPIRED `MAX_HOLD` (not a win or loss).
- Writes are guarded by `tracked_until` + state, events are unique per (signal, state): re-runs and parallel runs cannot double-record or double-notify.

## Analytics (validated outcomes only; one origin at a time, never merged)
Win = a target reached. Loss = original stop. Open / not filled / timed out are excluded from the win rate and counted separately. Totals, wins, losses, win rate with Wilson 95% interval and a sample-size label (<30 resolved = "insufficient"), average planned RR, profit factor and max drawdown in R, by timeframe / session / zone context / entry type / direction, max win and loss streaks, TP and SL distributions, same-bar ambiguity count.

## Limits (be aware)
- Not run on real Workers/D1 here: 179 tests pass on SQLite (12 new), `src/index.ts` and the new modules are not typechecked offline.
- R model = full exit at TP1 or the stop; partial exits and the advisory trailing after TP2 are not simulated (stop stays at the entry after TP1).
- Candles are MT5 bid; SELL ignores the ask-bid spread; slippage and swaps not modelled. Gaps in stored candles are not detected and can hide a touch.
- Session = UTC hour of signal creation, approximate. Results from the synthetic fixtures prove rules, not profitability.
