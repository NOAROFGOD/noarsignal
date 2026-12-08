// GET /api/admin/journal?sym=XAUUSD&since=<ms>&limit=5000 — ดึง journal รวมเป็น JSONL (ต้องส่ง header x-admin-password)
export async function onRequestGet({ request, env }) {
  const real = env.ADMIN_PASSWORD || '', e = new TextEncoder();
  const a = e.encode(request.headers.get('x-admin-password') || ''), b = e.encode(real);
  if (!real || a.length !== b.length || !crypto.subtle.timingSafeEqual(a, b)) return new Response('unauthorized', { status: 401 });
  if (!env.DB) return new Response('no DB binding', { status: 503 });
  const q = new URL(request.url).searchParams, sym = q.get('sym'), since = +q.get('since') || 0, limit = Math.min(20000, +q.get('limit') || 5000);
  const r = sym
    ? await env.DB.prepare('SELECT data FROM journal WHERE sym=? AND t>? ORDER BY t LIMIT ?').bind(sym, since, limit).all()
    : await env.DB.prepare('SELECT data FROM journal WHERE t>? ORDER BY t LIMIT ?').bind(since, limit).all();
  return new Response(r.results.map((x) => x.data).join('\n') + '\n', { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' } });
}
