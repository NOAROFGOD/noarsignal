import { TF_SECONDS, type Candle, type Timeframe } from '../types.ts';
import { analyzeStructure, type PAConfig, type PAResult, type StructureEvent, type Trend, DEFAULT_PA } from './pa.ts';
import { analyzeZones, retestZones, type SDConfig, type SDZone, DEFAULT_SD } from './sd.ts';

/**
 * Multi-timeframe engine (strategy v4): H4 + H1 = main trend and key support/resistance, M15 = zones (S/D, order blocks, minor S/R, break-and-retest), M5 = entry timing.
 * Deterministic. It never follows the higher timeframe blindly: a counter-trend setup is classified
 * (temporary pullback / structural reversal / counter-trend from an H4/H1 KEY level / unclear)
 * and anything ambiguous is NOT allowed. Counter-trend is allowed only at a key H4/H1 level (see nearHtfKeyLevel).
 */
export interface TfView { tf: Timeframe; candles: Candle[]; pa: PAResult; zones: SDZone[]; }
/** H4 is derived from the stored H1 candles (no extra feed or table): structure only, used for the main trend and for key support/resistance. */
export interface H4View { candles: Candle[]; pa: PAResult; }
export interface MtfViews { H1: TfView; M15: TfView; M5: TfView; H4?: H4View; }
export const H4_SECONDS = 14400;
/** Strategy: how close (in H4 context ranges) a zone must be to an unbroken H4 swing to count as a key level for a counter-H4 trade. */
export const H4_KEY_LEVEL_CTX = 1;

/** Aggregate closed H1 candles into H4 (UTC-aligned 4h buckets). Only buckets that are fully closed at `asOfTs` and hold at least 2 H1 bars. */
export function aggregateH4(h1: Candle[], asOfTs: number): Candle[] {
  const out: Candle[] = []; let cur: Candle | null = null; let n = 0; let start = -1;
  const flush = () => { if (cur && n >= 2 && start + H4_SECONDS <= asOfTs) out.push(cur); cur = null; n = 0; };
  for (const c of h1) {
    const b = Math.floor(c.ts / H4_SECONDS) * H4_SECONDS;
    if (b !== start) { flush(); start = b; cur = { symbol: c.symbol, tf: 'H1', ts: b, o: c.o, h: c.h, l: c.l, c: c.c, source: c.source, closed: true }; n = 1; continue; }
    if (cur) { cur.h = Math.max(cur.h, c.h); cur.l = Math.min(cur.l, c.l); cur.c = c.c; n++; }
  }
  flush();
  return out;
}

/** Minor support/resistance as small zones: unbroken confirmed swings of the view, skipping any that sit inside an active zone of the same side. */
export function srZones(candles: Candle[], pa: PAResult, tf: Timeframe, existing: SDZone[], maxPerSide = 4, halfCtx = 0.25): SDZone[] {
  const ctx = pa.ctxRange; if (!(ctx > 0)) return [];
  const out: SDZone[] = []; const per = { DEMAND: 0, SUPPLY: 0 };
  for (let k = pa.swings.length - 1; k >= 0; k--) {
    const sw = pa.swings[k]; if (sw.broken) continue;
    const side = sw.type === 'low' ? 'DEMAND' : 'SUPPLY'; if (per[side] >= maxPerSide) continue;
    const conf = candles[sw.confirmedIdx]; if (!conf) continue;
    const top = sw.price + halfCtx * ctx, bottom = sw.price - halfCtx * ctx;
    if (existing.some((z) => z.status === 'ACTIVE' && z.side === side && z.bottom <= top && bottom <= z.top)) continue;
    out.push({ id: `${tf}:${side}:SR:${sw.ts}`, tf, pattern: 'SR', side, top, bottom, baseCount: 0, departureStrength: 0, formedIdx: sw.confirmedIdx, formedTs: conf.ts,
      touchCount: 0, touches: [], reactions: 0, status: 'ACTIVE' });
    per[side]++;
  }
  return out;
}

/** Is the zone sitting on an unbroken H4 swing of the matching kind (low under a demand zone, high over a supply zone)? */
export function nearH4KeyLevel(views: MtfViews, zone: SDZone): { near: boolean; price?: number } {
  const h4 = views.H4; if (!h4) return { near: false };
  const want = zone.side === 'DEMAND' ? 'low' : 'high'; const tol = H4_KEY_LEVEL_CTX * (h4.pa.ctxRange || 0);
  for (const sw of h4.pa.swings) {
    if (sw.broken || sw.type !== want) continue;
    if (sw.price >= zone.bottom - tol && sw.price <= zone.top + tol) return { near: true, price: sw.price };
  }
  return { near: false };
}
/** How close (in H1 context ranges) a zone must be to an unbroken H1 swing to count as an H1 key level. */
export const H1_KEY_LEVEL_CTX = 0.5;

/**
 * Key support/resistance on the higher timeframes (strategy: counter-trend is allowed ONLY here).
 * The zone must sit on an unbroken H4 swing of the matching kind, on an unbroken H1 swing, or inside/overlapping an ACTIVE H1 zone of the same side.
 * An M15 zone on its own is NOT a key level.
 */
