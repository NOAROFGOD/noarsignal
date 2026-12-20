import { TF_SECONDS, type Candle, type Timeframe } from '../types.ts';
import { paConfirmation } from './patterns.ts';
import { evaluateMtf, zoneStrength, type MtfDecision, type MtfViews, type ZoneStrength } from './mtf.ts';
import { DEFAULT_SD, fineEntryEligibility, fineTouches, freshness, isRetestZone, rankZones, type SDConfig, type SDZone } from './sd.ts';
import type { PAResult } from './pa.ts';
import type { VisionAssessment } from '../ai/vision-check.ts';

/**
 * NOAR XAUUSD M5 scalping strategy v4 (see docs/STRATEGY.md): the signal generator.
 *
 * Pure and deterministic. It takes analysed views (PA + S&D per timeframe, built from CLOSED candles only) and returns either
 * one signal or an explained NO TRADE. It never calls a model and never touches storage: the caller supplies vision
 * assessments, existing signals and the data-health verdict. AI can only ADD caution or veto; it can never create a trade.
 *
 * Method: H4/H1 give the main trend and key support/resistance; M15 gives the zones (Supply/Demand, order blocks, minor S/R, and broken zones
 * flipped for break-and-retest); price must interact with an M15 zone; a closed M5 candle confirms (rejection / reversal, or continuation on a retest); then enter.
 * Risk is fixed: SL 1000 points (10.00 on gold), TP1 0.5R (500 points), TP2 1R (1000 points). No chasing, no averaging.
 *
 * Gate order (a candidate stops at the first failing gate, the furthest-reaching failure becomes the NO TRADE reason):
 *   1 ZONE interaction -> 2 TOUCH (touches 1..3, one signal per episode) -> 3 PA confirmation -> 4 MTF (trend / key-level rule)
 *   -> 5 ENTRY + fixed SL -> 6 DISCIPLINE (no averaging, no stacking on a zone) -> 7 RR / structure room -> 8 VISION veto.
 * This is a signal generator only: nothing here opens, modifies or closes an order.
 */
export const STRATEGY_VERSION = 'noar-xau-m5-scalp-v4.0.0';

export interface SignalConfig {
  minRr: number;                 // hard floor: TP1 must offer at least this RR after rounding
  tpRr: [number, number, number]; // RR targets for TP1..TP3. Strategy: TP1 0.5R, TP2 1R (TP3 = TP2: TP2 is the final target)
  slFixedDistance: number | null; // fixed stop distance in PRICE UNITS (gold 1000 points = 10.00). The strategy's stop: there is no structural stop
  slAtrMult: number | null;       // volatility stop for BTCUSD / EURUSD: SL = mult x M5 ATR(14), clamped to [slAtrMinPct, slAtrMaxPct] % of the entry price. Used when slFixedDistance is not set
  slAtrMinPct: number | null; slAtrMaxPct: number | null;
  slFixedPct: number | null;      // fixed stop distance as % of the entry price (BTCUSD / EURUSD). Used when neither slFixedDistance nor slAtrMult is set
  counterTrendMaxHoldBars: number; // counter-trend trades are short: they expire after this many M5 bars once active
  minEntryTouch: number; maxEntryTouch: number;  // entries allowed on touches min..max of a zone (strategy: frequent entries, so 1..3)
  marketMaxCtx: number;          // close within this many context ranges beyond the proximal edge -> MARKET, further -> LIMIT at the edge (never chase)
  expiryBars: number;            // signal lifetime in M5 bars
  digits: number;                // symbol price precision
  requireVision: boolean;        // if true a usable (non-rejected) vision reading is mandatory
  visionVeto: boolean;           // if true a vision DISAGREES vetoes the trade
  strategyVersion: string;
}
export const DEFAULT_SIGNAL: SignalConfig = {
  minRr: 0.5, tpRr: [0.5, 1, 1], minEntryTouch: 1, maxEntryTouch: 3, counterTrendMaxHoldBars: 36, slFixedDistance: 10, slAtrMult: null, slAtrMinPct: null, slAtrMaxPct: null, slFixedPct: null, marketMaxCtx: 0.5,
  expiryBars: 12, digits: 2, requireVision: false, visionVeto: true, strategyVersion: STRATEGY_VERSION,
};

