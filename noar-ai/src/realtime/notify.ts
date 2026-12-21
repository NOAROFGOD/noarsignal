import type { WireEvent } from './protocol.ts';
import { asLiveEvent } from './events.ts';

/**
 * Notification mapping (requirement 25). The hub only transports events; which of them become a toast / push is decided here,
 * from the event alone, so the UI cannot invent a notification the platform never emitted. Preferences are per kind.
 */
export const NOTIFY_KINDS = ['new_signal', 'entry_reached', 'tp1', 'tp2', 'tp3', 'sl_hit', 'invalidated', 'feed_disconnected', 'ai_failure'] as const;
export type NotifyKind = (typeof NOTIFY_KINDS)[number];
export type NotifyPrefs = Record<NotifyKind, boolean>;
export const DEFAULT_PREFS: NotifyPrefs = Object.fromEntries(NOTIFY_KINDS.map((k) => [k, true])) as NotifyPrefs;
export interface Notification { kind: NotifyKind; level: 'info' | 'success' | 'warning' | 'error'; title: string; body: string; signalId?: string }

const STATE_KIND: Partial<Record<string, NotifyKind>> = { ACTIVE: 'entry_reached', TP1_HIT: 'tp1', TP2_HIT: 'tp2', TP3_HIT: 'tp3', SL_HIT: 'sl_hit', INVALIDATED: 'invalidated' };

export function notificationFor(e: WireEvent): Notification | null {
  const ev = asLiveEvent(e); if (!ev) return null;
  if (ev.channel === 'signal' && ev.type === 'signal_confirmed') {
    const d = ev.data; return { kind: 'new_signal', level: 'info', title: `${d.direction} ${d.symbol} ${d.tf}`, body: `Confirmed signal, entry ${d.entryPrice}`, signalId: d.id };
  }
  if (ev.channel === 'signal' && ev.type === 'signal_update') {
    const d = ev.data; const kind = STATE_KIND[d.to]; if (!kind) return null;   // EXPIRED is a state change but not a listed notification
    const level = kind === 'sl_hit' ? 'error' : kind === 'invalidated' ? 'warning' : kind === 'entry_reached' ? 'info' : 'success';
    return { kind, level, title: `${d.symbol} ${d.to.replace('_', ' ')}`, body: d.price === null ? (d.note ?? '') : `at ${d.price}`, signalId: d.signalId };
  }
  if (ev.channel === 'system' && ev.type === 'feed_status' && ev.data.status !== 'OK')
    return { kind: 'feed_disconnected', level: 'error', title: 'Data feed problem', body: ev.data.reason };
  if (ev.channel === 'system' && ev.type === 'ai_status' && ev.data.status === 'FAILED')
    return { kind: 'ai_failure', level: 'warning', title: 'AI analysis failed', body: ev.data.reason };
  return null;
}
export const shouldNotify = (n: Notification | null, prefs: Partial<NotifyPrefs>): n is Notification => n !== null && prefs[n.kind] !== false;
