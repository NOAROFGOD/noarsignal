import { snapshot, SYMBOLS } from './market.js';
import { append, qualityEvent } from './ledger.js';
import { dump } from '../api/admin/export.js';
import { context, approaching, confirm, outcome, RISK } from './strategy.js';

const run = (db, q, ...v) => db.prepare(q).bind(...v).run();
const one = (db, q, ...v) => db.prepare(q).bind(...v).first();
const log = (db, t, category, data, now) => append(db, { id: `${category}:${t.id}`, ts: now, symbol: t.symbol, category, strategy: t.strategy, strategy_version: '1', source: /^[A-Z]{6}$/.test(t.symbol) ? 'yahoo' : 'binance-spot', data });

// AI เลือกกลยุทธ์จากตัวเลือกที่กฎสร้างไว้เท่านั้น หรือ WAIT · AI ล่ม = WAIT
async function choose(env, symbol, regime, list, m1, now) {
  if (!list.length) return null;
  if (!env.AI) return list[0];
  const id = `ai_select:${symbol}:${Math.floor(now / 300000)}`, model = env.AI_MODEL || '@cf/meta/llama-3.1-8b-instruct-fast';
  if (await one(env.DB, 'SELECT id FROM events WHERE id=?', id)) return null;
  let text = '', pick = null;
  try {
    const a = await env.AI.run(model, { max_tokens: 80, messages: [
      { role: 'system', content: 'Pick one setup number that best fits the data, or WAIT if unclear. Reply with only the number or WAIT.' },
      { role: 'user', content: JSON.stringify({ regime, setups: list.map((z, i) => ({ n: i + 1, ...z })), lastM1: m1.slice(-10) }) }] });
    text = String(a.response || '').trim();
    pick = /^\d+/.test(text) ? list[parseInt(text, 10) - 1] || null : null;
  } catch (e) { text = 'AI unavailable: ' + e.message; }
  await append(env.DB, { id, ts: now, symbol, category: 'ai_select', model_version: model, data: { regime, options: list, answer: text } });
  return pick;
}

let cal = { t: 0, list: [] };
async function newsBlock(f, now, symbol) {
  const cur = symbol.endsWith('USDT') ? ['USD'] : [symbol.slice(0, 3), symbol.slice(3)];
  if (now - cal.t > 1200000) {
    try {
      const r = await f('https://nfs.faireconomy.media/ff_calendar_thisweek.json');
      const j = await r.json();
      if (Array.isArray(j)) cal = { t: now, list: j.filter((x) => x.impact === 'High').map((x) => ({ c: x.country, t: Date.parse(x.date) })) };
    } catch (e) {}
  }
  return cal.list.some((x) => cur.includes(x.c) && now >= x.t - 180000 && now <= x.t + 300000);
}

async function scan(env, symbol, f, now) {
  const db = env.DB, s = await snapshot(symbol, f, now);
  const note = (regime, text) => run(db, 'INSERT INTO state VALUES (?,?,?,?) ON CONFLICT(symbol) DO UPDATE SET ts=excluded.ts, regime=excluded.regime, note=excluded.note', symbol, now, regime, text);
  if (!s.ok) { const e = qualityEvent(s, now); if (e) await append(db, e); }
  const t = await one(db, "SELECT * FROM trades WHERE symbol=? AND status IN ('pre','open')", symbol);
  if (!s.m1) return note('unknown', 'WAIT: ' + s.errors.join(','));
  if (t && t.status === 'open' && !s.errors.some((e) => e.startsWith('M1:'))) {
    const o = outcome(t, s.m1, now);
    if (o) {
      await run(db, "UPDATE trades SET status=?, exit_ts=?, exit_price=?, r=? WHERE id=? AND status='open'", o.status, o.exit_ts, o.exit_price ?? null, o.r ?? null, t.id);
      await log(db, t, 'trade_closed', o, now);
    }
  }
  if (!s.ok) return note('unknown', 'WAIT: ' + s.errors.join(','));
  const ctx = context(s.m5), bar = s.m1[s.m1.length - 1].t;
  if (t && t.status === 'pre' && bar + 60000 > t.created) {
    const c = confirm(t, s.m1, s.quote);
    const day = await one(db, 'SELECT COALESCE(SUM(r),0) AS r FROM trades WHERE exit_ts>=?', now - (now % 86400000));
    const open = await one(db, "SELECT COUNT(*) AS n FROM trades WHERE status='open'");
    let why = c.cancel || (now - t.created > 300000 ? 'expired' : null);
    if (c.entry && (await newsBlock(f, now, symbol))) why = 'news';
    if (c.entry && (env.KILL === '1' || day.r <= RISK.dayLossR || open.n >= RISK.maxOpen)) why = 'risk_control';
    if (why) {
      await run(db, "UPDATE trades SET status='cancelled', reason=? WHERE id=?", why, t.id);
      await log(db, t, 'pre_cancelled', { why }, now);
    } else if (c.entry) {
      await run(db, "UPDATE trades SET status='open', entry_ts=?, entry=?, sl=?, tp=?, qty=? WHERE id=? AND status='pre'", now, c.entry, c.sl, c.tp, c.qty, t.id);
      await log(db, t, 'entry_confirmed', c, now);
    }
  } else if (!t) {
    const z = await choose(env, symbol, ctx.regime, approaching(ctx.setups.filter((x) => !env.off.has(x.strategy)), s.m1, true), s.m1, now);
    if (z) {
      const p = { id: `${symbol}:${bar}`, symbol, strategy: z.strategy };
      await run(db, "INSERT OR IGNORE INTO trades (id,symbol,strategy,side,status,zlo,zhi,reason,created) VALUES (?,?,?,?,'pre',?,?,?,?)", p.id, symbol, z.strategy, z.side, z.lo, z.hi, `M5 ${ctx.regime} · รอแท่ง M1 ยืนยัน`, now);
      await log(db, p, 'pre_signal', { ...z, regime: ctx.regime }, now);
    }
  }
  await note(ctx.regime, ctx.setups.length ? 'ติดตาม: ' + [...new Set(ctx.setups.map((x) => x.strategy))].join(', ') : 'WAIT: ยังไม่มีรูปแบบที่ชัด');
}

