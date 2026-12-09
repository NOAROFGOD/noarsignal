// GET /api/candles?s=EURUSD=X — แท่ง 1 นาทีของฟอเร็กซ์/โลหะ/ดัชนี/น้ำมัน (ผ่าน Yahoo Finance)
// คริปโตดึงตรงจาก Binance ในเบราว์เซอร์ ไม่ผ่านที่นี่ · ต้องล็อกอิน · แคชที่ edge 4 วินาที (ทุกคนใช้ร่วมกัน)
const ALLOW = new Set([
  'EURUSD=X', 'GBPUSD=X', 'USDJPY=X', 'AUDUSD=X', 'USDCAD=X', 'USDCHF=X', 'NZDUSD=X', 'EURJPY=X', 'GBPJPY=X', 'AUDJPY=X', 'EURGBP=X',
  'EURCHF=X', 'EURAUD=X', 'EURCAD=X', 'EURNZD=X', 'GBPAUD=X', 'GBPCAD=X', 'GBPCHF=X', 'GBPNZD=X', 'AUDCAD=X', 'AUDCHF=X', 'AUDNZD=X', 'CADJPY=X', 'CHFJPY=X', 'NZDJPY=X', 'CADCHF=X', 'NZDCAD=X', 'NZDCHF=X',
  'XAUUSD=X', 'XAGUSD=X',   // ทองคำ/เงิน Spot (ไม่ใช่ฟิวเจอร์ส GC=F / SI=F)
]);
const json = (o, s = 200, extra = {}) =>
  new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });

export async function onRequestGet({ request, env, waitUntil }) {
  const sid = /(?:^|;\s*)noar_session=([\w-]+)/.exec(request.headers.get('Cookie') || '')?.[1];
  if (!sid || !env.KEYS || !(await env.KEYS.get('sess:' + sid, { cacheTtl: 60 }))) return json({ error: 'unauthorized' }, 401);
  const s = new URL(request.url).searchParams.get('s') || '';
  if (!ALLOW.has(s)) return json({ ok: false, error: 'unsupported symbol' }, 400);

  const hist = new URL(request.url).searchParams.get('h') === '1';   // ประวัติ 5 วันสำหรับ optimizer
  const cacheKey = new Request('https://noar.internal/candles/' + encodeURIComponent(s) + (hist ? '/h' : ''));
  const cache = caches.default;
  const hit = await cache.match(cacheKey);
  if (hit) return new Response(hit.body, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

  const staleKey = new Request('https://noar.internal/candles-stale/' + encodeURIComponent(s) + (hist ? '/h' : ''));
  const path = '/v8/finance/chart/' + encodeURIComponent(s) + '?interval=5m&range=' + (hist ? '60d' : '10d') + '&includePrePost=false';
  // ลองหลายโฮสต์ของ Yahoo (ถ้าตัวแรกโดนจำกัด/ล่ม ตัวถัดไปรับช่วง) แล้วค่อยถอยไปใช้ข้อมูลล่าสุดที่เก็บไว้ (ไม่เกิน 3 นาที) ไม่ให้สัญญาณขาดหาย
  let lastErr = null;
  for (const host of ['query1', 'query2']) {
    const ac = new AbortController(), timer = setTimeout(() => ac.abort(), 5000);
    try {
      const r = await fetch('https://' + host + '.finance.yahoo.com' + path, { signal: ac.signal, headers: { 'User-Agent': 'Mozilla/5.0 NOARSignal', Accept: 'application/json' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      const res = d && d.chart && d.chart.result && d.chart.result[0];
      const q = res && res.indicators && res.indicators.quote && res.indicators.quote[0];
      if (!res || !q || !res.timestamp) throw new Error('no data');
      const out = [];
      for (let i = 0; i < res.timestamp.length; i++) {
        const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i];
        if (o == null || h == null || l == null || c == null) continue; // ข้ามแท่งที่ไม่มีราคา (ฝั่งแอปจะเติมช่องว่างให้)
        const t = Math.floor(res.timestamp[i] / 300) * 300000, p = out[out.length - 1];
        if (p && p[0] === t) { p[2] = Math.max(p[2], h); p[3] = Math.min(p[3], l); p[4] = c; }   // Yahoo มักแถมจุดราคาล่าสุดที่ไม่ตรงขอบแท่ง
        else out.push([t, o, h, l, c]);
      }
      if (!out.length) throw new Error('empty');
      const body = JSON.stringify({ ok: true, serverTime: Date.now(), candles: out.slice(hist ? -17000 : -2500) });
      const p1 = cache.put(cacheKey, new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3' } }));
      const p2 = cache.put(staleKey, new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=180' } }));
      const pp = Promise.all([p1, p2]);
      if (waitUntil) waitUntil(pp); else await pp;
      return json(JSON.parse(body));
    } catch (e) { lastErr = e; } finally { clearTimeout(timer); }
  }
  const st = await cache.match(staleKey);
  if (st) { try { const o = JSON.parse(await st.text()); o.stale = true; return json(o); } catch (e) {} }
  return json({ ok: false, error: String(lastErr && lastErr.message || lastErr) }, 502);
}
