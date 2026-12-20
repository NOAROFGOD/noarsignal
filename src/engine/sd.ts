import { TF_SECONDS, type Candle, type Timeframe } from '../types.ts';
import { ctxRangeAt, type Trend } from './pa.ts';

/**
 * Supply & Demand zone engine. Pure, deterministic, causal: a zone exists only from the close of its
 * departure candle, and every later state (touches, invalidation) depends on candles up to the current one.
 * Closed candles only.
 *
 * Context range (average true range) sizes thresholds only, as in pa.ts. It is not an entry condition.
 */
export interface SDConfig {
  maxBase: number;        // longest base considered; the engine takes the longest valid consolidation up to this
  baseBodyCtx: number;    // each base candle body <= this x context range
  baseRangeCtx: number;   // whole base (high-low) <= this x context range
  legInCtx: number;       // move into the base over 3 bars >= this x context range
  departBodyCtx: number;  // departure candle body >= this x context range, and it must close beyond the base
  sepBars: number;        // touch-episode separation: consecutive bars fully outside the zone...
  sepDistCtx: number;     // ...and price must have travelled at least this x context range away from the proximal edge
  maxAgeBars: number;     // zone expires after this many bars
  period: number;
}
export const DEFAULT_SD: SDConfig = { maxBase: 6, baseBodyCtx: 0.6, baseRangeCtx: 2.0, legInCtx: 0.75, departBodyCtx: 1.2, sepBars: 3, sepDistCtx: 1.0, maxAgeBars: 3000, period: 14 };

/** 'SR' = a minor support/resistance level (unbroken confirmed swing) used as a small zone; it is stored with the reversal pattern of its side (DBR / RBD) and an ':SR:' id. */
export type ZonePattern = 'RBR' | 'DBD' | 'RBD' | 'DBR' | 'SR';
export interface TouchEpisode { episode: number; firstTs: number; lastTs: number; }
export interface SDZone {
  id: string; tf: Timeframe; pattern: ZonePattern; side: 'SUPPLY' | 'DEMAND';
  top: number; bottom: number; baseCount: number; departureStrength: number;
  formedIdx: number; formedTs: number;
  touchCount: number; touches: TouchEpisode[]; reactions: number;
  status: 'ACTIVE' | 'INVALIDATED' | 'EXPIRED'; invalidatedTs?: number; invalidationReason?: string;
}
export interface SDResult { zones: SDZone[]; ctxRange: number; }

interface St { inEpisode: boolean; away: number; maxDist: number; credited: boolean; }

const bodyOf = (x: Candle) => Math.abs(x.c - x.o);

function tryForm(c: Candle[], i: number, tf: Timeframe, cfg: SDConfig): SDZone | null {
  for (let bl = cfg.maxBase; bl >= 1; bl--) {
    const s = i - bl;
    if (s < 4) continue;
    const ctx = ctxRangeAt(c, s - 1, cfg.period);
    if (!(ctx > 0)) continue;
    let hi = -Infinity, lo = Infinity, bodyTop = -Infinity, bodyBot = Infinity, ok = true;
    for (let j = s; j < i; j++) {
      if (bodyOf(c[j]) > cfg.baseBodyCtx * ctx) { ok = false; break; }
      hi = Math.max(hi, c[j].h); lo = Math.min(lo, c[j].l);
      bodyTop = Math.max(bodyTop, c[j].o, c[j].c); bodyBot = Math.min(bodyBot, c[j].o, c[j].c);
    }
    if (!ok || hi - lo > cfg.baseRangeCtx * ctx) continue;
    const legMove = c[s - 1].c - c[s - 4].c;
    if (Math.abs(legMove) < cfg.legInCtx * ctx) continue;
    const dep = c[i];
    if (bodyOf(dep) < cfg.departBodyCtx * ctx) continue;
    const legIn = legMove > 0 ? 'up' : 'down';
    let legOut: 'up' | 'down' | null = null;
    if (dep.c > dep.o && dep.c > hi) legOut = 'up'; else if (dep.c < dep.o && dep.c < lo) legOut = 'down';
    if (!legOut) continue;
    const pattern: ZonePattern = legIn === 'up' ? (legOut === 'up' ? 'RBR' : 'RBD') : (legOut === 'up' ? 'DBR' : 'DBD');
    const side = legOut === 'up' ? 'DEMAND' : 'SUPPLY';
    const reversal = pattern === 'RBD' || pattern === 'DBR';
    const legBar = c[s - 1];
    let top: number, bottom: number;
    if (side === 'DEMAND') {            // proximal = top of base bodies, distal = lowest low (reversal: include the leg-in turning bar)
      top = bodyTop; bottom = reversal ? Math.min(lo, legBar.l) : lo;
    } else {                            // proximal = bottom of base bodies, distal = highest high
      bottom = bodyBot; top = reversal ? Math.max(hi, legBar.h) : hi;
    }
    if (!(top > bottom)) continue;
    const edge = legOut === 'up' ? hi : lo;
    return { id: `${tf}:${side}:${pattern}:${dep.ts}`, tf, pattern, side, top, bottom, baseCount: bl,
      departureStrength: Math.abs(dep.c - edge) / ctx, formedIdx: i, formedTs: dep.ts,
      touchCount: 0, touches: [], reactions: 0, status: 'ACTIVE' };
  }
  return null;
}

