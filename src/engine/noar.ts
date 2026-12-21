import { TF_SECONDS, type Candle } from '../types.ts';

/**
 * NOAR engine v7 — rule-based M5 scalping signals, modelled on NOARSignal v62 (many trades, score based) with the top-down method:
 *   H4 -> H1 -> M15 give the main trend and the key support / resistance; price runs to a zone (M5 pivots, M15 / H1 / H4 pivots clustered into
 *   Supply / Demand / S&R zones, with FVG and Order Block confluence); a closed M5 candle confirms (pin / engulfing / reclaim / bounce); enter on M5.
 *   With the trend by default. Counter-trend ONLY at a key H4 / H1 zone, short hold. No chasing, no averaging, no hedging.
 *   Risk is fixed: gold SL 1000 points ($10.00), TP1 500 points (0.5R), TP2 1000 points (1R). BTC / EUR: volatility stop (placeholders), same 0.5R / 1R.
 *
 * Pure and deterministic, no I/O. Every decision at bar i uses bars <= i only (pivots are used once confirmed; higher timeframes only when closed).
 * Internally time is in milliseconds (`t` = open time of the bar). The wrapper `generateSignal` converts from / to the project's Candle (seconds).
 */
export const STRATEGY_VERSION = 'noar-v7.1-m5-topdown';
const MIN = 300000;   // one M5 bar in ms
const TFM = { m15: 3, h1: 12, h4: 48 } as const;   // M5 bars per bar of each higher timeframe

export interface Bar { t: number; o: number; h: number; l: number; c: number }
export type RiskSpec =
  | { mode: 'points'; slDist: number; tp1Dist: number; tp2Dist: number; minRoom: number }                       // gold: fixed distances in price units (1000 / 500 / 1000 points)
  | { mode: 'atr'; mult: number; minPct: number; maxPct: number; rr1: number; rr2: number }                       // BTC / EUR: SL = mult x M5 ATR clamped to a % of price; TP = rr x risk
  | { mode: 'structure' };                                                                                          // v62 default: SL beyond the zone (used by the parity test)

export const DEFAULT_CFG = {
  version: STRATEGY_VERSION,
  warm: 150, atrP: 14, piv: [2, 1] as [number, number], look: 900, halfLife: 480,
  clusterAtr: 0.7, maxZoneAtr: 1.6, padAtr: 0.12, minWidthAtr: 0.35, zoneNorm: 2.0, minTouches: 2, bigMoveAtr: 1.6, bigMoveLen: 24, minZone: 25, nearAtr: 10,
  touchAtr: 0.15, pierceAtr: 0.9, breakAtr: 0.3, slBufAtr: 0.15, minRiskAtr: 0.7, maxRiskAtr: 3.0, rr1: 0.5, rr2: 1.0, minRoomR: 0.5, oppZone: 55,
  zoneCool: 6, minAtrPct: 0.00004, spikeMult: 3.5, flipLook: 180, maxCostR: 0.1, minScore: 40, gradeA: 80, gradeAplus: 90,
  biasEma: 20, biasSlopeN: 3, biasSlopeAtr: 0.5,
  fvgLook: 300, fvgMinAtr: 0.1, obLook: 300, obDispAtr: 1.2, pdPad: 0.15, wFvg: 4, wOb: 4, wPdl: 3, cfCap: 8, wFresh: 3, wWeak: -6, weakTests: 3, stateLook: 120,
  brkLook: 24, brkDispAtr: 0.8,
  htfRaw: { h1: 1.5, h4: 2.5, m15: 1.2 } as Record<string, number>, htfHalf: { h1: 1440, h4: 4320, m15: 960 } as Record<string, number>, htfLook: { h1: 2000, h4: 6000, m15: 1200 } as Record<string, number>,
  htfNearAtr: 30, wHtf: [0, 2, 4],
  lifeLook: 600, htfLife: 2500, invalBars: 48, invalAtr: 2, expireBars: 600, htfExpire: 3000, confirmBars: 3, reclaimBars: 2,
  sr: false, wZone: 0.4, wTouchN: 0,
  block: [] as string[],
  rangeLook: 120, rangeMinAtr: 3, rangeEdge: 0.25, rangeMid: [0.35, 0.65] as [number, number], rangeMidBlock: true,
  compat: {
    REVERSAL: { RANGE: 4, TREND: -4, EXPANSION: -4, COMPRESSION: 0, MIX: 0 }, RANGE_EXT: { RANGE: 4, TREND: -4, EXPANSION: -4, COMPRESSION: 0, MIX: 0 },
    LIQ_SWEEP: { RANGE: 2, TREND: 0, EXPANSION: 0, COMPRESSION: 0, MIX: 0 }, BRK_RETEST: { RANGE: -4, TREND: 3, EXPANSION: 4, COMPRESSION: -2, MIX: 0 },
    TREND_CONT: { RANGE: -3, TREND: 4, EXPANSION: 0, COMPRESSION: 0, MIX: 0 },
  } as Record<string, Record<string, number>>,
  wH4With: 4, wH4Against: -6, ctExtra: 0, wBiasWith: 6, wBiasAgainst: -15, pdLook: 720, pdFav: 0.4, pdUnfav: 0.6, wPdFav: 0, wPdUnfav: 0, kzLon: [7, 10] as [number, number], kzNy: [12, 15] as [number, number], wKz: 3,
  effLook: 90, effTrend: 0.35, effRange: 0.15, volHi: 1.5, volLo: 0.7,
  // ---- v7 strategy layer (all of these are OFF in parity mode, see tests/noar-parity.test.ts) ----
  m15Zones: true,        // M15 pivots become zone members (the strategy plays the M15 Supply / Demand / OB / S&R)
  mainTrendGate: true,   // main trend = H4 bias, else H1. Against it: only at a key H4 / H1 zone
  confirmEntry: false,   // wait one more closed candle that breaks the trigger candle before entering
  skipBounce: false, skipCtReversal: false,   // extra entry filters
  zoneMode: false, strongZone: 60,   // zone mode: no score gate; zone quality decides run-to-TP2 or close-at-TP1
  ctMinZone: 60,         // counter-trend needs an H4 zone, or an H1 zone with a liquidity sweep, of at least this strength
  chaseAtr: 1.0,         // never chase: skip when the signal candle closed more than this many ATR beyond the zone edge (0 = off)
  holdBars: 120,         // with-trend signals are closed as MAX_HOLD after this many M5 bars (10 h)
  ctHoldBars: 36,        // counter-trend: short in and out (3 h)
};
export type EngineCfg = typeof DEFAULT_CFG;

export interface SymbolRules { kind: 'fx' | 'crypto'; risk: RiskSpec; costPct: number; digits: number }   // costPct = spread + slippage as a fraction of price

