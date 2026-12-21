import type { HelloMsg, MarketEvent, ResyncMsg, ServerMsg, WireEvent, ResyncReason } from './protocol.ts';
import { PROTOCOL } from './protocol.ts';

/**
 * LiveClient: framework-free WebSocket client for the dashboard (Phase 12 consumes it).
 * No DOM access: the socket factory, timers and randomness are injectable, so every behaviour below is tested in Node.
 *
 * Contract for the app:
 *  1. Call start(), and fetch the REST snapshot AFTER the first 'ready' (connect first, then load: no gap between them).
 *  2. On 'resync', reload REST state (signals, zones...). The client has already moved its cursor to the hub's head.
 *  3. 'event' delivers durable events exactly once and in order; market ticks are latest-value (older ones are dropped).
 *  4. Persist getCursor() (e.g. sessionStorage) and pass it back as `cursor` to survive a page reload without a full resync.
 *  5. Browsers hide the HTTP status of a failed handshake. To tell "bad token" from "network down", pass probeAuth.
 */
export interface SocketLike {
  send(data: string): void; close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null; onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number; reason?: string }) => void) | null; onerror: ((ev: unknown) => void) | null;
}
export interface Scheduler { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void; now(): number }
export type LiveStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'offline' | 'unauthorized' | 'stopped';
export interface LiveCursor { seq: number; instance: string }

export interface LiveClientOptions {
  /** wss://host/api/live (no query string). */
  url: string;
  getToken: () => string | Promise<string>;
  createSocket?: (url: string, protocols: string[]) => SocketLike;
  scheduler?: Scheduler; random?: () => number;
  /** Receive market ticks (default false: they are high-frequency; use setMarket() to toggle live). */
  market?: boolean; cursor?: LiveCursor | null;
  /** Send the token as ?token= instead of the Sec-WebSocket-Protocol header (only for runtimes that cannot set subprotocols). */
  tokenInQuery?: boolean;
  backoff?: { baseMs: number; maxMs: number; stableMs: number };
  helloTimeoutMs?: number; pongTimeoutMs?: number;
  probeAuth?: () => Promise<'ok' | 'unauthorized' | 'unknown'>; probeAfterFailures?: number;
}

type Listeners = {
  status: (s: LiveStatus) => void;
  event: (e: WireEvent) => void;
  ready: (i: { firstSync: boolean; replayed: number; instance: string }) => void;
  resync: (i: { reason: ResyncReason }) => void;
  gap: (i: { expected: number; got: number }) => void;
  error: (i: { code: string; message: string }) => void;
};
type EventName = keyof Listeners;

export class LiveClient {
  private o: Required<Pick<LiveClientOptions, 'url' | 'getToken'>> & LiveClientOptions;
  private sched: Scheduler; private rnd: () => number;
  private listeners: { [K in EventName]: Array<Listeners[K]> } = { status: [], event: [], ready: [], resync: [], gap: [], error: [] };
  private status: LiveStatus = 'idle';
  private sock: SocketLike | null = null; private gen = 0;
  private cursor: LiveCursor | null; private lastMseq = 0; private wantMarket: boolean;
  private attempts = 0; private failedWithoutHello = 0; private everOpened = false;
  private stopped = true; private offline = false; private probing = false;
  private connectedAt: number | null = null; private lastRx = 0; private pingMs = 25_000;
  private retryTimer: unknown = null; private helloTimer: unknown = null; private hbTimer: unknown = null; private pongTimer: unknown = null;
  readonly stats = { duplicates: 0, gaps: 0, reconnects: 0, droppedMarket: 0 };

