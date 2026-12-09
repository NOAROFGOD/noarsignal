// GET /api/candles?s=EURUSD=X — แท่ง M5 ของฟอเร็กซ์/โลหะ (ผ่าน Yahoo Finance)
// ทองคำ/เงิน Spot (XAUUSD/XAGUSD): ถ้า Yahoo ดึงไม่ได้ → สำรองด้วย Stooq (ประวัติ M5 Spot) แล้วปรับแท่งล่าสุดด้วยราคาสดจาก Swissquote (ไม่ใช้ฟิวเจอร์ส)
// คริปโตดึงตรงจาก Binance ในเบราว์เซอร์ ไม่ผ่านที่นี่ · ต้องล็อกอิน · แคชที่ edge 4 วินาที (ทุกคนใช้ร่วมกัน)
const ALLOW = new Set([
  'EURUSD=X', 'GBPUSD=X', 'USDJPY=X', 'AUDUSD=X', 'USDCAD=X', 'USDCHF=X', 'NZDUSD=X', 'EURJPY=X', 'GBPJPY=X', 'AUDJPY=X', 'EURGBP=X',
  'EURCHF=X', 'EURAUD=X', 'EURCAD=X', 'EURNZD=X', 'GBPAUD=X', 'GBPCAD=X', 'GBPCHF=X', 'GBPNZD=X', 'AUDCAD=X', 'AUDCHF=X', 'AUDNZD=X', 'CADJPY=X', 'CHFJPY=X', 'NZDJPY=X', 'CADCHF=X', 'NZDCAD=X', 'NZDCHF=X',
  'XAUUSD=X', 'XAGUSD=X',   // ทองคำ/เงิน Spot (ไม่ใช่ฟิวเจอร์ส GC=F / SI=F)
]);
const METAL = { 'XAUUSD=X': { sq: 'XAU/USD', st: 'xauusd' }, 'XAGUSD=X': { sq: 'XAG/USD', st: 'xagusd' } };
const UA = { 'User-Agent': 'Mozilla/5.0 NOARSignal', Accept: '*/*' };
const BAR = 300000;
const json = (o, s = 200, extra = {}) =>
  new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });

async function fetchT(url, ms, headers) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
  try { return await fetch(url, { signal: ac.signal, headers: headers || UA }); } finally { clearTimeout(t); }
}