/* ---------- indicators ---------- */
function ema(v: number[], p: number): number[] { const k = 2 / (p + 1), o = new Array<number>(v.length); let e = v.length ? v[0] : 0; for (let i = 0; i < v.length; i++) { e = i ? v[i] * k + e * (1 - k) : v[0]; o[i] = e; } return o; }
function atr(cs: Bar[], p: number): number[] {
  const o = new Array<number>(cs.length).fill(0); let a = 0;
  for (let i = 0; i < cs.length; i++) { const tr = i ? Math.max(cs[i].h - cs[i].l, Math.abs(cs[i].h - cs[i - 1].c), Math.abs(cs[i].l - cs[i - 1].c)) : cs[i].h - cs[i].l; a = i < p ? (a * i + tr) / (i + 1) : (a * (p - 1) + tr) / p; o[i] = a; }
  return o;
}
interface Piv { j: number; c: number; p: number }
function pivots(d: { h: number; l: number }[], L: number, R: number): { hi: Piv[]; lo: Piv[] } {
  const hi: Piv[] = [], lo: Piv[] = [];
  for (let j = L; j < d.length - R; j++) {
    let isH = true, isL = true;
    for (let k = 1; k <= L && (isH || isL); k++) { if (d[j - k].h >= d[j].h) isH = false; if (d[j - k].l <= d[j].l) isL = false; }
    for (let k = 1; k <= R && (isH || isL); k++) { if (d[j + k].h > d[j].h) isH = false; if (d[j + k].l < d[j].l) isL = false; }
    if (isH) hi.push({ j, c: j + R, p: d[j].h });
    if (isL) lo.push({ j, c: j + R, p: d[j].l });
  }
  return { hi, lo };
}
function nConf(arr: Piv[], ptr: number): number { let a = 0, b = arr.length; while (a < b) { const m = (a + b) >> 1; if (arr[m].c <= ptr) a = m + 1; else b = m; } return a; }

interface TfBar { b: number; t: number; o: number; h: number; l: number; c: number; n: number; i0: number; i1: number }
interface TfSeries { mult: number; B: number; bars: TfBar[]; ema: number[]; ptr: Int32Array }
/** M5 -> higher timeframe. ptr[i] = index of the newest higher-timeframe bar that is CLOSED at the close of M5 bar i (a running bar is never used). */
function buildTF(d: Bar[], mult: number, cfg: EngineCfg): TfSeries {
  const B = mult * MIN, bars: TfBar[] = [];
  for (let i = 0; i < d.length; i++) {
    const b = Math.floor(d[i].t / B), x = bars[bars.length - 1];
    if (!x || x.b !== b) bars.push({ b, t: b * B, o: d[i].o, h: d[i].h, l: d[i].l, c: d[i].c, n: 1, i0: i, i1: i });
    else { if (d[i].h > x.h) x.h = d[i].h; if (d[i].l < x.l) x.l = d[i].l; x.c = d[i].c; x.n++; x.i1 = i; }
  }
  const e = ema(bars.map((x) => x.c), cfg.biasEma), ptr = new Int32Array(d.length); let k = -1;
  for (let i = 0; i < d.length; i++) { const tc = d[i].t + MIN; while (k + 1 < bars.length && (bars[k + 1].b + 1) * B <= tc) k++; ptr[i] = k; }
  return { mult, B, bars, ema: e, ptr };
}

/* ---------- FVG / Order Block / previous-day levels ---------- */
interface Ev { j: number; dir: number; lo: number; hi: number; fill?: number; mit?: number }
function buildEvents(d: Bar[], a: number[], cfg: EngineCfg): { fvg: Ev[]; ob: Ev[] } {
  const fvg: Ev[] = [], ob: Ev[] = [], n = d.length;
  for (let j = 2; j < n; j++) {
    const A = a[j]; if (!(A > 0)) continue; const c0 = d[j - 2], c1 = d[j - 1], c2 = d[j];
    if (c2.l - c0.h >= cfg.fvgMinAtr * A) fvg.push({ j, dir: 1, lo: c0.h, hi: c2.l }); else if (c0.l - c2.h >= cfg.fvgMinAtr * A) fvg.push({ j, dir: -1, lo: c2.h, hi: c0.l });
    const body = c2.c - c2.o;
    if (Math.abs(body) >= cfg.obDispAtr * A && ((body > 0 && c1.c < c1.o) || (body < 0 && c1.c > c1.o))) ob.push({ j, dir: body > 0 ? 1 : -1, lo: c1.l, hi: c1.h });
  }
  for (const e of fvg) { e.fill = -1; for (let k = e.j + 1; k < n && k <= e.j + cfg.fvgLook; k++) if (e.dir > 0 ? d[k].c < e.lo : d[k].c > e.hi) { e.fill = k; break; } }
  for (const e of ob) { e.mit = -1; for (let k = e.j + 1; k < n && k <= e.j + cfg.obLook; k++) if (e.dir > 0 ? d[k].l <= e.hi : d[k].h >= e.lo) { e.mit = k; break; } }
  return { fvg, ob };
}
function dayLevels(d: Bar[]): { pdh: Float64Array; pdl: Float64Array } {
  const pdh = new Float64Array(d.length), pdl = new Float64Array(d.length); let day = -1, hi = -Infinity, lo = Infinity, ph = NaN, pl = NaN;
  for (let i = 0; i < d.length; i++) {
    const dd = Math.floor(d[i].t / 86400000);
    if (dd !== day) { if (day >= 0) { ph = hi; pl = lo; } day = dd; hi = -Infinity; lo = Infinity; }
    if (d[i].h > hi) hi = d[i].h; if (d[i].l < lo) lo = d[i].l; pdh[i] = ph; pdl[i] = pl;
  }
  return { pdh, pdl };
}
const lastLE = (arr: Ev[], i: number): number => { let l = 0, h = arr.length - 1, r = -1; while (l <= h) { const m = (l + h) >> 1; if (arr[m].j <= i) { r = m; l = m + 1; } else h = m - 1; } return r; };

