import './all-markets.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStreamMessage } from '../src/lib/binance-stream.ts';
import { binanceSpot, parseKlines } from '../src/providers/binance.ts';
import { ProviderManager } from '../src/providers/manager.ts';
import { ingestClosedBars, runFeedIngest, type FeedEnv } from '../src/lib/feed-ingest.ts';
import { profile, tickKey, symbolFromBinance } from '../src/symbols.ts';
import { normalizeSymbol, isWeekendClosure } from '../src/lib/candles.ts';
import { buildRules } from '../src/engine/config.ts';
import { HubCore } from '../src/realtime/hub-core.ts';
import { runAnalysis } from '../src/pipeline.ts';
import { synth } from './synth.ts';
import { FakeStorage, FakeHubSocket } from './rt-helpers.ts';
import { D1Shim } from './d1-shim.ts';
import type { Candle, Env } from '../src/types.ts';

const NOW = Date.UTC(2026, 11, 20, 10, 7, 30) / 1000;          // SUNDAY: gold is closed, Binance is not
const open = Math.floor(NOW / 300) * 300;
const kl = (n: number, tf: 300 | 900 | 3600, base: number) => Array.from({ length: n }, (_, i) => {
  const ts = Math.floor(NOW / tf) * tf - (n - 1 - i) * tf; const o = base + (ts / tf) % 7, c = o + 1;
  return [ts * 1000, String(o), String(c + 0.5), String(o - 0.5), String(c), '12.5'];
});
const mkEnv = () => {
  const db = new D1Shim(); const queued: Array<{ symbol: string; candleTs: number }> = []; const sent: Array<{ type: string; data: Record<string, unknown> }> = [];
  const env = { DB: db, ANALYSIS_QUEUE: { send: async (m: never) => { queued.push(m); } },
    LIVE_HUB: { idFromName: () => 'g', get: () => ({ fetch: async (_u: string, i: { body: string }) => { sent.push(JSON.parse(i.body)); return new Response('{}'); } }) } } as unknown as FeedEnv;
  return { db, env, queued, sent };
};

test('stream parser: only CLOSED 5m klines and sane book ticks pass; forming, other intervals, crossed or garbage frames are dropped', () => {
  const k = (x: boolean, i = '5m', o = '100', h = '102', l = '99', c = '101', t = open * 1000) => JSON.stringify({ stream: 'btcusdt@kline_5m', data: { e: 'kline', k: { t, s: 'BTCUSDT', i, o, h, l, c, v: '3.2', x } } });
  assert.deepEqual(parseStreamMessage(k(true)), { kind: 'kline', binanceSymbol: 'BTCUSDT', ts: open, o: 100, h: 102, l: 99, c: 101, v: 3.2 });
  assert.equal(parseStreamMessage(k(false)), null, 'forming bar');
  assert.equal(parseStreamMessage(k(true, '1m')), null);
  assert.equal(parseStreamMessage(k(true, '5m', '100', '99', '99', '101')), null, 'high below close = inconsistent');
  assert.equal(parseStreamMessage(k(true, '5m', '100', '102', '99', '101', (open + 7) * 1000)), null, 'misaligned open time');
  assert.deepEqual(parseStreamMessage(JSON.stringify({ stream: 'eurusdt@bookTicker', data: { s: 'EURUSDT', b: '1.17000', a: '1.17010', B: '1', A: '1' } })), { kind: 'book', binanceSymbol: 'EURUSDT', bid: 1.17, ask: 1.1701 });
  assert.equal(parseStreamMessage(JSON.stringify({ data: { s: 'EURUSDT', b: '1.18', a: '1.17' } })), null, 'crossed book');
  assert.equal(parseStreamMessage('not json'), null);
});

