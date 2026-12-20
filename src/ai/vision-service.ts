import { primarySource } from '../symbols.ts';
import { TF_SECONDS, type Candle, type Env, type Timeframe } from '../types.ts';
import { analyzeStructure } from '../engine/pa.ts';
import { analyzeZones } from '../engine/sd.ts';
import { crossCheck, rejected, unavailable, type VisionAssessment } from './vision-check.ts';
import { DEFAULT_VISION, runVision, type VisionConfig } from './vision.ts';
import { PROMPT_VERSION } from './vision-schema.ts';

export function visionConfig(env: Env): VisionConfig {
  const num = (v: string | undefined, d: number) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };
  return { ...DEFAULT_VISION, model: env.MODEL_VISION ?? '',
    minConfidence: num(env.VISION_MIN_CONFIDENCE, DEFAULT_VISION.minConfidence), timeoutMs: num(env.VISION_TIMEOUT_MS, DEFAULT_VISION.timeoutMs) };
}

/**
 * AI reading of one timeframe's recent candles as of an M5 close. Cached per candle (a model call is never repeated).
 * Returns an assessment in every case; failures become REJECTED / UNAVAILABLE, never invented content.
 */
export async function analyzeChart(env: Env, symbol: string, tf: Timeframe, asOfTs: number): Promise<VisionAssessment> {
  const cfg = visionConfig(env); const sec = TF_SECONDS[tf];
  const candleTs = Math.floor(asOfTs / sec) * sec - sec;
  const now = Math.floor(Date.now() / 1000);
  if (!cfg.model) return unavailable(tf, 'MODEL_VISION not configured');

  const cached = await env.DB.prepare(
    'SELECT output_json, valid, error, status FROM ai_analyses WHERE kind=\'vision\' AND symbol=? AND tf=? AND candle_ts=? AND model=? AND prompt_version=?')
    .bind(symbol, tf, candleTs, cfg.model, PROMPT_VERSION).first<{ output_json: string | null; valid: number; error: string | null; status: string | null }>();
  if (cached?.output_json) { try { return JSON.parse(cached.output_json) as VisionAssessment; } catch { /* fall through and recompute */ } }

  const rows = await env.DB.prepare('SELECT ts,o,h,l,c,v FROM candles WHERE symbol=? AND tf=? AND source=? AND closed=1 AND ts<=? ORDER BY ts DESC LIMIT 300')
    .bind(symbol, tf, primarySource(symbol), candleTs).all<{ ts: number; o: number; h: number; l: number; c: number; v: number | null }>();
  const candles: Candle[] = rows.results.reverse().map((r) => ({ symbol, tf, ts: r.ts, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v ?? undefined, source: primarySource(symbol), closed: true }));
  if (!candles.length || candles[candles.length - 1].ts !== candleTs) return unavailable(tf, 'the closed candle for this analysis is missing');

  const t0 = Date.now();
  const res = await runVision((m, i) => env.AI.run(m as keyof AiModels, i as never) as Promise<unknown>, cfg,
    { symbol, tf, candleTs, asOfTs, candles });
  const latency = Date.now() - t0;

  let a: VisionAssessment;
  if (res.ok) a = crossCheck(res.output, { pa: analyzeStructure(candles), zones: analyzeZones(candles, tf).zones });
  else a = res.code === 'NOT_CONFIGURED' || res.code === 'STALE_DATA' || res.code === 'NO_CANDLES'
    ? unavailable(tf, `${res.code}: ${res.errors.join('; ')}`) : rejected(tf, `${res.code}: ${res.errors.join('; ').slice(0, 300)}`);

  // Cache only deterministic outcomes: a transient AI error/timeout must be retryable.
  const transient = !res.ok && (res.code === 'AI_ERROR' || res.code === 'TIMEOUT');
  if (!transient) {
    await env.DB.prepare('INSERT OR IGNORE INTO ai_analyses(id,symbol,tf,candle_ts,kind,model,input_ref,output_json,valid,error,latency_ms,created_at,prompt_version,status) VALUES(?,?,?,?,\'vision\',?,?,?,?,?,?,?,?,?)')
      .bind(crypto.randomUUID(), symbol, tf, candleTs, cfg.model, `candles:${tf}:${candleTs}`, JSON.stringify(a), res.ok ? 1 : 0, res.ok ? null : a.reason ?? null, latency, now, PROMPT_VERSION, a.status).run();
  }
  return a;
}
