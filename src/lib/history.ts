import { TF_SECONDS, type Candle, type Timeframe } from '../types.ts';
import { ProviderError, type FetchLike } from '../providers/types.ts';
import { BINANCE_SPOT_HOSTS, parseKlines } from '../providers/binance.ts';
import { parseTimeSeries } from '../providers/twelvedata.ts';
import { fetchBitstampWindow } from '../providers/bitstamp.ts';
import { fetchYahooWindow } from '../providers/yahoo.ts';
import { SYMBOLS, isSymbol, primarySource, type SymbolId } from '../symbols.ts';
import { store, type FeedEnv } from './feed-ingest.ts';
import { startBacktest } from '../backtest/run.ts';

/**
 * Deep history backfill, so the backtest (win rate over months / years) has data to run on.
 * Resumable: the job state lives in `settings` (key history.<SYMBOL>); every cron tick (and POST /api/feed/history) advances it by a few pages.
 *  - BTCUSD / EURUSD: Binance spot klines paged forward with startTime (free, no key, years of M5). Binance answers HTTP 451 from many Cloudflare
 *    data centres, so when every Binance host fails the SAME page is asked from Bitstamp (free, real USD pair) instead of giving up with 0 bars.
 *  - XAUUSD: Twelve Data time_series paged forward with start_date when TWELVEDATA_API_KEY is set (years). Without the key: the last MAX_YAHOO_DAYS days from Yahoo
 *    (real spot gold, about 60 days of M5), and everything OLDER from Binance PAXGUSDT (free, no key, years of M5). PAXG is a gold-backed token, not spot gold:
 *    it sits a few dollars off XAUUSD, so the series has one small step where the two sources meet. Fine for the relative zone / trend logic of a backtest,
 *    not for judging exact fills. Each source is the fallback of the other (Binance blocked -> Yahoo only, i.e. the old 55-day behaviour).
 * M5 bars are stored; M15 and H1 are built in memory from COMPLETE buckets only (an incomplete bucket would be a wrong bar).
 * When the job reaches the present it starts one backtest over the stored range.
 */
export const MAX_HISTORY_DAYS = 730;
export const MAX_YAHOO_DAYS = 55;   // Yahoo keeps ~60 days of 5m bars; stay clear of the edge
const KEY = (s: string) => `history.${s}`;
const PAXG_HISTORY = SYMBOLS.XAUUSD.liveTick ?? 'PAXGUSDT';   // Binance spot gold-backed token: the free deep history for gold
const PAGE_BINANCE = 996;          // divisible by 12 -> a page that starts on the hour ends on an hour
const PAGE_TD = 4992;              // same, Twelve Data allows up to 5000 per request

export interface HistoryJob { symbol: SymbolId; from: number; to: number; cursor: number; done: boolean; stored: number; pages: number; error?: string | null; backtestId?: string | null; source?: string; note?: string | null }
export type HistoryEnv = FeedEnv & Record<string, unknown>;
export interface HistoryDeps { fetch?: FetchLike; now?: number; pagesPerTick?: number }

const realFetch: FetchLike = (u, i) => fetch(u, i) as never;
const fmtTd = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 19).replace('T', ' ');

/** In-memory M15 / H1 from M5: only buckets with every M5 bar present, and only buckets that start before `before`. */
export function buildHigher(m5: Candle[], before: number): Candle[] {
  const out: Candle[] = [];
  for (const tf of ['M15', 'H1'] as Timeframe[]) {
    const size = TF_SECONDS[tf], need = size / TF_SECONDS.M5; const buckets = new Map<number, Candle[]>();
    for (const c of m5) { const b = Math.floor(c.ts / size) * size; if (b >= before) continue; (buckets.get(b) ?? buckets.set(b, []).get(b)!).push(c); }
    for (const [b, rows] of buckets) {
      if (rows.length < need) continue;
      rows.sort((a, z) => a.ts - z.ts); const vol = rows.reduce((a, r) => a + (r.v ?? 0), 0);
      out.push({ symbol: rows[0].symbol, tf, ts: b, o: rows[0].o, h: Math.max(...rows.map((r) => r.h)), l: Math.min(...rows.map((r) => r.l)), c: rows[rows.length - 1].c, v: vol > 0 ? vol : undefined, source: rows[0].source, closed: true });
    }
  }
  return out;
}

