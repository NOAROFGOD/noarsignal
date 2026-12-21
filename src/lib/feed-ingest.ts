import { TF_SECONDS, type Candle, type Env, type Timeframe } from '../types.ts';
import { ProviderManager } from '../providers/manager.ts';
import { ProviderError, type FetchLike } from '../providers/types.ts';
import { yahoo } from '../providers/yahoo.ts';
import { binanceSpot } from '../providers/binance.ts';
import { bitstamp } from '../providers/bitstamp.ts';
import { coinbasePaxg, krakenPaxg } from '../providers/paxg-alt.ts';
import { STREAMED, TFS, primarySource, profile, type SymbolId, SYMBOL_IDS, DEFAULT_SYMBOL } from '../symbols.ts';
import { WINDOW } from '../pipeline.ts';

/**
 * Market-data job, run by the 1-minute cron (and by POST /api/feed/refresh). EVERY symbol, gold included, now has the same shape:
 *   - the primary feed is Binance SPOT (XAUUSD = PAXGUSDT, a gold-backed token; BTCUSD = BTCUSDT; EURUSD = EURUSDT)
 *   - the PriceStream Durable Object stores each bar the moment it closes; this job only backfills what the stream missed (zero requests while the database is current)
 *   - a record of the run is written as a health row (provider 'feed') for the watchdog
 * Twelve Data and Yahoo are not used for gold any more. The analysis engine only ever reads the primary series.
 */
const SYMBOL = 'XAUUSD';
const GRACE_SECONDS = 15;          // a bar is trusted as final only this long after its close (feeds finish the last ticks late)
const ANALYSE_WITHIN = 600;        // only a freshly closed M5 is queued for analysis; a backfill must never queue hundreds of jobs

export type FeedEnv = Pick<Env, 'DB' | 'LIVE_HUB' | 'ANALYSIS_QUEUE'>;
export interface FeedOpts { force?: boolean; symbols?: SymbolId[] }   // force = manual refresh: skip the "latest closed M5 already stored" gate
export interface FeedDeps { fetch?: FetchLike; sleep?: (ms: number) => Promise<void>; now?: number }
export interface FeedSummary {
  ok: boolean; stored: Record<Timeframe, number>; newM5: number; crossCheck: 'ok' | 'discrepancy' | 'unavailable' | 'skipped';
  queued: boolean; errors: string[];
  /** Per symbol. Only XAUUSD's result feeds the top-level fields and `ok` (the watchdog judges the gold feed on its own); BTCUSD / EURUSD failures never flip `ok`. */
  symbols: Partial<Record<SymbolId, SymbolSummary>>;
}
export interface SymbolSummary { stored: Record<Timeframe, number>; queued: boolean; skipped: string | null; errors: string[] }

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let shared: { m: { binance: ProviderManager; paxg: ProviderManager } } | null = null;   // per-isolate: keeps cooldowns between cron ticks while the isolate lives
const build = (f: FetchLike, sl: (ms: number) => Promise<void>) => ({
  // BTCUSD / EURUSD: when both Binance hosts are region-blocked (HTTP 451): Bitstamp (real USD pair, 1000 bars per request), then Yahoo.
  binance: new ProviderManager([binanceSpot('binance-spot'), binanceSpot('binance-vision'), bitstamp(), yahoo('yahoo-spot')], f, sl),
  // XAUUSD = PAXG: Binance PAXGUSDT first; when Binance REST is region-blocked (HTTP 451) the real PAXG/USD markets of Coinbase, then Kraken. Never Yahoo / Bitstamp (spot gold or no PAXG).
  // Own manager, so a refusal here never cools down the BTC / EUR fallbacks.
  paxg: new ProviderManager([binanceSpot('binance-spot'), binanceSpot('binance-vision'), coinbasePaxg(), krakenPaxg()], f, sl),
});
function managers(deps: FeedDeps) {
  if (deps.fetch) return build(deps.fetch, deps.sleep ?? realSleep);   // tests: fresh state, no network
  if (!shared) shared = { m: build((u, i) => fetch(u, i), realSleep) };
  return shared.m;
}

/** Gold is closed from Friday 22:00 UTC to Sunday 22:00 UTC. PAXG keeps trading then, but that is not gold's price: those bars are never stored. */
export function weekendClosed(now: number): boolean {
  const d = new Date(now * 1000); const day = d.getUTCDay(); const h = d.getUTCHours();
  return day === 6 || (day === 5 && h >= 22) || (day === 0 && h < 22);
}
const lastClosedM5 = (now: number, grace = GRACE_SECONDS) => Math.floor((now - grace) / TF_SECONDS.M5) * TF_SECONDS.M5 - TF_SECONDS.M5;

