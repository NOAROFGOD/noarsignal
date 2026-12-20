import { TF_SECONDS, type Candle, type Env, type Timeframe } from '../types.ts';
import { ProviderManager, compareOffsets } from '../providers/manager.ts';
import { ProviderError, type FetchLike } from '../providers/types.ts';
import { yahoo, YAHOO_ID } from '../providers/yahoo.ts';
import { binance } from '../providers/binance.ts';
import { WINDOW } from '../pipeline.ts';
import { broadcast } from './broadcast.ts';

/**
 * Replaces the MT5 EA. Run by the 1-minute cron (and by POST /api/feed/refresh):
 *   1. pull M5/M15/H1 from the primary feed (Yahoo spot gold) and store CLOSED candles (the forming bar is never stored)
 *   2. when a new M5 closed, cross-check it against Binance XAUUSDT by offset; a mismatch suspends signals (feed_discrepancies)
 *   3. record a health row (provider 'feed') for the watchdog, publish the latest price, queue analysis of the newest closed M5
 * The analysis engine only ever reads the primary series; the cross-check feed is never mixed into it.
 */
const SYMBOL = 'XAUUSD';
const TFS: Timeframe[] = ['M5', 'M15', 'H1'];
const GRACE_SECONDS = 15;          // a bar is trusted as final only this long after its close (feeds finish the last ticks late)
const ANALYSE_WITHIN = 600;        // only a freshly closed M5 is queued for analysis; a backfill must never queue hundreds of jobs

