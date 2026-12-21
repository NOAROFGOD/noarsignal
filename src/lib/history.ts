import { TF_SECONDS, type Candle, type Timeframe } from '../types.ts';
import { ProviderError, type FetchLike } from '../providers/types.ts';
import { BINANCE_SPOT_HOSTS, parseKlines } from '../providers/binance.ts';
import { fetchBitstampWindow } from '../providers/bitstamp.ts';
import { fetchCoinbaseWindow, COINBASE_MAX } from '../providers/paxg-alt.ts';
import { SYMBOLS, isSymbol, type SymbolId } from '../symbols.ts';
import { store, type FeedEnv } from './feed-ingest.ts';
import { startBacktest } from '../backtest/run.ts';

/**
 * Deep history backfill, so the backtest (win rate over months / years) has data to run on.
 * Resumable: the job state lives in `settings` (key history.<SYMBOL>); every cron tick (and POST /api/feed/history) advances it by a few pages.
 *  - BTCUSD / EURUSD: Binance spot klines paged forward with startTime (free, no key, years of M5). Binance answers HTTP 451 from many Cloudflare
 *    data centres, so when every Binance host fails the SAME page is asked from Bitstamp (free, real USD pair) instead of giving up with 0 bars.
 *  - XAUUSD: the same Binance spot klines, market PAXGUSDT (a gold-backed token; free, no key, years of M5). Twelve Data and Yahoo are not used. Bitstamp has no PAXG, so
 *    if both Binance hosts are blocked (HTTP 451) the same window comes from Coinbase PAXG-USD (300 bars a page, so slower). Never Yahoo.
 * M5 bars are stored; M15 and H1 are built in memory from COMPLETE buckets only (an incomplete bucket would be a wrong bar).
 * When the job reaches the present it starts one backtest over the stored range.
 */
export const MAX_HISTORY_DAYS = 730;
const KEY = (s: string) => `history.${s}`;
const PAGE_BINANCE = 996;          // divisible by 12 -> a page that starts on the hour ends on an hour

export interface HistoryJob { symbol: SymbolId; from: number; to: number; cursor: number; done: boolean; stored: number; pages: number; error?: string | null; backtestId?: string | null; source?: string; note?: string | null }
export type HistoryEnv = FeedEnv & Record<string, unknown>;
export interface HistoryDeps { fetch?: FetchLike; now?: number; pagesPerTick?: number }

const realFetch: FetchLike = (u, i) => fetch(u, i) as never;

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

async function fetchPage(symbol: SymbolId, cursor: number, now: number, f: FetchLike): Promise<{ candles: Candle[]; source: string }> {
  let blocked: unknown = null;
  for (const host of Object.values(BINANCE_SPOT_HOSTS)) {
    try {
      const res = await f(`${host}/api/v3/klines?symbol=${SYMBOLS[symbol].binanceSymbol}&interval=5m&startTime=${cursor * 1000}&limit=${PAGE_BINANCE}`);
      if (res.status === 429 || res.status === 418) throw new ProviderError('rate_limited', `HTTP ${res.status}`);
      if (res.status >= 400) throw new ProviderError('unavailable', `HTTP ${res.status}`);
      return { candles: parseKlines(await res.json(), symbol, 'M5', now), source: 'binance' };
    } catch (e) { blocked = blocked ?? e; }
  }
  if (symbol === 'XAUUSD') {   // Binance blocked: the real PAXG/USD market of Coinbase (300 bars per page, any window). Bitstamp / Yahoo have no PAXG.
    try { return { candles: await fetchCoinbaseWindow(symbol, 'M5', cursor, COINBASE_MAX, now, f), source: 'coinbase' }; }
    catch (e) { throw new ProviderError('unavailable', `binance (PAXGUSDT): ${(blocked as Error)?.message ?? 'failed'}; coinbase (PAXG-USD): ${(e as Error).message}`); }
  }
  // Both Binance hosts failed (typically HTTP 451 from this data centre): the same window from Bitstamp, so the backtest never starts with 0 bars.
  try { return { candles: await fetchBitstampWindow(symbol, 'M5', cursor, PAGE_BINANCE, now, f), source: 'bitstamp' }; }
  catch (e) { throw new ProviderError('unavailable', `binance: ${(blocked as Error)?.message ?? 'failed'}; bitstamp: ${(e as Error).message}`); }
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
  const note: string | null = symbolIn === 'XAUUSD' ? 'ทอง: ใช้ราคา PAXG (Binance PAXGUSDT) ล้วน ๆ ย้อนหลังได้หลายปี · ราคาต่างจากทองสปอตของโบรกไม่กี่ดอลลาร์ · ถ้า Binance ถูกบล็อกจากเซิร์ฟเวอร์จะโหลดไม่ได้ (ดู error ในสถานะ)' : null;
  const to = Math.floor(now / 3600) * 3600, from = Math.floor((now - days * 86400) / 3600) * 3600;
  const job: HistoryJob = { symbol: symbolIn, from, to, cursor: from, done: false, stored: 0, pages: 0, error: null, backtestId: null, source: undefined, note };
  await putJob(env, job, now);
  return { ok: true, job };
}

/** Advance one symbol's job by up to `pages` pages. Never throws: a provider error is recorded on the job and retried next tick. */
export async function stepHistory(env: HistoryEnv, symbol: SymbolId, deps: HistoryDeps = {}): Promise<HistoryJob | null> {
  const now = deps.now ?? Math.floor(Date.now() / 1000); const f = deps.fetch ?? realFetch;
  const job = await getJob(env, symbol); if (!job || job.done) return job;
  for (let p = 0; p < (deps.pagesPerTick ?? (symbol === 'XAUUSD' ? 5 : 2)); p++) {
    try {
      const got = await fetchPage(symbol, job.cursor, now, f); job.source = got.source;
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