/* ---------- context ---------- */
export interface Ctx { d: Bar[]; atr: number[]; atrSlow: number[]; piv: { hi: Piv[]; lo: Piv[] }; kind: 'fx' | 'crypto'; rules: SymbolRules; cfg: EngineCfg; zc: Record<number, any[]>; ev: { fvg: Ev[]; ob: Ev[] }; dl: { pdh: Float64Array; pdl: Float64Array }; tf: Record<string, TfSeries>; htf: Record<string, { hi: Piv[]; lo: Piv[] }> }
export function prepare(d: Bar[], rules: SymbolRules, cfg: EngineCfg = DEFAULT_CFG): Ctx {
  const a = atr(d, cfg.atrP);
  const tf: Record<string, TfSeries> = { m15: buildTF(d, TFM.m15, cfg), h1: buildTF(d, TFM.h1, cfg), h4: buildTF(d, TFM.h4, cfg) };
  const htf: Record<string, { hi: Piv[]; lo: Piv[] }> = { h1: pivots(tf.h1.bars, 2, 1), h4: pivots(tf.h4.bars, 2, 1), m15: pivots(tf.m15.bars, 2, 1) };
  return { d, atr: a, atrSlow: ema(a, 100), piv: pivots(d, cfg.piv[0], cfg.piv[1]), kind: rules.kind, rules, cfg, zc: {}, ev: buildEvents(d, a, cfg), dl: dayLevels(d), tf, htf };
}

/* ---------- trend (bias) per timeframe ---------- */
function biasAt(ctx: Ctx, i: number, tf: 'm15' | 'h1' | 'h4'): number {
  const m = ctx.tf[tf], k = m.ptr[i], n = ctx.cfg.biasSlopeN;
  if (k < ctx.cfg.biasEma + n) return 0;
  const slope = m.ema[k] - m.ema[k - n], thr = ctx.cfg.biasSlopeAtr * ctx.atr[i] * Math.sqrt(m.mult) * 0.5, c = m.bars[k].c;
  return c > m.ema[k] && slope > thr ? 1 : c < m.ema[k] && slope < -thr ? -1 : 0;
}
const mtfClass = (b4: number, b1: number) => (b4 && b1 ? (b4 === b1 ? (b1 > 0 ? 'ALIGN_UP' : 'ALIGN_DN') : 'TRANSITION') : b1 ? (b1 > 0 ? 'H1_UP' : 'H1_DN') : b4 ? (b4 > 0 ? 'H4_UP' : 'H4_DN') : 'NEUTRAL');
export const trendWord = (b: number) => (b > 0 ? 'UP' : b < 0 ? 'DOWN' : 'SIDEWAYS');
function ctxFeat(ctx: Ctx, i: number) {
  const C = ctx.cfg, d = ctx.d, a = ctx.atr[i], px = d[i].c, b1 = biasAt(ctx, i, 'h1'), b4 = biasAt(ctx, i, 'h4'), b15 = biasAt(ctx, i, 'm15');
  const hr = Math.floor((d[i].t + MIN) / 3600000) % 24;
  const ss = hr >= C.kzLon[0] && hr < C.kzLon[1] ? 'LON' : hr >= C.kzNy[0] && hr < C.kzNy[1] ? 'NY' : hr < 7 ? 'ASIA' : 'OFF';
  let hi = -Infinity, lo = Infinity; for (let j = Math.max(0, i - C.pdLook + 1); j <= i; j++) { if (d[j].h > hi) hi = d[j].h; if (d[j].l < lo) lo = d[j].l; }
  const pos = hi > lo ? (px - lo) / (hi - lo) : 0.5;
  let path = 0; const j0 = Math.max(1, i - C.effLook + 1); for (let j = j0; j <= i; j++) path += Math.abs(d[j].c - d[j - 1].c);
  const net = Math.abs(d[i].c - d[j0 - 1].c), eff = path > 0 ? net / path : 0, vr = ctx.atrSlow[i] > 0 ? a / ctx.atrSlow[i] : 1;
  return { ss, hr, pos, bias: b1, b15, b4, cls: mtfClass(b4, b1), eff, reg: eff >= C.effTrend ? 'trend' : eff <= C.effRange ? 'range' : 'mix', vol: vr >= C.volHi ? 'hi' : vr <= C.volLo ? 'lo' : 'norm', vr, atr: a, atrPct: px > 0 ? a / px : 0 };
}
const regimeOf = (F: { vol: string; reg: string }) => (F.vol === 'hi' ? 'EXPANSION' : F.vol === 'lo' ? 'COMPRESSION' : F.reg === 'trend' ? 'TREND' : F.reg === 'range' ? 'RANGE' : 'MIX');

/* ---------- zones ---------- */
export interface Zone { lo: number; hi: number; mid: number; j0: number; jMin: number; touches: number; htf: number; m15: boolean; strength: number; flip: number; id: string }
function buildZones(ctx: Ctx, i: number): Zone[] {
  const C = ctx.cfg, a = ctx.atr[i], d = ctx.d, px = d[i].c; if (!(a > 0)) return [];
  interface Item { p: number; j: number; big: boolean; htf?: number; tag?: string }
  const items: Item[] = [], jmin = i - C.look, lim = C.nearAtr * a;
  for (const arr of [ctx.piv.hi, ctx.piv.lo]) {
    const n = nConf(arr, i), hi = arr === ctx.piv.hi;
    for (let q = n - 1; q >= 0 && arr[q].j >= jmin; q--) {
      const v = arr[q]; if (Math.abs(v.p - px) > lim) continue;
      let dep = 0; for (let k = v.j + 1; k <= i && k <= v.j + C.bigMoveLen; k++) dep = Math.max(dep, hi ? v.p - d[k].l : d[k].h - v.p);
      items.push({ p: v.p, j: v.j, big: dep >= C.bigMoveAtr * a });
    }
  }
  for (const tag of C.m15Zones ? ['m15', 'h1', 'h4'] : ['h1', 'h4']) {
    const T = ctx.tf[tag], H = ctx.htf[tag], k = T.ptr[i], tier = tag === 'h1' ? 1 : tag === 'h4' ? 2 : 0, hl = (tag === 'm15' ? C.nearAtr * 1.5 : C.htfNearAtr) * a;
    for (const arr of [H.hi, H.lo]) {
      const n = nConf(arr, k);
      for (let q = n - 1; q >= 0; q--) { const v = arr[q], jm = T.bars[v.j].i1; if (jm < i - C.htfLook[tag]) break; if (Math.abs(v.p - px) > hl) continue; items.push({ p: v.p, j: jm, big: true, htf: tier, tag }); }
    }
  }
  items.sort((x, y) => x.p - y.p);
  const zones: Zone[] = [], tol = C.clusterAtr * a; let grp: Item[] = [];
  const flush = () => {
    if (!grp.length) return;
    let lo = grp[0].p, hi = grp[grp.length - 1].p, raw = 0, big = false, htf = 0, jMin = Infinity, m15 = false; const p0 = grp[0].p;
    for (const g of grp) {
      if (g.tag) { raw += Math.pow(0.5, (i - g.j) / C.htfHalf[g.tag]) * C.htfRaw[g.tag]; if ((g.htf ?? 0) > htf) htf = g.htf ?? 0; if (g.tag === 'm15') m15 = true; }
      else raw += Math.pow(0.5, (i - g.j) / C.halfLife) * (g.big ? 1.5 : 1);
      big = big || g.big; if (g.j < jMin) jMin = g.j;
    }
    lo -= C.padAtr * a; hi += C.padAtr * a;
    if (hi - lo < C.minWidthAtr * a) { const m = (hi + lo) / 2; lo = m - C.minWidthAtr * a / 2; hi = m + C.minWidthAtr * a / 2; }
    const z: Zone = { lo, hi, mid: (lo + hi) / 2, j0: Math.max(...grp.map((g) => g.j)), jMin, touches: grp.length, htf, m15, strength: Math.round(100 * (1 - Math.exp(-raw / C.zoneNorm))), flip: 0, id: (htf === 2 ? 'H4' : htf === 1 ? 'H1' : m15 ? 'M15' : 'M5') + '-' + jMin + '-' + p0.toPrecision(7) };
    if ((z.touches >= C.minTouches || big) && z.strength >= C.minZone) {
      let last = 0, fl = 0;
      for (let j = Math.max(0, i - C.flipLook); j <= i; j++) { const c = d[j].c, side = c > z.hi ? 1 : c < z.lo ? -1 : 0; if (!side) continue; if (last && side !== last) fl = side; last = side; }
      z.flip = fl; zones.push(z);
    }
    grp = [];
  };
  for (const it of items) { if (grp.length && (it.p - grp[grp.length - 1].p > tol || it.p - grp[0].p > C.maxZoneAtr * a)) flush(); grp.push(it); }
  flush();
  return zones;
}
function zonesAt(ctx: Ctx, i: number): Zone[] {
  let z = ctx.zc[i] as Zone[] | undefined;
  if (!z) { z = ctx.zc[i] = buildZones(ctx, i); delete ctx.zc[i - 4]; if (Object.keys(ctx.zc).length > 12) ctx.zc = { [i]: z }; }
  return z;
}

