import type { Candle, Timeframe } from '../src/types.ts';
import { analyzeStructure, type PAResult, type StructureEvent, type Trend } from '../src/engine/pa.ts';
import type { SDZone } from '../src/engine/sd.ts';
import type { MtfViews, TfView } from '../src/engine/mtf.ts';
import { path, bar } from './helpers.ts';

/** SYNTHETIC fixtures. A demand zone [100,101] first approached (touch 1), left, then retested (touch 2) ending in a bullish engulfing candle. */
export const SEC = { M5: 300, M15: 900, H1: 3600 } as const;
export const T0 = 1_800_000_000 - (1_800_000_000 % 3600);

export function demandZone(over: Partial<SDZone> = {}): SDZone {
  return { id: 'M15:DEMAND:DBR:test', tf: 'M15', pattern: 'DBR', side: 'DEMAND', top: 101, bottom: 100, baseCount: 2, departureStrength: 2,
    formedIdx: 0, formedTs: T0 - 900, touchCount: 0, touches: [], reactions: 0, status: 'ACTIVE', ...over };
}
export function supplyZone(over: Partial<SDZone> = {}): SDZone {
  return demandZone({ id: 'M15:SUPPLY:RBD:test', pattern: 'RBD', side: 'SUPPLY', top: 120, bottom: 119, ...over });
}

/** pivots walk: 110 -> 100.6 (touch 1) -> 108 (leave) -> 100.6 (touch 2) then final candle `last`. */
export function retestCandles(finalBar: (prev: Candle) => Candle, pivots = [110, 100.6, 108, 100.6]): Candle[] {
  const c = path(pivots, 14, 0.2, T0, 300);   // 14 bars per leg: an M15 zone needs 9 M5 bars away to separate two touches
  c.push(finalBar(c[c.length - 1]));
  return c;
}
export const bullEngulf = (prev: Candle): Candle => bar(prev.ts + 300, prev.c - 0.1, prev.c + 1.0, 0.1, 0.05, 0.3);
export const bearEngulfAtSupply = (prev: Candle): Candle => bar(prev.ts + 300, prev.c + 0.1, prev.o - 0.3, 0.1, 0.3, 0.05);

const ev = (kind: 'BOS' | 'CHOCH', direction: 'up' | 'down', idx: number, tf: Timeframe, ts: number): StructureEvent => ({ kind, direction, idx, ts, level: 100, swingTs: 0, context: 'trend' });
export function stubView(tf: Timeframe, trend: Trend, candles: Candle[], events: StructureEvent[] = [], zones: SDZone[] = [], range: PAResult['range'] = null): TfView {
  return { tf, candles, pa: { swings: [], events, trend, range, ctxRange: 1 }, zones };
}
/** A flat, valid-looking higher-timeframe candle series long enough to be "fresh" at asOf. */
export function htfCandles(tf: Timeframe, upTo: number, n = 60): Candle[] {
  const out: Candle[] = []; const sec = SEC[tf]; const end = Math.floor(upTo / sec) * sec;
  for (let k = n; k >= 1; k--) out.push({ symbol: 'XAUUSD', tf, ts: end - k * sec, o: 105, h: 106, l: 104, c: 105, source: 'test', closed: true });
  return out;
}
export function makeViews(m5: Candle[], h1Trend: Trend, m15Trend: Trend, zones: { M5?: SDZone[]; M15?: SDZone[]; H1?: SDZone[] } = {}, m5Events?: StructureEvent[]): MtfViews {
  const asOf = m5[m5.length - 1].ts + 300; const pa = analyzeStructure(m5);
  return {
    H1: stubView('H1', h1Trend, htfCandles('H1', asOf), [], zones.H1 ?? []),
    M15: (() => { const v = stubView('M15', m15Trend, htfCandles('M15', asOf), [], zones.M15 ?? []); v.pa.ctxRange = pa.ctxRange; return v; })(),   // zone touches are measured against the M5 context range
    M5: { tf: 'M5', candles: m5, pa: m5Events ? { ...pa, events: m5Events } : pa, zones: zones.M5 ?? [] },
  };
}

