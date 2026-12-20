# NOAR XAUUSD M5 Scalping Strategy v5 (`noar-xau-m5-scalp-v5.0.0`)

This replaces ALL earlier rules (second-touch retest, touch limits, structural stops, room-to-structure gate, opposing-zone gate, relaxed mode, M15/H1 CHoCH and H1-range gates).
The text below is the strategy as specified; the table says where each line lives in the code.

## The strategy (source text)

- Entry: M5 scalping. Read the big picture from M15, then H1, then H4: which trend is it (e.g. a downtrend)?
- Higher TF: find the nearest important support/resistance on H4/H1.
- Direction: trade with the trend first (downtrend -> mainly SELL).
- M15: play the Supply/Demand zones, order blocks and support/resistance of M15.
- Entry: wait for price to run to an M15 zone, wait for a confirmation candle (break through or continue), then enter on M5.
- Counter-trend: only at a truly important H4/H1 support/resistance (if it breaks, it is a big move), short in and out, never held long.
- Zone quality: judge whether the zone is strong enough, weighting the bigger timeframes.
- Risk: SL 1,000 points; TP1 500 points (RR 1:0.5); TP2 1,000 points (RR 1:1).
- Discipline: do not chase price, do not average.
- Frequency: enter often and with many positions.

## Where each rule lives

| Rule | Implementation |
|---|---|
| Trend from M15 / H1 / H4 | `buildViews` (`mtf.ts`): H4 is aggregated from closed H1 candles; PA structure per timeframe |
| Main trend | `evaluateMtf`: the H4 trend; if H4 has none (or not enough history yet) the H1 trend. No clear trend on either = the M15 zone is traded either way |
| Trade with the trend | `evaluateMtf`: direction equal to the main trend is allowed. Nothing else is asked of M15/M5 (they only provide zones and timing) |
| Important H4/H1 support/resistance | `nearHtfKeyLevel`: an unbroken H4 swing, an unbroken H1 swing, or an ACTIVE H1 zone on the same side |
| Counter-trend | `evaluateMtf`: only when the zone is at a key H4/H1 level (`COUNTER_TREND_AT_KEY_LEVEL`). Flagged `counterTrend`, auto-closed after `COUNTER_TREND_MAX_HOLD_BARS` M5 bars (36 = 3 h) |
| M15 zones, OB, S/R | `analyzeZones` (an order block is a one-candle base), `srZones`, M15 only (`generateSignal`) |
| Break through **or** continue | `ZONE_REACTION` (price rejects the zone) and `BREAK_RETEST` (price closed through a zone; `retestZones` flips it and the retest is entered in the direction of the break) |
| Confirmation candle on M5 | `paConfirmation` on the last closed M5 candle: a named shape (engulfing, pin bar, rejection after an approach of >= 0.25 context range; displacement / inside-bar breakout in the trade direction) or a plain directional close |
| Zone strength | `zoneStrength`: H4 x3, H1 x2, M15 x1 trend agreement, key level +3 (H4) / +2 (H1), real S/D zone +1, strong departure +1. A with-trend / no-trend zone needs `MIN_ZONE_STRENGTH` (1). Counter-trend at a key level is exempt (the key level is its strength). The strongest valid zone wins when several qualify |
| SL 1000, TP1 500, TP2 1000 | `SL_FIXED_DISTANCE = 10.00`, `TP_RR = 0.5,1` (TP3 = TP2). No stop configured = NO TRADE `SL_NOT_CONFIGURED`. BTCUSD / EURUSD use a volatility or percentage stop with the same 0.5R / 1R targets |
| Do not chase | A close beyond the zone by more than `MARKET_MAX_CTX` (0.5 M5 ranges) becomes a LIMIT at the zone edge. Break-and-retest enters on the retest, never on the break candle |
| Do not average | `NO_AVERAGING`: refused when a same-direction signal is still open at a better entry price |
| Many positions | No touch limit, no stacking limit. The only brake: the same zone does not fire again for `COOLDOWN_BARS` (3) M5 candles (`ZONE_COOLDOWN`) |

## Gate order

`ZONE (M15, active, price inside) -> PA (M5 confirmation) -> MTF (trend / key-level rule, zone strength) -> ENTRY (+fixed SL) -> DISCIPLINE (no averaging, cooldown) -> TP / RR -> VISION (optional, off by default)`.
Valid BUY and SELL setups of EQUAL strength on the same candle are a `STRATEGY_CONFLICT` NO TRADE; otherwise the stronger zone wins.

## Things you must still check

- **Point size.** On a feed quoted to 2 decimals, 1,000 points = 10.00 and 500 points = 5.00. Confirm your broker's point convention before live use.
- **H4** is derived from H1 candles (needs 12 closed H4 bars, about 2 days, before H4 applies; until then H1 is the main trend).
- **BTCUSD / EURUSD** stop settings (`*_SL_ATR_*`) are placeholders, not calibrated.
- With TP1 = 0.5R a full exit at TP1 needs a win rate above 66.7% to break even. Light rules give many signals; run the backtest and read the win rate before trusting it.
- Opposing structure near the entry is now only a caution on the signal, not a gate.
- Vision AI stays disabled (`MODEL_VISION = ""`); the deterministic engine is the only signal authority.
