import { broadcast as hubBroadcast } from './lib/broadcast.ts';
import { TF_SECONDS, type AnalysisJob, type Candle, type Env, type Timeframe } from './types.ts';
import { buildViews, structureRows, type MtfViews } from './engine/mtf.ts';
import { DEFAULT_SD, fineTouches, zoneRow, type SDZone } from './engine/sd.ts';
import { DEFAULT_PA } from './engine/pa.ts';
import { generateSignal, parseRiskSpec, parseSignalConfig, STRATEGY_VERSION, type GenerationResult, type GeneratedSignal, type NoTrade, type SignalConfig } from './engine/signal.ts';
import { findGaps, isStale, isWeekendClosure } from './lib/candles.ts';
import { primarySource, symbolEnv, tickKey } from './symbols.ts';
import { analyzeChart } from './ai/vision-service.ts';
import type { VisionAssessment } from './ai/vision-check.ts';

/**
 * Candle-close analysis: load market-feed candles -> data-health gates -> PA/S&D/MTF -> deterministic signal or NO TRADE -> persist -> broadcast.
 * Every write is idempotent (queue retries and manual re-runs are safe). Only the primary feed's candles (Yahoo) are used; the cross-check feed is never mixed in.
 */
export const WINDOW: Record<Timeframe, number> = { M5: 1500, M15: 600, H1: 300 };   // ~5 days of M5; zones older than the M5 window are rejected (history incomplete)
const STRUCT_WINDOW_BARS = 30;      // structure rows are re-offered for the last 30 bars of each timeframe (INSERT OR IGNORE dedupes)
const RECENT_SIGNAL_SECONDS = 3 * 24 * 3600;

export interface RunOptions {
  origin?: 'LIVE' | 'PAPER';
  skipWallClock?: boolean;          // manual runs on historical candles
  now?: number;
  vision?: (env: Env, symbol: string, tf: Timeframe, asOfTs: number) => Promise<VisionAssessment>;
}
export interface RunResult { result: GenerationResult; inserted: boolean; strategyVersion: string; }

interface Row { ts: number; o: number; h: number; l: number; c: number; v: number | null }

async function loadCandles(env: Env, symbol: string, tf: Timeframe, lastOpenTs: number): Promise<Candle[]> {
  const rows = await env.DB.prepare('SELECT ts,o,h,l,c,v FROM candles WHERE symbol=? AND tf=? AND source=? AND closed=1 AND ts<=? ORDER BY ts DESC LIMIT ?')
    .bind(symbol, tf, primarySource(symbol), lastOpenTs, WINDOW[tf]).all<Row>();
  return rows.results.reverse().map((r) => ({ symbol, tf, ts: r.ts, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v ?? undefined, source: primarySource(symbol), closed: true }));
}

/** Per-timeframe freshness: the last closed candle may be at most one period + tolerance behind the analysed M5 close. (viewsFresh uses one tolerance for all timeframes, which does not fit H1.) */
export function staleViews(views: MtfViews, asOfTs: number, toleranceSeconds: number): Timeframe[] {
  const out: Timeframe[] = [];
  for (const tf of ['H1', 'M15', 'M5'] as Timeframe[]) {
    const last = views[tf].candles[views[tf].candles.length - 1];
    if (!last || asOfTs - (last.ts + TF_SECONDS[tf]) > TF_SECONDS[tf] + toleranceSeconds) out.push(tf);
  }
  return out;
}

export function m5Gaps(c: Candle[], symbol = 'XAUUSD'): number[] { return findGaps(c, 'M5').filter((t) => !isWeekendClosure(t, symbol)); }