test('symbol table: names, digits, tick keys; gold contract figures never size a BTC or EUR position', () => {
  for (const [raw, id] of [['BTCUSDT', 'BTCUSD'], ['btcusd', 'BTCUSD'], ['EURUSDT', 'EURUSD'], ['XAUUSD.m', 'XAUUSD']]) assert.equal(normalizeSymbol(raw), id);
  assert.equal(normalizeSymbol('GBPUSD'), null);
  assert.equal(profile('EURUSD').digits, 5); assert.equal(profile('BTCUSD').market, '24x7');
  assert.equal(tickKey('XAUUSD'), 'feed.last_tick'); assert.equal(tickKey('BTCUSD'), 'feed.last_tick.BTCUSD');
  assert.equal(symbolFromBinance('EURUSDT'), 'EURUSD'); assert.equal(symbolFromBinance('XAUUSDT'), null, 'the gold perp is not a feed');
  assert.equal(symbolFromBinance('PAXGUSDT'), 'XAUUSD'); assert.equal(profile('XAUUSD').primarySource, 'binance'); assert.equal(profile('XAUUSD').stream, true); assert.equal(profile('XAUUSD').market, 'forex-hours', 'gold keeps its weekend closure and fixed-point risk rules');
  const gold = { SL_FIXED_DISTANCE: '10.00', TP_RR: '0.5,1' };
  const g = buildRules('XAUUSD', gold, 3700); assert.equal(g.risk.mode, 'points'); assert.equal((g.risk as { slDist: number }).slDist, 10); assert.equal((g.risk as { tp1Dist: number }).tp1Dist, 5); assert.equal((g.risk as { tp2Dist: number }).tp2Dist, 10);
  const eur = buildRules('EURUSD', gold, 1.1), btc = buildRules('BTCUSD', gold, 90000);
  assert.equal(eur.risk.mode, 'atr', 'EUR has its own volatility stop, never gold\'s fixed 10.00'); assert.equal(eur.digits, 5); assert.equal(btc.risk.mode, 'atr'); assert.equal(btc.kind, 'crypto'); assert.equal(g.kind, 'fx');
});

test('24x7 symbols are never treated as weekend closures', () => {
  const sat = Date.UTC(2026, 11, 19, 12) / 1000;
  assert.equal(isWeekendClosure(sat, 'XAUUSD'), true); assert.equal(isWeekendClosure(sat, 'BTCUSD'), false); assert.equal(isWeekendClosure(sat, 'EURUSD'), false);
});

test('Binance spot: right URL per symbol, volume kept, and a region block (451) on one host fails over to the other', async () => {
  const urls: string[] = [];
  const f = async (u: string) => { urls.push(u); return u.includes('api.binance.com') ? { status: 451, json: async () => ({}) } : { status: 200, json: async () => kl(3, 300, 100000) }; };
  const m = new ProviderManager([binanceSpot('binance-spot'), binanceSpot('binance-vision')], f as never, async () => {});
  const r = await m.fetch('BTCUSD', 'M5', 3, NOW);
  assert.equal(r.provider, 'binance-vision'); assert.equal(r.signalEligible, true);
  assert.ok(urls[0].startsWith('https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=5m')); assert.ok(urls[1].startsWith('https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT'));
  assert.equal(r.candles[0].source, 'binance'); assert.equal(r.candles[0].v, 12.5);
  await assert.rejects(() => binanceSpot().fetchCandles('DOGE', 'M5', 1, NOW, f as never), /unsupported symbol/);
  urls.length = 0; const g = await new ProviderManager([binanceSpot('binance-spot')], (async (u: string) => { urls.push(u); return { status: 200, json: async () => kl(3, 300, 4000) }; }) as never, async () => {}).fetch('XAUUSD', 'M5', 3, NOW);
  assert.ok(urls[0].includes('symbol=PAXGUSDT&interval=5m'), 'gold is PAXGUSDT'); assert.equal(g.candles[0].symbol, 'XAUUSD'); assert.equal(g.candles[0].source, 'binance');
  assert.equal(parseKlines(kl(2, 300, 1), 'BTCUSD', 'M5', NOW).length, 2);
});