// ---- แหล่งที่ 1: Yahoo Finance ----
async function yahoo(s, hist) {
  const path = '/v8/finance/chart/' + encodeURIComponent(s) + '?interval=5m&range=' + (hist ? '60d' : '10d') + '&includePrePost=false';
  let lastErr = null;
  for (const host of ['query1', 'query2']) {   // ลองหลายโฮสต์ ถ้าตัวแรกโดนจำกัด/ล่ม ตัวถัดไปรับช่วง
    try {
      const r = await fetchT('https://' + host + '.finance.yahoo.com' + path, 5000, { 'User-Agent': 'Mozilla/5.0 NOARSignal', Accept: 'application/json' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      const res = d && d.chart && d.chart.result && d.chart.result[0];
      const q = res && res.indicators && res.indicators.quote && res.indicators.quote[0];
      if (!res || !q || !res.timestamp) throw new Error('no data');
      const out = [];
      for (let i = 0; i < res.timestamp.length; i++) {
        const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i];
        if (o == null || h == null || l == null || c == null) continue;   // ข้ามแท่งที่ไม่มีราคา (ฝั่งแอปจะเติมช่องว่างให้)
        const t = Math.floor(res.timestamp[i] / 300) * 300000, p = out[out.length - 1];
        if (p && p[0] === t) { p[2] = Math.max(p[2], h); p[3] = Math.min(p[3], l); p[4] = c; }   // Yahoo มักแถมจุดราคาล่าสุดที่ไม่ตรงขอบแท่ง
        else out.push([t, o, h, l, c]);
      }
      if (!out.length) throw new Error('empty');
      return out;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('yahoo');
}

// ---- แหล่งที่ 2 (ทอง/เงิน Spot): Stooq CSV M5 — เวลาใน CSV อาจเป็น UTC หรือเวลายุโรป จึงเทียบกับเวลาจริงเพื่อเลือกค่าชดเชยที่แท่งล่าสุดไม่ล้ำอนาคตและใกล้ปัจจุบันที่สุด ----
async function stooq(code) {
  const r = await fetchT('https://stooq.com/q/d/l/?s=' + code + '&i=5', 7000);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const text = await r.text(), lines = text.trim().split(/\r?\n/);
  if (!/^Date,Time,Open/i.test(lines[0] || '')) throw new Error('bad csv: ' + text.slice(0, 50).replace(/\s+/g, ' '));
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const f = lines[i].split(','); if (f.length < 6) continue;
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(f[0]), t = /^(\d{2}):(\d{2})/.exec(f[1]);
    const o = +f[2], h = +f[3], l = +f[4], c = +f[5];
    if (!d || !t || !(o > 0 && h > 0 && l > 0 && c > 0)) continue;
    rows.push([Date.UTC(+d[1], +d[2] - 1, +d[3], +t[1], +t[2]), o, h, l, c]);
  }
  if (rows.length < 200) throw new Error('too few rows ' + rows.length);
  const now = Date.now(), last = rows[rows.length - 1][0];
  let best = 0, bs = Infinity;
  for (const off of [0, 3600000, 7200000]) { const tt = last - off; if (tt <= now + 120000 && now - tt < bs) { bs = now - tt; best = off; } }
  const out = [];
  for (const k of rows) {
    const t = Math.floor((k[0] - best) / BAR) * BAR, p = out[out.length - 1];
    if (p && p[0] === t) { p[2] = Math.max(p[2], k[2]); p[3] = Math.min(p[3], k[3]); p[4] = k[4]; } else out.push([t, k[1], k[2], k[3], k[4]]);
  }
  return out;
}

// ---- ราคาสดทอง/เงิน Spot จาก Swissquote (ใช้ปรับแท่งล่าสุดให้เป็นเรียลไทม์) ----
async function liveMid(sq) {
  const r = await fetchT('https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/' + sq, 3500);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const a = await r.json(); let best = null;
  for (const it of Array.isArray(a) ? a : []) for (const p of it.spreadProfilePrices || []) {
    if (p && p.bid > 0 && p.ask >= p.bid && (!best || p.ask - p.bid < best.ask - best.bid)) best = p;
  }
  if (!best) throw new Error('no quote');
  return (best.bid + best.ask) / 2;
}
function mergeLive(out, px) {
  const slot = Math.floor(Date.now() / BAR) * BAR, last = out[out.length - 1];
  if (!last || Math.abs(px / last[4] - 1) > 0.05 || last[0] > slot) return false;      // ราคาผิดปกติ/เวลาล้ำ → ไม่รวม
  if (last[0] === slot) { last[2] = Math.max(last[2], px); last[3] = Math.min(last[3], px); last[4] = px; return true; }
  if (slot - last[0] > 3 * BAR) return false;                                         // ประวัติค้างเกิน 15 นาที ไม่ปะแท่งข้ามช่องว่างใหญ่
  out.push([slot, last[4], Math.max(last[4], px), Math.min(last[4], px), px]); return true;
}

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
  const M = METAL[s];
  let out = null, src = 'yahoo', errs = [];
  try { out = await yahoo(s, hist); } catch (e) { errs.push('yahoo: ' + (e && e.message || e)); }
  if (!out && M) { try { out = await stooq(M.st); src = 'stooq'; } catch (e) { errs.push('stooq: ' + (e && e.message || e)); } }
  let live = false;
  if (out && M) { try { live = mergeLive(out, await liveMid(M.sq)); } catch (e) { errs.push('live: ' + (e && e.message || e)); } }

  if (out) {
    const body = JSON.stringify({ ok: true, serverTime: Date.now(), src, live, candles: out.slice(hist ? -17000 : -2500) });
    const p1 = cache.put(cacheKey, new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3' } }));
    const p2 = cache.put(staleKey, new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=180' } }));
    const pp = Promise.all([p1, p2]);
    if (waitUntil) waitUntil(pp); else await pp;
    return json(JSON.parse(body));
  }
  // ถอยไปใช้ข้อมูลล่าสุดที่เก็บไว้ (ไม่เกิน 3 นาที) ไม่ให้สัญญาณขาดหาย
  const st = await cache.match(staleKey);
  if (st) { try { const o = JSON.parse(await st.text()); o.stale = true; return json(o); } catch (e) {} }
  return json({ ok: false, error: errs.join(' | ').slice(0, 300) }, 502);
}
