import type { DurableChannel, DurableEvent, HelloMsg, MarketEvent, PublishInput, ResyncReason, Cursor } from './protocol.ts';
import { DURABLE_CHANNELS, PROTOCOL_VERSION } from './protocol.ts';

/**
 * HubCore: all realtime rules, with storage / sockets / clock injected. The Durable Object (src/live-hub.ts) is a thin shell.
 *
 * Guarantees (each covered by tests/hub-core.test.ts):
 *  - durable events get a gap-free `seq`, persisted BEFORE anything is sent (a crash never shows clients an event that is not in the ring);
 *  - publishes and handshakes are serialised, so a new socket's hello+replay is atomic with respect to publishes:
 *    it sees every event exactly once and in order, and never receives a live event before its hello;
 *  - market ticks never consume `seq`, never enter the ring and never evict signal events or dedupe keys;
 *  - a cursor the ring cannot honour is answered with `resync_required` (never a silent gap);
 *  - dead / idle / never-finished sockets are swept.
 */
export interface HubStorage {
  get<T>(key: string): Promise<T | undefined>;
  put(entries: Record<string, unknown>): Promise<void>;
  delete(keys: string[]): Promise<unknown>;
  list<T>(opts: { prefix: string; startAfter?: string; limit?: number }): Promise<Map<string, T>>;
}
export interface SocketMeta { connectedAt: number; lastMsgAt: number; ready: boolean; market: boolean; errors: number }
export interface HubSocket {
  send(data: string): void; close(code: number, reason: string): void;
  getMeta(): SocketMeta; setMeta(m: SocketMeta): void;
  /** ms epoch of the last sign of life (handshake, client message, or runtime auto-response to `ping`). */
  lastActivity(): number;
}
export interface HubConfig {
  ring: number; replayMax: number; dedupeMax: number; maxClients: number;
  pingMs: number; idleMs: number; handshakeMs: number; maxMessageBytes: number; maxEventBytes: number;
}
export const DEFAULT_HUB_CONFIG: HubConfig = {
  ring: 500, replayMax: 200, dedupeMax: 1000, maxClients: 200,
  pingMs: 25_000, idleMs: 90_000, handshakeMs: 15_000, maxMessageBytes: 1024, maxEventBytes: 64 * 1024,
};

export type PublishResult =
  | { ok: true; duplicate: boolean; delivered: number; seq?: number; mseq?: number }
  | { ok: false; error: string };

const ekey = (seq: number) => `e:${String(seq).padStart(12, '0')}`;
const TYPE_RE = /^[a-z][a-z0-9_]{0,63}$/;

export function validatePublish(p: PublishInput, cfg: HubConfig): string | null {
  if (!p || typeof p !== 'object') return 'body must be an object';
  if (p.channel !== 'market' && !(DURABLE_CHANNELS as readonly string[]).includes(p.channel)) return 'unknown channel';
  if (typeof p.type !== 'string' || !TYPE_RE.test(p.type)) return 'invalid type';
  if (p.data === undefined) return 'data required';
  if (p.dedupeKey !== undefined && (typeof p.dedupeKey !== 'string' || p.dedupeKey.length < 1 || p.dedupeKey.length > 200)) return 'invalid dedupeKey';
  if (p.orderKey !== undefined && !Number.isFinite(p.orderKey)) return 'invalid orderKey';
  let size = 0; try { size = JSON.stringify(p.data).length; } catch { return 'data not serialisable'; }
  if (size > cfg.maxEventBytes) return 'event too large';
  return null;
}

const symbolOf = (d: unknown): string => (d && typeof d === 'object' && typeof (d as { symbol?: unknown }).symbol === 'string' ? (d as { symbol: string }).symbol : '');

export class HubCore {
  private storage: HubStorage; private sockets: () => HubSocket[]; private now: () => number; private newId: () => string; readonly cfg: HubConfig;
  private instance = ''; private seq = 0; private mseq = 0;
  private dedupe: string[] = []; private dedupeSet = new Set<string>();
  private marketOrder = new Map<string, number>(); private latestMarket: MarketEvent | null = null;
  private latestBySymbol = new Map<string, MarketEvent>();   // one latest tick per symbol, so a new client sees every symbol at once
  private chain: Promise<unknown> = Promise.resolve(); private loading: Promise<void> | null = null;

