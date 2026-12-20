import { TF_SECONDS, type Candle, type Timeframe } from '../types.ts';
import { analyzeStructure, type PAConfig, type PAResult, type StructureEvent, type Trend, DEFAULT_PA } from './pa.ts';
import { analyzeZones, type SDConfig, type SDZone, DEFAULT_SD } from './sd.ts';

/**
 * Multi-timeframe engine. H1 = context, M15 = intermediate structure and zones, M5 = entry timing.
 * Deterministic. It never follows the higher timeframe blindly: a counter-H1 setup is classified
 * (temporary pullback / structural reversal / countertrend from a higher-timeframe zone / unclear)
 * and anything ambiguous is NOT allowed.
 */
export interface TfView { tf: Timeframe; candles: Candle[]; pa: PAResult; zones: SDZone[]; }
export interface MtfViews { H1: TfView; M15: TfView; M5: TfView; }
export interface MtfConfig { lookbackBars: Record<Timeframe, number>; }
export const DEFAULT_MTF: MtfConfig = { lookbackBars: { H1: 12, M15: 16, M5: 24 } };

export type MtfClass = 'ALIGNED' | 'TEMPORARY_PULLBACK' | 'PULLBACK_ENDED_WITH_HTF' | 'STRUCTURAL_REVERSAL'
  | 'COUNTERTREND_HTF_ZONE' | 'RANGE_EDGE' | 'UNCLEAR';
export interface MtfDecision { allowed: boolean; classification: MtfClass; code: string; reasons: string[]; conflicts: string[]; }
export interface Candidate { direction: 'BUY' | 'SELL'; zone: SDZone; }

const sign = (t: Trend): number => (t === 'bullish' ? 1 : t === 'bearish' ? -1 : 0);
const evSign = (e: StructureEvent): number => (e.direction === 'up' ? 1 : -1);

/** Only candles that are fully CLOSED at `asOfTs` (prevents a forming higher-timeframe candle leaking in). */
export function closedUpTo(candles: Candle[], tf: Timeframe, asOfTs: number): Candle[] {
  const sec = TF_SECONDS[tf]; const out: Candle[] = [];
  for (const c of candles) if (c.ts + sec <= asOfTs) out.push(c); else break;
  return out;
}

/** Build analysed views as of the close of an M5 candle. `asOfTs` = that candle's close time (open ts + 300). */
export function buildViews(raw: Record<Timeframe, Candle[]>, asOfTs: number, pa: PAConfig = DEFAULT_PA, sd: SDConfig = DEFAULT_SD, memo?: Map<string, TfView>): MtfViews {
  const mk = (tf: Timeframe): TfView => {
    const candles = closedUpTo(raw[tf], tf, asOfTs);
    // Optional memo (backtests): the view is a pure function of the closed candles, so an unchanged higher-timeframe window is reused, not recomputed.
    const key = memo && candles.length ? `${tf}:${candles[0].ts}:${candles[candles.length - 1].ts}:${candles.length}` : null;
    const hit = key ? memo!.get(key) : undefined; if (hit) return hit;
    const v: TfView = { tf, candles, pa: analyzeStructure(candles, pa), zones: analyzeZones(candles, tf, sd).zones };
    if (key) { memo!.set(key, v); if (memo!.size > 60) memo!.delete(memo!.keys().next().value as string); }
    return v;
  };
  return { H1: mk('H1'), M15: mk('M15'), M5: mk('M5') };
}

function recentEvents(v: TfView, lookback: number): StructureEvent[] {
  const n = v.candles.length; return v.pa.events.filter((e) => n - 1 - e.idx <= lookback);
}
const lastOf = (a: StructureEvent[]) => a[a.length - 1];

export function describeContext(views: MtfViews, cfg: MtfConfig = DEFAULT_MTF) {
  const row = (v: TfView) => {
    const ev = lastOf(recentEvents(v, cfg.lookbackBars[v.tf]));
    return { tf: v.tf, trend: v.pa.trend, range: v.pa.range, recentEvent: ev ? { kind: ev.kind, direction: ev.direction, ts: ev.ts, level: ev.level } : null,
      activeZones: v.zones.filter((z) => z.status === 'ACTIVE').length };
  };
  const rows = [row(views.H1), row(views.M15), row(views.M5)];
  const conflicts: string[] = [];
  const t = (tf: Timeframe) => sign(views[tf].pa.trend);
  if (t('H1') && t('M5') && t('H1') !== t('M5')) conflicts.push(`H1 ${views.H1.pa.trend} vs M5 ${views.M5.pa.trend}`);
  if (t('H1') && t('M15') && t('H1') !== t('M15')) conflicts.push(`H1 ${views.H1.pa.trend} vs M15 ${views.M15.pa.trend}`);
  if (t('M15') && t('M5') && t('M15') !== t('M5')) conflicts.push(`M15 ${views.M15.pa.trend} vs M5 ${views.M5.pa.trend}`);
  return { timeframes: rows, conflicts };
}

