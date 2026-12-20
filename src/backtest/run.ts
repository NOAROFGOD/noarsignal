import { primarySource, profile, symbolEnv } from '../symbols.ts';
import { TF_SECONDS, type Candle, type Env, type Timeframe } from '../types.ts';
import { DEFAULT_SIGNAL, parseSignalConfig, type SignalConfig } from '../engine/signal.ts';
import { findGaps, isWeekendClosure, normalizeSymbol } from '../lib/candles.ts';
import { analyseBars, TRACK_HORIZON_BARS, type BtParams, type BtTrade, type BarStats, RECENT_SECONDS } from './sim.ts';
import { summarize } from './summary.ts';
import { WINDOW } from '../pipeline.ts';
import type { TfView } from '../engine/mtf.ts';

type E = Pick<Env, 'DB'> & Record<string, unknown>;
const DAY = 86400, FIVE_YEARS = 5 * 365 * DAY;
/** Whitelist of rule parameters a run may override (Phase 15 uses this to compare a proposal with the baseline). Anything else is refused. */
const OVERRIDE_KEYS = ['minRr', 'marketMaxCtx', 'expiryBars', 'slFixedDistance', 'slFixedPct'] as const;
const CHUNK = 600, MAX_RUNS = 20;

export interface StartInput { symbol?: unknown; from?: unknown; to?: unknown; spread?: unknown; slippage?: unknown; sessions?: unknown; overrides?: unknown; isDays?: unknown; oosDays?: unknown }
const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

