import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/**
 * Every dashboard renderer is fed hostile strings in every text field (and in most number fields). Whatever reaches innerHTML /
 * insertAdjacentHTML must not contain the raw payload. The page scripts run unchanged against a stub DOM.
 */
const read = (f: string) => readFileSync(new URL('../public/' + f, import.meta.url), 'utf8');
const inline = /<script>([\s\S]*?)<\/script>/.exec(read('index.html'))![1];
const P = `"'><img src=x onerror=alert(1)>`;

function load() {
  const writes: string[] = [];
  const els = new Map<string, any>();
  function stub(): any {
    const store: any = { dataset: {}, style: {}, value: '', children: { length: 0 }, classList: { toggle() {}, add() {}, remove() {} }, querySelectorAll: () => [],
      insertAdjacentHTML: (_: string, h: string) => { writes.push(String(h)); } };
    const p: any = new Proxy(function () {}, {
      get(_t, k) { if (k === 'then') return undefined; if (k === Symbol.toPrimitive) return () => ''; if (k in store) return store[k]; return () => p; },
      set(_t, k, v) { if (k === 'innerHTML') writes.push(String(v)); store[k] = v; return true; },
      apply() { return p; },
    });
    return p;
  }
  let asked = false;   // stock.js builds its search box only when #skQ does not exist yet
  const el = (s: string) => { if (s === '#skQ' && !asked) { asked = true; return null; } if (!els.has(s)) els.set(s, stub()); return els.get(s); };
  const data: Record<string, unknown> = {};
  const TABS = ['sum', 'tech', 'fin', 'news'].map((k) => ({ dataset: { k }, onclick: () => {}, setAttribute() {} }));   // the stock page's tab buttons
  const ctx: any = {
    TABS, console, Math, Date, JSON, Promise, URLSearchParams, Object, Array, Number, String, Map, Set, WeakSet, Error, Intl, isFinite, encodeURIComponent,
    document: { querySelector: el, querySelectorAll: (s: string) => (s === '#skT button' ? TABS : []), getElementById: (i: string) => el('#' + i), createElement: stub, body: stub(), head: stub(), documentElement: { dataset: {} }, addEventListener() {}, hidden: false },
    localStorage: { getItem: () => null, setItem() {} }, location: { hash: '', protocol: 'https:', host: 'x', replace() {}, reload() {} },
    history: { replaceState() {} }, navigator: { onLine: true }, devicePixelRatio: 1, matchMedia: () => ({ matches: true }),
    getComputedStyle: () => ({ getPropertyValue: () => '#000' }), requestAnimationFrame: () => 0, MutationObserver: class { observe() {} },
    setInterval: () => 0, clearInterval() {}, setTimeout: () => 0, clearTimeout() {}, addEventListener() {},
    WebSocket: class { close() {} send() {} },
    fetch: async (url: string) => {
      const key = Object.keys(data).find((k) => url.startsWith(k));
      const body = key ? data[key] : {};
      return { ok: url !== '/api/me', status: url === '/api/me' ? 500 : 200, json: async () => body };
    },
  };
  ctx.window = ctx; vm.createContext(ctx);
  for (const s of [inline, read('intel.js'), read('stock.js'), read('xmas.js'), read('library.js'), read('extra.js')]) vm.runInContext(s, ctx);
  const tick = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
  const run = async (code: string) => { await vm.runInContext(code, ctx); await tick(); };
  return { ctx, data, el, run, writes };
}

/** Run one renderer and check what it wrote: the payload reached the page (escaped), never as markup. */
async function check(name: string, setup: (t: ReturnType<typeof load>) => void, code: string) {
  const t = load(); await t.run('0'); setup(t); t.writes.length = 0;
  await t.run(code);
  const out = t.writes.join('\n');
  assert.ok(out.includes('img src'), `${name}: the payload never reached a renderer, the test proves nothing`);
  const bad = t.writes.find((w) => w.includes('<img src=x'));
  assert.equal(bad, undefined, `${name}: raw payload in HTML: ${bad?.slice(Math.max(0, bad.indexOf('<img') - 120), bad.indexOf('<img') + 40)}`);
}

