import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport } from '../src/lib/news.ts';
import { mulberry32, type Bar } from '../src/lib/news-math.ts';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

/**
 * Runs the dashboard's real inline <script> against a stub DOM (no browser in CI) to prove the session flow:
 * /api/me 401 -> /login, admin/viewer session -> app starts without any Authorization header, cookie-only WebSocket,
 * corrupt localStorage cannot break start-up, and a mid-session 401 sends the user back to /login?expired=1.
 */
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1];

function stubEl(): any {
  const target: any = function () {};
  const store: Record<string | symbol, unknown> = { dataset: {}, style: {}, children: { length: 0 }, classList: { toggle() {}, add() {}, remove() {} } };
  const p: any = new Proxy(target, {
    get(_t, k) { if (k === 'then') return undefined; if (k === Symbol.toPrimitive) return () => 0; if (k in store) return store[k]; return () => p; },
    set(_t, k, v) { store[k] = v; return true; },
    apply() { return p; },
  });
  return p;
}

interface Opts { me: { status: number; body?: unknown }; ls?: Record<string, string>; later401?: boolean }
async function run(o: Opts) {
  const calls: { url: string; init?: any }[] = []; const replaced: string[] = []; const sockets: { url: string; protocols: unknown }[] = [];
  const els = new Map<string, any>(); const el = (sel: string) => { if (!els.has(sel)) els.set(sel, stubEl()); return els.get(sel); };
  const ls = new Map(Object.entries(o.ls ?? {}));
  const json = (b: unknown, status = 200) => ({ ok: status < 400, status, json: async () => b });
  const status = { serverTime: 1, d1: { ok: true, latencyMs: 1 }, hub: null, feed: null, lastCandle: {}, lastTick: null, ai: { last24h: { calls: 0, valid: 0, avgLatencyMs: null }, last: null },
    lastNoTrade: null, lastLiveSignal: null, strategyVersion: 'v', config: { models: { vision: 'm' }, priceDigits: 2, staleCandleSeconds: 90, feedMaxAgeSeconds: 100 } };
  const ctx: any = {
    console, Math, Date, JSON, Promise, URLSearchParams, Object, Array, Number, String, Map, Set, Error, isFinite, encodeURIComponent,
    document: { querySelector: (s: string) => el(s), querySelectorAll: () => [], createElement: () => stubEl(), documentElement: { dataset: {} }, addEventListener() {}, hidden: false },
    localStorage: { getItem: (k: string) => ls.get(k) ?? null, setItem: (k: string, v: string) => { ls.set(k, v); } },
    location: { hash: '', protocol: 'https:', host: 'noar.test', replace: (u: string) => replaced.push(u) },
    history: { replaceState() {} }, navigator: { onLine: true }, devicePixelRatio: 1,
    getComputedStyle: () => ({ getPropertyValue: () => '#000' }), ResizeObserver: class { observe() {} },
    setInterval: () => 0, clearInterval() {}, setTimeout: () => 0, clearTimeout() {}, addEventListener() {},
    WebSocket: class { constructor(url: string, protocols: unknown) { sockets.push({ url, protocols }); } close() {} send() {} },
    fetch: async (url: string, init?: any) => {
      calls.push({ url, init });
      if (url === '/api/me') return json(o.me.body ?? { error: 'unauthorized' }, o.me.status);
      if (o.later401 && url !== '/api/me') return json({ error: 'unauthorized' }, 401);
      if (url.startsWith('/api/system/status')) return json(status);
      if (url.startsWith('/api/market/candles')) return json({ candles: [] });
      if (url.startsWith('/api/signals')) return json({ signals: [] });
      if (url.startsWith('/api/zones')) return json({ zones: [] });
      if (url.startsWith('/api/structure')) return json({ points: [] });
      if (url === '/api/logout') return json({ ok: true });
      return json({}, 404);
    },
  };
  ctx.window = ctx; vm.createContext(ctx);
  vm.runInContext(script, ctx);
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
  return { calls, replaced, sockets, el, ls, ctx };
}

const admin = { role: 'admin', name: 'Admin', key: 'ADMIN', activated: null, expires: null };
const member = { role: 'viewer', name: 'Somchai', key: 'ABCD••••NPQR', activated: '2026-12-01T00:00:00Z', expires: null };

test('no session -> redirected to /login and no data is requested', async () => {
  const r = await run({ me: { status: 401 } });
  assert.equal(JSON.stringify(r.replaced), '["/login"]');
  assert.ok(r.calls.every((c) => c.url === '/api/me'));
  assert.equal(r.sockets.length, 0);
});