export async function startBacktest(env: E, input: StartInput, now = Math.floor(Date.now() / 1000)): Promise<{ ok: true; id: string; run: unknown } | { ok: false; error: string }> {
  const symbol = typeof input.symbol === 'string' ? normalizeSymbol(input.symbol) : null; if (!symbol) return { ok: false, error: 'need symbol' };
  const prof = profile(symbol);
  const spread = input.spread == null ? prof.btSpread : num(input.spread), slippage = input.slippage == null ? prof.btSlippage : num(input.slippage);
  if (spread == null || spread < 0 || slippage == null || slippage < 0) return { ok: false, error: 'spread and slippage must be numbers >= 0 (price units)' };
  const isDays = input.isDays == null ? 180 : num(input.isDays), oosDays = input.oosDays == null ? 60 : num(input.oosDays);
  if (!isDays || !oosDays || !Number.isInteger(isDays) || !Number.isInteger(oosDays) || isDays < 7 || oosDays < 7) return { ok: false, error: 'isDays and oosDays must be integers >= 7' };
  let sessions: string[] | null = null;
  if (input.sessions != null) { const ok = ['Asia', 'London', 'London/NY', 'New York', 'Late NY']; if (!Array.isArray(input.sessions) || input.sessions.some((s) => !ok.includes(s as string))) return { ok: false, error: `sessions must be a subset of ${ok.join(', ')}` }; sessions = input.sessions as string[]; }
  const base = parseSignalConfig(symbolEnv(env, symbol) as unknown as Record<string, string | undefined>); const cfg: SignalConfig = { ...base, requireVision: false };
  const ov: Record<string, number | null> = {};
  if (input.overrides != null) {
    if (typeof input.overrides !== 'object' || Array.isArray(input.overrides)) return { ok: false, error: 'overrides must be an object' };
    for (const [k, v] of Object.entries(input.overrides as Record<string, unknown>)) {
      if (!(OVERRIDE_KEYS as readonly string[]).includes(k)) return { ok: false, error: `override "${k}" is not allowed (allowed: ${OVERRIDE_KEYS.join(', ')})` };
      if (v !== null && (typeof v !== 'number' || !Number.isFinite(v) || v < 0)) return { ok: false, error: `override ${k} must be a number >= 0 or null` };
      ov[k] = v as number | null; (cfg as unknown as Record<string, unknown>)[k] = v;
    }
    if (cfg.minRr < 0.1) return { ok: false, error: 'minRr must be >= 0.1' };
    cfg.tpRr = [Math.max(cfg.tpRr[0], cfg.minRr), cfg.tpRr[1], cfg.tpRr[2]];
    if (cfg.expiryBars < 1) return { ok: false, error: 'expiryBars must be >= 1' };
  }
  const avail = await env.DB.prepare('SELECT MIN(ts) AS a, MAX(ts) AS b, COUNT(*) AS n FROM candles WHERE symbol=? AND tf=\'M5\' AND source=? AND closed=1').bind(symbol, primarySource(symbol)).first<{ a: number | null; b: number | null; n: number }>();
  if (!avail?.a || !avail.b || avail.n < 50) return { ok: false, error: 'not enough stored M5 history to backtest (need at least 50 closed candles)' };
  const reqFrom = input.from == null ? avail.a : num(input.from), reqTo = input.to == null ? avail.b : num(input.to);
  if (reqFrom == null || reqTo == null || reqFrom >= reqTo) return { ok: false, error: 'from/to must be UTC seconds with from < to' };
  const from = Math.max(reqFrom, avail.a), to = Math.min(reqTo, avail.b);
  if (from >= to) return { ok: false, error: 'the requested range has no stored data' };
  const dq = await dataQuality(env, symbol, from, to, reqFrom, reqTo);
  const first = await env.DB.prepare('SELECT MIN(ts) AS ts FROM candles WHERE symbol=? AND tf=\'M5\' AND source=? AND closed=1 AND ts>=?').bind(symbol, primarySource(symbol), from).first<{ ts: number }>();
  const id = `bt-${now}-${Math.random().toString(36).slice(2, 7)}`;
  const params = { spread, slippage, sessions, overrides: ov, isDays, oosDays, maxHoldBars: Number(env.MAX_TRACK_BARS) > 0 ? Number(env.MAX_TRACK_BARS) : 288, staleToleranceSeconds: Number(env.STALE_CANDLE_SECONDS) || 90, cfg,
    excluded: 'AI vision is not simulated; feed-discrepancy gate not simulated; swaps/partial fills not modelled' };
  await env.DB.prepare('INSERT INTO backtest_runs(id,status,symbol,params_json,req_from,req_to,from_ts,to_ts,cursor_ts,data_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .bind(id, 'RUNNING', symbol, JSON.stringify(params), reqFrom, reqTo, from, to, first!.ts, JSON.stringify(dq), now).run();
  // retention: keep the newest MAX_RUNS finished runs
  await env.DB.prepare(`DELETE FROM backtest_runs WHERE status!='RUNNING' AND id NOT IN (SELECT id FROM backtest_runs ORDER BY created_at DESC LIMIT ?)`).bind(MAX_RUNS).run();
  return { ok: true, id, run: { id, from, to, dataQuality: dq } };
}

/** Data-quality report: the actual period, gaps (weekend closures excluded), duplicates (none can exist for one source: the primary key forbids them), the five-year target. */
export async function dataQuality(env: E, symbol: string, from: number, to: number, reqFrom: number, reqTo: number) {
  const q = await env.DB.prepare('SELECT COUNT(*) AS n, COUNT(DISTINCT ts) AS d FROM candles WHERE symbol=? AND tf=\'M5\' AND source=? AND closed=1 AND ts BETWEEN ? AND ?').bind(symbol, primarySource(symbol), from, to).first<{ n: number; d: number }>();
  const other = await env.DB.prepare('SELECT COUNT(*) AS n FROM candles WHERE symbol=? AND tf=\'M5\' AND source!=? AND ts BETWEEN ? AND ?').bind(symbol, primarySource(symbol), from, to).first<{ n: number }>();
  // gap scan in pages of ts only (cheap)
  let gaps = 0, largest = 0, last: number | null = null, cursor = from;
  for (;;) {
    const rows = (await env.DB.prepare('SELECT ts FROM candles WHERE symbol=? AND tf=\'M5\' AND source=? AND closed=1 AND ts>=? AND ts<=? ORDER BY ts LIMIT 20000').bind(symbol, primarySource(symbol), cursor, to).all<{ ts: number }>()).results;
    if (!rows.length) break;
    const cs = rows.map((r) => ({ symbol, tf: 'M5' as Timeframe, ts: r.ts, o: 0, h: 0, l: 0, c: 0, source: primarySource(symbol), closed: true }) as Candle);
    if (last != null) cs.unshift({ ...cs[0], ts: last });
    const missing = findGaps(cs, 'M5').filter((t) => !isWeekendClosure(t, symbol)); gaps += missing.length;
    let run = 0; let prev = -1; for (const t of missing) { run = prev >= 0 && t - prev === TF_SECONDS.M5 ? run + 1 : 1; largest = Math.max(largest, run); prev = t; }
    last = rows[rows.length - 1].ts; if (rows.length < 20000) break; cursor = last + 1;
  }
  const span = to - from;
  return { firstTs: from, lastTs: to, spanDays: Math.round(span / DAY), spanYears: Number((span / (365 * DAY)).toFixed(2)), m5Candles: q?.n ?? 0, duplicateTimestamps: (q?.n ?? 0) - (q?.d ?? 0),
    externalFeedCandlesExcluded: other?.n ?? 0, nonWeekendGapCandles: gaps, largestGapCandles: largest, requested: { from: reqFrom, to: reqTo },
    fiveYearTargetMet: span >= FIVE_YEARS, note: span >= FIVE_YEARS ? 'five years of stored market history' : `only ${(span / (365 * DAY)).toFixed(2)} years of reliable stored history are stored: the backtest covers exactly that period, not five years` };
}

async function loadRange(env: E, symbol: string, tf: Timeframe, fromTs: number, toTs: number): Promise<Candle[]> {
  const rows = (await env.DB.prepare('SELECT ts,o,h,l,c,v FROM candles WHERE symbol=? AND tf=? AND source=? AND closed=1 AND ts BETWEEN ? AND ? ORDER BY ts').bind(symbol, tf, primarySource(symbol), fromTs, toTs).all<{ ts: number; o: number; h: number; l: number; c: number; v: number | null }>()).results;
  const out: Candle[] = []; let prev = -1;
  for (const r of rows) { if (r.ts === prev) continue; prev = r.ts; out.push({ symbol, tf, ts: r.ts, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v ?? undefined, source: primarySource(symbol), closed: true }); }   // duplicate guard
  return out;
}

/** One cron tick: advance the oldest RUNNING backtest for at most `budgetMs`, checkpointing as it goes. A crash or CPU-limit kill loses at most the work since the last checkpoint. */
export async function backtestTick(env: E, budgetMs = Number(env.BACKTEST_BUDGET_MS) > 0 ? Number(env.BACKTEST_BUDGET_MS) : 20000, now = Math.floor(Date.now() / 1000)): Promise<{ ran: boolean; id?: string; bars?: number; status?: string }> {
  const run = await env.DB.prepare('SELECT * FROM backtest_runs WHERE status=\'RUNNING\' ORDER BY created_at LIMIT 1').first<Record<string, any>>();
  if (!run) return { ran: false };
  const started = Date.now(), deadline = started + budgetMs; let bars = 0;
  try {
    const p = JSON.parse(run.params_json) as { spread: number; slippage: number; sessions: string[] | null; maxHoldBars: number; staleToleranceSeconds: number; cfg: SignalConfig };
    const params: BtParams = { symbol: run.symbol, cfg: { ...DEFAULT_SIGNAL, ...p.cfg }, spread: p.spread, slippage: p.slippage, sessions: p.sessions, maxHoldBars: p.maxHoldBars, staleToleranceSeconds: p.staleToleranceSeconds };
    const horizon = TRACK_HORIZON_BARS(params.cfg, params.maxHoldBars); const memo = new Map<string, TfView>();
    let cursor: number = run.cursor_ts, done = false;
    while (Date.now() < deadline) {
      const chunkEnd = Math.min(run.to_ts, cursor + CHUNK * TF_SECONDS.M5);
      const [m5, m15, h1] = await Promise.all([loadRange(env, run.symbol, 'M5', cursor - (WINDOW.M5 + 5) * TF_SECONDS.M5, chunkEnd + horizon * TF_SECONDS.M5), loadRange(env, run.symbol, 'M15', cursor - (WINDOW.M15 + 5) * TF_SECONDS.M15, chunkEnd), loadRange(env, run.symbol, 'H1', cursor - (WINDOW.H1 + 5) * TF_SECONDS.H1, chunkEnd)]);
      const rec = (await env.DB.prepare('SELECT zone_id, candle_ts, direction, entry_high, closed_at FROM backtest_trades WHERE run_id=? AND candle_ts>=? AND candle_ts<?').bind(run.id, cursor - RECENT_SECONDS, cursor).all<{ zone_id: string; candle_ts: number; direction: 'BUY' | 'SELL'; entry_high: number; closed_at: number | null }>()).results
        .map((r) => ({ zoneId: r.zone_id, candleTs: r.candle_ts, direction: r.direction, entryPrice: r.entry_high, closedAt: r.closed_at }));
      const stats: BarStats = { analysed: 0, noTrade: 0, skippedSession: 0, dataNotOk: 0 };
      const r = analyseBars(m5, m15, h1, cursor, chunkEnd, params, rec, memo, deadline, stats); bars += stats.analysed;
      const stmts = r.trades.map((t) => tradeInsert(env, run.id, t));
      const stoppedAt = r.nextTs;                     // set when the deadline hit mid-chunk
      cursor = stoppedAt ?? chunkEnd + TF_SECONDS.M5;
      if (stoppedAt == null && chunkEnd >= run.to_ts) done = true;
      stmts.push(env.DB.prepare('UPDATE backtest_runs SET cursor_ts=?, bars_done=bars_done+?, ms_total=ms_total+? WHERE id=? AND status=\'RUNNING\' AND cursor_ts<=?').bind(cursor, stats.analysed, Date.now() - started, run.id, cursor));
      for (let k = 0; k < stmts.length; k += 80) await env.DB.batch(stmts.slice(k, k + 80));
      if (done) break;
      if (stoppedAt != null) break;
      run.cursor_ts = cursor;
    }
    if (done) await env.DB.prepare('UPDATE backtest_runs SET status=\'DONE\', finished_at=? WHERE id=? AND status=\'RUNNING\'').bind(now, run.id).run();
    return { ran: true, id: run.id, bars, status: done ? 'DONE' : 'RUNNING' };
  } catch (e) {
    await env.DB.prepare('UPDATE backtest_runs SET status=\'FAILED\', error=?, finished_at=? WHERE id=?').bind(String((e as Error)?.message ?? e).slice(0, 300), now, run.id).run();
    return { ran: true, id: run.id, bars, status: 'FAILED' };
  }
}

function tradeInsert(env: E, runId: string, t: BtTrade) {
  return env.DB.prepare(`INSERT OR IGNORE INTO backtest_trades(run_id,id,candle_ts,created_at,direction,tf,entry_type,entry_high,sl,tp1,tp2,tp3,rr,zone_id,pattern,side,zone_tf,state,max_tp,entry_ts,closed_at,r,ambiguous,notes)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(runId, t.id, t.candleTs, t.createdAt, t.direction, t.tf, t.entryType, t.entryHigh, t.sl, t.tp1, t.tp2, t.tp3, t.rr, t.zoneId, t.pattern, t.side, t.zoneTf, t.state, t.maxTp, t.entryTs, t.closedAt, t.r, t.ambiguous ? 1 : 0, t.notes);
}

const rowToTrade = (r: Record<string, any>): BtTrade => ({ id: r.id, candleTs: r.candle_ts, createdAt: r.created_at, direction: r.direction, tf: r.tf, entryType: r.entry_type, entryHigh: r.entry_high, sl: r.sl, tp1: r.tp1, tp2: r.tp2, tp3: r.tp3, rr: r.rr,
  zoneId: r.zone_id, pattern: r.pattern ?? '', side: r.side ?? '', zoneTf: r.zone_tf ?? '', state: r.state, maxTp: r.max_tp, entryTs: r.entry_ts, closedAt: r.closed_at, r: r.r, ambiguous: !!r.ambiguous, notes: r.notes ?? '' });

export async function listRuns(env: E) {
  return (await env.DB.prepare('SELECT id,status,symbol,req_from,req_to,from_ts,to_ts,cursor_ts,bars_done,ms_total,error,created_at,finished_at FROM backtest_runs ORDER BY created_at DESC LIMIT 50').all()).results;
}
export async function getRun(env: E, id: string) {
  const r = await env.DB.prepare('SELECT * FROM backtest_runs WHERE id=?').bind(id).first<Record<string, any>>(); if (!r) return null;
  const trades = (await env.DB.prepare('SELECT * FROM backtest_trades WHERE run_id=? ORDER BY candle_ts LIMIT 20000').bind(id).all()).results.map(rowToTrade);
  const params = JSON.parse(r.params_json); const total = Math.max(1, r.to_ts - r.from_ts), doneFrac = Math.min(1, Math.max(0, (r.cursor_ts - r.from_ts) / total));
  const msPerBar = r.bars_done ? r.ms_total / r.bars_done : null; const barsLeft = Math.max(0, Math.round((r.to_ts - r.cursor_ts) / TF_SECONDS.M5));
  return { id: r.id, status: r.status, symbol: r.symbol, error: r.error, createdAt: r.created_at, finishedAt: r.finished_at, range: { from: r.from_ts, to: r.to_ts, requestedFrom: r.req_from, requestedTo: r.req_to },
    progress: { fraction: doneFrac, barsDone: r.bars_done, msPerBar: msPerBar == null ? null : Number(msPerBar.toFixed(2)), etaMinutesAtBudget: msPerBar == null || r.status !== 'RUNNING' ? null : Number(((barsLeft * msPerBar) / 60000).toFixed(1)) },
    params: { ...params, cfg: undefined, effective: { minRr: params.cfg.minRr, tpRr: params.cfg.tpRr, marketMaxCtx: params.cfg.marketMaxCtx, expiryBars: params.cfg.expiryBars, slFixedDistance: params.cfg.slFixedDistance, slFixedPct: params.cfg.slFixedPct } },
    dataQuality: JSON.parse(r.data_json), partial: r.status !== 'DONE', summary: summarize(trades, r.from_ts, r.to_ts, { isDays: params.isDays, oosDays: params.oosDays }), tradeCount: trades.length };
}
export async function listTrades(env: E, id: string, limit = 200, before?: number) {
  const q = before ? 'SELECT * FROM backtest_trades WHERE run_id=? AND candle_ts<? ORDER BY candle_ts DESC LIMIT ?' : 'SELECT * FROM backtest_trades WHERE run_id=? ORDER BY candle_ts DESC LIMIT ?';
  const rows = (await (before ? env.DB.prepare(q).bind(id, before, limit) : env.DB.prepare(q).bind(id, limit)).all()).results; return rows.map(rowToTrade);
}
export async function cancelRun(env: E, id: string, now = Math.floor(Date.now() / 1000)): Promise<boolean> {
  const r = await env.DB.prepare('UPDATE backtest_runs SET status=\'CANCELLED\', finished_at=? WHERE id=? AND status=\'RUNNING\'').bind(now, id).run(); return (r.meta?.changes ?? 0) > 0;
}
