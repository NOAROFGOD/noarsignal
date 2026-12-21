import { primarySource, profile } from '../symbols.ts';
import { TF_SECONDS, type Candle, type Env, type Timeframe } from '../types.ts';
import { DEFAULT_CFG, type EngineCfg, type SymbolRules } from '../engine/noar.ts';
import { varsFor, buildRules, parseEngineCfg } from '../engine/config.ts';
import { findGaps, isWeekendClosure, normalizeSymbol } from '../lib/candles.ts';
import { analyseRange, horizonBars, RECENT_SECONDS, type BarStats, type BtParams, type BtTrade, type Recent } from './sim.ts';
import { summarize } from './summary.ts';
import { WINDOW } from '../pipeline.ts';
import type { SigRow } from '../lib/analytics.ts';

type E = Pick<Env, 'DB'> & Record<string, unknown>;
const DAY = 86400, FIVE_YEARS = 5 * 365 * DAY;
/** Whitelist of rule parameters a run may override. Anything else is refused. */
const OVERRIDE_KEYS = ['minScore', 'zoneCool', 'holdBars', 'ctHoldBars', 'ctMinZone', 'chaseAtr', 'maxCostR', 'minRoomTp1'] as const;   // minRoomTp1 = MIN_ROOM_TP1 (gold: room to the next opposing zone, in TP1 distances)
const CHUNK = 2000, MAX_RUNS = 20;   // bars analysed per step; a tick keeps stepping until its time budget is spent
/** Backtest trades live in `signals` with origin BACKTEST (History and Analytics read them like any other signal) and are never mixed with LIVE / PAPER numbers. */
export const btZone = (symbol: string) => `${symbol}:BT`;

export interface StartInput { symbol?: unknown; from?: unknown; to?: unknown; spread?: unknown; slippage?: unknown; sessions?: unknown; overrides?: unknown; isDays?: unknown; oosDays?: unknown }
const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

