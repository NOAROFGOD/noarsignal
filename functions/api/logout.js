// GET /api/logout — ลบ session แล้วกลับหน้า Login
export async function onRequestGet({ request, env }) {
  const sid = /(?:^|;\s*)noar_session=([\w-]+)/.exec(request.headers.get('Cookie') || '')?.[1];
  if (sid) await env.KEYS.delete('sess:' + sid);
  return new Response(null, {
    status: 302,
    headers: { Location: '/', 'Set-Cookie': 'noar_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0' },
  });
}
