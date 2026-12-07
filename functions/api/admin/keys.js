// จัดการคีย์: GET รายการ / POST สร้าง / PATCH ต่ออายุ-เปลี่ยนชื่อ-แก้หมายเหตุ / DELETE ลบ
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
const normKey = (k) => String(k || '').trim().toUpperCase();

// ลบ session ทั้งหมดของคีย์นี้ (กันคนที่ล็อกอินค้างอยู่ยังใช้ต่อได้หลังลบคีย์)
async function revokeSessions(env, key) {
  let n = 0, cursor;
  do {
    const l = await env.KEYS.list({ prefix: 'sess:', cursor });
    for (const k of l.keys) {
      let owner = k.metadata && k.metadata.key;
      if (!owner) { try { owner = JSON.parse((await env.KEYS.get(k.name)) || '{}').key; } catch { owner = null; } }
      if (owner === key) { await env.KEYS.delete(k.name); n++; }
    }
    cursor = l.list_complete ? undefined : l.cursor;
  } while (cursor);
  return n;
}

// คีย์ที่เพิ่งลบ: KV list() อาจยังคืนคีย์เดิมได้ราว 60 วินาที จึงจดไว้แล้วกรองออกจากรายการ
const TOMB = 'admin:deleted';
const loadTomb = async (env) => { try { return JSON.parse((await env.KEYS.get(TOMB)) || '{}'); } catch { return {}; } };
async function saveTomb(env, t) {
  const n = Date.now();
  for (const k in t) if (n - t[k] > 10 * 60000) delete t[k];
  await env.KEYS.put(TOMB, JSON.stringify(t));
}

export async function onRequestGet({ request, env }) {
  if (!authed(request, env)) return bad();
  if (!env.KEYS) return json({ error: 'ยังไม่ได้ผูก KV ชื่อ KEYS ใน Cloudflare Pages' }, 500);
  const out = []; let cursor;
  const tomb = await loadTomb(env);
  do {
    const l = await env.KEYS.list({ prefix: 'key:', cursor });
    l.keys.forEach((k) => { const key = k.name.slice(4); if (!tomb[key]) out.push({ key, ...(k.metadata || {}) }); });
    cursor = l.list_complete ? undefined : l.cursor;
  } while (cursor);
  out.sort((a, b) => (b.created || '').localeCompare(a.created || ''));
  return json({ keys: out, now: Date.now() });
}

export async function onRequestPost({ request, env }) {
  if (!authed(request, env)) return bad();
  const b = await request.json().catch(() => ({}));
  const days = Math.max(0, Math.floor(Number(b.days) || 0));
  const key = normKey(b.key) || genKey();
  if (!/^[A-Z0-9-]{4,64}$/.test(key)) return json({ error: 'รูปแบบคีย์ไม่ถูกต้อง (A-Z, 0-9, -)' }, 400);
  if ((await env.KEYS.get('key:' + key)) !== null) return json({ error: 'มีคีย์นี้อยู่แล้ว' }, 409);
  const meta = {
    created: new Date().toISOString(),
    expires: days > 0 ? addDays(Date.now(), days) : null,
    note: String(b.note || '').slice(0, 80),
    name: String(b.name || '').trim().slice(0, 40),
  };
  await env.KEYS.put('key:' + key, '1', { metadata: meta });
  const tomb = await loadTomb(env);
  if (tomb[key]) { delete tomb[key]; await saveTomb(env, tomb); }
  return json({ key, ...meta }, 201);
}

export async function onRequestPatch({ request, env }) {
  if (!authed(request, env)) return bad();
  const b = await request.json().catch(() => ({}));
  const key = normKey(b.key);
  const days = Math.floor(Number(b.days) || 0);
  const { value, metadata } = await env.KEYS.getWithMetadata('key:' + key);
  if (value === null) return json({ error: 'ไม่พบคีย์ (อาจถูกลบไปแล้ว)' }, 404);
  const meta = { ...metadata };
  const hasName = typeof b.name === 'string', hasNote = typeof b.note === 'string';
  if (hasName) meta.name = b.name.trim().slice(0, 40);
  if (hasNote) meta.note = b.note.trim().slice(0, 80);
  if (days > 0) { // ต่ออายุ (ต่อจากวันหมดอายุเดิม ถ้ายังไม่หมด)
    if (metadata && metadata.expires === null) return json({ error: 'คีย์นี้ใช้ได้ตลอดชีพอยู่แล้ว' }, 400);
    const cur = metadata?.expires ? Date.parse(metadata.expires) : null;
    meta.expires = addDays(Math.max(Date.now(), cur || 0), days);
  } else if (!hasName && !hasNote) return json({ error: 'ไม่มีข้อมูลที่ต้องแก้' }, 400);
  await env.KEYS.put('key:' + key, value, { metadata: meta });
  return json({ key, ...meta });
}

export async function onRequestDelete({ request, env, waitUntil }) {
  if (!authed(request, env)) return bad();
  const u = new URL(request.url);
  let key = normKey(u.searchParams.get('key'));
  if (!key) { const b = await request.json().catch(() => ({})); key = normKey(b.key); }
  if (!key) return json({ error: 'ไม่ได้ระบุคีย์' }, 400);
  await env.KEYS.delete('key:' + key);
  const tomb = await loadTomb(env);
  tomb[key] = Date.now();
  await saveTomb(env, tomb);
  // ไล่ลบ session เบื้องหลัง — ตอบกลับทันที ไม่ให้ปุ่มลบค้าง (เดิมรอวนลบ session ทั้งหมดก่อนตอบ)
  // ผู้ใช้ที่ล็อกอินค้างจะถูกเตะออกอยู่แล้ว เพราะทุกหน้าตรวจว่าคีย์ยังอยู่
  const job = revokeSessions(env, key).catch(() => 0);
  if (typeof waitUntil === 'function') waitUntil(job);
  return json({ ok: true, key });
}