export type FeedEnv = Pick<Env, 'DB' | 'LIVE_HUB' | 'ANALYSIS_QUEUE'> & { DISCREPANCY_TOLERANCE?: string };
export interface FeedDeps { fetch?: FetchLike; sleep?: (ms: number) => Promise<void>; now?: number }
export interface FeedSummary {
  ok: boolean; stored: Record<Timeframe, number>; newM5: number; crossCheck: 'ok' | 'discrepancy' | 'unavailable' | 'skipped';
  queued: boolean; errors: string[];
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let shared: { primary: ProviderManager; secondary: ProviderManager } | null = null;   // per-isolate: keeps cooldowns between cron ticks while the isolate lives
const build = (f: FetchLike, sl: (ms: number) => Promise<void>) => ({ primary: new ProviderManager([yahoo()], f, sl), secondary: new ProviderManager([binance()], f, sl) });
function managers(deps: FeedDeps) {
  if (deps.fetch) return build(deps.fetch, deps.sleep ?? realSleep);   // tests: fresh state, no network
  return (shared ??= build((u, i) => fetch(u, i), realSleep));
}

async function barsNeeded(env: FeedEnv, tf: Timeframe, now: number): Promise<number> {
  const r = await env.DB.prepare('SELECT MAX(ts) AS ts FROM candles WHERE symbol=? AND tf=? AND source=\'yahoo\' AND closed=1').bind(SYMBOL, tf).first<{ ts: number | null }>();
  if (!r?.ts) return WINDOW[tf];                                   // first run: full backfill
  return Math.min(WINDOW[tf], Math.max(6, Math.ceil((now - r.ts) / TF_SECONDS[tf]) + 2));   // otherwise just what was missed
}

async function store(env: FeedEnv, candles: Candle[], now: number): Promise<number[]> {
  const final = candles.filter((c) => c.closed && now >= c.ts + TF_SECONDS[c.tf] + GRACE_SECONDS);
  const inserted: number[] = [];
  for (let k = 0; k < final.length; k += 80) {
    const chunk = final.slice(k, k + 80);
    const res = await env.DB.batch(chunk.map((c) => env.DB.prepare(
      'INSERT OR IGNORE INTO candles(symbol,tf,ts,o,h,l,c,v,source,closed,received_at) VALUES(?,?,?,?,?,?,?,?,?,1,?)')
      .bind(c.symbol, c.tf, c.ts, c.o, c.h, c.l, c.c, c.v ?? null, YAHOO_ID, now)));
    res.forEach((r, i) => { if ((r.meta?.changes ?? 0) > 0) inserted.push(chunk[i].ts); });
  }
  return inserted;
}

async function crossCheck(env: FeedEnv, m: ReturnType<typeof managers>, now: number): Promise<FeedSummary['crossCheck']> {
  let other: Candle[];
  try { other = (await m.secondary.fetch(SYMBOL, 'M5', 36, now)).candles.filter((c) => c.closed); } catch { return 'unavailable'; }
  const mine = (await env.DB.prepare('SELECT ts,c FROM candles WHERE symbol=? AND tf=\'M5\' AND source=\'yahoo\' AND closed=1 ORDER BY ts DESC LIMIT 36').bind(SYMBOL).all<{ ts: number; c: number }>()).results;
  const tol = Number(env.DISCREPANCY_TOLERANCE) > 0 ? Number(env.DISCREPANCY_TOLERANCE) : 1;
  const r = compareOffsets(mine, other, tol);
  if (r.medianOffset === null) return 'unavailable';               // too little overlap to judge: not an agreement, but not a conflict either
  if (r.discrepancies.length === 0) {
    await env.DB.prepare('UPDATE feed_discrepancies SET resolved=1 WHERE symbol=? AND resolved=0').bind(SYMBOL).run();
    return 'ok';
  }
  // column mt5_close predates the EA removal: it now holds the PRIMARY feed's close
  await env.DB.batch(r.discrepancies.map((d) => env.DB.prepare(
    `INSERT INTO feed_discrepancies(symbol,tf,ts,mt5_close,other_source,other_close,diff,resolved,created_at)
     SELECT ?,'M5',?,?,'binance',?,?,0,? WHERE NOT EXISTS (SELECT 1 FROM feed_discrepancies WHERE symbol=? AND tf='M5' AND ts=? AND resolved=0)`)
    .bind(SYMBOL, d.ts, d.primaryClose, d.otherClose, d.diff, now, SYMBOL, d.ts)));
  return 'discrepancy';
}

export async function runFeedIngest(env: FeedEnv, deps: FeedDeps = {}): Promise<FeedSummary> {
  const now = deps.now ?? Math.floor(Date.now() / 1000);
  const t0 = Date.now(); const m = managers(deps);
  const out: FeedSummary = { ok: true, stored: { M5: 0, M15: 0, H1: 0 }, newM5: 0, crossCheck: 'skipped', queued: false, errors: [] };
  let newestM5: number | null = null; let m5Last: Candle | null = null;

  for (const tf of TFS) {
    try {
      const { candles } = await m.primary.fetch(SYMBOL, tf, await barsNeeded(env, tf, now), now);
      const ins = await store(env, candles, now);
      out.stored[tf] = ins.length;
      if (tf === 'M5') { out.newM5 = ins.length; newestM5 = ins.length ? Math.max(...ins) : null; m5Last = candles[candles.length - 1] ?? null; }
    } catch (e) { out.ok = false; out.errors.push(`${tf}: ${e instanceof ProviderError ? e.kind : 'error'}: ${(e as Error).message}`.slice(0, 160)); }
  }

  if (out.newM5 > 0) { try { out.crossCheck = await crossCheck(env, m, now); } catch (e) { out.crossCheck = 'unavailable'; out.errors.push('crosscheck: ' + String((e as Error).message).slice(0, 100)); } }
  if (newestM5 !== null && now - (newestM5 + TF_SECONDS.M5) <= ANALYSE_WITHIN) { await env.ANALYSIS_QUEUE.send({ symbol: SYMBOL, tf: 'M5', candleTs: newestM5 }); out.queued = true; }

  // Heartbeat for the watchdog (feed-watch.ts): written every run, so silence means the cron itself is dead.
  await env.DB.prepare('INSERT OR REPLACE INTO provider_health(provider,ts,ok,latency_ms,detail) VALUES(\'feed\',?,?,?,?)')
    .bind(now, out.ok ? 1 : 0, Date.now() - t0, JSON.stringify({ provider: YAHOO_ID, fetchOk: out.ok, crossCheck: out.crossCheck, lastError: out.errors[0] ?? null })).run();

  if (m5Last) {
    // Forming bar present -> the market is live and `now` is the price time; otherwise (weekend/closed) the price time is the last bar's close.
    const sentAt = m5Last.closed ? m5Last.ts + TF_SECONDS.M5 : now;
    await env.DB.prepare('INSERT OR REPLACE INTO settings(key,value_json,updated_at,updated_by) VALUES(\'feed.last_tick\',?,?,\'feed\')').bind(JSON.stringify({ price: m5Last.c, sentAt }), now).run();
    await broadcast(env, { channel: 'market', type: 'tick', orderKey: sentAt, data: { symbol: SYMBOL, bid: m5Last.c, ask: m5Last.c, spread: null, source: YAHOO_ID, sentAt } });
  }
  return out;
}
