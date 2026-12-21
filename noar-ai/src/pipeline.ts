import { broadcast as hubBroadcast } from './lib/broadcast.ts';
import { TF_SECONDS, type AnalysisJob, type Candle, type Env, type Timeframe } from './types.ts';
import { generateSignal, STRATEGY_VERSION, type GenerationResult, type GeneratedSignal, type NoTrade } from './engine/noar.ts';
import { varsFor, buildRules, parseEngineCfg } from './engine/config.ts';
import { isStale } from './lib/candles.ts';
import { primarySource, tickKey } from './symbols.ts';

/**
 * Candle-close analysis: load the stored M5 candles -> data-health gates -> NOAR engine (M15 / H1 / H4 are built from the M5 bars) -> signal or NO TRADE -> persist -> broadcast.
 * Every write is idempotent (queue retries and manual re-runs are safe). Only the primary feed's candles are used; the cross-check feed is never mixed in.
 */
export const WINDOW: Record<Timeframe, number> = { M5: 2400, M15: 600, H1: 300 };   // M5 2400 bars (~8 days) feed the engine; M15 / H1 are still stored for the charts
export const STRATEGY_PREFIX = 'noar-v7';                                          // statistics and discipline only ever look at signals of this strategy
const RECENT_SECONDS = 12 * TF_SECONDS.M5;                                          // zone cooldown looks back a handful of bars only

export interface RunOptions { origin?: 'LIVE' | 'PAPER'; skipWallClock?: boolean; now?: number }
export interface RunResult { result: GenerationResult; inserted: boolean; strategyVersion: string }
interface Row { ts: number; o: number; h: number; l: number; c: number; v: number | null }

export async function loadM5(env: Pick<Env, 'DB'>, symbol: string, lastOpenTs: number, limit = WINDOW.M5): Promise<Candle[]> {
  const rows = await env.DB.prepare('SELECT ts,o,h,l,c,v FROM candles WHERE symbol=? AND tf=\'M5\' AND source=? AND closed=1 AND ts<=? ORDER BY ts DESC LIMIT ?')
    .bind(symbol, primarySource(symbol), lastOpenTs, limit).all<Row>();
  return rows.results.reverse().map((r) => ({ symbol, tf: 'M5' as Timeframe, ts: r.ts, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v ?? undefined, source: primarySource(symbol), closed: true }));
}