  constructor(storage: HubStorage, sockets: () => HubSocket[], opts: { now?: () => number; newId?: () => string; cfg?: Partial<HubConfig> } = {}) {
    this.storage = storage; this.sockets = sockets;
    this.now = opts.now ?? (() => Date.now()); this.newId = opts.newId ?? (() => crypto.randomUUID());
    this.cfg = { ...DEFAULT_HUB_CONFIG, ...(opts.cfg ?? {}) };
  }

  /** Load persisted state once. A fresh storage gets a fresh `instance` id: clients holding an old cursor are told to resync. */
  ready(): Promise<void> {
    if (!this.loading) this.loading = (async () => {
      const meta = await this.storage.get<{ instance: string; seq: number }>('meta');
      if (meta && typeof meta.instance === 'string' && Number.isInteger(meta.seq)) { this.instance = meta.instance; this.seq = meta.seq; }
      else { this.instance = this.newId(); this.seq = 0; await this.storage.put({ meta: { instance: this.instance, seq: 0 } }); }
      this.dedupe = (await this.storage.get<string[]>('dedupe')) ?? []; this.dedupeSet = new Set(this.dedupe);
    })().catch((e) => { this.loading = null; throw e; });   // a failed load can be retried on the next call
    return this.loading;
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.chain.then(fn); this.chain = p.catch(() => undefined); return p;
  }

  private fanout(msg: string, want: (m: SocketMeta) => boolean): number {
    let delivered = 0;
    for (const s of this.sockets()) {
      let meta: SocketMeta; try { meta = s.getMeta(); } catch { continue; }
      if (!meta.ready || !want(meta)) continue;
      try { s.send(msg); delivered++; } catch { try { s.close(1011, 'send failed'); } catch { /* already gone */ } }
    }
    return delivered;
  }

  publish(input: PublishInput): Promise<PublishResult> {
    const bad = validatePublish(input, this.cfg);
    if (bad) return Promise.resolve({ ok: false, error: bad });
    return this.enqueue(async (): Promise<PublishResult> => {
      await this.ready(); const ts = Math.floor(this.now() / 1000);

      if (input.channel === 'market') {
        if (input.orderKey !== undefined) {
          const okey = `${input.type}:${symbolOf(input.data)}`;   // ordering is per symbol: one market's ticks must not shadow another's
          const last = this.marketOrder.get(okey);
          if (last !== undefined && input.orderKey <= last) return { ok: true, duplicate: true, delivered: 0 };
          this.marketOrder.set(okey, input.orderKey);
        }
        const mseq = Math.max(this.mseq + 1, this.now()); this.mseq = mseq;   // wall-clock based so it stays monotonic across hibernation
        const ev: MarketEvent = { kind: 'event', channel: 'market', type: input.type, seq: null, mseq, ts, data: input.data };
        this.latestMarket = ev; this.latestBySymbol.set(`${input.type}:${symbolOf(input.data)}`, ev);
        return { ok: true, duplicate: false, mseq, delivered: this.fanout(JSON.stringify(ev), (m) => m.market) };
      }

      if (input.dedupeKey && this.dedupeSet.has(input.dedupeKey)) return { ok: true, duplicate: true, delivered: 0 };
      const seq = this.seq + 1;
      const ev: DurableEvent = { kind: 'event', channel: input.channel as DurableChannel, type: input.type, seq, ts, data: input.data };
      let dedupe = this.dedupe;
      if (input.dedupeKey) dedupe = [...this.dedupe, input.dedupeKey].slice(-this.cfg.dedupeMax);
      await this.storage.put({ meta: { instance: this.instance, seq }, [ekey(seq)]: ev, dedupe });   // persist first, atomically
      this.seq = seq; this.dedupe = dedupe; this.dedupeSet = new Set(dedupe);
      if (seq > this.cfg.ring) { try { await this.storage.delete([ekey(seq - this.cfg.ring)]); } catch { /* best effort: replay verifies contiguity anyway */ } }
      return { ok: true, duplicate: false, seq, delivered: this.fanout(JSON.stringify(ev), () => true) };
    });
  }

  canAccept(): boolean { return this.sockets().length < this.cfg.maxClients; }

