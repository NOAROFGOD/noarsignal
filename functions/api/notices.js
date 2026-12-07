// GET /api/notices — ประกาศจากแอดมินที่ส่งถึงทุกคน หรือถึงคีย์ของผู้ใช้คนนี้ (ต้องล็อกอิน)
const json = (o, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
export async function onRequestGet({ request, env }) {
  const sid = /(?:^|;\s*)noar_session=([\w-]+)/.exec(request.headers.get('Cookie') || '')?.[1];
  const raw = sid && env.KEYS ? await env.KEYS.get('sess:' + sid) : null;
  if (!raw) return json({ error: 'unauthorized' }, 401);
  let me = '';
  try { me = JSON.parse(raw).key || ''; } catch {}
  let list = [];
  try { list = JSON.parse((await env.KEYS.get('notices', { cacheTtl: 30 })) || '[]'); } catch {}
  if (!Array.isArray(list)) list = [];
  const mine = list
    .filter((n) => !n.target || n.target === 'all' || n.target === me)
    .slice(0, 15)
    .map((n) => ({ id: n.id, title: n.title || '', text: n.text, level: n.level || 'info', t: n.t, direct: !!(n.target && n.target !== 'all') }));
  return json({ notices: mine });
}