/** Persist a signal. `signals.zone_id` references `zones`, so the signal's zone is stored first (a compact row: side, edges, strength). */
export async function saveSignal(env: Pick<Env, 'DB'>, s: GeneratedSignal): Promise<boolean> {
  const zid = `${s.symbol}:${s.zoneId}`, z = s.zone, demand = s.direction === 'BUY';
  const details = JSON.stringify({ rrTargets: s.rrTargets, slDistance: s.slDistance, entryPrice: s.entryPrice, counterTrend: s.counterTrend, maxHoldBars: s.maxHoldBars, setup: s.setup, strat: s.strat, grade: s.grade, score: s.score, zmid: s.zmid, zone: z, trend: s.trend });
  const res = await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO zones(id,symbol,tf,pattern,side,top,bottom,base_count,departure_strength,formed_ts,touch_count,status,strategy_version) VALUES(?,?,?,?,?,?,?,?,?,?,?,\'ACTIVE\',?)')
      .bind(zid, s.symbol, z.tf, demand ? 'DBR' : 'RBD', demand ? 'DEMAND' : 'SUPPLY', z.hi, z.lo, z.touches, z.strength, s.createdAt, 0, s.strategyVersion),
    env.DB.prepare(
      `INSERT OR IGNORE INTO signals(id,symbol,direction,tf,entry_type,entry_low,entry_high,sl,tp1,tp2,tp3,rr,pa_explanation,sd_explanation,mtf_explanation,zone_id,strategy_version,ai_model,state,origin,
        invalidation_conditions,created_at,expires_at,candle_ts,zone_tf,trailing_json,risk_json,cautions_json,details_json)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(s.id, s.symbol, s.direction, s.tf, s.entryType, s.entryLow, s.entryHigh, s.sl, s.tp1, s.tp2, s.tp3, s.rr, s.paExplanation, s.sdExplanation, s.mtfExplanation,
        zid, s.strategyVersion, null, s.state, s.origin, JSON.stringify(s.invalidationConditions), s.createdAt, s.expiresAt, s.candleTs, s.zoneTf, null, null, JSON.stringify(s.cautions), details),
    env.DB.prepare(
      `INSERT INTO signal_events(signal_id,from_state,to_state,price,ts,note)
       SELECT ?,NULL,'CONFIRMED',?,?,? WHERE NOT EXISTS (SELECT 1 FROM signal_events WHERE signal_id=? AND to_state='CONFIRMED')`)
      .bind(s.id, s.entryPrice, s.createdAt, `${s.direction} ${s.setup} confirmed on M5 close${s.counterTrend ? ' (counter-trend)' : ''}`, s.id),
  ]);
  return (res[1].meta?.changes ?? 0) > 0;
}

async function saveNoTrade(env: Pick<Env, 'DB'>, r: NoTrade, now: number): Promise<void> {
  await env.DB.prepare('INSERT OR IGNORE INTO no_trade_log(symbol,candle_ts,reason_code,reason_text,strategy_version,created_at,stage,details_json) VALUES(?,?,?,?,?,?,?,?)')
    .bind(r.symbol, r.candleTs, r.code, r.reason.slice(0, 500), r.strategyVersion, now, r.stage, '[]').run();
}

async function ensureStrategyVersion(env: Pick<Env, 'DB'>, cfg: unknown, rules: unknown, version: string, now: number): Promise<void> {
  await env.DB.prepare('INSERT OR IGNORE INTO strategy_versions(version,params_json,status,created_at) VALUES(?,?,\'ACTIVE\',?)').bind(version, JSON.stringify({ cfg, rules }), now).run();
}

async function broadcast(env: Env, channel: 'candle_close' | 'signal' | 'system', type: string, dedupeKey: string, data: unknown): Promise<void> {
  await hubBroadcast(env, { channel, type, dedupeKey, data });   // never throws: the record is already saved; clients recover via cursor / REST
}

export async function runAnalysis(env: Env, job: AnalysisJob, opts: RunOptions = {}): Promise<RunResult> {
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const vars = varsFor(job.symbol, env as unknown as Record<string, string | undefined>);
  const cfg = parseEngineCfg(vars), origin = opts.origin ?? 'LIVE', asOfTs = job.candleTs + TF_SECONDS.M5, stale = Number(env.STALE_CANDLE_SECONDS) || 90;
  const m5 = await loadM5(env, job.symbol, job.candleTs);
  const lastM5 = m5[m5.length - 1];
  const rules = buildRules(job.symbol, vars, lastM5?.c ?? 0);

  // ---- data-health verdict (any failure suspends new signals; nothing is substituted) ----
  let data: { ok: boolean; code?: string; reason?: string } = { ok: true };
  if (!lastM5 || lastM5.ts !== job.candleTs) data = { ok: false, code: 'MISSING_CANDLE', reason: 'the closed M5 candle for this analysis is not in the database' };
  else if (!opts.skipWallClock && isStale(lastM5.ts, 'M5', now, stale)) data = { ok: false, code: 'STALE_DATA', reason: 'Latest market candle is stale; signals suspended.' };
  else {
    const disc = await env.DB.prepare('SELECT COUNT(*) AS n FROM feed_discrepancies WHERE symbol=? AND resolved=0').bind(job.symbol).first<{ n: number }>();
    if ((disc?.n ?? 0) > 0) data = { ok: false, code: 'FEED_DISCREPANCY', reason: 'unresolved primary / cross-check feed discrepancy: signals suspended until resolved' };
  }

  const spreadRow = await env.DB.prepare('SELECT value_json FROM settings WHERE key=?').bind(tickKey(job.symbol)).first<{ value_json: string }>();
  let spread: number | undefined;
  try { const t = spreadRow ? JSON.parse(spreadRow.value_json) as { spread: number; sentAt: number } : null; if (t && Number.isFinite(t.spread) && t.spread >= 0 && Math.abs(t.sentAt - asOfTs) <= 120) spread = t.spread; } catch { /* unknown spread is disclosed as a caution */ }

  const recent = await env.DB.prepare(`SELECT candle_ts, json_extract(details_json,'$.zmid') AS zmid FROM signals WHERE symbol=? AND origin=? AND candle_ts>=? AND candle_ts<>? AND strategy_version LIKE '${STRATEGY_PREFIX}%'`)
    .bind(job.symbol, origin, asOfTs - RECENT_SECONDS, job.candleTs).all<{ candle_ts: number; zmid: number | null }>();
  const recentSignals = recent.results.filter((r) => r.zmid != null).map((r) => ({ zmid: r.zmid as number, candleTs: r.candle_ts }));
  // Signals that are still alive (pending, active, or past TP1 / TP2): the engine never hedges against them and never averages into them.
  const alive = await env.DB.prepare(`SELECT direction, entry_high FROM signals WHERE symbol=? AND origin=? AND candle_ts<>? AND state IN ('CONFIRMED','ACTIVE','TP1_HIT','TP2_HIT') AND strategy_version LIKE '${STRATEGY_PREFIX}%'`)
    .bind(job.symbol, origin, job.candleTs).all<{ direction: 'BUY' | 'SELL'; entry_high: number }>();
  const openSignals = alive.results.map((r) => ({ direction: r.direction, entryPrice: r.entry_high }));

  const result = generateSignal({ symbol: job.symbol, bars: m5, asOfTs, rules, cfg, spread, data, recentSignals, openSignals, origin });
  await ensureStrategyVersion(env, cfg, rules, cfg.version, now);

  let inserted = false;
  if (result.kind === 'SIGNAL') {
    inserted = await saveSignal(env, result);
    // Broadcast even when the row already existed: a retry after a failed broadcast must still reach clients. The hub drops repeated dedupeKeys.
    await broadcast(env, 'signal', 'signal_confirmed', `signal:${result.id}`, { ...result, zoneId: `${result.symbol}:${result.zoneId}` });
  } else await saveNoTrade(env, result, now);
  await broadcast(env, 'candle_close', 'analysis', `analysis:${job.symbol}:${job.candleTs}:${origin}`,
    result.kind === 'SIGNAL' ? { symbol: job.symbol, candleTs: job.candleTs, result: 'SIGNAL', signalId: result.id, direction: result.direction }
      : { symbol: job.symbol, candleTs: job.candleTs, result: 'NO_TRADE', code: result.code, stage: result.stage, reason: result.reason });
  return { result, inserted, strategyVersion: cfg.version };
}

export { STRATEGY_VERSION };
