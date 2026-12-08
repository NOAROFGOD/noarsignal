/* NOARSignal Engine v9 — M1 Scalper แนวรับ–แนวต้าน (ฟังก์ชันล้วน ไม่แตะ DOM)
 *
 * แนวคิดจากคลิป "วิธีเล่นแนวรับ-ต้าน": ลากแนวนอนจากจุดกลับตัวเดิม → ราคากลับมาแตะ/แทงทะลุไส้เทียนนิดเดียวแล้วปิดกลับ
 * → เข้าตามทิศเด้ง · SL สั้นเลยแนว · TP ได้ ≥ 1.5 เท่าของ SL
 *
 * v9 ใช้ "M1 อย่างเดียว" ไม่อิง MTF (ไม่มี H1/M15/M5, ไม่มีเทรนด์ใหญ่, ไม่มีโครงสร้าง) → ออกไม้ถี่ขึ้น
 *   โซน     : Swing pivot ของ M1 → จัดกลุ่มเป็นโซน (ต้องมี ≥ 2 จุดกลับตัวซ้อนกัน) ให้คะแนนความแข็งแรงตามจำนวนครั้ง + ความใหม่
 *   เตรียมพร้อม (PREPARE) : ปิดแท่งแล้วราคาอยู่ใกล้/ในโซน → เตือนล่วงหน้า 1 แท่ง (1 นาที) ว่าอาจมีไม้ BUY/SELL
 *   ทริกเกอร์ : แท่งที่ปิดถัดมาแตะโซน (หรือแทงไส้ทะลุแล้วปิดกลับ) + Pin bar / Engulfing / ปิดกลับเหนือโซน
 *   กฎเหล็ก  : "ต้องผ่านเตรียมพร้อมก่อนเสมอ" — จะไม่มีสัญญาณที่โผล่มาโดยไม่ได้เตือนล่วงหน้า 1 นาที
 *
 * หลักการกันโกง
 *   1) ตัดสินใจที่แท่ง M1 ที่ "ปิดแล้ว" เท่านั้น · เข้าที่ราคาเปิดของแท่งถัดไป
 *   2) Pivot ใช้ได้หลังยืนยันครบ (right bars) เท่านั้น
 *   3) ผลลัพธ์จำลองด้วย SL/TP จริงบนแท่งถัดไป · ถ้าแท่งเดียวแตะทั้ง SL และ TP นับว่าโดน SL ก่อน
 *   4) หักสเปรดเป็นหน่วย R · ถือได้ทีละ 1 ไม้ · หมดเวลาถือ = ปิดที่ราคาตลาด
 */