/** Parse config from string vars (wrangler [vars] / settings). Invalid values throw: never silently fall back on a risk rule. */
export function parseSignalConfig(v: Record<string, string | undefined>): SignalConfig {
  const num = (k: string, d: number | null, min = -Infinity): number | null => {
    const raw = v[k]; if (raw == null || raw.trim() === '') return d;
    const n = Number(raw); if (!Number.isFinite(n) || n < min) throw new Error(`config ${k} invalid: ${raw}`); return n;
  };
  const minRr = num('MIN_RR', DEFAULT_SIGNAL.minRr, 0.1)!;
  let tpRr = DEFAULT_SIGNAL.tpRr;
  if (v.TP_RR && v.TP_RR.trim()) {
    const p = v.TP_RR.split(',').map((x) => Number(x.trim()));
    // Strategy has TP1 and TP2 only: two values give TP3 = TP2 (TP2 is the final target). Three values (legacy) must be increasing.
    if (p.length === 2) p.push(p[1]);
    if (p.length !== 3 || p.some((x) => !Number.isFinite(x) || x <= 0) || !(p[0] < p[1] && p[1] <= p[2])) throw new Error(`config TP_RR must be two increasing positive numbers (TP1,TP2): ${v.TP_RR}`);
    tpRr = [p[0], p[1], p[2]];
  }
  const fixD = num('SL_FIXED_DISTANCE', null, 0), fixP = num('SL_FIXED_PCT', null, 0);
  if ((fixD != null && fixD <= 0) || (fixP != null && (fixP <= 0 || fixP >= 50))) throw new Error('config SL_FIXED_DISTANCE must be > 0 and SL_FIXED_PCT between 0 and 50');
  const atrM = num('SL_ATR_MULT', null, 0), atrLo = num('SL_ATR_MIN_PCT', null, 0), atrHi = num('SL_ATR_MAX_PCT', null, 0);
  if ((atrM != null && atrM <= 0) || (atrLo != null && atrHi != null && atrLo > atrHi) || (atrHi != null && atrHi >= 50)) throw new Error('config SL_ATR_MULT must be > 0, SL_ATR_MIN_PCT <= SL_ATR_MAX_PCT < 50');
  const bool = (k: string, d: boolean) => (v[k] == null || v[k]!.trim() === '' ? d : v[k]!.trim().toLowerCase() === 'true');
  return { minRr, tpRr: [Math.max(tpRr[0], minRr), tpRr[1], tpRr[2]], slFixedDistance: fixD, slFixedPct: fixP, slAtrMult: atrM, slAtrMinPct: atrLo, slAtrMaxPct: atrHi,
    counterTrendMaxHoldBars: Math.floor(num('COUNTER_TREND_MAX_HOLD_BARS', DEFAULT_SIGNAL.counterTrendMaxHoldBars, 1)!), minEntryTouch: Math.floor(num('ENTRY_MIN_TOUCH', DEFAULT_SIGNAL.minEntryTouch, 1)!), maxEntryTouch: Math.floor(num('ENTRY_MAX_TOUCH', DEFAULT_SIGNAL.maxEntryTouch, 1)!),
    marketMaxCtx: num('MARKET_MAX_CTX', DEFAULT_SIGNAL.marketMaxCtx, 0)!,
    expiryBars: Math.floor(num('SIGNAL_EXPIRY_BARS', DEFAULT_SIGNAL.expiryBars, 1)!), digits: Math.floor(num('PRICE_DIGITS', DEFAULT_SIGNAL.digits, 0)!),
    requireVision: bool('REQUIRE_VISION', false), visionVeto: bool('VISION_VETO', true), strategyVersion: STRATEGY_VERSION };
}

// ---------- risk / position sizing ----------
export interface RiskSpec {
  balance: number; riskPct: number; maxRiskAmount?: number | null; currency: string;
  tickSize: number; tickValue: number;                       // tickValue = account-currency P/L of ONE tick for ONE lot, from the broker
  volumeMin: number; volumeStep: number; volumeMax: number;
}
export interface RiskResult { riskAmount: number; lossPerLot: number; lots: number | null; actualRisk: number | null; currency: string; note?: string; }

/** Theoretical position size. Returns null unless EVERY needed broker/account figure is present: never assumes a broker's contract. */
export function positionSize(spec: Partial<RiskSpec> | null | undefined, slDistance: number): RiskResult | null {
  if (!spec) return null;
  const { balance, riskPct, tickSize, tickValue, volumeMin, volumeStep, volumeMax, currency } = spec;
  if (![balance, riskPct, tickSize, tickValue, volumeMin, volumeStep, volumeMax].every((x) => typeof x === 'number' && Number.isFinite(x) && x > 0) || !currency) return null;
  if (!(slDistance > 0)) return null;
  let riskAmount = (balance! * riskPct!) / 100;
  if (spec.maxRiskAmount != null && spec.maxRiskAmount > 0) riskAmount = Math.min(riskAmount, spec.maxRiskAmount);
  const lossPerLot = (slDistance / tickSize!) * tickValue!;
  const raw = riskAmount / lossPerLot;
  let lots = Math.floor(raw / volumeStep! + 1e-9) * volumeStep!;
  lots = Math.min(lots, volumeMax!);
  const dp = Math.max(0, Math.ceil(-Math.log10(volumeStep!)));
  lots = Number(lots.toFixed(dp));
  if (lots < volumeMin!) return { riskAmount, lossPerLot, lots: null, actualRisk: null, currency: currency!, note: 'risk budget is below one minimum lot: not rounded up beyond the configured risk' };
  return { riskAmount, lossPerLot, lots, actualRisk: Number((lots * lossPerLot).toFixed(2)), currency: currency! };
}

