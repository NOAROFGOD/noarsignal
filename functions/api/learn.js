// GET /api/learn?kind=fx|crypto — สรุปผลจริงใน D1 แล้วคืนเงื่อนไขที่ "แพ้ชัดเจน" (ต้องมี ≥30 ไม้ และค่าเฉลี่ย + 2SE < 0)
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const MIN_N = 30;
export async function onRequestGet({ request, env }) {
  const sid = /(?:^|;\s*)noar_session=([\w-]+)/.exec(request.headers.get('Cookie') || '')?.[1];
  if (!sid || !env.KEYS || !(await env.KEYS.get('sess:' + sid, { cacheTtl: 60 }))) return json({ error: 'unauthorized' }, 401);
  if (!env.DB) return json({ error: 'no DB binding' }, 503);
  const kind = new URL(request.url).searchParams.get('kind') === 'crypto' ? 'crypto' : 'fx';
  const r = await env.DB.prepare("SELECT data FROM journal WHERE k IN ('T','B') AND st='closed' AND ver IN ('v17-M15','v19-M15') AND json_extract(data,'$.kd')=? ORDER BY t DESC LIMIT 3000").bind(kind).all();
  const g = {};
  let total = 0;
  for (const row of r.results) {
    const x = JSON.parse(row.data), v = x.k === 'T' ? x.nr : x.sh && x.sh.nr;
    if (!Number.isFinite(v) || x.dq || !x.f) continue;
    total++;
    const trend = !x.f.bias ? 'neutral' : x.f.bias === x.dir ? 'with' : 'against';
    for (const k of ['sym:' + x.sym, 'vol:' + x.f.vol, 'dir:' + x.dir, 'ss:' + x.f.ss, 'trend:' + trend, 'reg:' + x.f.reg, 'tr:' + x.tr]) (g[k] = g[k] || []).push(v);
  }
  const block = Object.keys(g).filter((k) => {
    const a = g[k], n = a.length;
    if (n < MIN_N) return false;
    const m = a.reduce((s, v) => s + v, 0) / n, se = Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (n - 1) / n);
    return m + 2 * se < 0;
  });
  const stats = {};
  for (const k in g) stats[k] = { n: g[k].length, w: g[k].filter((v) => v > 0).length, r: g[k].reduce((s, v) => s + v, 0) / g[k].length };
  return json({ ok: true, stats, total, need: MIN_N, block });
}
