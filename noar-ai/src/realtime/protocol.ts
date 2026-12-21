/**
 * NOAR AI live protocol (v1). Shared by the Durable Object (server) and the browser client.
 * Pure types + small pure helpers: no Cloudflare or DOM imports, so it runs under Node tests.
 *
 * Two kinds of stream, deliberately separate (requirement: market updates, candle-close analysis and
 * confirmed signals must be distinguishable):
 *  - DURABLE channels (`candle_close`, `signal`, `system`): one gap-free sequence `seq`, persisted in a
 *    ring so a reconnecting client resumes with ?since=<seq> and receives exactly what it missed, in order.
 *  - EPHEMERAL channel (`market`): latest-value ticks ordered by `mseq`; never replayed, never counted in `seq`.
 */
export const PROTOCOL = 'noar.v1';
export const PROTOCOL_VERSION = 1;

export const DURABLE_CHANNELS = ['candle_close', 'signal', 'system'] as const;
export type DurableChannel = (typeof DURABLE_CHANNELS)[number];
export type Channel = DurableChannel | 'market';

/** What the Worker/pipeline hands to the hub (internal; unchanged contract since Phase 3). */
export interface PublishInput {
  channel: Channel; type: string; data: unknown;
  /** Durable channels: an event with an already-seen key is dropped (retries cannot double-publish). */
  dedupeKey?: string;
  /** Market channel: events with orderKey <= the last accepted one (per type) are dropped (out-of-order / retried ticks). */
  orderKey?: number;
}

export interface DurableEvent { kind: 'event'; channel: DurableChannel; type: string; seq: number; ts: number; data: unknown }
export interface MarketEvent { kind: 'event'; channel: 'market'; type: string; seq: null; mseq: number; ts: number; data: unknown }
export type WireEvent = DurableEvent | MarketEvent;

export type ResyncReason = 'instance_changed' | 'ahead' | 'too_far' | 'incomplete' | 'invalid_cursor';

export interface HelloMsg {
  kind: 'hello'; v: number; instance: string; seq: number; serverTime: number;
  market: boolean; replayed: number; pingMs: number; idleMs: number; latestMarket: MarketEvent | null; latestMarkets?: MarketEvent[];
}
export interface ResyncMsg { kind: 'resync_required'; reason: ResyncReason; instance: string; seq: number }
export interface SubscribedMsg { kind: 'subscribed'; market: boolean }
export interface ErrorMsg { kind: 'error'; code: string; message: string }
export type ServerMsg = HelloMsg | WireEvent | ResyncMsg | SubscribedMsg | ErrorMsg;

/** The only message a client may send besides the text frame `ping` (answered `pong` by the runtime without waking the hub). */
export interface SubscribeMsg { type: 'subscribe'; market: boolean }

export interface Cursor { since: number | null; instance: string | null; market: boolean; invalid: boolean }

/** Parse the reconnect cursor from the WS URL. Anything malformed is flagged, never trusted. */
export function parseCursor(url: URL): Cursor {
  const q = url.searchParams; const sinceRaw = q.get('since'); const inst = q.get('instance');
  let invalid = false; let since: number | null = null;
  if (sinceRaw !== null) { if (/^\d{1,15}$/.test(sinceRaw)) since = Number(sinceRaw); else invalid = true; }
  let instance: string | null = null;
  if (inst !== null) { if (/^[A-Za-z0-9-]{8,64}$/.test(inst)) instance = inst; else invalid = true; }
  return { since: invalid ? null : since, instance, market: q.get('market') === '1', invalid };
}

export interface LiveToken { token: string | null; via: 'subprotocol' | 'query' | null; echoProtocol: string | null }

/**
 * WebSocket auth. Browsers cannot set an Authorization header, so the preferred carrier is the
 * Sec-WebSocket-Protocol header (`noar.v1, bearer.<token>`), which keeps the secret out of URLs and access logs.
 * The `?token=` query parameter remains as a fallback for tools that cannot set subprotocols.
 * Subprotocol tokens must be valid HTTP token characters: use hex / base64url secrets.
 */
export function extractLiveToken(protocolHeader: string | null, url: URL): LiveToken {
  if (protocolHeader) {
    const offered = protocolHeader.split(',').map((s) => s.trim()).filter(Boolean);
    const b = offered.find((s) => s.startsWith('bearer.'));
    if (b && offered.includes(PROTOCOL)) { const t = b.slice(7); if (t.length >= 16 && t.length <= 512) return { token: t, via: 'subprotocol', echoProtocol: PROTOCOL }; }
  }
  const q = url.searchParams.get('token');
  const echo = protocolHeader && protocolHeader.split(',').map((s) => s.trim()).includes(PROTOCOL) ? PROTOCOL : null;
  if (q && q.length >= 16 && q.length <= 512) return { token: q, via: 'query', echoProtocol: echo };
  return { token: null, via: null, echoProtocol: echo };
}

/** Browsers always send Origin on a WebSocket handshake and CORS does not apply to WebSockets, so the allowlist is enforced here.
 *  Non-browser clients send no Origin and are gated by the token alone. */
export function originAllowed(origin: string | null, allowedCsv: string): boolean {
  if (!origin) return true;
  return allowedCsv.split(',').map((s) => s.trim()).filter(Boolean).includes(origin);
}
