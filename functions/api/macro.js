// GET /api/macro — ความน่าจะเป็นจากตลาดคาดการณ์ (Polymarket) + หัวข้อข่าวเศรษฐกิจ/การเมือง/คริปโต
// แคชใน KV 10 นาที · ต้องล็อกอินก่อน · ถ้าแหล่งใดล่ม จะคืนข้อมูลเก่าที่แคชไว้
const json = (o, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const PM = 'https://gamma-api.polymarket.com/events?closed=false&active=true&order=volume24hr&ascending=false&limit=12&tag_slug=';
const PM_TAGS = [
  ['economy', 'econ'], ['fed', 'econ'], ['politics', 'pol'], ['geopolitics', 'pol'], ['crypto', 'crypto'],
];
const FEEDS = [
  ['https://www.fxstreet.com/rss/news', 'FXStreet', 'econ'],
  ['https://feeds.bbci.co.uk/news/business/rss.xml', 'BBC Business', 'econ'],
  ['https://feeds.bbci.co.uk/news/world/rss.xml', 'BBC World', 'pol'],
  ['https://cointelegraph.com/rss', 'Cointelegraph', 'crypto'],
  ['https://www.coindesk.com/arc/outboundfeeds/rss/', 'CoinDesk', 'crypto'],
];

async function pull(url, type) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 7000);
  try {
    const r = await fetch(url, { signal: ac.signal, headers: { 'User-Agent': 'Mozilla/5.0 NOARSignal', Accept: type === 'json' ? 'application/json' : 'application/rss+xml,text/xml,*/*' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return type === 'json' ? await r.json() : await r.text();
  } finally { clearTimeout(t); }
}

const arr = (v) => { if (Array.isArray(v)) return v; try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

// แปลง event ของ Polymarket → {title, cat, vol, end, url, out:[{name,p}]}
function pmEvent(e, cat) {
  const ms = Array.isArray(e.markets) ? e.markets.filter((m) => m && m.active !== false && m.closed !== true) : [];
  if (!ms.length) return null;
  let out = [];
  if (ms.length === 1) {
    const m = ms[0], o = arr(m.outcomes), p = arr(m.outcomePrices).map(num);
    out = o.map((name, i) => ({ name: String(name).slice(0, 40), p: p[i] || 0 }));
  } else {
    // ตลาดหลายตัวเลือก: แต่ละ market คือหนึ่งตัวเลือก ใช้ราคาของ "Yes"
    out = ms.map((m) => {
      const o = arr(m.outcomes), p = arr(m.outcomePrices).map(num), yi = Math.max(0, o.findIndex((x) => /^yes$/i.test(x)));
      return { name: String(m.groupItemTitle || m.question || '').slice(0, 48), p: p[yi] || 0 };
    });
  }
  out = out.filter((x) => x.name && x.p > 0.004).sort((a, b) => b.p - a.p).slice(0, 4);
  if (!out.length) return null;
  return {
    id: String(e.id || e.slug || ''), title: String(e.title || ms[0].question || '').slice(0, 110), cat,
    vol: num(e.volume24hr) || num(e.volume), end: e.endDate || null,
    url: e.slug ? 'https://polymarket.com/event/' + e.slug : null, out,
  };
}

const unx = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).trim();
function rss(xml, src, cat) {
  const out = [];
  const items = xml.match(/<item[\s>][\s\S]*?<\/item>/g) || [];
  for (const it of items.slice(0, 15)) {
    const g = (tag) => { const m = new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)<\\/' + tag + '>').exec(it); return m ? unx(m[1]) : ''; };
    const title = g('title'), link = g('link'), t = Date.parse(g('pubDate')) || Date.now();
    if (title && /^https?:\/\//.test(link)) out.push({ title: title.slice(0, 160), url: link, src, cat, t });
  }
  return out;
}

// ติดป้ายหัวข้อ + ประเมินผลกระทบต่อตลาดแบบคร่าวๆ จากคีย์เวิร์ด
const TAGS = [
  [/\b(fed|fomc|powell|rate cut|rate hike|interest rate|central bank|ecb|boj|boe)\b/i, 'ดอกเบี้ย', 3],
  [/\b(inflation|cpi|pce|ppi|prices)\b/i, 'เงินเฟ้อ', 3],
  [/\b(jobs|payrolls|nfp|unemployment|labor)\b/i, 'ตลาดแรงงาน', 3],
  [/\b(tariff|trade war|sanction|export control)/i, 'การค้า/ภาษี', 3],
  [/\b(war|missile|attack|strike|military|ceasefire|invasion|conflict)\b/i, 'ภูมิรัฐศาสตร์', 3],
  [/\b(election|president|congress|senate|parliament|minister|government|shutdown|vote)\b/i, 'การเมือง', 2],
  [/\b(gdp|recession|growth|economy|pmi)\b/i, 'เศรษฐกิจ', 2],
  [/\b(oil|opec|crude|gold|silver)\b/i, 'สินค้าโภคภัณฑ์', 2],
  [/\b(bitcoin|btc|ethereum|eth|crypto|etf|stablecoin|sec)\b/i, 'คริปโต', 2],
  [/\b(dollar|usd|yen|euro|forex|currency)\b/i, 'ค่าเงิน', 2],
];
function tag(x) {
  let lab = '', imp = 1;
  for (const [re, l, w] of TAGS) if (re.test(x.title)) { if (!lab) lab = l; imp = Math.max(imp, w); }
  return { ...x, tag: lab || (x.cat === 'crypto' ? 'คริปโต' : x.cat === 'pol' ? 'การเมือง' : 'เศรษฐกิจ'), imp };
}

export async function onRequestGet({ request, env }) {
  const sid = /(?:^|;\s*)noar_session=([\w-]+)/.exec(request.headers.get('Cookie') || '')?.[1];
  if (!sid || !env.KEYS || !(await env.KEYS.get('sess:' + sid))) return json({ error: 'unauthorized' }, 401);

  let cached = null;
  try { cached = JSON.parse((await env.KEYS.get('macro:v1')) || 'null'); } catch {}
  if (cached && Date.now() - cached.at < 10 * 60000) return json({ ok: true, ...cached });

  const [pms, feeds] = await Promise.all([
    Promise.all(PM_TAGS.map(([t, c]) => pull(PM + t, 'json').then((d) => (Array.isArray(d) ? d : []).map((e) => pmEvent(e, c))).catch(() => []))),
    Promise.all(FEEDS.map(([u, s, c]) => pull(u, 'text').then((x) => rss(x, s, c)).catch(() => []))),
  ]);
  const seen = new Set(), markets = [];
  for (const e of pms.flat()) if (e && !seen.has(e.id)) { seen.add(e.id); markets.push(e); }
  markets.sort((a, b) => b.vol - a.vol);
  const hs = new Set(), headlines = [];
  for (const h of feeds.flat().sort((a, b) => b.t - a.t)) {
    const k = h.title.toLowerCase().slice(0, 60);
    if (!hs.has(k)) { hs.add(k); headlines.push(tag(h)); }
  }
  if (!markets.length && !headlines.length) return json({ ok: !!cached, ...(cached || { markets: [], headlines: [] }), stale: true });

  const data = { at: Date.now(), markets: markets.slice(0, 24), headlines: headlines.slice(0, 40) };
  if (!markets.length && cached) data.markets = cached.markets;
  if (!headlines.length && cached) data.headlines = cached.headlines;
  try { await env.KEYS.put('macro:v1', JSON.stringify(data), { expirationTtl: 3 * 86400 }); } catch {}
  return json({ ok: true, ...data });
}