async function maxTs(env: FeedEnv, tf: Timeframe, symbol: string = SYMBOL): Promise<number | null> {
  return (await env.DB.prepare('SELECT MAX(ts) AS ts FROM candles WHERE symbol=? AND tf=? AND source=? AND closed=1').bind(symbol, tf, primarySource(symbol)).first<{ ts: number | null }>())?.ts ?? null;
}
/** Build M15/H1 bars from stored M5 bars (no API request). Only complete, closed buckets are written. */
export async function aggregate(env: FeedEnv, m5Inserted: number[], now: number, symbol: string = SYMBOL): Promise<Record<'M15' | 'H1', number>> {
  const src = primarySource(symbol); const grace = profile(symbol).graceSeconds;
  const out = { M15: 0, H1: 0 };
  for (const tf of ['M15', 'H1'] as const) {
    const size = TF_SECONDS[tf]; const need = size / TF_SECONDS.M5;
    const starts = [...new Set(m5Inserted.map((t) => Math.floor(t / size) * size))].filter((st) => now >= st + size + grace);
    for (const st of starts) {
      const rows = (await env.DB.prepare('SELECT ts,o,h,l,c,v FROM candles WHERE symbol=? AND tf=\'M5\' AND source=? AND closed=1 AND ts>=? AND ts<? ORDER BY ts')
        .bind(symbol, src, st, st + size).all<{ ts: number; o: number; h: number; l: number; c: number; v: number | null }>()).results;
      if (rows.length < need) continue;                           // an incomplete bucket would be a wrong bar: skip it
      const vol = rows.reduce((a, r) => a + (r.v ?? 0), 0);
      const res = await env.DB.prepare('INSERT OR IGNORE INTO candles(symbol,tf,ts,o,h,l,c,v,source,closed,received_at) VALUES(?,?,?,?,?,?,?,?,?,1,?)')
        .bind(symbol, tf, st, rows[0].o, Math.max(...rows.map((r) => r.h)), Math.min(...rows.map((r) => r.l)), rows[rows.length - 1].c, vol > 0 ? vol : null, src, now).run();
      out[tf] += res.meta?.changes ?? 0;
    }
  }
  return out;
}

async function barsNeeded(env: FeedEnv, tf: Timeframe, now: number, symbol: string = SYMBOL): Promise<number> {
  const r = { ts: await maxTs(env, tf, symbol) };
  if (!r.ts) return WINDOW[tf];                                   // first run: full backfill
  return Math.min(WINDOW[tf], Math.max(6, Math.ceil((now - r.ts) / TF_SECONDS[tf]) + 2));   // otherwise just what was missed
}

export async function store(env: FeedEnv, candles: Candle[], now: number, symbol: string = SYMBOL): Promise<number[]> {
  const p = profile(symbol); const src = p.primarySource;
  const final = candles.filter((c) => c.closed && now >= c.ts + TF_SECONDS[c.tf] + p.graceSeconds && (p.market === '24x7' || !weekendClosed(c.ts)));   // weekend quotes are indicative, not real trading: never stored
  const inserted: number[] = [];
  for (let k = 0; k < final.length; k += 80) {
    const chunk = final.slice(k, k + 80);
    const res = await env.DB.batch(chunk.map((c) => env.DB.prepare(
      'INSERT OR IGNORE INTO candles(symbol,tf,ts,o,h,l,c,v,source,closed,received_at) VALUES(?,?,?,?,?,?,?,?,?,1,?)')
      .bind(symbol, c.tf, c.ts, c.o, c.h, c.l, c.c, c.v ?? null, src, now)));
    res.forEach((r, i) => { if ((r.meta?.changes ?? 0) > 0) inserted.push(chunk[i].ts); });
  }
  return inserted;
}

/**
 * Store closed M5 bars of a Binance-primary symbol (from the PriceStream socket or a REST backfill), build M15/H1 from them and queue the
 * analysis of the newest bar. Idempotent: INSERT OR IGNORE means the stream and the cron can both deliver the same bar safely.
 */
export async function ingestClosedBars(env: FeedEnv, symbol: SymbolId, candles: Candle[], now: number): Promise<{ stored: Record<Timeframe, number>; queued: boolean }> {
  const stored: Record<Timeframe, number> = { M5: 0, M15: 0, H1: 0 }; let queued = false;
  const m5 = candles.filter((c) => c.tf === 'M5'); const ins = await store(env, m5, now, symbol);
  stored.M5 = ins.length;
  if (ins.length) { const a = await aggregate(env, ins, now, symbol); stored.M15 = a.M15; stored.H1 = a.H1; }
  const newest = ins.length ? Math.max(...ins) : null;
  if (newest !== null && now - (newest + TF_SECONDS.M5) <= ANALYSE_WITHIN) { await env.ANALYSIS_QUEUE.send({ symbol, tf: 'M5', candleTs: newest }); queued = true; }
  return { stored, queued };
}