// ---------- output types ----------
export type Stage = 'DATA' | 'ZONE' | 'TOUCH' | 'PA' | 'MTF' | 'ENTRY' | 'DISCIPLINE' | 'RR' | 'VISION' | 'DUPLICATE' | 'CONFLICT';
const STAGE_ORDER: Record<Stage, number> = { DATA: 0, ZONE: 1, TOUCH: 2, DUPLICATE: 2.5, PA: 3, MTF: 4, ENTRY: 5, DISCIPLINE: 5.5, RR: 6, VISION: 7, CONFLICT: 8 };

export interface CandidateReport { zoneId: string; zoneTf: Timeframe; direction: 'BUY' | 'SELL'; stage: Stage; passed: boolean; code: string; reason: string; }
export interface NoTrade { kind: 'NO_TRADE'; symbol: string; candleTs: number; code: string; stage: Stage; reason: string; candidates: CandidateReport[]; strategyVersion: string; }

export interface Trailing {
  afterTp1: { action: 'MOVE_SL_TO_ENTRY'; level: number };
  afterTp2: { action: 'TRAIL_BEHIND_M5_SWING'; minLevel: number; note: string };
}
export interface GeneratedSignal {
  kind: 'SIGNAL';
  id: string; symbol: string; direction: 'BUY' | 'SELL'; tf: 'M5'; origin: 'LIVE' | 'PAPER';
  entryType: 'MARKET' | 'LIMIT'; entryPrice: number; entryLow: number; entryHigh: number;
  sl: number; tp1: number; tp2: number; tp3: number;
  rr: number;                                            // RR to TP1 (the guaranteed minimum); all three in rrTargets
  rrTargets: [number, number, number];
  setup: 'ZONE_REACTION' | 'BREAK_RETEST';               // reaction at an M15 zone, or continuation on the retest of a broken zone
  zoneStrength: ZoneStrength;                            // zone quality, weighted toward the bigger timeframes
  counterTrend: boolean;                                 // against the H4/H1 trend: short hold only
  maxHoldBars: number | null;                            // M5 bars after entry before the signal is closed as MAX_HOLD (null = global MAX_TRACK_BARS)
  slDistance: number;
  paExplanation: string; sdExplanation: string; mtfExplanation: string;
  zoneId: string; zoneTf: Timeframe; strategyVersion: string; aiModel: string | null;
  state: 'CONFIRMED';
  invalidationConditions: string[];
  createdAt: number; expiresAt: number; candleTs: number;
  trailing: Trailing;
  risk: RiskResult | null;
  cautions: string[];                                    // vision cautions + config warnings (e.g. SL distance not configured)
  structureRoom: { obstacle: number | null; obstacleKind: string | null; tpBeyondStructure: [boolean, boolean, boolean] };
  alternatives: string[];                                // other valid zones that were not selected
}
export type GenerationResult = GeneratedSignal | NoTrade;

/** A signal that is still alive. `entryPrice` is its entry level. */
export interface OpenSignal { zoneId: string; direction: 'BUY' | 'SELL'; entryPrice: number; }
export interface GenInput {
  symbol: string; views: MtfViews; asOfTs: number;       // asOfTs = close time of the M5 candle being analysed
  spread?: number;                                       // price units, when the feed provides one (Yahoo does not); used for BUY market entries and SELL stops
  data: { ok: boolean; code?: string; reason?: string }; // freshness / feed-agreement verdict from the caller; !ok -> NO TRADE
  vision?: Partial<Record<Timeframe, VisionAssessment>>;
  recentSignals?: Array<{ zoneId: string; candleTs: number }>;
  openSignals?: OpenSignal[];                            // signals not yet closed (pending, active or past TP1/TP2): used for the no-averaging / no-stacking discipline
  m5Gaps?: number[];                                     // open times of M5 candles missing inside the loaded window (weekend closures already excluded)
  origin?: 'LIVE' | 'PAPER'; risk?: Partial<RiskSpec> | null; aiModel?: string | null;
  cfg?: SignalConfig; sd?: SDConfig; paPeriod?: number;
}

