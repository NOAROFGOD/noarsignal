import { DurableObject } from 'cloudflare:workers';
import { broadcast } from './lib/broadcast.ts';
import { ingestClosedBars, type FeedEnv } from './lib/feed-ingest.ts';
import { LIVE_TICK_SYMBOLS, STREAMED, binanceStreamName, liveTickName, symbolFromBinance, symbolFromLiveTick, tickKey, type SymbolId } from './symbols.ts';
import { goldQuote, medianBasis, smoothBasis, type BasisState, type Pair } from './lib/paxg-basis.ts';
import { parseStreamMessage, type BookTick, type ClosedKline } from './lib/binance-stream.ts';
import type { Env } from './types.ts';

/**
 * PriceStream: ONE Durable Object that keeps an outbound WebSocket open to Binance spot for every streamed symbol (BTCUSDT, EURUSDT).
 *   bookTicker -> live bid/ask, forwarded to the dashboard hub at most once per second per symbol
 *   kline_5m   -> when a bar closes (x=true) it is stored the same instant, M15/H1 are built, and the analysis of that bar is queued
 * GOLD: PAXGUSDT (a gold-backed token) rides on the same socket ONLY to give the dashboard a gold price every second. Its ticks are shifted by a measured basis
 *   (lib/paxg-basis.ts) and broadcast as XAUUSD; its bars and ticks are never stored as candles, never written to feed.last_tick, never used for signals.
 * The cron (every minute) calls /ensure, which reconnects if the socket died, and runs the REST backfill for any bar the socket missed.
 * Hosts: stream.binance.com, then data-stream.binance.vision (market data only; used when the first is region-blocked, HTTP 451).
 * The socket is recycled every RECYCLE_MS so one long-lived invocation never approaches the per-invocation subrequest limit.
 */
const HOSTS = ['stream.binance.com', 'data-stream.binance.vision'];
const TICK_MIN_GAP_MS = 1000;       // dashboard tick rate cap per symbol
const PERSIST_GAP_MS = 30_000;      // latest tick (with spread) written to D1 this often, and at every bar close
const RECYCLE_MS = 5 * 60_000;
const SILENT_MS = 20_000;           // no message from Binance for this long = dead socket (bookTicker is continuous)
const ALARM_MS = 30_000;
const BASIS_KEY = 'feed.paxg_basis';
const BASIS_EVERY_MS = 60_000;      // basis recomputed at most this often
const PAXG_KEEP = 48;               // PAXG M5 closes kept in memory (4 h)

export class PriceStream extends DurableObject<Env> {
  private ws: WebSocket | null = null; private connecting = false;
  private openedAt = 0; private lastMsgAt = 0; private host: string | null = null; private lastError: string | null = null;
  private book = new Map<SymbolId, BookTick>(); private sentAt = new Map<SymbolId, number>(); private persistedAt = new Map<SymbolId, number>();
  private closedBars = 0; private ticks = 0;
  private paxgClose = new Map<number, number>(); private basis: BasisState | null = null; private basisLoaded = false; private basisTriedAt = 0;
  private goldTicks = 0; private goldShown = 0;

  async fetch(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname;
    if (path === '/ensure') await this.ensure();
    else if (path !== '/stats') return new Response('not found', { status: 404 });
    return Response.json({ connected: this.ws !== null, host: this.host, ageMs: this.ws ? Date.now() - this.openedAt : null, silentMs: this.ws ? Date.now() - this.lastMsgAt : null,
      closedBars: this.closedBars, ticks: this.ticks, lastError: this.lastError, symbols: STREAMED,
      gold: { enabled: this.goldOn(), ticks: this.goldTicks, shown: this.goldShown, basis: this.basis, paxgBars: this.paxgClose.size } });
  }

  async alarm(): Promise<void> { await this.ensure(); }

  private goldOn(): boolean { return this.env.GOLD_PAXG_TICK !== '0'; }

