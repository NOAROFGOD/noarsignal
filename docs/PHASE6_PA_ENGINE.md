# Phase 6 — Price Action engine

Files: `src/engine/pa.ts` (structure), `src/engine/patterns.ts` (candles + confirmation), tests in `tests/pa.test.ts`.

## Rules implemented
- Swing high/low: a bar is a swing when it is the extreme of `k` bars on each side (default k=2). It becomes usable only `k` bars later (no look-ahead).
- Adaptive significance: a swing is ignored unless it is >= `minSwingCtx` x context range (average true range of the last 14 bars) from the previous opposite swing;
  same-side swings in a row keep the more extreme one; levels within `eqTolCtx` x context range are EQH/EQL.
  The context range sizes thresholds only. It is never an entry condition.
- Labels HH / HL / LH / LL / EQH / EQL. Trend: bullish = HH+HL, bearish = LH+LL, otherwise range.
- BOS: a candle CLOSE beyond the latest unbroken swing in the trend direction (a range break is a BOS with `context:'range'`). Wick pokes do not count.
- CHoCH: a close beyond the latest swing AGAINST the prevailing trend (close below the last HL in an uptrend, above the last LH in a downtrend).
  It is recorded as a warning event; nothing in the engine treats it as an entry on its own.
- Sideways range: last two highs and last two lows must agree within `rangeTolCtx`; returns {high, low} or null.
- Candle shapes: engulfing, pin bar, rejection, displacement, inside-bar breakout.
- `paConfirmation(candles, pa, direction)`: reversal shapes count only after a real counter-move into the level (>= 0.5 context range over the prior 3 bars);
  continuation shapes count in-direction; a break against the trade on the signal candle vetoes it. Returns a text reason for the signal explanation.

## Tested (35 tests total, all passing)
Labels in up/down trends, confirmation lag, **prefix/causality property** (analysing a prefix equals the prefix of the full analysis), close-vs-wick BOS,
CHoCH vs BOS, range detection, noise filter, engulfing with and without context, pin bar, inside-bar breakout, too-few-candles.

## Limits (honest)
- Tests use synthetic price paths. Real XAUUSD behaviour is not validated until the Phase 14 backtest; thresholds (k, 1.0, 0.25, 1.5x body...) are starting points, not tuned values.
- Whether this PA definition produces a profitable edge is unknown. Nothing here claims it.
- Not run through `tsc` (no network). Run `npm run typecheck`.
