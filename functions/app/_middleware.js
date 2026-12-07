// ป้องกันทุกไฟล์ใน /app/* — ต้องมี session ที่ยังไม่หมดอายุ และคีย์ต้องยังไม่ถูกลบ
export async function onRequest({ request, env, next }) {
  const sid = /(?:^|;\s*)noar_session=([\w-]+)/.exec(request.headers.get('Cookie') || '')?.[1];
  let ok = false;
  if (sid && env.KEYS) {
    try {
      const raw = await env.KEYS.get('sess:' + sid);
      if (raw) {
        const s = JSON.parse(raw);
        ok = !s.expires || Date.parse(s.expires) > Date.now();
        // คีย์ถูกลบแล้ว → เตะออกทันที (ไม่ต้องรอระบบไล่ลบ session)
        if (ok && s.key && (await env.KEYS.get('key:' + s.key)) === null) {
          ok = false;
          try { await env.KEYS.delete('sess:' + sid); } catch (e) {}
        }
      }
    } catch (e) {}
  }
  if (!ok) return new Response(null, { status: 302, headers: { Location: '/', 'Set-Cookie': 'noar_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0' } });
  const res = await next();
  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', 'no-store');
  return out;
}