// ---------- helpers ----------
const EPS = 1e-9;
const p10 = (d: number) => 10 ** d;
const nearest = (x: number, d: number) => Math.round(x * p10(d) + (x >= 0 ? EPS : -EPS)) / p10(d);
const up = (x: number, d: number) => Math.ceil(x * p10(d) - EPS) / p10(d);
const down = (x: number, d: number) => Math.floor(x * p10(d) + EPS) / p10(d);
const fmt = (x: number, d: number) => x.toFixed(d);

export function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
export function signalId(symbol: string, candleTs: number, direction: string, zoneId: string, origin: string): string {
  return `NOAR-${symbol}-${candleTs}-${direction}-${fnv1a(`${zoneId}|${origin}`)}`;
}

const noTrade = (i: GenInput, cfg: SignalConfig, code: string, stage: Stage, reason: string, candidates: CandidateReport[] = []): NoTrade =>
  ({ kind: 'NO_TRADE', symbol: i.symbol, candleTs: i.asOfTs - TF_SECONDS.M5, code, stage, reason, candidates, strategyVersion: cfg.strategyVersion });

/** Nearest opposing structure between entry and beyond: opposing ACTIVE zone proximal edges (all tfs) and unbroken M15/H1 swings. */
export function nearestObstacle(views: MtfViews, dir: 'BUY' | 'SELL', entry: number, ownZoneId: string): { price: number; kind: string } | null {
  const s = dir === 'BUY' ? 1 : -1; let best: { price: number; kind: string } | null = null;
  const consider = (price: number, kind: string) => { const d = s * (price - entry); if (d > 0 && (!best || d < s * (best.price - entry))) best = { price, kind }; };
  for (const tf of ['M5', 'M15', 'H1'] as Timeframe[]) for (const z of views[tf].zones) {
    if (z.status !== 'ACTIVE' || z.id === ownZoneId || z.side === (dir === 'BUY' ? 'DEMAND' : 'SUPPLY')) continue;
    consider(dir === 'BUY' ? z.bottom : z.top, `${tf} ${z.side.toLowerCase()} zone ${z.id}`);
  }
  for (const tf of ['M15', 'H1'] as Timeframe[]) for (const sw of views[tf].pa.swings) {
    if (sw.broken || sw.type !== (dir === 'BUY' ? 'high' : 'low')) continue;
    consider(sw.price, `${tf} swing ${sw.type}`);
  }
  for (const sw of views.H4?.pa.swings ?? []) {
    if (sw.broken || sw.type !== (dir === 'BUY' ? 'high' : 'low')) continue;
    consider(sw.price, `H4 swing ${sw.type}`);
  }
  return best;
}

const trendWord = (pa: PAResult) => pa.trend;
function paText(views: MtfViews, conf: { reason: string; patterns: { name: string }[] }): string {
  const ev = views.M5.pa.events[views.M5.pa.events.length - 1];
  return `Signal candle: ${conf.reason}. M5 structure ${trendWord(views.M5.pa)}` +
    (ev ? `, last event ${ev.kind} ${ev.direction} at ${ev.level}` : '') + '. The candle shape was only counted because price arrived at the zone moving against the trade, or the shape is continuation-type.';
}
function sdText(z: SDZone, touch: number, touchFirstTs: number, st: ZoneStrength, d: number): string {
  const what = isRetestZone(z)
    ? `${z.tf} broken ${z.side === 'DEMAND' ? 'supply' : 'demand'} zone now acting as ${z.side.toLowerCase()} (break-and-retest) ${fmt(z.bottom, d)}-${fmt(z.top, d)}`
    : `${z.tf} ${z.pattern} ${z.side.toLowerCase()} zone ${fmt(z.bottom, d)}-${fmt(z.top, d)} (${z.baseCount} base candle${z.baseCount > 1 ? 's' : ''}, departure ${z.departureStrength.toFixed(1)}x context range)`;
  return `${what}, touch ${touch} (episode began ${new Date(touchFirstTs * 1000).toISOString()}); zone strength ${st.score} (${st.parts.join(', ') || 'no weighted factors'}).`;
}
function mtfText(m: MtfDecision): string {
  return `${m.classification.replace(/_/g, ' ').toLowerCase()}: ${m.reasons.join('; ')}` + (m.conflicts.length ? `. Timeframe conflicts noted: ${m.conflicts.join(', ')}.` : '.');
}

// ---------- candidate evaluation ----------
type Eval = { ok: false; report: CandidateReport } | { ok: true; report: CandidateReport; signal: GeneratedSignal; zone: SDZone };

