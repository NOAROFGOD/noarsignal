// GET /api/market?s=BTCUSDT — ข้อมูล M5/M1 ที่ตรวจแล้ว (ต้องล็อกอิน)
import { snapshot } from '../_lib/market.js';
import { append, qualityEvent } from '../_lib/ledger.js';
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export async function onRequestGet({ request, env }) {
  const sid = /(?:^|;\s*)noar_session=([\w-]+)/.exec(request.headers.get('Cookie') || '')?.[1];
  const raw = sid && env.KEYS ? await env.KEYS.get('sess:' + sid) : null;
  if (!raw) return json({ error: 'unauthorized' }, 401);
  const s = JSON.parse(raw);
  if ((s.expires && Date.parse(s.expires) <= Date.now()) || (await env.KEYS.get('key:' + s.key)) === null) return json({ error: 'unauthorized' }, 401);
  const snap = await snapshot(new URL(request.url).searchParams.get('s') || '');
  let ledger = env.DB ? 'ready' : 'not_configured';
  const ev = qualityEvent(snap);
  if (env.DB && ev) {
    try { await append(env.DB, ev); ledger = 'recorded'; } catch (e) { ledger = 'error'; }
  }
  return json({ ...snap, ledger });
}
