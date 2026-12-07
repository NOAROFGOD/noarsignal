/* NOARSignal M1 engine — ฟังก์ชันล้วน ไม่แตะ DOM
 * หลักการ: สัญญาณของแท่งถัดไป คำนวณจากแท่งที่ "ปิดแล้ว" เท่านั้น (ไม่มี look-ahead)
 * ชนะ = แท่งถัดไปปิดทางเดียวกับสัญญาณ (close > open สำหรับ BUY) · แท่งเสมอไม่นับ */
(function (root) {
  'use strict';
  const CFG = { emaF: 8, emaS: 21, rsiP: 7, bbP: 20, bbK: 2, atrP: 14, minScore: 2.5, minAtrPct: 0.00004, warm: 40 };

  function ema(v, p) {
    const k = 2 / (p + 1), o = new Array(v.length);
    let e = v[0];
    for (let i = 0; i < v.length; i++) { e = i ? v[i] * k + e * (1 - k) : v[0]; o[i] = e; }
    return o;
  }
  function rsi(c, p) {
    const o = new Array(c.length).fill(50);
    let ag = 0, al = 0;
    for (let i = 1; i < c.length; i++) {
      const d = c[i] - c[i - 1], g = d > 0 ? d : 0, l = d < 0 ? -d : 0;
      if (i <= p) { ag += g / p; al += l / p; } else { ag = (ag * (p - 1) + g) / p; al = (al * (p - 1) + l) / p; }
      if (i >= p) o[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
    }
    return o;
  }
  function atr(cs, p) {
    const o = new Array(cs.length).fill(0);
    let a = 0;
    for (let i = 0; i < cs.length; i++) {
      const tr = i ? Math.max(cs[i].h - cs[i].l, Math.abs(cs[i].h - cs[i - 1].c), Math.abs(cs[i].l - cs[i - 1].c)) : cs[i].h - cs[i].l;
      a = i < p ? (a * i + tr) / (i + 1) : (a * (p - 1) + tr) / p;
      o[i] = a;
    }
    return o;
  }
  function bands(c, p, k) {
    const up = new Array(c.length).fill(Infinity), lo = new Array(c.length).fill(-Infinity);
    let s = 0, s2 = 0;
    for (let i = 0; i < c.length; i++) {
      s += c[i]; s2 += c[i] * c[i];
      if (i >= p) { s -= c[i - p]; s2 -= c[i - p] * c[i - p]; }
      if (i >= p - 1) {
        const m = s / p, sd = Math.sqrt(Math.max(0, s2 / p - m * m));
        up[i] = m + k * sd; lo[i] = m - k * sd;
      }
    }
    return { up, lo };
  }

  function build(cs) {
    const c = cs.map((x) => x.c), b = bands(c, CFG.bbP, CFG.bbK);
    return { eF: ema(c, CFG.emaF), eS: ema(c, CFG.emaS), rsi: rsi(c, CFG.rsiP), atr: atr(cs, CFG.atrP), up: b.up, lo: b.lo };
  }

  // คืน {dir: 1=BUY / -1=SELL / 0=รอ, score, lvl: 1-3}
  function signalAt(cs, ind, i) {
    if (i < CFG.warm) return { dir: 0, score: 0, lvl: 0 };
    const c = cs[i], p = cs[i - 1], a = ind.atr[i];
    if (!(a > 0) || a / c.c < CFG.minAtrPct) return { dir: 0, score: 0, lvl: 0 }; // ตลาดนิ่งเกินไป
    const body = Math.abs(c.c - c.o), up = c.c > c.o, dn = c.c < c.o;
    const tr = ind.eF[i] > ind.eS[i] ? 1 : -1, r = ind.rsi[i];
    let s = tr; // เทรนด์ EMA 8/21
    if (body >= 0.6 * a) { if (up && c.c > ind.eF[i]) s += 1; if (dn && c.c < ind.eF[i]) s -= 1; } // แท่งแรง ปิดเหนือ/ใต้ EMA เร็ว
    if (r < 20) s += 2; else if (r < 30) s += 1; else if (r > 80) s -= 2; else if (r > 70) s -= 1; // RSI สุดโต่ง
    if (ind.rsi[i - 1] < 50 && r >= 50 && tr > 0) s += 1;
    if (ind.rsi[i - 1] > 50 && r <= 50 && tr < 0) s -= 1; // RSI ตัดเส้น 50 ตามเทรนด์
    if (c.c < ind.lo[i]) s += 1.5; else if (c.c > ind.up[i]) s -= 1.5; // หลุด Bollinger
    const lw = Math.min(c.o, c.c) - c.l, uw = c.h - Math.max(c.o, c.c);
    if (lw >= 2 * body && lw >= 0.5 * a) s += 1;
    if (uw >= 2 * body && uw >= 0.5 * a) s -= 1; // ไส้เทียนปฏิเสธราคา
    if (p.c < p.o && up && c.c >= p.o && c.o <= p.c) s += 1;
    if (p.c > p.o && dn && c.c <= p.o && c.o >= p.c) s -= 1; // Engulfing
    const m = Math.abs(s);
    if (m < CFG.minScore) return { dir: 0, score: s, lvl: 0 };
    return { dir: s > 0 ? 1 : -1, score: s, lvl: m >= 5.5 ? 3 : m >= 4 ? 2 : 1 };
  }

  // ผลย้อนหลัง: สัญญาณที่แท่ง i → ผลที่แท่ง i+1 (ปิดแล้วทั้งคู่)
  function backtest(closed, ind) {
    const out = [];
    for (let i = CFG.warm; i < closed.length - 1; i++) {
      const s = signalAt(closed, ind, i);
      if (!s.dir) continue;
      const r = closed[i + 1], d = r.c - r.o;
      if (d === 0) continue;
      out.push({ i, dir: s.dir, win: (d > 0) === (s.dir > 0) });
    }
    return out;
  }
  function stats(res, n) {
    const a = res.slice(-n), w = a.filter((x) => x.win).length;
    return { n: a.length, wins: w, rate: a.length ? w / a.length : null };
  }
  // จำนวนไม้ที่แพ้ติดท้ายสุด → ไม้ถัดไป (วนกลับ 1 เมื่อครบเพดาน)
  function lossStreak(res) { let k = 0; for (let i = res.length - 1; i >= 0 && !res[i].win; i--) k++; return k; }
  function martingaleStep(res, max) { return (lossStreak(res) % max) + 1; }

  root.NoarEngine = { CFG, build, signalAt, backtest, stats, lossStreak, martingaleStep };
  if (typeof module !== 'undefined') module.exports = root.NoarEngine;
})(typeof window !== 'undefined' ? window : globalThis);