function evaluate(i: GenInput, cfg: SignalConfig, z: SDZone, sdCfg: SDConfig): Eval {
  const { views } = i; const d = cfg.digits;
  const dir: 'BUY' | 'SELL' = z.side === 'DEMAND' ? 'BUY' : 'SELL'; const s = dir === 'BUY' ? 1 : -1;
  const m5 = views.M5.candles; const last = m5[m5.length - 1];
  const rep = (stage: Stage, passed: boolean, code: string, reason: string): CandidateReport => ({ zoneId: z.id, zoneTf: z.tf, direction: dir, stage, passed, code, reason });
  const fail = (stage: Stage, code: string, reason: string): Eval => ({ ok: false, report: rep(stage, false, code, reason) });

  // 1 ZONE interaction on the last closed M5 candle
  if (z.status !== 'ACTIVE') return fail('ZONE', 'ZONE_NOT_ACTIVE', `zone ${z.status.toLowerCase()}`);
  if (!(last.l <= z.top && last.h >= z.bottom)) return fail('ZONE', 'NO_ZONE_INTERACTION', 'last closed M5 candle is not in the zone');

  // 2 TOUCH: touches minEntryTouch..maxEntryTouch (default 1..3), measured at M5 resolution
  const zoneStart = z.formedTs + TF_SECONDS[z.tf];
  if (m5[0].ts > zoneStart) return fail('TOUCH', 'TOUCH_HISTORY_INCOMPLETE', 'M5 history does not reach back to when the zone formed, so earlier touches cannot be counted');
  if ((i.m5Gaps ?? []).some((g) => g >= zoneStart)) return fail('TOUCH', 'TOUCH_HISTORY_GAP', 'missing M5 candles since the zone formed: the touch count cannot be trusted');
  const ft = fineTouches(z, m5, 'M5', views[z.tf].pa.ctxRange || views.M5.pa.ctxRange, sdCfg);
  const el = fineEntryEligibility(z, ft, cfg.minEntryTouch, cfg.maxEntryTouch);
  if (!el.eligible) return fail('TOUCH', el.code, el.reason);
  const t2 = ft.touches[ft.touchCount - 1];   // the touch episode now in progress
  if ((i.recentSignals ?? []).some((r) => r.zoneId === z.id && r.candleTs >= t2.firstTs))
    return fail('DUPLICATE', 'DUPLICATE_IN_EPISODE', 'a signal was already produced for this zone during the current touch episode');

  // 3 PA confirmation (M5, closed candle, with context)
  const conf = paConfirmation(m5, views.M5.pa, dir, i.paPeriod ?? 14);
  if (!conf.confirmed) return fail('PA', 'PA_NOT_CONFIRMED', conf.reason);

  // 4 MTF
  const mtf = evaluateMtf(views, { direction: dir, zone: z });
  if (!mtf.allowed) return fail('MTF', `MTF_${mtf.code}`, mtf.reasons.join('; '));

  // 5 ENTRY + fixed SL. The stop is the strategy's fixed distance (gold 1000 points = 10.00; BTC / EUR: volatility or percentage stop), rounded OUTWARD so it is never
  // tighter than asked. There is no structural stop. Targets are RR multiples of this distance.
  const ctx = views.M5.pa.ctxRange; const spread = i.spread && i.spread > 0 ? i.spread : 0;
  const prox = dir === 'BUY' ? z.top : z.bottom;
  const closeBeyondProx = s * (last.c - prox);
  if (s * (last.c - (dir === 'BUY' ? z.bottom : z.top)) <= 0) return fail('ENTRY', 'CLOSE_BEYOND_DISTAL', 'signal candle closed beyond the zone distal edge');
  // Never chase: a close already extended beyond the zone is NOT bought/sold at market; the order waits for the retest at the zone edge.
  const entryType: 'MARKET' | 'LIMIT' = closeBeyondProx <= cfg.marketMaxCtx * ctx ? 'MARKET' : 'LIMIT';
  const entryRaw = entryType === 'LIMIT' ? prox : dir === 'BUY' ? last.c + spread : last.c;
  const entry = nearest(entryRaw, d);
  const volDist = cfg.slAtrMult != null && ctx > 0 ? Math.min(Math.max(cfg.slAtrMult * ctx, entry * (cfg.slAtrMinPct ?? 0) / 100), cfg.slAtrMaxPct != null ? entry * cfg.slAtrMaxPct / 100 : Infinity) : null;
  const fixedDist = cfg.slFixedDistance ?? volDist ?? (cfg.slFixedPct != null ? entry * cfg.slFixedPct / 100 : null);
  if (fixedDist == null) return fail('ENTRY', 'SL_NOT_CONFIGURED', 'no fixed stop is configured (SL_FIXED_DISTANCE, SL_ATR_MULT or SL_FIXED_PCT): the strategy has no structural stop, so no trade');
  const sl = dir === 'BUY' ? down(entry - fixedDist, d) : up(entry + fixedDist, d);
  const risk = s * (entry - sl);
  if (!(risk > 0)) return fail('ENTRY', 'ENTRY_BEYOND_SL', 'the fixed stop is not on the losing side of the entry');

  // opposing-zone conflict: entering inside an opposing zone is a Supply/Demand conflict -> no trade
  for (const tf of ['M5', 'M15', 'H1'] as Timeframe[]) for (const o of views[tf].zones) {
    if (o.status !== 'ACTIVE' || o.side === z.side) continue;
    if (entry <= o.top && entry >= o.bottom) return fail('ENTRY', 'INSIDE_OPPOSING_ZONE', `entry lies inside an opposing ${tf} ${o.side.toLowerCase()} zone ${o.id}`);
  }

  // 6 DISCIPLINE: no averaging (never add to a same-direction signal at a WORSE price than its entry) and no stacking a second signal on a zone that already has one open.
  // A new, independent setup at an equal or better price is allowed: the strategy wants frequent entries, but every one must pass every gate.
  const open = i.openSignals ?? [];
  const onZone = open.find((o) => o.zoneId === z.id);
  if (onZone) return fail('DISCIPLINE', 'DUPLICATE_OPEN_ZONE', `a ${onZone.direction} signal on zone ${z.id} is still open: no stacking on the same setup`);
  const worse = open.find((o) => o.direction === dir && s * (entry - o.entryPrice) < -EPS);
  if (worse) return fail('DISCIPLINE', 'NO_AVERAGING', `an open ${dir} signal is in at ${fmt(worse.entryPrice, d)}; entering at the worse price ${fmt(entry, d)} would be averaging`);

  // 7 TP / RR (rounded so the realised RR is never below the target) and room to the nearest opposing structure
  const tpRaw = cfg.tpRr.map((r) => entry + s * r * risk);
  const tps = tpRaw.map((x) => (dir === 'BUY' ? up(x, d) : down(x, d))) as [number, number, number];
  const rrs = tps.map((t) => Number((s * (t - entry) / risk).toFixed(3))) as [number, number, number];
  if (rrs[0] + EPS < cfg.minRr) return fail('RR', 'RR_BELOW_MIN', `TP1 RR ${rrs[0]} is below the minimum ${cfg.minRr}`);
  if (!(s * (tps[0] - entry) > 0 && s * (tps[1] - tps[0]) > 0 && s * (tps[2] - tps[1]) >= 0)) return fail('RR', 'TP_INVALID', 'take-profit levels are not strictly ordered');
  const ob = nearestObstacle(views, dir, entry, z.id);
  if (ob && s * (ob.price - entry) < cfg.minRr * risk - EPS) return fail('RR', 'RR_BLOCKED_BY_STRUCTURE', `nearest opposing structure (${ob.kind} at ${fmt(ob.price, d)}) leaves less than ${cfg.minRr}R of room`);
  const beyond = tps.map((t) => !!ob && s * (t - ob.price) > 0) as [boolean, boolean, boolean];

  // 8 VISION: caution or veto only
  const cautions: string[] = [];
  if (i.spread == null) cautions.push('spread unknown: entry and stop are not spread-adjusted');
  cautions.push(`fixed stop: SL ${fmt(risk, d)} (${(risk / entry * 100).toFixed(2)}% of price${volDist != null && cfg.slFixedDistance == null ? `, ${cfg.slAtrMult}x M5 ATR within ${cfg.slAtrMinPct ?? 0}-${cfg.slAtrMaxPct ?? 'no cap'}%` : ''}) from entry; TP1 / TP2 = ${cfg.tpRr[0]}R / ${cfg.tpRr[1]}R`);
  if (ob && beyond[1]) cautions.push(`TP2/TP3 lie beyond opposing structure (${ob.kind} at ${fmt(ob.price, d)}); consider partial exits`);
  const vis = i.vision ?? {}; let usable = 0;
  for (const tf of ['M5', 'M15', 'H1'] as Timeframe[]) {
    const a = vis[tf]; if (!a) continue;
    if (a.status === 'REJECTED' || a.status === 'UNAVAILABLE') { cautions.push(`${tf} chart reading ${a.status.toLowerCase()}: ${a.reason ?? 'no detail'}`); continue; }
    usable++;
    for (const c of a.cautions) cautions.push(`${tf} chart: ${c}`);
    if (a.status === 'DISAGREES' && cfg.visionVeto) return fail('VISION', 'VISION_DISAGREES', `${tf} chart reading disagrees with the rule-based analysis; downgraded to NO TRADE`);
  }
  if (cfg.requireVision && usable === 0) return fail('VISION', 'VISION_REQUIRED', 'a usable chart reading is required but none is available');

  const created = i.asOfTs, expires = created + cfg.expiryBars * TF_SECONDS.M5;
  const candleTs = i.asOfTs - TF_SECONDS.M5; const origin = i.origin ?? 'LIVE';
  const entryLow = entryType === 'MARKET' && dir === 'BUY' ? nearest(last.c, d) : entry;
  const entryHigh = entryType === 'MARKET' && dir === 'BUY' ? entry : entry;
  const slDist = Number(risk.toFixed(d));
  const distal = dir === 'BUY' ? z.bottom : z.top;
  const inval = [
    `An M5 candle closes ${dir === 'BUY' ? 'below' : 'above'} the stop at ${fmt(sl, d)}`,
    `Zone ${z.id} is invalidated by a close ${dir === 'BUY' ? 'below' : 'above'} its distal edge ${fmt(distal, d)}`,
    `An H1 CHoCH forms against the ${dir} direction`,
    ...(entryType === 'LIMIT' ? [`Price reaches TP1 ${fmt(tps[0], d)} before the limit entry ${fmt(entry, d)} is filled`] : []),
    `The signal expires at ${new Date(expires * 1000).toISOString()} if not resolved`,
  ];
  const h4Sign = views.H4 ? (views.H4.pa.trend === 'bullish' ? 1 : views.H4.pa.trend === 'bearish' ? -1 : 0) : 0;
  const counterTrend = mtf.classification === 'COUNTERTREND_HTF_ZONE' || h4Sign === -s;
  if (counterTrend) cautions.push(`counter-trend trade: take profit quickly, auto-closed after ${cfg.counterTrendMaxHoldBars} M5 bars (${Math.round(cfg.counterTrendMaxHoldBars * 5 / 60 * 10) / 10} h)`);
  const strength = zoneStrength(views, z); const retest = isRetestZone(z);
  const signal: GeneratedSignal = {
    kind: 'SIGNAL', id: signalId(i.symbol, candleTs, dir, z.id, origin), symbol: i.symbol, direction: dir, tf: 'M5', origin,
    entryType, entryPrice: entry, entryLow: Math.min(entryLow, entryHigh), entryHigh: Math.max(entryLow, entryHigh),
    sl, tp1: tps[0], tp2: tps[1], tp3: tps[2], rr: rrs[0], rrTargets: rrs, setup: retest ? 'BREAK_RETEST' : 'ZONE_REACTION', zoneStrength: strength, counterTrend, maxHoldBars: counterTrend ? cfg.counterTrendMaxHoldBars : null, slDistance: slDist,
    paExplanation: paText(views, conf), sdExplanation: sdText(z, t2.episode, t2.firstTs, strength, d), mtfExplanation: mtfText(mtf),
    zoneId: z.id, zoneTf: z.tf, strategyVersion: cfg.strategyVersion, aiModel: usable > 0 ? i.aiModel ?? null : null,
    state: 'CONFIRMED', invalidationConditions: inval, createdAt: created, expiresAt: expires, candleTs,
    trailing: { afterTp1: { action: 'MOVE_SL_TO_ENTRY', level: entry },
      afterTp2: { action: 'TRAIL_BEHIND_M5_SWING', minLevel: tps[0], note: `after TP2, trail the stop behind the latest confirmed M5 swing ${dir === 'BUY' ? 'low' : 'high'}, never loosening it and never past TP1` } },
    risk: positionSize(i.risk, risk), cautions,
    structureRoom: { obstacle: ob ? ob.price : null, obstacleKind: ob ? ob.kind : null, tpBeyondStructure: beyond }, alternatives: [],
  };
  return { ok: true, report: rep('VISION', true, 'OK', `${entryType} ${dir}, SL ${fmt(sl, d)}, RR ${rrs[0]}`), signal, zone: z };
}

