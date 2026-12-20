import type { Env, SignalState } from '../types.ts';
import type { PublishInput } from '../realtime/protocol.ts';
import { canTransition } from './signal-state.ts';

/**
 * The single way the Worker, queue consumer and cron publish to dashboards.
 * Never throws: every caller has already saved its record, so a hub failure must not fail ingestion or analysis
 * (clients recover through the sequence cursor, or `resync_required` + REST). Returns whether the hub accepted the event.
 * The wire body {channel,type,dedupeKey,orderKey,data} is the same contract the hub has had since Phase 3.
 */
export async function broadcast(env: Pick<Env, 'LIVE_HUB'>, input: PublishInput): Promise<boolean> {
  try {
    const hub = env.LIVE_HUB.get(env.LIVE_HUB.idFromName('global'));
    const res = await hub.fetch('https://hub/broadcast', { method: 'POST', body: JSON.stringify(input) });
    if (res.status >= 400) { console.error('hub rejected broadcast', res.status, input.channel, input.type); return false; }
    return true;
  } catch (e) { console.error('broadcast failed (record is saved; clients recover via cursor/REST)', e); return false; }
}

export interface SignalUpdate {
  signalId: string; symbol: string; from: SignalState; to: SignalState;
  /** price that caused the transition (candle level or tick), if any */
  price: number | null; ts: number; note?: string;
}

/**
 * Status change of an existing signal (ACTIVE, TP1_HIT, SL_HIT, ...). Phase 13's tracker calls this after it has written the new
 * state and its signal_events row. Illegal transitions are refused here too, so a buggy caller cannot tell dashboards something
 * the state machine forbids. The dedupeKey is per (signal, new state): a retried tracker run cannot notify twice.
 */
export function publishSignalUpdate(env: Pick<Env, 'LIVE_HUB'>, u: SignalUpdate): Promise<boolean> {
  if (!canTransition(u.from, u.to)) { console.error('refusing to broadcast illegal transition', u.signalId, u.from, u.to); return Promise.resolve(false); }
  return broadcast(env, { channel: 'signal', type: 'signal_update', dedupeKey: `signal_update:${u.signalId}:${u.to}`, data: u });
}
