// GET /api/candles?s=EURUSD=X — แท่ง M5 ของฟอเร็กซ์/โลหะ (ผ่าน Yahoo Finance)
// ทองคำ/เงิน Spot (XAUUSD/XAGUSD): v46 ยิงทุกแหล่งพร้อมกัน (Yahoo spot ทั้งชื่อ XAUUSD=X / XAU=X → Stooq → PAXG ของ Binance สำหรับทอง) เลือกอันดับแรกที่ใช้ได้ แล้วปรับแท่งล่าสุดด้วยราคาสดจาก Swissquote
// ไม่ใช้ราคาฟิวเจอร์ส (GC=F / SI=F) และตัดแท่งที่เวลาล้ำอนาคตทิ้งทุกแหล่ง
// คริปโตดึงตรงจาก Binance ในเบราว์เซอร์ ไม่ผ่านที่นี่ · ต้องล็อกอิน · แคชที่ edge 4 วินาที (ทุกคนใช้ร่วมกัน)
const ALLOW = new Set([
  'EURUSD=X', 'GBPUSD=X', 'USDJPY=X', 'AUDUSD=X', 'USDCAD=X', 'USDCHF=X', 'NZDUSD=X', 'EURJPY=X', 'GBPJPY=X', 'AUDJPY=X', 'EURGBP=X',
  'EURCHF=X', 'EURAUD=X', 'EURCAD=X', 'EURNZD=X', 'GBPAUD=X', 'GBPCAD=X', 'GBPCHF=X', 'GBPNZD=X', 'AUDCAD=X', 'AUDCHF=X', 'AUDNZD=X', 'CADJPY=X', 'CHFJPY=X', 'NZDJPY=X', 'CADCHF=X', 'NZDCAD=X', 'NZDCHF=X',
  'XAUUSD=X', 'XAGUSD=X',   // ทองคำ/เงิน Spot (ไม่ใช่ฟิวเจอร์ส GC=F / SI=F)
]);
const METAL = {
  'XAUUSD=X': { sq: 'XAU/USD', st: 'xauusd', td: 'XAU/USD', yh: ['XAUUSD=X', 'XAU=X'], bn: 'PAXGUSDT' },   // PAXG = ทองคำจริงในรูปโทเคน (ไม่ใช่ฟิวเจอร์ส)
  'XAGUSD=X': { sq: 'XAG/USD', st: 'xagusd', td: 'XAG/USD', yh: ['XAGUSD=X', 'XAG=X'] },
};
const UA = { 'User-Agent': 'Mozilla/5.0 NOARSignal', Accept: '*/*' };
const BAR = 300000;
const json = (o, s = 200, extra = {}) =>
  new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });

async function fetchT(url, ms, headers) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
  try { return await fetch(url, { signal: ac.signal, headers: headers || UA }); } finally { clearTimeout(t); }
}