test('admin session: app starts, no Authorization header anywhere, WebSocket is cookie-only, header shows ADMIN', async () => {
  const r = await run({ me: { status: 200, body: admin } });
  assert.equal(r.replaced.length, 0);
  assert.equal(r.el('#boot').hidden, true);
  assert.match(String(r.el('#tUser').innerHTML), /ADMIN/);
  const data = r.calls.filter((c) => c.url !== '/api/me');
  assert.ok(data.length >= 6, 'loadAll ran: ' + data.map((c) => c.url).join(', '));
  assert.ok(data.every((c) => !JSON.stringify(c.init ?? {}).toLowerCase().includes('authorization')));
  assert.equal(r.sockets.length, 1);
  assert.equal(JSON.stringify(r.sockets[0].protocols), '["noar.v1"]');   // no bearer.<token>: the session cookie authenticates the handshake
});

test('member session shows MEMBER and the Welcome page greets by name', async () => {
  const r = await run({ me: { status: 200, body: member } });
  assert.match(String(r.el('#tUser').innerHTML), /MEMBER/);
  assert.match(String(r.el('#tUser').innerHTML), /Somchai/);
  assert.match(String(r.el('#wHi').textContent), /Somchai/);
  assert.equal(vm.runInContext("VIEWS.map((v) => v[0]).join()", r.ctx), 'overview,live,news,history,analytics,system,settings,admin', 'Signal System is the 2nd page, News the 3rd; removed pages are gone');
});

