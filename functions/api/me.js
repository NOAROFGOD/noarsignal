// GET /api/me — ข้อมูลผู้ใช้ที่ล็อกอินอยู่ (ชื่อ, คีย์แบบปิดบัง, วันเริ่มใช้, วันหมดอายุ)
const json = (o, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export async function onRequestGet({ request, env }) {
  const sid = /(?:^|;\s*)noar_session=([\w-]+)/.exec(request.headers.get('Cookie') || '')?.[1];
  const raw = sid && env.KEYS ? await env.KEYS.get('sess:' + sid) : null;
  if (!raw) return json({ error: 'unauthorized' }, 401);
  const s = JSON.parse(raw);
  const { value, metadata } = await env.KEYS.getWithMetadata('key:' + s.key);
  if (value === null) return json({ error: 'unauthorized' }, 401);
  const m = metadata || {};
  if (m.expires && Date.parse(m.expires) <= Date.now()) return json({ error: 'expired' }, 403);
  const k = s.key;
  return json({
    name: String(m.name || m.note || s.name || '').slice(0, 40),
    key: k.length > 8 ? k.slice(0, 4) + '••••' + k.slice(-4) : '••••',
    activated: m.activated || m.created || null,
    expires: m.expires || null,
  });
}
