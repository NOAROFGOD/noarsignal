// GET สำรองข้อมูลเป็น SQL · header x-admin-password · กู้คืน: รัน migrations แล้วรันไฟล์นี้ใน D1
export const lit = (v) => (v == null ? 'NULL' : typeof v === 'number' ? String(v) : "'" + String(v).replace(/'/g, "''") + "'");
export async function dump(db) {
  let sql = '';
  for (const t of ['events', 'trades', 'state']) {
    const { results } = await db.prepare(`SELECT * FROM ${t}`).bind().all();
    for (const r of results) sql += `INSERT OR IGNORE INTO ${t} (${Object.keys(r)}) VALUES (${Object.values(r).map(lit)});\n`;
  }
  return sql;
}
export async function onRequestGet({ request, env }) {
  if (!env.ADMIN_PASSWORD || request.headers.get('x-admin-password') !== env.ADMIN_PASSWORD) return new Response('unauthorized', { status: 401 });
  return new Response(await dump(env.DB), { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}