const mirror = (b: Bar | { o: number; h: number; l: number; c: number }) => ({ o: -b.o, h: -b.l, l: -b.h, c: -b.c });
const barOf = (d: Bar[], j: number, dir: number) => (dir > 0 ? d[j] : mirror(d[j]));
interface MZone { z: Zone; lo: number; hi: number; mid: number; flip: boolean; dir: number }
const mzone = (z: Zone, dir: number): MZone => (dir > 0 ? { z, lo: z.lo, hi: z.hi, mid: z.mid, flip: z.flip === 1, dir } : { z, lo: -z.hi, hi: -z.lo, mid: -z.mid, flip: z.flip === -1, dir });

const DEAD: Record<string, number> = { BROKEN: 1, INVALIDATED: 1, EXPIRED: 1 };
/** Zone life-cycle in the role `dir` (+1 support / -1 resistance), from the bars after the zone formed up to the bar BEFORE i. */
function zoneLife(ctx: Ctx, i: number, z: Zone, dir: number) {
  const C = ctx.cfg, d = ctx.d, hl = z.htf ? C.htfLife : C.lifeLook, start = Math.max(z.j0 + 1, i - hl);
  const q = dir > 0 ? { lo: z.lo, hi: z.hi, mid: z.mid } : { lo: -z.hi, hi: -z.lo, mid: -z.mid };
  let armed = false, inT = false, tests = 0, sweeps = 0, lastSweep = -1, lastTouch = z.j0, brokenAt = -1, nBeyond = 0, ext = 0, nBack = 0, reclaimK = -1, invalid = false;
  for (let k = start; k < i; k++) {
    const a = ctx.atr[k]; if (!(a > 0)) continue; const b = barOf(d, k, dir);
    if (!armed) { if (b.c >= q.mid) armed = true; else continue; }
    if (brokenAt < 0) {
      const touch = b.l <= q.hi && b.h >= q.lo; if (touch && !inT) { tests++; lastTouch = k; } inT = touch;
      if (b.l < q.lo - 0.05 * a && b.c >= q.lo) { sweeps++; lastSweep = k; }
      const beyond = b.c < q.lo - C.breakAtr * a; nBeyond = beyond ? nBeyond + 1 : 0;
      if (nBeyond >= 2 || (beyond && b.o - b.c >= C.brkDispAtr * a)) { brokenAt = k; nBack = 0; ext = Math.max(0, (q.lo - b.l) / a); }
    } else {
      ext = Math.max(ext, (q.lo - b.l) / a); nBack = b.c >= q.mid ? nBack + 1 : 0;
      if (nBack >= C.reclaimBars) { brokenAt = -1; reclaimK = k; nBeyond = 0; nBack = 0; inT = false; tests = 0; ext = 0; }
      else if (k - brokenAt >= C.invalBars && ext >= C.invalAtr) { invalid = true; break; }
    }
  }
  const idle = i - Math.max(z.j0, lastTouch), exp = z.htf ? C.htfExpire : C.expireBars; let s: string;
  if (invalid) s = 'INVALIDATED'; else if (brokenAt >= 0) s = 'BROKEN'; else if (idle > exp) s = 'EXPIRED'; else if (reclaimK >= 0 && i - reclaimK <= C.stateLook) s = 'RECLAIMED';
  else if (lastSweep >= i - 12) s = 'SWEPT'; else if (tests >= C.weakTests) s = 'WEAKENING'; else if (tests > 0) s = 'TESTED'; else s = i - z.j0 < C.confirmBars ? 'CONFIRMING' : 'ACTIVE';
  return { s, dead: !!DEAD[s], tests, sweeps };
}
function zoneState(ctx: Ctx, i: number, q: MZone, j0: number) {
  const C = ctx.cfg, d = ctx.d, a = ctx.atr[i]; let tests = 0, inT = false, swept = false;
  for (let k = Math.max(j0 + 1, i - C.stateLook); k < i; k++) {
    const b = barOf(d, k, q.dir), touch = b.l <= q.hi && b.h >= q.lo; if (touch && !inT) tests++; inT = touch;
    if (k >= i - 12 && b.l < q.lo - 0.05 * a && b.c >= q.lo) swept = true;
  }
  return { s: swept ? 'SWEPT' : tests >= C.weakTests ? 'WEAKENING' : tests > 0 ? 'TESTED' : 'FRESH', tests };
}
/** A good order block is one whose displacement left a fair value gap. A retest may dip into it; a close through it kills it. */
function obWithFvg(ctx: Ctx, i: number, z: Zone, dir: number): boolean {
  const C = ctx.cfg, pad = C.pdPad * ctx.atr[i];
  return ctx.ev.ob.some((o) => {
    if (o.dir !== dir || o.j > i || i - o.j > C.obLook || o.hi < z.lo - pad || o.lo > z.hi + pad) return false;
    if (!ctx.ev.fvg.some((f) => f.dir === dir && f.j >= o.j && f.j <= Math.min(i, o.j + 2))) return false;
    for (let k = o.j + 1; k <= i; k++) if (dir > 0 ? ctx.d[k].c < o.lo : ctx.d[k].c > o.hi) return false;
    return true;
  });
}

