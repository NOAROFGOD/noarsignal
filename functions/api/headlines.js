// GET /api/headlines — พาดหัวข่าวหุ้น/ตลาดการเงิน/คริปโต จาก RSS สาธารณะ (แคชใน KV 10 นาที) — ต้องล็อกอินก่อน
const FEEDS = [
  ['Yahoo Finance', 'https://feeds.finance.yahoo.com/rss/2.0/headline?s=%5EGSPC,NVDA,AAPL,TSLA,MSFT&region=US&lang=en-US'],
  ['CNBC Markets', 'https://www.cnbc.com/id/20910258/device/rss/rss.html'],
  ['Cointelegraph', 'https://cointelegraph.com/rss'],
];
const json = (o, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const dec = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/\s+/g, ' ').trim();
const tag = (x, n) => { const m = new RegExp('<' + n + '[^>]*>([\\s\\S]*?)</' + n + '>', 'i').exec(x); return m ? dec(m[1]) : ''; };
const img = (x) => { const m = /<(?:media:content|media:thumbnail|enclosure)[^>]*?url=["'](https:[^"']+)["']/i.exec(x); return m ? m[1] : ''; };

async function pull([src, url]) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 6000);
  try {
    const r = await fetch(url, { signal: ac.signal, headers: { 'User-Agent': 'Mozilla/5.0 NOARSignal' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const xml = await r.text(), out = [];
    for (const it of xml.match(/<item[\s>][\s\S]*?<\/item>/g) || []) {
      const title = tag(it, 'title').slice(0, 140), link = tag(it, 'link'), t0 = Date.parse(tag(it, 'pubDate'));
      if (!title || !/^https:\/\//.test(link)) continue;
      out.push({ src, title, link, t: Number.isFinite(t0) ? t0 : 0, img: img(it) });
    }
    return out.slice(0, 4);
  } finally { clearTimeout(t); }
}

export async function onRequestGet({ request, env }) {
  const sid = /(?:^|;\s*)noar_session=([\w-]+)/.exec(request.headers.get('Cookie') || '')?.[1];
  if (!sid || !env.KEYS || !(await env.KEYS.get('sess:' + sid))) return json({ error: 'unauthorized' }, 401);
  let cached = null;
  try { cached = JSON.parse((await env.KEYS.get('hl:cache1')) || 'null'); } catch {}
  if (cached && Date.now() - cached.at < 10 * 60000) return json({ ok: true, items: cached.items });
  const got = await Promise.allSettled(FEEDS.map(pull));
  const lists = got.filter((g) => g.status === 'fulfilled').map((g) => g.value);
  const items = [];                                   // สลับแหล่งข่าวทีละอัน ให้หลากหลาย
  for (let i = 0; i < 4; i++) lists.forEach((l) => { if (l[i]) items.push(l[i]); });
  if (!items.length) return json({ ok: !!cached, items: cached ? cached.items : [], stale: true });
  try { await env.KEYS.put('hl:cache1', JSON.stringify({ at: Date.now(), items }), { expirationTtl: 86400 }); } catch {}
  return json({ ok: true, items });
}
