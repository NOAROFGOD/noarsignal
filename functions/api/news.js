// GET /api/news — ปฏิทินข่าวเศรษฐกิจสกุลเงินหลัก (ผลกระทบสูง/กลาง) ของสัปดาห์นี้และสัปดาห์หน้า
// ดึงจาก Forex Factory (JSON สาธารณะ) แล้วแคชใน KV 20 นาที — ต้องล็อกอินก่อนถึงเรียกได้
const SRC = [
  'https://nfs.faireconomy.media/ff_calendar_thisweek.json',
  'https://nfs.faireconomy.media/ff_calendar_nextweek.json',
];
const CUR = new Set(['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'NZD']);
const json = (o, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

async function pull(url) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 8000);
  try {
    const r = await fetch(url, { signal: ac.signal, headers: { 'User-Agent': 'Mozilla/5.0 NOARSignal' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

export async function onRequestGet({ request, env }) {
  const sid = /(?:^|;\s*)noar_session=([\w-]+)/.exec(request.headers.get('Cookie') || '')?.[1];
  if (!sid || !env.KEYS || !(await env.KEYS.get('sess:' + sid))) return json({ error: 'unauthorized' }, 401);

  let cached = null;
  try { cached = JSON.parse((await env.KEYS.get('news:cache2')) || 'null'); } catch {}
  if (cached && Date.now() - cached.at < 20 * 60000) return json({ ok: true, events: cached.events });

  const rows = [];
  let got = 0;
  for (const u of SRC) {
    try { const d = await pull(u); if (Array.isArray(d)) { rows.push(...d); got++; } } catch {}
  }
  if (!got) return json({ ok: !!cached, events: cached ? cached.events : [], stale: true });

  const events = rows
    .filter((e) => e && CUR.has(e.country) && (e.impact === 'High' || e.impact === 'Medium'))
    .map((e) => ({
      t: Date.parse(e.date), cur: e.country, title: String(e.title || '').slice(0, 80),
      impact: e.impact === 'High' ? 'high' : 'med',
      forecast: String(e.forecast || ''), previous: String(e.previous || ''),
    }))
    .filter((e) => Number.isFinite(e.t))
    .sort((a, b) => a.t - b.t);
  try { await env.KEYS.put('news:cache2', JSON.stringify({ at: Date.now(), events }), { expirationTtl: 7 * 86400 }); } catch {}
  return json({ ok: true, events });
}
