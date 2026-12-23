import { stockGates } from './lib/stock-gates.ts';
import { chartData } from './lib/chart.ts';
import { LiveHub } from './live-hub.ts';
import { PriceStream } from './price-stream.ts';
import { SYMBOL_IDS, DEFAULT_SYMBOL, SYMBOLS, primarySource, tickKey } from './symbols.ts';
import { getSite, saveSite, getEbooks, saveEbooks } from './lib/control.ts';
import { setBan, resetDevice } from './lib/keys.ts';
import { listFiles, addFile, removeFile, setCover, MAX_FILE } from './lib/library.ts';
import { bearer, roleFor, allowed } from './lib/auth.ts';
import { RateLimiter } from './lib/rate-limit.ts';
import { login, logout, resolveSession, sessionIdFrom, sessionCookie, sameOrigin, deviceIdFrom, deviceCookie, type Me } from './lib/session.ts';
import { runAnalysis, STRATEGY_PREFIX, STRATEGY_VERSION } from './pipeline.ts';
import { normalizeSymbol } from './lib/candles.ts';
import { runTracker } from './lib/track-run.ts';
import { startBacktest, backtestTick, listRuns, getRun, listTrades, cancelRun } from './backtest/run.ts';
import { computeAnalytics, outcomeOf, pnlPips, unitOf, type SigRow } from './lib/analytics.ts';
import { replayHistory } from './backtest/replay.ts';
import { historyDaily, historySummary, type OriginFilter } from './lib/history-stats.ts';
import { broadcast } from './lib/broadcast.ts';
import { runFeedWatch } from './lib/feed-watch.ts';
import { runFeedIngest } from './lib/feed-ingest.ts';
import { getJob, historyTick, startHistory, stepHistory, MAX_HISTORY_DAYS } from './lib/history.ts';
import { createKeys, deleteKey, KeyError, listKeys, updateKey } from './lib/keys.ts';
import { extractLiveToken, originAllowed } from './realtime/protocol.ts';
import { analyzeSymbol, searchNews, NewsError, normalizeQuery } from './lib/news.ts';
import { worldBrief, companyReport } from './lib/intel.ts';
import type { AnalysisJob, Env, Role } from './types.ts';

export { LiveHub, PriceStream };

const limiter = new RateLimiter(300, 60_000);
const newsLimiter = new RateLimiter(30, 60_000);   // News page: each lookup costs two upstream requests, so 30 / minute / IP (per isolate)
const loginLimiter = new RateLimiter(8, 60_000);   // key guessing: 8 tries / minute / IP (per isolate)

const json = (body: unknown, status = 200, extra: HeadersInit = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'strict-transport-security': 'max-age=31536000', 'referrer-policy': 'same-origin', ...extra } });

function corsHeaders(req: Request, env: Env): HeadersInit {
  const origin = req.headers.get('Origin');
  const ok = origin && env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).includes(origin);
  return ok ? { 'access-control-allow-origin': origin!, 'vary': 'Origin',
    'access-control-allow-headers': 'authorization,content-type,idempotency-key',
    'access-control-allow-methods': 'GET,POST,OPTIONS' } : { vary: 'Origin' };
}

async function audit(env: Env, actor: string, action: string, target?: string, detail?: string) {
  await env.DB.prepare('INSERT INTO audit_log(actor,action,target,detail,ts) VALUES(?,?,?,?,?)')
    .bind(actor, action, target ?? null, detail ?? null, Math.floor(Date.now() / 1000)).run();
}

async function readJson(req: Request, maxBytes: number): Promise<{ ok: true; value: unknown } | { ok: false; res: Response }> {
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > maxBytes) return { ok: false, res: json({ error: 'payload too large' }, 413) };
  const text = await req.text();
  if (text.length > maxBytes) return { ok: false, res: json({ error: 'payload too large' }, 413) };
  try { return { ok: true, value: JSON.parse(text) }; } catch { return { ok: false, res: json({ error: 'invalid JSON' }, 400) }; }
}

function shapeSignal(r: Record<string, unknown>) {
  const j = (v: unknown) => { if (typeof v !== 'string') return null; try { return JSON.parse(v); } catch { return null; } };
  const { trailing_json, risk_json, ai_model, cautions_json, details_json, invalidation_conditions, ...rest } = r;
  void trailing_json; void risk_json; void ai_model;   // legacy columns, never filled any more
  const row = rest as unknown as SigRow;
  const outcome = row.state ? outcomeOf(row) : null; const u = unitOf(row.symbol); const pips = row.state ? pnlPips(row) : null;
  return { ...rest, outcome, pnl: pips === null ? null : { value: Number(pips.toFixed(u.digits + 1)), unit: u.unit }, invalidation_conditions: j(invalidation_conditions) ?? [], cautions: j(cautions_json) ?? [], details: j(details_json) };
}