  constructor(opts: LiveClientOptions) {
    this.o = opts;
    this.sched = opts.scheduler ?? { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>), now: () => Date.now() };
    this.rnd = opts.random ?? Math.random; this.cursor = opts.cursor ?? null; this.wantMarket = opts.market === true;
  }

  on<K extends EventName>(name: K, fn: Listeners[K]): () => void {
    (this.listeners[name] as Array<Listeners[K]>).push(fn);
    return () => { const a = this.listeners[name] as Array<Listeners[K]>; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); };
  }
  private emit<K extends EventName>(name: K, ...args: Parameters<Listeners[K]>): void {
    for (const fn of [...(this.listeners[name] as Array<(...a: Parameters<Listeners[K]>) => void>)]) { try { fn(...args); } catch (e) { console.error('live listener threw', e); } }
  }
  private setStatus(s: LiveStatus) { if (this.status !== s) { this.status = s; this.emit('status', s); } }

  getStatus(): LiveStatus { return this.status; }
  getCursor(): LiveCursor | null { return this.cursor ? { ...this.cursor } : null; }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false; this.attempts = 0; this.failedWithoutHello = 0;
    if (this.offline) { this.setStatus('offline'); return; }
    void this.open();
  }
  stop(): void {
    this.stopped = true; this.gen++; this.clearTimers(); this.detach(1000, 'client stop'); this.setStatus('stopped');
  }
  /** Call from window 'online' / 'offline' events. Going offline closes the socket at once and waits instead of retrying blindly. */
  notifyOnline(online: boolean): void {
    this.offline = !online;
    if (this.stopped) return;
    if (!online) { this.gen++; this.clearTimers(); this.detach(1000, 'offline'); this.setStatus('offline'); }
    else if (this.status === 'offline') { this.attempts = 0; void this.open(); }
  }
  /** Call when the tab becomes visible again: skips any pending backoff, and replaces a socket that may have been frozen. */
  reconnectNow(): void {
    if (this.stopped || this.offline || this.status === 'unauthorized') return;
    this.gen++; this.clearTimers(); this.detach(4003, 'reconnect'); this.attempts = 0; void this.open();
  }
  setMarket(on: boolean): void {
    this.wantMarket = on;
    if (this.sock && this.connectedAt !== null) { try { this.sock.send(JSON.stringify({ type: 'subscribe', market: on })); } catch { /* close handler will reconnect */ } }
  }

  // ---- connection lifecycle ----
  private clearTimers() {
    for (const k of ['retryTimer', 'helloTimer', 'hbTimer', 'pongTimer'] as const) { if (this[k] !== null) { this.sched.clearTimeout(this[k]); this[k] = null; } }
  }
  /** Close and forget the current socket without triggering the reconnect path. */
  private detach(code: number, reason: string) {
    const s = this.sock; this.sock = null; this.connectedAt = null;
    if (s) { s.onopen = s.onmessage = s.onclose = s.onerror = null; try { s.close(code, reason); } catch { /* already closed */ } }
  }
  private buildUrl(token: string): { url: string; protocols: string[] } {
    const q = new URLSearchParams();
    if (this.cursor) { q.set('since', String(this.cursor.seq)); q.set('instance', this.cursor.instance); }
    if (this.wantMarket) q.set('market', '1');
    if (this.o.tokenInQuery) q.set('token', token);
    const qs = q.toString();
    return { url: this.o.url + (qs ? '?' + qs : ''), protocols: this.o.tokenInQuery ? [PROTOCOL] : [PROTOCOL, 'bearer.' + token] };
  }
  private async open(): Promise<void> {
    if (this.stopped || this.offline) return;
    const gen = ++this.gen; this.setStatus(this.everOpened || this.attempts > 0 ? 'reconnecting' : 'connecting');
    let token: string;
    try { token = await this.o.getToken(); } catch { if (gen === this.gen) this.afterClose(false, 0); return; }
    if (gen !== this.gen || this.stopped) return;
    const { url, protocols } = this.buildUrl(token);
    const factory = this.o.createSocket ?? ((u, p) => new (globalThis as unknown as { WebSocket: new (u: string, p: string[]) => SocketLike }).WebSocket(u, p));
    let sock: SocketLike;
    try { sock = factory(url, protocols); } catch { this.afterClose(false, 0); return; }
    this.sock = sock; this.connectedAt = null; this.lastRx = this.sched.now();
    this.helloTimer = this.sched.setTimeout(() => this.fail(sock, 4000, 'hello timeout'), this.o.helloTimeoutMs ?? 10_000);
    sock.onopen = () => { this.lastRx = this.sched.now(); };
    sock.onmessage = (ev) => { if (this.sock === sock) this.onData(sock, ev.data); };
    sock.onclose = () => { if (this.sock === sock) { const lived = this.livedMs(); const had = this.connectedAt !== null; this.sock = null; this.afterClose(had, lived); } };
    sock.onerror = () => { /* a close event always follows */ };
  }
  /** Tear down a misbehaving socket and take the normal reconnect path. */
  private fail(sock: SocketLike, code: number, reason: string) {
    if (this.sock !== sock) return;
    const hadHello = this.connectedAt !== null; const lived = this.livedMs(); this.detach(code, reason); this.afterClose(hadHello, lived);
  }
  private livedMs(): number { return this.connectedAt !== null ? this.sched.now() - this.connectedAt : 0; }
  private afterClose(wasConnected: boolean, lived: number) {
    this.connectedAt = null; this.clearTimers();
    if (this.stopped) return;
    this.stats.reconnects++;
    if (wasConnected) { this.failedWithoutHello = 0; this.attempts = lived >= (this.o.backoff?.stableMs ?? 5000) ? 1 : this.attempts + 1; }
    else { this.failedWithoutHello++; this.attempts++; }
    if (this.offline) { this.setStatus('offline'); return; }
    this.setStatus('reconnecting');
    const probeAfter = this.o.probeAfterFailures ?? 3;
    if (this.o.probeAuth && !this.probing && this.failedWithoutHello >= probeAfter) { void this.probe(); return; }
    this.scheduleRetry();
  }
  private async probe(): Promise<void> {
    this.probing = true; let r: 'ok' | 'unauthorized' | 'unknown' = 'unknown';
    try { r = await this.o.probeAuth!(); } catch { r = 'unknown'; }
    this.probing = false;
    if (this.stopped) return;
    if (r === 'unauthorized') { this.setStatus('unauthorized'); return; }
    this.failedWithoutHello = 0; this.scheduleRetry();
  }
  private scheduleRetry() {
    const b = this.o.backoff ?? { baseMs: 500, maxMs: 30_000, stableMs: 5000 };
    const ceil = Math.min(b.maxMs, b.baseMs * 2 ** Math.max(0, this.attempts - 1));
    const delay = Math.round(ceil / 2 + this.rnd() * (ceil / 2));          // "equal jitter": never zero, never a thundering herd
    this.retryTimer = this.sched.setTimeout(() => { this.retryTimer = null; void this.open(); }, delay);
  }

  // ---- heartbeat ----
  private armHeartbeat() {
    if (this.hbTimer !== null) this.sched.clearTimeout(this.hbTimer);
    this.hbTimer = this.sched.setTimeout(() => {
      const sock = this.sock; if (!sock || this.connectedAt === null) return;
      const sentAt = this.sched.now();
      try { sock.send('ping'); } catch { this.fail(sock, 4002, 'send failed'); return; }
      if (this.pongTimer !== null) this.sched.clearTimeout(this.pongTimer);
      this.pongTimer = this.sched.setTimeout(() => { if (this.lastRx < sentAt) this.fail(sock, 4002, 'heartbeat timeout'); }, this.o.pongTimeoutMs ?? 10_000);
      this.armHeartbeat();
    }, this.pingMs);
  }

  // ---- inbound ----
  private onData(sock: SocketLike, data: unknown) {
    this.lastRx = this.sched.now();
    if (data === 'pong') return;
    if (typeof data !== 'string') return;
    let m: ServerMsg; try { m = JSON.parse(data) as ServerMsg; } catch { return; }
    if (!m || typeof m !== 'object') return;
    switch (m.kind) {
      case 'hello': return this.onHello(sock, m);
      case 'resync_required': return this.onResync(m);
      case 'subscribed': return;
      case 'error': return this.emit('error', { code: m.code, message: m.message });
      case 'event': return this.onEvent(sock, m);
    }
  }
  private onHello(sock: SocketLike, m: HelloMsg) {
    if (this.helloTimer !== null) { this.sched.clearTimeout(this.helloTimer); this.helloTimer = null; }
    const first = this.cursor === null;
    if (first) this.cursor = { seq: m.seq, instance: m.instance };
    this.connectedAt = this.sched.now(); this.everOpened = true; this.pingMs = Math.max(5000, m.pingMs || 25_000);
    this.setStatus('open'); this.armHeartbeat();
    if (this.wantMarket !== m.market) { try { sock.send(JSON.stringify({ type: 'subscribe', market: this.wantMarket })); } catch { /* reconnect path handles it */ } }
    this.emit('ready', { firstSync: first, replayed: m.replayed, instance: m.instance });
    if (m.latestMarkets?.length) for (const ev of m.latestMarkets) this.deliverMarket(ev);
    else if (m.latestMarket) this.deliverMarket(m.latestMarket);
  }
  private onResync(m: ResyncMsg) {
    this.cursor = { seq: m.seq, instance: m.instance };
    this.emit('resync', { reason: m.reason });
  }
  private onEvent(sock: SocketLike, e: WireEvent) {
    if (this.connectedAt === null || !this.cursor) { this.fail(sock, 4001, 'event before hello'); return; }
    if (e.channel === 'market') { this.deliverMarket(e as MarketEvent); return; }
    const seq = e.seq as number;
    if (seq <= this.cursor.seq) { this.stats.duplicates++; return; }
    if (seq !== this.cursor.seq + 1) {                                   // a hole: never deliver out of order, reconnect and let the hub replay
      this.stats.gaps++; this.emit('gap', { expected: this.cursor.seq + 1, got: seq }); this.fail(sock, 4001, 'sequence gap'); return;
    }
    this.cursor.seq = seq; this.emit('event', e);
  }
  private deliverMarket(e: MarketEvent) {
    if (e.mseq <= this.lastMseq) { this.stats.droppedMarket++; return; }
    this.lastMseq = e.mseq; this.emit('event', e);
  }
}
