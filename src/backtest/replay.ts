import { primarySource, profile } from '../symbols.ts';
import { TF_SECONDS, type Env } from '../types.ts';
import { varsFor, buildRules, parseEngineCfg } from '../engine/config.ts';
import { loadM5 } from '../pipeline.ts';
import { analyseRange } from './sim.ts';
import { replayPeriods, type ReplayRow } from '../lib/history-stats.ts';

export const REPLAY_MAX_BARS = 12000;   // ~41 days of M5: about 1-3 s of CPU per market

/** Instant history, like v62: replay the engine over the M5 candles ALREADY stored (no job, nothing written) and count trades / wins / losses. Same engine and tracker as live. */
export async function replayHistory(env: Pick<Env, 'DB'>, symbol: string, bars = REPLAY_MAX_BARS, now = Math.floor(Date.now() / 1000)) {
  const last = await env.DB.prepare('SELECT MAX(ts) AS ts FROM candles WHERE symbol=? AND tf=\'M5\' AND source=? AND closed=1').bind(symbol, primarySource(symbol)).first<{ ts: number | null }>();
  if (!last?.ts) return { symbol, bars: 0, from: null, to: null, ...replayPeriods(symbol, [], now) };
  const candles = await loadM5(env, symbol, last.ts, Math.min(bars, REPLAY_MAX_BARS));
  const vars = varsFor(symbol, env as unknown as Record<string, string | undefined>), cfg = parseEngineCfg(vars), prof = profile(symbol);
  const rules = buildRules(symbol, vars, candles[candles.length - 1]?.c ?? 0);
  const p = { symbol, cfg, rules, spread: prof.btSpread, slippage: prof.btSlippage, sessions: null, maxHoldBars: Number((env as unknown as Record<string, string>).MAX_TRACK_BARS) > 0 ? Number((env as unknown as Record<string, string>).MAX_TRACK_BARS) : 288 };
  if (candles.length <= cfg.warm + 10) return { symbol, bars: candles.length, from: null, to: null, ...replayPeriods(symbol, [], now), note: `need more than ${cfg.warm + 10} stored M5 bars` };
  const out = analyseRange(candles, candles[cfg.warm].ts, candles[candles.length - 1].ts, p, [], null, { analysed: 0, noTrade: 0, skippedSession: 0 });
  const rows: ReplayRow[] = out.trades.map((t) => ({ created_at: t.sig.createdAt, direction: t.sig.direction, state: t.state, max_tp: t.maxTp, entry_ts: t.entryTs, ct: t.sig.counterTrend }));
  return { symbol, bars: candles.length, from: candles[cfg.warm].ts, to: candles[candles.length - 1].ts + TF_SECONDS.M5, ...replayPeriods(symbol, rows, now) };
}