test('Signal System: one big card per selected market: BUY/SELL (or WAIT) + live price + update time, no chart', async () => {
  const r = await run({ me: { status: 200, body: admin } });
  const now = Math.floor(Date.now() / 1000);
  vm.runInContext(`S.sigAll.BTCUSD=[{id:'s1',origin:'LIVE',direction:'BUY',state:'CONFIRMED',tf:'M5',created_at:${now},expires_at:${now + 600},symbol:'BTCUSD'}];` +
    `S.sigAll.XAUUSD=[{id:'s2',origin:'LIVE',direction:'SELL',state:'SL_HIT',tf:'M5',created_at:${now},expires_at:${now},symbol:'XAUUSD'}]`, r.ctx);
  assert.equal(vm.runInContext("sigOf('BTCUSD').direction", r.ctx), 'BUY');
  assert.equal(vm.runInContext("sigOf('XAUUSD')", r.ctx), null, 'a finished signal is WAIT, never shown as an active BUY/SELL');
  assert.equal(vm.runInContext("sigOf('EURUSD')", r.ctx), null);
  const html = vm.runInContext("bigCard('BTCUSD')", r.ctx) as string;
  assert.match(html, /d-BUY/); assert.match(html, /data-px=\"BTCUSD\"/); assert.match(html, /data-at=\"BTCUSD\"/); assert.ok(!/canvas/.test(html));
  assert.match(vm.runInContext("bigCard('EURUSD')", r.ctx) as string, /d-WAIT/);
});

test('Signal card explains WAIT with the latest no-trade reason; win rate cards are per market with their own unit', async () => {
  const r = await run({ me: { status: 200, body: admin } });
  vm.runInContext(`S.status={symbols:{EURUSD:{lastNoTrade:{reason_code:'NO_ZONE_INTERACTION',stage:'ZONE',created_at:${Math.floor(Date.now() / 1000)}}}}}`, r.ctx);
  const wait = vm.runInContext("bigCard('EURUSD')", r.ctx) as string;
  assert.match(wait, /d-WAIT/); assert.match(wait, /ทำไมยังไม่มีสัญญาณ/); assert.match(wait, /NO_ZONE_INTERACTION/);
  const g = vm.runInContext("winCard('XAUUSD',{total:5,resolved:4,wins:3,losses:1,open:0,winRate:0.75,netPips:120,unit:'pips'})", r.ctx) as string;
  const b = vm.runInContext("winCard('BTCUSD',{total:5,resolved:4,wins:2,losses:2,open:0,winRate:0.5,netPips:300,unit:'points'})", r.ctx) as string;
  assert.match(g, /75\.0%/); assert.match(g, /pips/); assert.match(b, /50\.0%/); assert.match(b, /points/);
  assert.match(vm.runInContext("winCard('EURUSD',null)", r.ctx) as string, /ยังไม่มีไม้ที่ปิดแล้ว/);
});

test('live price: the newest of tick / stored tick / last candle wins, BTC+EUR are LIVE only when the tick is fresh', async () => {
  const r = await run({ me: { status: 200, body: admin } });
  const now = Math.floor(Date.now() / 1000);
  await vm.runInContext(`onEvent({channel:'market',type:'tick',data:{symbol:'BTCUSD',bid:46500.5,ask:46500.6,spread:0.1,source:'binance',sentAt:${now}}})`, r.ctx);
  assert.equal(vm.runInContext("pxOf('BTCUSD').v", r.ctx), 46500.5);
  assert.equal(vm.runInContext("liveOf('BTCUSD', pxOf('BTCUSD'))[1]", r.ctx), 'LIVE');
  vm.runInContext(`S.ticks.BTCUSD.sentAt=${now - 120}`, r.ctx);
  assert.equal(vm.runInContext("liveOf('BTCUSD', pxOf('BTCUSD'))[1]", r.ctx), 'ล่าช้า', 'a stale stream is flagged, not shown as live');
  vm.runInContext(`S.last.XAUUSD={ts:${now - 600},c:2650.12,closed:true}`, r.ctx);
  assert.equal(vm.runInContext("pxOf('XAUUSD').v", r.ctx), 2650.12, 'gold keeps using the M5 feed');
});

test('corrupt localStorage (bad prefs JSON, unknown timeframe/theme) cannot break start-up', async () => {
  const r = await run({ me: { status: 200, body: admin }, ls: { 'noar.prefs': '{bad', 'noar.tf': 'M1', 'noar.theme': 'neon', 'noar.sym': 'DOGE' } });
  assert.equal(r.replaced.length, 0);
  assert.equal(vm.runInContext('S.theme', r.ctx), 'dark');
  assert.equal(vm.runInContext('S.sym', r.ctx), 'XAUUSD', 'unknown saved symbol falls back');
  assert.ok(r.calls.some((c) => c.url.startsWith('/api/market/candles?tf=M5')));
  assert.ok(!r.calls.some((c) => c.url.includes('tf=M1')));
});

test('session expiring mid-use (401 from the API) sends the user to /login?expired=1', async () => {
  const r = await run({ me: { status: 200, body: admin }, later401: true });
  assert.ok(r.replaced.includes('/login?expired=1'));
});

test('sign out calls POST /api/logout then goes to /login', async () => {
  const r = await run({ me: { status: 200, body: admin } });
  await vm.runInContext('signOut()', r.ctx);
  assert.ok(r.calls.some((c) => c.url === '/api/logout' && c.init?.method === 'POST'));
  assert.equal(r.replaced.at(-1), '/login');
});

test('switching market reloads data for that symbol only, and a tick for another symbol does not change the shown price', async () => {
  const r = await run({ me: { status: 200, body: admin } });
  await vm.runInContext("onEvent({channel:'market',type:'tick',data:{symbol:'EURUSD',bid:1.17,ask:1.1701,spread:0.0001,source:'binance',sentAt:1}})", r.ctx);
  assert.equal(vm.runInContext('S.tick', r.ctx), null, 'EURUSD tick is stored but not shown while XAUUSD is selected');
  const before = r.calls.length; await vm.runInContext("setSym('EURUSD')", r.ctx);
  for (let i = 0; i < 10; i++) await new Promise((x) => setImmediate(x));
  const after = r.calls.slice(before).map((c) => c.url);
  assert.ok(after.some((u) => u.startsWith('/api/market/candles') && u.includes('symbol=EURUSD')) && after.some((u) => u.startsWith('/api/signals?symbol=EURUSD')) && !after.some((u) => u.startsWith('/api/zones')));
  assert.ok(!after.some((u) => u.includes('XAUUSD')));
  assert.equal(vm.runInContext('S.tick.bid', r.ctx), 1.17, 'the latest tick seen earlier is shown immediately');
  assert.equal(r.ls.get('noar.sym'), 'EURUSD');
});

test('News page: sits 3rd in the menu, paints a full report, escapes untrusted headline text and refuses non-https links', async () => {
  const r = await run({ me: { status: 200, body: admin } });
  assert.equal(vm.runInContext("VIEWS[2][0]", r.ctx), 'news');
  const rnd = mulberry32(3); let p = 1.08; const bars: Bar[] = [];
  for (let i = 0; i < 400; i++) { const o = p; p *= Math.exp(0.0002 + 0.006 * (rnd() - 0.5) * 3); bars.push({ t: 1_700_000_000 + i * 86400, o, h: Math.max(o, p) * 1.002, l: Math.min(o, p) * 0.998, c: p }); }
  const rep = buildReport('EURUSD=X', { symbol: 'EURUSD=X', name: 'Euro <b>X</b>', type: 'CURRENCY', exchange: 'CCY', currency: 'USD', price: null, prevClose: null }, bars,
    [{ title: '<img src=x onerror=alert(1)> Euro rallies', publisher: 'P', link: 'https://p.test/a', time: 1_700_000_000, sentiment: 1 }, { title: 'No link', publisher: 'Q', link: null, time: null, sentiment: 0 }], 1_700_000_000 + 400 * 86400);
  vm.runInContext(`N.rep=${JSON.stringify(rep)};paintNews()`, r.ctx);
  const html = String(r.el('#nBody').innerHTML);
  assert.match(html, /EURUSD=X/); assert.match(html, /ความน่าจะเป็นในอนาคต/); assert.match(html, /กรวยราคา/); assert.match(html, /<svg class="ncone"/);
  assert.equal((html.match(/class="hz"/g) ?? []).length, 3, 'one card per horizon: 1d, 5d, 21d');
  assert.ok(!/<img src=x/.test(html) && !/<b>X<\/b>/.test(html), 'upstream text is escaped');
  assert.match(html, /rel="noopener noreferrer"/);
});
