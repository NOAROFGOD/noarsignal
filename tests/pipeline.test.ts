import { test } from 'node:test';
import assert from 'node:assert/strict';
import { D1Shim } from './d1-shim.ts';
import { runAnalysis, staleViews, m5Gaps } from '../src/pipeline.ts';
import { realScenario, realScenarioM15, htfUptrend } from './signal-fixtures.ts';
import type { Candle, Env } from '../src/types.ts';
import type { VisionAssessment } from '../src/ai/vision-check.ts';
import { buildViews } from '../src/engine/mtf.ts';

type Sent = { channel: string; type: string; dedupeKey: string; data: Record<string, unknown> };
function setup(vars: Record<string, string> = {}, stopAfter: Parameters<typeof realScenario>[0] = 'signal') {
  const db = new D1Shim(); const sent: Sent[] = [];
  const m5 = realScenario(stopAfter); const asOf = m5[m5.length - 1].ts + 300;
  const seed = (cs: Candle[]) => { for (const c of cs) db.raw.prepare('INSERT INTO candles(symbol,tf,ts,o,h,l,c,v,source,closed,received_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(c.symbol, c.tf, c.ts, c.o, c.h, c.l, c.c, null, 'yahoo', 1, 0); };
  seed(m5); seed(realScenarioM15(stopAfter)); seed(htfUptrend('H1', asOf));
  db.raw.prepare('INSERT INTO settings(key,value_json,updated_at) VALUES(\'feed.last_tick\',?,0)').run(JSON.stringify({ spread: 0.2, sentAt: asOf }));
  const env = { DB: db, STALE_CANDLE_SECONDS: '90', MODEL_VISION: '', SL_FIXED_DISTANCE: '3', ...vars,   // fixed stop sized to the synthetic scale (zones near 100; gold's real stop is 10.00)
    LIVE_HUB: { idFromName: () => 'x', get: () => ({ fetch: async (_u: string, init: { body: string }) => { sent.push(JSON.parse(init.body)); return new Response('{}'); } }) } } as unknown as Env;
  return { db, env, sent, m5, asOf, job: { symbol: 'XAUUSD', tf: 'M5' as const, candleTs: m5[m5.length - 1].ts } };
}
const opts = { skipWallClock: true, origin: 'PAPER' as const };

test('signal is persisted (signal + CONFIRMED event + zone + structure), broadcast once, and the re-run is idempotent', async () => {
  const { db, env, sent, job } = setup();
  const a = await runAnalysis(env, job, opts);
  assert.equal(a.result.kind, 'SIGNAL'); assert.equal(a.inserted, true);
  assert.equal(db.count('signals'), 1); assert.equal(db.count('signal_events', "to_state='CONFIRMED'"), 1);
  const row = db.raw.prepare('SELECT * FROM signals').get() as Record<string, unknown>;
  assert.equal(row.state, 'CONFIRMED'); assert.equal(row.origin, 'PAPER'); assert.equal(row.tf, 'M5'); assert.equal(row.direction, 'BUY');
  assert.ok((row.zone_id as string).startsWith('XAUUSD:M15:DEMAND:DBR:'));
  assert.ok(JSON.parse(row.invalidation_conditions as string).length >= 3); assert.equal(row.risk_json, null, 'no broker specs configured -> no position size');
  assert.ok(db.count('zones', "status='ACTIVE'") >= 1); assert.ok(db.count('structure_points') > 0);
  assert.equal(db.count('zone_touches', "episode=2 AND zone_id LIKE 'XAUUSD:M15:%'"), 1, 'the second touch episode of the M15 entry zone is stored');
  assert.equal(db.count('strategy_versions', "status='ACTIVE'"), 1);
  assert.equal(sent.filter((e) => e.channel === 'signal').length, 1);
  assert.equal(sent.filter((e) => e.channel === 'candle_close').length, 1);
  assert.equal(JSON.parse(JSON.stringify(sent.find((e) => e.channel === 'signal')!.data)).zoneId, row.zone_id, 'broadcast carries the stored zone id');

  const again = await runAnalysis(env, job, opts);                           // queue retry
  assert.equal(again.result.kind, 'SIGNAL'); assert.equal(again.inserted, false); assert.equal(db.count('signals'), 1); assert.equal(db.count('signal_events'), 1);
  assert.equal(db.count('no_trade_log'), 0, 'a retry of a signalled candle is not logged as NO TRADE');
  const keys = sent.filter((e) => e.channel === 'signal').map((e) => e.dedupeKey);
  assert.equal(new Set(keys).size, 1, 'retry re-offers the same dedupeKey; the hub drops it');
  assert.equal(db.count('signals'), 1);
});

test('NO TRADE is recorded with a reason, once per candle, and broadcast on the candle-close channel only', async () => {
  const { db, env, sent, job } = setup({}, 'touch2');
  const r = await runAnalysis(env, job, opts);
  assert.equal(r.result.kind, 'NO_TRADE'); assert.equal(db.count('signals'), 0);
  const row = db.raw.prepare('SELECT * FROM no_trade_log').get() as Record<string, string>;
  assert.equal(row.reason_code, 'PA_NOT_CONFIRMED'); assert.equal(row.stage, 'PA'); assert.ok(row.reason_text.length > 5);
  await runAnalysis(env, job, opts); assert.equal(db.count('no_trade_log'), 1);
  assert.equal(sent.filter((e) => e.channel === 'signal').length, 0);
  assert.equal(sent[0].data.result, 'NO_TRADE');
});

test('data problems suspend signals and write no zone/structure state', async () => {
  const miss = setup(); const r1 = await runAnalysis(miss.env, { ...miss.job, candleTs: miss.job.candleTs + 300 }, opts);
  assert.equal((r1.result as { code: string }).code, 'MISSING_CANDLE'); assert.equal(miss.db.count('signals'), 0); assert.equal(miss.db.count('zones'), 0);

  const disc = setup(); disc.db.raw.prepare('INSERT INTO feed_discrepancies(symbol,tf,ts,mt5_close,other_source,other_close,diff,resolved,created_at) VALUES(\'XAUUSD\',\'M5\',0,1,\'td\',9,8,0,0)').run();
  const r2 = await runAnalysis(disc.env, disc.job, opts); assert.equal((r2.result as { code: string }).code, 'FEED_DISCREPANCY'); assert.equal(disc.db.count('signals'), 0);
  disc.db.raw.prepare('UPDATE feed_discrepancies SET resolved=1').run();
  assert.equal((await runAnalysis(disc.env, disc.job, opts)).result.kind, 'SIGNAL', 'resolved discrepancy lifts the suspension');

  const old = setup(); const r3 = await runAnalysis(old.env, old.job, { origin: 'LIVE', now: old.asOf + 3600 });
  assert.equal((r3.result as { code: string }).code, 'STALE_DATA'); assert.equal(old.db.count('signals'), 0);
  const fresh = setup(); assert.equal((await runAnalysis(fresh.env, fresh.job, { origin: 'LIVE', now: fresh.asOf + 20 })).result.kind, 'SIGNAL');

  const hole = setup(); hole.db.raw.prepare("DELETE FROM candles WHERE tf='H1'").run();
  assert.equal((await runAnalysis(hole.env, hole.job, opts)).result.kind, 'NO_TRADE');
});

test('vision is only consulted for a deterministic candidate, and a DISAGREES reading vetoes the stored signal', async () => {
  const calls: string[] = [];
  const mk = (status: VisionAssessment['status']) => async (_e: Env, _s: string, tf: string): Promise<VisionAssessment> => { calls.push(tf); return { status, tf: tf as 'M5', score: 0.2, trendAgrees: false, zoneMatches: [], aiOnlyZones: 0, cautions: [] }; };
  const none = setup({ MODEL_VISION: 'm' }, 'touch2');
  await runAnalysis(none.env, none.job, { ...opts, vision: mk('AGREES') }); assert.equal(calls.length, 0, 'no candidate -> no paid call');
  const veto = setup({ MODEL_VISION: 'm' });
  const r = await runAnalysis(veto.env, veto.job, { ...opts, vision: mk('DISAGREES') });
  assert.equal((r.result as { code: string }).code, 'VISION_DISAGREES'); assert.equal(veto.db.count('signals'), 0); assert.equal(calls.length, 2, 'one reading for the entry timeframe (M5) and one for the M15 zone timeframe');
  const ok = setup({ MODEL_VISION: 'cf-model' });
  const r2 = await runAnalysis(ok.env, ok.job, { ...opts, vision: mk('AGREES') });
  assert.equal(r2.result.kind, 'SIGNAL'); assert.equal((ok.db.raw.prepare('SELECT ai_model FROM signals').get() as { ai_model: string }).ai_model, 'cf-model');
});

test('the fixed stop and broker specs flow through to the stored signal; with no stop configured there is no trade', async () => {
  const none = setup({ SL_FIXED_DISTANCE: '' });
  const r = await runAnalysis(none.env, none.job, opts); assert.equal((r.result as { code: string }).code, 'SL_NOT_CONFIGURED'); assert.equal(none.db.count('signals'), 0);
  const ok = setup({ SL_FIXED_DISTANCE: '3', ACCOUNT_BALANCE: '10000', RISK_PCT: '1', ACCOUNT_CURRENCY: 'usd', TICK_SIZE: '0.01', TICK_VALUE: '1', VOLUME_MIN: '0.01', VOLUME_STEP: '0.01', VOLUME_MAX: '50' });
  await runAnalysis(ok.env, ok.job, opts);
  const row = ok.db.raw.prepare('SELECT entry_high, sl, tp1, tp2, tp3, risk_json, cautions_json, details_json FROM signals').get() as { entry_high: number; sl: number; tp1: number; tp2: number; tp3: number; risk_json: string; cautions_json: string; details_json: string };
  assert.ok(Math.abs(row.entry_high - row.sl - 3) < 1e-9, 'the stored stop is exactly the configured fixed distance'); assert.equal(row.tp3, row.tp2, 'TP2 is the final target');
  const risk = JSON.parse(row.risk_json); assert.equal(risk.currency, 'USD'); assert.ok(risk.lots > 0 && risk.actualRisk <= 100);
  assert.ok(JSON.parse(row.cautions_json).some((c: string) => /fixed stop/.test(c)));
  const d = JSON.parse(row.details_json); assert.equal(d.setup, 'ZONE_REACTION'); assert.ok(d.zoneStrength.score > 0);
  await assert.rejects(runAnalysis(setup({ MIN_RR: 'x' }).env, setup().job, opts), /config MIN_RR invalid/, 'a malformed risk rule fails loudly instead of defaulting');
});

test('discipline: many positions are allowed, an averaging entry at a worse price is refused, a better price or a closed signal is not', async () => {
  const a = setup(); const r1 = await runAnalysis(a.env, a.job, opts); assert.equal(r1.result.kind, 'SIGNAL');
  const sig = a.db.raw.prepare('SELECT id, zone_id FROM signals').get() as { id: string; zone_id: string };
  a.db.raw.prepare(`INSERT INTO zones(id,symbol,tf,pattern,side,top,bottom,base_count,departure_strength,formed_ts,touch_count,status,invalidated_ts,invalidation_reason,strategy_version)
    SELECT 'XAUUSD:M15:DEMAND:DBR:other',symbol,tf,pattern,side,top,bottom,base_count,departure_strength,formed_ts,touch_count,status,invalidated_ts,invalidation_reason,strategy_version FROM zones WHERE id=?`).run(sig.zone_id);
  const code = async () => (await runAnalysis(a.env, a.job, opts)).result as { kind: string; code?: string };
  // the earlier signal is a day old (outside this touch episode) but still alive
  a.db.raw.prepare("UPDATE signals SET candle_ts = candle_ts - 86400, state='ACTIVE' WHERE id=?").run(sig.id);
  assert.equal((await code()).kind, 'SIGNAL', 'many positions: an open signal on the same zone at a better price does not block');
  a.db.raw.prepare("UPDATE signals SET zone_id='XAUUSD:M15:DEMAND:DBR:other', entry_high=500 WHERE id=?").run(sig.id);
  assert.equal((await code()).code, 'NO_AVERAGING', 'another zone, open BUY at a much higher price: adding a BUY here would average');
  a.db.raw.prepare('UPDATE signals SET entry_high=50 WHERE id=?').run(sig.id);
  assert.equal((await code()).kind, 'SIGNAL', 'an independent setup at a better price is allowed');
  a.db.raw.prepare("UPDATE signals SET entry_high=500, state='SL_HIT' WHERE id=?").run(sig.id);
  assert.equal((await code()).kind, 'SIGNAL', 'a closed signal no longer blocks');
});

test('foreign key and uniqueness constraints hold in the real schema', async () => {
  const { db } = setup();
  assert.throws(() => db.raw.prepare("INSERT INTO signals(id,symbol,direction,tf,entry_type,entry_low,entry_high,sl,tp1,tp2,tp3,rr,pa_explanation,sd_explanation,mtf_explanation,zone_id,strategy_version,state,origin,invalidation_conditions,created_at,expires_at,candle_ts) VALUES('a','XAUUSD','BUY','M5','MARKET',1,1,1,1,1,1,1,'','','','nope','v','CONFIRMED','LIVE','[]',1,2,3)").run(), /FOREIGN KEY/);
});

test('helpers: per-timeframe staleness and weekend-aware gap detection', () => {
  const m5 = realScenario(); const asOf = m5[m5.length - 1].ts + 300;
  const views = buildViews({ M5: m5, M15: realScenarioM15(), H1: htfUptrend('H1', asOf) }, asOf);
  assert.deepEqual(staleViews(views, asOf, 90), []);
  assert.deepEqual(staleViews(views, asOf + 3 * 3600, 90).sort(), ['H1', 'M15', 'M5']);
  const holed = m5.filter((_, i) => i !== 10); assert.equal(m5Gaps(holed).length, 1); assert.equal(m5Gaps(m5).length, 0);
});

test('the zone cooldown stops the very next candle from firing a second signal on the same zone', async () => {
  const { db, env, m5 } = setup(); const last = m5[m5.length - 1];
  await runAnalysis(env, { symbol: 'XAUUSD', tf: 'M5', candleTs: last.ts }, opts); assert.equal(db.count('signals'), 1);
  // next M5 candle: still inside the zone with another engulfing-type bar
  db.raw.prepare('INSERT INTO candles(symbol,tf,ts,o,h,l,c,source,closed,received_at) VALUES(\'XAUUSD\',\'M5\',?,?,?,?,?,\'yahoo\',1,0)').run(last.ts + 300, last.c - 0.05, last.c + 0.9, 100.0, last.c + 0.8);
  db.raw.prepare('UPDATE settings SET value_json=? WHERE key=\'feed.last_tick\'').run(JSON.stringify({ spread: 0.2, sentAt: last.ts + 600 }));
  const r = await runAnalysis(env, { symbol: 'XAUUSD', tf: 'M5', candleTs: last.ts + 300 }, opts);
  assert.equal(db.count('signals'), 1); assert.equal((r.result as { code: string }).code, 'ZONE_COOLDOWN');
});

test('Phase 11: an unavailable or throwing vision model is announced on the system channel, once per candle/timeframe, and never changes the signal', async () => {
  const dead = async (_e: Env, _s: string, tf: string): Promise<VisionAssessment> => ({ status: 'UNAVAILABLE', tf: tf as 'M5', score: 0, trendAgrees: null, zoneMatches: [], aiOnlyZones: 0, cautions: [], reason: 'model timeout' });
  const a = setup({ MODEL_VISION: 'm' }); const r = await runAnalysis(a.env, a.job, { ...opts, vision: dead });
  assert.equal(r.result.kind, 'SIGNAL', 'AI trouble does not veto a deterministic signal unless REQUIRE_VISION=true');
  const sys = a.sent.filter((e) => e.channel === 'system'); assert.ok(sys.length >= 1); assert.ok(sys.every((e) => e.type === 'ai_status' && e.data.status === 'FAILED' && e.data.reason === 'model timeout'));
  assert.equal(new Set(sys.map((e) => e.dedupeKey)).size, sys.length, 'one dedupe key per timeframe');
  await runAnalysis(a.env, a.job, { ...opts, vision: dead });
  assert.deepEqual([...new Set(a.sent.filter((e) => e.channel === 'system').map((e) => e.dedupeKey))].length, sys.length, 'a queue retry re-offers the same keys (the hub drops them)');

  const boom = setup({ MODEL_VISION: 'm' }); const orig = console.error; console.error = () => {};
  try { await runAnalysis(boom.env, boom.job, { ...opts, vision: async () => { throw new Error('net'); } }); } finally { console.error = orig; }
  assert.ok(boom.sent.some((e) => e.channel === 'system' && e.data.reason === 'vision call threw'));
  const quiet = setup({ MODEL_VISION: '' }); await runAnalysis(quiet.env, quiet.job, opts); assert.equal(quiet.sent.filter((e) => e.channel === 'system').length, 0);
  const order = a.sent.slice(0, 3).map((e) => e.channel); assert.deepEqual(order.slice(0, 2), ['signal', 'candle_close'], 'system events come after the main events');
});