// AI ทบทวนครั้งละ 1 ไม้ · ถ้าใช้ไม่ได้ ไม่แต่งผล
async function review(env, now) {
  if (!env.AI) return;
  const t = await one(env.DB, "SELECT * FROM trades WHERE status='closed' AND review IS NULL ORDER BY exit_ts LIMIT 1");
  if (!t) return;
  const model = env.AI_MODEL || '@cf/meta/llama-3.1-8b-instruct-fast';
  try {
    const a = await env.AI.run(model, { max_tokens: 300, messages: [
      { role: 'system', content: 'ทบทวนไม้ paper trade เป็นภาษาไทยไม่เกิน 4 ประโยค ใช้เฉพาะข้อมูลที่ให้ ห้ามแต่งเหตุการณ์ ขาดทุนอาจเป็นความผันผวนปกติ ถ้าข้อมูลไม่พอให้บอกว่าไม่ทราบ' },
      { role: 'user', content: JSON.stringify(t) }] });
    if (!a.response) return;
    await run(env.DB, 'UPDATE trades SET review=? WHERE id=?', a.response, t.id);
    await append(env.DB, { id: `review:${t.id}`, ts: now, symbol: t.symbol, category: 'ai_review', model_version: model, data: { text: a.response }, related: [`trade_closed:${t.id}`] });
  } catch (e) {
    await append(env.DB, { id: `ai_down:${Math.floor(now / 3600000)}`, ts: now, category: 'outage', data: { error: String(e.message || e) } });
  }
}

export async function tick(env, f = fetch, now = Date.now()) {
  const list = (env.SYMBOLS || 'BTCUSDT,ETHUSDT,SOLUSDT,EURUSD,GBPUSD').split(',').map((x) => x.trim()).filter((x) => SYMBOLS.has(x));
  const failed = [];
  // สถานะล่าสุดเป็น REJECTED = ไม่ใช้กลยุทธ์นั้น
  const { results } = await env.DB.prepare("SELECT strategy, data FROM events WHERE category='strategy_status' ORDER BY ts").bind().all();
  const latest = new Map(results.map((x) => [x.strategy, JSON.parse(x.data).status]));
  env = { ...env, off: new Set([...latest].filter(([, v]) => v === 'REJECTED').map(([k]) => k)) };
  for (const s of list) { try { await scan(env, s, f, now); } catch (e) { failed.push(s + ': ' + e.message); } }
  await review(env, now);
  // สำรองลง R2 วันละครั้ง (ถ้าผูก ARCHIVE)
  if (env.ARCHIVE) {
    const id = 'backup:' + new Date(now).toISOString().slice(0, 10);
    try {
      if (!(await one(env.DB, 'SELECT id FROM events WHERE id=?', id))) {
        await env.ARCHIVE.put(id.replace(':', '/') + '.sql', await dump(env.DB));
        await append(env.DB, { id, ts: now, category: 'backup' });
      }
    } catch (e) { failed.push('backup: ' + e.message); }
  }
  return { scanned: list.length, failed };
}

export function stats(rows) {
  const r = rows.map((x) => x.r), w = r.filter((x) => x > 0.05), l = r.filter((x) => x < -0.05);
  const sum = (a) => a.reduce((s, x) => s + x, 0);
  let eq = 0, peak = 0, dd = 0;
  for (const x of r) { eq += x; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); }
  return { n: r.length, w: w.length, l: l.length, be: r.length - w.length - l.length, winRate: r.length ? (100 * w.length) / r.length : null,
    expectancy: r.length ? sum(r) / r.length : null, pf: l.length ? sum(w) / -sum(l) : null, maxDD: dd,
    from: rows[0]?.exit_ts, to: rows[rows.length - 1]?.exit_ts, enough: r.length >= 30 };
}
