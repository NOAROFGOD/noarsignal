import { primarySource } from '../symbols.ts';
import type { Env, SignalState } from '../types.ts';
import { trackSignal, type TrackInput } from './tracker.ts';
import { publishSignalUpdate } from './broadcast.ts';

type E = Pick<Env, 'DB' | 'LIVE_HUB'> & { MAX_TRACK_BARS?: string };
const OPEN = ['CONFIRMED', 'ACTIVE', 'TP1_HIT', 'TP2_HIT'];

/** Evaluate every open LIVE/PAPER signal against the closed M5 candles stored since it was last evaluated. BACKTEST signals are never tracked here. */
/** Counter-trend signals carry their own (shorter) hold limit in details_json; everything else uses the global MAX_TRACK_BARS. */
function holdFor(detailsJson: string | null | undefined, global: number): number {
  try { const h = Number(JSON.parse(detailsJson ?? '{}').maxHoldBars); return h > 0 ? Math.min(h, global) : global; } catch { return global; }
}

export async function runTracker(env: E, now = Math.floor(Date.now() / 1000)): Promise<{ checked: number; changed: number }> {
  const maxHold = Number(env.MAX_TRACK_BARS) > 0 ? Number(env.MAX_TRACK_BARS) : 288;
  const rows = (await env.DB.prepare(
    `SELECT s.*, z.status AS zone_status FROM signals s LEFT JOIN zones z ON z.id=s.zone_id
     WHERE s.origin IN ('LIVE','PAPER') AND s.state IN (${OPEN.map(() => '?').join(',')}) ORDER BY s.created_at LIMIT 100`).bind(...OPEN).all<Record<string, any>>()).results;
  let changed = 0;
  for (const r of rows) {
    const from = r.tracked_until ?? r.candle_ts;
    const bars = (await env.DB.prepare('SELECT ts,o,h,l,c FROM candles WHERE symbol=? AND tf=\'M5\' AND source=? AND closed=1 AND ts>? ORDER BY ts LIMIT 600').bind(r.symbol, primarySource(r.symbol), from).all<{ ts: number; o: number; h: number; l: number; c: number }>()).results;
    const input: TrackInput = { direction: r.direction, entryType: r.entry_type, entry: r.entry_high, sl: r.sl, tps: [r.tp1, r.tp2, r.tp3], state: r.state as SignalState,
      currentSl: r.current_sl, entryTs: r.entry_ts, maxTp: r.max_tp, candleTs: r.candle_ts, expiresAt: r.expires_at, trackedUntil: r.tracked_until, zoneInvalidated: r.zone_status === 'INVALIDATED', maxHoldBars: holdFor(r.details_json, maxHold) };
    const out = trackSignal(input, bars, now);
    if (!out.steps.length && out.trackedUntil === from) continue;
    const stmts = [env.DB.prepare('UPDATE signals SET state=?, current_sl=?, entry_ts=?, max_tp=?, tracked_until=?, closed_at=? WHERE id=? AND state=? AND COALESCE(tracked_until,candle_ts)=?')
      .bind(out.state, out.currentSl, out.entryTs, out.maxTp, out.trackedUntil, out.closedAt, r.id, r.state, from)];
    for (const s of out.steps) stmts.push(env.DB.prepare(
      `INSERT INTO signal_events(signal_id,from_state,to_state,price,ts,note) SELECT ?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM signal_events WHERE signal_id=? AND to_state=?)`)
      .bind(r.id, s.from, s.to, s.price, s.ts, s.note ?? null, r.id, s.to));
    const res = await env.DB.batch(stmts);
    if ((res[0].meta?.changes ?? 0) < 1) continue;       // another run already advanced this signal
    changed += out.steps.length ? 1 : 0;
    if (r.origin === 'LIVE') for (const s of out.steps) await publishSignalUpdate(env, { signalId: r.id, symbol: r.symbol, from: s.from, to: s.to, price: s.price, ts: s.ts, note: s.note });
  }
  return { checked: rows.length, changed };
}