async function persistContext(env: Env, symbol: string, views: MtfViews, asOfTs: number, strategyVersion: string, now: number): Promise<void> {
  const stmts: D1PreparedStatement[] = [];
  const ctxM5 = views.M5.pa.ctxRange;
  for (const tf of ['H1', 'M15', 'M5'] as Timeframe[]) {
    const v = views[tf]; const since = asOfTs - STRUCT_WINDOW_BARS * TF_SECONDS[tf];
    for (const r of structureRows(v.pa, symbol, tf, strategyVersion)) if (r.ts >= since)
      stmts.push(env.DB.prepare('INSERT OR IGNORE INTO structure_points(id,symbol,tf,kind,direction,price,ts,strategy_version) VALUES(?,?,?,?,?,?,?,?)')
        .bind(`${symbol}:${r.id}`, r.symbol, r.tf, r.kind, r.direction, r.price, r.ts, r.strategy_version));
    for (const z of v.zones) {
      if (z.status !== 'ACTIVE' && z.invalidatedTs != null && asOfTs - z.invalidatedTs > 7 * 86400) continue;      // do not keep rewriting old dead zones
      const ft = fineTouches(z, views.M5.candles, 'M5', v.pa.ctxRange || ctxM5);
      const row = zoneRow(z, symbol, strategyVersion);
      stmts.push(env.DB.prepare(
        `INSERT INTO zones(id,symbol,tf,pattern,side,top,bottom,base_count,departure_strength,formed_ts,touch_count,status,invalidated_ts,invalidation_reason,strategy_version)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET touch_count=excluded.touch_count, status=excluded.status, invalidated_ts=excluded.invalidated_ts, invalidation_reason=excluded.invalidation_reason`)
        .bind(`${symbol}:${row.id}`, row.symbol, row.tf, row.pattern, row.side, row.top, row.bottom, row.base_count, row.departure_strength, row.formed_ts,
          ft.touchCount, ft.invalidatedTs != null && row.status === 'ACTIVE' ? 'INVALIDATED' : row.status,
          ft.invalidatedTs != null && row.status === 'ACTIVE' ? ft.invalidatedTs : row.invalidated_ts,
          ft.invalidatedTs != null && row.status === 'ACTIVE' ? 'CLOSE_BEYOND_DISTAL_M5' : row.invalidation_reason, row.strategy_version));
      for (const t of ft.touches)
        stmts.push(env.DB.prepare('INSERT INTO zone_touches(zone_id,episode,first_ts,last_ts) VALUES(?,?,?,?) ON CONFLICT(zone_id,episode) DO UPDATE SET last_ts=excluded.last_ts')
          .bind(`${symbol}:${row.id}`, t.episode, t.firstTs, t.lastTs));
    }
  }
  for (let k = 0; k < stmts.length; k += 80) await env.DB.batch(stmts.slice(k, k + 80));
  void now;
}

/** Engine zone ids are timeframe-local; D1 ids are prefixed with the symbol. Signals reference the D1 id. */
const dbZoneId = (symbol: string, id: string) => `${symbol}:${id}`;

async function ensureStrategyVersion(env: Env, cfg: SignalConfig, now: number): Promise<void> {
  const params = JSON.stringify({ signal: cfg, sd: DEFAULT_SD, pa: DEFAULT_PA });
  await env.DB.prepare('INSERT OR IGNORE INTO strategy_versions(version,params_json,status,created_at) VALUES(?,?,\'ACTIVE\',?)').bind(cfg.strategyVersion, params, now).run();
}

