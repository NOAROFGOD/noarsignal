import type { SignalState } from '../types.ts';
import { isTerminal } from './signal-state.ts';

/**
 * Deterministic signal tracker (requirement 20). Pure: it walks CLOSED M5 candles in time order and returns the state changes.
 * M5 OHLC cannot tell which of two levels inside one bar was touched first, so every ambiguity is resolved the same, conservative way
 * (and recorded in the event note); nothing is guessed in the signal's favour.
 *
 * Rules (BUY shown; SELL mirrored):
 *  - Candles used: closed M5 with open time > tracked_until (initially the signal candle itself, so tracking starts at its close).
 *  - MARKET entry: ACTIVE at the signal candle's close, price = entry. LIMIT entry: ACTIVE on the first bar whose low <= entry.
 *  - LIMIT, not yet filled: INVALIDATED if a bar reaches TP1 without filling (TP1_BEFORE_FILL), if a bar closes at/through the stop
 *    (CLOSE_BEYOND_STOP) or if its zone was invalidated (ZONE_INVALIDATED); EXPIRED once expires_at passes unfilled.
 *  - FILL BAR: price must have fallen to the entry first, so a touch of the stop counts (SL_HIT, note FILL_BAR); a touch of a target does
 *    NOT count (the high may have come before the fill). Targets are evaluated from the next bar.
 *  - Later bars: if the bar touches the stop AND the next target -> SL_HIT with note AMBIGUOUS_SL_TP_SAME_BAR (stop assumed first).
 *    Only the stop -> SL_HIT (note STOPPED_AT_BREAKEVEN if TP1 was already reached). Only targets -> each reached target in order.
 *  - After TP1 the stop moves to the entry, effective from the NEXT bar (the order inside the TP1 bar is unknown).
 *  - Held longer than MAX_TRACK_BARS bars after entry -> EXPIRED (MAX_HOLD); the signal is then neither a win nor a loss unless a target was reached.
 *  - Candle prices are the market feed's (Yahoo, no bid/ask split). BUY targets/stop are compared with bid as-is; SELL ignores the ask-bid spread (a documented approximation).
 *  - Gaps in the candle history are not detected: a missing bar can hide a touch.
 */
export interface Bar { ts: number; o: number; h: number; l: number; c: number }
export interface TrackInput {
  direction: 'BUY' | 'SELL'; entryType: 'MARKET' | 'LIMIT'; entry: number; sl: number; tps: [number, number, number];
  state: SignalState; currentSl: number | null; entryTs: number | null; maxTp: number;
  candleTs: number; expiresAt: number; trackedUntil: number | null; zoneInvalidated: boolean; maxHoldBars: number;
  /** backtests only: distal edge of the zone; an unfilled LIMIT is INVALIDATED (ZONE_INVALIDATED) when an M5 closes beyond it. Live tracking reads the stored zone status instead. */
  zoneDistal?: number | null;
}
export interface Step { from: SignalState; to: SignalState; price: number | null; ts: number; note?: string }
export interface TrackOutput { steps: Step[]; state: SignalState; currentSl: number | null; entryTs: number | null; maxTp: number; trackedUntil: number; closedAt: number | null }
const BAR = 300;
const TP_STATE: SignalState[] = ['CONFIRMED', 'TP1_HIT', 'TP2_HIT', 'TP3_HIT'];

export function trackSignal(s: TrackInput, bars: Bar[], now: number): TrackOutput {
  const buy = s.direction === 'BUY';
  let state = s.state, sl = s.currentSl ?? s.sl, entryTs = s.entryTs, maxTp = s.maxTp;
  let tracked = s.trackedUntil ?? s.candleTs, closedAt: number | null = null;
  const steps: Step[] = [];
  const go = (to: SignalState, price: number | null, ts: number, note?: string) => { steps.push({ from: state, to, price, ts, ...(note ? { note } : {}) }); state = to; if (isTerminal(to)) closedAt = ts; };
  const reach = (b: Bar, p: number) => (buy ? b.h >= p : b.l <= p);          // favourable touch
  const stopped = (b: Bar, p: number) => (buy ? b.l <= p : b.h >= p);        // adverse touch

  for (const b of [...bars].sort((a, c) => a.ts - c.ts)) {
    if (isTerminal(state)) break;
    if (b.ts <= tracked) continue;
    tracked = b.ts; const close = b.ts + BAR; let fillBar = false;

    if (state === 'CONFIRMED') {
      if (s.entryType === 'MARKET') { go('ACTIVE', s.entry, s.candleTs + BAR, 'MARKET entry at signal candle close'); entryTs = s.candleTs + BAR; }
      else {
        if (b.ts >= s.expiresAt) { go('EXPIRED', null, s.expiresAt, 'expired before the limit entry was filled'); break; }
        if (s.zoneInvalidated) { go('INVALIDATED', null, close, 'ZONE_INVALIDATED'); break; }
        if (s.zoneDistal != null && (buy ? b.c <= s.zoneDistal : b.c >= s.zoneDistal)) { go('INVALIDATED', null, close, 'ZONE_INVALIDATED'); break; }
        const fill = buy ? b.l <= s.entry : b.h >= s.entry;
        if (!fill) {
          if (reach(b, s.tps[0])) { go('INVALIDATED', s.tps[0], close, 'TP1_BEFORE_FILL'); break; }
          if (buy ? b.c <= sl : b.c >= sl) { go('INVALIDATED', null, close, 'CLOSE_BEYOND_STOP'); break; }
          continue;
        }
        go('ACTIVE', s.entry, close, 'LIMIT entry filled'); entryTs = close; fillBar = true;
      }
    }

    // ACTIVE / TP1_HIT / TP2_HIT
    if (entryTs !== null && (b.ts - entryTs) / BAR >= s.maxHoldBars) { go('EXPIRED', null, close, 'MAX_HOLD'); break; }
    const slTouched = stopped(b, sl);
    if (fillBar) { if (slTouched) go('SL_HIT', sl, close, 'FILL_BAR'); continue; }
    if (slTouched) {
      const ambiguous = maxTp < 3 && reach(b, s.tps[maxTp]);
      go('SL_HIT', sl, close, ambiguous ? 'AMBIGUOUS_SL_TP_SAME_BAR' : maxTp >= 1 ? 'STOPPED_AT_BREAKEVEN' : undefined); break;
    }
    while (maxTp < 3 && reach(b, s.tps[maxTp])) { const p = s.tps[maxTp]; maxTp++; go(TP_STATE[maxTp], p, close); if (maxTp === 1) sl = s.entry; }
  }
  // No candle needed to expire an unfilled signal (e.g. over a weekend).
  if (!isTerminal(state) && state === 'CONFIRMED' && now >= s.expiresAt) go('EXPIRED', null, s.expiresAt, 'expired before the entry was reached');
  return { steps, state, currentSl: sl === s.sl ? null : sl, entryTs, maxTp, trackedUntil: tracked, closedAt };
}
