// ป้องกันทุกไฟล์ใน /app/* — ต้องมี session ที่ยังไม่หมดอายุ
export async function onRequest({ request, env, next }) {
  const sid = /(?:^|;\s*)noar_session=([\w-]+)/.exec(request.headers.get('Cookie') || '')?.[1];
  let ok = false;
  if (sid && env.KEYS) {
    try {
      const raw = await env.KEYS.get('sess:' + sid);
      if (raw) {
        const s = JSON.parse(raw);
        ok = !s.expires || Date.parse(s.expires) > Date.now();
      }
    } catch (e) {}
  }
  if (!ok) return new Response(null, { status: 302, headers: { Location: '/' } });
  const res = await next();
  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', 'no-store');
  return out;
}