export async function startBacktest(env: E, input: StartInput, now = Math.floor(Date.now() / 1000)): Promise<{ ok: true; id: string; run: unknown } | { ok: false; error: string }> {
  const symbol = typeof input.symbol === 'string' ? normalizeSymbol(input.symbol) : null; if (!symbol) return { ok: false, error: 'need symbol' };
  const prof = profile(symbol);
  const spread = input.spread == null ? prof.btSpread : num(input.spread), slippage = input.slippage == null ? prof.btSlippage : num(input.slippage);
  if (spread == null || spread < 0 || slippage == null || slippage < 0) return { ok: false, error: 'spread and slippage must be numbers >= 0 (price units)' };
  const isDays = input.isDays == null ? 30 : num(input.isDays), oosDays = input.oosDays == null ? 14 : num(input.oosDays);
  if (!isDays || !oosDays || !Number.isInteger(isDays) || !Number.isInteger(oosDays) || isDays < 7 || oosDays < 7) return { ok: false, error: 'isDays and oosDays must be integers >= 7' };
  let sessions: string[] | null = null;
  if (input.sessions != null) { const ok = ['Asia', 'London', 'London/NY', 'New York', 'Late NY']; if (!Array.isArray(input.sessions) || input.sessions.some((s) => !ok.includes(s as string))) return { ok: false, error: `sessions must be a subset of ${ok.join(', ')}` }; sessions = input.sessions as string[]; }
  const avail = await env.DB.prepare('SELECT MIN(ts) AS a, MAX(ts) AS b, COUNT(*) AS n FROM candles WHERE symbol=? AND tf=\'M5\' AND source=? AND closed=1').bind(symbol, primarySource(symbol)).first<{ a: number | null; b: number | null; n: number }>();
  if (!avail?.a || !avail.b || avail.n < 300) return { ok: false, error: 'not enough stored M5 history to backtest (need at least 300 closed candles)' };
  const lastClose = (await env.DB.prepare('SELECT c FROM candles WHERE symbol=? AND tf=\'M5\' AND source=? AND closed=1 ORDER BY ts DESC LIMIT 1').bind(symbol, primarySource(symbol)).first<{ c: number }>())!.c;
  const vars = varsFor(symbol, env as unknown as Record<string, string | undefined>);
  const cfg: EngineCfg = { ...parseEngineCfg(vars) };
  const ov: Record<string, number> = {};
  if (input.overrides != null) {
    if (typeof input.overrides !== 'object' || Array.isArray(input.overrides)) return { ok: false, error: 'overrides must be an object' };
    for (const [k, v] of Object.entries(input.overrides as Record<string, unknown>)) {
      if (!(OVERRIDE_KEYS as readonly string[]).includes(k)) return { ok: false, error: `override "${k}" is not allowed (allowed: ${OVERRIDE_KEYS.join(', ')})` };
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return { ok: false, error: `override ${k} must be a number >= 0` };
      ov[k] = v; if (k !== 'minRoomTp1') (cfg as unknown as Record<string, unknown>)[k] = v;
    }
  }
  const rules: SymbolRules = { ...buildRules(symbol, { ...vars, COST_SPREAD: String(spread), COST_SLIPPAGE: String(slippage), ...(ov.minRoomTp1 != null ? { MIN_ROOM_TP1: String(ov.minRoomTp1) } : {}) }, lastClose) };
  const reqFrom = input.from == null ? avail.a : num(input.from), reqTo = input.to == null ? avail.b : num(input.to);
  if (reqFrom == null || reqTo == null || reqFrom >= reqTo) return { ok: false, error: 'from/to must be UTC seconds with from < to' };
  const from = Math.max(reqFrom, avail.a), to = Math.min(reqTo, avail.b);
  if (from >= to) return { ok: false, error: 'the requested range has no stored data' };
  const dq = await dataQuality(env, symbol, from, to, reqFrom, reqTo);
  const first = await env.DB.prepare('SELECT MIN(ts) AS ts FROM candles WHERE symbol=? AND tf=\'M5\' AND source=? AND closed=1 AND ts>=?').bind(symbol, primarySource(symbol), from).first<{ ts: number }>();
  const id = `bt-${now}-${Math.random().toString(36).slice(2, 7)}`;
  const params = { spread, slippage, sessions, overrides: ov, isDays, oosDays, maxHoldBars: Number(env.MAX_TRACK_BARS) > 0 ? Number(env.MAX_TRACK_BARS) : 288, cfg, rules, excluded: 'feed-discrepancy gate not simulated; swaps/partial fills not modelled' };
  // A new run replaces the previous BACKTEST trades of this symbol, so the history always shows ONE consistent run.
  await env.DB.batch([
    env.DB.prepare('DELETE FROM signal_events WHERE signal_id IN (SELECT id FROM signals WHERE origin=\'BACKTEST\' AND symbol=?)').bind(symbol),
    env.DB.prepare('DELETE FROM signals WHERE origin=\'BACKTEST\' AND symbol=?').bind(symbol),
    env.DB.prepare('INSERT OR IGNORE INTO zones(id,symbol,tf,pattern,side,top,bottom,base_count,departure_strength,formed_ts,touch_count,status,strategy_version) VALUES(?,?,\'M15\',\'DBR\',\'DEMAND\',0,0,0,0,?,0,\'ACTIVE\',?)').bind(btZone(symbol), symbol, now, cfg.version),
    env.DB.prepare('INSERT INTO backtest_runs(id,status,symbol,params_json,req_from,req_to,from_ts,to_ts,cursor_ts,data_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').bind(id, 'RUNNING', symbol, JSON.stringify(params), reqFrom, reqTo, from, to, first!.ts, JSON.stringify(dq), now),
  ]);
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
    const p = JSON.parse(run.params_json) as { spread: number; slippage: number; sessions: string[] | null; maxHoldBars: number; cfg: EngineCfg; rules: SymbolRules };
    const params: BtParams = { symbol: run.symbol, cfg: { ...DEFAULT_CFG, ...p.cfg }, rules: p.rules, spread: p.spread, slippage: p.slippage, sessions: p.sessions, maxHoldBars: p.maxHoldBars };
    const horizon = horizonBars(params.maxHoldBars);
    let cursor: number = run.cursor_ts, done = false;
    let recent: Recent[] = (await env.DB.prepare('SELECT candle_ts, direction, entry_high, closed_at, json_extract(details_json,\'$.zmid\') AS zmid FROM signals WHERE origin=\'BACKTEST\' AND symbol=? AND candle_ts>=? AND candle_ts<?').bind(run.symbol, cursor - RECENT_SECONDS, cursor).all<{ candle_ts: number; direction: 'BUY' | 'SELL'; entry_high: number; closed_at: number | null; zmid: number | null }>()).results
      .map((r) => ({ zmid: r.zmid ?? 0, candleTs: r.candle_ts, direction: r.direction, entryPrice: r.entry_high, closedAt: r.closed_at }));
    while (Date.now() < deadline) {
      const chunkEnd = Math.min(run.to_ts, cursor + CHUNK * TF_SECONDS.M5);
      const candles = await loadRange(env, run.symbol, 'M5', cursor - (WINDOW.M5 + 5) * TF_SECONDS.M5, chunkEnd + horizon * TF_SECONDS.M5);
      const stats: BarStats = { analysed: 0, noTrade: 0, skippedSession: 0 };
      const r = analyseRange(candles, cursor, chunkEnd, params, recent, deadline, stats); bars += stats.analysed;
      const stmts = r.trades.map((t) => tradeInsert(env, run.symbol, t));
      const stoppedAt = r.nextTs;                     // set when the deadline hit mid-chunk
      cursor = stoppedAt ?? chunkEnd + TF_SECONDS.M5;
      if (stoppedAt == null && chunkEnd >= run.to_ts) done = true;
      stmts.push(env.DB.prepare('UPDATE backtest_runs SET cursor_ts=?, bars_done=bars_done+?, ms_total=ms_total+? WHERE id=? AND status=\'RUNNING\' AND cursor_ts<=?').bind(cursor, stats.analysed, Date.now() - started, run.id, cursor));
      for (let k = 0; k < stmts.length; k += 80) await env.DB.batch(stmts.slice(k, k + 80));
      if (done || stoppedAt != null) break;
    }
    if (done) await env.DB.prepare('UPDATE backtest_runs SET status=\'DONE\', finished_at=? WHERE id=? AND status=\'RUNNING\'').bind(now, run.id).run();
    return { ran: true, id: run.id, bars, status: done ? 'DONE' : 'RUNNING' };
  } catch (e) {
    await env.DB.prepare('UPDATE backtest_runs SET status=\'FAILED\', error=?, finished_at=? WHERE id=?').bind(String((e as Error)?.message ?? e).slice(0, 300), now, run.id).run();
    return { ran: true, id: run.id, bars, status: 'FAILED' };
  }
}

