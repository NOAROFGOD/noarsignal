import type { Timeframe } from '../types.ts';

/**
 * AI chart-reading output contract (the model reads a candle table; "vision" is the historical name). Everything the model returns is UNTRUSTED text: it is parsed, validated and
 * clamped here before anything else sees it. Invalid / unclear output is REJECTED, never repaired or guessed.
 */
export const PROMPT_VERSION = 'candles-v1';

export type VTrend = 'bullish' | 'bearish' | 'range' | 'unclear';
export interface VisionZone { side: 'SUPPLY' | 'DEMAND'; top: number; bottom: number; confidence: number; }
export interface VisionEvent { kind: 'BOS' | 'CHOCH'; direction: 'up' | 'down'; price: number; }
export interface VisionPattern { name: string; direction: 'BUY' | 'SELL'; price: number; }
export interface VisionOutput {
  readable: true; tf: Timeframe; confidence: number;
  trend: VTrend; structureChange: boolean;
  events: VisionEvent[]; zones: VisionZone[]; patterns: VisionPattern[];
  notes: string;                       // display only; never fed to the strategy engine
}
export type ParseResult = { ok: true; value: VisionOutput } | { ok: false; code: 'NOT_JSON' | 'UNREADABLE' | 'INVALID' | 'LOW_CONFIDENCE' | 'OUT_OF_RANGE'; errors: string[] };

export interface PriceBounds { low: number; high: number; }
export interface ParseOptions { tf: Timeframe; bounds: PriceBounds; minConfidence: number; maxZones?: number; }

const MAX_ZONES = 8, MAX_EVENTS = 6, MAX_PATTERNS = 6, MAX_NOTES = 300;
const PATTERN_NAMES = new Set(['ENGULFING', 'PIN_BAR', 'REJECTION', 'DISPLACEMENT', 'INSIDE_BAR_BREAKOUT', 'DOJI', 'MORNING_STAR', 'EVENING_STAR', 'OTHER']);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** Pull the first balanced top-level JSON object out of model text (handles ``` fences and chatter). */
export function extractJson(text: string): unknown | null {
  const s = text.replace(/```(?:json)?/gi, '');
  const start = s.indexOf('{'); if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) { try { return JSON.parse(s.slice(start, i + 1)); } catch { return null; } }
  }
  return null;
}

/** Strip control chars / markup so notes are safe to display and cannot smuggle instructions via formatting. */
export function sanitizeNote(x: unknown): string {
  if (typeof x !== 'string') return '';
  return x.replace(/[\u0000-\u001f\u007f<>`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_NOTES);
}

export function parseVisionOutput(raw: unknown, o: ParseOptions): ParseResult {
  const text = typeof raw === 'string' ? raw : null;
  const obj = text !== null ? extractJson(text) : raw;
  if (!isObj(obj)) return { ok: false, code: 'NOT_JSON', errors: ['model output is not a JSON object'] };
  if (obj.readable === false) return { ok: false, code: 'UNREADABLE', errors: [sanitizeNote(obj.unclear_reason) || 'model reports image unreadable'] };
  if (obj.readable !== true) return { ok: false, code: 'INVALID', errors: ['readable must be true or false'] };

  const errors: string[] = [];
  const conf = obj.confidence;
  if (!isNum(conf) || conf < 0 || conf > 1) errors.push('confidence must be 0..1');
  const trend = obj.trend;
  if (trend !== 'bullish' && trend !== 'bearish' && trend !== 'range' && trend !== 'unclear') errors.push('trend invalid');
  if (typeof obj.structure_change !== 'boolean') errors.push('structure_change must be boolean');
  if (obj.tf !== o.tf) errors.push(`tf mismatch (expected ${o.tf})`);
  for (const k of ['zones', 'events', 'patterns']) if (!Array.isArray(obj[k])) errors.push(`${k} must be an array`);
  if (errors.length) return { ok: false, code: 'INVALID', errors };

  const maxZ = o.maxZones ?? MAX_ZONES;
  const zonesIn = obj.zones as unknown[], evIn = obj.events as unknown[], paIn = obj.patterns as unknown[];
  if (zonesIn.length > maxZ || evIn.length > MAX_EVENTS || paIn.length > MAX_PATTERNS) return { ok: false, code: 'INVALID', errors: ['too many items (likely hallucinated)'] };

  const { low, high } = o.bounds; const span = high - low; const tol = span * 0.15;
  const inRange = (p: number) => p >= low - tol && p <= high + tol;
  const zones: VisionZone[] = [], events: VisionEvent[] = [], patterns: VisionPattern[] = [];
  const range: string[] = [];

  zonesIn.forEach((z, i) => {
    if (!isObj(z) || (z.side !== 'SUPPLY' && z.side !== 'DEMAND') || !isNum(z.top) || !isNum(z.bottom) || !isNum(z.confidence) || z.confidence < 0 || z.confidence > 1) { errors.push(`zone[${i}] malformed`); return; }
    if (z.top <= z.bottom) { errors.push(`zone[${i}] top must be above bottom`); return; }
    if (z.top - z.bottom > span * 0.5) { errors.push(`zone[${i}] implausibly thick`); return; }
    if (!inRange(z.top) || !inRange(z.bottom)) { range.push(`zone[${i}] outside visible price range`); return; }
    zones.push({ side: z.side, top: z.top, bottom: z.bottom, confidence: z.confidence });
  });
  evIn.forEach((e, i) => {
    if (!isObj(e) || (e.kind !== 'BOS' && e.kind !== 'CHOCH') || (e.direction !== 'up' && e.direction !== 'down') || !isNum(e.price)) { errors.push(`event[${i}] malformed`); return; }
    if (!inRange(e.price)) { range.push(`event[${i}] outside visible price range`); return; }
    events.push({ kind: e.kind, direction: e.direction, price: e.price });
  });
  paIn.forEach((p, i) => {
    if (!isObj(p) || typeof p.name !== 'string' || !PATTERN_NAMES.has(p.name) || (p.direction !== 'BUY' && p.direction !== 'SELL') || !isNum(p.price)) { errors.push(`pattern[${i}] malformed`); return; }
    if (!inRange(p.price)) { range.push(`pattern[${i}] outside visible price range`); return; }
    patterns.push({ name: p.name, direction: p.direction, price: p.price });
  });
  if (errors.length) return { ok: false, code: 'INVALID', errors };
  // Any price the chart cannot contain means the model is not reading this chart -> reject the whole analysis.
  if (range.length) return { ok: false, code: 'OUT_OF_RANGE', errors: range };
  if ((conf as number) < o.minConfidence) return { ok: false, code: 'LOW_CONFIDENCE', errors: [`confidence ${(conf as number).toFixed(2)} below ${o.minConfidence}`] };

  return { ok: true, value: { readable: true, tf: o.tf, confidence: conf as number, trend: trend as VTrend,
    structureChange: obj.structure_change as boolean, events, zones, patterns, notes: sanitizeNote(obj.notes) } };
}