export function generateSignal(i: GenInput): GenerationResult {
  const cfg = i.cfg ?? DEFAULT_SIGNAL; const sdCfg = i.sd ?? DEFAULT_SD;
  if (!i.data.ok) return noTrade(i, cfg, i.data.code ?? 'DATA_UNRELIABLE', 'DATA', i.data.reason ?? 'market data is not reliable: new signals suspended');
  const m5 = i.views.M5.candles;
  if (m5.length < 20) return noTrade(i, cfg, 'NOT_ENOUGH_DATA', 'DATA', 'not enough closed M5 candles');
  const last = m5[m5.length - 1];
  if (last.ts + TF_SECONDS.M5 !== i.asOfTs) return noTrade(i, cfg, 'CANDLE_MISMATCH', 'DATA', 'the last closed M5 candle is not the candle being analysed');

  const zones: SDZone[] = [];
  for (const tf of ['M15'] as Timeframe[]) zones.push(...i.views[tf].zones.filter((z) => z.status === 'ACTIVE'));
  const evals = zones.map((z) => evaluate(i, cfg, z, sdCfg));
  const reports = evals.map((e) => e.report).filter((r) => r.stage !== 'ZONE' || r.code !== 'NO_ZONE_INTERACTION');
  const valid = evals.filter((e): e is Extract<Eval, { ok: true }> => e.ok);

  if (valid.length) {
    const dirs = new Set(valid.map((v) => v.signal.direction));
    if (dirs.size > 1) return noTrade(i, cfg, 'STRATEGY_CONFLICT', 'CONFLICT', 'valid BUY and SELL setups exist on the same candle: conflicting context, no trade', reports);
    // Several valid setups: the strongest zone wins (bigger timeframes weigh more); ties fall back to the deterministic zone ranking.
    const order = rankZones(valid.map((v) => v.zone), i.views.H1.pa.trend, i.views.H4?.pa.trend); const pos = new Map(order.map((z, k) => [z.id, k]));
    const best = [...valid].sort((a, b) => zoneStrength(i.views, b.zone).score - zoneStrength(i.views, a.zone).score || pos.get(a.zone.id)! - pos.get(b.zone.id)!)[0];
    best.signal.alternatives = valid.filter((v) => v !== best).map((v) => v.zone.id);
    return best.signal;
  }
  if (!reports.length) return noTrade(i, cfg, 'NO_ZONE_INTERACTION', 'ZONE', 'price is not interacting with any active zone', []);
  const far = reports.reduce((a, b) => (STAGE_ORDER[b.stage] > STAGE_ORDER[a.stage] ? b : a));
  return noTrade(i, cfg, far.code, far.stage, far.reason, reports);
}