function tradeInsert(env: E, symbol: string, t: BtTrade) {
  const s = t.sig, z = s.zone;
  const details = JSON.stringify({ rrTargets: s.rrTargets, slDistance: s.slDistance, entryPrice: s.entryPrice, counterTrend: s.counterTrend, maxHoldBars: s.maxHoldBars, setup: s.setup, strat: s.strat, grade: s.grade, score: s.score, zmid: s.zmid, zone: z, trend: s.trend, r: t.r, ambiguous: t.ambiguous, notes: t.notes });
  return env.DB.prepare(`INSERT OR IGNORE INTO signals(id,symbol,direction,tf,entry_type,entry_low,entry_high,sl,tp1,tp2,tp3,rr,pa_explanation,sd_explanation,mtf_explanation,zone_id,strategy_version,ai_model,state,origin,
      invalidation_conditions,created_at,expires_at,candle_ts,zone_tf,trailing_json,risk_json,cautions_json,details_json,tracked_until,current_sl,entry_ts,max_tp,closed_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(s.id, symbol, s.direction, s.tf, s.entryType, s.entryLow, s.entryHigh, s.sl, s.tp1, s.tp2, s.tp3, s.rr, s.paExplanation, s.sdExplanation, s.mtfExplanation, btZone(symbol), s.strategyVersion, null, t.state, 'BACKTEST',
      JSON.stringify(s.invalidationConditions), s.createdAt, s.expiresAt, s.candleTs, s.zoneTf, null, null, JSON.stringify(s.cautions), details, t.trackedUntil, t.currentSl, t.entryTs, t.maxTp, t.closedAt);
}

export async function listRuns(env: E) {
  return (await env.DB.prepare('SELECT id,status,symbol,req_from,req_to,from_ts,to_ts,cursor_ts,bars_done,ms_total,error,created_at,finished_at FROM backtest_runs ORDER BY created_at DESC LIMIT 50').all()).results;
}
/** The signal rows of one run (its symbol's BACKTEST signals inside the run's range), shaped for the analytics code. */
async function runRows(env: E, symbol: string, from: number, to: number): Promise<SigRow[]> {
  const rows = (await env.DB.prepare(`SELECT s.id,s.symbol,s.tf,s.direction,s.entry_type,s.entry_high,s.sl,s.tp1,s.rr,s.state,s.max_tp,s.entry_ts,s.created_at,json_extract(s.details_json,'$.r') AS r,json_extract(s.details_json,'$.ambiguous') AS amb
    FROM signals s WHERE s.origin='BACKTEST' AND s.symbol=? AND s.candle_ts>=? AND s.candle_ts<=? ORDER BY s.created_at LIMIT 100000`).bind(symbol, from, to).all<Record<string, any>>()).results;
  return rows.map((r) => { const o: SigRow & { ambiguous?: boolean } = { id: r.id, symbol: r.symbol, tf: r.tf, direction: r.direction, entry_type: r.entry_type, entry_high: r.entry_high, sl: r.sl, tp1: r.tp1, rr: r.rr, state: r.state, max_tp: r.max_tp, entry_ts: r.entry_ts, created_at: r.created_at, ambiguous: !!r.amb }; if (r.r != null) o.r = r.r; return o; });
}
export async function getRun(env: E, id: string) {
  const r = await env.DB.prepare('SELECT * FROM backtest_runs WHERE id=?').bind(id).first<Record<string, any>>(); if (!r) return null;
  const rows = await runRows(env, r.symbol, r.from_ts, r.to_ts);
  const params = JSON.parse(r.params_json); const total = Math.max(1, r.to_ts - r.from_ts), doneFrac = Math.min(1, Math.max(0, (r.cursor_ts - r.from_ts) / total));
  const msPerBar = r.bars_done ? r.ms_total / r.bars_done : null; const barsLeft = Math.max(0, Math.round((r.to_ts - r.cursor_ts) / TF_SECONDS.M5));
  return { id: r.id, status: r.status, symbol: r.symbol, error: r.error, createdAt: r.created_at, finishedAt: r.finished_at, range: { from: r.from_ts, to: r.to_ts, requestedFrom: r.req_from, requestedTo: r.req_to },
    progress: { fraction: doneFrac, barsDone: r.bars_done, msPerBar: msPerBar == null ? null : Number(msPerBar.toFixed(2)), etaMinutesAtBudget: msPerBar == null || r.status !== 'RUNNING' ? null : Number(((barsLeft * msPerBar) / 60000).toFixed(1)) },
    params: { spread: params.spread, slippage: params.slippage, sessions: params.sessions, overrides: params.overrides, maxHoldBars: params.maxHoldBars, effective: { minScore: params.cfg.minScore, zoneCool: params.cfg.zoneCool, holdBars: params.cfg.holdBars, ctHoldBars: params.cfg.ctHoldBars, risk: params.rules.risk } },
    dataQuality: JSON.parse(r.data_json), partial: r.status !== 'DONE', summary: summarize(rows, r.from_ts, r.to_ts, { isDays: params.isDays, oosDays: params.oosDays }), tradeCount: rows.length };
}
export async function listTrades(env: E, id: string, limit = 200, before?: number) {
  const r = await env.DB.prepare('SELECT symbol,from_ts,to_ts FROM backtest_runs WHERE id=?').bind(id).first<{ symbol: string; from_ts: number; to_ts: number }>(); if (!r) return [];
  const q = `SELECT * FROM signals WHERE origin='BACKTEST' AND symbol=? AND candle_ts>=? AND candle_ts<=? ${before ? 'AND candle_ts<?' : ''} ORDER BY candle_ts DESC LIMIT ?`;
  return (await (before ? env.DB.prepare(q).bind(r.symbol, r.from_ts, r.to_ts, before, limit) : env.DB.prepare(q).bind(r.symbol, r.from_ts, r.to_ts, limit)).all()).results;
}
export async function cancelRun(env: E, id: string, now = Math.floor(Date.now() / 1000)): Promise<boolean> {
  const r = await env.DB.prepare('UPDATE backtest_runs SET status=\'CANCELLED\', finished_at=? WHERE id=? AND status=\'RUNNING\'').bind(now, id).run(); return (r.meta?.changes ?? 0) > 0;
}