/**
 * Real-engine scenario (strategy v2: entry zones are M15 only). SYNTHETIC.
 * A DBR demand zone forms on M15, is touched, price leaves, then retests (touch 2). `realScenarioM15` is the M15 series; `realScenario` is the M5 series that
 * walks through the same path (every M15 candle split into three M5 candles) and, for 'signal', ends in one bullish engulfing M5 candle.
 */
const B0 = 100;
type Stop = 'zone' | 'touch1' | 'touch2' | 'signal';
const mk = (ts: number, o: number, c: number, upW = 0.1, dnW = 0.1, tf: Timeframe = 'M15'): Candle => ({ ...bar(ts, o, c, 0.1, upW, dnW), tf });
function m15Path(stopAfter: Stop): Candle[] {
  const S = 900; const nb = (c: Candle[], o: number, cl: number, upW = 0.1, dnW = 0.1) => { c.push(mk(c[c.length - 1].ts + S, o, cl, upW, dnW)); };
  const pullTo = (c: Candle[], to: number) => { const l = c[c.length - 1].c; nb(c, l, (l + to) / 2 + 1); nb(c, (l + to) / 2 + 1, to + 0.2, 0.1, 0.1); };
  const lead = path([B0 + 10, B0], 5, 0.2, T0, S).map((x) => ({ ...x, tf: 'M15' as const })); const t = lead[lead.length - 1].ts;
  const c = [...lead, mk(t + S, B0, B0 + 0.1), mk(t + 2 * S, B0 + 0.1, B0 - 0.05), mk(t + 3 * S, B0, B0 + 4.5)];
  for (const [o, cl] of [[104.5, 106], [106, 108], [108, 110], [110, 111.5], [111.5, 112]]) nb(c, o, cl);
  if (stopAfter === 'zone') return c;
  pullTo(c, 100.6); nb(c, 100.6, 100.4, 0.1, 0.5); nb(c, 100.4, 100.3, 0.1, 0.2);
  if (stopAfter === 'touch1') return c;
  for (const [o, cl] of [[100.3, 103], [103, 106], [106, 109], [109, 111]]) nb(c, o, cl);
  pullTo(c, 103); nb(c, 103, 100.4, 0.1, 0.5);   // decisive counter-move into the zone: the PA rule wants >= 0.5 context range over the 3 M5 bars before the signal bar
  return c;
}
export function realScenarioM15(stopAfter: Stop = 'signal'): Candle[] { return m15Path(stopAfter); }
export function realScenario(stopAfter: Stop = 'signal'): Candle[] {
  const out: Candle[] = [];
  for (const m of m15Path(stopAfter)) for (let k = 0; k < 3; k++) {
    const o = m.o + ((m.c - m.o) * k) / 3, cl = m.o + ((m.c - m.o) * (k + 1)) / 3;
    out.push({ ...bar(m.ts + 300 * k, o, cl, 0.1, Math.max(0, m.h - Math.max(m.o, m.c)), Math.max(0, Math.min(m.o, m.c) - m.l)), tf: 'M5' });
  }
  if (stopAfter === 'signal') { const p = out[out.length - 1]; out.push(bar(p.ts + 300, p.c - 0.05, p.c + 1.0, 0.1, 0.05, 0.25)); }
  return out;
}
/** Higher-timeframe uptrend (HH/HL) ending at the last fully closed candle before `asOf`. Straight legs: no zones. */
export function htfUptrend(tf: 'M15' | 'H1', asOf: number): Candle[] {
  const sec = SEC[tf]; const base = path([60, 78, 70, 92, 84, 104, 97, 112, 106, 118, 112, 120], 4, 0.3, 0, sec);
  const end = Math.floor(asOf / sec) * sec - sec; const shift = end - base[base.length - 1].ts;
  return base.map((c) => ({ ...c, tf, ts: c.ts + shift }));
}