  /** Handshake for a freshly accepted socket (meta.ready=false): hello, then replay or resync, then mark ready. Atomic w.r.t. publishes. */
  connect(socket: HubSocket, cur: Cursor): Promise<void> {
    return this.enqueue(async () => {
      await this.ready();
      let resync: ResyncReason | null = null; let replay: DurableEvent[] = [];
      if (cur.invalid) resync = 'invalid_cursor';
      else if (cur.since !== null) {
        const since = cur.since;
        if (cur.instance !== this.instance) resync = 'instance_changed';
        else if (since > this.seq) resync = 'ahead';
        else if (since < this.seq) {
          const need = this.seq - since;
          if (need > this.cfg.replayMax) resync = 'too_far';
          else {
            const got = [...(await this.storage.list<DurableEvent>({ prefix: 'e:', startAfter: ekey(since), limit: need + 1 })).values()];
            if (got.length !== need || got.some((e, i) => e.seq !== since + 1 + i)) resync = 'incomplete';
            else replay = got;
          }
        }
      }
      const meta = socket.getMeta();
      const hello: HelloMsg = { kind: 'hello', v: PROTOCOL_VERSION, instance: this.instance, seq: this.seq, serverTime: Math.floor(this.now() / 1000),
        market: meta.market, replayed: replay.length, pingMs: this.cfg.pingMs, idleMs: this.cfg.idleMs, latestMarket: meta.market ? this.latestMarket : null,
        latestMarkets: meta.market ? [...this.latestBySymbol.values()].sort((a, b) => a.mseq - b.mseq) : [] };   // ascending mseq: the client drops anything not newer than the last one it saw
      try {
        socket.send(JSON.stringify(hello));
        if (resync) socket.send(JSON.stringify({ kind: 'resync_required', reason: resync, instance: this.instance, seq: this.seq }));
        else for (const e of replay) socket.send(JSON.stringify(e));
        socket.setMeta({ ...socket.getMeta(), ready: true });
      } catch { try { socket.close(1011, 'handshake failed'); } catch { /* gone */ } }
    });
  }

  /** Client -> hub messages. Clients are receive-only except `subscribe` (market on/off). Everything else is counted and eventually refused. */
  onMessage(socket: HubSocket, raw: string | ArrayBuffer): void {
    const meta = socket.getMeta(); meta.lastMsgAt = this.now();
    const size = typeof raw === 'string' ? raw.length : raw.byteLength;
    if (size > this.cfg.maxMessageBytes) { socket.close(1009, 'message too big'); return; }
    const reject = (code: string, message: string) => {
      meta.errors += 1; socket.setMeta(meta);
      try { socket.send(JSON.stringify({ kind: 'error', code, message })); } catch { /* gone */ }
      if (meta.errors >= 5) socket.close(1008, 'too many invalid messages');
    };
    if (typeof raw !== 'string') return reject('binary_not_supported', 'text frames only');
    let m: unknown; try { m = JSON.parse(raw); } catch { return reject('invalid_json', 'message is not JSON'); }
    const o = m as { type?: unknown; market?: unknown };
    if (o && o.type === 'subscribe' && typeof o.market === 'boolean') {
      meta.market = o.market; socket.setMeta(meta);
      try { socket.send(JSON.stringify({ kind: 'subscribed', market: o.market })); } catch { /* gone */ }
      return;
    }
    reject('unknown_message', 'expected {"type":"subscribe","market":boolean}');
  }

  /** Close sockets that never finished the handshake or went quiet. Clients must `ping` more often than idleMs (the hello tells them). */
  sweep(): { closed: number; remaining: number } {
    const t = this.now(); let closed = 0; let remaining = 0;
    for (const s of this.sockets()) {
      let meta: SocketMeta; try { meta = s.getMeta(); } catch { continue; }
      if (!meta.ready && t - meta.connectedAt > this.cfg.handshakeMs) { s.close(1011, 'handshake timeout'); closed++; }
      else if (t - s.lastActivity() > this.cfg.idleMs) { s.close(4408, 'idle timeout'); closed++; }
      else remaining++;
    }
    return { closed, remaining };
  }

  stats() {
    let ready = 0; let market = 0; const all = this.sockets();
    for (const s of all) { try { const m = s.getMeta(); if (m.ready) { ready++; if (m.market) market++; } } catch { /* ignore */ } }
    return { instance: this.instance, seq: this.seq, oldestSeq: this.seq === 0 ? null : Math.max(1, this.seq - this.cfg.ring + 1),
      clients: all.length, ready, marketSubscribers: market, ring: this.cfg.ring };
  }
}