export function analyzeZones(c: Candle[], tf: Timeframe, cfg: SDConfig = DEFAULT_SD): SDResult {
  const zones: SDZone[] = []; const st = new Map<string, St>();
  for (let i = 1; i < c.length; i++) {
    const cd = c[i]; const ctxNow = ctxRangeAt(c, i, cfg.period);
    for (const z of zones) {
      if (z.status !== 'ACTIVE') continue;
      const s = st.get(z.id)!;
      if (z.side === 'DEMAND' ? cd.c < z.bottom : cd.c > z.top) {
        z.status = 'INVALIDATED'; z.invalidatedTs = cd.ts; z.invalidationReason = 'CLOSE_BEYOND_DISTAL'; continue;
      }
      if (i - z.formedIdx > cfg.maxAgeBars) { z.status = 'EXPIRED'; z.invalidatedTs = cd.ts; z.invalidationReason = 'AGE'; continue; }
      const overlap = cd.l <= z.top && cd.h >= z.bottom;
      const dist = z.side === 'DEMAND' ? cd.l - z.top : z.bottom - cd.h;      // >0 when fully outside, on the proximal side
      if (overlap) {
        if (s.inEpisode) z.touches[z.touches.length - 1].lastTs = cd.ts;
        else if (s.away >= cfg.sepBars && s.maxDist >= cfg.sepDistCtx * ctxNow) {
          z.touches.push({ episode: z.touches.length + 1, firstTs: cd.ts, lastTs: cd.ts }); z.touchCount = z.touches.length;
          s.inEpisode = true; s.credited = false;
        } else if (z.touches.length > 0) { s.inEpisode = true; z.touches[z.touches.length - 1].lastTs = cd.ts; }   // re-entry without real separation: same episode
        s.away = 0; s.maxDist = 0;                                                                                 // (before any touch: still the departure leg, not a touch)
      } else {
        if (s.inEpisode) { s.inEpisode = false; s.away = 1; s.maxDist = Math.max(0, dist); }
        else { s.away++; s.maxDist = Math.max(s.maxDist, dist); }
        if (z.touches.length > 0 && !s.credited && s.away >= cfg.sepBars && s.maxDist >= cfg.sepDistCtx * ctxNow) { z.reactions++; s.credited = true; }
      }
    }
    const nz = tryForm(c, i, tf, cfg);
    if (nz) { zones.push(nz); st.set(nz.id, { inEpisode: false, away: 0, maxDist: 0, credited: false }); }
  }
  return { zones, ctxRange: c.length ? ctxRangeAt(c, c.length - 1, cfg.period) : 0 };
}

export type Freshness = 'FRESH' | 'TESTED_ONCE' | 'TESTED_TWICE' | 'WORN';
export function freshness(z: SDZone): Freshness { return z.touchCount === 0 ? 'FRESH' : z.touchCount === 1 ? 'TESTED_ONCE' : z.touchCount === 2 ? 'TESTED_TWICE' : 'WORN'; }

export function distanceFromPrice(z: SDZone, price: number): number { return price > z.top ? price - z.top : price < z.bottom ? z.bottom - price : 0; }

export const overlaps = (a: SDZone, b: SDZone) => a.bottom <= b.top && b.bottom <= a.top;
const TF_RANK: Record<Timeframe, number> = { H1: 3, M15: 2, M5: 1 };

