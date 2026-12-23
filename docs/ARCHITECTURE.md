> **v6 note:** Vision AI, position sizing and trailing-stop recommendations were removed (see STRATEGY.md). Any mention of them below is historical.

> **Superseded (EA removed).** The MT5 EA no longer exists. Market data now comes from a polled free feed: see `docs/BINANCE_REALTIME.md`. Wherever this document or the other phase documents say "MT5", read "the primary market feed (Binance)".

# NOAR AI — Architecture (Phases 1–3)

## Data flow
MT5 EA (sender only) --HTTPS+Bearer(sender)--> POST /api/market/ingest
  -> validate (symbol suffix, OHLC, precision, tf alignment, server->UTC offset)
  -> idempotency check -> D1 INSERT OR IGNORE candles (source='mt5')
  -> closed M5 candle => Queue `noar-ai-analysis` (candle-close analysis)
  -> LiveHub DO broadcast (channel `market` for ticks)
Queue consumer (Phases 6–10 plug in): load candles -> PA -> S&D -> MTF -> (Vision AI validation)
  -> deterministic Entry/SL/TP/RR -> signal (D1) -> LiveHub broadcast (channel `signal`) or NO TRADE log.

## Rules enforced by design
- Deterministic engine decides; AI output is validated JSON and can never override rules.
- MT5 candles are authoritative. External providers are stored with their own `source`
  and are never merged; disagreement beyond tolerance -> `feed_discrepancies` + signals suspended.
- Stale data (`STALE_CANDLE_SECONDS`) -> NO TRADE with reason `STALE_DATA` (already wired in the queue consumer).
- Signal duplicates blocked by UNIQUE(symbol, tf, candle_ts, direction, zone_id, origin).
- `origin` (LIVE/PAPER/BACKTEST) keeps performance numbers separate.
- Ambiguous SL+TP in one OHLC bar is recorded in `signal_events.note`; rule to be fixed in Phase 13 (default: count as SL unless lower-timeframe data proves otherwise).

## Security
Bearer tokens for roles sender/viewer/admin (constant-time compare, secrets via `wrangler secret`),
WS auth via viewer token query param on /api/live only, per-IP rate limit (per-isolate, first line only),
body size limits, CORS allowlist, sanitized 500s, `audit_log` table.

## Realtime
One `LiveHub` Durable Object (hibernating WebSockets, ping/pong auto-response, sequence numbers,
500-event ring buffer for `?since=<seq>` recovery, `resync_required` when the ring cannot cover the gap, dedupeKey).

## Endpoint status
Implemented: GET /api/system/health, POST /api/market/ingest, POST /api/chart/upload, POST /api/sender/heartbeat, GET /api/live (WS).
All other listed endpoints return 501 with the planned phase — no fake data.

## Deploy (you run these; the sandbox has no network)
1. npm install
2. npx wrangler d1 create noar-ai   -> put database_id in wrangler.toml
3. npx wrangler r2 bucket create noar-ai-charts
4. npx wrangler queues create noar-ai-analysis
5. npm run db:migrate:remote
6. npx wrangler secret put TOKEN_SENDER / TOKEN_VIEWER / TOKEN_ADMIN  (use 32+ random chars)
7. Set ALLOWED_ORIGINS in wrangler.toml, then npm run deploy

## Verified vs not verified
Verified: 22 unit tests (adds providers, failover, backoff, budget, feed comparison, upload validation, EA safety grep) (candle validation, dedupe, gaps, stale, discrepancy, symbol suffix, server-time
conversion, state machine, auth roles, rate limiter, ingest validation) via `npm test`.
NOT verified (no network here): TypeScript typecheck against workers-types, wrangler dev, D1 migration run,
Durable Object and queue behaviour. Run `npm run typecheck` and `wrangler dev` first and send me any errors.
Model IDs are intentionally empty until verified against the live Workers AI catalog (Phase 9).

## Update (Phase 10)
Queue consumer now runs `runAnalysis` (src/pipeline.ts). Implemented additionally: GET /api/signals, GET /api/signals/:id, GET /api/zones, GET /api/structure, POST /api/analysis/run. See docs/PHASE10_SIGNAL_GENERATOR.md.

## Update (Phase 11)
Realtime rebuilt around `HubCore` (pure, tested) with `LiveHub` as a thin Durable Object shell; typed publishing through `src/lib/broadcast.ts`; framework-free `LiveClient` for the dashboard; `GET /api/live/stats`; cron feed watchdog. Market ticks are now an ephemeral stream separate from the durable (`candle_close`, `signal`, `system`) sequence. WS auth moved to the `Sec-WebSocket-Protocol` header with an Origin allowlist. See docs/PHASE11_REALTIME.md. The "Realtime" paragraph above describes the Phase 3 design and is superseded.
