import { DurableObject } from 'cloudflare:workers';
import { HubCore, DEFAULT_HUB_CONFIG } from './realtime/hub-core.ts';
import type { HubSocket, HubStorage, SocketMeta, HubConfig } from './realtime/hub-core.ts';
import { PROTOCOL, parseCursor } from './realtime/protocol.ts';
import type { PublishInput } from './realtime/protocol.ts';
import type { Env } from './types.ts';

/**
 * LiveHub: the single global Durable Object that owns every dashboard WebSocket.
 * All rules live in HubCore (unit-tested in Node); this class only adapts Cloudflare's runtime to it:
 * hibernating sockets (per-socket state in the attachment), the free `ping`->`pong` auto-response, and a sweep alarm.
 * Routes: only the Worker can reach /broadcast and /stats (they are never forwarded from /api/*).
 */
const SWEEP_MS = 60_000;
const num = (v: string | undefined, d: number, min: number) => { const n = Number(v); return Number.isFinite(n) && n >= min ? n : d; };
const FRESH: SocketMeta = { connectedAt: 0, lastMsgAt: 0, ready: false, market: false, errors: 0 };

export class LiveHub extends DurableObject<Env> {
  private core: HubCore;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const cfg: Partial<HubConfig> = {
      maxClients: num(env.WS_MAX_CLIENTS, DEFAULT_HUB_CONFIG.maxClients, 1),
      idleMs: num(env.WS_IDLE_SECONDS, DEFAULT_HUB_CONFIG.idleMs / 1000, 30) * 1000,
      pingMs: num(env.WS_PING_SECONDS, DEFAULT_HUB_CONFIG.pingMs / 1000, 5) * 1000,
    };
    const storage: HubStorage = {
      get: (k) => ctx.storage.get(k), put: (e) => ctx.storage.put(e), delete: (k) => ctx.storage.delete(k),
      list: (o) => ctx.storage.list(o),
    };
    this.core = new HubCore(storage, () => ctx.getWebSockets().map((ws) => this.adapt(ws)), { cfg });
    ctx.blockConcurrencyWhile(() => this.core.ready());
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  private adapt(ws: WebSocket): HubSocket {
    const ctx = this.ctx;
    const meta = (): SocketMeta => (ws.deserializeAttachment() as SocketMeta | null) ?? FRESH;
    return {
      send: (d) => ws.send(d),
      close: (c, r) => { try { ws.close(c, r); } catch { /* already closed */ } },
      getMeta: meta, setMeta: (m) => ws.serializeAttachment(m),
      lastActivity: () => { const m = meta(); return Math.max(m.connectedAt, m.lastMsgAt, ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0); },
    };
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname === '/broadcast' && req.method === 'POST') {
      let body: PublishInput; try { body = (await req.json()) as PublishInput; } catch { return Response.json({ ok: false, error: 'invalid JSON' }, { status: 400 }); }
      const r = await this.core.publish(body);
      return Response.json(r, { status: r.ok ? 200 : 422 });
    }
    if (url.pathname === '/stats') { await this.core.ready(); return Response.json(this.core.stats()); }

    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected websocket', { status: 426 });
    if (!this.core.canAccept()) return new Response('hub full', { status: 503, headers: { 'retry-after': '10' } });

    const cur = parseCursor(url);
    const pair = new WebSocketPair(); const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ connectedAt: Date.now(), lastMsgAt: 0, ready: false, market: cur.market, errors: 0 } satisfies SocketMeta);
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + SWEEP_MS);
    try { await this.core.connect(this.adapt(server), cur); }
    catch (e) { console.error('hub handshake failed', e); try { server.close(1011, 'init failed'); } catch { /* gone */ } }

    const offered = (req.headers.get('sec-websocket-protocol') ?? '').split(',').map((s) => s.trim());
    return new Response(null, { status: 101, webSocket: client, headers: offered.includes(PROTOCOL) ? { 'sec-websocket-protocol': PROTOCOL } : {} });
  }

  async alarm(): Promise<void> {
    this.core.sweep();
    if (this.ctx.getWebSockets().length > 0) await this.ctx.storage.setAlarm(Date.now() + SWEEP_MS);
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void { this.core.onMessage(this.adapt(ws), message); }
  webSocketClose(ws: WebSocket, code: number): void {
    const ok = code >= 1000 && code <= 4999 && ![1005, 1006, 1015].includes(code);
    try { ws.close(ok ? code : 1000, 'closing'); } catch { /* already closed */ }
  }
  webSocketError(ws: WebSocket, err: unknown): void { console.error('ws error', err); try { ws.close(1011, 'error'); } catch { /* gone */ } }
}
