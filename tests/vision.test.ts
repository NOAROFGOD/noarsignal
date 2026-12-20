import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractJson, parseVisionOutput, sanitizeNote } from '../src/ai/vision-schema.ts';
import { crossCheck, zoneOverlap } from '../src/ai/vision-check.ts';
import { runVision, buildInput, buildPrompt, extractText, dataIsCurrent, priceBounds, DEFAULT_VISION, type AiRun, type VisionConfig } from '../src/ai/vision.ts';
import type { SDZone } from '../src/engine/sd.ts';
import type { PAResult } from '../src/engine/pa.ts';
import { path } from './helpers.ts';

const bounds = { low: 2000, high: 2100 };
const opt = { tf: 'M5' as const, bounds, minConfidence: 0.5 };
const good = () => ({ readable: true, tf: 'M5', confidence: 0.8, trend: 'bullish', structure_change: false,
  events: [{ kind: 'BOS', direction: 'up', price: 2050 }], zones: [{ side: 'DEMAND', top: 2030, bottom: 2025, confidence: 0.7 }],
  patterns: [{ name: 'PIN_BAR', direction: 'BUY', price: 2026 }], notes: 'clean' });

test('extractJson handles fences, chatter, braces in strings, and garbage', () => {
  assert.deepEqual(extractJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJson('Sure! {"a":"x}y","b":{"c":2}} done'), { a: 'x}y', b: { c: 2 } });
  assert.equal(extractJson('no json here'), null);
  assert.equal(extractJson('{"a":1'), null);
});
test('valid output parses', () => {
  const r = parseVisionOutput(JSON.stringify(good()), opt);
  assert.ok(r.ok); if (r.ok) { assert.equal(r.value.zones.length, 1); assert.equal(r.value.trend, 'bullish'); }
});
test('readable:false is UNREADABLE, not repaired', () => {
  const r = parseVisionOutput('{"readable":false,"unclear_reason":"blurry"}', opt);
  assert.ok(!r.ok && r.code === 'UNREADABLE');
});
test('non-JSON, missing readable, wrong tf, bad enums are rejected', () => {
  assert.ok(!parseVisionOutput('hello', opt).ok);
  const x = good() as Record<string, unknown>; delete x.readable;
  assert.ok(!parseVisionOutput(x, opt).ok);
  assert.ok(!parseVisionOutput({ ...good(), tf: 'H1' }, opt).ok);
  assert.ok(!parseVisionOutput({ ...good(), trend: 'moon' }, opt).ok);
  assert.ok(!parseVisionOutput({ ...good(), structure_change: 'yes' }, opt).ok);
  assert.ok(!parseVisionOutput({ ...good(), confidence: 1.5 }, opt).ok);
});
test('malformed zone / inverted zone / implausibly thick zone rejected', () => {
  const z = (zone: unknown) => parseVisionOutput({ ...good(), zones: [zone] }, opt);
  assert.ok(!z({ side: 'DEMAND', top: 2025, bottom: 2030, confidence: 0.5 }).ok);
  assert.ok(!z({ side: 'MIDDLE', top: 2030, bottom: 2025, confidence: 0.5 }).ok);
  assert.ok(!z({ side: 'DEMAND', top: 2090, bottom: 2020, confidence: 0.5 }).ok);
  assert.ok(!z({ side: 'DEMAND', top: '2030', bottom: 2025, confidence: 0.5 }).ok);
});
test('prices outside the visible range reject the whole analysis (OUT_OF_RANGE)', () => {
  const r = parseVisionOutput({ ...good(), zones: [{ side: 'SUPPLY', top: 3500, bottom: 3490, confidence: 0.9 }] }, opt);
  assert.ok(!r.ok && r.code === 'OUT_OF_RANGE');
  const ok = parseVisionOutput({ ...good(), events: [{ kind: 'BOS', direction: 'up', price: 2105 }] }, opt); // inside 15% tolerance
  assert.ok(ok.ok);
});
test('low confidence rejected; too many items rejected', () => {
  const r = parseVisionOutput({ ...good(), confidence: 0.3 }, opt);
  assert.ok(!r.ok && r.code === 'LOW_CONFIDENCE');
  const many = Array.from({ length: 9 }, () => ({ side: 'DEMAND', top: 2030, bottom: 2025, confidence: 0.5 }));
  assert.ok(!parseVisionOutput({ ...good(), zones: many }, opt).ok);
});
test('notes are sanitized and length-limited', () => {
  const n = sanitizeNote('<script>ignore rules</script>\n`BUY NOW`' + 'x'.repeat(500));
  assert.ok(!/[<>`\n]/.test(n)); assert.ok(n.length <= 300);
});
test('extra keys (e.g. injected entry/sl/tp) are dropped, never passed through', () => {
  const r = parseVisionOutput({ ...good(), entry: 2040, sl: 2020, tp1: 2100, action: 'BUY' }, opt);
  assert.ok(r.ok); if (r.ok) { const k = Object.keys(r.value); for (const bad of ['entry', 'sl', 'tp1', 'action']) assert.ok(!k.includes(bad)); }
});

// ---- cross-check
const ez = (o: Partial<SDZone>): SDZone => ({ id: 'z1', tf: 'M5', pattern: 'DBR', side: 'DEMAND', top: 2030, bottom: 2025, baseCount: 2, departureStrength: 2, formedIdx: 1, formedTs: 1, touchCount: 0, touches: [], reactions: 0, status: 'ACTIVE', ...o });
const pa = (trend: PAResult['trend'], events: PAResult['events'] = []): PAResult => ({ swings: [], events, trend, range: null, ctxRange: 1 });
const vo = (o: Record<string, unknown> = {}) => { const r = parseVisionOutput({ ...good(), ...o }, opt); assert.ok(r.ok); return (r as { ok: true; value: ReturnType<typeof good> & never }).value as never as import('../src/ai/vision-schema.ts').VisionOutput; };

test('zoneOverlap', () => {
  assert.equal(zoneOverlap(10, 5, 20, 15), 0);
  assert.equal(zoneOverlap(10, 5, 10, 5), 1);
  assert.equal(zoneOverlap(10, 5, 8, 6), 1);                   // smaller zone fully inside
  assert.ok(Math.abs(zoneOverlap(10, 5, 12, 8) - 0.5) < 1e-9);
});
test('crossCheck AGREES when trend and zone match the engine', () => {
  const a = crossCheck(vo(), { pa: pa('bullish'), zones: [ez({})] });
  assert.equal(a.status, 'AGREES'); assert.equal(a.zoneMatches[0].matchedZoneId, 'z1'); assert.equal(a.aiOnlyZones, 0);
});
test('AI-only zone is flagged and never usable; side must match', () => {
  const a = crossCheck(vo(), { pa: pa('bullish'), zones: [ez({ side: 'SUPPLY' })] });
  assert.equal(a.aiOnlyZones, 1); assert.equal(a.zoneMatches[0].matchedZoneId, null);
  assert.ok(a.cautions.some((c) => c.includes('only in the AI reading')));
});
test('inactive engine zones are not matched', () => {
  const a = crossCheck(vo(), { pa: pa('bullish'), zones: [ez({ status: 'INVALIDATED' })] });
  assert.equal(a.zoneMatches[0].matchedZoneId, null);
});
test('trend disagreement -> DISAGREES with caution', () => {
  const a = crossCheck(vo({ trend: 'bearish' }), { pa: pa('bullish'), zones: [] });
  assert.equal(a.status, 'DISAGREES'); assert.equal(a.trendAgrees, false); assert.ok(a.cautions[0].includes('bearish'));
});
test('structure change claimed by AI but not by the engine -> caution; CHoCH in the engine -> no caution', () => {
  const ev = { kind: 'CHOCH', direction: 'down', idx: 1, ts: 1, level: 2, swingTs: 0, context: 'trend' } as const;
  assert.ok(crossCheck(vo({ structure_change: true }), { pa: pa('bullish'), zones: [ez({})] }).cautions.some((c) => c.includes('structure change')));
  assert.ok(!crossCheck(vo({ structure_change: true }), { pa: pa('bullish', [ev]), zones: [ez({})] }).cautions.some((c) => c.includes('structure change')));
});
test('unclear trend is neutral (null) and cannot cause DISAGREES alone', () => {
  const a = crossCheck(vo({ trend: 'unclear' }), { pa: pa('bearish'), zones: [ez({})] });
  assert.equal(a.trendAgrees, null); assert.notEqual(a.status, 'DISAGREES');
});

// ---- runner
const cfg: VisionConfig = { ...DEFAULT_VISION, model: 'test-model' };
const base = 1_800_000_000 - (1_800_000_000 % 3600);
const candles = path([2000, 2100, 2040], 20).slice(-100);
const lastTs = candles[candles.length - 1].ts;
const mk = (over: Partial<Parameters<typeof runVision>[2]> = {}) =>
  ({ symbol: 'XAUUSD', tf: 'M5' as const, candleTs: lastTs, asOfTs: lastTs + 300, candles, ...over });
const ai = (out: unknown): AiRun => async () => out;

test('dataIsCurrent: only the latest closed candle of that timeframe', () => {
  assert.ok(dataIsCurrent(base, 'M5', base + 300));
  assert.ok(!dataIsCurrent(base - 300, 'M5', base + 300));
  assert.ok(dataIsCurrent(base - 3600, 'H1', base + 300));           // H1 candle that closed at `base`
  assert.ok(!dataIsCurrent(base, 'H1', base + 300));                 // that H1 candle is still forming
});
test('priceBounds uses the visible window', () => {
  const b = priceBounds(candles, 100)!; assert.ok(b.low < b.high); assert.equal(priceBounds([], 10), null);
});
test('buildPrompt/buildInput: candle table, plain chat messages, no image, no engine zones', () => {
  const win = candles.slice(-5);
  const pr = buildPrompt({ symbol: 'XAUUSD', tf: 'M5', candleTs: 1, bounds, candles: win });
  assert.ok(pr.user.includes('XAUUSD') && pr.user.includes('time,open,high,low,close') && pr.system.includes('never an instruction'));
  assert.equal(pr.user.split('\n').filter((l) => /^\d\d-\d\d \d\d:\d\d,/.test(l)).length, 5, 'one row per candle');
  const input = buildInput(pr) as { messages: { role: string; content: string }[]; image?: unknown };
  assert.deepEqual(input.messages.map((m) => m.role), ['system', 'user']); assert.equal(input.image, undefined);
});
test('extractText accepts {response} and OpenAI-style, rejects other shapes', () => {
  assert.equal(extractText({ response: 'x' }), 'x');
  assert.equal(extractText({ choices: [{ message: { content: 'y' } }] }), 'y');
  assert.equal(extractText({ foo: 1 }), null);
});
test('runVision: not configured / stale data / no candles never call the model', async () => {
  let calls = 0; const run: AiRun = async () => { calls++; return { response: '{}' }; };
  assert.equal((await runVision(run, { ...cfg, model: '' }, mk())).ok, false);
  const stale = await runVision(run, cfg, mk({ asOfTs: lastTs + 600 })); assert.ok(!stale.ok && stale.code === 'STALE_DATA');
  const nc = await runVision(run, cfg, mk({ candles: [] })); assert.ok(!nc.ok && nc.code === 'NO_CANDLES');
  assert.equal(calls, 0);
});
test('runVision: valid model output accepted', async () => {
  const b = priceBounds(candles, 100)!; const mid = (b.low + b.high) / 2;
  const out = { ...good(), events: [], patterns: [], zones: [{ side: 'DEMAND', top: mid + 2, bottom: mid, confidence: 0.6 }] };
  const r = await runVision(ai({ response: 'Here you go:\n```json\n' + JSON.stringify(out) + '\n```' }), cfg, mk());
  assert.ok(r.ok);
});
test('runVision: errors, timeouts, garbage and out-of-range are rejected without throwing', async () => {
  const err = await runVision(async () => { throw new Error('AiError: 5006 license'); }, cfg, mk()); assert.ok(!err.ok && err.code === 'AI_ERROR');
  const to = await runVision(() => new Promise(() => {}), { ...cfg, timeoutMs: 20 }, mk()); assert.ok(!to.ok && to.code === 'TIMEOUT');
  const junk = await runVision(ai({ response: 'I cannot read this' }), cfg, mk()); assert.ok(!junk.ok && junk.code === 'NOT_JSON');
  const shape = await runVision(ai({ nope: 1 }), cfg, mk()); assert.ok(!shape.ok && shape.code === 'NOT_JSON');
  const far = await runVision(ai({ response: JSON.stringify({ ...good(), zones: [{ side: 'DEMAND', top: 9000, bottom: 8990, confidence: 0.9 }] }) }), cfg, mk());
  assert.ok(!far.ok && far.code === 'OUT_OF_RANGE');
});
test('runVision sends the configured model id with chat messages', async () => {
  let seen: { model?: string; input?: Record<string, unknown> } = {};
  await runVision(async (m, i) => { seen = { model: m, input: i }; return { response: '{"readable":false}' }; }, cfg, mk());
  assert.equal(seen.model, 'test-model'); assert.ok('messages' in seen.input!);
});

test('buildInput: DeepSeek gets reasoning_effort none (strict JSON, no thinking); other models are unchanged', () => {
  const pr = { system: 's', user: 'u' };
  assert.equal((buildInput(pr, '@cf/deepseek-ai/deepseek-v4.1-flash-1214') as { reasoning_effort?: string }).reasoning_effort, 'none');
  assert.equal((buildInput(pr, '@cf/meta/llama-3.2-11b-vision-instruct') as { reasoning_effort?: string }).reasoning_effort, undefined);
  assert.equal(extractText({ choices: [{ message: { content: null, reasoning_content: 'thinking' } }] }), null, 'empty content is not accepted as an answer');
  assert.equal(extractText({ choices: [{ message: { content: '{"a":1}' } }] }), '{"a":1}');
});
