# NOAR XAUUSD M5 Scalping Strategy v2

This repository has been switched at the signal-generation layer to the new XAUUSD scalping profile:

- Entry timeframe: M5, using closed candles and the existing M5 price-action confirmation.
- Setup zones: M15 active Supply/Demand zones only (M5/H1 zones are no longer eligible as direct entry zones).
- Default risk profile: fixed SL distance 10.00 quote-price units, TP1 0.5R, TP2 1R, TP3 1.5R. On a XAUUSD feed quoted to 2 decimals, 10.00 = 1,000 points and 5.00 = 500 points. Confirm the broker's point/tick convention before live use.
- Strategy version: `noar-xau-m5-scalp-v2.0.0`.
- Vision-model veto is disabled in `wrangler.toml`; the deterministic PA/S&D engine remains the signal authority.

## Important implementation gap

The current repository's timeframe/data model supports M5, M15 and H1 only. H4 is **not yet wired end-to-end** into candle ingestion, aggregation, persistence, backtesting, API validation or MTF evaluation. Therefore this package is not yet a complete implementation of the requested H4 -> H1 -> M15 -> M5 hierarchy, and countertrend permission is not yet restricted by a verified H4/H1 major-level test. Do not deploy this as the finished strategy or use it for live trading until H4 is implemented and tested.

## Required remaining work

1. Add H4 to `Timeframe`, `TF_SECONDS`, provider fetch/aggregation, `TFS`, database/API validators and candle history windows.
2. Extend `MtfViews` and analysis pipeline to load only fully closed H4 candles and calculate H4 structure, swing levels and major S/R.
3. Make H4 + H1 determine directional bias; prefer trend-aligned setups. Countertrend must require price at a genuinely major H4/H1 S/R level plus M15/M5 confirmation, and be marked short-duration/high-risk.
4. Require price to interact with an M15 Supply/Demand/OB/SR area, then confirm on a closed M5 candle. Include rejection/reversal confirmation and break-and-retest continuation confirmation; never chase an already-extended move.
5. Enforce no averaging and no duplicate stacking into the same setup/zone while allowing each new independent qualifying setup.
6. Update backtests, API responses, dashboard timeframe labels, strategy version metadata and tests. Verify exact broker point size for the fixed 1,000-point stop.

## Vision AI configuration (disabled)

- `MODEL_VISION = ""`: no Vision model is configured.
- `REQUIRE_VISION = "false"`: signals do not require a Vision assessment.
- `VISION_VETO = "false"`: Vision cannot veto signal candidates.
- The deterministic PA/S&D engine remains the signal authority. Vision AI is inactive in this configuration.