/** Deterministic ordering (no numeric score): active, aligned with trend, higher timeframe, stronger departure, fewer base candles, more recent. */
export function rankZones(zones: SDZone[], trend: Trend, h4Trend?: Trend): SDZone[] {
  const al = (t: Trend | undefined, z: SDZone) => (t === 'bullish' && z.side === 'DEMAND') || (t === 'bearish' && z.side === 'SUPPLY') ? 1 : 0;
  const aligned = (z: SDZone) => al(trend, z) + 2 * al(h4Trend, z);      // the bigger timeframe weighs more: H4 alignment counts double H1
  const isSr = (z: SDZone) => (z.pattern === 'SR' ? 1 : 0);              // a real supply/demand zone beats a minor S/R level
  return [...zones].sort((a, b) =>
    (b.status === 'ACTIVE' ? 1 : 0) - (a.status === 'ACTIVE' ? 1 : 0) ||
    aligned(b) - aligned(a) || TF_RANK[b.tf] - TF_RANK[a.tf] || isSr(a) - isSr(b) ||
    b.departureStrength - a.departureStrength || a.baseCount - b.baseCount || b.formedTs - a.formedTs);
}

/** Among overlapping zones of the same side keep the best-ranked as primary; the rest are reported as shadowed. */
export function primaryZones(zones: SDZone[], trend: Trend): { primary: SDZone[]; shadowed: string[] } {
  const primary: SDZone[] = []; const shadowed: string[] = [];
  for (const z of rankZones(zones.filter((x) => x.status === 'ACTIVE'), trend)) {
    if (primary.some((p) => p.side === z.side && overlaps(p, z))) shadowed.push(z.id); else primary.push(z);
  }
  return { primary, shadowed };
}

export function zoneRow(z: SDZone, symbol: string, strategyVersion: string) {
  return { id: z.id, symbol, tf: z.tf, pattern: z.pattern === 'SR' ? (z.side === 'DEMAND' ? 'DBR' : 'RBD') : z.pattern, side: z.side, top: z.top, bottom: z.bottom, base_count: z.baseCount,
    departure_strength: z.departureStrength, formed_ts: z.formedTs, touch_count: z.touchCount, status: z.status,
    invalidated_ts: z.invalidatedTs ?? null, invalidation_reason: z.invalidationReason ?? null, strategy_version: strategyVersion };
}
export { TF_SECONDS };

/**
 * Touch episodes of a zone measured on a FINER candle series (normally M5).
 * Why: an H1 zone can only be "touched" once per hour on its own timeframe, so entry timing (M5) needs the
 * touch history at M5 resolution. The separation rule is scaled by the zone's timeframe: an H1 zone needs
 * sepBars H1-bars (= 12x as many M5 bars) away, and `sepDistCtx` x the ZONE timeframe's context range.
 * For an M5 zone on M5 candles this reproduces analyzeZones exactly (tested).
 * Causal: only candles in `fine` are read; pass closed candles up to the evaluation time.
 */
export interface FineTouchResult { touchCount: number; touches: TouchEpisode[]; inEpisodeOnLast: boolean; invalidatedTs?: number; }
export function fineTouches(z: SDZone, fine: Candle[], fineTf: Timeframe, zoneCtx: number, cfg: SDConfig = DEFAULT_SD): FineTouchResult {
  const sepBars = Math.ceil((cfg.sepBars * TF_SECONDS[z.tf]) / TF_SECONDS[fineTf]);
  const sepDist = cfg.sepDistCtx * zoneCtx;
  const start = z.formedTs + TF_SECONDS[z.tf];            // the departure candle must be closed first
  const touches: TouchEpisode[] = [];
  let inEp = false, away = 0, maxDist = 0, invalidatedTs: number | undefined;
  for (const cd of fine) {
    if (cd.ts < start) continue;
    if (z.side === 'DEMAND' ? cd.c < z.bottom : cd.c > z.top) { invalidatedTs = cd.ts; break; }
    const overlap = cd.l <= z.top && cd.h >= z.bottom;
    const dist = z.side === 'DEMAND' ? cd.l - z.top : z.bottom - cd.h;
    if (overlap) {
      if (inEp) touches[touches.length - 1].lastTs = cd.ts;
      else if (away >= sepBars && maxDist >= sepDist) { touches.push({ episode: touches.length + 1, firstTs: cd.ts, lastTs: cd.ts }); inEp = true; }
      else if (touches.length > 0) { inEp = true; touches[touches.length - 1].lastTs = cd.ts; }
      away = 0; maxDist = 0;
    } else {
      if (inEp) { inEp = false; away = 1; maxDist = Math.max(0, dist); } else { away++; maxDist = Math.max(maxDist, dist); }
    }
  }
  const last = fine[fine.length - 1];
  return { touchCount: touches.length, touches, inEpisodeOnLast: !!last && touches.length > 0 && inEp && touches[touches.length - 1].lastTs === last.ts, invalidatedTs };
}

