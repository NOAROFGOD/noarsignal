import type { Candle } from '../types.ts';
import { ctxRangeAt, type PAResult } from './pa.ts';

export type PatternName = 'ENGULFING' | 'PIN_BAR' | 'REJECTION' | 'DISPLACEMENT' | 'INSIDE_BAR_BREAKOUT';
export interface Pattern { name: PatternName; direction: 'BUY' | 'SELL'; idx: number; kind: 'reversal' | 'continuation'; }

const body = (x: Candle) => Math.abs(x.c - x.o);
const rng = (x: Candle) => x.h - x.l;
const upWick = (x: Candle) => x.h - Math.max(x.o, x.c);
const dnWick = (x: Candle) => Math.min(x.o, x.c) - x.l;

/** Raw candle shapes on candle i (needs i>=1). Shape alone is NOT a signal; see paConfirmation. */
export function detectPatterns(c: Candle[], i: number, period = 14): Pattern[] {
  if (i < 1) return [];
  const cur = c[i], prev = c[i - 1], ctx = ctxRangeAt(c, i, period), out: Pattern[] = [];
  const bull = cur.c > cur.o, bear = cur.c < cur.o;

  if (bull && prev.c < prev.o && cur.c >= prev.o && cur.o <= prev.c && body(cur) > body(prev)) out.push({ name: 'ENGULFING', direction: 'BUY', idx: i, kind: 'reversal' });
  if (bear && prev.c > prev.o && cur.c <= prev.o && cur.o >= prev.c && body(cur) > body(prev)) out.push({ name: 'ENGULFING', direction: 'SELL', idx: i, kind: 'reversal' });

  const r = rng(cur);
  if (r > 0 && r >= 0.6 * ctx) {
    // pin bar: long wick >= 2x body and >= 60% of range, close back in the upper/lower third
    if (dnWick(cur) >= 2 * body(cur) && dnWick(cur) >= 0.6 * r && cur.c >= cur.l + (2 / 3) * r) out.push({ name: 'PIN_BAR', direction: 'BUY', idx: i, kind: 'reversal' });
    if (upWick(cur) >= 2 * body(cur) && upWick(cur) >= 0.6 * r && cur.c <= cur.l + (1 / 3) * r) out.push({ name: 'PIN_BAR', direction: 'SELL', idx: i, kind: 'reversal' });
    // rejection: wick >= 50% of range that pierces the previous bar's extreme but closes back inside it
    if (dnWick(cur) >= 0.5 * r && cur.l < prev.l && cur.c > prev.l) out.push({ name: 'REJECTION', direction: 'BUY', idx: i, kind: 'reversal' });
    if (upWick(cur) >= 0.5 * r && cur.h > prev.h && cur.c < prev.h) out.push({ name: 'REJECTION', direction: 'SELL', idx: i, kind: 'reversal' });
  }
  // displacement: big body, closes near its extreme
  if (body(cur) >= 1.5 * ctx && r > 0 && body(cur) >= 0.7 * r) out.push({ name: 'DISPLACEMENT', direction: bull ? 'BUY' : 'SELL', idx: i, kind: 'continuation' });
  // inside bar breakout: previous bar inside the one before it, current closes beyond the mother bar
  if (i >= 2) {
    const mother = c[i - 2];
    if (prev.h <= mother.h && prev.l >= mother.l) {
      if (cur.c > mother.h) out.push({ name: 'INSIDE_BAR_BREAKOUT', direction: 'BUY', idx: i, kind: 'continuation' });
      if (cur.c < mother.l) out.push({ name: 'INSIDE_BAR_BREAKOUT', direction: 'SELL', idx: i, kind: 'continuation' });
    }
  }
  return out;
}

export interface Confirmation { confirmed: boolean; direction: 'BUY' | 'SELL'; patterns: Pattern[]; reason: string; }

/**
 * Context-aware PA confirmation for the most recent CLOSED candle.
 * - reversal shapes only count after a counter-move of >= 0.25 context-range over the previous 3 bars
 *   (i.e. price actually arrived at the level moving against the trade);
 * - continuation shapes count only in the trade direction;
 * - a CHoCH/BOS against the trade on the last candle vetoes confirmation (conflict -> not confirmed).
 */
export function paConfirmation(c: Candle[], pa: PAResult, direction: 'BUY' | 'SELL', period = 14): Confirmation {
  const i = c.length - 1;
  if (i < 3) return { confirmed: false, direction, patterns: [], reason: 'not enough candles' };
  const ctx = ctxRangeAt(c, i, period);
  const cand = detectPatterns(c, i, period).filter((p) => p.direction === direction);
  const moveBefore = c[i - 1].c - c[i - 4 >= 0 ? i - 4 : 0].c;              // net move of the 3 bars before the signal bar
  const counter = direction === 'BUY' ? -moveBefore : moveBefore;
  const need = 0.25;                                                                   // price must have arrived at the zone moving against the trade by >= 0.25 context range
  const ok = cand.filter((p) => p.kind === 'continuation' || counter >= need * ctx);
  if (ok.length === 0) {
    // plain confirmation candle (break through / continue): a plain directional close (body >= 35% of its range and >= 0.3 context range, closing beyond the previous close) after any approach against the trade
    const cur = c[i], prev = c[i - 1], r = cur.h - cur.l, b = Math.abs(cur.c - cur.o), dirOk = direction === 'BUY' ? cur.c > cur.o && cur.c > prev.c : cur.c < cur.o && cur.c < prev.c;
    if (dirOk && r > 0 && b >= 0.35 * r && b >= 0.3 * ctx && counter >= 0) ok.push({ name: 'DISPLACEMENT', direction, idx: i, kind: 'continuation' });
  }
  const last = pa.events[pa.events.length - 1];
  const against = last && last.idx === i && last.direction !== (direction === 'BUY' ? 'up' : 'down');
  if (against) return { confirmed: false, direction, patterns: ok, reason: `conflict: ${last.kind} ${last.direction} on the signal candle` };
  if (ok.length === 0) return { confirmed: false, direction, patterns: [], reason: cand.length ? 'pattern present but no preceding counter-move (no context)' : 'no aligned candle pattern' };
  return { confirmed: true, direction, patterns: ok, reason: ok.map((p) => p.name).join(' + ') + ` after ${counter >= need * ctx ? 'counter-move' : 'directional close'}` };
}
