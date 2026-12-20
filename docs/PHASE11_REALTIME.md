> **v6 note:** Vision AI, position sizing and trailing-stop recommendations were removed (see STRATEGY.md). Any mention of them below is historical.

# Phase 11 — Real-time WebSocket broadcasting

Files: `src/realtime/{protocol,hub-core,client,events,notify}.ts`, `src/live-hub.ts` (Durable Object shell), `src/lib/broadcast.ts`, `src/lib/feed-watch.ts`, routes/cron in `src/index.ts`.
Tests: `hub-core` (17), `live-client` (18), `realtime-e2e` (6), `realtime-misc` (8), +1 pipeline = **167 tests total, all pass**. Still a signal generator only: nothing here opens, modifies or closes an order.

## What was wrong in the Phase 3 hub (fixed)
1. Ticks, signals and candle-close events shared one 500-event ring and one 200-key dedupe list. At one tick per second a confirmed signal fell out of both in minutes, so recovery silently lost it. Ticks are now a separate ephemeral stream.
2. `since` was only checked against the ring's first element: an empty ring, or a client holding a higher `seq` than the hub (storage wiped), got no `resync_required`.
3. No Origin check on the WebSocket (CORS does not apply to WebSockets) and the token lived in the URL (access logs).
4. Ring/dedupe were rewritten whole on every event; a failed hub call inside ingest failed the EA's request after the data was already stored.

## Three streams, kept distinct (requirement 16)
| channel | content | ordering / recovery |
|---|---|---|
| `market` | `tick` (bid/ask/spread from the MT5 EA) | ephemeral, latest-value, ordered by `mseq`; never replayed; opt-in (`?market=1` or `{"type":"subscribe","market":true}`) |
| `candle_close` | `analysis` (SIGNAL or NO TRADE + reason, once per closed M5) | durable, gap-free `seq`, replayable |
| `signal` | `signal_confirmed`, `signal_update` (state changes) | durable, same `seq` |
| `system` | `feed_status`, `ai_status` | durable, same `seq` |

Durable channels are always delivered (they are low volume: a handful per 5 minutes), so a client's `seq` check can never be fooled by channel filtering.

