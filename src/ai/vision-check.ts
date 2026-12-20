import type { Timeframe } from '../types.ts';
import type { SDZone } from '../engine/sd.ts';
import type { PAResult } from '../engine/pa.ts';
import type { VisionOutput } from './vision-schema.ts';

/**
 * Cross-check vision output against the deterministic engine (the stored OHLC is the ground truth).
 * Vision is CORROBORATION ONLY:
 *  - it never creates a zone, an entry, an SL or a TP (AI-only zones are listed but flagged unusable);
 *  - it can add caution flags; Phase 10 may use them to downgrade or veto, never to turn NO TRADE into a trade.
 */
export type VisionStatus = 'AGREES' | 'PARTIAL' | 'DISAGREES' | 'REJECTED' | 'UNAVAILABLE';
export interface ZoneMatch { aiTop: number; aiBottom: number; side: 'SUPPLY' | 'DEMAND'; matchedZoneId: string | null; overlap: number; }
export interface VisionAssessment {
  status: VisionStatus; tf: Timeframe; score: number;            // 0..1 agreement
  trendAgrees: boolean | null; zoneMatches: ZoneMatch[]; aiOnlyZones: number;
  cautions: string[];                                            // human-readable, safe to display
  reason?: string;                                               // for REJECTED / UNAVAILABLE
}

export const MIN_ZONE_OVERLAP = 0.5;   // fraction of the SMALLER zone covered by the other

export function zoneOverlap(aTop: number, aBot: number, bTop: number, bBot: number): number {
  const inter = Math.min(aTop, bTop) - Math.max(aBot, bBot);
  if (inter <= 0) return 0;
  return inter / Math.min(aTop - aBot, bTop - bBot);
}

export function crossCheck(v: VisionOutput, engine: { pa: PAResult; zones: SDZone[] }): VisionAssessment {
  const active = engine.zones.filter((z) => z.status === 'ACTIVE');
  const zoneMatches: ZoneMatch[] = v.zones.map((z) => {
    let best: { id: string; ov: number } | null = null;
    for (const e of active) {
      if (e.side !== z.side) continue;
      const ov = zoneOverlap(z.top, z.bottom, e.top, e.bottom);
      if (ov >= MIN_ZONE_OVERLAP && (!best || ov > best.ov)) best = { id: e.id, ov };
    }
    return { aiTop: z.top, aiBottom: z.bottom, side: z.side, matchedZoneId: best?.id ?? null, overlap: best?.ov ?? 0 };
  });
  const matched = zoneMatches.filter((m) => m.matchedZoneId).length;
  const aiOnlyZones = zoneMatches.length - matched;

  const engTrend = engine.pa.trend;
  const trendAgrees = v.trend === 'unclear' ? null : v.trend === engTrend;
  const cautions: string[] = [];
  if (trendAgrees === false) cautions.push(`Chart reading says ${v.trend}, engine structure says ${engTrend}`);
  if (v.structureChange) {
    const last = engine.pa.events[engine.pa.events.length - 1];
    const engineSawChoch = !!last && last.kind === 'CHOCH';
    if (!engineSawChoch) cautions.push('Chart reading suggests a structure change that the engine does not see');
  }
  if (aiOnlyZones > 0) cautions.push(`${aiOnlyZones} zone(s) seen only in the AI reading (ignored for trading)`);

  // Score: trend agreement 50%, zone agreement 50% (neutral 0.5 when a side has nothing to compare).
  const trendPart = trendAgrees === null ? 0.5 : trendAgrees ? 1 : 0;
  const zonePart = zoneMatches.length === 0 ? 0.5 : matched / zoneMatches.length;
  const score = Math.round((0.5 * trendPart + 0.5 * zonePart) * 100) / 100;
  const status: VisionStatus = trendAgrees === false && zonePart < 0.5 ? 'DISAGREES'
    : score >= 0.75 && trendAgrees !== false ? 'AGREES' : trendAgrees === false ? 'DISAGREES' : 'PARTIAL';
  return { status, tf: v.tf, score, trendAgrees, zoneMatches, aiOnlyZones, cautions };
}

export const rejected = (tf: Timeframe, reason: string): VisionAssessment =>
  ({ status: 'REJECTED', tf, score: 0, trendAgrees: null, zoneMatches: [], aiOnlyZones: 0, cautions: [], reason });
export const unavailable = (tf: Timeframe, reason: string): VisionAssessment =>
  ({ status: 'UNAVAILABLE', tf, score: 0, trendAgrees: null, zoneMatches: [], aiOnlyZones: 0, cautions: [], reason });
