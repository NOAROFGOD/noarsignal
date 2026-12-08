// สถานะกลยุทธ์ + ประวัติ (ย้อนกลับได้โดยส่งสถานะเดิม) · header x-admin-password
import { append } from '../../_lib/ledger.js';
const FLOW = ['DRAFT', 'BACKTEST', 'OUT_OF_SAMPLE', 'PAPER', 'REVIEW', 'APPROVED', 'REJECTED'];
const ok = (r, env) => env.ADMIN_PASSWORD && r.headers.get('x-admin-password') === env.ADMIN_PASSWORD;
const history = async (db) => (await db.prepare("SELECT ts, strategy, data FROM events WHERE category='strategy_status' ORDER BY ts").bind().all()).results;
export async function onRequestGet({ request, env }) {
  if (!ok(request, env)) return new Response('unauthorized', { status: 401 });
  return Response.json(await history(env.DB));
}
export async function onRequestPost({ request, env }) {
  if (!ok(request, env)) return new Response('unauthorized', { status: 401 });
  const b = await request.json().catch(() => ({}));
  if (!b.strategy || !FLOW.includes(b.status) || !b.evidence) return Response.json({ error: 'ต้องมี strategy, status, evidence' }, { status: 400 });
  await append(env.DB, { id: `strategy:${b.strategy}:${crypto.randomUUID()}`, category: 'strategy_status', strategy: b.strategy, data: { status: b.status, evidence: b.evidence } });
  return Response.json({ ok: true });
}
