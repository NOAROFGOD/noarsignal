> **Superseded for gold.** Gold now comes only from Binance PAXGUSDT (see `docs/GOLD_LIVE_PAXG.md`); Twelve Data and Yahoo are no longer used for it.

> **Superseded (EA removed).** The MT5 EA no longer exists. Market data now comes from a polled free feed: see `docs/FEED_NO_EA.md`. Wherever this document or the other phase documents say "MT5", read "the primary market feed (Yahoo)".

# Phase 4 — Market data provider findings

Research date: 2026-12-19. "Verified" = stated on the provider's own page in the search results.
"Reported" = only seen on third-party pages. "Unverified" = not established; check with a real key before relying on it.
Brokers' own feeds, Yahoo/Stooq, OANDA, TraderMade, Polygon and others were NOT researched in this pass.

| Provider | XAUUSD M5/M15/H1 | Free limits | Commercial / display rights | Verdict |
|---|---|---|---|---|
| **MT5 broker feed (your EA)** | Yes (your broker) | none | your broker's terms | **Authoritative. Only source allowed to create signals.** |
| **Twelve Data** | XAU/USD reported; intraday 1min–8h verified for the API generally; free-plan XAU history depth unverified | Verified: 8 credits/min, 800/day, 429 on excess | Verified: free Basic is "for evaluating the API only, not licensed for commercial use" and "internal non-display usage only" | **Secondary cross-check only, server-side, never shown in the UI** on the free plan |
| **Alpha Vantage** | FX_INTRADAY exists; reported as premium-only on free keys | Verified: 25 requests/day (free) | Unverified | Rejected: 25/day cannot sustain M5 polling |
| **Finnhub** | Forex candles on the free tier and an XAU symbol: unverified | Reported: 60 calls/min; free key is personal/non-professional use | Reported: non-professional only | Not used until a real key proves forex candle access |
| **Dukascopy datafeed** | Free historical ticks for XAUUSD via the `datafeed.dukascopy.com/.../{HH}h_ticks.bi5` layout (seen through third-party tools); M5/M15/H1 must be built from ticks | Unknown/undocumented; do not hammer | **Terms of use not verified**; treat as offline research only, no redistribution | Candidate for the historical backtest provider (Phase 14), subject to a terms check |

## Consequences for the design
1. MT5 is primary and the only signal-eligible feed (`signalEligible=false` is hard-coded for external providers).
2. Twelve Data runs server-side as a cross-check on closed candles. The free plan forbids display, so its data never reaches the dashboard.
   Budget: capped by `TWELVEDATA_DAILY_BUDGET` (600) under the verified 800/day limit; the manager also honours 429 by cooling down to the next minute.
3. If a closed candle differs from MT5 by more than `DISCREPANCY_TOLERANCE`, `signalsAllowed()` returns `FEED_DISCREPANCY`
   and new signals stay suspended until it is resolved. The default (1.00) is a placeholder to calibrate.
4. Backtest history: the most reliable source is your own broker's MT5 history (matches the prices you trade). Export M5 from MT5's History Center
   and send it to me. Dukascopy is the fallback; its prices differ slightly from any broker.
5. Five years of data is not guaranteed by any free source I verified; the backtest will report the period actually available.

## Implemented in this phase
`src/providers/` — provider interface, Twelve Data adapter (parsing, UTC handling, forming-candle detection, error mapping),
manager with failover, exponential backoff (transient errors only), per-provider cooldown, daily budget, feed comparison, signal gating.
Not yet wired: the scheduled cross-check job that calls the manager and writes `feed_discrepancies` (Phase 8, when the analysis pipeline exists).
