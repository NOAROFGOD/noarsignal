import { test } from 'node:test';
import assert from 'node:assert/strict';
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

test('member session shows MEMBER and hides the backtest form', async () => {
  const r = await run({ me: { status: 200, body: member } });
  assert.match(String(r.el('#tUser').innerHTML), /MEMBER/);
  assert.match(String(r.el('#tUser').innerHTML), /Somchai/);
  vm.runInContext("S.me.role==='admin'", r.ctx); // sanity: state is reachable
  await vm.runInContext('renderBacktest()', r.ctx);
  assert.equal(r.el('#btForm').hidden, true); assert.equal(r.el('#btNote').hidden, false);
});

test('admin sees the backtest form', async () => {
  const r = await run({ me: { status: 200, body: admin } });
  await vm.runInContext('renderBacktest()', r.ctx);
  assert.equal(r.el('#btForm').hidden, false); assert.equal(r.el('#btNote').hidden, true);
});

test('corrupt localStorage (bad prefs JSON, unknown timeframe/theme) cannot break start-up', async () => {
  const r = await run({ me: { status: 200, body: admin }, ls: { 'noar.prefs': '{bad', 'noar.tf': 'M1', 'noar.theme': 'neon', 'noar.sym': 'DOGE' } });
  assert.equal(r.replaced.length, 0);
  assert.equal(vm.runInContext('S.tf', r.ctx), 'M5');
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
  assert.ok(after.some((u) => u.startsWith('/api/market/candles') && u.includes('symbol=EURUSD')) && after.some((u) => u.startsWith('/api/signals?symbol=EURUSD')) && after.some((u) => u.startsWith('/api/zones?symbol=EURUSD')));
  assert.ok(!after.some((u) => u.includes('XAUUSD')));
  assert.equal(vm.runInContext('S.tick.bid', r.ctx), 1.17, 'the latest tick seen earlier is shown immediately');
  assert.equal(r.ls.get('noar.sym'), 'EURUSD');
});