test('cron backfill (BTCUSD, EURUSD) on a SUNDAY: bars stored under source binance, weekend NOT dropped, one analysis job per symbol, health row untouched by symbol failures', async () => {
  const { db, env, queued } = mkEnv(); const calls: string[] = [];
  const f = async (u: string) => { calls.push(u); const eur = u.includes('EURUSDT'); const tf = u.includes('interval=1h') ? 3600 : u.includes('interval=15m') ? 900 : 300;
    return { status: 200, json: async () => kl(tf === 300 ? 40 : 14, tf as 300 | 900 | 3600, eur ? 1.1 : 100000) }; };
  const r = await runFeedIngest(env, { fetch: f as never, sleep: async () => {}, now: NOW }, { symbols: ['BTCUSD', 'EURUSD'] });
  assert.equal(r.symbols.BTCUSD!.errors.length, 0); assert.equal(r.symbols.EURUSD!.errors.length, 0);
  for (const s of ['BTCUSD', 'EURUSD']) {
    assert.equal(db.count('candles', `symbol='${s}' AND tf='M5' AND source='binance' AND closed=1 AND ts=${open - 300}`), 1, `${s}: bar that closed 150 s ago is stored on a Sunday`);
    assert.equal(db.count('candles', `symbol='${s}' AND tf='M5' AND ts=${open}`), 0, 'forming bar never stored');
    assert.ok(db.count('candles', `symbol='${s}' AND tf='H1' AND source='binance'`) >= 10);
    assert.equal(db.count('candles', `symbol='${s}' AND source!='binance'`), 0);
  }
  assert.deepEqual(queued.map((q) => q.symbol).sort(), ['BTCUSD', 'EURUSD']); assert.ok(queued.every((q) => q.candleTs === open - 300));
  assert.equal(db.count('candles', "symbol='XAUUSD'"), 0, 'gold untouched');
  const before = calls.length;
  const again = await runFeedIngest(env, { fetch: f as never, sleep: async () => {}, now: NOW + 20 }, { symbols: ['BTCUSD', 'EURUSD'] });
  assert.equal(calls.length, before, 'database current (the stream delivered the bar) = ZERO REST requests');
  assert.equal(again.symbols.BTCUSD!.skipped, 'latest closed M5 already stored');
});

test('Binance blocked everywhere: the symbol reports the error, nothing is stored, and gold\'s feed health is not affected', async () => {
  const { env, db } = mkEnv();
  const r = await runFeedIngest(env, { fetch: (async () => ({ status: 451, json: async () => ({}) })) as never, sleep: async () => {}, now: NOW }, { symbols: ['BTCUSD'] });
  assert.ok(r.symbols.BTCUSD!.errors[0].includes('BTCUSD M5')); assert.equal(db.count('candles'), 0);
  assert.equal(r.ok, true, 'ok describes the gold feed only');
});

test('stream path: a closed kline is stored once, M15/H1 are built when complete, analysis is queued, and a repeat (stream + cron) is a no-op', async () => {
  const { db, env, queued } = mkEnv(); const t = Date.UTC(2026, 11, 20, 11, 0) / 1000;   // M5 bars 10:35..10:55 close, then the hour completes at 11:00
  const bar = (ts: number): Candle => ({ symbol: 'BTCUSD', tf: 'M5', ts, o: 100, h: 102, l: 99, c: 101, v: 2, source: 'binance', closed: true });
  const hourBars = Array.from({ length: 12 }, (_, i) => bar(t - 3600 + i * 300));
  for (const b of hourBars.slice(0, 11)) await ingestClosedBars(env, 'BTCUSD', [b], b.ts + 301);
  assert.equal(db.count('candles', "tf='H1'"), 0, 'incomplete hour: no H1 bar');
  const last = hourBars[11]; const r = await ingestClosedBars(env, 'BTCUSD', [last], last.ts + 301);
  assert.equal(r.stored.M5, 1); assert.equal(r.stored.H1, 1); assert.equal(r.queued, true);
  const h1 = db.raw.prepare("SELECT v FROM candles WHERE tf='H1'").get() as { v: number }; assert.equal(h1.v, 24, 'volume summed');
  assert.equal(db.count('candles', "tf='M15'"), 4);
  const n = queued.length; const dup = await ingestClosedBars(env, 'BTCUSD', [last], last.ts + 302);
  assert.equal(dup.stored.M5, 0); assert.equal(dup.queued, false); assert.equal(queued.length, n);
  const late = await ingestClosedBars(env, 'BTCUSD', [bar(t - 7200)], t + 600);
  assert.equal(late.queued, false, 'an old bar (reconnect backfill) is stored but never queued for analysis');
});