/**
 * Swing-based trailing-stop recommendation for a tracked signal (advisory; Phase 13 tracking will call it).
 * TP1_HIT -> entry; TP2_HIT -> behind the latest confirmed M5 swing beyond TP1. Never loosens `currentSl`.
 */
export function trailRecommendation(sig: Pick<GeneratedSignal, 'direction' | 'entryPrice' | 'tp1' | 'trailing'>, state: 'ACTIVE' | 'TP1_HIT' | 'TP2_HIT', m5pa: PAResult, currentSl: number, digits = 2):
  { level: number; basis: string } | null {
  const s = sig.direction === 'BUY' ? 1 : -1;
  const better = (lvl: number) => s * (lvl - currentSl) > EPS;
  if (state === 'TP1_HIT') return better(sig.entryPrice) ? { level: sig.entryPrice, basis: 'breakeven after TP1' } : null;
  if (state !== 'TP2_HIT') return null;
  const sw = [...m5pa.swings].reverse().find((x) => x.type === (s === 1 ? 'low' : 'high') && s * (x.price - sig.entryPrice) > 0);
  if (!sw) return better(sig.tp1) ? { level: sig.tp1, basis: 'TP1 (no confirmed M5 swing beyond entry yet)' } : null;
  const lvl = s === 1 ? down(sw.price, digits) : up(sw.price, digits);
  const capped = s === 1 ? Math.min(lvl, down(sig.tp1, digits)) : Math.max(lvl, up(sig.tp1, digits));   // never beyond TP1
  return better(capped) ? { level: capped, basis: `confirmed M5 swing ${s === 1 ? 'low' : 'high'}` } : null;
}