  private async ensure(): Promise<void> {
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + ALARM_MS);
    await this.refreshBasis(Date.now()).catch((e) => console.error('paxg basis', e));
    const now = Date.now();
    if (this.ws && (now - this.lastMsgAt > SILENT_MS || now - this.openedAt > RECYCLE_MS)) this.drop(1000, 'recycle');
    if (this.ws || this.connecting) return;
    this.connecting = true;
    try { await this.connect(); } finally { this.connecting = false; }
  }

  private drop(code: number, reason: string) { const w = this.ws; this.ws = null; try { w?.close(code, reason); } catch { /* already closed */ } }

  private async connect(): Promise<void> {
    const streams = [...STREAMED.flatMap((s) => [`${binanceStreamName(s)}@bookTicker`, `${binanceStreamName(s)}@kline_5m`]),
      ...(this.goldOn() ? LIVE_TICK_SYMBOLS.flatMap((s) => [`${liveTickName(s)}@bookTicker`, `${liveTickName(s)}@kline_5m`]) : [])].join('/');
    for (const host of HOSTS) {
      try {
        const res = await fetch(`https://${host}/stream?streams=${streams}`, { headers: { Upgrade: 'websocket' } });
        const ws = res.webSocket;
        if (!ws) { this.lastError = `${host}: HTTP ${res.status}${res.status === 451 ? ' (region blocked)' : ''}`; continue; }
        ws.accept();
        this.ws = ws; this.host = host; this.openedAt = this.lastMsgAt = Date.now(); this.lastError = null;
        ws.addEventListener('message', (ev) => { this.lastMsgAt = Date.now(); void this.onMessage(ev.data).catch((e) => console.error('price stream message', e)); });
        ws.addEventListener('close', () => { if (this.ws === ws) this.ws = null; });
        ws.addEventListener('error', () => { if (this.ws === ws) this.ws = null; });
        return;
      } catch (e) { this.lastError = `${host}: ${String((e as Error).message).slice(0, 100)}`; }
    }
  }

  private async onMessage(raw: unknown): Promise<void> {
    const m = parseStreamMessage(typeof raw === 'string' ? raw : '');
    if (!m) return;
    const live = symbolFromLiveTick(m.binanceSymbol);
    if (live) return m.kind === 'book' ? this.onGoldBook(live, m) : this.onGoldKline(m);
    if (m.kind === 'book') return this.onBook(m);
    return this.onKline(m);
  }

  /** PAXG book tick -> XAUUSD dashboard tick (bid / ask shifted by the basis). No spread is sent: PAXG's spread is not the broker's. */
  private async onGoldBook(sym: SymbolId, t: BookTick): Promise<void> {
    this.goldTicks++; this.book.set(sym, t);
    const now = Date.now();
    if (now - (this.sentAt.get(sym) ?? 0) < TICK_MIN_GAP_MS) return;
    await this.loadBasis();
    const q = goldQuote(t, this.basis, Math.floor(now / 1000)); if (!q) return;
    this.sentAt.set(sym, now); this.goldShown++;
    await broadcast(this.env, { channel: 'market', type: 'tick', orderKey: now, data: { symbol: sym, bid: q.bid, ask: q.ask, spread: null, source: 'paxg', basis: q.basis, sentAt: Math.floor(now / 1000) } });
  }

  private onGoldKline(k: ClosedKline): void {
    this.paxgClose.set(k.ts, k.c);
    if (this.paxgClose.size > PAXG_KEEP) for (const ts of [...this.paxgClose.keys()].sort((a, b) => a - b).slice(0, this.paxgClose.size - PAXG_KEEP)) this.paxgClose.delete(ts);
  }

  private async loadBasis(): Promise<void> {
    if (this.basis || this.basisLoaded) return; this.basisLoaded = true;
    const r = await this.env.DB.prepare('SELECT value_json AS v FROM settings WHERE key=?').bind(BASIS_KEY).first<{ v: string }>();
    try { const j = r ? JSON.parse(r.v) as BasisState : null; if (j && Number.isFinite(j.value) && Number.isFinite(j.at)) this.basis = { value: j.value, at: j.at }; } catch { /* no usable saved basis */ }
  }

  /** basis = median(XAUUSD close - PAXG close) over the last matching M5 bars, smoothed. Needs the primary feed's bars, so it runs from the 30 s alarm / 1 min cron, not per tick. */
  private async refreshBasis(nowMs: number): Promise<void> {
    if (!this.goldOn() || nowMs - this.basisTriedAt < BASIS_EVERY_MS || !this.paxgClose.size) return; this.basisTriedAt = nowMs;
    await this.loadBasis();
    const rows = (await this.env.DB.prepare('SELECT ts, c FROM candles WHERE symbol=\'XAUUSD\' AND tf=\'M5\' AND source=\'yahoo\' AND closed=1 ORDER BY ts DESC LIMIT 24').all<{ ts: number; c: number }>()).results;
    const pairs: Pair[] = rows.filter((r) => this.paxgClose.has(r.ts)).map((r) => ({ ts: r.ts, xau: r.c, paxg: this.paxgClose.get(r.ts)! })).sort((a, b) => a.ts - b.ts);
    const m = medianBasis(pairs); if (m === null) return;
    const v = smoothBasis(this.basis?.value ?? null, m)!; const at = Math.floor(nowMs / 1000);
    this.basis = { value: v, at };
    await this.env.DB.prepare('INSERT OR REPLACE INTO settings(key,value_json,updated_at,updated_by) VALUES(?,?,?,\'feed\')').bind(BASIS_KEY, JSON.stringify({ value: v, at, pairs: pairs.length }), at).run();
  }

  private async onBook(t: BookTick): Promise<void> {
    const sym = symbolFromBinance(t.binanceSymbol); if (!sym) return;
    this.book.set(sym, t); this.ticks++;
    const now = Date.now();
    if (now - (this.sentAt.get(sym) ?? 0) >= TICK_MIN_GAP_MS) {
      this.sentAt.set(sym, now); const sec = Math.floor(now / 1000);
      await broadcast(this.env, { channel: 'market', type: 'tick', orderKey: now, data: { symbol: sym, bid: t.bid, ask: t.ask, spread: t.ask - t.bid, source: 'binance', sentAt: sec } });
    }
    if (now - (this.persistedAt.get(sym) ?? 0) >= PERSIST_GAP_MS) await this.persistTick(sym, now);
  }

  private async persistTick(sym: SymbolId, nowMs: number): Promise<void> {
    const t = this.book.get(sym); if (!t) return;
    this.persistedAt.set(sym, nowMs);
    await this.env.DB.prepare('INSERT OR REPLACE INTO settings(key,value_json,updated_at,updated_by) VALUES(?,?,?,\'feed\')')
      .bind(tickKey(sym), JSON.stringify({ price: (t.bid + t.ask) / 2, bid: t.bid, ask: t.ask, spread: t.ask - t.bid, sentAt: Math.floor(nowMs / 1000) }), Math.floor(nowMs / 1000)).run();
  }

  private async onKline(k: ClosedKline): Promise<void> {
    const sym = symbolFromBinance(k.binanceSymbol); if (!sym) return;
    const now = Math.floor(Date.now() / 1000);
    await this.persistTick(sym, Date.now());                       // the spread the analysis of this bar will read
    const r = await ingestClosedBars(this.env as FeedEnv, sym, [{ symbol: sym, tf: 'M5', ts: k.ts, o: k.o, h: k.h, l: k.l, c: k.c, v: k.v, source: 'binance', closed: true }], now);
    if (r.stored.M5) this.closedBars++;
  }
}