function confl(ctx: Ctx, i: number, z: Zone, dir: number) {
  const C = ctx.cfg, a = ctx.atr[i], pad = C.pdPad * a, out = { fvg: 0, ob: 0, pdl: 0 }; const lap = (e: Ev) => e.hi >= z.lo - pad && e.lo <= z.hi + pad;
  for (let m = lastLE(ctx.ev.fvg, i); m >= 0; m--) { const e = ctx.ev.fvg[m]; if (i - e.j > C.fvgLook) break; if (e.dir === dir && (e.fill! < 0 || e.fill! > i) && lap(e)) { out.fvg = 1; break; } }
  for (let m = lastLE(ctx.ev.ob, i); m >= 0; m--) { const e = ctx.ev.ob[m]; if (i - e.j > C.obLook) break; if (e.dir === dir && (e.mit! < 0 || e.mit! >= i) && lap(e)) { out.ob = 1; break; } }
  const lv = dir > 0 ? ctx.dl.pdl[i] : ctx.dl.pdh[i]; if (lv === lv && lv >= z.lo - pad && lv <= z.hi + pad) out.pdl = 1;
  return out;
}
function rangePos(ctx: Ctx, i: number) {
  let hi = -Infinity, lo = Infinity; const d = ctx.d;
  for (let j = Math.max(0, i - ctx.cfg.rangeLook + 1); j <= i; j++) { if (d[j].h > hi) hi = d[j].h; if (d[j].l < lo) lo = d[j].l; }
  return { pos: hi > lo ? (d[i].c - lo) / (hi - lo) : 0.5, width: hi - lo };
}
function brkRecent(ctx: Ctx, i: number, q: MZone, dir: number): boolean {
  const a = ctx.atr[i], d = ctx.d, C = ctx.cfg;
  for (let k = i - 1; k >= Math.max(1, i - C.brkLook); k--) { const b = barOf(d, k, dir), p = barOf(d, k - 1, dir); if (b.c > q.hi && p.c <= q.hi && b.c - b.o >= C.brkDispAtr * a) return true; }
  return false;
}

/* ---------- decision ---------- */
export interface ZoneRef { lo: number; hi: number; mid: number; strength: number; touches: number; tf: 'M5' | 'M15' | 'H1' | 'H4'; flip: boolean; life: string; id: string }
export interface Decision {
  dir: 1 | -1; entry: number; sl: number; tp1: number; tp2: number; risk: number; score: number; grade: 'A+' | 'A' | 'B'; strat: string; trigger: string; trigCode: string; sweep: boolean;
  counterTrend: boolean; mainTrend: number; b4: number; b1: number; b15: number; zone: ZoneRef; parts: Record<string, number>; hold: number; cost: number;
  reg: string; setup: string;
}
export interface Miss { miss: string }
export interface St { zoneLast: { i: number; zmid: number }[] }

const busy = (st: St, zmid: number, a: number, bar: number, cool: number) => { for (const l of st.zoneLast) if (bar - l.i < cool && Math.abs(l.zmid - zmid) < 0.5 * a) return true; return false; };
export function gate(ctx: Ctx, i: number): string | null {
  const c = ctx.d[i], a = ctx.atr[i], C = ctx.cfg;
  if (i < C.warm || !(a > 0)) return 'warm';
  if (a / c.c < C.minAtrPct) return 'quiet';
  if (a > C.spikeMult * ctx.atrSlow[i]) return 'wild';
  if (ctx.kind === 'fx') { const hr = new Date(c.t + MIN).getUTCHours(); if (hr === 21 || hr === 22) return 'rollover'; }
  return null;
}