/** Binance spot REST safety net (every symbol, gold = PAXGUSDT). While the stream is healthy the database is current and this makes ZERO requests. */
async function backfillBinance(env: FeedEnv, m: ReturnType<typeof managers>, symbol: SymbolId, now: number, force: boolean): Promise<SymbolSummary> {
  const mgr = symbol === 'XAUUSD' ? m.paxg : m.binance;
  const out: SymbolSummary = { stored: { M5: 0, M15: 0, H1: 0 }, queued: false, skipped: null, errors: [] };
  const lastM5 = await maxTs(env, 'M5', symbol);
  if (!force && lastM5 !== null && lastM5 >= lastClosedM5(now, profile(symbol).graceSeconds)) { out.skipped = 'latest closed M5 already stored'; return out; }
  if (!force && profile(symbol).market === 'forex-hours' && weekendClosed(now)) { out.skipped = 'market closed (weekend)'; return out; }
  const first = lastM5 === null;
  for (const tf of first ? TFS : (['M5'] as Timeframe[])) {
    try {
      const { candles } = await mgr.fetch(symbol, tf, await barsNeeded(env, tf, now, symbol), now);
      if (tf === 'M5') { const r = await ingestClosedBars(env, symbol, candles, now); out.stored.M5 = r.stored.M5; out.stored.M15 += r.stored.M15; out.stored.H1 += r.stored.H1; out.queued = r.queued; }
      else out.stored[tf] += (await store(env, candles, now, symbol)).length;   // first run: M15/H1 backfilled directly (longer history than M5 alone can build)
    } catch (e) { out.errors.push(`${symbol} ${tf}: ${e instanceof ProviderError ? e.kind : 'error'}: ${(e as Error).message}`.slice(0, 160)); }
  }
  return out;
}

export async function runFeedIngest(env: FeedEnv, deps: FeedDeps = {}, opts: FeedOpts = {}): Promise<FeedSummary> {
  const now = deps.now ?? Math.floor(Date.now() / 1000);
  const t0 = Date.now(); const m = managers(deps);
  const out: FeedSummary = { ok: true, stored: { M5: 0, M15: 0, H1: 0 }, newM5: 0, crossCheck: 'skipped', queued: false, errors: [], symbols: {} };
  const runGold = !opts.symbols || opts.symbols.includes('XAUUSD');       // opts.symbols selects what runs; default = everything

  // The market the watchdog judges: gold while it is active, otherwise the default market (BTC-only build).
  const primary: SymbolId = SYMBOL_IDS.includes('XAUUSD') ? 'XAUUSD' : DEFAULT_SYMBOL;

  // The gold cross-check (Yahoo vs Binance XAUUSDT) that wrote feed_discrepancies no longer exists: an old unresolved row would suspend gold signals for ever.
  if (runGold && await env.DB.prepare('SELECT 1 AS x FROM feed_discrepancies WHERE symbol=? AND resolved=0 LIMIT 1').bind('XAUUSD').first()) {
    await env.DB.prepare('UPDATE feed_discrepancies SET resolved=1 WHERE symbol=? AND resolved=0').bind('XAUUSD').run();
  }

  for (const sym of opts.symbols ?? STREAMED) {
    try { out.symbols[sym] = await backfillBinance(env, m, sym, now, !!opts.force); }
    catch (e) { out.symbols[sym] = { stored: { M5: 0, M15: 0, H1: 0 }, queued: false, skipped: null, errors: [String((e as Error).message).slice(0, 120)] }; }
  }

  const main = out.symbols[primary];
  if (main) { out.stored = main.stored; out.newM5 = main.stored.M5; out.queued = main.queued; out.errors = [...main.errors]; out.ok = main.errors.length === 0; }

  if (opts.symbols && !opts.symbols.includes(primary)) return out;   // a partial run must not write the heartbeat: it would hide a dead primary feed

  // Heartbeat for the watchdog (feed-watch.ts): written every run, so silence means the cron itself is dead.
  await env.DB.prepare('INSERT OR REPLACE INTO provider_health(provider,ts,ok,latency_ms,detail) VALUES(\'feed\',?,?,?,?)')
    .bind(now, out.ok ? 1 : 0, Date.now() - t0, JSON.stringify({ provider: 'binance-paxg', fetchOk: out.ok, crossCheck: out.crossCheck, lastError: out.errors[0] ?? null, note: main?.skipped ?? null, symbols: Object.fromEntries(Object.entries(out.symbols).map(([k, v]) => [k, v!.errors[0] ?? v!.skipped ?? 'ok'])) })).run();
  return out;
}
