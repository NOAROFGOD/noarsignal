// M5 = บริบท, M1 = จังหวะเข้า · เป็นกฎ ใช่/ไม่ใช่ ไม่มีคะแนน
export const RISK = { fee: 0.001, slip: 0.0002, rr: 2.5, minNetRR: 1, maxOpen: 3, dayLossR: -3, holdMs: 3600000, lateR: 0.35, equity: 1000, riskPct: 0.01 };
// Forex: ต้นทุนสมมติ ปรับให้ตรงโบรกเกอร์ของคุณ
export const costs = (symbol = '') => (/^[A-Z]{6}$/.test(symbol) ? { fee: 0.00003, slip: 0.00003 } : RISK);
export const atr = (c) => c.slice(-14).reduce((s, x) => s + x.h - x.l, 0) / 14;

export function context(m5) {
  const hi = [], lo = [];
  for (let i = Math.max(2, m5.length - 100); i < m5.length - 2; i++) {
    const near = [m5[i - 2], m5[i - 1], m5[i + 1], m5[i + 2]];
    if (near.every((x) => m5[i].h > x.h)) hi.push(m5[i].h);
    if (near.every((x) => m5[i].l < x.l)) lo.push(m5[i].l);
  }
  if (hi.length < 2 || lo.length < 2) return { regime: 'unclear', setups: [] };
  const a = atr(m5), [h1, h2] = hi.slice(-2), [l1, l2] = lo.slice(-2), px = m5[m5.length - 1].c, recent = m5.slice(-6);
  const regime = h2 > h1 && l2 > l1 ? 'up' : h2 < h1 && l2 < l1 ? 'down' : 'range';
  const setups = [], add = (strategy, side, level) => setups.push({ strategy, side, lo: level - 0.2 * a, hi: level + 0.2 * a });
  // เบรกต้องปิดเลยแนว ไม่ใช่แค่ไส้ แล้วรอรีเทสต์
  if (recent.some((x) => x.c > h2 + 0.2 * a) && px >= h2) add('breakout_retest', 1, h2);
  if (recent.some((x) => x.c < l2 - 0.2 * a) && px <= l2) add('breakout_retest', -1, l2);
  if (regime === 'up') add('trend_pullback', 1, l2);
  if (regime === 'down') add('trend_pullback', -1, h2);
  if (regime === 'range') {
    const top = Math.max(...hi.slice(-3)), bot = Math.min(...lo.slice(-3));
    if (top - bot >= 3 * a) { add('range_edge', 1, bot); add('range_edge', -1, top); }
  }
  // แนวที่มีปฏิกิริยาซ้ำ
  if (Math.abs(l1 - l2) <= 0.3 * a) add('support_resistance', 1, l2);
  if (Math.abs(h1 - h2) <= 0.3 * a) add('support_resistance', -1, h2);
  const c = m5[m5.length - 1], size = c.h - c.l;
  // ไส้ปฏิเสธที่แนว
  if (size > 0 && c.l <= l2 + 0.2 * a && Math.min(c.o, c.c) - c.l >= 0.6 * size) add('price_action', 1, l2);
  if (size > 0 && c.h >= h2 - 0.2 * a && c.h - Math.max(c.o, c.c) >= 0.6 * size) add('price_action', -1, h2);
  // โครงสร้างเดิมพัง = ต่อเทรนด์ไม่สำเร็จ
  if (h2 > h1 && px < l2) add('reversal', -1, l2);
  if (l2 < l1 && px > h2) add('reversal', 1, h2);
  // แท่งขยายตัวแรง: รอย่อครึ่งแท่ง ไม่ไล่ราคา
  if (size > 1.8 * a && Math.abs(c.c - c.o) > 0.6 * size) add('momentum', c.c > c.o ? 1 : -1, (c.h + c.l) / 2);
  // กวาดไส้ทะลุแนวแล้วปิดกลับ (เป็นการอนุมานจากราคา)
  if (recent.some((x) => x.l < l2 - 0.1 * a) && recent.every((x) => x.c >= l2)) add('liquidity_sweep', 1, l2);
  if (recent.some((x) => x.h > h2 + 0.1 * a) && recent.every((x) => x.c <= h2)) add('liquidity_sweep', -1, h2);
  return { regime, setups };
}

export function approaching(setups, m1, all) {
  const px = m1[m1.length - 1].c, a = atr(m1);
  return setups[all ? 'filter' : 'find']((z) => (z.side > 0 ? px >= z.lo && px - z.hi <= a : px <= z.hi && z.lo - px <= a));
}

// แท่ง M1 ที่ปิดหลัง PRE-SIGNAL: แตะโซน + ปิดกลับออกมาตามทิศ
export function confirm(p, m1, quote) {
  const c = m1[m1.length - 1], s = p.side, a = atr(m1);
  if (s > 0 ? c.c < p.zlo : c.c > p.zhi) return { cancel: 'invalidated' };
  const touched = s > 0 ? c.l <= p.zhi : c.h >= p.zlo;
  const rejected = s > 0 ? c.c > p.zhi && c.c > c.o : c.c < p.zlo && c.c < c.o;
  if (!touched || !rejected) return {};
  const k = costs(p.symbol);
  const entry = (s > 0 ? quote.ask : quote.bid) * (1 + s * k.slip);
  const sl = s > 0 ? Math.min(c.l, p.zlo) - 0.2 * a : Math.max(c.h, p.zhi) + 0.2 * a;
  const risk = s * (entry - sl), cost = 2 * (k.fee + k.slip) * entry;
  if (!(risk > 0)) return { cancel: 'invalid_stop' };
  if (s * (entry - c.c) > RISK.lateR * risk) return { cancel: 'late_entry' };
  if ((RISK.rr * risk - cost) / (risk + cost) < RISK.minNetRR) return { cancel: 'fees_too_high_for_stop' };
  return { entry, sl, tp: entry + s * RISK.rr * risk, // ขนาดไม้คิดได้เฉพาะคู่ที่อ้างอิง USD
    qty: !p.symbol || /USDT?$/.test(p.symbol) ? (RISK.equity * RISK.riskPct) / (risk + cost) : null };
}

// ตรวจ SL ก่อนเสมอ · แท่งที่เข้าไม้ตรวจเฉพาะ SL
export function outcome(t, m1, now) {
  const first = Math.floor(t.entry_ts / 60000) * 60000;
  if (!m1.length || m1[0].t > first) return { status: 'unknown', exit_ts: now };
  const risk = Math.abs(t.entry - t.sl), k = costs(t.symbol);
  const done = (price, ts) => ({ status: 'closed', exit_price: price, exit_ts: ts,
    r: (t.side * (price - t.entry) - (k.fee * (price + t.entry) + k.slip * price)) / risk });
  for (const c of m1) {
    if (c.t < first) continue;
    if (t.side > 0 ? c.l <= t.sl : c.h >= t.sl) return done(t.side > 0 ? Math.min(t.sl, c.t > first ? c.o : t.sl) : Math.max(t.sl, c.t > first ? c.o : t.sl), c.t + 60000);
    if (c.t > first && (t.side > 0 ? c.h >= t.tp : c.l <= t.tp)) return done(t.tp, c.t + 60000);
    if (c.t + 60000 - t.entry_ts >= RISK.holdMs) return done(c.c, c.t + 60000);
  }
  return null;
}
