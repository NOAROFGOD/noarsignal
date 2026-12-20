# Phase 9 — Vision AI integration

Files: `src/ai/vision-schema.ts` (parse + validate), `vision-check.ts` (cross-check vs MT5 engine), `vision.ts` (prompt, image encoding, model call),
`vision-service.ts` (D1/R2 orchestration + cache), `migrations/0002_vision.sql`, admin route `POST /api/analysis/vision`, tests `tests/vision.test.ts` (25 new, 85 total, all pass).

## Trust model
- The model sees only the image + the symbol, timeframe, price-axis range and last close from MT5 data. It is NOT shown the engine's zones (keeps it an independent second opinion).
- Output must be one JSON object matching a strict schema. Unknown keys (e.g. an injected `entry`/`sl`/`action`) are dropped. Invalid, unreadable, low-confidence (< 0.5), over-long, or out-of-range output is **rejected**, never repaired.
- Any price outside the visible MT5 price window (±15%) rejects the whole analysis: the model is not reading this chart.
- Image must be the screenshot of the latest *closed* candle of that timeframe; otherwise `UNAVAILABLE`. Oversize images are not sent.
- Free-text `notes` are sanitized (no markup/control chars, 300 chars) and are display-only; nothing from them reaches the engine. Text inside images is declared data in the system prompt.
- No Entry/SL/TP is requested or accepted from vision. Prices come only from MT5 candles.

## Cross-check result (`VisionAssessment`)
`AGREES | PARTIAL | DISAGREES | REJECTED | UNAVAILABLE`, a 0–1 score (50% trend agreement, 50% zone agreement), per-zone matches against ACTIVE engine zones of the same side (≥50% overlap of the smaller zone), and plain-language cautions.
AI-only zones are counted and flagged "ignored for trading". **Contract for Phase 10:** vision may only add caution or downgrade; it can never create a zone or turn NO TRADE into a signal.

## Cost control
One call per timeframe chart per candle, cached in `ai_analyses` (unique index on kind/symbol/tf/candle/model/prompt version). Transient AI errors/timeouts are not cached so they can be retried. Phase 10 should call this only when a deterministic candidate exists (H1 changes once per 12 M5 closes, so its result is reused).

## Not verified (be aware)
- Not run against the live Workers AI API, R2 or D1 (no network here); the image field format is the main risk, see `docs/MODEL_DISCOVERY.md`.
- Not type-checked with `tsc` (workers-types not installable here). Run `npm install && npm run typecheck`.
- Tests use stubbed model replies and synthetic candles, so they prove the validation/safety logic, not that the model reads charts well. `VISION_MIN_CONFIDENCE`, the 15% price tolerance and `visibleBars=100` are my starting values; check `visibleBars` against how many bars your MT5 chart really shows.
- Model self-reported confidence is weakly calibrated; treat it as a filter, not a probability.