const now = Math.floor(Date.now() / 1000);
const sig = { id: P, symbol: P, tf: P, direction: P, origin: 'LIVE', entry_type: P, state: P, entry_low: 1, entry_high: 2, sl: 1, tp1: 2, tp2: 3, tp3: 3, rr: 1, created_at: now, expires_at: now + 99, pa_explanation: P, sd_explanation: P, mtf_explanation: P, cautions: [P], strategy_version: P, zone_id: P, invalidation_conditions: [P], outcome: P, pnl: { value: 1, unit: P } };
const win = { symbol: 'BTCUSD', total: P, resolved: 40, wins: P, losses: P, open: P, winRate: 0.5, netPips: 1, unit: P };
const me = `S.me={role:'admin',name:${JSON.stringify(P)},key:${JSON.stringify(P)},expires:${JSON.stringify(P)}};S.ready=true;S.loaded=true;`;

test('signal card, big card, win rate', async () => {
  const active = { ...sig, direction: 'BUY', state: 'ACTIVE' };
  await check('sigCard', () => {}, `document.querySelector('#x').innerHTML=sigCard(${JSON.stringify(sig)},true)`);
  await check('bigCard active', () => {}, `${me}S.sigAll.BTCUSD=[${JSON.stringify({ ...active, tf: P })}];document.querySelector('#x').innerHTML=bigCard('BTCUSD')`);
  await check('bigCard wait', () => {}, `${me}S.sigAll.BTCUSD=[${JSON.stringify(sig)}];S.status={symbols:{BTCUSD:{lastNoTrade:{reason_code:${JSON.stringify(P)},stage:${JSON.stringify(P)},created_at:${now}}}}};document.querySelector('#x').innerHTML=bigCard('BTCUSD')`);
  await check('winCard', () => {}, `document.querySelector('#x').innerHTML=winCard('BTCUSD',${JSON.stringify(win)});S.win.LIVE={BTCUSD:${JSON.stringify(win)}};document.querySelector('#y').innerHTML=winLine('BTCUSD')`);
});

test('signal detail, history, analytics', async () => {
  await check('showSignal', (t) => { t.data['/api/signals/'] = { signal: sig, events: [{ from_state: P, to_state: P, ts: now, price: 1, note: P }] }; }, `${me}showSignal('a')`);
  await check('history table', () => {}, `${me}S.hist=[${JSON.stringify(sig)}];paintHistory()`);
  const x = { symbol: 'ALL', total: P, wins: P, losses: P, winRate: 0.5, timeouts: P, open: P, buy: { n: 1, w: P }, sell: { n: 1, w: P }, withTrend: { n: 1, w: P }, counterTrend: { n: 1, w: P } };
  await check('history summary', (t) => { t.data['/api/history/summary'] = { periods: { today: [x], d7: [x], d30: [x], all: [x] }, daily: [{ day: P, total: P, wins: P, losses: P, winRate: 0.5 }], note: P }; },
    `${me}S.view='history';document.querySelector('#hOrg').value='LIVE';paintHSum()`);
  const grp = [{ key: P, resolved: P, wins: P, losses: P, winRate: 0.5 }];
  const a = { total: P, resolved: P, wins: P, losses: P, open: P, notFilled: P, timeout: P, sample: P, winRate: 0.5, maxConsecutiveWins: P, maxConsecutiveLosses: P, equityR: [], bySymbol: [{ symbol: P, resolved: P, wins: P, losses: P, winRate: 0.5, netPips: 1, unit: P }],
    byTimeframe: grp, bySession: grp, byContext: { zone: grp, entryType: grp }, tpDistribution: { reachedTp1: P, reachedTp2: P, reachedTp3: P }, slDistribution: { stoppedAtOriginalStop: P, stoppedAtBreakevenAfterTp1: P, ambiguousSameBar: P } };
  await check('analytics', (t) => { t.data['/api/analytics'] = { byOrigin: { LIVE: a } }; }, `${me}document.querySelector('#aOrg').value='LIVE';document.querySelector('#aSym').value='ALL';S._aInit=1;renderAnalytics()`);
});