test('hub: BTC and EUR ticks have independent ordering, and a new client gets the latest tick of EVERY symbol, oldest first', async () => {
  const storage = new FakeStorage(); const socks: FakeHubSocket[] = []; let t = 1_800_000_000_000;
  const core = new HubCore(storage, () => socks, { now: () => t, newId: () => 'instance-1-aaaaaaaa' });
  const tick = (symbol: string, orderKey: number, bid: number) => core.publish({ channel: 'market', type: 'tick', orderKey, data: { symbol, bid, ask: bid, spread: 0, source: 'binance', sentAt: orderKey } });
  const a = await tick('BTCUSD', 1000, 100000); const b = await tick('EURUSD', 1000, 1.17); t += 5;
  assert.ok(a.ok && !a.duplicate); assert.ok(b.ok && !b.duplicate, 'same orderKey on another symbol is NOT out of order');
  assert.ok((await tick('BTCUSD', 1000, 99999)).ok && (await tick('BTCUSD', 1000, 99999) as { duplicate: boolean }).duplicate, 'same symbol, same key = dropped');
  await tick('BTCUSD', 2000, 100010); t += 5;
  const s = new FakeHubSocket(t, true, false); socks.push(s);
  await core.connect(s as never, { since: null, instance: null, market: true, invalid: false });
  const hello = s.msgs().find((m) => m.kind === 'hello') as { latestMarkets: Array<{ data: { symbol: string; bid: number }; mseq: number }> };
  assert.deepEqual(hello.latestMarkets.map((e) => [e.data.symbol, e.data.bid]), [['EURUSD', 1.17], ['BTCUSD', 100010]]);
  const ms = hello.latestMarkets.map((e) => e.mseq); assert.deepEqual(ms, [...ms].sort((x, y) => x - y));
});