export type { Candle };

/** Broker/account figures from string vars. Returns null when nothing is configured; throws on a malformed number. */
export function parseRiskSpec(v: Record<string, string | undefined>): Partial<RiskSpec> | null {
  const map: Array<[keyof RiskSpec, string]> = [['balance', 'ACCOUNT_BALANCE'], ['riskPct', 'RISK_PCT'], ['maxRiskAmount', 'MAX_RISK_AMOUNT'], ['tickSize', 'TICK_SIZE'],
    ['tickValue', 'TICK_VALUE'], ['volumeMin', 'VOLUME_MIN'], ['volumeStep', 'VOLUME_STEP'], ['volumeMax', 'VOLUME_MAX']];
  const out: Record<string, unknown> = {}; let any = false;
  for (const [k, e] of map) { const raw = v[e]; if (raw == null || raw.trim() === '') continue; const n = Number(raw); if (!Number.isFinite(n) || n <= 0) throw new Error(`config ${e} invalid: ${raw}`); out[k] = n; any = true; }
  if (v.ACCOUNT_CURRENCY && v.ACCOUNT_CURRENCY.trim()) { out.currency = v.ACCOUNT_CURRENCY.trim().toUpperCase(); any = true; }
  return any ? (out as Partial<RiskSpec>) : null;
}
