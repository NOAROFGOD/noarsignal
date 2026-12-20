# Phase 12 — Trading terminal UI

Files: `public/index.html` (single file, vanilla JS + canvas, no build step, no third-party libraries/CDN), additions in `src/index.ts`:
- `GET /api/market/candles?tf=M5|M15|H1&limit=<=1000` (viewer): real stored MT5 candles only.
- `GET /api/system/status` (viewer): feed heartbeat, last candles/tick, D1/R2/hub probes, AI 24h stats, last NO TRADE, active strategy version, read-only config (no secrets).
Removed from the "not yet" list: `/api/market/candles`, `/api/system/status`, `/api/market/overview` (the overview is composed client-side).

## Screens (nav 1-9 keys also work)
Overview (status, live price, candle details, chart, signal panel, structure, nearest zones) · Live Signals · Market Analysis (H1/M15/M5 structure, conflicts) · Supply & Demand · Signal History (search, BUY/SELL, TF, outcome, origin, date, load older, detail dialog) · Analytics · AI Learning · System Monitor · Settings.

Chart: candlesticks, wheel/pinch zoom, drag pan, arrow/+/- keys, crosshair + tooltip, supply/demand zones, HH/HL/LH/LL, BOS/CHoCH, signal markers, entry/SL/TP1-3 of the active or selected signal. Layers toggle.
Realtime: protocol `noar.v1` over `/api/live` (token in subprotocol), cursor resume, ping/pong, backoff reconnect, resync -> reload, toasts per notification preferences (stored in the browser).
States: skeletons, empty, error+retry, offline/reconnecting/unauthorized banners, confirm dialog (sign out), light/dark theme, mobile bottom nav.

## Honest limits
- **Not run in a browser or on Workers here.** The JS passes `node --check`; element ids were cross-checked; the 167 existing tests pass. `src/index.ts` was not typechecked (no `tsc`/workers-types offline). Run `npm install && npm run typecheck && wrangler dev` and report errors/visual bugs.
- AI Learning proposals/approve/reject/strategy history: **Phase 15** (shown as an explicit "not built" state, no fake rows).
- (Superseded in Phase 13: Analytics now come from `/api/analytics`, and the tracker produces `signal_update`.)
- Settings: only theme, default timeframe and notification prefs are editable (browser-local). Strategy/risk/model/provider values are shown read-only because they live in `wrangler.toml`/secrets; a viewer token must not change them.
- No cost estimate and no feed latency: neither is measured anywhere in the Worker.
- "Market open" = fresh data seen recently (no exchange calendar). Session labels are approximate UTC hours. 24h change = bid vs the H1 candle ~24h earlier.
- Structure-conflict panel is derived from the last 4 swing points per timeframe, not from the engine's MTF verdict.
- Viewer token is typed into the page and kept in sessionStorage; use HTTPS only.
