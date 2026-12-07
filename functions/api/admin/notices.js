// ประกาศถึงผู้ใช้ทุกคน (แสดงที่กระดิ่งในหน้า /app/)
// GET รายการ / POST เพิ่ม {text} / DELETE ?id=
const json = (o, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
function authed(request, env) {
  const real = env.ADMIN_PASSWORD || '';
  if (!real) return false;
  const e = new TextEncoder();
  const a = e.encode(request.headers.get('x-admin-password') || ''), b = e.encode(real);
  return a.length === b.length && crypto.subtle.timingSafeEqual(a, b);
}
const load = async (env) => { try { return JSON.parse((await env.KEYS.get('notices')) || '[]'); } catch { return []; } };
const save = (env, a) => env.KEYS.put('notices', JSON.stringify(a.slice(0, 20)));
const bad = () => json({ error: 'รหัสผู้ดูแลไม่ถูกต้อง' }, 401);

export async function onRequestGet({ request, env }) {
  if (!authed(request, env)) return bad();
  return json({ notices: await load(env) });
}
export async function onRequestPost({ request, env }) {
  if (!authed(request, env)) return bad();
  const b = await request.json().catch(() => ({}));
  const text = String(b.text || '').trim().slice(0, 240);
  if (!text) return json({ error: 'กรุณาพิมพ์ข้อความประกาศ' }, 400);
  const list = await load(env);
  const n = { id: crypto.randomUUID().slice(0, 8), text, t: Date.now() };
  list.unshift(n);
  await save(env, list);
  return json({ ok: true, notice: n }, 201);
}
export async function onRequestDelete({ request, env }) {
  if (!authed(request, env)) return bad();
  const id = new URL(request.url).searchParams.get('id') || '';
  await save(env, (await load(env)).filter((x) => x.id !== id));
  return json({ ok: true });
}
