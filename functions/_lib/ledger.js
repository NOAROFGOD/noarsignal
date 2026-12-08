// สมุดบันทึกแบบเพิ่มอย่างเดียว · id ซ้ำถูกข้าม (idempotent)
const COLS = ['id', 'ts', 'market_ts', 'symbol', 'timeframe', 'category', 'strategy', 'strategy_version', 'source', 'snapshot_ref', 'model_version', 'data', 'related'];

export async function append(db, e) {
  if (!e || !e.id || !e.category) throw new Error('id and category required');
  const row = { ...e, ts: e.ts || Date.now(), data: JSON.stringify(e.data || {}), related: JSON.stringify(e.related || []) };
  const sql = `INSERT INTO events (${COLS}) VALUES (${COLS.map(() => '?')}) ON CONFLICT(id) DO NOTHING`;
  const r = await db.prepare(sql).bind(...COLS.map((c) => row[c] ?? null)).run();
  return r.meta.changes === 1;
}

// บันทึกเฉพาะปัญหาคุณภาพข้อมูล สูงสุด 1 รายการต่อเหรียญ/อาการ/นาที
export function qualityEvent(snap, now = Date.now()) {
  if (snap.ok || snap.errors.includes('unsupported_symbol')) return null;
  return { id: `dq:${snap.symbol}:${Math.floor(now / 60000)}:${snap.errors.join(',')}`, ts: now, market_ts: snap.serverTime, symbol: snap.symbol,
    category: 'data_quality', source: snap.source, data: { errors: snap.errors, decision: 'WAIT' } };
}