test('system page, account, keys, audit, toasts, banners', async () => {
  const st = { serverTime: now, d1: { ok: true, latencyMs: P }, hub: { clients: P, marketSubscribers: P, seq: P }, feed: { provider: P, fetchOk: true, lastHeartbeat: now, crossCheck: P, lastError: P, symbols: { BTCUSD: P } }, stream: { connected: true, host: P, closedBars: P, ticks: P, lastError: P }, lastCandle: {}, lastTick: null };
  await check('system', () => {}, `${me}S.status=${JSON.stringify(st)};S.seq=${JSON.stringify(P)};renderSystem()`);
  await check('account', () => {}, `${me}paintUserPop();paintUser()`);
  const key = { key: P, name: P, note: P, plan: 'pro', status: P, created: P, activated: P, expires: P };
  await check('keys', () => {}, `${me}S.keys=[${JSON.stringify(key)}];paintKeys();editKey(${JSON.stringify(P)})`);
  await check('audit', (t) => { t.data['/api/admin/audit'] = { rows: [{ action: P, target: P, ts: now }] }; }, `${me}loadAudit()`);
  await check('history jobs', (t) => { t.data['/api/feed/history'] = { jobs: { BTCUSD: { symbol: P, done: true, stored: P, source: P, note: P, error: P } } }; }, `${me}paintHist()`);
  await check('error and banner', () => {}, `errBox(document.querySelector('#x'),{message:${JSON.stringify(P)}},()=>{});S.loadErr=[${JSON.stringify(P)}];banners()`);
});

test('news, stock, hot stocks, library, admin panel', async () => {
  const items = [{ title: P, source: P, link: 'https://a.example/' + P, time: now }];
  await check('news', (t) => { t.data['/api/intel/world'] = { at: now, missing: 0, topics: [{ id: P, name: P, heat: 2, items }], macro: [] }; }, `renderIntel()`);
  const d = { name: P, symbol: P, price: 1, prevClose: 1, changePct: 0, digits: 2, currency: P, asOf: now, verdict: 'AVOID', passed: P, evaluated: P, score: P, notes: [P], levels: {}, tech: { posIn52: 0.5 },
    gates: [{ id: 'a', name: P, pass: true, value: P, rule: P }], news: [{ title: P, link: 'https://a.example/' + P, source: P }], fin: { currency: P, years: [{ date: P, TotalRevenue: 1 }] } };
  for (const [i, tab] of ['sum', 'tech', 'fin', 'news'].entries()) await check('stock ' + tab, (t) => { t.data['/api/analyze'] = d; t.data['/api/chart'] = { bars: [[now, 1, 2, 1, 2, 1]], shown: 1, offset: 0 }; },
    `renderStock();document.querySelector('#skQ').value='A';document.querySelector('#skGo').onclick()` + (i ? `;new Promise(r=>r()).then(async()=>{for(let n=0;n<50;n++)await null;TABS[${i}].onclick()})` : ''));
  await check('hot stocks', (t) => { t.data['/api/quotes'] = [{ symbol: P, price: 1, prev: 1, time: now, points: [1, 2] }]; }, `xDash()`);
  const files = [{ id: P, type: 'pdf', title: P, desc: P }];
  await check('library', (t) => { t.data['/api/files'] = files; }, `xLibrary('ebook')`);
  await check('library admin', (t) => { t.data['/api/files'] = files; }, `xLibAdmin(document.querySelector('#x'))`);
  const k = { key: P, name: P, ip: P, ua: P, seen: now, expires: P, plan: 'pro' };
  await check('admin panel', (t) => {
    t.data['/api/admin/site'] = { mode: 'open', notice: '', ips: [P] }; t.data['/api/admin/keys'] = { keys: [k] };
    t.data['/api/system/status'] = { serverTime: now, d1: { ok: true, latencyMs: P }, lastCandle: {}, strategyVersion: P, symbols: { BTCUSD: { lastNoTrade: { reason_text: P, created_at: now } } } };
    t.data['/api/site'] = { mode: 'open', notice: P };
  }, `${me}S.view='admin';go('admin')`);
});

/** The Content-Security-Policy allows inline scripts by hash only: editing one without updating _headers would break the page. */
test('CSP hashes match the inline scripts', () => {
  const headers = read('_headers');
  for (const f of ['index.html', 'login.html']) for (const m of read(f).matchAll(/<script>([\s\S]*?)<\/script>/g))
    assert.ok(headers.includes(`'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`), `${f}: inline script hash missing from _headers`);
});