/** Touch rule on a fine series: entries on touches minTouch..maxTouch (strategy default 1..3: frequent entries, never a worn zone), only while that touch is in progress on the last closed candle. */
export function fineEntryEligibility(z: SDZone, r: FineTouchResult, minTouch = 1, maxTouch = 3): { eligible: boolean; code: string; reason: string } {
  if (z.status !== 'ACTIVE') return { eligible: false, code: 'ZONE_NOT_ACTIVE', reason: `zone ${z.status.toLowerCase()}` };
  if (r.invalidatedTs != null) return { eligible: false, code: 'ZONE_NOT_ACTIVE', reason: 'a close beyond the distal edge invalidated the zone' };
  if (r.touchCount === 0) return { eligible: false, code: 'TOUCH_FRESH', reason: 'fresh zone: no touch yet' };
  if (r.touchCount < minTouch) return { eligible: false, code: 'TOUCH_FIRST', reason: `touch ${r.touchCount}: recorded, entries start at touch ${minTouch}` };
  if (r.touchCount > maxTouch) return { eligible: false, code: 'TOUCH_THIRD_PLUS', reason: `touch ${r.touchCount}: entries only on touches ${minTouch}-${maxTouch}` };
  if (!r.inEpisodeOnLast) return { eligible: false, code: 'TOUCH_NOT_IN_PROGRESS', reason: `touch ${r.touchCount} is not in progress on the last closed candle` };
  return { eligible: true, code: 'OK', reason: `valid touch ${r.touchCount} in progress` };
}

/**
 * Break-and-retest (continuation) zones.
 * A zone that price CLOSED THROUGH (CLOSE_BEYOND_DISTAL, by a real candle) is not discarded: its band flips role (broken demand -> supply, broken supply -> demand)
 * and is offered again so the M5 can enter on the RETEST of the broken level, in the direction of the break. Entering on the retest instead of on the break
 * candle is what keeps the strategy from chasing an extended move.
 *  - only real zones (not minor S/R) broken by a candle whose body is >= `minBreakCtx` x context range;
 *  - ACTIVE for `maxAgeBars` zone-timeframe bars after the break, then EXPIRED (kept for `keepBars` so the stored row is closed instead of left ACTIVE);
 *  - formedTs = the break candle, so touch counting (fineTouches) starts after the break and the first return to the band is touch 1.
 * Ids are `<original id>:RETEST`; the pattern is kept from the original zone (the zones table only knows the four base patterns).
 */
export const RETEST_SUFFIX = ':RETEST';
export const isRetestZone = (z: Pick<SDZone, 'id'>) => z.id.endsWith(RETEST_SUFFIX);
export function retestZones(candles: Candle[], zones: SDZone[], tf: Timeframe, cfg: { maxAgeBars?: number; keepBars?: number; minBreakCtx?: number; period?: number } = {}): SDZone[] {
  const maxAge = cfg.maxAgeBars ?? 32, keep = cfg.keepBars ?? 128, minBody = cfg.minBreakCtx ?? 0.6, period = cfg.period ?? 14;
  const last = candles[candles.length - 1]; if (!last) return [];
  const byTs = new Map<number, number>(); candles.forEach((c, k) => byTs.set(c.ts, k));
  const out: SDZone[] = [];
  for (const z of zones) {
    if (z.status !== 'INVALIDATED' || z.invalidationReason !== 'CLOSE_BEYOND_DISTAL' || z.pattern === 'SR' || z.invalidatedTs == null) continue;
    const k = byTs.get(z.invalidatedTs); if (k == null || k < 1) continue;
    const age = (last.ts - z.invalidatedTs) / TF_SECONDS[tf]; if (age > keep) continue;
    const ctx = ctxRangeAt(candles, k - 1, period); const br = candles[k];
    if (!(ctx > 0) || Math.abs(br.c - br.o) < minBody * ctx) continue;
    const side = z.side === 'DEMAND' ? 'SUPPLY' : 'DEMAND';
    const live = age <= maxAge;
    out.push({ id: `${z.id}${RETEST_SUFFIX}`, tf, pattern: z.pattern, side, top: z.top, bottom: z.bottom, baseCount: z.baseCount, departureStrength: Math.abs(br.c - br.o) / ctx,
      formedIdx: k, formedTs: z.invalidatedTs, touchCount: 0, touches: [], reactions: 0, status: live ? 'ACTIVE' : 'EXPIRED', ...(live ? {} : { invalidatedTs: last.ts, invalidationReason: 'AGE' }) });
  }
  return out;
}