// ---- แหล่งที่ 1: Yahoo Finance (ลองทุกโฮสต์ × ทุกชื่อสัญลักษณ์พร้อมกัน เอาอันแรกที่ตอบ) ----
async function yahooOne(host, sym, hist) {
  const path = '/v8/finance/chart/' + encodeURIComponent(sym) + '?interval=5m&range=' + (hist ? '60d' : '10d') + '&includePrePost=false';
  const r = await fetchT('https://' + host + '.finance.yahoo.com' + path, 4500, { 'User-Agent': 'Mozilla/5.0 NOARSignal', Accept: 'application/json' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const d = await r.json();
  const res = d && d.chart && d.chart.result && d.chart.result[0];
  const q = res && res.indicators && res.indicators.quote && res.indicators.quote[0];
  if (!res || !q || !res.timestamp) throw new Error('no data');
  if (res.meta && /FUTURE/i.test(res.meta.instrumentType || '')) throw new Error('futures rejected');   // ไม่เอาราคาฟิวเจอร์ส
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
}
async function yahoo(syms, hist) {
  const jobs = [];
  for (const sym of syms) for (const host of ['query1', 'query2']) jobs.push(yahooOne(host, sym, hist));
  try { return await Promise.any(jobs); }
  catch (e) { throw new Error((e && e.errors && e.errors[0] && e.errors[0].message) || (e && e.message) || 'yahoo'); }
}

// ---- แหล่งที่ 2 (ทอง/เงิน Spot): Stooq CSV M5 — เวลาใน CSV อาจเป็น UTC หรือเวลายุโรป จึงเทียบกับเวลาจริงเพื่อเลือกค่าชดเชยที่แท่งล่าสุดไม่ล้ำอนาคตและใกล้ปัจจุบันที่สุด ----
async function stooq(code) {
  const r = await fetchT('https://stooq.com/q/d/l/?s=' + code + '&i=5', 5000);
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

// ---- แหล่งเสริม (ต้องตั้ง Secret ชื่อ TWELVE_KEY ใน Cloudflare — คีย์ฟรีจาก twelvedata.com): ทอง/เงิน Spot M5 ที่เซิร์ฟเวอร์เข้าถึงได้แน่นอน ----
async function twelve(sym, key, hist, cache) {
  const ck = new Request('https://noar.internal/td/' + encodeURIComponent(sym) + (hist ? '/h' : ''));
  const hit = await cache.match(ck);
  if (hit) return await hit.json();
  const r = await fetchT('https://api.twelvedata.com/time_series?symbol=' + encodeURIComponent(sym) + '&interval=5min&outputsize=' + (hist ? 5000 : 1500) + '&timezone=UTC&order=ASC&apikey=' + encodeURIComponent(key), 6000);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const d = await r.json();
  if (!d || d.status === 'error' || !Array.isArray(d.values)) throw new Error('td: ' + String(d && d.message || 'bad json').slice(0, 80));
  const out = [];
  for (const v of d.values) {
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(v.datetime || ''); const o = +v.open, h = +v.high, l = +v.low, c = +v.close;
    if (m && o > 0 && h > 0 && l > 0 && c > 0) out.push([Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]), o, h, l, c]);
  }
  if (out.length < 200) throw new Error('td: too few rows ' + out.length);
  await cache.put(ck, new Response(JSON.stringify(out), { headers: { 'Cache-Control': 'public, max-age=240' } }));   // ประหยัดโควต้าฟรี (800 ครั้ง/วัน)
  return out;
}

// ---- แหล่งที่ 3 (ทองเท่านั้น): PAXG/USDT M5 จาก Binance — ทองคำจริงเป็นโทเคน ราคาใกล้ Spot มาก (ปรับระดับให้ตรง Spot ด้วยราคาสดภายหลัง) ----
async function paxg(sym, hist) {
  const pages = hist ? 3 : 2;   // 1000 แท่ง/หน้า
  let all = [], end = '', lastErr = null;
  for (let i = 0; i < pages; i++) {
    let rows = null;
    for (const host of ['https://data-api.binance.vision', 'https://api.binance.com', 'https://api1.binance.com']) {
      try {
        const r = await fetchT(host + '/api/v3/klines?symbol=' + sym + '&interval=5m&limit=1000' + end, 4000);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        rows = await r.json(); if (!Array.isArray(rows)) throw new Error('bad json'); break;
      } catch (e) { lastErr = e; }
    }
    if (!rows || !rows.length) break;
    all = rows.map((k) => [+k[0], +k[1], +k[2], +k[3], +k[4]]).concat(all);
    end = '&endTime=' + (rows[0][0] - 1);
    if (rows.length < 1000) break;
  }
  if (all.length < 200) throw new Error('paxg: ' + (lastErr && lastErr.message || 'too few rows ' + all.length));
  return all;
}
// ปรับระดับราคาทั้งชุดให้ตรงกับ Spot สด (ส่วนต่างของ PAXG ปกติไม่เกินไม่กี่เปอร์เซ็นต์ของ 1%)
function levelTo(out, px) {
  const k = px / out[out.length - 1][4];
  if (!(k > 0.97 && k < 1.03)) return false;
  for (const c of out) for (let i = 1; i < 5; i++) c[i] *= k;
  return true;
}
// ตัดแท่งที่เวลาล้ำอนาคต (เวลาแท่ง > ช่องเวลา M5 ปัจจุบัน) ทิ้ง — ไม่ให้มีราคาที่ยังไม่เกิดขึ้น
function dropFuture(out) {
  const slot = Math.floor(Date.now() / BAR) * BAR;
  return out.filter((k) => k[0] <= slot);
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

  if (METAL[s] && new URL(request.url).searchParams.get('live') === '1') {   // ราคาสด Spot อย่างเดียว (แอปใช้ปรับระดับราคาสำรองจาก PAXG)
    try { return json({ ok: true, mid: await liveMid(METAL[s].sq), serverTime: Date.now() }); } catch (e) { return json({ ok: false, error: 'live: ' + (e && e.message || e) }, 502); }
  }
  const hist = new URL(request.url).searchParams.get('h') === '1';   // ประวัติ 5 วันสำหรับ optimizer
  const cacheKey = new Request('https://noar.internal/candles/' + encodeURIComponent(s) + (hist ? '/h' : ''));
  const cache = caches.default;
  const hit = await cache.match(cacheKey);
  if (hit) return new Response(hit.body, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

  const staleKey = new Request('https://noar.internal/candles-stale/' + encodeURIComponent(s) + (hist ? '/h' : ''));
  const M = METAL[s];
  let out = null, src = 'yahoo', live = false;
  const errs = [], note = (n) => (e) => { errs.push(n + ': ' + (e && e.message || e)); return null; };
  if (!M) {
    out = await yahoo([s], hist).catch(note('yahoo'));
  } else {
    // ทอง/เงิน: ยิงทุกแหล่ง + ราคาสดพร้อมกัน (เวลารวมไม่เกิน ~5 วินาที ไม่ต่อคิวจนเกินเวลารอของแอป)
    const [y, tw, st, bx, lv] = await Promise.all([
      yahoo(M.yh, hist).catch(note('yahoo')),
      env.TWELVE_KEY ? twelve(M.td, env.TWELVE_KEY, hist, cache).catch(note('twelve')) : null,
      stooq(M.st).catch(note('stooq')),
      M.bn ? paxg(M.bn, hist).catch(note('paxg')) : null,
      liveMid(M.sq).catch(note('live')),
    ]);
    if (y) { out = y; src = 'yahoo'; }
    else if (tw) { out = tw; src = 'twelve'; }
    else if (st) { out = st; src = 'stooq'; }
    else if (bx) { out = bx; src = 'paxg'; if (lv && !levelTo(out, lv)) { errs.push('paxg: level mismatch'); out = null; } }
    if (out) { out = dropFuture(out); if (!out.length) out = null; }
    if (out && lv) live = mergeLive(out, lv);
  }
  if (out && !M) out = dropFuture(out);

  if (out) {
    const body = JSON.stringify({ ok: true, serverTime: Date.now(), src, live, candles: out.slice(hist ? -17000 : -2500) });
    const p1 = cache.put(cacheKey, new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3' } }));
    const p2 = cache.put(staleKey, new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=900' } }));
    const pp = Promise.all([p1, p2]);
    if (waitUntil) waitUntil(pp); else await pp;
    return json(JSON.parse(body));
  }
  // ถอยไปใช้ข้อมูลล่าสุดที่เก็บไว้ (ไม่เกิน 15 นาที) ไม่ให้สัญญาณขาดหาย — ทอง/เงิน ต่อด้วยราคาสด Spot (ไม่สร้างราคาเอง)
  const st = await cache.match(staleKey);
  if (st) {
    try {
      const o = JSON.parse(await st.text()); o.stale = true;
      if (M && o.candles && o.candles.length) { try { o.live = mergeLive(o.candles, await liveMid(M.sq)); } catch (e) {} }
      if (o.candles) o.candles = dropFuture(o.candles);
      o.serverTime = Date.now();
      return json(o);
    } catch (e) {}
  }
  return json({ ok: false, error: errs.join(' | ').slice(0, 300) }, 502);
}
