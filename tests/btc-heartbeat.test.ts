import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runFeedIngest, type FeedEnv } from '../src/lib/feed-ingest.ts';
import { D1Shim } from './d1-shim.ts';

// Regression: in the BTC-only build a dead BTC feed was recorded as healthy, so the watchdog never alerted.
test('every provider failing for the active market is reported and written to the heartbeat as not ok', async () => {
  const db = new D1Shim();
  const env = { DB: db, ANALYSIS_QUEUE: { send: async () => {} } } as unknown as FeedEnv;
  const fetch = async () => ({ status: 451, ok: false, json: async () => ({}), text: async () => '' });
  const r = await runFeedIngest(env, { fetch: fetch as never, sleep: async () => {}, now: Date.UTC(2026, 11, 21, 10, 7, 30) / 1000 });
  assert.equal(r.ok, false);
  assert.ok(r.errors.length > 0);
  const h = db.raw.prepare("SELECT ok FROM provider_health WHERE provider='feed'").get() as { ok: number };
  assert.equal(h.ok, 0);
});