(function (root) {
  'use strict';
  const MIN = 60000;
  const CFG = {
    version: 'v9-M1',
    warm: 60,                 // จำนวนแท่ง M1 ขั้นต่ำก่อนเริ่มคิด
    atrP: 14,
    piv: [2, 2],              // Swing pivot M1 [ซ้าย, ขวา] — ยืนยันหลัง 2 แท่ง
    look: 360,                // ใช้ pivot ย้อนหลังกี่แท่ง
    halfLife: 200,            // pivot เก่าลง 50% ทุกกี่แท่ง
    clusterAtr: 0.7, maxZoneAtr: 1.6, padAtr: 0.12, minWidthAtr: 0.35, zoneNorm: 2.0,
    minTouches: 2,            // โซนต้องมี pivot ซ้อนกันอย่างน้อยกี่จุด
    minZone: 35,              // ความแข็งแรงโซน (0–100) ขั้นต่ำ
    nearAtr: 10,              // โซนที่ไกลกว่านี้ (ATR) ไม่นับ
    approachAtr: 1.2,         // เตรียมพร้อมเมื่อราคาห่างขอบโซนไม่เกินกี่ ATR
    touchAtr: 0.12,           // ไส้แท่งต้องลงถึงขอบโซน (+ระยะนี้)
    pierceAtr: 0.9,           // แทงไส้ทะลุขอบโซนได้ลึกสุดกี่ ATR (ลึกกว่านี้ = เบรก ไม่ใช่เด้ง)
    breakAtr: 0.3,            // ปิดต่ำกว่าขอบโซนเกินนี้ = โซนพังแล้ว
    slBufAtr: 0.15, minRiskAtr: 0.7, maxRiskAtr: 3.0,
    rr1: 1.5, rr2: 2.5, minRoomR: 1.0, oppZone: 55,   // เป้า TP1 ถูกหดให้ก่อนแนวตรงข้ามที่แข็ง (≥ oppZone) แต่ต้องเหลือ ≥ 1R
    maxHold: 30,              // ถือได้สูงสุดกี่แท่ง M1
    minScore: 45, gradeA: 62, gradeAplus: 76,
    zoneCool: 6, lossCool: 2, // ไม่เข้าโซนเดิมซ้ำภายใน 6 แท่ง · พัก 2 แท่งหลังแพ้
    killN: 10, killR: -5, killBars: 20,   // 10 ไม้ล่าสุดรวมเสียเกิน 5R → พัก 20 แท่ง
    minAtrPct: 0.00004, spikeMult: 3.5,
    spreadPct: 0.00003,       // ต้นทุนไป-กลับ เป็นสัดส่วนของราคา (0.003%)
    flipLook: 60,
    needPrep: true,           // ต้องผ่านเตรียมพร้อมก่อนออกไม้ (ปิดไม่ได้ในแอป — ใช้ปิดเฉพาะเทียบใน backtest)
  };

  /* ---------- indicators ---------- */
  function ema(v, p) {
    const k = 2 / (p + 1), o = new Array(v.length);
    let e = v.length ? v[0] : 0;
    for (let i = 0; i < v.length; i++) { e = i ? v[i] * k + e * (1 - k) : v[0]; o[i] = e; }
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
  // Swing pivot แบบ fractal · ยืนยันที่แท่ง j+R (ก่อนหน้านั้นยังไม่รู้)
  function pivots(d, L, R) {
    const hi = [], lo = [];
    for (let j = L; j < d.length - R; j++) {
      let isH = true, isL = true;
      for (let k = 1; k <= L && (isH || isL); k++) { if (d[j - k].h >= d[j].h) isH = false; if (d[j - k].l <= d[j].l) isL = false; }
      for (let k = 1; k <= R && (isH || isL); k++) { if (d[j + k].h > d[j].h) isH = false; if (d[j + k].l < d[j].l) isL = false; }
      if (isH) hi.push({ j, c: j + R, p: d[j].h });
      if (isL) lo.push({ j, c: j + R, p: d[j].l });
    }
    return { hi, lo };
  }
  function nConf(arr, ptr) {
    let a = 0, b = arr.length;
    while (a < b) { const m = (a + b) >> 1; if (arr[m].c <= ptr) a = m + 1; else b = m; }
    return a;
  }

  // data = { m1 } (ฟิลด์อื่นถูกเมิน — v9 ไม่ใช้ MTF)
  function prepare(data, opts) {
    const d = data.m1, o = opts || {}, a = atr(d, CFG.atrP);
    return { d, atr: a, atrSlow: ema(a, 100), piv: pivots(d, CFG.piv[0], CFG.piv[1]), kind: o.kind || 'crypto', zc: {} };
  }

  /* ---------- โซน S/R จาก M1 ---------- */
  function buildZones(ctx, i) {
    const a = ctx.atr[i], d = ctx.d, px = d[i].c;
    if (!(a > 0)) return [];
    const items = [], jmin = i - CFG.look, lim = CFG.nearAtr * a;
    for (const arr of [ctx.piv.hi, ctx.piv.lo]) {
      const n = nConf(arr, i);
      for (let q = n - 1; q >= 0 && arr[q].j >= jmin; q--) if (Math.abs(arr[q].p - px) <= lim) items.push({ p: arr[q].p, j: arr[q].j });
    }
    items.sort((x, y) => x.p - y.p);
    const zones = [], tol = CFG.clusterAtr * a;
    let grp = [];
    const flush = () => {
      if (!grp.length) return;
      let lo = grp[0].p, hi = grp[grp.length - 1].p, raw = 0;
      for (const g of grp) raw += Math.pow(0.5, (i - g.j) / CFG.halfLife);
      lo -= CFG.padAtr * a; hi += CFG.padAtr * a;
      if (hi - lo < CFG.minWidthAtr * a) { const m = (hi + lo) / 2; lo = m - CFG.minWidthAtr * a / 2; hi = m + CFG.minWidthAtr * a / 2; }
      const z = { lo, hi, mid: (lo + hi) / 2, touches: grp.length, strength: Math.round(100 * (1 - Math.exp(-raw / CFG.zoneNorm))), flip: 0 };
      if (z.touches >= CFG.minTouches && z.strength >= CFG.minZone) {
        // Flip: ปิดข้ามโซนในช่วงล่าสุด → +1 กลายเป็นแนวรับ · −1 กลายเป็นแนวต้าน
        let last = 0, fl = 0;
        for (let j = Math.max(0, i - CFG.flipLook); j <= i; j++) {
          const c = d[j].c, side = c > z.hi ? 1 : c < z.lo ? -1 : 0;
          if (!side) continue;
          if (last && side !== last) fl = side;
          last = side;
        }
        z.flip = fl;
        zones.push(z);
      }
      grp = [];
    };
    for (const it of items) {
      if (grp.length && (it.p - grp[grp.length - 1].p > tol || it.p - grp[0].p > CFG.maxZoneAtr * a)) flush();
      grp.push(it);
    }
    flush();
    return zones;
  }
  function zonesAt(ctx, i) {
    let z = ctx.zc[i];
    if (!z) {
      z = ctx.zc[i] = buildZones(ctx, i);
      delete ctx.zc[i - 4];
      if (Object.keys(ctx.zc).length > 12) ctx.zc = { [i]: z };
    }
    return z;
  }

  /* ---------- ตัวช่วย ---------- */
  const mirror = (b) => ({ o: -b.o, h: -b.l, l: -b.h, c: -b.c });
  const barOf = (d, j, dir) => (dir > 0 ? d[j] : mirror(d[j]));
  const mzone = (z, dir) => (dir > 0 ? { z, lo: z.lo, hi: z.hi, mid: z.mid, flip: z.flip === 1 } : { z, lo: -z.hi, hi: -z.lo, mid: -z.mid, flip: z.flip === -1 });
  const nope = (status, info) => ({ dir: 0, status, info: info || null, why: [], score: 0, lvl: 0 });
  const busy = (st, zmid, a, bar) => { for (const l of st.zoneLast) if (bar - l.i < CFG.zoneCool && Math.abs(l.zmid - zmid) < 0.5 * a) return true; return false; };

  // ตัวกรองสภาพตลาด · bar = แท่งที่จะใช้ตัดสิน (ใช้ร่วมกันระหว่าง "เตรียมพร้อม" กับ "สัญญาณ")
  function gate(ctx, i, st, bar) {
    const c = ctx.d[i], a = ctx.atr[i];
    if (i < CFG.warm || !(a > 0)) return 'warm';
    if (a / c.c < CFG.minAtrPct) return 'quiet';
    if (a > CFG.spikeMult * ctx.atrSlow[i]) return 'wild';
    if (ctx.kind === 'fx') { const hr = new Date(c.t + MIN).getUTCHours(); if (hr === 21 || hr === 22) return 'rollover'; }
    if (bar < st.killUntil) return 'kill';
    if (bar < st.coolUntil) return 'cool';
    return null;
  }

  /* ---------- เตรียมพร้อม: ปิดแท่ง i แล้วราคาอยู่ใกล้/ในโซน → แท่ง i+1 (1 นาทีถัดไป) อาจออกไม้ ---------- */
  function prepDir(ctx, i, dir, zones, st) {
    const d = ctx.d, a = ctx.atr[i], c = barOf(d, i, dir), p1 = barOf(d, i - 1, dir), p2 = barOf(d, i - 2, dir);
    let best = null;
    for (const z of zones) {
      const q = mzone(z, dir);
      if (c.c < q.mid) continue;                                          // BUY ต้องปิดอยู่เหนือกลางโซนแนวรับ
      if (Math.min(c.c, p1.c, p2.c) < q.lo - CFG.breakAtr * a) continue;  // โซนพังแล้ว
      const dist = c.c - q.hi;
      if (dist > CFG.approachAtr * a) continue;                           // ยังไกลเกิน
      if (busy(st, z.mid, a, i + 1)) continue;
      const pr = z.strength + (q.flip ? 6 : 0) - Math.max(0, dist) / a * 8;
      if (!best || pr > best.pr) best = { pr, q, dist };
    }
    return best;
  }
  function prepAt(ctx, i, st) {
    st = st || { zoneLast: [], coolUntil: 0, killUntil: 0 };
    if (i < CFG.warm) return null;
    if (gate(ctx, i, st, i + 1)) return null;
    const zones = zonesAt(ctx, i), a = ctx.atr[i];
    let best = null;
    for (const dir of [1, -1]) {
      const r = prepDir(ctx, i, dir, zones, st);
      if (r && (!best || r.pr > best.pr)) best = { dir, pr: r.pr, zone: { lo: dir > 0 ? r.q.lo : -r.q.hi, hi: dir > 0 ? r.q.hi : -r.q.lo, mid: r.q.z.mid, strength: r.q.z.strength, touches: r.q.z.touches, flip: r.q.flip }, dist: r.dist / a };
    }
    return best ? { dir: best.dir, zone: best.zone, dist: best.dist, bar: ctx.d[i].t + MIN } : null;
  }

  /* ---------- ทริกเกอร์ + แผนเทรดของทิศหนึ่ง (ทำงานในพื้นที่กระจกเงา: BUY เสมอ) ---------- */
  function evalDir(ctx, i, dir, zones, st) {
    const d = ctx.d, a = ctx.atr[i], cur = barOf(d, i, dir), p1 = barOf(d, i - 1, dir), p2 = barOf(d, i - 2, dir), px = cur.c;
    const rng = cur.h - cur.l, body = cur.c - cur.o, lw = Math.min(cur.o, cur.c) - cur.l, bull = cur.c > cur.o;
    let cand = null;
    for (const z of zones) {
      const q = mzone(z, dir);
      if (cur.l > q.hi + CFG.touchAtr * a) continue;                       // ยังไม่แตะโซน
      if (cur.l < q.lo - CFG.pierceAtr * a) continue;                      // ทะลุลึกเกิน = เบรก
      if (Math.min(p1.c, p2.c) < q.lo - CFG.breakAtr * a) continue;        // เพิ่งเบรกลงมา
      if (px < q.mid) continue;                                            // ปิดไม่กลับเหนือกลางโซน
      if (busy(st, z.mid, a, i)) continue;
      const pr = z.strength + (q.flip ? 6 : 0);
      if (!cand || pr > cand.pr) cand = { pr, q };
    }
    if (!cand) return null;
    const q = cand.q;
    const pin = bull && rng >= 0.4 * a && lw >= 0.4 * rng && cur.c >= cur.l + 0.55 * rng;
    const engulf = bull && p1.c < p1.o && cur.c >= p1.o && body >= 0.25 * a;
    const reclaim = bull && p1.c <= q.hi && cur.c > q.hi && body >= 0.25 * a;
    if (!(pin || engulf || reclaim)) return { miss: 'trigger', q };
    const trigName = engulf ? 'Engulfing' : pin ? 'Pin bar' : 'ปิดกลับเหนือแนว';
    const sweep = cur.l < q.lo;                                            // แทงไส้ทะลุแนวแล้วปิดกลับ (Liquidity sweep)
    let sl = Math.min(q.lo, cur.l) - CFG.slBufAtr * a, risk = px - sl;
    const minRisk = CFG.minRiskAtr * a;
    if (risk < minRisk) { sl = px - minRisk; risk = minRisk; }
    if (risk > CFG.maxRiskAtr * a) return { miss: 'wide', q };
    let oppLo = Infinity;
    for (const z of zones) { if (z.strength < CFG.oppZone) continue; const o = mzone(z, dir); if (o.lo > px + 0.2 * risk && o.lo < oppLo) oppLo = o.lo; }
    const room = oppLo - px - 0.1 * a;
    if (room < CFG.minRoomR * risk) return { miss: 'noroom', q };
    const tp1 = px + Math.min(CFG.rr1 * risk, room);
    let tp2 = px + CFG.rr2 * risk;
    if (isFinite(oppLo)) tp2 = Math.min(tp2, Math.max(tp1, oppLo - 0.1 * a));
    const rrEff = (tp1 - px) / risk;
    const trigPts = (engulf ? 20 : pin ? 18 : 14) + (pin && engulf ? 4 : 0) + (reclaim && (pin || engulf) ? 2 : 0);
    const parts = {
      zone: Math.round(q.z.strength * 0.4), trig: trigPts, sweep: sweep ? 8 : 0, flip: q.flip ? 6 : 0,
      room: isFinite(oppLo) ? Math.round(Math.min(1, (room / risk - CFG.minRoomR) / 1.5) * 10) : 10, touches: q.z.touches >= 3 ? 4 : 0,
    };
    const score = parts.zone + parts.trig + parts.sweep + parts.flip + parts.room + parts.touches;
    return { q, px, sl, risk, tp1, tp2, rrEff, trigName, sweep, parts, score, trigger: true };
  }

  /* ---------- M1: ตัดสินใจที่แท่งปิด i ---------- */
  function signalAt(ctx, i, st) {
    st = st || { zoneLast: [], coolUntil: 0, killUntil: 0 };
    const d = ctx.d, c = d[i];
    const g = gate(ctx, i, st, i);
    if (g) return nope(g);
    const a = ctx.atr[i], zones = zonesAt(ctx, i), info = { a, price: c.c, sup: null, res: null };
    for (const z of zones) {
      if (Math.abs(z.mid - c.c) > CFG.nearAtr * a) continue;
      if (z.mid < c.c) { if (!info.sup || z.mid > info.sup.mid) info.sup = z; } else if (!info.res || z.mid < info.res.mid) info.res = z;
    }
    if (!zones.length) return nope('nozone', info);
    const pv = CFG.needPrep ? prepAt(ctx, i - 1, st) : null;   // สิ่งที่หน้าจอเตือนไว้เมื่อแท่งที่แล้ว (ฟังก์ชันเดียวกับที่แอปแสดง)
    let best = null, why = 'nozone';
    for (const dir of [1, -1]) {
      const r = evalDir(ctx, i, dir, zones, st);
      if (!r) continue;
      if (r.miss) { why = r.miss; continue; }
      // กฎเหล็ก: แท่งก่อนหน้าต้องอยู่ในสถานะ "เตรียมพร้อม" ทิศเดียวกัน ที่โซนเดียวกัน
      if (CFG.needPrep) {
        if (!pv || pv.dir !== dir || Math.abs(pv.zone.mid - r.q.z.mid) > 0.7 * a) { why = 'noprep'; continue; }
      }
      if (r.score < CFG.minScore) { why = 'lowscore'; continue; }
      if (!best || r.score > best.r.score) best = { dir, r };
    }
    if (!best) return nope(why, info);
    const { dir, r } = best, back = (v) => (dir > 0 ? v : -v), score = r.score;
    const lvl = score >= CFG.gradeAplus ? 3 : score >= CFG.gradeA ? 2 : 1;
    const zlo = Math.min(back(r.q.lo), back(r.q.hi)), zhi = Math.max(back(r.q.lo), back(r.q.hi));
    const whyL = [(dir > 0 ? 'แนวรับ ' : 'แนวต้าน ') + r.q.z.touches + ' จุด', r.trigName];
    if (r.sweep) whyL.push('แทงไส้แล้วปิดกลับ'); if (r.q.flip) whyL.push('Flip รีเทสต์');
    return {
      dir, status: 'signal', info, why: whyL, score, conf: Math.min(99, score), grade: lvl === 3 ? 'A+' : lvl === 2 ? 'A' : 'B', lvl, parts: r.parts,
      setup: r.q.flip ? (dir > 0 ? 'รีเทสต์แนวที่กลายเป็นแนวรับ' : 'รีเทสต์แนวที่กลายเป็นแนวต้าน') : r.sweep ? (dir > 0 ? 'แทงไส้ใต้แนวรับ แล้วเด้งกลับ' : 'แทงไส้เหนือแนวต้าน แล้วย่อกลับ') : (dir > 0 ? 'เด้งจากแนวรับ' : 'ปฏิเสธแนวต้าน'),
      trigger: r.trigName, entry: back(r.px), sl: back(r.sl), tp1: back(r.tp1), tp2: back(r.tp2), risk: r.risk, rr1: r.rrEff,
      zone: { lo: zlo, hi: zhi, mid: (zlo + zhi) / 2, strength: r.q.z.strength, flip: r.q.flip, touches: r.q.z.touches },
      i, bar: c.t + MIN,
    };
  }

  /* ---------- จำลองผลไม้: เข้าที่ open ของแท่งถัดไป ---------- */
  function simulate(d, i, s) {
    const n = d.length, dir = s.dir, e = d[i + 1].o, riskA = dir * (e - s.sl);
    if (!(riskA > 0.4 * s.risk) || riskA > 1.6 * s.risk || dir * (s.tp1 - e) <= 0) return { skip: true };   // ราคาเปิดหนีแผนไปแล้ว
    const cost = CFG.spreadPct * Math.abs(e) / riskA, end = Math.min(n - 1, i + CFG.maxHold);
    const fin = (j, kind, r) => ({ exitI: j, exitT: d[j].t + MIN, kind, r, win: r > 0, entry: e, riskA });
    for (let j = i + 1; j <= end; j++) {
      const b = d[j];
      if (dir > 0 ? b.l <= s.sl : b.h >= s.sl) return fin(j, 'sl', -1 - cost);                  // ชน SL ก่อนเสมอถ้าแตะทั้งคู่
      if (dir > 0 ? b.h >= s.tp1 : b.l <= s.tp1) return fin(j, 'tp1', dir * (s.tp1 - e) / riskA - cost);
    }
    if (i + CFG.maxHold <= n - 1) return fin(end, 'time', dir * (d[end].c - e) / riskA - cost);
    return { open: true, entry: e, riskA };
  }
  // ตรวจไม้ที่ยังเปิดอยู่กับแท่งที่กำลังวิ่ง (ยังไม่ปิด) เพื่อแสดงผลสดในแอป
  function liveCheck(t, bar) {
    if (!t || !bar) return { state: 'open', r: 0 };
    const dir = t.dir, ra = t.riskA || t.risk;
    if (dir > 0 ? bar.l <= t.sl : bar.h >= t.sl) return { state: 'sl', r: -1 };
    if (dir > 0 ? bar.h >= t.tp1 : bar.l <= t.tp1) return { state: 'tp1', r: dir * (t.tp1 - t.entryFill) / ra };
    return { state: 'open', r: dir * (bar.c - t.entryFill) / ra };
  }

  // ย้อนดูทุกแท่ง → ไม้ที่จบแล้ว (res) · สัญญาณของแท่งล่าสุด (last) · เตรียมพร้อมสำหรับแท่งถัดไป (prep) · ไม้ที่ยังถืออยู่ (open)
  function analyze(ctx) {
    const d = ctx.d, n = d.length, res = [], st = { zoneLast: [], coolUntil: 0, killUntil: 0 };
    let last = nope('warm'), open = null, prep = null;
    for (let i = CFG.warm; i < n; i++) {
      const s = signalAt(ctx, i, st);
      if (i === n - 1) { last = s; if (!s.dir) prep = prepAt(ctx, i, st); break; }
      if (!s.dir) continue;
      const sim = simulate(d, i, s);
      if (sim.skip) continue;
      if (sim.open) { open = Object.assign({}, s, { entryFill: sim.entry, riskA: sim.riskA, entryT: d[i + 1].t }); break; }
      res.push({ i, t: d[i + 1].t, dir: s.dir, win: sim.win, r: sim.r, kind: sim.kind, exitI: sim.exitI, exitT: sim.exitT, lvl: s.lvl, grade: s.grade, conf: s.conf,
        entry: sim.entry, sl: s.sl, tp1: s.tp1, tp2: s.tp2, setup: s.setup, zmid: s.zone.mid });
      st.zoneLast.push({ i: sim.exitI, zmid: s.zone.mid });
      if (st.zoneLast.length > 12) st.zoneLast.shift();
      if (!sim.win) st.coolUntil = sim.exitI + CFG.lossCool;
      if (res.length >= CFG.killN) {
        let sum = 0; for (let j = res.length - CFG.killN; j < res.length; j++) sum += res[j].r;
        if (sum < CFG.killR) st.killUntil = sim.exitI + CFG.killBars;
      }
      i = sim.exitI;   // ถือได้ทีละไม้: ข้ามไปหลังไม้จบ
    }
    if (open && last.status === 'warm') last = nope('open');
    return { res, last, prep, open, cooled: last.status === 'kill' || last.status === 'cool', status: st };
  }

  /* ---------- สรุปผล ---------- */
  function stats(res, n) {
    const a = n ? res.slice(-n) : res, w = a.filter((x) => x.win), l = a.filter((x) => !x.win);
    const gw = w.reduce((s, x) => s + x.r, 0), gl = -l.reduce((s, x) => s + x.r, 0);
    let eq = 0, pk = 0, dd = 0;
    for (const x of a) { eq += x.r; pk = Math.max(pk, eq); dd = Math.max(dd, pk - eq); }
    const b = a.filter((x) => x.dir > 0), s = a.filter((x) => x.dir < 0);
    return {
      n: a.length, wins: w.length, losses: l.length, rate: a.length ? w.length / a.length : null,
      sumR: eq, avgR: a.length ? eq / a.length : null, pf: gl > 0 ? gw / gl : (gw > 0 ? Infinity : null), maxDD: dd,
      buy: { n: b.length, w: b.filter((x) => x.win).length }, sell: { n: s.length, w: s.filter((x) => x.win).length },
    };
  }
  function lossStreak(res) { let k = 0; for (let i = res.length - 1; i >= 0 && !res[i].win; i--) k++; return k; }
  function maxStreak(res) { let m = 0, k = 0; for (const r of res) { k = r.win ? 0 : k + 1; if (k > m) m = k; } return m; }

  function run(data, opts) { const ctx = prepare(data, opts); return Object.assign({ ctx }, analyze(ctx)); }

  root.NoarEngine = { CFG, prepare, signalAt, prepAt, analyze, simulate, liveCheck, stats, lossStreak, maxStreak, zonesAt, run };
  if (typeof module !== 'undefined') module.exports = root.NoarEngine;
})(typeof window !== 'undefined' ? window : globalThis);
