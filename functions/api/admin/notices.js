// ประกาศ/แจ้งเตือนจากแอดมิน (แสดงเป็นป๊อปอัปและที่กระดิ่งในหน้า /app/)
// GET รายการ / POST {title?, text, level, target: 'all' | KEY} / DELETE ?id=
const json = (o, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
function authed(request, env) {
  const real = env.ADMIN_PASSWORD || '';
  if (!real) return false;
  const e = new TextEncoder();
  const a = e.encode(request.headers.get('x-admin-password') || ''), b = e.encode(real);
  return a.length === b.length && crypto.subtle.timingSafeEqual(a, b);
}
const LEVELS = ['info', 'warn', 'signal', 'promo'];
const load = async (env) => { try { const a = JSON.parse((await env.KEYS.get('notices')) || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
const save = (env, a) => env.KEYS.put('notices', JSON.stringify(a.slice(0, 50)));
const bad = () => json({ error: 'รหัสผู้ดูแลไม่ถูกต้อง' }, 401);

export async function onRequestGet({ request, env }) {
  if (!authed(request, env)) return bad();
  return json({ notices: await load(env) });
}
export async function onRequestPost({ request, env }) {
  if (!authed(request, env)) return bad();
  if (!env.KEYS) return json({ error: 'ยังไม่ได้ผูก KV ชื่อ KEYS' }, 500);
  const b = await request.json().catch(() => ({}));
  const text = String(b.text || '').trim().slice(0, 400);
  if (!text) return json({ error: 'กรุณาพิมพ์ข้อความ' }, 400);
  const title = String(b.title || '').trim().slice(0, 60);
  const level = LEVELS.includes(b.level) ? b.level : 'info';
  let target = String(b.target || 'all').trim().toUpperCase();
  if (target !== 'ALL') {
    if (!/^[A-Z0-9-]{4,64}$/.test(target)) return json({ error: 'รูปแบบคีย์ผู้รับไม่ถูกต้อง' }, 400);
    if ((await env.KEYS.get('key:' + target)) === null) return json({ error: 'ไม่พบคีย์ผู้รับ' }, 404);
  } else target = 'all';
  const n = { id: crypto.randomUUID().replace(/-/g, '').slice(0, 10), title, text, level, target, t: Date.now() };
  const list = await load(env);
  list.unshift(n);
  await save(env, list);
  return json({ ok: true, notice: n }, 201);
}
export async function onRequestDelete({ request, env }) {
  if (!authed(request, env)) return bad();
  const id = new URL(request.url).searchParams.get('id') || '';
  const list = await load(env);
  const next = list.filter((x) => x.id !== id);
  await save(env, next);
  return json({ ok: true, removed: list.length - next.length });
}