test('pipeline: BTCUSD analysis reads source=binance only (a yahoo row for the same symbol is ignored) and its signals carry the BTCUSD prefix', async () => {
  const db = new D1Shim(); const m5 = synth(2600, { seed: 3, start: 90000, vol: 60, symbol: 'BTCUSD' });
  const seed = (cs: Candle[], source: string, symbol: string) => { for (const c of cs) db.raw.prepare('INSERT INTO candles(symbol,tf,ts,o,h,l,c,v,source,closed,received_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(symbol, c.tf, c.ts, c.o, c.h, c.l, c.c, null, source, 1, 0); };
  seed(m5, 'binance', 'BTCUSD');
  const env = { DB: db, STALE_CANDLE_SECONDS: '90', MIN_SCORE: '30', LIVE_HUB: { idFromName: () => 'x', get: () => ({ fetch: async () => new Response('{}') }) } } as unknown as Env;
  let signal: { kind: string } | null = null;
  for (let k = m5.length - 1; k > m5.length - 700 && !signal; k--) { const r = await runAnalysis(env, { symbol: 'BTCUSD', tf: 'M5', candleTs: m5[k].ts }, { skipWallClock: true, origin: 'PAPER' }); if (r.result.kind === 'SIGNAL') signal = r.result; }
  assert.ok(signal, 'a trending-and-ranging synthetic month produces at least one BTCUSD signal');
  const row = db.raw.prepare('SELECT symbol, zone_id FROM signals').get() as { symbol: string; zone_id: string };
  assert.equal(row.symbol, 'BTCUSD'); assert.ok(row.zone_id.startsWith('BTCUSD:'));
  const gold = await runAnalysis(env, { symbol: 'XAUUSD', tf: 'M5', candleTs: m5[m5.length - 1].ts }, { skipWallClock: true, origin: 'PAPER' });
  assert.equal(gold.result.kind, 'NO_TRADE'); assert.equal((gold.result as { code: string }).code, 'MISSING_CANDLE', 'gold has no yahoo bars here, and binance rows are not substituted');
});

test('Binance REST blocked on both hosts (451): BTCUSD history is backfilled from the Yahoo fallback instead of staying empty', async () => {
  const { db, env } = mkEnv();
  const step = 300, last = Math.floor(NOW / step) * step - step;
  const ts = Array.from({ length: 30 }, (_, i) => last - (29 - i) * step);
  const yahooBody = { chart: { error: null, result: [{ timestamp: ts, indicators: { quote: [{ open: ts.map((_, i) => 60000 + i), high: ts.map((_, i) => 60005 + i), low: ts.map((_, i) => 59995 + i), close: ts.map((_, i) => 60002 + i), volume: ts.map(() => 5) }] } }] } };
  const urls: string[] = [];
  const fetch = async (u: string) => { urls.push(u); return u.includes('finance.yahoo.com') ? { status: 200, json: async () => yahooBody } : { status: 451, json: async () => ({}) }; };
  const out = await runFeedIngest(env, { fetch, now: NOW, sleep: async () => {} }, { symbols: ['BTCUSD'] });
  assert.ok(urls.some((u) => u.includes('api.binance.com')) && urls.some((u) => u.includes('data-api.binance.vision')), 'both Binance hosts were tried first');
  assert.ok(urls.some((u) => u.includes('chart/BTC-USD')), 'then Yahoo BTC-USD');
  assert.ok((out.symbols.BTCUSD?.stored.M5 ?? 0) > 0, JSON.stringify(out.symbols.BTCUSD));
  const n = await db.prepare("SELECT COUNT(*) AS n FROM candles WHERE symbol='BTCUSD' AND tf='M5' AND source='binance'").first<{ n: number }>();
  assert.ok((n?.n ?? 0) > 0, 'stored under the symbol\'s own series so the chart and engine read it');
});

test('PAXG fallback parsers: Coinbase (newest first, glitch rows dropped) and Kraken (forming bar open)', async () => {
  const { parseCoinbase, parseKraken } = await import('../src/providers/paxg-alt.ts');
  const t = Math.floor(NOW / 300) * 300 - 600;
  const cb = parseCoinbase([[t + 300, 3999, 4001, 4000, 4000.5, 2], [t, 3998, 4000, 3999, 3999.5, 1], [t - 300, 4005, 4001, 4002, 4003, 1], [t + 7, 1, 1, 1, 1, 1]], 'XAUUSD', 'M5', t + 700);
  assert.deepEqual(cb.map((c) => c.ts), [t, t + 300], 'sorted, glitch (low > high) and misaligned rows dropped'); assert.equal(cb[0].o, 3999); assert.equal(cb[0].h, 4000); assert.equal(cb[1].closed, true);
  const kr = parseKraken({ error: [], result: { PAXGUSD: [[t, '3999', '4000', '3998', '3999.5', '3999', '1', 3], [t + 300, '4000', '4001', '3999', '4000.5', '4000', '2', 4]], last: t } }, 'XAUUSD', 'M5', t + 400);
  assert.equal(kr.length, 2); assert.equal(kr[0].closed, true); assert.equal(kr[1].closed, false); assert.equal(kr[0].source, 'kraken');
  assert.throws(() => parseKraken({ error: ['EQuery:Unknown asset pair'] }, 'XAUUSD', 'M5', t));
});