function evalDir(ctx: Ctx, i: number, dir: 1 | -1, zones: Zone[], st: St): Decision | Miss | null {
  const C = ctx.cfg, d = ctx.d, a = ctx.atr[i], cur = barOf(d, i, dir), p1 = barOf(d, i - 1, dir), p2 = barOf(d, i - 2, dir), px = cur.c;
  const rng = cur.h - cur.l, body = cur.c - cur.o, lw = Math.min(cur.o, cur.c) - cur.l, bull = cur.c > cur.o;
  let cand: { pr: number; q: MZone; zl: ReturnType<typeof zoneLife> } | null = null;
  for (const z of zones) {
    const q = mzone(z, dir);
    if (cur.l > q.hi + C.touchAtr * a) continue;                       // price has not reached the zone
    if (cur.l < q.lo - C.pierceAtr * a) continue;                      // pierced too deep = a break
    if (Math.min(p1.c, p2.c) < q.lo - C.breakAtr * a) continue;        // just broke
    if (px < q.mid) continue;                                          // closed back below the middle of the zone
    if (busy(st, z.mid, a, i, C.zoneCool)) continue;
    const zl = zoneLife(ctx, i, z, dir); if (zl.dead) continue;
    const pr = z.strength + (q.flip ? 6 : 0) + (C.mainTrendGate ? z.htf * 3 : 0);
    if (!cand || pr > cand.pr) cand = { pr, q, zl };
  }
  if (!cand) return null;
  const q = cand.q;
  const pin = bull && rng >= 0.4 * a && lw >= 0.4 * rng && cur.c >= cur.l + 0.55 * rng;
  const engulf = bull && p1.c < p1.o && cur.c >= p1.o && body >= 0.25 * a;
  const reclaim = bull && p1.c <= q.hi && cur.c > q.hi && body >= 0.25 * a;
  const bounce = bull && body >= 0.2 * a && cur.l <= q.hi && cur.c >= q.mid;
  if (!(pin || engulf || reclaim || (bounce && !C.skipBounce))) return { miss: 'trigger' };
  const trigName = engulf ? 'Engulfing' : pin ? 'Pin bar' : reclaim ? 'Reclaim' : 'Bounce';
  const F = ctxFeat(ctx, i);
  const mt = F.b4 !== 0 ? F.b4 : F.bias;                                    // MAIN trend: H4, else H1 (0 = no clear trend: the M15 zone is traded either way)
  const mtRel = mt === 0 ? 0 : mt === dir ? 1 : -1;
  // never chase
  if (C.chaseAtr > 0 && px - q.hi > C.chaseAtr * a) return { miss: 'chase' };
  // main-trend gate: against the main trend only at a KEY H4 / H1 zone that is strong enough
  const counter = C.mainTrendGate && mtRel < 0;
  if (counter && !(q.z.strength >= C.ctMinZone && (q.z.htf >= 2 || (q.z.htf === 1 && cur.l < q.lo)))) return { miss: 'counter' };
  const sweep = cur.l < q.lo, R = ctx.rules.risk;
  let sl: number, risk: number, tp1: number, tp2: number, minRoomAbs: number;
  if (R.mode === 'points') { risk = R.slDist; sl = px - risk; tp1 = px + R.tp1Dist; tp2 = px + R.tp2Dist; minRoomAbs = R.minRoom; }
  else if (R.mode === 'atr') {
    const pxAbs = Math.abs(px); risk = Math.min(Math.max(R.mult * a, pxAbs * R.minPct / 100), pxAbs * R.maxPct / 100); sl = px - risk; tp1 = px + R.rr1 * risk; tp2 = px + R.rr2 * risk; minRoomAbs = C.minRoomR * risk;
  } else {
    sl = Math.min(q.lo, cur.l) - C.slBufAtr * a; risk = px - sl; const minRisk = C.minRiskAtr * a;
    if (risk < minRisk) { sl = px - minRisk; risk = minRisk; } if (risk > C.maxRiskAtr * a) return { miss: 'wide' };
    tp1 = px + C.rr1 * risk; tp2 = px + C.rr2 * risk; minRoomAbs = C.minRoomR * risk;
  }
  const cost = ctx.rules.costPct * Math.abs(px) / risk; if (C.maxCostR > 0 && cost > C.maxCostR) return { miss: 'cost' };
  let oppLo = Infinity; for (const z of zones) { if (z.strength < C.oppZone) continue; const o = mzone(z, dir); if (o.lo > px + 0.2 * risk && o.lo < oppLo) oppLo = o.lo; }
  const room = oppLo - px - 0.1 * a; if (room < minRoomAbs) return { miss: 'noroom' };
  const trigPts = (engulf ? 20 : pin ? 18 : reclaim ? 14 : 10) + (pin && engulf ? 4 : 0) + (reclaim && (pin || engulf) ? 2 : 0);
  const posD = dir > 0 ? F.pos : 1 - F.pos, biasRel = F.bias === 0 ? 0 : F.bias === dir ? 1 : -1, h4Rel = F.b4 === 0 ? 0 : F.b4 === dir ? 1 : -1, m15Rel = F.b15 === 0 ? 0 : F.b15 === dir ? 1 : -1;
  const ct = !C.sr && biasRel < 0 && h4Rel < 0, pd = posD <= C.pdFav ? 'fav' : posD >= C.pdUnfav ? 'unf' : 'mid', bd = body / a, disp = bd >= 0.8 ? 's' : bd >= 0.3 ? 'm' : 'w';
  const cf = confl(ctx, i, q.z, dir), zst = zoneState(ctx, i, q, q.z.j0), zl = cand.zl, rgm = regimeOf(F);
  const RP = rangePos(ctx, i), rpos = dir > 0 ? RP.pos : 1 - RP.pos, rangeOK = rgm === 'RANGE' && RP.width >= C.rangeMinAtr * a;
  const baseStrat = brkRecent(ctx, i, q, dir) ? 'BRK_RETEST' : biasRel > 0 && h4Rel >= 0 && m15Rel < 0 ? 'TREND_CONT' : sweep ? 'LIQ_SWEEP' : null;
  if (!baseStrat && C.rangeMidBlock && rgm === 'RANGE' && rpos > C.rangeMid[0] && rpos < C.rangeMid[1]) return { miss: 'midrange' };
  const strat = baseStrat || (rangeOK && rpos <= C.rangeEdge ? 'RANGE_EXT' : 'REVERSAL');
  const trigCode = engulf ? 'ENG' : pin ? 'PIN' : reclaim ? 'RCL' : 'BNC';
  for (const bk of C.block) { const k = bk.indexOf(':'), key = bk.slice(0, k), val = key === 'dir' ? dir : ({ strat, rgm, zl: zl.s, zs: zst.s, ss: F.ss, cls: F.cls, htf: q.z.htf || 0, disp, vol: F.vol, reg: F.reg, ct } as Record<string, unknown>)[key]; if (String(val) === bk.slice(k + 1)) return { miss: 'blocked' }; }
  const SR = C.sr;
  const parts: Record<string, number> = {
    zone: Math.round(q.z.strength * C.wZone), trig: trigPts, sweep: sweep ? 8 : 0, flip: q.flip ? 6 : 0,
    room: isFinite(oppLo) ? Math.round(Math.min(1, (room / risk - C.minRoomR) / 1.5) * 10) : 10, touches: C.wTouchN ? Math.min(C.wTouchN * 3, Math.max(0, q.z.touches - 1) * C.wTouchN) : (q.z.touches >= 3 ? 4 : 0),
    bias: SR ? 0 : biasRel > 0 ? C.wBiasWith : biasRel < 0 ? C.wBiasAgainst : 0,
    cf: SR ? (cf.pdl ? C.wPdl : 0) : Math.min(C.cfCap, (cf.fvg ? C.wFvg : 0) + (cf.ob ? C.wOb : 0) + (cf.pdl ? C.wPdl : 0)),
    rg: SR ? 0 : (C.compat[strat] || {})[rgm] || 0, zs: zst.s === 'FRESH' ? C.wFresh : zst.s === 'WEAKENING' ? C.wWeak : 0,
    h4: SR ? 0 : h4Rel > 0 ? C.wH4With : h4Rel < 0 ? C.wH4Against : 0, htf: C.wHtf[q.z.htf || 0],
    pd: SR ? 0 : pd === 'fav' ? C.wPdFav : pd === 'unf' ? C.wPdUnfav : 0, kz: SR ? 0 : F.ss === 'LON' || F.ss === 'NY' ? C.wKz : 0,
  };
  const score = Object.values(parts).reduce((s, x) => s + x, 0);
  if (!C.zoneMode && score < C.minScore + (ct ? C.ctExtra : 0)) return { miss: 'lowscore' };
  const tf: ZoneRef['tf'] = q.z.htf === 2 ? 'H4' : q.z.htf === 1 ? 'H1' : q.z.m15 ? 'M15' : 'M5';
  const setup = strat === 'BRK_RETEST' ? (dir > 0 ? 'Break up then retest' : 'Break down then retest') : q.flip ? (dir > 0 ? 'Retest of flipped support' : 'Retest of flipped resistance') : sweep ? (dir > 0 ? 'Sweep below support then bounce' : 'Sweep above resistance then drop') : (dir > 0 ? 'Bounce from support / demand' : 'Rejection at resistance / supply');
  if (C.skipCtReversal && counter && strat === 'REVERSAL') return { miss: 'counter' };
  const back = (v: number) => (dir > 0 ? v : -v);
  // zone mode: strong = with trend, OB backed by an FVG, on an H1/H4 or high-strength zone. Anything else closes fully at TP1.
  const strong = C.zoneMode && !counter && obWithFvg(ctx, i, q.z, dir) && (q.z.htf >= 1 || q.z.strength >= C.strongZone);
  if (C.zoneMode && !strong) tp2 = tp1;
  const dec: Decision = { dir, entry: back(px), sl: back(sl), tp1: back(tp1), tp2: back(tp2), risk, score, grade: score >= C.gradeAplus ? 'A+' : score >= C.gradeA ? 'A' : 'B', strat, trigger: trigName, trigCode, sweep,
    counterTrend: counter, mainTrend: mt, b4: F.b4, b1: F.bias, b15: F.b15, zone: { lo: q.z.lo, hi: q.z.hi, mid: q.z.mid, strength: q.z.strength, touches: q.z.touches, tf, flip: q.flip, life: zl.s, id: q.z.id },
    parts, hold: counter ? C.ctHoldBars : C.holdBars, cost, reg: rgm, setup };
  if (C.zoneMode) { dec.score = q.z.strength; dec.grade = strong ? 'A' : 'B'; dec.setup += strong ? ' (strong zone: run to TP2)' : ' (scalp: close at TP1)'; }
  return dec;
}

