// POST /api/login  — ตรวจ License Key จาก Cloudflare KV (binding ชื่อ KEYS)
export async function onRequestPost({ request, env }) {
  const json = (obj, status = 200, headers = {}) =>
    new Response(JSON.stringify(obj), {
      status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
    });

  let key = '';
  try { key = String((await request.json()).key || '').trim().toUpperCase(); } catch {}
  if (!key || key.length > 64) return json({ ok: false, error: 'กรุณากรอก License Key' }, 400);

  const { value, metadata } = await env.KEYS.getWithMetadata('key:' + key);
  if (value === null) return json({ ok: false, error: 'License Key ไม่ถูกต้อง' }, 401);

  const exp = metadata?.expires ? Date.parse(metadata.expires) : null;
  if (exp && exp <= Date.now()) return json({ ok: false, error: 'License Key หมดอายุแล้ว' }, 403);

  // บันทึกวันที่เริ่มใช้งานครั้งแรก (ใช้นับจำนวนวันการใช้งาน)
  let meta = metadata || {};
  if (!meta.activated) {
    meta = { ...meta, activated: new Date().toISOString() };
    await env.KEYS.put('key:' + key, value, { metadata: meta });
  }
  const name = String(meta.name || meta.note || '').slice(0, 40);

  const maxAge = exp ? Math.min(86400, Math.floor((exp - Date.now()) / 1000)) : 86400;
  const sid = crypto.randomUUID();
  await env.KEYS.put('sess:' + sid, JSON.stringify({ key, name, expires: metadata?.expires || null }), {
    expirationTtl: Math.max(60, maxAge), metadata: { key },
  });
  return json({ ok: true, name, expires: metadata?.expires || null }, 200, {
    'Set-Cookie': `noar_session=${sid}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`,
  });
}
