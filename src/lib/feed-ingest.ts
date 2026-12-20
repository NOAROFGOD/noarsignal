import { TF_SECONDS, type Candle, type Env, type Timeframe } from '../types.ts';
import { ProviderManager, compareOffsets } from '../providers/manager.ts';
import { ProviderError, type FetchLike } from '../providers/types.ts';
import { yahoo, YAHOO_ID } from '../providers/yahoo.ts';
import { twelveData } from '../providers/twelvedata.ts';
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

export type FeedEnv = Pick<Env, 'DB' | 'LIVE_HUB' | 'ANALYSIS_QUEUE'> & { DISCREPANCY_TOLERANCE?: string; TWELVEDATA_API_KEY?: string; TWELVEDATA_DAILY_BUDGET?: string; FEED_POLL_MINUTES?: string };
export interface FeedOpts { force?: boolean }   // force = manual refresh: skip the poll-interval / bar-due gates
export interface FeedDeps { fetch?: FetchLike; sleep?: (ms: number) => Promise<void>; now?: number }
export interface FeedSummary {
  ok: boolean; stored: Record<Timeframe, number>; newM5: number; crossCheck: 'ok' | 'discrepancy' | 'unavailable' | 'skipped';
  queued: boolean; errors: string[];
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let shared: { key: string; m: { primary: ProviderManager; secondary: ProviderManager } } | null = null;   // per-isolate: keeps cooldowns between cron ticks while the isolate lives
// With TWELVEDATA_API_KEY: Twelve Data is the primary feed (Yahoo is only a fallback). Without it: Yahoo alone, as before.
const build = (f: FetchLike, sl: (ms: number) => Promise<void>, env: FeedEnv) => {
  const key = env.TWELVEDATA_API_KEY ?? '';
  const cap = Number(env.TWELVEDATA_DAILY_BUDGET) > 0 ? Number(env.TWELVEDATA_DAILY_BUDGET) : 600;
  const primary = key ? new ProviderManager([twelveData(key), yahoo()], f, sl, { twelvedata: cap }) : new ProviderManager([yahoo()], f, sl);
  return { primary, secondary: new ProviderManager([binance()], f, sl) };
};
function managers(deps: FeedDeps, env: FeedEnv) {
  if (deps.fetch) return build(deps.fetch, deps.sleep ?? realSleep, env);   // tests: fresh state, no network
  const key = env.TWELVEDATA_API_KEY ?? '';
  if (!shared || shared.key !== key) shared = { key, m: build((u, i) => fetch(u, i), realSleep, env) };
  return shared.m;
}

// ---- Twelve Data mode: spend ~1 request per closed M5 bar instead of 3 per minute (free plan = 800/day) ----
const POLL_FALLBACK = 2;
/** Spot gold is closed from Friday 22:00 UTC to Sunday 22:00 UTC: no bars exist, so asking would only burn quota. */
export function weekendClosed(now: number): boolean {
  const d = new Date(now * 1000); const day = d.getUTCDay(); const h = d.getUTCHours();
  return day === 6 || (day === 5 && h >= 22) || (day === 0 && h < 22);
}
const lastClosedM5 = (now: number) => Math.floor((now - GRACE_SECONDS) / TF_SECONDS.M5) * TF_SECONDS.M5 - TF_SECONDS.M5;

async function maxTs(env: FeedEnv, tf: Timeframe): Promise<number | null> {
  return (await env.DB.prepare('SELECT MAX(ts) AS ts FROM candles WHERE symbol=? AND tf=? AND source=\'yahoo\' AND closed=1').bind(SYMBOL, tf).first<{ ts: number | null }>())?.ts ?? null;
}
const getSetting = async (env: FeedEnv, key: string): Promise<number> => {
  const r = await env.DB.prepare('SELECT value_json AS v FROM settings WHERE key=?').bind(key).first<{ v: string }>();
  const n = Number(r?.v); return Number.isFinite(n) ? n : 0;
};
const putSetting = (env: FeedEnv, key: string, v: number, now: number) =>
  env.DB.prepare('INSERT OR REPLACE INTO settings(key,value_json,updated_at,updated_by) VALUES(?,?,?,\'feed\')').bind(key, String(v), now).run();

/** Build M15/H1 bars from stored M5 bars (no API request). Only complete, closed buckets are written. */
async function aggregate(env: FeedEnv, m5Inserted: number[], now: number): Promise<Record<'M15' | 'H1', number>> {
  const out = { M15: 0, H1: 0 };
  for (const tf of ['M15', 'H1'] as const) {
    const size = TF_SECONDS[tf]; const need = size / TF_SECONDS.M5;
    const starts = [...new Set(m5Inserted.map((t) => Math.floor(t / size) * size))].filter((st) => now >= st + size + GRACE_SECONDS);
    for (const st of starts) {
      const rows = (await env.DB.prepare('SELECT ts,o,h,l,c,v FROM candles WHERE symbol=? AND tf=\'M5\' AND source=\'yahoo\' AND closed=1 AND ts>=? AND ts<? ORDER BY ts')
        .bind(SYMBOL, st, st + size).all<{ ts: number; o: number; h: number; l: number; c: number; v: number | null }>()).results;
      if (rows.length < need) continue;                           // an incomplete bucket would be a wrong bar: skip it
      const vol = rows.reduce((a, r) => a + (r.v ?? 0), 0);
      const res = await env.DB.prepare('INSERT OR IGNORE INTO candles(symbol,tf,ts,o,h,l,c,v,source,closed,received_at) VALUES(?,?,?,?,?,?,?,?,?,1,?)')
        .bind(SYMBOL, tf, st, rows[0].o, Math.max(...rows.map((r) => r.h)), Math.min(...rows.map((r) => r.l)), rows[rows.length - 1].c, vol > 0 ? vol : null, YAHOO_ID, now).run();
      out[tf] += res.meta?.changes ?? 0;
    }
  }
  return out;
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

export async function runFeedIngest(env: FeedEnv, deps: FeedDeps = {}, opts: FeedOpts = {}): Promise<FeedSummary> {
  const now = deps.now ?? Math.floor(Date.now() / 1000);
  const t0 = Date.now(); const m = managers(deps, env); const tdMode = !!env.TWELVEDATA_API_KEY;
  const out: FeedSummary = { ok: true, stored: { M5: 0, M15: 0, H1: 0 }, newM5: 0, crossCheck: 'skipped', queued: false, errors: [] };
  let newestM5: number | null = null; let m5Last: Candle | null = null;

  // Twelve Data mode: decide whether any request is needed at all this minute.
  let fetchTfs: Timeframe[] = TFS; let aggregateAfter = false; let skipReason: string | null = null;
  if (tdMode) {
    const lastM5 = await maxTs(env, 'M5');
    const poll = Number(env.FEED_POLL_MINUTES) >= 1 ? Math.floor(Number(env.FEED_POLL_MINUTES)) : POLL_FALLBACK;
    if (lastM5 === null) fetchTfs = TFS;                                   // first run: one-off backfill (3 requests)
    else {
      fetchTfs = ['M5']; aggregateAfter = true;
      if (!opts.force) {
        if (weekendClosed(now)) skipReason = 'market closed (weekend)';
        else if (lastM5 >= lastClosedM5(now)) skipReason = 'latest closed M5 already stored';
        else if (Math.floor(now / 60) % poll !== 0) skipReason = 'between polls';
        else if (now < (await getSetting(env, 'feed.next_try'))) skipReason = 'backing off (no new bars: market likely closed)';
      }
    }
    if (skipReason) fetchTfs = [];
  }

  for (const tf of fetchTfs) {
    try {
      const { candles } = await m.primary.fetch(SYMBOL, tf, await barsNeeded(env, tf, now), now);
      const ins = await store(env, candles, now);
      out.stored[tf] = ins.length;
      if (tf === 'M5') {
        out.newM5 = ins.length; newestM5 = ins.length ? Math.max(...ins) : null; m5Last = candles[candles.length - 1] ?? null;
        if (aggregateAfter && ins.length) { const a = await aggregate(env, ins, now); out.stored.M15 = a.M15; out.stored.H1 = a.H1; }
        if (tdMode && !ins.length) {                                       // provider answered but nothing new: market closed (daily break / holiday)?
          const newest = Math.max(...candles.filter((c) => c.closed).map((c) => c.ts), 0);
          if (lastClosedM5(now) - newest > 2 * TF_SECONDS.M5) await putSetting(env, 'feed.next_try', now + 900, now);
        }
      }
    } catch (e) { out.ok = false; out.errors.push(`${tf}: ${e instanceof ProviderError ? e.kind : 'error'}: ${(e as Error).message}`.slice(0, 160)); }
  }

  if (out.newM5 > 0) { try { out.crossCheck = await crossCheck(env, m, now); } catch (e) { out.crossCheck = 'unavailable'; out.errors.push('crosscheck: ' + String((e as Error).message).slice(0, 100)); } }
  if (newestM5 !== null && now - (newestM5 + TF_SECONDS.M5) <= ANALYSE_WITHIN) { await env.ANALYSIS_QUEUE.send({ symbol: SYMBOL, tf: 'M5', candleTs: newestM5 }); out.queued = true; }

  // Heartbeat for the watchdog (feed-watch.ts): written every run, so silence means the cron itself is dead.
  await env.DB.prepare('INSERT OR REPLACE INTO provider_health(provider,ts,ok,latency_ms,detail) VALUES(\'feed\',?,?,?,?)')
    .bind(now, out.ok ? 1 : 0, Date.now() - t0, JSON.stringify({ provider: YAHOO_ID, fetchOk: out.ok, crossCheck: out.crossCheck, lastError: out.errors[0] ?? skipReason ?? null })).run();

  if (m5Last) {
    // Forming bar present -> the market is live and `now` is the price time; otherwise (weekend/closed) the price time is the last bar's close.
    const sentAt = m5Last.closed ? m5Last.ts + TF_SECONDS.M5 : now;
    await env.DB.prepare('INSERT OR REPLACE INTO settings(key,value_json,updated_at,updated_by) VALUES(\'feed.last_tick\',?,?,\'feed\')').bind(JSON.stringify({ price: m5Last.c, sentAt }), now).run();
    await broadcast(env, { channel: 'market', type: 'tick', orderKey: sentAt, data: { symbol: SYMBOL, bid: m5Last.c, ask: m5Last.c, spread: null, source: YAHOO_ID, sentAt } });
  }
  return out;
}