export type SignalAt = { status: 'signal'; d: Decision } | { status: string; d?: undefined; why?: string };
/** Decide at the CLOSE of bar i. Returns the best BUY / SELL plan, or why not. */
/** Setup on bar i-1, entry only if bar i closes in the same direction beyond that bar's high (BUY) / low (SELL). */
function confirmed(ctx: Ctx, i: number, dir: 1 | -1, st: St): Decision | Miss | null {
  const r = i > 0 ? evalDir(ctx, i - 1, dir, zonesAt(ctx, i - 1), st) : null; if (!r || 'miss' in r) return r;
  const C = ctx.cfg, t = ctx.d[i - 1]!, c = ctx.d[i]!;
  if (!(dir > 0 ? c.c > c.o && c.c > t.h : c.c < c.o && c.c < t.l)) return { miss: 'trigger' };
  if (C.chaseAtr > 0 && dir * (c.c - (dir > 0 ? r.zone.hi : r.zone.lo)) > C.chaseAtr * ctx.atr[i]!) return { miss: 'chase' };
  const move = c.c - r.entry;   // keep the same stop and target distances from the new entry
  return { ...r, entry: c.c, sl: r.sl + move, tp1: r.tp1 + move, tp2: r.tp2 + move, trigger: r.trigger + ' + confirmation' };
}

export function signalAt(ctx: Ctx, i: number, st: St): SignalAt {
  const g = gate(ctx, i); if (g) return { status: g };
  const zones = zonesAt(ctx, i); if (!zones.length) return { status: 'nozone' };
  let best: Decision | null = null, why = 'nozone';
  for (const dir of [1, -1] as const) {
    const r = ctx.cfg.confirmEntry ? confirmed(ctx, i, dir, st) : evalDir(ctx, i, dir, zones, st); if (!r) continue;
    if ('miss' in r) { why = r.miss; continue; }
    const better = !best || (ctx.cfg.zoneMode ? Number(best.counterTrend) - Number(r.counterTrend) || r.score - best.score : r.score - best.score) > 0;   // zone mode: with-trend first
    if (better) best = r;
  }
  return best ? { status: 'signal', d: best } : { status: why };
}

/* ---------- wrapper used by the pipeline and the backtest ---------- */
export interface OpenSignal { direction: 'BUY' | 'SELL'; entryPrice: number }
export interface RecentSignal { zmid: number; candleTs: number }
export interface GenInput {
  symbol: string; bars: Candle[]; asOfTs: number;            // asOfTs = close time (seconds) of the last bar in `bars`
  rules: SymbolRules; cfg?: EngineCfg; spread?: number;
  data: { ok: boolean; code?: string; reason?: string };
  recentSignals?: RecentSignal[]; openSignals?: OpenSignal[]; origin?: 'LIVE' | 'PAPER' | 'BACKTEST';
  ctx?: Ctx;                                                  // backtests reuse one prepared context across many bars
  index?: number;                                             // with ctx: the bar index to decide at (default: last)
}
export type Stage = 'DATA' | 'ZONE' | 'TRIGGER' | 'TREND' | 'RISK' | 'DISCIPLINE' | 'SCORE';
export interface NoTrade { kind: 'NO_TRADE'; symbol: string; candleTs: number; code: string; stage: Stage; reason: string; strategyVersion: string }
export interface GeneratedSignal {
  kind: 'SIGNAL'; id: string; symbol: string; direction: 'BUY' | 'SELL'; tf: 'M5'; origin: 'LIVE' | 'PAPER' | 'BACKTEST';
  entryType: 'MARKET'; entryPrice: number; entryLow: number; entryHigh: number; sl: number; tp1: number; tp2: number; tp3: number; rr: number; rrTargets: [number, number, number];
  setup: string; strat: string; grade: string; score: number; counterTrend: boolean; maxHoldBars: number; slDistance: number; zmid: number;
  zone: ZoneRef; trend: { h4: number; h1: number; m15: number; main: number };
  paExplanation: string; sdExplanation: string; mtfExplanation: string; zoneId: string; zoneTf: string; strategyVersion: string; state: 'CONFIRMED';
  invalidationConditions: string[]; createdAt: number; expiresAt: number; candleTs: number; cautions: string[];
}
export type GenerationResult = GeneratedSignal | NoTrade;

export function fnv1a(s: string): string { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); }
export const signalId = (symbol: string, candleTs: number, direction: string, zoneId: string, origin: string) => `NOAR-${symbol}-${candleTs}-${direction}-${fnv1a(`${zoneId}|${origin}`)}`;
export const toBars = (c: Candle[]): Bar[] => c.map((x) => ({ t: x.ts * 1000, o: x.o, h: x.h, l: x.l, c: x.c }));
const p10 = (d: number) => 10 ** d, EPS = 1e-9;
const nearest = (x: number, d: number) => Math.round(x * p10(d) + (x >= 0 ? EPS : -EPS)) / p10(d);
const up = (x: number, d: number) => Math.ceil(x * p10(d) - EPS) / p10(d), down = (x: number, d: number) => Math.floor(x * p10(d) + EPS) / p10(d);
const MISS_TEXT: Record<string, [Stage, string]> = {
  warm: ['DATA', 'not enough closed M5 candles yet'], quiet: ['DATA', 'market too quiet (ATR below the minimum)'], wild: ['DATA', 'volatility spike: signals paused'], rollover: ['DATA', 'daily rollover hour'],
  nozone: ['ZONE', 'no support / resistance / supply / demand zone near price'], trigger: ['TRIGGER', 'price is at a zone but the M5 candle did not confirm'], chase: ['RISK', 'signal candle closed too far from the zone: no chasing'],
  counter: ['TREND', 'against the H4/H1 trend and not at a key H4/H1 zone'], wide: ['RISK', 'stop too wide'], cost: ['RISK', 'spread + slippage too large against the stop'], noroom: ['RISK', 'no room to the next opposing zone'],
  midrange: ['ZONE', 'middle of a range'], blocked: ['SCORE', 'blocked by a filter'], lowscore: ['SCORE', 'setup score below the minimum'],
};

