import type { SignalState } from '../types.ts';
import type { WireEvent } from './protocol.ts';

/** Typed views of `data` for each (channel, type) the platform emits. Extra fields may be present; treat unknown types as ignorable. */
export interface TickData { symbol: string; bid: number; ask: number; spread: number | null; source: string; sentAt: number }
export type AnalysisData =
  | { symbol: string; candleTs: number; result: 'SIGNAL'; signalId: string; direction: 'BUY' | 'SELL' }
  | { symbol: string; candleTs: number; result: 'NO_TRADE'; code: string; stage: string; reason: string };
export interface SignalConfirmedData { id: string; symbol: string; direction: 'BUY' | 'SELL'; tf: string; entryPrice: number; zoneId: string; [k: string]: unknown }
export interface SignalUpdateData { signalId: string; symbol: string; from: SignalState; to: SignalState; price: number | null; ts: number; note?: string }
export interface FeedStatusData { source: string; status: 'OK' | 'DISCONNECTED' | 'TERMINAL_DOWN'; lastHeartbeat: number | null; ageSeconds: number | null; reason: string }
export interface AiStatusData { status: 'FAILED'; symbol: string; candleTs: number; tf: string; reason: string }

export type LiveEvent =
  | { channel: 'market'; type: 'tick'; data: TickData }
  | { channel: 'candle_close'; type: 'analysis'; data: AnalysisData }
  | { channel: 'signal'; type: 'signal_confirmed'; data: SignalConfirmedData }
  | { channel: 'signal'; type: 'signal_update'; data: SignalUpdateData }
  | { channel: 'system'; type: 'feed_status'; data: FeedStatusData }
  | { channel: 'system'; type: 'ai_status'; data: AiStatusData };

/** Narrow a wire event to a known typed event (or null for a type this client version does not know). */
export function asLiveEvent(e: WireEvent): (LiveEvent & { seq: number | null; ts: number }) | null {
  const k = `${e.channel}/${e.type}`;
  const known = ['market/tick', 'candle_close/analysis', 'signal/signal_confirmed', 'signal/signal_update', 'system/feed_status', 'system/ai_status'];
  if (!known.includes(k) || e.data === null || typeof e.data !== 'object') return null;
  return e as unknown as LiveEvent & { seq: number | null; ts: number };
}
