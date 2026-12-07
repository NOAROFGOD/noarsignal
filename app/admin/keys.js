// จัดการคีย์: GET รายการ / POST สร้าง / PATCH ต่ออายุ / DELETE ลบ
// ต้องส่ง header  x-admin-password  ตรงกับ env.ADMIN_PASSWORD
const json = (o, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

function authed(request, env) {
  const real = env.ADMIN_PASSWORD || '';
  if (!real) return false;
  const e = new TextEncoder();
  const a = e.encode(request.headers.get('x-admin-password') || ''), b = e.encode(real);
  return a.length === b.length && crypto.subtle.timingSafeEqual(a, b);
}

function genKey() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const r = crypto.getRandomValues(new Uint8Array(16));
  let s = '';
  for (let i = 0; i < 16; i++) { if (i && i % 4 === 0) s += '-'; s += A[r[i] % A.length]; }
  return s;
}
const addDays = (from, d) => new Date(from + d * 864e5).toISOString();
const bad = () => json({ error: 'รหัสผู้ดูแลไม่ถูกต้อง' }, 401);

export async function onRequestGet({ request, env }) {
  if (!authed(request, env)) return bad();
  const out = []; let cursor;
  do {
    const l = await env.KEYS.list({ prefix: 'key:', cursor });
    l.keys.forEach(k => out.push({ key: k.name.slice(4), ...(k.metadata || {}) }));
    cursor = l.list_complete ? undefined : l.cursor;
  } while (cursor);
  out.sort((a, b) => (b.created || '').localeCompare(a.created || ''));
  return json({ keys: out });
}

export async function onRequestPost({ request, env }) {
  if (!authed(request, env)) return bad();
  const b = await request.json().catch(() => ({}));
  const days = Math.max(0, Math.floor(Number(b.days) || 0));
  const key = String(b.key || genKey()).trim().toUpperCase();
  if (!/^[A-Z0-9-]{4,64}$/.test(key)) return json({ error: 'รูปแบบคีย์ไม่ถูกต้อง (A-Z, 0-9, -)' }, 400);
  if ((await env.KEYS.get('key:' + key)) !== null) return json({ error: 'มีคีย์นี้อยู่แล้ว' }, 409);
  const meta = {
    created: new Date().toISOString(),
    expires: days > 0 ? addDays(Date.now(), days) : null,
    note: String(b.note || '').slice(0, 80),
    name: String(b.name || '').trim().slice(0, 40),
  };
  await env.KEYS.put('key:' + key, '1', { metadata: meta });
  return json({ key, ...meta }, 201);
}

export async function onRequestPatch({ request, env }) {
  if (!authed(request, env)) return bad();
  const b = await request.json().catch(() => ({}));
  const key = String(b.key || '').toUpperCase();
  const days = Math.floor(Number(b.days) || 0);
  const { value, metadata } = await env.KEYS.getWithMetadata('key:' + key);
  if (value === null) return json({ error: 'ไม่พบคีย์' }, 404);
  let meta = { ...metadata };
  if (typeof b.name === 'string') meta.name = b.name.trim().slice(0, 40); // เปลี่ยนชื่อผู้ใช้
  if (days > 0) { // ต่ออายุ
    if (metadata && metadata.expires === null) return json({ error: 'คีย์นี้ใช้ได้ตลอดชีพอยู่แล้ว' }, 400);
    const cur = metadata?.expires ? Date.parse(metadata.expires) : null;
    meta.expires = addDays(Math.max(Date.now(), cur || 0), days);
  } else if (typeof b.name !== 'string') return json({ error: 'จำนวนวันไม่ถูกต้อง' }, 400);
  await env.KEYS.put('key:' + key, value, { metadata: meta });
  return json({ key, ...meta });
}

export async function onRequestDelete({ request, env }) {
  if (!authed(request, env)) return bad();
  const key = (new URL(request.url).searchParams.get('key') || '').toUpperCase();
  await env.KEYS.delete('key:' + key);
  return json({ ok: true });
}
