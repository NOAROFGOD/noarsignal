// อยู่ใต้ /app/ จึงถูกป้องกันด้วย _middleware.js
import { stats } from '../_lib/engine.js';
export async function onRequestGet({ env }) {
  if (!env.DB) return Response.json({ error: 'ยังไม่ได้ผูก D1 ชื่อ DB' });
  const all = async (q) => (await env.DB.prepare(q).bind().all()).results;
  const state = await all('SELECT * FROM state ORDER BY symbol');
  const active = await all("SELECT * FROM trades WHERE status IN ('pre','open')");
  const recent = await all("SELECT * FROM trades WHERE status IN ('closed','unknown') ORDER BY exit_ts DESC LIMIT 15");
  const closed = await all("SELECT r, exit_ts, symbol, strategy FROM trades WHERE status='closed' ORDER BY exit_ts");
  return Response.json({ now: Date.now(), state, active, recent, stats: stats(closed), by: ['symbol', 'strategy'].flatMap((k) => [...new Set(closed.map((x) => x[k]))].map((v) => ({ name: v, ...stats(closed.filter((x) => x[k] === v)) }))), ai: !!env.AI });
}
