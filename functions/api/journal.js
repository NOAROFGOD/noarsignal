// POST /api/journal — รับระเบียน journal (เฉพาะ src=live) จากผู้ใช้ที่ล็อกอิน เก็บรวมใน D1 (binding ชื่อ DB)
// กฎ: key เดียวกัน = ระเบียนเดียว · สถานะเดินหน้าได้อย่างเดียว (signal→open→closed) · ฟิลด์ตอนตัดสินใจของคนแรกไม่ถูกทับด้วยสถานะเท่าเดิม
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const RANK = { na: 3, skip: 3, closed: 3, open: 2, signal: 1, pending: 1 };
const KIND = new Set(['T', 'N', 'B']);
const sha8 = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).slice(0, 4)].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function onRequestPost({ request, env }) {
  const sid = /(?:^|;\s*)noar_session=([\w-]+)/.exec(request.headers.get('Cookie') || '')?.[1];
  const raw = sid && env.KEYS ? await env.KEYS.get('sess:' + sid, { cacheTtl: 60 }) : null;
  if (!raw) return json({ error: 'unauthorized' }, 401);
  if (!env.DB) return json({ error: 'no DB binding' }, 503);
  let body;
  try { body = await request.json(); } catch (e) { return json({ error: 'bad json' }, 400); }
  const recs = Array.isArray(body && body.recs) ? body.recs.slice(0, 200) : [];
  const u = await sha8(JSON.parse(raw).key || '');
  const now = Date.now(), stmts = [];
  for (const x of recs) {
    if (!x || (x.src !== 'live' && !(x.src === 'replay' && x.st === 'closed')) || !KIND.has(x.k) || typeof x.key !== 'string' || x.key.length > 80 || typeof x.sym !== 'string' || x.sym.length > 12) continue;
    if (!Number.isFinite(x.t) || x.t > now + 120000 || x.t < now - 3 * 864e5 || !(x.dir === 1 || x.dir === -1) || !(x.st in RANK)) continue;
    if (x.key !== x.sym + ':' + x.k + ':' + x.t + ':' + x.dir) continue;
    if (x.src === 'replay') {   // เติมผลเฉพาะระเบียนที่มีอยู่แล้ว ไม่สร้างใหม่ ไม่แก้ข้อมูลตอนตัดสินใจ
      const out = JSON.stringify({ st: x.st, nr: x.nr, xk: x.xk, sh: x.sh });
      if (out.length < 1000) stmts.push(env.DB.prepare("UPDATE journal SET st='closed', rank=3, data=json_patch(data,?), updated=? WHERE key=? AND rank<3").bind(out, now, x.key));
      continue;
    }
    const data = JSON.stringify(x);
    if (data.length > 4000) continue;
    stmts.push(env.DB.prepare(
      'INSERT INTO journal(key,sym,k,t,st,rank,ver,cfg,u,data,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?) ' +
      'ON CONFLICT(key) DO UPDATE SET st=excluded.st, rank=excluded.rank, data=excluded.data, updated=excluded.updated WHERE excluded.rank > journal.rank'
    ).bind(x.key, x.sym, x.k, x.t, x.st, RANK[x.st], String(x.ver || '').slice(0, 16), String(x.cfg || '').slice(0, 16), u, data, now));
  }
  if (stmts.length) await env.DB.batch(stmts);
  return json({ ok: true, accepted: stmts.length });
}