async function handle(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const cors = corsHeaders(req, env);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);

  const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
  if (!['/api/login', '/api/me', '/api/site'].includes(url.pathname) && !limiter.allow(ip)) return json({ error: 'มีการเรียกใช้ถี่เกินไป กรุณารอ 1 นาที' }, 429, { ...cors, 'retry-after': '30' });

  const secure = url.protocol === 'https:';
  if (url.pathname === '/api/login') {
    if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405, cors);
    if (!sameOrigin(req, url)) return json({ ok: false, error: 'cross-origin request blocked' }, 403, cors);
    if (!loginLimiter.allow(ip)) return json({ ok: false, error: 'ลองผิดหลายครั้งเกินไป กรุณารอ 1 นาทีแล้วลองใหม่' }, 429, { ...cors, 'retry-after': '60' });
    // Stored in KV, so the count holds across isolates (the in-memory limiter above does not). Only wrong keys count.
    const failKey = 'fail:' + ip; const fails = Number((await env.KEYS?.get(failKey)) ?? 0);
    if (fails >= 10) return json({ ok: false, error: 'ลองผิดหลายครั้งเกินไป กรุณารอ 15 นาทีแล้วลองใหม่' }, 429, { ...cors, 'retry-after': '900' });
    const body = await readJson(req, 1024); if (!body.ok) return body.res;
    const device = deviceIdFrom(req) ?? crypto.randomUUID();
    const r = await login(env, String((body.value as { key?: unknown } | null)?.key ?? ''), { device, ip, ua: req.headers.get('user-agent') ?? '' });
    if (!r.ok) {
      if (r.status === 401) await env.KEYS?.put(failKey, String(fails + 1), { expirationTtl: 900 });
      return json({ ok: false, error: r.error }, r.status, cors);
    }
    if (r.me.role !== 'admin') {
      const s = await getSite(env);
      const closed = s.ips.includes(ip) ? 'ip' : s.mode !== 'open' ? s.mode : null;
      if (closed) { await logout(env, r.sid); return json({ ok: false, closed, error: s.notice }, 503, cors); }
    }
    await audit(env, r.me.role, 'login', r.me.key, `ip=${ip}`).catch(() => {});
    const res = json({ ok: true, role: r.me.role, name: r.me.name, expires: r.me.expires }, 200, { ...cors, 'set-cookie': sessionCookie(r.sid, r.maxAge, secure) });
    res.headers.append('set-cookie', deviceCookie(device, secure));
    return res;
  }
  if (url.pathname === '/api/logout') {
    if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405, cors);
    if (!sameOrigin(req, url)) return json({ error: 'cross-origin request blocked' }, 403, cors);
    await logout(env, sessionIdFrom(req));
    return json({ ok: true }, 200, { ...cors, 'set-cookie': sessionCookie('', 0, secure) });
  }

  // WebSocket auth: browsers cannot set headers, so the token travels in Sec-WebSocket-Protocol (`noar.v1, bearer.<token>`),
  // which keeps it out of URLs and logs; `?token=` remains a fallback. Use a viewer token; never a sender token.
  const live = url.pathname === '/api/live' ? extractLiveToken(req.headers.get('sec-websocket-protocol'), url) : null;
  const token = live ? live.token : bearer(req.headers.get('authorization'));
  let role: Role | null = await roleFor(token, { sender: env.TOKEN_SENDER, viewer: env.TOKEN_VIEWER, admin: env.TOKEN_ADMIN });
  // No bearer token -> the browser's login session (cookie; also sent on the WebSocket handshake) decides the role.
  let me: Me | null = null;
  if (!token) {
    me = await resolveSession(env, sessionIdFrom(req));
    role = me?.role ?? null;
    if (me && req.method !== 'GET' && req.method !== 'HEAD' && !sameOrigin(req, url)) return json({ error: 'cross-origin request blocked' }, 403, cors);
  }

  if (url.pathname === '/api/me' && req.method === 'GET') {
    if (!role) return json({ error: 'unauthorized' }, 401, cors);
    return json(me ?? { role, name: 'API token', key: null, activated: null, expires: null }, 200, cors);
  }

  // IP ban and site closure. Admin is exempt so nobody can lock themselves out.
  if (role !== 'admin') {
    const s = await getSite(env);
    if (s.ips.includes(ip)) return json({ error: 'IP นี้ถูกระงับ' }, 403, cors);
    if (s.mode !== 'open' && url.pathname !== '/api/site') return json({ error: 'site_closed' }, 503, cors);
  }

  // Long-term totals for the dashboard: daily sums only, no signal details, so every signed-in member may see them.
  if (url.pathname === '/api/performance' && req.method === 'GET') {
    if (!allowed(role, 'viewer')) return json({ error: 'unauthorized' }, 401, cors);
    const rows = (await env.DB.prepare("SELECT * FROM signals WHERE origin IN ('LIVE','PAPER') AND symbol='BTCUSD' ORDER BY created_at").all<SigRow>()).results;
    const days: Record<string, { d: string; p: number; n: number; w: number }> = {};
    for (const r of rows) {
      const p = r.state ? pnlPips(r) : null; if (p === null) continue;
      const d = new Date((r.created_at + 25200) * 1000).toISOString().slice(0, 10);   // Thai time
      const x = (days[d] ??= { d, p: 0, n: 0, w: 0 }); x.p += p; x.n++; if (p > 0) x.w++;
    }
    return json({ unit: unitOf('BTCUSD').unit, days: Object.values(days) }, 200, cors);
  }

  // Signal data is Pro only. Enforced here so a normal key gets nothing, whatever the page does. (Script bearer tokens have no plan and keep access.)
  const locked = me?.plan === 'normal';
  if (locked && req.method === 'GET' && /^\/api\/(signals|history|analytics|backtest|live|analyze|performance)(\/|$)/.test(url.pathname)) return json({ error: 'pro_required' }, 403, cors);

  if (url.pathname === '/api/system/health' && req.method === 'GET') {
    return json({ ok: true, service: 'noar-ai', time: Math.floor(Date.now() / 1000) }, 200, cors);
  }

  if (url.pathname === '/api/live') {
    if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return json({ error: 'websocket upgrade required' }, 426, cors);
    if (!originAllowed(req.headers.get('origin'), env.ALLOWED_ORIGINS)) return json({ error: 'origin not allowed' }, 403, cors);   // CORS does not protect WebSockets
    if (role !== 'viewer' && role !== 'admin') return json({ error: 'unauthorized' }, 401, cors);
    const stub = env.LIVE_HUB.get(env.LIVE_HUB.idFromName('global'));
    return stub.fetch(req);
  }

  if (url.pathname === '/api/live/stats' && req.method === 'GET') {
    if (!allowed(role, 'viewer')) return json({ error: 'unauthorized' }, 401, cors);
    const r = await env.LIVE_HUB.get(env.LIVE_HUB.idFromName('global')).fetch('https://hub/stats');
    return json(await r.json(), 200, cors);
  }

  // Admin-only: run the market-data job now (first-time backfill, or to check the provider without waiting for the cron).
  if (url.pathname === '/api/feed/refresh' && req.method === 'POST') {
    if (!allowed(role, 'admin')) return json({ error: 'unauthorized' }, 401, cors);
    const out = await runFeedIngest(env, {}, { force: true });
    await audit(env, 'admin', 'feed.refresh', undefined, out.ok ? 'ok' : out.errors[0]);
    return json(out, out.ok ? 200 : 502, cors);
  }

  // Admin-only: load months / years of M5 history (Binance spot BTCUSDT) so the backtest has data. Resumable; the cron advances it every minute.
  if (url.pathname === '/api/feed/history') {
    if (!allowed(role, req.method === 'GET' ? 'viewer' : 'admin')) return json({ error: 'unauthorized' }, 401, cors);
    if (req.method === 'GET') {
      const symbols = Object.fromEntries(await Promise.all(SYMBOL_IDS.map(async (s) => [s, await getJob(env as never, s)])));
      return json({ maxDays: MAX_HISTORY_DAYS, jobs: symbols }, 200, cors);
    }
    if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405, cors);
    const body = await readJson(req, 1024); if (!body.ok) return body.res;
    const b = body.value as { symbol?: unknown; days?: unknown };
    const symbol = typeof b.symbol === 'string' ? normalizeSymbol(b.symbol) : null;
    if (!symbol) return json({ error: 'need symbol' }, 422, cors);
    const st = await startHistory(env as never, symbol, Number(b.days ?? 365));
    if (!st.ok) return json({ error: st.error }, 422, cors);
    await audit(env, 'admin', 'history.start', symbol, `days=${b.days ?? 365}`);
    const job = await stepHistory(env as never, symbol as never);
    return json({ job }, 202, cors);
  }

  // ---- Phase 10: signals, zones, structure (viewer), manual analysis run (admin) ----
  if (url.pathname === '/api/signals' && req.method === 'GET') {
    if (!allowed(role, 'viewer')) return json({ error: 'unauthorized' }, 401, cors);
    const q = url.searchParams; const where: string[] = [`strategy_version LIKE '${STRATEGY_PREFIX}%'`]; const args: unknown[] = [];
    if (!q.get('origin')) where.push("origin<>'BACKTEST'");   // backtest trades only appear when asked for (origin=BACKTEST): they never mix with live / paper
    const pick = (k: string, col: string, ok: string[]) => { const v = q.get(k); if (v) { if (!ok.includes(v)) return false; where.push(`${col}=?`); args.push(v); } return true; };
    if (!pick('state', 'state', ['WAITING', 'CONFIRMED', 'ACTIVE', 'TP1_HIT', 'TP2_HIT', 'TP3_HIT', 'SL_HIT', 'INVALIDATED', 'EXPIRED']) || !(q.get('origin') === 'REAL' ? (where.push("origin IN ('LIVE','PAPER')"), true) : pick('origin', 'origin', ['LIVE', 'PAPER', 'BACKTEST']))
      || !pick('direction', 'direction', ['BUY', 'SELL']) || !pick('tf', 'tf', ['M5', 'M15', 'H1'])) return json({ error: 'invalid filter' }, 422, cors);
    const sym = q.get('symbol'); if (sym) { if (!SYMBOL_IDS.includes(sym as never)) return json({ error: 'invalid filter' }, 422, cors); where.push('symbol=?'); args.push(sym); }
    const before = Number(q.get('before') ?? NaN); if (Number.isFinite(before)) { where.push('created_at<?'); args.push(before); }
    const limit = Math.min(Math.max(Math.floor(Number(q.get('limit') ?? 50)) || 50, 1), 200);
    const rows = await env.DB.prepare(`SELECT * FROM signals ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT ?`).bind(...args, limit).all();
    return json({ signals: rows.results.map(shapeSignal) }, 200, cors);
  }
  const sigM = /^\/api\/signals\/([A-Za-z0-9._:-]{1,120})$/.exec(url.pathname);
  if (sigM && req.method === 'GET') {
    if (!allowed(role, 'viewer')) return json({ error: 'unauthorized' }, 401, cors);
    const row = await env.DB.prepare('SELECT * FROM signals WHERE id=?').bind(sigM[1]).first();
    if (!row) return json({ error: 'not found' }, 404, cors);
    const ev = await env.DB.prepare('SELECT from_state,to_state,price,ts,note FROM signal_events WHERE signal_id=? ORDER BY ts, id').bind(sigM[1]).all();
    return json({ signal: shapeSignal(row), events: ev.results }, 200, cors);
  }
  // News page: search any instrument (forex pair, stock, crypto, commodity, index) and get a deep read with a probability model. Read-only, viewer role.
  if (url.pathname === '/api/news/search' && req.method === 'GET') {
    if (!allowed(role, 'viewer')) return json({ error: 'unauthorized' }, 401, cors);
    if (!newsLimiter.allow(ip)) return json({ error: 'rate limited' }, 429, { ...cors, 'retry-after': '30' });
    try { return json(await searchNews(url.searchParams.get('q') ?? '', (u, i) => fetch(u, i)), 200, cors); }
    catch (e) { if (e instanceof NewsError) return json({ error: e.message }, e.status, cors); throw e; }
  }
  if (url.pathname === '/api/news/analyze' && req.method === 'GET') {
    if (!allowed(role, 'viewer')) return json({ error: 'unauthorized' }, 401, cors);
    if (!newsLimiter.allow(ip)) return json({ error: 'rate limited' }, 429, { ...cors, 'retry-after': '30' });
    const sym = normalizeQuery(url.searchParams.get('symbol') ?? ''); if (!sym) return json({ error: 'สัญลักษณ์ไม่ถูกต้อง' }, 422, cors);
    try { return json(await analyzeSymbol(sym, (u, i) => fetch(u, i)), 200, cors); }
    catch (e) { if (e instanceof NewsError) return json({ error: e.message }, e.status, cors); throw e; }
  }

  if (url.pathname === '/api/chart' && req.method === 'GET') {
    if (!allowed(role, 'viewer')) return json({ error: 'unauthorized' }, 401, cors);
    if (!newsLimiter.allow(ip)) return json({ error: 'rate limited' }, 429, { ...cors, 'retry-after': '30' });
    const sym = normalizeQuery(url.searchParams.get('symbol') ?? ''); if (!sym) return json({ error: 'สัญลักษณ์ไม่ถูกต้อง' }, 422, cors);
    try { return json(await chartData(sym, url.searchParams.get('range') ?? '6mo', (u, o) => fetch(u, o)), 200, cors); }
    catch (e) { if (e instanceof NewsError) return json({ error: e.message }, e.status, cors); console.error('chart failed', e); return json({ error: 'chart failed' }, 502, cors); }
  }
  if (url.pathname === '/api/analyze' && req.method === 'GET') {
    if (!allowed(role, 'viewer')) return json({ error: 'unauthorized' }, 401, cors);
    if (!newsLimiter.allow(ip)) return json({ error: 'rate limited' }, 429, { ...cors, 'retry-after': '30' });
    const sym = normalizeQuery(url.searchParams.get('symbol') ?? ''); if (!sym) return json({ error: 'สัญลักษณ์ไม่ถูกต้อง' }, 422, cors);
    try {
      const f = (u: string, o?: RequestInit) => fetch(u, o);
      const [rep, company] = await Promise.all([analyzeSymbol(sym, f), companyReport(sym, f).catch(() => null)]);
      return json(stockGates(rep, company), 200, cors);
    }
    catch (e) { if (e instanceof NewsError) return json({ error: e.message }, e.status, cors); console.error('analyze failed', e); return json({ error: 'analysis failed' }, 502, cors); }
  }
  if ((url.pathname === '/api/intel/world' || url.pathname === '/api/intel/company') && req.method === 'GET') {
    if (!allowed(role, 'viewer')) return json({ error: 'unauthorized' }, 401, cors);
    if (!newsLimiter.allow(ip)) return json({ error: 'rate limited' }, 429, { ...cors, 'retry-after': '30' });
    const f = (u: string, o?: RequestInit) => fetch(u, o);
    try {
      if (url.pathname === '/api/intel/world') return json(await worldBrief(f), 200, cors);
      const sym = normalizeQuery(url.searchParams.get('symbol') ?? ''); if (!sym) return json({ error: 'สัญลักษณ์ไม่ถูกต้อง' }, 422, cors);
      return json(await companyReport(sym, f), 200, cors);
    } catch (e) { if (e instanceof NewsError) return json({ error: e.message }, e.status, cors); throw e; }
  }

  // ---- Phase 14: historical backtests. Results live in their own tables and are never merged with LIVE/PAPER numbers. ----
  if (url.pathname === '/api/backtest/runs' && req.method === 'GET') {
    if (!allowed(role, 'admin')) return json({ error: 'unauthorized' }, 401, cors);
    return json({ runs: await listRuns(env) }, 200, cors);
  }
  if (url.pathname === '/api/backtest/runs' && req.method === 'POST') {
    if (!allowed(role, 'admin')) return json({ error: 'unauthorized' }, 401, cors);
    const body = await readJson(req, 4096); if (!body.ok) return body.res;
    if (typeof body.value !== 'object' || body.value === null || Array.isArray(body.value)) return json({ error: 'body must be an object' }, 422, cors);
    const r = await startBacktest(env, body.value as Record<string, unknown>);
    if (!r.ok) return json({ error: r.error }, 422, cors);
    await audit(env, 'admin', 'backtest.start', r.id);
    return json({ id: r.id, ...(r.run as object) }, 202, cors);
  }
  const btm = /^\/api\/backtest\/runs\/([\w-]{1,64})(\/trades|\/cancel)?$/.exec(url.pathname);
  if (btm) {
    const id = btm[1];
    if (btm[2] === '/cancel') {
      if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405, cors);
      if (!allowed(role, 'admin')) return json({ error: 'unauthorized' }, 401, cors);
      const ok = await cancelRun(env, id); if (ok) await audit(env, 'admin', 'backtest.cancel', id);
      return json({ cancelled: ok }, ok ? 200 : 409, cors);
    }
    if (req.method !== 'GET') return json({ error: 'method not allowed' }, 405, cors);
    if (!allowed(role, 'admin')) return json({ error: 'unauthorized' }, 401, cors);
    if (btm[2] === '/trades') {
      const limit = Math.min(Math.max(Math.floor(Number(url.searchParams.get('limit') ?? 200)) || 200, 1), 1000); const before = Number(url.searchParams.get('before') ?? 0) || undefined;
      return json({ trades: await listTrades(env, id, limit, before) }, 200, cors);
    }
    const run = await getRun(env, id); return run ? json(run, 200, cors) : json({ error: 'not found' }, 404, cors);
  }

  // Instant history (no backtest job needed): replays the engine over the stored M5 candles of one market.
  if (url.pathname === '/api/history/replay' && req.method === 'GET') {
    if (!allowed(role, 'viewer')) return json({ error: 'unauthorized' }, 401, cors);
    const sy = url.searchParams.get('symbol'); if (!sy || !SYMBOL_IDS.includes(sy as never)) return json({ error: 'invalid symbol' }, 422, cors);
    return json(await replayHistory(env, sy), 200, cors);
  }
  // ---- Trade history: how many trades, wins, losses and the win rate, per market and period (today / 7 days / 30 days / all) plus day by day. Viewer role. ----
  if (url.pathname === '/api/history/summary' && req.method === 'GET') {
    if (!allowed(role, 'viewer')) return json({ error: 'unauthorized' }, 401, cors);
    const og = (url.searchParams.get('origin') ?? 'REAL') as OriginFilter; if (!['REAL', 'LIVE', 'PAPER', 'BACKTEST'].includes(og)) return json({ error: 'invalid origin' }, 422, cors);
    const sy = url.searchParams.get('symbol'); if (sy && !SYMBOL_IDS.includes(sy as never)) return json({ error: 'invalid symbol' }, 422, cors);
    const now = Math.floor(Date.now() / 1000);
    return json({ generatedAt: now, origin: og, strategyVersion: STRATEGY_VERSION, periods: await historySummary(env, og, [...SYMBOL_IDS], now), daily: await historyDaily(env, og, sy, 30, now),
      note: 'Win = a take-profit was reached; loss = stopped at the original stop; timeouts and still-open trades are excluded from the win rate. LIVE + PAPER and BACKTEST are separate populations.' }, 200, cors);
  }

  // ---- Phase 13: server-side analytics (viewer). Each origin is computed on its own; they are never merged. ----
  if (url.pathname === '/api/analytics' && req.method === 'GET') {
    if (!allowed(role, 'viewer')) return json({ error: 'unauthorized' }, 401, cors);
    const q = url.searchParams; const org = q.get('origin');
    if (org && !['LIVE', 'PAPER', 'BACKTEST'].includes(org)) return json({ error: 'invalid origin' }, 422, cors);
    const from = Number(q.get('from') ?? 0) || 0; const to = Number(q.get('to') ?? 0) || 4102444800;
    const asym = q.get('symbol') ? normalizeSymbol(q.get('symbol')!) : null; if (q.get('symbol') && !asym) return json({ error: 'invalid symbol' }, 422, cors);
    const out: Record<string, unknown> = {};
    for (const o of org ? [org] : ['LIVE', 'PAPER', 'BACKTEST']) {
      const rows = (await env.DB.prepare(`SELECT s.id,s.symbol,s.tf,s.direction,s.entry_type,s.entry_high,s.sl,s.tp1,s.rr,s.state,s.max_tp,s.entry_ts,s.created_at,
          json_extract(s.details_json,'$.strat') AS pattern, CASE WHEN COALESCE(json_extract(s.details_json,'$.counterTrend'),0)=1 THEN 'COUNTER-TREND' ELSE 'WITH-TREND' END AS side${o === 'BACKTEST' ? ",json_extract(s.details_json,'$.r') AS r" : ''}
        FROM signals s WHERE s.origin=? AND s.strategy_version LIKE '${STRATEGY_PREFIX}%' AND s.created_at>=? AND s.created_at<=? ${asym ? 'AND s.symbol=?' : ''} ORDER BY s.created_at LIMIT 60000`).bind(...(asym ? [o, from, to, asym] : [o, from, to])).all<SigRow>()).results
        .map((r) => { if (r.r == null) delete r.r; return r; });
      const amb = await env.DB.prepare('SELECT DISTINCT e.signal_id FROM signal_events e JOIN signals s ON s.id=e.signal_id WHERE s.origin=? AND e.note=\'AMBIGUOUS_SL_TP_SAME_BAR\'').bind(o).all<{ signal_id: string }>();
      out[o] = computeAnalytics(rows, new Set(amb.results.map((r) => r.signal_id)));
    }
    return json({ generatedAt: Math.floor(Date.now() / 1000), note: 'LIVE, PAPER and BACKTEST are separate populations and are never combined.', byOrigin: out }, 200, cors);
  }

  // ---- Phase 12: read-only data for the dashboard (viewer) ----
  if (url.pathname === '/api/market/candles' && req.method === 'GET') {
    if (!allowed(role, 'viewer')) return json({ error: 'unauthorized' }, 401, cors);
    const tf = url.searchParams.get('tf') ?? 'M5'; if (!['M5', 'M15', 'H1'].includes(tf)) return json({ error: 'invalid tf' }, 422, cors);
    const symbol = normalizeSymbol(url.searchParams.get('symbol') ?? DEFAULT_SYMBOL) ?? DEFAULT_SYMBOL;
    const limit = Math.min(Math.max(Math.floor(Number(url.searchParams.get('limit') ?? 300)) || 300, 1), 1000);
    const source = primarySource(symbol);
    const rows = await env.DB.prepare('SELECT ts,o,h,l,c,v,closed FROM candles WHERE symbol=? AND tf=? AND source=? ORDER BY ts DESC LIMIT ?').bind(symbol, tf, source, limit).all();
    return json({ symbol, tf, source, candles: rows.results.reverse() }, 200, cors);   // stored feed candles only; nothing synthesised
  }
  if (url.pathname === '/api/system/status' && req.method === 'GET') {
    if (!allowed(role, 'viewer')) return json({ error: 'unauthorized' }, 401, cors);
    const now = Math.floor(Date.now() / 1000);
    const probe = async <T>(f: () => Promise<T>): Promise<{ ok: boolean; value?: T; error?: string }> => { try { return { ok: true, value: await f() }; } catch (e) { return { ok: false, error: String((e as Error)?.message ?? e).slice(0, 120) }; } };
    const t0 = Date.now();
    const d1 = await probe(() => env.DB.prepare('SELECT 1 AS x').first());
    const d1Ms = Date.now() - t0;
    const hub = await probe(async () => (await env.LIVE_HUB.get(env.LIVE_HUB.idFromName('global')).fetch('https://hub/stats')).json());
    const stream = await probe(async () => (await env.PRICE_STREAM.get(env.PRICE_STREAM.idFromName('binance')).fetch('https://stream/stats')).json());
    const q = async (sql: string, ...a: unknown[]) => (await probe(() => env.DB.prepare(sql).bind(...a).first<Record<string, unknown>>())).value ?? null;
    const [feed, lastM5, lastM15, lastH1, nt, sig, strat, tick] = await Promise.all([
      q('SELECT ts, ok, detail FROM provider_health WHERE provider=\'feed\' ORDER BY ts DESC LIMIT 1'),
      q('SELECT MAX(ts) AS ts FROM candles WHERE symbol=? AND tf=\'M5\' AND source=?', DEFAULT_SYMBOL, primarySource(DEFAULT_SYMBOL)), q('SELECT MAX(ts) AS ts FROM candles WHERE symbol=? AND tf=\'M15\' AND source=?', DEFAULT_SYMBOL, primarySource(DEFAULT_SYMBOL)), q('SELECT MAX(ts) AS ts FROM candles WHERE symbol=? AND tf=\'H1\' AND source=?', DEFAULT_SYMBOL, primarySource(DEFAULT_SYMBOL)),
      q('SELECT candle_ts, reason_code, reason_text, created_at FROM no_trade_log ORDER BY created_at DESC LIMIT 1'),
      q(`SELECT id, direction, created_at FROM signals WHERE origin='LIVE' AND strategy_version LIKE '${STRATEGY_PREFIX}%' ORDER BY created_at DESC LIMIT 1`),
      q(`SELECT version FROM strategy_versions WHERE status='ACTIVE' AND version LIKE '${STRATEGY_PREFIX}%' ORDER BY created_at DESC LIMIT 1`),
      q('SELECT value_json, updated_at FROM settings WHERE key=?', tickKey(DEFAULT_SYMBOL)),
    ]);
    // Per symbol: newest closed M5 and latest tick, so the dashboard can show each market's own freshness (the top-level lastCandle/lastTick are the default market's).
    const symbols = Object.fromEntries(await Promise.all(SYMBOL_IDS.map(async (s) => {
      const c = await q('SELECT MAX(ts) AS ts FROM candles WHERE symbol=? AND tf=\'M5\' AND source=?', s, primarySource(s));
      const t = await q('SELECT value_json, updated_at FROM settings WHERE key=?', tickKey(s));
      const nt = await q('SELECT candle_ts, reason_code, reason_text, stage, created_at FROM no_trade_log WHERE symbol=? ORDER BY created_at DESC LIMIT 1', s);
      return [s, { digits: SYMBOLS[s].digits, source: primarySource(s), lastM5: c?.ts ?? null, lastNoTrade: locked ? null : nt, lastTick: t ? { ...(JSON.parse(String(t.value_json)) as object), updatedAt: t.updated_at } : null }];
    })));
    const pj = (v: unknown) => { try { return typeof v === 'string' ? JSON.parse(v) : null; } catch { return null; } };
    const cfg = { strategy: STRATEGY_VERSION, tpRR: env.TP_RR ?? null, minScore: env.MIN_SCORE ?? null, cooldownBars: env.COOLDOWN_BARS ?? null, holdBars: env.HOLD_BARS ?? null, counterTrendMaxHoldBars: env.COUNTER_TREND_MAX_HOLD_BARS ?? null,
      staleCandleSeconds: Number(env.STALE_CANDLE_SECONDS), feedMaxAgeSeconds: Number(env.FEED_MAX_AGE_SECONDS ?? 100) };
    return json({ serverTime: now,
      d1: { ok: d1.ok, latencyMs: d1Ms, error: d1.error ?? null }, hub: hub.ok ? hub.value : null, stream: stream.ok ? stream.value : { error: stream.error }, symbols,
      feed: feed ? { lastHeartbeat: feed.ts, ageSeconds: now - Number(feed.ts), ...(pj(feed.detail) ?? {}) } : null,
      lastCandle: { M5: lastM5?.ts ?? null, M15: lastM15?.ts ?? null, H1: lastH1?.ts ?? null },
      lastTick: tick ? { ...(pj(tick.value_json) ?? {}), updatedAt: tick.updated_at } : null,
      lastNoTrade: locked ? null : nt, lastLiveSignal: locked ? null : sig, strategyVersion: strat?.version ?? null, config: cfg,
    }, 200, cors);
  }

  // Admin-only manual analysis of one closed M5 candle. Always origin PAPER (never pollutes LIVE numbers) and skips the wall-clock freshness check.
  if (url.pathname === '/api/analysis/run' && req.method === 'POST') {
    if (!allowed(role, 'admin')) return json({ error: 'unauthorized' }, 401, cors);
    const body = await readJson(req, 1024); if (!body.ok) return body.res;
    const b = body.value as { symbol?: unknown; candleTs?: unknown };
    const symbol = typeof b.symbol === 'string' ? normalizeSymbol(b.symbol) : null;
    if (!symbol) return json({ error: 'need symbol' }, 422, cors);
    let candleTs = b.candleTs;
    if (candleTs == null) { const r = await env.DB.prepare('SELECT MAX(ts) AS ts FROM candles WHERE symbol=? AND tf=\'M5\' AND source=? AND closed=1').bind(symbol, primarySource(symbol)).first<{ ts: number | null }>(); candleTs = r?.ts ?? undefined; }
    if (!Number.isInteger(candleTs) || (candleTs as number) % 300 !== 0) return json({ error: 'candleTs must be an aligned M5 open time (UTC seconds); none available' }, 422, cors);
    const out = await runAnalysis(env, { symbol, tf: 'M5', candleTs: candleTs as number }, { origin: 'PAPER', skipWallClock: true });
    await audit(env, 'admin', 'analysis.run', `${symbol}:${candleTs}`, out.result.kind === 'SIGNAL' ? 'SIGNAL' : out.result.code);
    return json({ inserted: out.inserted, strategyVersion: out.strategyVersion, result: out.result }, 200, cors);
  }

  if (url.pathname === '/api/ebooks' && req.method === 'GET') return json(role ? await getEbooks(env) : [], 200, cors);
  if (url.pathname === '/api/files' && req.method === 'GET') {
    if (!allowed(role, 'viewer')) return json({ error: 'unauthorized' }, 401, cors);
    return json(await listFiles(env), 200, cors);
  }
  const coverM = /^\/api\/files\/([\w-]{1,64})\/cover$/.exec(url.pathname);
  if (coverM && req.method === 'GET') {
    if (!allowed(role, 'viewer')) return json({ error: 'unauthorized' }, 401, cors);
    const img = (await listFiles(env)).some((f) => f.id === coverM[1] && f.cover) ? await env.KEYS!.get('cover:' + coverM[1], 'arrayBuffer') : null;
    if (!img) return json({ error: 'not found' }, 404, cors);
    return new Response(img, { headers: { ...cors, 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' } });
  }
  const fileM = /^\/api\/files\/([\w-]{1,64})$/.exec(url.pathname);
  if (fileM && req.method === 'GET') {
    // The custom header means typing the URL into the address bar does not open the file: only the in-site reader sends it.
    if (!allowed(role, 'viewer') || req.headers.get('x-noar-view') !== '1') return json({ error: 'unauthorized' }, 401, cors);
    const data = (await listFiles(env)).some((f) => f.id === fileM[1]) ? await env.KEYS!.get('file:' + fileM[1], 'arrayBuffer') : null;
    if (!data) return json({ error: 'not found' }, 404, cors);
    return new Response(data, { headers: { ...cors, 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
  }
  if (url.pathname === '/api/quotes' && req.method === 'GET') {
    if (!allowed(role, 'viewer')) return json({ error: 'unauthorized' }, 401, cors);
    const all = await Promise.all(['NVDA', 'TSLA', 'AAPL'].map(async (symbol) => {
      try {
        const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?range=1d&interval=5m`, { headers: { 'user-agent': 'Mozilla/5.0' }, cf: { cacheTtl: 10 } } as RequestInit);
        const x = ((await r.json()) as any).chart.result[0];
        return { symbol, price: x.meta.regularMarketPrice, prev: x.meta.chartPreviousClose, time: x.meta.regularMarketTime, points: (x.indicators.quote[0].close ?? []).filter((v: number | null) => v != null) };
      } catch { return null; }
    }));
    return json(all.filter(Boolean), 200, cors);
  }
  if (url.pathname === '/api/site' && req.method === 'GET') { const s = await getSite(env); return json({ mode: s.mode, notice: s.notice, noticeTitle: s.noticeTitle, noticeImage: s.noticeImage, theme: s.theme, tvUrl: role ? s.tvUrl : '', ebookUrl: role ? s.ebookUrl : '' }, 200, cors); }

  // ---- Admin: license keys + activity (admin only; same-origin is already enforced above for cookie sessions) ----
  if (url.pathname.startsWith('/api/admin/')) {
    if (!allowed(role, 'admin')) return json({ error: 'unauthorized' }, 401, cors);
    const act = url.pathname.slice('/api/admin/'.length); const mask = (k: string) => (k.length > 8 ? k.slice(0, 4) + '••••' + k.slice(-4) : '••••');
    try {
      if (act === 'keys' && req.method === 'GET') return json({ keys: await listKeys(env) }, 200, cors);
      if (act === 'audit' && req.method === 'GET') {
        const r = await env.DB.prepare('SELECT actor,action,target,detail,ts FROM audit_log ORDER BY ts DESC LIMIT 50').all();
        return json({ rows: r.results }, 200, cors);
      }
      if (act === 'site' && req.method === 'GET') return json(await getSite(env), 200, cors);
      if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405, cors);
      if (act === 'files') {
        if (Number(req.headers.get('content-length') ?? 0) > MAX_FILE) return json({ error: 'ไฟล์ใหญ่เกิน 20 MB' }, 413, cors);
        const list = await addFile(env, url.searchParams, await req.arrayBuffer());
        await audit(env, 'admin', 'file.add', list[0].id, list[0].title);
        return json(list, 201, cors);
      }
      if (act === 'files/cover') {
        if (Number(req.headers.get('content-length') ?? 0) > 300_000) return json({ error: 'ปกใหญ่เกินไป' }, 413, cors);
        return json(await setCover(env, url.searchParams.get('id'), await req.arrayBuffer()), 200, cors);
      }
      if (act === 'ebooks') { const r = await readJson(req, 2_000_000); if (!r.ok) return r.res; return json(await saveEbooks(env, (r.value as { list?: unknown })?.list), 200, cors); }
      const body = await readJson(req, act === 'site' ? 320_000 : 2048); if (!body.ok) return body.res;
      const b = (body.value ?? {}) as Record<string, unknown>;
      if (act === 'site') { const s = await saveSite(env, b, ip); await audit(env, 'admin', 'site.update', s.mode, JSON.stringify(b).slice(0, 120)); return json(s, 200, cors); }
      if (act === 'files/delete') { const list = await removeFile(env, b.id); await audit(env, 'admin', 'file.delete', String(b.id)); return json(list, 200, cors); }
      if (act === 'keys/reset-device') { const k = await resetDevice(env, b.key); await audit(env, 'admin', 'key.reset_device', mask(k)); return json({ ok: true }, 200, cors); }
      if (act === 'keys/ban') { const k = await setBan(env, b.key, b.banned === true); await audit(env, 'admin', b.banned === true ? 'key.ban' : 'key.unban', mask(k)); return json({ ok: true }, 200, cors); }
      if (act === 'keys') {
        const created = await createKeys(env, b);
        await audit(env, 'admin', 'key.create', created.map((k) => mask(k.key)).join(','), `count=${created.length} name=${String(b.name ?? '').slice(0, 40)}`);
        return json({ created }, 201, cors);
      }
      if (act === 'keys/update') {
        const k = await updateKey(env, b.key, { name: b.name, note: b.note, expires: b.expires, plan: b.plan });
        await audit(env, 'admin', 'key.update', mask(k.key), `expires=${k.expires ?? 'never'}`);
        return json({ key: k }, 200, cors);
      }
      if (act === 'keys/delete') {
        const key = await deleteKey(env, b.key);
        await audit(env, 'admin', 'key.delete', mask(key));
        return json({ ok: true }, 200, cors);
      }
    } catch (e) { if (e instanceof KeyError) return json({ error: e.message }, e.status, cors); throw e; }
    return json({ error: 'not found' }, 404, cors);
  }

  return json({ error: 'not found' }, 404, cors);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    try { return await handle(req, env); }
    catch (e) { console.error('unhandled', e); return json({ error: 'internal error' }, 500); } // sanitized
  },
  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    try { await env.PRICE_STREAM.get(env.PRICE_STREAM.idFromName('binance')).fetch('https://stream/ensure'); } catch (e) { console.error('price stream ensure failed', e); }   // keeps the Binance socket alive
    try { await runFeedIngest(env); } catch (e) { console.error('feed ingest failed', e); }
    try { await runFeedWatch(env); } catch (e) { console.error('feed watch failed', e); }
    try { await runTracker(env); } catch (e) { console.error('tracker failed', e); }
    try { await historyTick(env as never); } catch (e) { console.error('history failed', e); }
    try { await backtestTick(env); } catch (e) { console.error('backtest tick failed', e); }
  },
  async queue(batch: MessageBatch<AnalysisJob>, env: Env): Promise<void> {
    for (const m of batch.messages) {
      try { await runAnalysis(env, m.body); try { await runTracker(env); } catch (e) { console.error('tracker failed (cron retries)', e); } m.ack(); }
      catch (e) { console.error('analysis failed', e); m.retry({ delaySeconds: 15 }); }   // all writes are idempotent, so a retry cannot duplicate a signal
    }
  },
} satisfies ExportedHandler<Env, AnalysisJob>;
