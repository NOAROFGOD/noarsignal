// GET /api/candles?s=EURUSD=X — แท่ง 1 นาทีของฟอเร็กซ์/โลหะ/ดัชนี/น้ำมัน (ผ่าน Yahoo Finance)
// คริปโตดึงตรงจาก Binance ในเบราว์เซอร์ ไม่ผ่านที่นี่ · ต้องล็อกอิน · แคชที่ edge 4 วินาที (ทุกคนใช้ร่วมกัน)
const ALLOW = new Set([
  'EURUSD=X', 'GBPUSD=X', 'USDJPY=X', 'AUDUSD=X', 'USDCAD=X', 'USDCHF=X', 'NZDUSD=X', 'EURGBP=X', 'EURJPY=X', 'GBPJPY=X',
  'SI=F', 'YM=F', 'NQ=F', 'ES=F', 'CL=F',
]);
const json = (o, s = 200, extra = {}) =>
  new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });

export async function onRequestGet({ request, env, waitUntil }) {
  const sid = /(?:^|;\s*)noar_session=([\w-]+)/.exec(request.headers.get('Cookie') || '')?.[1];
  if (!sid || !env.KEYS || !(await env.KEYS.get('sess:' + sid, { cacheTtl: 60 }))) return json({ error: 'unauthorized' }, 401);
  const s = new URL(request.url).searchParams.get('s') || '';
  if (!ALLOW.has(s)) return json({ ok: false, error: 'unsupported symbol' }, 400);

  const cacheKey = new Request('https://noar.internal/candles/' + encodeURIComponent(s));
  const cache = caches.default;
  const hit = await cache.match(cacheKey);
  if (hit) return new Response(hit.body, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

  const url = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(s) + '?interval=1m&range=1d&includePrePost=false';
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), 7000);
  try {
    const r = await fetch(url, { signal: ac.signal, headers: { 'User-Agent': 'Mozilla/5.0 NOARSignal', Accept: 'application/json' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json();
    const res = d && d.chart && d.chart.result && d.chart.result[0];
    const q = res && res.indicators && res.indicators.quote && res.indicators.quote[0];
    if (!res || !q || !res.timestamp) throw new Error('no data');
    const out = [];
    for (let i = 0; i < res.timestamp.length; i++) {
      const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i];
      if (o == null || h == null || l == null || c == null) continue; // ข้ามแท่งที่ไม่มีราคา
      out.push([res.timestamp[i] * 1000, o, h, l, c]);
    }
    const body = JSON.stringify({ ok: true, serverTime: Date.now(), candles: out.slice(-1000) });
    const resp = new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=4' } });
    const p = cache.put(cacheKey, resp.clone());
    if (waitUntil) waitUntil(p); else await p;
    return json(JSON.parse(body));
  } catch (e) {
    return json({ ok: false, error: String(e && e.message || e) }, 502);
  } finally { clearTimeout(timer); }
}