async function fetchPage(env: HistoryEnv, symbol: SymbolId, cursor: number, to: number, now: number, f: FetchLike): Promise<{ candles: Candle[]; source: string }> {
  if (SYMBOLS[symbol].primarySource === 'binance') {
    let blocked: unknown = null;
    for (const host of Object.values(BINANCE_SPOT_HOSTS)) {
      try {
        const res = await f(`${host}/api/v3/klines?symbol=${SYMBOLS[symbol].binanceSymbol}&interval=5m&startTime=${cursor * 1000}&limit=${PAGE_BINANCE}`);
        if (res.status === 429 || res.status === 418) throw new ProviderError('rate_limited', `HTTP ${res.status}`);
        if (res.status >= 400) throw new ProviderError('unavailable', `HTTP ${res.status}`);
        return { candles: parseKlines(await res.json(), symbol, 'M5', now), source: 'binance' };
      } catch (e) { blocked = blocked ?? e; }
    }
    // Both Binance hosts failed (typically HTTP 451 from this data centre): the same window from Bitstamp, so the backtest never starts with 0 bars.
    try { return { candles: await fetchBitstampWindow(symbol, 'M5', cursor, PAGE_BINANCE, now, f), source: 'bitstamp' }; }
    catch (e) { throw new ProviderError('unavailable', `binance: ${(blocked as Error)?.message ?? 'failed'}; bitstamp: ${(e as Error).message}`); }
  }
  const key = env.TWELVEDATA_API_KEY;
  if (!key) {
    const yahoo = async () => { const start = Math.max(cursor, now - MAX_YAHOO_DAYS * 86400); return { candles: await fetchYahooWindow(symbol, 'M5', start, Math.min(to, start + PAGE_BINANCE * TF_SECONDS.M5), now, f), source: 'yahoo' }; };
    const paxg = async () => {
      let err: unknown = null;
      for (const host of Object.values(BINANCE_SPOT_HOSTS)) {
        try {
          const res = await f(`${host}/api/v3/klines?symbol=${PAXG_HISTORY}&interval=5m&startTime=${cursor * 1000}&limit=${PAGE_BINANCE}`);
          if (res.status === 429 || res.status === 418) throw new ProviderError('rate_limited', `HTTP ${res.status}`);
          if (res.status >= 400) throw new ProviderError('unavailable', `HTTP ${res.status}`);
          return { candles: parseKlines(await res.json(), symbol, 'M5', now), source: 'binance-paxg' };
        } catch (e) { err = err ?? e; }
      }
      throw err;
    };
    const order = cursor >= now - MAX_YAHOO_DAYS * 86400 ? [yahoo, paxg] : [paxg, yahoo];   // recent weeks: real spot gold first; older: PAXG first
    let first: unknown = null;
    for (const get of order) { try { const r = await get(); if (r.candles.length) return r; } catch (e) { first = first ?? e; } }
    if (first) throw first;
    return { candles: [], source: 'yahoo' };
  }
  const res = await f(`https://api.twelvedata.com/time_series?symbol=XAU/USD&interval=5min&start_date=${encodeURIComponent(fmtTd(cursor))}&outputsize=${PAGE_TD}&timezone=UTC&order=ASC&apikey=${encodeURIComponent(String(key))}`);
  if (res.status === 429) throw new ProviderError('rate_limited', 'HTTP 429');
  if (res.status >= 500) throw new ProviderError('unavailable', `HTTP ${res.status}`);
  return { candles: parseTimeSeries(await res.json(), symbol, 'M5', now, primarySource(symbol)), source: 'twelvedata' };
}

export async function getJob(env: HistoryEnv, symbol: string): Promise<HistoryJob | null> {
  const r = await env.DB.prepare('SELECT value_json AS v FROM settings WHERE key=?').bind(KEY(symbol)).first<{ v: string }>();
  try { return r ? (JSON.parse(r.v) as HistoryJob) : null; } catch { return null; }
}
const putJob = (env: HistoryEnv, j: HistoryJob, now: number) =>
  env.DB.prepare('INSERT OR REPLACE INTO settings(key,value_json,updated_at,updated_by) VALUES(?,?,?,\'history\')').bind(KEY(j.symbol), JSON.stringify(j), now).run();