export function nearHtfKeyLevel(views: MtfViews, zone: SDZone): { near: boolean; tf?: 'H4' | 'H1'; price?: number; kind?: string } {
  const h4 = nearH4KeyLevel(views, zone); if (h4.near) return { near: true, tf: 'H4', price: h4.price, kind: 'H4 swing' };
  if (zone.tf === 'H1' && zone.status === 'ACTIVE') return { near: true, tf: 'H1', price: zone.side === 'DEMAND' ? zone.top : zone.bottom, kind: `H1 ${zone.side.toLowerCase()} zone` };   // an H1 zone is itself an H1 key level
  const want = zone.side === 'DEMAND' ? 'low' : 'high'; const tol = H1_KEY_LEVEL_CTX * (views.H1.pa.ctxRange || 0);
  for (const sw of views.H1.pa.swings) {
    if (sw.broken || sw.type !== want) continue;
    if (sw.price >= zone.bottom - tol && sw.price <= zone.top + tol) return { near: true, tf: 'H1', price: sw.price, kind: 'H1 swing' };
  }
  const z1 = views.H1.zones.find((h) => h.status === 'ACTIVE' && h.side === zone.side && h.bottom <= zone.top && zone.bottom <= h.top);
  if (z1) return { near: true, tf: 'H1', price: zone.side === 'DEMAND' ? z1.top : z1.bottom, kind: `H1 ${z1.side.toLowerCase()} zone` };
  return { near: false };
}

/**
 * Zone strength, weighted toward the bigger timeframes (strategy: "zone quality, weight the large timeframe").
 * Integer points so the ranking is explainable: trend agreement H4 x3 / H1 x2 / M15 x1 (+ when the zone sits with the trend, - against it),
 * H4 key level +3 / H1 key level +2, a real S/D zone +1 (minor S/R and retest zones 0), a strong departure (>= 2 context ranges) +1.
 */
export interface ZoneStrength { score: number; parts: string[]; }
export function zoneStrength(views: MtfViews, z: SDZone): ZoneStrength {
  const parts: string[] = []; let score = 0; const side = z.side === 'DEMAND' ? 1 : -1;
  const trends: Array<[string, number, Trend | undefined]> = [['H4', 3, views.H4?.pa.trend], ['H1', 2, views.H1.pa.trend], ['M15', 1, views.M15.pa.trend]];
  for (const [name, w, t] of trends) { const sg = t ? sign(t) : 0; if (!sg) continue; const v = sg === side ? w : -w; score += v; parts.push(`${name} ${t} ${v > 0 ? '+' : ''}${v}`); }
  const key = nearHtfKeyLevel(views, z); if (key.near) { const v = key.tf === 'H4' ? 3 : 2; score += v; parts.push(`${key.kind} +${v}`); }
  if (z.pattern !== 'SR' && !z.id.endsWith(':RETEST')) { score += 1; parts.push('S/D zone +1'); }
  if (z.departureStrength >= 2) { score += 1; parts.push('strong departure +1'); }
  return { score, parts };
}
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
    const paRes = analyzeStructure(candles, pa); const sdZones = analyzeZones(candles, tf, sd).zones;
    // M15 also offers minor support/resistance (strategy: "S/D, OB and minor S/R"). An order block is a 1-candle base in analyzeZones (maxBase counts from 1).
    // Break-and-retest: broken M15 zones come back flipped (see retestZones), so a continuation can be entered on the retest instead of chasing the break.
    const m15Zones = tf === 'M15' ? (() => { const base = [...sdZones, ...retestZones(candles, sdZones, tf)]; return [...base, ...srZones(candles, paRes, tf, base)]; })() : sdZones;
    const v: TfView = { tf, candles, pa: paRes, zones: m15Zones };
    if (key) { memo!.set(key, v); if (memo!.size > 60) memo!.delete(memo!.keys().next().value as string); }
    return v;
  };
  const v: MtfViews = { H1: mk('H1'), M15: mk('M15'), M5: mk('M5') };
  const h4c = aggregateH4(v.H1.candles, asOfTs);
  if (h4c.length >= 12) v.H4 = { candles: h4c, pa: analyzeStructure(h4c, pa) };
  return v;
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
  const rows: Array<Record<string, unknown>> = [row(views.H1), row(views.M15), row(views.M5)];
  if (views.H4) rows.unshift({ tf: 'H4', trend: views.H4.pa.trend, range: views.H4.pa.range, recentEvent: null, activeZones: 0 });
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

  // H4 = main trend (strategy). Against H4 only from a key H4 level, with M15 and M5 turned; otherwise no trade.
  const t4 = views.H4 ? sign(views.H4.pa.trend) : 0;
  if (t4 === -s) {
    const key = nearHtfKeyLevel(views, cand.zone);
    const turned = sign(views.M15.pa.trend) === s && (() => { const e = lastOf(recentEvents(views.M5, cfg.lookbackBars.M5)); return !!e && evSign(e) === s; })();
    if (!key.near) return out(false, 'UNCLEAR', 'H4_AGAINST', `H4 trend is ${views.H4!.pa.trend}: counter-trend is only allowed at a key H4/H1 level`);
    if (!turned) return out(false, 'UNCLEAR', 'H4_COUNTER_NO_TURN', `counter-H4 at ${key.kind} ${key.price}, but M15 and M5 have not turned yet`);
  }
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
    const key = nearHtfKeyLevel(views, cand.zone);
    if (key.near && t15 === s && m5Resumed(s)) return out(true, 'COUNTERTREND_HTF_ZONE', 'COUNTERTREND_FROM_HTF_ZONE', `counter-trend at ${key.kind} ${key.price} with M15 and M5 turned`);
    return out(false, 'UNCLEAR', 'COUNTERTREND_UNSUPPORTED', key.near ? 'against H1 at a key level, but M15 and M5 have not both turned' : 'against H1 away from a key H4/H1 level: counter-trend is only allowed at key support/resistance');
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
