import type { Env } from '../types.ts';
import { broadcast } from './broadcast.ts';

/**
 * Data-feed watchdog, run by a cron trigger every minute. The feed job (feed-ingest.ts) writes a provider_health row ('feed') on EVERY
 * run, even when the market is closed, so silence means the ingest job itself stopped, and ok=0 means the data provider failed.
 * Transitions only: one event when the state changes, none while it persists.
 */
export type FeedStatus = 'OK' | 'DISCONNECTED' | 'TERMINAL_DOWN';
export interface FeedVerdict { status: FeedStatus; lastHeartbeat: number | null; ageSeconds: number | null; reason: string }

export function evaluateFeed(row: { ts: number; ok: number } | null, now: number, maxAgeSec: number): FeedVerdict {
  if (!row) return { status: 'DISCONNECTED', lastHeartbeat: null, ageSeconds: null, reason: 'The market-data job has never reported.' };
  const age = Math.max(0, now - row.ts);
  if (age > maxAgeSec) return { status: 'DISCONNECTED', lastHeartbeat: row.ts, ageSeconds: age, reason: `No market-data run for ${age}s (limit ${maxAgeSec}s); new signals are suspended by the stale-data gate.` };
  if (!row.ok) return { status: 'TERMINAL_DOWN', lastHeartbeat: row.ts, ageSeconds: age, reason: 'The data job is running but the price provider is failing (Binance fetch errors); new signals are suspended by the stale-data gate.' };
  return { status: 'OK', lastHeartbeat: row.ts, ageSeconds: age, reason: 'Market data feed healthy.' };
}

const RETENTION_SECONDS = 7 * 86400;

export async function runFeedWatch(env: Pick<Env, 'DB' | 'LIVE_HUB'> & { FEED_MAX_AGE_SECONDS?: string }, now = Math.floor(Date.now() / 1000)): Promise<FeedVerdict> {
  const maxAge = Number(env.FEED_MAX_AGE_SECONDS) > 0 ? Number(env.FEED_MAX_AGE_SECONDS) : 100;
  const row = await env.DB.prepare('SELECT ts, ok FROM provider_health WHERE provider=\'feed\' ORDER BY ts DESC LIMIT 1').first<{ ts: number; ok: number }>();
  const v = evaluateFeed(row, now, maxAge);
  const prevRow = await env.DB.prepare('SELECT value_json FROM settings WHERE key=\'feed.status\'').first<{ value_json: string }>();
  let prev: FeedStatus | null = null; try { prev = prevRow ? (JSON.parse(prevRow.value_json) as { status: FeedStatus }).status : null; } catch { /* treat as unknown */ }
  if (prev !== v.status) {
    // Persist first: if the broadcast fails we do not re-announce every minute; the dashboard also sees the state via REST (Phase 12).
    await env.DB.prepare('INSERT OR REPLACE INTO settings(key,value_json,updated_at,updated_by) VALUES(\'feed.status\',?,?,\'cron\')').bind(JSON.stringify({ status: v.status }), now).run();
    const announce = prev !== null || v.status !== 'OK';          // do not announce "OK" on the very first run
    if (announce) await broadcast(env, { channel: 'system', type: 'feed_status', dedupeKey: `feed:${v.status}:${v.lastHeartbeat ?? 0}`, data: { source: 'feed', ...v } });
  }
  if (Math.floor(now / 60) % 60 === 0) await env.DB.prepare('DELETE FROM provider_health WHERE ts < ?').bind(now - RETENTION_SECONDS).run();   // retention: hourly
  return v;
}
