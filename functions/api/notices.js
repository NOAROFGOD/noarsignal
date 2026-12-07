// GET /api/notices — ประกาศล่าสุดจากแอดมิน (ต้องล็อกอิน)
const json = (o, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
export async function onRequestGet({ request, env }) {
  const sid = /(?:^|;\s*)noar_session=([\w-]+)/.exec(request.headers.get('Cookie') || '')?.[1];
  if (!sid || !env.KEYS || !(await env.KEYS.get('sess:' + sid))) return json({ error: 'unauthorized' }, 401);
  let list = [];
  try { list = JSON.parse((await env.KEYS.get('notices')) || '[]'); } catch {}
  return json({ notices: list.slice(0, 10) });
}
