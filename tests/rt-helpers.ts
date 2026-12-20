import type { HubStorage, HubSocket, SocketMeta } from '../src/realtime/hub-core.ts';
import type { SocketLike, Scheduler } from '../src/realtime/client.ts';

/** In-memory stand-in for Durable Object storage: atomic multi-put, ordered list with startAfter/limit, optional latency and failure injection. */
export class FakeStorage implements HubStorage {
  m = new Map<string, unknown>(); delayMs = 0; failPuts = 0; puts = 0;
  private wait() { return this.delayMs ? new Promise<void>((r) => setTimeout(r, this.delayMs)) : Promise.resolve(); }
  async get<T>(k: string) { await this.wait(); return this.m.get(k) as T | undefined; }
  async put(e: Record<string, unknown>) {
    await this.wait(); this.puts++;
    if (this.failPuts > 0) { this.failPuts--; throw new Error('storage down'); }
    for (const [k, v] of Object.entries(e)) this.m.set(k, structuredClone(v));
  }
  async delete(keys: string[]) { await this.wait(); let n = 0; for (const k of keys) if (this.m.delete(k)) n++; return n; }
  async list<T>(o: { prefix: string; startAfter?: string; limit?: number }) {
    await this.wait();
    const keys = [...this.m.keys()].filter((k) => k.startsWith(o.prefix) && (o.startAfter === undefined || k > o.startAfter)).sort();
    return new Map(keys.slice(0, o.limit ?? keys.length).map((k) => [k, this.m.get(k) as T]));
  }
  eventKeys() { return [...this.m.keys()].filter((k) => k.startsWith('e:')).sort(); }
}

/** Server-side socket double. `meta` mirrors the Durable Object attachment. */
export class FakeHubSocket implements HubSocket {
  sent: string[] = []; closed: { code: number; reason: string } | null = null; meta: SocketMeta; activity: number; throwOnSend = false;
  onSend?: (d: string) => void;
  constructor(now: number, market = false, ready = true) { this.meta = { connectedAt: now, lastMsgAt: 0, ready, market, errors: 0 }; this.activity = now; }
  send(d: string) { if (this.throwOnSend) throw new Error('socket closed'); this.sent.push(d); this.onSend?.(d); }
  close(code: number, reason: string) { this.closed = { code, reason }; }
  getMeta() { return this.meta; } setMeta(m: SocketMeta) { this.meta = { ...m }; }
  lastActivity() { return Math.max(this.activity, this.meta.lastMsgAt); }
  msgs() { return this.sent.map((s) => JSON.parse(s) as Record<string, unknown>); }
  events() { return this.msgs().filter((m) => m.kind === 'event'); }
  seqs() { return this.events().filter((e) => e.channel !== 'market').map((e) => e.seq as number); }
}

/** Virtual time: timers fire only when advance() moves the clock, in order. */
export class FakeScheduler implements Scheduler {
  t = 1_000_000; private id = 0; private timers = new Map<number, { at: number; fn: () => void }>();
  setTimeout(fn: () => void, ms: number) { const id = ++this.id; this.timers.set(id, { at: this.t + ms, fn }); return id; }
  clearTimeout(h: unknown) { this.timers.delete(h as number); }
  now() { return this.t; }
  pending() { return this.timers.size; }
  async advance(ms: number) {
    const end = this.t + ms;
    for (;;) {
      const next = [...this.timers.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      this.timers.delete(next[0]); this.t = Math.max(this.t, next[1].at); next[1].fn();
      await flush();
    }
    this.t = end; await flush();
  }
}
export const flush = async () => { for (let i = 0; i < 6; i++) await new Promise<void>((r) => setImmediate(r)); };

/** Client-side socket double (what `new WebSocket(...)` would return). */
export class FakeClientSocket implements SocketLike {
  onopen: SocketLike['onopen'] = null; onmessage: SocketLike['onmessage'] = null; onclose: SocketLike['onclose'] = null; onerror: SocketLike['onerror'] = null;
  sent: string[] = []; closedByClient: { code?: number; reason?: string } | null = null; throwOnSend = false;
  url: string; protocols: string[];
  constructor(url: string, protocols: string[]) { this.url = url; this.protocols = protocols; }
  send(d: string) { if (this.throwOnSend) throw new Error('not open'); this.sent.push(d); this.onSendHook?.(d); }
  onSendHook?: (d: string) => void;
  close(code?: number, reason?: string) { this.closedByClient = { code, reason }; }
  // test-side controls
  serverOpen() { this.onopen?.({}); }
  serverSend(o: unknown) { this.onmessage?.({ data: typeof o === 'string' ? o : JSON.stringify(o) }); }
  serverDrop(code = 1006) { this.onclose?.({ code }); }
}