export function generateSignal(i: GenInput): GenerationResult {
  const cfg = i.cfg ?? DEFAULT_CFG, d = i.rules.digits;
  const nt = (code: string, stage: Stage, reason: string): NoTrade => ({ kind: 'NO_TRADE', symbol: i.symbol, candleTs: i.asOfTs - TF_SECONDS.M5, code, stage, reason, strategyVersion: cfg.version });
  if (!i.data.ok) return nt(i.data.code ?? 'DATA_UNRELIABLE', 'DATA', i.data.reason ?? 'market data is not reliable: new signals suspended');
  const ctx = i.ctx ?? prepare(toBars(i.bars), i.rules, cfg); const idx = i.index ?? ctx.d.length - 1;
  if (idx < 20) return nt('NOT_ENOUGH_DATA', 'DATA', 'not enough closed M5 candles');
  if (ctx.d[idx].t / 1000 + TF_SECONDS.M5 !== i.asOfTs) return nt('CANDLE_MISMATCH', 'DATA', 'the last closed M5 candle is not the candle being analysed');
  const st: St = { zoneLast: (i.recentSignals ?? []).map((r) => ({ i: idx - Math.round((i.asOfTs - TF_SECONDS.M5 - r.candleTs) / TF_SECONDS.M5), zmid: r.zmid })) };
  const r = signalAt(ctx, idx, st);
  if (!r.d) { const [stage, text] = MISS_TEXT[r.status] ?? ['ZONE' as Stage, r.status]; return nt(r.status.toUpperCase(), stage, text); }
  const x = r.d, dir = x.dir > 0 ? 'BUY' : 'SELL', s = x.dir;
  // discipline: no hedging, no averaging
  const open = i.openSignals ?? [];
  const hedge = open.find((o) => o.direction !== dir);
  if (hedge) return nt('NO_HEDGING', 'DISCIPLINE', `an open ${hedge.direction} signal is still running on ${i.symbol}: no ${dir} until it is closed`);
  const worse = open.find((o) => s * (x.entry - o.entryPrice) < -EPS);
  if (worse) return nt('NO_AVERAGING', 'DISCIPLINE', `an open ${dir} signal is in at ${worse.entryPrice.toFixed(d)}; entering at the worse price would be averaging`);
  const spread = i.spread && i.spread > 0 ? i.spread : 0;
  const entry = nearest(x.entry + (dir === 'BUY' ? spread : 0), d);
  const risk0 = Math.abs(x.entry - x.sl);
  const sl = dir === 'BUY' ? down(entry - risk0, d) : up(entry + risk0, d), risk = s * (entry - sl);
  const tp1 = dir === 'BUY' ? up(entry + Math.abs(x.tp1 - x.entry), d) : down(entry - Math.abs(x.tp1 - x.entry), d);
  const tp2 = dir === 'BUY' ? up(entry + Math.abs(x.tp2 - x.entry), d) : down(entry - Math.abs(x.tp2 - x.entry), d);
  const rrs: [number, number, number] = [Number((s * (tp1 - entry) / risk).toFixed(3)), Number((s * (tp2 - entry) / risk).toFixed(3)), Number((s * (tp2 - entry) / risk).toFixed(3))];
  const created = i.asOfTs, candleTs = i.asOfTs - TF_SECONDS.M5, origin = i.origin ?? 'LIVE', z = x.zone;
  const trendTxt = `H4 ${trendWord(x.b4)}, H1 ${trendWord(x.b1)}, M15 ${trendWord(x.b15)}`;
  const mtfExplanation = x.counterTrend ? `${trendTxt}. COUNTER-TREND at a key ${z.tf} zone (strength ${z.strength}): short hold, auto-closed after ${x.hold} M5 bars.`
    : x.mainTrend === 0 ? `${trendTxt}. No clear H4/H1 trend: the M15 zone is played either way.` : `${trendTxt}. With the ${trendWord(x.mainTrend)} main trend.`;
  const sdExplanation = `${z.tf} ${dir === 'BUY' ? 'support / demand' : 'resistance / supply'} zone ${z.lo.toFixed(d)}-${z.hi.toFixed(d)}, strength ${z.strength}, ${z.touches} pivots, state ${z.life}${z.flip ? ', flipped (retest)' : ''}; setup ${x.setup}; score ${x.score} (${x.grade}).`;
  const paExplanation = `Signal candle: ${x.trigger}${x.sweep ? ' (wick swept the zone, closed back)' : ''}. Strategy ${x.strat}, regime ${x.reg}.`;
  const cautions = [`fixed risk: SL ${risk.toFixed(d)} from entry; TP1 / TP2 = ${rrs[0]}R / ${rrs[1]}R`];
  if (x.counterTrend) cautions.push(`counter-trend trade: take profit quickly (max ${x.hold} M5 bars)`);
  if (i.spread == null) cautions.push('spread unknown: entry and stop are not spread-adjusted');
  return { kind: 'SIGNAL', id: signalId(i.symbol, candleTs, dir, z.id, origin), symbol: i.symbol, direction: dir, tf: 'M5', origin, entryType: 'MARKET', entryPrice: entry, entryLow: entry, entryHigh: entry,
    sl, tp1, tp2, tp3: tp2, rr: rrs[0], rrTargets: rrs, setup: x.setup, strat: x.strat, grade: x.grade, score: x.score, counterTrend: x.counterTrend, maxHoldBars: x.hold, slDistance: Number(risk.toFixed(d)), zmid: z.mid, zone: z, trend: { h4: x.b4, h1: x.b1, m15: x.b15, main: x.mainTrend },
    paExplanation, sdExplanation, mtfExplanation, zoneId: z.id, zoneTf: z.tf, strategyVersion: cfg.version, state: 'CONFIRMED',
    invalidationConditions: [`An M5 candle closes ${dir === 'BUY' ? 'below' : 'above'} the stop at ${sl.toFixed(d)}`, `Held longer than ${x.hold} M5 bars: closed as MAX_HOLD`], createdAt: created, expiresAt: created + 3 * TF_SECONDS.M5, candleTs, cautions };
}
