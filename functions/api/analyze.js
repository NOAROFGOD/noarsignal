// GET /api/analyze?q=AAPL  (หรือ ?s=BTC-USD เมื่อรู้สัญลักษณ์ Yahoo แน่นอน) — รวบรวมข้อมูลให้หน้า "วิเคราะห์ (Tradeify)"
// แท่งรายวัน ~1 ปี + ข่าวพาดหัว + งบ/มูลค่า (ถ้ามี) + VIX + ดัชนีอ้างอิง + Fear&Greed คริปโต · ต้องล็อกอิน · แคชที่ edge 5 นาที
// ทุกส่วนเสริม (ข่าว/งบ/VIX/ดัชนี/F&G) ล้มได้โดยไม่ทำให้ทั้งคำขอล้ม — ส่วนที่ขาดจะเป็น null แล้วฝั่งแอปบอกผู้ใช้
const UA = 'Mozilla/5.0 NOARSignal';
const SYM_RE = /^[A-Za-z0-9.^=\-]{1,20}$/;
const OK_TYPES = new Set(['EQUITY', 'ETF', 'CRYPTOCURRENCY', 'CURRENCY', 'INDEX', 'FUTURE', 'MUTUALFUND']);
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

async function getJSON(url, headers, ms) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms || 5000);
  try {
    const r = await fetch(url, { signal: ac.signal, headers: Object.assign({ 'User-Agent': UA, Accept: 'application/json' }, headers || {}) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}
async function yf(path, headers) {   // ลองหลายโฮสต์ของ Yahoo
  let err = null;
  for (const h of ['query1', 'query2']) { try { return await getJSON('https://' + h + '.finance.yahoo.com' + path, headers); } catch (e) { err = e; } }
  throw err;
}
async function chart(sym, range) {
  const d = await yf('/v8/finance/chart/' + encodeURIComponent(sym) + '?interval=1d&range=' + range + '&includePrePost=false');
  const r = d && d.chart && d.chart.result && d.chart.result[0], q = r && r.indicators && r.indicators.quote && r.indicators.quote[0];
  if (!r || !q || !r.timestamp) throw new Error('no data');
  const rows = [];
  for (let i = 0; i < r.timestamp.length; i++) {
    const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i];
    if (o == null || h == null || l == null || c == null) continue;
    rows.push([r.timestamp[i] * 1000, o, h, l, c, q.volume && q.volume[i] || 0]);
  }
  if (!rows.length) throw new Error('empty');
  return { meta: r.meta || {}, rows };
}
async function search(q, quotes, news) {
  const d = await yf('/v1/finance/search?q=' + encodeURIComponent(q) + '&quotesCount=' + quotes + '&newsCount=' + news + '&lang=en-US');
  return { quotes: Array.isArray(d.quotes) ? d.quotes : [], news: Array.isArray(d.news) ? d.news : [] };
}
// งบ/มูลค่า: quoteSummary ของ Yahoo ต้องมี cookie + crumb (เก็บไว้ในแคช edge ~50 นาที) — พังได้ ถ้าพังคืน null
async function crumb(cache) {
  const key = new Request('https://noar.internal/yf-crumb');
  const hit = await cache.match(key);
  if (hit) return hit.json();
  const r0 = await fetch('https://fc.yahoo.com', { headers: { 'User-Agent': UA }, redirect: 'manual' });
  const sc = r0.headers.get('set-cookie') || '';
  const cookie = (sc.match(/A3=[^;]+/) || sc.match(/A1=[^;]+/) || [])[0];
  if (!cookie) throw new Error('no cookie');
  const r1 = await fetch('https://query1.finance.yahoo.com/v1/test/getcrumb', { headers: { 'User-Agent': UA, Cookie: cookie } });
  const c = (await r1.text()).trim();
  if (!r1.ok || !c || c.length > 40 || /[<\s]/.test(c)) throw new Error('no crumb');
  const o = { cookie, crumb: c };
  await cache.put(key, new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3000' } }));
  return o;
}
async function fundamentals(sym, cache) {
  const k = await crumb(cache);
  const d = await yf('/v10/finance/quoteSummary/' + encodeURIComponent(sym) + '?modules=summaryDetail,defaultKeyStatistics,financialData,calendarEvents&crumb=' + encodeURIComponent(k.crumb), { Cookie: k.cookie });
  const r = d && d.quoteSummary && d.quoteSummary.result && d.quoteSummary.result[0];
  if (!r) return null;
  const v = (o) => (o && typeof o.raw === 'number' ? o.raw : null);
  const sd = r.summaryDetail || {}, fd = r.financialData || {}, ce = r.calendarEvents && r.calendarEvents.earnings;
  const out = {
    pe: v(sd.trailingPE), fpe: v(sd.forwardPE), revGrowth: v(fd.revenueGrowth), earnGrowth: v(fd.earningsGrowth), margin: v(fd.profitMargins),
    roe: v(fd.returnOnEquity), debtEq: v(fd.debtToEquity), target: v(fd.targetMeanPrice), nAnalyst: v(fd.numberOfAnalystOpinions), recMean: v(fd.recommendationMean),
    beta: v(sd.beta), divYield: v(sd.dividendYield), mcap: v(sd.marketCap),
    earningsAt: ce && ce.earningsDate && ce.earningsDate[0] ? ce.earningsDate[0].raw * 1000 : null,
  };
  return Object.values(out).some((x) => x != null) ? out : null;
}

async function handle({ request, env, waitUntil }) {
  const sid = /(?:^|;\s*)noar_session=([\w-]+)/.exec(request.headers.get('Cookie') || '')?.[1];
  if (!sid || !env.KEYS || !(await env.KEYS.get('sess:' + sid, { cacheTtl: 60 }))) return json({ error: 'unauthorized' }, 401);

  const sp = new URL(request.url).searchParams;
  const q = (sp.get('q') || '').trim().slice(0, 40);
  let s = (sp.get('s') || '').trim();
  if (!q && !s) return json({ ok: false, error: 'ใส่ชื่อหรือสัญลักษณ์ที่ต้องการวิเคราะห์' }, 400);
  if (s && !SYM_RE.test(s)) return json({ ok: false, error: 'สัญลักษณ์ไม่ถูกต้อง' }, 400);

  const cache = caches.default;
  const ck = new Request('https://noar.internal/analyze/' + encodeURIComponent((s || q).toLowerCase()));
  const hit = await cache.match(ck);
  if (hit) return new Response(hit.body, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

  // 1) หาสัญลักษณ์จากสิ่งที่พิมพ์ (ชื่อบริษัทก็ได้) + เก็บตัวเลือกใกล้เคียงไว้ให้กดเปลี่ยน
  let alts = [];
  if (!s) {
    try {
      const r = await search(q, 6, 0);
      alts = r.quotes.filter((x) => x && x.symbol && OK_TYPES.has(x.quoteType) && SYM_RE.test(x.symbol))
        .map((x) => ({ symbol: x.symbol, name: String(x.longname || x.shortname || x.symbol).slice(0, 60), type: x.quoteType, exch: String(x.exchDisp || x.exchange || '').slice(0, 20) }));
      const exact = alts.find((x) => x.symbol.toUpperCase() === q.toUpperCase());
      s = (exact || alts[0] || {}).symbol || '';
    } catch (e) { /* ค้นหาไม่ได้ → ลองใช้ที่พิมพ์เป็นสัญลักษณ์ตรงๆ */ }
    if (!s && SYM_RE.test(q)) s = q.toUpperCase();
    if (!s) return json({ ok: false, error: 'ไม่พบ "' + q + '" — ลองพิมพ์สัญลักษณ์ภาษาอังกฤษ เช่น AAPL, NVDA, PTT.BK, BTC' }, 404);
  }

  // 2) ดึงทุกอย่างพร้อมกัน — ราคาเป็นส่วนเดียวที่ถ้าล้มจะล้มทั้งคำขอ
  const isCryptoGuess = /-(USD|USDT|EUR|BTC)$/i.test(s), skipFund = isCryptoGuess || /=X$|=F$|^\^/.test(s);
  const benchSym = isCryptoGuess ? (/^BTC-/i.test(s) ? null : 'BTC-USD') : /=X$|=F$/.test(s) ? null : /\.BK$/i.test(s) ? '^SET.BK' : /^\^/.test(s) ? null : '^GSPC';
  const benchName = benchSym === 'BTC-USD' ? 'Bitcoin' : benchSym === '^SET.BK' ? 'ดัชนี SET' : 'S&P 500';
  const [pc, nw, fu, vx, bn, fg] = await Promise.allSettled([
    chart(s, '1y'),
    search(s, 0, 8),
    skipFund ? Promise.resolve(null) : fundamentals(s, cache),
    isCryptoGuess ? Promise.resolve(null) : chart('^VIX', '3mo'),
    benchSym ? chart(benchSym, '6mo') : Promise.resolve(null),
    isCryptoGuess ? getJSON('https://api.alternative.me/fng/?limit=1', null, 4000) : Promise.resolve(null),
  ]);
  if (pc.status !== 'fulfilled') return json({ ok: false, error: 'ไม่พบข้อมูลราคาของ "' + s + '" (สัญลักษณ์อาจผิด หรือ Yahoo ตอบไม่ได้ชั่วคราว)' }, 404);

  const { meta, rows } = pc.value;
  const vixRows = vx.status === 'fulfilled' && vx.value ? vx.value.rows : null;
  const fgd = fg.status === 'fulfilled' && fg.value && fg.value.data && fg.value.data[0];
  const out = {
    ok: true, serverTime: Date.now(), sym: s, name: String(meta.longName || meta.shortName || s).slice(0, 80), type: meta.instrumentType || (isCryptoGuess ? 'CRYPTOCURRENCY' : ''),
    currency: meta.currency || '', exchange: meta.fullExchangeName || meta.exchangeName || '',
    price: typeof meta.regularMarketPrice === 'number' ? meta.regularMarketPrice : null, hi52: meta.fiftyTwoWeekHigh ?? null, lo52: meta.fiftyTwoWeekLow ?? null,
    candles: rows.slice(-260),
    news: nw.status === 'fulfilled' ? nw.value.news.slice(0, 8).map((n) => ({ title: String(n.title || '').slice(0, 160), pub: String(n.publisher || '').slice(0, 40), link: /^https?:\/\//.test(n.link || '') ? n.link : '', t: (n.providerPublishTime || 0) * 1000 })).filter((n) => n.title) : null,
    fund: fu.status === 'fulfilled' ? fu.value : null,
    vix: vixRows && vixRows.length ? { last: vixRows[vixRows.length - 1][4], ma20: vixRows.slice(-20).reduce((a, r) => a + r[4], 0) / Math.min(20, vixRows.length) } : null,
    bench: bn.status === 'fulfilled' && bn.value ? { sym: benchSym, name: benchName, closes: bn.value.rows.map((r) => r[4]) } : null,
    fng: fgd ? { value: Number(fgd.value), label: String(fgd.value_classification || '') } : null,
    alts: alts.filter((x) => x.symbol !== s).slice(0, 5),
  };
  const body = JSON.stringify(out);
  const p = cache.put(ck, new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' } }));
  if (waitUntil) waitUntil(p); else await p;
  return json(out);
}

export async function onRequestGet(ctx) {
  try { return await handle(ctx); }
  catch (e) { return json({ ok: false, error: 'เซิร์ฟเวอร์วิเคราะห์ผิดพลาด: ' + String((e && e.message) || e).slice(0, 120) }, 500); }
}