async function saveSignal(env: Env, s: GeneratedSignal, symbolZoneId: string): Promise<boolean> {
  const details = JSON.stringify({ rrTargets: s.rrTargets, slDistance: s.slDistance, structureRoom: s.structureRoom, alternatives: s.alternatives, entryPrice: s.entryPrice, counterTrend: s.counterTrend, maxHoldBars: s.maxHoldBars, setup: s.setup, zoneStrength: s.zoneStrength });
  const res = await env.DB.batch([
    env.DB.prepare(
      `INSERT OR IGNORE INTO signals(id,symbol,direction,tf,entry_type,entry_low,entry_high,sl,tp1,tp2,tp3,rr,pa_explanation,sd_explanation,mtf_explanation,zone_id,strategy_version,ai_model,state,origin,
        invalidation_conditions,created_at,expires_at,candle_ts,zone_tf,trailing_json,risk_json,cautions_json,details_json)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(s.id, s.symbol, s.direction, s.tf, s.entryType, s.entryLow, s.entryHigh, s.sl, s.tp1, s.tp2, s.tp3, s.rr, s.paExplanation, s.sdExplanation, s.mtfExplanation,
        symbolZoneId, s.strategyVersion, s.aiModel, s.state, s.origin, JSON.stringify(s.invalidationConditions), s.createdAt, s.expiresAt, s.candleTs, s.zoneTf,
        JSON.stringify(s.trailing), s.risk ? JSON.stringify(s.risk) : null, JSON.stringify(s.cautions), details),
    env.DB.prepare(
      `INSERT INTO signal_events(signal_id,from_state,to_state,price,ts,note)
       SELECT ?,NULL,'CONFIRMED',?,?,? WHERE NOT EXISTS (SELECT 1 FROM signal_events WHERE signal_id=? AND to_state='CONFIRMED')`)
      .bind(s.id, s.entryPrice, s.createdAt, `${s.entryType} ${s.direction} confirmed on M5 close`, s.id),
  ]);
  return (res[0].meta?.changes ?? 0) > 0;
}

async function saveNoTrade(env: Env, r: NoTrade, now: number): Promise<void> {
  await env.DB.prepare('INSERT OR IGNORE INTO no_trade_log(symbol,candle_ts,reason_code,reason_text,strategy_version,created_at,stage,details_json) VALUES(?,?,?,?,?,?,?,?)')
    .bind(r.symbol, r.candleTs, r.code, r.reason.slice(0, 500), r.strategyVersion, now, r.stage, JSON.stringify(r.candidates.slice(0, 12))).run();
}

async function broadcast(env: Env, channel: 'candle_close' | 'signal' | 'system', type: string, dedupeKey: string, data: unknown): Promise<void> {
  await hubBroadcast(env, { channel, type, dedupeKey, data });   // never throws: the record is already saved; clients recover via cursor / REST
}

export async function runAnalysis(env: Env, job: AnalysisJob, opts: RunOptions = {}): Promise<RunResult> {
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const senv = symbolEnv(env, job.symbol) as unknown as Record<string, string | undefined>;   // digits, SL bounds and contract figures are per symbol; gold keeps the plain vars
  const cfg = parseSignalConfig(senv);
  const risk = parseRiskSpec(senv);
  const origin = opts.origin ?? 'LIVE'; const asOfTs = job.candleTs + TF_SECONDS.M5;
  const stale = Number(env.STALE_CANDLE_SECONDS) || 90;

  const [m5, m15, h1] = await Promise.all([loadCandles(env, job.symbol, 'M5', job.candleTs), loadCandles(env, job.symbol, 'M15', asOfTs - TF_SECONDS.M15), loadCandles(env, job.symbol, 'H1', asOfTs - TF_SECONDS.H1)]);
  const views = buildViews({ M5: m5, M15: m15, H1: h1 }, asOfTs);

  // ---- data-health verdict (any failure suspends new signals; nothing is substituted) ----
  let data: { ok: boolean; code?: string; reason?: string } = { ok: true };
  const lastM5 = m5[m5.length - 1];
  if (!lastM5 || lastM5.ts !== job.candleTs) data = { ok: false, code: 'MISSING_CANDLE', reason: 'the closed M5 candle for this analysis is not in the database' };
  else if (!opts.skipWallClock && isStale(lastM5.ts, 'M5', now, stale)) data = { ok: false, code: 'STALE_DATA', reason: 'Latest market candle is stale; signals suspended.' };
  else {
    const st = staleViews(views, asOfTs, stale);
    if (st.length) data = { ok: false, code: 'STALE_DATA', reason: `${st.join(', ')} candles are behind: signals suspended` };
    else {
      const disc = await env.DB.prepare('SELECT COUNT(*) AS n FROM feed_discrepancies WHERE symbol=? AND resolved=0').bind(job.symbol).first<{ n: number }>();
      if ((disc?.n ?? 0) > 0) data = { ok: false, code: 'FEED_DISCREPANCY', reason: 'unresolved primary / cross-check feed discrepancy: signals suspended until resolved' };
    }
  }

  const spreadRow = await env.DB.prepare('SELECT value_json FROM settings WHERE key=?').bind(tickKey(job.symbol)).first<{ value_json: string }>();
  let spread: number | undefined;
  try { const t = spreadRow ? JSON.parse(spreadRow.value_json) as { spread: number; sentAt: number } : null; if (t && Number.isFinite(t.spread) && t.spread >= 0 && Math.abs(t.sentAt - asOfTs) <= 120) spread = t.spread; } catch { /* unknown spread is disclosed as a caution */ }

  const recent = await env.DB.prepare('SELECT zone_id, candle_ts FROM signals WHERE symbol=? AND origin=? AND candle_ts>=?').bind(job.symbol, origin, asOfTs - RECENT_SIGNAL_SECONDS).all<{ zone_id: string; candle_ts: number }>();
  const prefix = `${job.symbol}:`;
  const recentSignals = recent.results.filter((r) => r.candle_ts !== job.candleTs).map((r) => ({ zoneId: r.zone_id.startsWith(prefix) ? r.zone_id.slice(prefix.length) : r.zone_id, candleTs: r.candle_ts }));

  // Discipline input: signals that are still alive (pending, active, or past TP1/TP2). The engine refuses to average into them or stack on their zone.
  const alive = await env.DB.prepare(`SELECT zone_id, direction, entry_high FROM signals WHERE symbol=? AND origin=? AND candle_ts<>? AND state IN ('CONFIRMED','ACTIVE','TP1_HIT','TP2_HIT')`).bind(job.symbol, origin, job.candleTs).all<{ zone_id: string; direction: 'BUY' | 'SELL'; entry_high: number }>();
  const openSignals = alive.results.map((r) => ({ zoneId: r.zone_id.startsWith(prefix) ? r.zone_id.slice(prefix.length) : r.zone_id, direction: r.direction, entryPrice: r.entry_high }));

  const base = { symbol: job.symbol, views, asOfTs, spread, data, recentSignals, openSignals, origin, risk, cfg, m5Gaps: m5Gaps(m5, job.symbol) } as const;
  let result = generateSignal(base);
  const aiFailures: Array<{ tf: Timeframe; reason: string }> = [];

  // Vision is consulted only for a deterministic candidate (cost control) and can only add caution or veto.
  if (result.kind === 'SIGNAL' && env.MODEL_VISION) {
    const run = opts.vision ?? analyzeChart; const vision: Partial<Record<Timeframe, VisionAssessment>> = {};
    for (const tf of new Set<Timeframe>(['M5', result.zoneTf])) {
      try { const a = await run(env, job.symbol, tf, asOfTs); vision[tf] = a; if (a.status === 'UNAVAILABLE') aiFailures.push({ tf, reason: a.reason ?? 'vision model unavailable' }); }
      catch (e) { console.error('vision failed', e); aiFailures.push({ tf, reason: 'vision call threw' }); }
    }
    result = generateSignal({ ...base, vision, aiModel: env.MODEL_VISION });
  }

  await ensureStrategyVersion(env, cfg, now);
  if (data.ok) await persistContext(env, job.symbol, views, asOfTs, cfg.strategyVersion, now);   // never write structure/zone state derived from unreliable data

  let inserted = false;
  if (result.kind === 'SIGNAL') {
    inserted = await saveSignal(env, result, dbZoneId(job.symbol, result.zoneId));
    // Broadcast even when the row already existed: a retry after a failed broadcast must still reach clients. The hub drops repeated dedupeKeys.
    await broadcast(env, 'signal', 'signal_confirmed', `signal:${result.id}`, { ...result, zoneId: dbZoneId(job.symbol, result.zoneId) });
  } else await saveNoTrade(env, result, now);
  await broadcast(env, 'candle_close', 'analysis', `analysis:${job.symbol}:${job.candleTs}:${origin}`,
    result.kind === 'SIGNAL' ? { symbol: job.symbol, candleTs: job.candleTs, result: 'SIGNAL', signalId: result.id, direction: result.direction }
      : { symbol: job.symbol, candleTs: job.candleTs, result: 'NO_TRADE', code: result.code, stage: result.stage, reason: result.reason });
  // AI trouble is reported on the system channel (notification 'AI analysis failure'); the deterministic result above is unaffected.
  for (const f of aiFailures) await broadcast(env, 'system', 'ai_status', `ai:${job.symbol}:${asOfTs}:${f.tf}:${origin}`,
    { status: 'FAILED', symbol: job.symbol, candleTs: job.candleTs, tf: f.tf, reason: f.reason.slice(0, 200) });
  return { result, inserted, strategyVersion: cfg.strategyVersion };
}

export { STRATEGY_VERSION };
export type { SDZone };