export async function startHistory(env: HistoryEnv, symbolIn: string, days: number, now = Math.floor(Date.now() / 1000)): Promise<{ ok: true; job: HistoryJob } | { ok: false; error: string }> {
  if (!isSymbol(symbolIn)) return { ok: false, error: 'unknown symbol' };
  if (!Number.isInteger(days) || days < 7 || days > MAX_HISTORY_DAYS) return { ok: false, error: `days must be an integer between 7 and ${MAX_HISTORY_DAYS}` };
  let note: string | null = null;
  if (symbolIn === 'XAUUSD' && !env.TWELVEDATA_API_KEY && days > MAX_YAHOO_DAYS) {
    note = `ทอง: ไม่มี TWELVEDATA_API_KEY · ${MAX_YAHOO_DAYS} วันล่าสุดใช้ Yahoo (ทองจริง) ส่วนที่เก่ากว่านั้นใช้ Binance PAXGUSDT (ฟรี ย้อนหลังได้หลายปี ราคาต่างจากทองสปอตไม่กี่ดอลลาร์) · ถ้า Binance ถูกบล็อกจะได้เฉพาะ Yahoo ราว ${MAX_YAHOO_DAYS} วัน`;
  }
  const to = Math.floor(now / 3600) * 3600, from = Math.floor((now - days * 86400) / 3600) * 3600;
  const job: HistoryJob = { symbol: symbolIn, from, to, cursor: from, done: false, stored: 0, pages: 0, error: null, backtestId: null, source: undefined, note };
  await putJob(env, job, now);
  return { ok: true, job };
}

/** Advance one symbol's job by up to `pages` pages. Never throws: a provider error is recorded on the job and retried next tick. */
export async function stepHistory(env: HistoryEnv, symbol: SymbolId, deps: HistoryDeps = {}): Promise<HistoryJob | null> {
  const now = deps.now ?? Math.floor(Date.now() / 1000); const f = deps.fetch ?? realFetch;
  const job = await getJob(env, symbol); if (!job || job.done) return job;
  for (let p = 0; p < (deps.pagesPerTick ?? 2); p++) {
    try {
      const got = await fetchPage(env, symbol, job.cursor, job.to, now, f); job.source = got.source;
      const page = got.candles.filter((c) => c.ts >= job.cursor && c.ts < job.to);
      job.error = null;
      if (!page.length) { job.done = true; break; }
      const last = page[page.length - 1].ts; const hourStart = Math.floor(last / 3600) * 3600;
      const reachedEnd = last + TF_SECONDS.M5 >= job.to;
      const bound = reachedEnd ? Infinity : hourStart;                       // the last (maybe partial) hour is fetched again on the next page
      const all = [...page, ...buildHigher(page, bound)];
      job.stored += (await store(env, all, now, symbol)).length; job.pages++;
      job.cursor = reachedEnd ? job.to : Math.max(hourStart, job.cursor + TF_SECONDS.M5);
      if (reachedEnd) { job.done = true; break; }
    } catch (e) { job.error = `${e instanceof ProviderError ? e.kind : 'error'}: ${(e as Error).message}`.slice(0, 200); break; }
  }
  if (job.done && !job.backtestId && !job.error) {
    const r = await startBacktest(env as never, { symbol, from: job.from, to: job.to }, now).catch((e) => ({ ok: false as const, error: String((e as Error).message) }));
    if (r.ok) job.backtestId = r.id; else job.error = `backtest not started: ${r.error}`.slice(0, 200);
  }
  await putJob(env, job, now);
  return job;
}

export async function historyTick(env: HistoryEnv, deps: HistoryDeps = {}): Promise<void> {
  for (const s of Object.keys(SYMBOLS) as SymbolId[]) { const j = await getJob(env, s); if (j && !j.done) await stepHistory(env, s, deps); }
}