export function evaluateMtf(views: MtfViews, cand: Candidate, cfg: MtfConfig = DEFAULT_MTF): MtfDecision {
  const s = cand.direction === 'BUY' ? 1 : -1;
  const conflicts = describeContext(views, cfg).conflicts;
  const out = (allowed: boolean, classification: MtfClass, code: string, ...reasons: string[]): MtfDecision => ({ allowed, classification, code, reasons, conflicts });

  if ((cand.direction === 'BUY') !== (cand.zone.side === 'DEMAND')) return out(false, 'UNCLEAR', 'ZONE_SIDE_MISMATCH', 'BUY needs a demand zone and SELL needs a supply zone');

  const t1 = sign(views.H1.pa.trend), t15 = sign(views.M15.pa.trend), t5 = sign(views.M5.pa.trend);
  const ev1 = recentEvents(views.H1, cfg.lookbackBars.H1), ev15 = recentEvents(views.M15, cfg.lookbackBars.M15), ev5 = recentEvents(views.M5, cfg.lookbackBars.M5);
  const choch1 = lastOf(ev1.filter((e) => e.kind === 'CHOCH'));
  const m5Resumed = (dir: number) => { const e = lastOf(ev5); return !!e && evSign(e) === dir; };
  const htfZone = cand.zone.tf === 'H1' || cand.zone.tf === 'M15';
  const m15ChochAgainst = (() => {
    const c = lastOf(ev15.filter((e) => e.kind === 'CHOCH')); if (!c || evSign(c) === s) return false;
    const later = [...ev15, ...ev5].some((e) => e.ts > c.ts && evSign(e) === s);   // a later break back in our direction clears the warning
    return !later;
  })();

  // A) H1 shows a change of character: trading WITH the old trend is blocked; the new direction needs M15 confirmation
  if (choch1) {
    const cs = evSign(choch1);
    if (s !== cs) return out(false, 'UNCLEAR', 'H1_CHOCH_AGAINST', `H1 CHoCH ${choch1.direction} warns against this direction`);
    if (t15 === cs || lastOf(ev15) && evSign(lastOf(ev15)!) === cs) return out(true, 'STRUCTURAL_REVERSAL', 'H1_REVERSAL_CONFIRMED_M15', 'H1 CHoCH confirmed by M15 structure in the same direction');
    return out(false, 'UNCLEAR', 'H1_CHOCH_UNCONFIRMED', 'H1 CHoCH not yet confirmed by M15');
  }

  // B) trading with H1 bias
  if (t1 === s) {
    if (m15ChochAgainst) return out(false, 'UNCLEAR', 'M15_CHOCH_AGAINST', 'recent M15 CHoCH against this direction has not been reclaimed');
    if (t15 === -s) {
      if (m5Resumed(s)) return out(true, 'PULLBACK_ENDED_WITH_HTF', 'M5_RESUMPTION', 'M15 pullback against H1 and M5 has broken back in the H1 direction');
      return out(false, 'UNCLEAR', 'M15_COUNTER_NO_RESUMPTION', 'M15 is still moving against H1 and M5 has not resumed');
    }
    if (t5 === -s) return out(true, 'TEMPORARY_PULLBACK', 'M5_PULLBACK_TO_ZONE', 'M5 counter-move is a pullback inside an intact H1/M15 structure');
    return out(true, 'ALIGNED', 'ALIGNED', 'H1, M15 and M5 do not conflict');
  }

  // C) trading AGAINST H1 bias (no H1 CHoCH)
  if (t1 === -s) {
    if (m15ChochAgainst) return out(false, 'UNCLEAR', 'M15_CHOCH_AGAINST', 'recent M15 CHoCH against this direction');
    if (htfZone && t15 === s && m5Resumed(s)) return out(true, 'COUNTERTREND_HTF_ZONE', 'COUNTERTREND_FROM_HTF_ZONE', `countertrend from an ${cand.zone.tf} zone with M15 and M5 turned`);
    return out(false, 'UNCLEAR', 'COUNTERTREND_UNSUPPORTED', 'against H1 without a higher-timeframe zone plus M15 and M5 turning');
  }

  // D) H1 sideways: only from range edges, using M15/H1 zones
  const r = views.H1.pa.range;
  if (!r) return out(false, 'UNCLEAR', 'RANGE_UNDEFINED', 'H1 is not trending and no clear range is defined');
  const mid = (r.high + r.low) / 2, zmid = (cand.zone.top + cand.zone.bottom) / 2;
  if (!htfZone) return out(false, 'UNCLEAR', 'RANGE_NEEDS_HTF_ZONE', 'inside an H1 range only M15/H1 zones are tradable');
  if ((s === 1 && zmid > mid) || (s === -1 && zmid < mid)) return out(false, 'UNCLEAR', 'RANGE_WRONG_HALF', 'zone is not at the matching edge of the H1 range');
  if (t15 === -s || m15ChochAgainst) return out(false, 'UNCLEAR', 'RANGE_M15_AGAINST', 'M15 structure is against the range-edge trade');
  return out(true, 'RANGE_EDGE', 'RANGE_EDGE', 'trade from the matching edge of the H1 range');
}

/** Staleness: every view's last closed candle must be recent enough relative to asOfTs (one candle + tolerance). */
export function viewsFresh(views: MtfViews, asOfTs: number, toleranceSeconds: number): { ok: boolean; stale: Timeframe[] } {
  const stale: Timeframe[] = [];
  for (const tf of ['H1', 'M15', 'M5'] as Timeframe[]) {
    const last = views[tf].candles[views[tf].candles.length - 1];
    if (!last || asOfTs - (last.ts + TF_SECONDS[tf]) > toleranceSeconds + 0) stale.push(tf);
  }
  return { ok: stale.length === 0, stale };
}

export function structureRows(pa: PAResult, symbol: string, tf: Timeframe, strategyVersion: string) {
  const rows: Array<{ id: string; symbol: string; tf: Timeframe; kind: string; direction: string | null; price: number; ts: number; strategy_version: string }> = [];
  for (const s of pa.swings) if (s.label && s.label !== 'EQH' && s.label !== 'EQL')
    rows.push({ id: `${tf}:${s.label}:${s.ts}`, symbol, tf, kind: s.label, direction: null, price: s.price, ts: s.ts, strategy_version: strategyVersion });
  for (const e of pa.events)
    rows.push({ id: `${tf}:${e.kind}:${e.ts}`, symbol, tf, kind: e.kind, direction: e.direction, price: e.level, ts: e.ts, strategy_version: strategyVersion });
  return rows;
}