## Wire protocol v1 (`src/realtime/protocol.ts`)
Server -> client JSON, discriminated by `kind`: `hello`, `event`, `resync_required`, `subscribed`, `error`. Plus the text frame `pong` (answer to the text frame `ping`, handled by the runtime without waking the hub).
Client -> server: `ping`, and `{"type":"subscribe","market":bool}`. Anything else is counted; five strikes close the socket (1008). Clients can never publish.
Connect: `wss://host/api/live[?since=<seq>&instance=<id>&market=1]` with subprotocol `noar.v1, bearer.<viewer-token>` (preferred; keeps the secret out of URLs). `?token=` stays as a fallback. Subprotocol tokens must be HTTP-token-safe: use hex or base64url secrets (`openssl rand -hex 32`).
`hello` carries `instance` (changes if the hub's storage is ever lost), head `seq`, the advised `pingMs`/`idleMs`, `replayed` count and, if subscribed, the latest tick.

## Guarantees (each has a test)
- **Persist, then send.** An event is written to the ring (atomically with the new `seq` and dedupe list) before any client sees it. A storage failure sends nothing and does not advance `seq`; the retry reuses the number.
- **Gap-free, ordered.** Publishes and handshakes run through one queue. A new socket gets `hello`, then the missed events in order, then live events; it never gets a live event before its hello and never the same event twice.
- **No duplicates.** Hub drops repeated `dedupeKey` (survives hibernation/eviction; ticks do not touch it). Ticks with an older-or-equal `orderKey` (the EA's `sentAt`) are dropped. The client also drops `seq <= cursor`.
- **Honest recovery.** The hub verifies the replay is contiguous; otherwise `resync_required` with a reason (`instance_changed`, `ahead`, `too_far` >200 events, `incomplete`, `invalid_cursor`). The client then moves its cursor to the head and tells the app to reload REST state. A hole in a live stream is never delivered: the client reconnects from its last good `seq`.
- **Heartbeat.** Client pings every `pingMs` (25 s) and drops the socket if nothing arrives within 10 s; the hub's sweep alarm (60 s) closes sockets silent for 90 s or stuck before their handshake. Any server traffic counts as liveness.
- **Auto-reconnect.** Equal-jitter exponential backoff (500 ms -> 30 s), reset only after a connection stayed up 5 s, so a flapping server is not hammered. `notifyOnline(false)` stops retries while offline and reconnects at once when back.
- **Bounds.** 200 clients (503 beyond), 1 KB client messages, 64 KB events.

## Client contract (`LiveClient`, used by Phase 12)
1. `start()` first, load REST state **after** the first `ready` (connect-then-load leaves no gap).
2. On `resync`, reload REST (signals/zones/structure). 3. Persist `getCursor()` (sessionStorage) and pass it back as `cursor` to survive reloads.
4. Browsers hide the HTTP status of a rejected handshake, so a bad token looks like a network error. Pass `probeAuth` (a cheap authenticated REST call) and the client stops retrying with status `unauthorized` after three handshake failures.
5. Call `notifyOnline()` from `online/offline` events and `reconnectNow()` on tab visibility.
Statuses for the UI: `connecting | open | reconnecting | offline | unauthorized | stopped`.

## Signal status updates and notifications
`publishSignalUpdate()` (`src/lib/broadcast.ts`) is the one door for ACTIVE / TP1..3 / SL / INVALIDATED / EXPIRED changes: it refuses transitions the state machine forbids and dedupes per (signal, new state). **Nothing calls it yet**: deciding when price has reached entry/TP/SL is the Phase 13 tracker. `notificationFor()` maps every event in requirement 25 (new signal, entry, TP1-3, SL, invalidated, feed disconnected, AI failure) to a toast; preferences are per kind.
Producers added now: `system/ai_status` from the pipeline (vision `UNAVAILABLE` or thrown; the signal itself is unaffected), and `system/feed_status` from a per-minute cron watchdog (`src/lib/feed-watch.ts`): the EA heartbeats every 30 s even when the terminal is offline or the market is closed, so no heartbeat for `FEED_MAX_AGE_SECONDS` (100) means DISCONNECTED; `terminalConnected=false` means TERMINAL_DOWN. Transitions only, silent on first OK. `provider_health` is pruned to 7 days (it grows every 30 s).

## API / config
`GET /api/live` (WS, viewer/admin token, Origin must be in `ALLOWED_ORIGINS`) · `GET /api/live/stats` (viewer: seq, instance, clients, market subscribers) · vars `WS_MAX_CLIENTS`, `WS_PING_SECONDS`, `WS_IDLE_SECONDS`, `FEED_MAX_AGE_SECONDS`, cron `* * * * *`.
**You must set `ALLOWED_ORIGINS` to your real dashboard origin(s)**: the placeholder in `wrangler.toml` will make every browser handshake fail with 403.

## Not verified (be aware)
- `src/live-hub.ts` and `src/index.ts` import `cloudflare:workers` / workers-types and were **not run or typechecked** here. The rules they delegate to were typechecked with `tsc` against stub ambient types (an approximation of workers-types) and tested in Node. Run `npm install && npm run typecheck && wrangler dev` and send me any errors.
- Not exercised on real Durable Objects: hibernation wake-ups, `serializeAttachment`, `getWebSocketAutoResponseTimestamp` as the activity source, `storage.list({ startAfter })`, the sweep alarm, subprotocol echo in the 101, the cron trigger. The e2e tests replace the network, storage and clock with doubles.
- Single global hub = one DO; fine for hundreds of dashboards, not a design for tens of thousands.
- `signal_update` has no producer until Phase 13; the dashboard UI that consumes all of this is Phase 12.
- Ticks reach the hub only when the EA sends data (its configured interval is the throttle); the hub does not coalesce.
