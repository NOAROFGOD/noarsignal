/* NOARSignal Engine v14 — M1 Support/Resistance scalper + บริบท SMC/ICT แบบเบา (ฟังก์ชันล้วน ไม่แตะ DOM)
 * v14: คะแนนเพิ่ม 3 ปัจจัยอิสระ (เทรนด์ M15 ที่สร้างจาก M1 ปิดแล้ว · Premium/Discount · Killzone) · บันทึกบริบทตอนตัดสินใจ (feature/signature) ·
 *       simulate เก็บ MFE/MAE/สลิป/ไม้กำกวม · analyze คืน near-miss, blocked (พร้อมผลสมมติ), skips เพื่อให้ journal.js บันทึกก่อนเก็บสถิติ
 * โซน  : Swing pivot M1 → จัดกลุ่มเป็นโซน (≥2 จุด หรือจุดเดียวที่ราคาเด้งหนีแรง) · คะแนนตามจำนวนครั้ง/ความใหม่ · ตรวจ Flip
 * เข้าไม้: แท่ง M1 ปิดแล้วแตะ/แทงไส้ผ่านโซนแล้วปิดกลับ (Pin / Engulfing / ปิดกลับเหนือแนว / แท่งเด้ง) → เข้าที่ open แท่งถัดไป ทันที ไม่ต้องรอเตรียมพร้อม
 * PREPARE: คำเตือนล่วงหน้า 1 แท่งสำหรับหน้าจอเท่านั้น ไม่ใช่เงื่อนไขออกไม้
 * กันโกง: ตัดสินที่แท่งปิดเท่านั้น · pivot ใช้ได้หลังยืนยัน · แท่งเดียวแตะ SL+TP = SL ก่อน · หักสเปรดเป็น R · ถือทีละ 1 ไม้
 */
(function (root) {
  'use strict';
  const MIN = 900000;   // ความยาว 1 แท่ง = M15
  const CFG = {
    version: 'v25-M15',
    warm: 50, atrP: 14,
    piv: [2, 1],              // Swing pivot [ซ้าย, ขวา] — ยืนยันหลัง 1 แท่ง
    look: 300, halfLife: 160,
    clusterAtr: 0.7, maxZoneAtr: 1.6, padAtr: 0.12, minWidthAtr: 0.35, zoneNorm: 2.0,
    minTouches: 2, bigMoveAtr: 1.6, bigMoveLen: 8,   // โซนต้องมี ≥2 pivot หรือ pivot เดียวที่ราคาเด้งหนี ≥ 1.6 ATR ใน 8 แท่ง
    minZone: 25, nearAtr: 10,
    touchAtr: 0.15, pierceAtr: 0.9, breakAtr: 0.3,
    slBufAtr: 0.15, minRiskAtr: 0.7, maxRiskAtr: 3.0,
    rr1: 0.5, rr2: 1.0, minRoomR: 0.5, oppZone: 55,
    stallBars: 8, giveBack: 0.5,   // หลังถึง TP1: ไม่ทำจุดใหม่กี่แท่ง / ย่อกลับเหลือกี่ส่วนของระยะ TP1 จึงปิด
    maxHold: 20,
    maxCostR: 0.25,            // v23: ข้ามไม้ที่ต้นทุน (สเปรด+ค่าธรรมเนียม) กินเกิน X R ของระยะ SL · 0 = ปิด
    trendOnly: false, beAt: 0, dayStopR: -6, minScore: 55, gradeA: 65, gradeAplus: 75,   // v20: ไม่บังคับตามเทรนด์ (สวนเทรนด์โดนหักคะแนนแทน) · ตัดไม้ที่คะแนนต่ำด้วย minScore 55
    zoneCool: 2, lossCool: 0,
    killN: 10, killR: -5, killBars: 20,
    minAtrPct: 0.00004, spikeMult: 3.5, spreadPct: 0.00003, flipLook: 60,
    approachAtr: 1.2,         // PREPARE: ราคาห่างขอบโซนไม่เกินกี่ ATR
    // ---- v14: บริบท (ยังไม่ผ่านการ tune กับข้อมูลจริง — ค่าตั้งต้นเชิงอนุรักษ์ ปรับหลังมีข้อมูลที่บันทึกไว้พอ) ----
    biasEma: 20, biasSlopeN: 3, biasSlopeAtr: 0.5,   // เทรนด์: EMA20 ของแท่ง M15 ที่ปิดแล้ว (รวมจาก M1) · เอียงใน 3 แท่ง ≥ 1 ATR(M1)
    wBiasWith: 6, wBiasAgainst: -15,                  // ตามเทรนด์ +6 · สวนเทรนด์ −8 · เป็นกลาง 0 (ปัจจัยแบบ soft ไม่ใช่ตัวบล็อก)
    pdLook: 240, pdFav: 0.4, pdUnfav: 0.6, wPdFav: 0, wPdUnfav: 0,   // Premium/Discount ของช่วง 240 แท่ง M1 — บันทึกอย่างเดียว (น้ำหนัก 0): ตรวจแล้วขัดกับปัจจัยเทรนด์ (ไม้ตามเทรนด์เกือบทั้งหมดอยู่ฝั่ง "ไม่ได้เปรียบ" จึงหักล้างกัน) รอข้อมูลจริงก่อนให้คะแนน
    kzLon: [7, 10], kzNy: [12, 15], wKz: 3,          // Killzone (UTC · ไม่ปรับ DST) +3
    // v22: SL คงที่เป็น "จุด" (point โบรกเกอร์ = 10^-ทศนิยมราคา) · TP1 ยืดหยุ่นตามโครงสร้าง = ระยะถึงโซนตรงข้ามที่ใกล้สุด ขั้นต่ำ tpMin สูงสุด tpMax (ไม่มีโซน = noTp) · ห้องถึงโซนน้อยกว่า minRoom = ข้ามไม้ · TP2/TP3 = ทวีคูณของ TP1 · ใช้เมื่อ prepare ส่ง opts.point
    fixedPts: { sl: 1000, tp1: 500, tp2: 1000, minRoom: 200, hold: 40 },
    effLook: 30, effTrend: 0.35, effRange: 0.15, volHi: 1.5, volLo: 0.7,   // จัดหมวด regime เพื่อบันทึกอย่างเดียว ไม่มีผลต่อคะแนน
  };
  // แฮชของค่าตั้ง (FNV-1a) ใช้ติดป้ายทุกระเบียนใน journal — แก้ CFG แล้วแฮชเปลี่ยน แยกข้อมูลคนละชุดได้
  function cfgHash() {
    const o = Object.assign({}, CFG); delete o.version;
    const t = JSON.stringify(o, Object.keys(o).sort());
    let h = 0x811c9dc5;
    for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, '0');
  }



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

  // รวม M1 → M15 (จากแท่ง M1 ที่มีเท่านั้น ไม่ใช้ฟีดอื่น) · ptr[i] = แท่ง M15 ล่าสุดที่ "ปิดแล้ว" ณ เวลาปิดของแท่ง M1 ที่ i (ไม่เคยแตะแท่งที่กำลังก่อตัว)
  function buildM15(d) {
    const B = 4 * MIN, bars = [];
    for (let i = 0; i < d.length; i++) {
      const b = Math.floor(d[i].t / B), x = bars[bars.length - 1];
      if (!x || x.b !== b) bars.push({ b, c: d[i].c });
      else x.c = d[i].c;
    }
    const e = ema(bars.map((x) => x.c), CFG.biasEma), ptr = new Int32Array(d.length);
    let k = -1;
    for (let i = 0; i < d.length; i++) {
      const tc = d[i].t + MIN;
      while (k + 1 < bars.length && (bars[k + 1].b + 1) * B <= tc) k++;
      ptr[i] = k;
    }
    return { bars, ema: e, ptr };
  }

  // data = { m1 } (ฟิลด์อื่นถูกเมิน — ไม่ใช้ MTF จากฟีดภายนอก)
  function prepare(data, opts) {
    const d = data.m1, o = opts || {}, a = atr(d, CFG.atrP);
    return { d, atr: a, atrSlow: ema(a, 100), piv: pivots(d, CFG.piv[0], CFG.piv[1]), kind: o.kind || 'crypto', point: o.point > 0 ? o.point : 0, zc: {}, m15: buildM15(d) };
  }

  /* ---------- v14: บริบท ณ แท่งตัดสินใจ i (ใช้เฉพาะแท่งปิดถึง i) ---------- */
  function biasAt(ctx, i) {
    const m = ctx.m15, k = m.ptr[i], n = CFG.biasSlopeN;
    if (k < CFG.biasEma + n) return 0;
    const slope = m.ema[k] - m.ema[k - n], thr = CFG.biasSlopeAtr * ctx.atr[i], c = m.bars[k].c;
    return c > m.ema[k] && slope > thr ? 1 : c < m.ema[k] && slope < -thr ? -1 : 0;
  }
  function ctxFeat(ctx, i) {
    const d = ctx.d, a = ctx.atr[i], px = d[i].c;
    const hr = Math.floor((d[i].t + MIN) / 3600000) % 24;
    const ss = hr >= CFG.kzLon[0] && hr < CFG.kzLon[1] ? 'LON' : hr >= CFG.kzNy[0] && hr < CFG.kzNy[1] ? 'NY' : hr < 7 ? 'ASIA' : 'OFF';
    let hi = -Infinity, lo = Infinity;
    for (let j = Math.max(0, i - CFG.pdLook + 1); j <= i; j++) { if (d[j].h > hi) hi = d[j].h; if (d[j].l < lo) lo = d[j].l; }
    const pos = hi > lo ? (px - lo) / (hi - lo) : 0.5;
    let net = 0, path = 0; const j0 = Math.max(1, i - CFG.effLook + 1);
    for (let j = j0; j <= i; j++) path += Math.abs(d[j].c - d[j - 1].c);
    net = Math.abs(d[i].c - d[j0 - 1].c);
    const eff = path > 0 ? net / path : 0, vr = ctx.atrSlow[i] > 0 ? a / ctx.atrSlow[i] : 1;
    return {
      ss, hr, pos, bias: biasAt(ctx, i), eff,
      reg: eff >= CFG.effTrend ? 'trend' : eff <= CFG.effRange ? 'range' : 'mix',
      vol: vr >= CFG.volHi ? 'hi' : vr <= CFG.volLo ? 'lo' : 'norm', vr, atr: a, atrPct: px > 0 ? a / px : 0,
    };
  }

  /* ---------- โซน S/R จาก M1 ---------- */
  function buildZones(ctx, i) {
    const a = ctx.atr[i], d = ctx.d, px = d[i].c;
    if (!(a > 0)) return [];
    const items = [], jmin = i - CFG.look, lim = CFG.nearAtr * a;
    for (const arr of [ctx.piv.hi, ctx.piv.lo]) {
      const n = nConf(arr, i);
      const hi = arr === ctx.piv.hi;
      for (let q = n - 1; q >= 0 && arr[q].j >= jmin; q--) {
        const v = arr[q];
        if (Math.abs(v.p - px) > lim) continue;
        let dep = 0;   // ราคาเด้งหนีจากจุดนี้แรงแค่ไหน (ใช้แท่งถึง i เท่านั้น)
        for (let k = v.j + 1; k <= i && k <= v.j + CFG.bigMoveLen; k++) dep = Math.max(dep, hi ? v.p - d[k].l : d[k].h - v.p);
        items.push({ p: v.p, j: v.j, big: dep >= CFG.bigMoveAtr * a });
      }
    }
    items.sort((x, y) => x.p - y.p);
    const zones = [], tol = CFG.clusterAtr * a;
    let grp = [];
    const flush = () => {
      if (!grp.length) return;
      let lo = grp[0].p, hi = grp[grp.length - 1].p, raw = 0;
      let big = false;
      for (const g of grp) { raw += Math.pow(0.5, (i - g.j) / CFG.halfLife) * (g.big ? 1.5 : 1); big = big || g.big; }
      lo -= CFG.padAtr * a; hi += CFG.padAtr * a;
      if (hi - lo < CFG.minWidthAtr * a) { const m = (hi + lo) / 2; lo = m - CFG.minWidthAtr * a / 2; hi = m + CFG.minWidthAtr * a / 2; }
      const z = { lo, hi, mid: (lo + hi) / 2, touches: grp.length, strength: Math.round(100 * (1 - Math.exp(-raw / CFG.zoneNorm))), flip: 0 };
      if ((z.touches >= CFG.minTouches || big) && z.strength >= CFG.minZone) {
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
  const nope = (status, info, near) => ({ dir: 0, status, info: info || null, why: [], score: 0, lvl: 0, near: near || null });
  const busy = (st, zmid, a, bar) => { for (const l of st.zoneLast) if (bar - l.i < CFG.zoneCool && Math.abs(l.zmid - zmid) < 0.5 * a) return true; return false; };

  // ตัวกรองสภาพตลาด · bar = แท่งที่จะใช้ตัดสิน (ใช้ร่วมกันระหว่าง "เตรียมพร้อม" กับ "สัญญาณ")
  function gate(ctx, i, st, bar) {
    const c = ctx.d[i], a = ctx.atr[i];
    if (i < CFG.warm || !(a > 0)) return 'warm';
    if (a / c.c < CFG.minAtrPct) return 'quiet';
    if (a > CFG.spikeMult * ctx.atrSlow[i]) return 'wild';
    if (ctx.kind === 'fx') { const hr = new Date(c.t + MIN).getUTCHours(); if (hr === 21 || hr === 22) return 'rollover'; }
    if (st.stopDay === Math.floor((c.t + MIN) / 86400000)) return 'daily';   // ขาดทุนถึงเพดานรายวัน (UTC)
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
    const bounce = bull && body >= 0.2 * a && cur.l <= q.hi && cur.c >= q.mid;
    if (!(pin || engulf || reclaim || bounce)) return { miss: 'trigger', q };
    const trigName = engulf ? 'Engulfing' : pin ? 'Pin bar' : reclaim ? 'ปิดกลับเหนือแนว' : 'แท่งเด้งจากแนว';
    const sweep = cur.l < q.lo;                                            // แทงไส้ทะลุแนวแล้วปิดกลับ (Liquidity sweep)
    const FP = ctx.point > 0 ? CFG.fixedPts : null;   // ระยะคงที่เป็นจุด
    let sl = Math.min(q.lo, cur.l) - CFG.slBufAtr * a, risk = px - sl;
    if (FP) { risk = FP.sl * ctx.point; sl = px - risk; }
    else {
      const minRisk = CFG.minRiskAtr * a;
      if (risk < minRisk) { sl = px - minRisk; risk = minRisk; }
      if (risk > CFG.maxRiskAtr * a) return { miss: 'wide', q };
    }
    if (CFG.maxCostR > 0 && CFG.spreadPct * Math.abs(px) / risk > CFG.maxCostR) return { miss: 'cost', q };
    let oppLo = Infinity;
    for (const z of zones) { if (z.strength < CFG.oppZone) continue; const o = mzone(z, dir); if (o.lo > px + 0.2 * risk && o.lo < oppLo) oppLo = o.lo; }
    const room = oppLo - px - 0.1 * a;
    if (room < (FP ? FP.minRoom * ctx.point : CFG.minRoomR * risk)) return { miss: 'noroom', q };
    const tp1 = px + (FP ? FP.tp1 * ctx.point : CFG.rr1 * risk), tp2 = px + (FP ? FP.tp2 * ctx.point : CFG.rr2 * risk), tp3 = null;
    const rrEff = (tp1 - px) / risk;
    const trigPts = (engulf ? 20 : pin ? 18 : reclaim ? 14 : 10) + (pin && engulf ? 4 : 0) + (reclaim && (pin || engulf) ? 2 : 0);
    // v14: 3 ปัจจัยบริบทที่เป็นอิสระจากกัน (ไม่นับซ้ำกับโซน/ทริกเกอร์) — เป็นคะแนน soft ไม่ใช่ตัวบล็อก
    const F = ctxFeat(ctx, i), posD = dir > 0 ? F.pos : 1 - F.pos;           // มุมกระจก: ต่ำ = discount (BUY) / premium (SELL)
    const biasRel = F.bias === 0 ? 0 : F.bias === dir ? 1 : -1;
    const pd = posD <= CFG.pdFav ? 'fav' : posD >= CFG.pdUnfav ? 'unf' : 'mid';
    const bd = body / a, disp = bd >= 0.8 ? 's' : bd >= 0.3 ? 'm' : 'w';
    const trigCode = engulf ? 'ENG' : pin ? 'PIN' : reclaim ? 'RCL' : 'BNC';
    const parts = {
      zone: Math.round(q.z.strength * 0.4), trig: trigPts, sweep: sweep ? 8 : 0, flip: q.flip ? 6 : 0,
      room: isFinite(oppLo) ? Math.round(Math.min(1, (room / risk - CFG.minRoomR) / 1.5) * 10) : 10, touches: q.z.touches >= 3 ? 4 : 0,
      bias: biasRel > 0 ? CFG.wBiasWith : biasRel < 0 ? CFG.wBiasAgainst : 0,
      pd: pd === 'fav' ? CFG.wPdFav : pd === 'unf' ? CFG.wPdUnfav : 0,
      kz: F.ss === 'LON' || F.ss === 'NY' ? CFG.wKz : 0,
    };
    const score = parts.zone + parts.trig + parts.sweep + parts.flip + parts.room + parts.touches + parts.bias + parts.pd + parts.kz;
    const feat = { ss: F.ss, hr: F.hr, bias: biasRel, pd, pos: posD, reg: F.reg, vol: F.vol, eff: F.eff, disp, atr: F.atr, atrPct: F.atrPct };
    // signature: หมวดหมู่ย่อๆ สำหรับจัดกลุ่มรูปแบบที่คล้ายกันภายหลัง (ไม่ใช้ผลลัพธ์ในอนาคต)
    const sig = [F.ss, biasRel > 0 ? 'bA' : biasRel < 0 ? 'bC' : 'bN', pd, F.reg, F.vol, disp, trigCode, sweep ? 'sw' : '--', q.flip ? 'fl' : '--'].join('|');
    return { q, px, sl, risk, tp1, tp2, tp3, rrEff, trigName, trigCode, sweep, parts, score, feat, sig, trigger: true };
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
    const learned = (dir, r) => {   // เงื่อนไขที่ผลจริงใน DB บอกว่าแพ้ (ใช้เฉพาะแท่งตั้งแต่เปิดแอป ไม่แก้สถิติย้อนหลัง)
      const f = r.feat, b = ctx.block;
      if (!b || !b.size || c.t + MIN <= ctx.blockFrom) return false;
      return b.has('sym:' + ctx.sym) || b.has('vol:' + f.vol) || b.has('dir:' + dir) || b.has('ss:' + f.ss) || b.has('trend:' + (!f.bias ? 'neutral' : f.bias === dir ? 'with' : 'against')) || b.has('reg:' + f.reg) || b.has('tr:' + r.trigCode);
    };
    let best = null, why = 'nozone';
    const near = [], zOf = (dir, q) => (dir > 0 ? [q.lo, q.hi] : [-q.hi, -q.lo]), bk = (dir, v) => (dir > 0 ? v : -v);
    for (const dir of [1, -1]) {
      const r = evalDir(ctx, i, dir, zones, st);
      if (!r) continue;
      if (r.miss) {   // เกือบเป็นสัญญาณ: แตะโซนแล้วแต่ถูกคัดออก (ไม่นับ 'trigger' เพราะเกิดบ่อยมาก)
        why = r.miss;
        if (r.miss !== 'trigger') near.push({ dir, miss: r.miss, i, bar: c.t + MIN, zone: zOf(dir, r.q).concat([r.q.z.strength, r.q.z.touches, r.q.flip ? 1 : 0]) });
        continue;
      }
      if (CFG.trendOnly && r.feat.bias !== dir) { why = 'trend'; continue; }   // เทรดตามเทรนด์ H1 เท่านั้น
      if (r.score >= CFG.minScore && learned(dir, r)) { why = 'learn'; continue; }
      if (r.score < CFG.minScore) {   // มีแผนครบ แต่คะแนนไม่ถึง → เก็บแผนไว้ให้ journal จำลองผล (ใช้ประเมินว่า minScore เหมาะไหม)
        why = 'lowscore';
        near.push({ dir, miss: 'lowscore', i, bar: c.t + MIN, score: r.score, parts: r.parts, feat: r.feat, sig: r.sig, trigCode: r.trigCode,
          entry: bk(dir, r.px), sl: bk(dir, r.sl), tp1: bk(dir, r.tp1), tp2: bk(dir, r.tp2), risk: r.risk, zone: zOf(dir, r.q).concat([r.q.z.strength, r.q.z.touches, r.q.flip ? 1 : 0]) });
        continue;
      }
      if (!best || r.score > best.r.score) best = { dir, r };
    }
    if (!best) return nope(why, info, near.length ? near : null);
    const { dir, r } = best, back = (v) => (dir > 0 ? v : -v), score = r.score;
    const lvl = score >= CFG.gradeAplus ? 3 : score >= CFG.gradeA ? 2 : 1;
    const zlo = Math.min(back(r.q.lo), back(r.q.hi)), zhi = Math.max(back(r.q.lo), back(r.q.hi));
    const whyL = [(dir > 0 ? 'แนวรับ ' : 'แนวต้าน ') + r.q.z.touches + ' จุด', r.trigName];
    if (r.sweep) whyL.push('แทงไส้แล้วปิดกลับ'); if (r.q.flip) whyL.push('Flip รีเทสต์');
    return {
      dir, status: 'signal', info, why: whyL, score, conf: Math.min(99, score), grade: lvl === 3 ? 'A+' : lvl === 2 ? 'A' : 'B', lvl, parts: r.parts, feat: r.feat, sig: r.sig, trigCode: r.trigCode,
      setup: r.q.flip ? (dir > 0 ? 'รีเทสต์แนวที่กลายเป็นแนวรับ' : 'รีเทสต์แนวที่กลายเป็นแนวต้าน') : r.sweep ? (dir > 0 ? 'แทงไส้ใต้แนวรับ แล้วเด้งกลับ' : 'แทงไส้เหนือแนวต้าน แล้วย่อกลับ') : (dir > 0 ? 'เด้งจากแนวรับ' : 'ปฏิเสธแนวต้าน'),
      trigger: r.trigName, entry: back(r.px), sl: back(r.sl), tp1: back(r.tp1), tp2: back(r.tp2), tp3: r.tp3 == null ? null : back(r.tp3), risk: r.risk, rr1: r.rrEff,
      zone: { lo: zlo, hi: zhi, mid: (zlo + zhi) / 2, strength: r.q.z.strength, flip: r.q.flip, touches: r.q.z.touches },
      i, bar: c.t + MIN,
    };
  }

  /* ---------- จำลองผลไม้: เข้าที่ open ของแท่งถัดไป ---------- */
  // เก็บข้อมูลประกอบทุกไม้: slipR (open หนีจากจุดเข้าในแผนกี่ R) · mfe/mae (ราคาไปทางที่ได้/เสียสุดกี่ R ก่อนจบ) · both (แท่งที่จบแตะทั้ง SL และ TP1 = กำกวม นับเป็นแพ้) · gap (open ข้าม SL)
  function simulate(d, i, s) {
    const n = d.length, dir = s.dir, e = d[i + 1].o, riskA = dir * (e - s.sl);
    const slipR = s.entry != null && s.risk > 0 ? dir * (e - s.entry) / s.risk : 0;
    if (!(riskA > 0.4 * s.risk)) return { skip: true, why: 'near_sl', slipR };           // ราคาเปิดมาชิด/ทะลุ SL แล้ว
    if (riskA > 1.6 * s.risk) return { skip: true, why: 'far_from_sl', slipR };          // ราคาเปิดหนีแผนไปทางที่ได้เปรียบ/ไกลเกิน
    if (dir * (s.tp1 - e) <= 0) return { skip: true, why: 'past_tp1', slipR };          // เปิดเลยเป้าไปแล้ว
    const cost = CFG.spreadPct * Math.abs(e) / riskA, end = Math.min(n - 1, i + CFG.maxHold);
    let mfe = 0, mae = 0, stop = s.sl, hit1 = 0, best = 0;
    const tp2 = s.tp2 != null ? s.tp2 : s.tp1, tp1R = dir * (s.tp1 - e) / riskA;
    // เมื่อถึง TP1 แล้ว ไม้นับเป็นชนะเสมอ · r = ราคาที่ปิดได้จริง
    const fin = (j, kind, r, both, gap, why) => ({ exitI: j, exitT: d[j].t + MIN, kind, why: why || null, r, win: kind === 'tp1' || kind === 'tp2' || r > 0, entry: e, riskA, cost, slipR, mfe, mae, bars: j - i, both: !!both, gap: !!gap });
    for (let j = i + 1; j <= end; j++) {
      const b = d[j];
      const fav = dir > 0 ? (b.h - e) / riskA : (e - b.l) / riskA, adv = dir > 0 ? (e - b.l) / riskA : (b.h - e) / riskA;
      const close = dir * (b.c - e) / riskA;
      if (fav > mfe) mfe = fav; if (adv > mae) mae = adv;
      const hitSL = dir > 0 ? b.l <= stop : b.h >= stop, hit2 = dir > 0 ? b.h >= tp2 : b.l <= tp2;
      const gap = dir > 0 ? b.o <= stop : b.o >= stop;
      if (hitSL) {   // แตะ stop กับเป้าในแท่งเดียว = นับ stop ก่อน
        if (hit1) return fin(j, 'tp1', (gap ? dir * (b.o - e) / riskA : 0) - cost, hit2, gap, 'back');
        return fin(j, 'sl', -1 - cost, dir > 0 ? b.h >= s.tp1 : b.l <= s.tp1, gap);
      }
      if (hit2) return fin(j, 'tp2', dir * (tp2 - e) / riskA - cost);
      let fresh = false;
      if (!hit1 && (dir > 0 ? b.h >= s.tp1 : b.l <= s.tp1)) { hit1 = j; best = fav; stop = e; fresh = true; }   // SL มาที่ทุน มีผลแท่งถัดไป
      else if (hit1 && fav > best) { best = fav; hit1 = j; }   // hit1 = แท่งที่ทำจุดดีสุดล่าสุด
      if (hit1) {
        const o = dir * (b.o - e) / riskA, p = d[j - 1], po = dir * (p.o - e) / riskA, pc = dir * (p.c - e) / riskA;
        let why = null;
        if (close <= tp1R * CFG.giveBack) why = 'giveback';
        else if (!fresh && close < o && pc > po && close <= po && o >= pc) why = 'reversal';
        else if (j - hit1 >= CFG.stallBars) why = 'stall';
        else if (j === i + CFG.maxHold) why = 'time';
        if (why) return fin(j, 'tp1', close - cost, false, false, why);
      }
    }
    if (i + CFG.maxHold <= n - 1) return fin(end, 'time', dir * (d[end].c - e) / riskA - cost, false, false);
    return { open: true, entry: e, riskA, slipR, cost, stop: hit1 ? e : null };
  }
  // ตรวจไม้ที่ยังเปิดอยู่กับแท่งที่กำลังวิ่ง (ยังไม่ปิด) เพื่อแสดงผลสดในแอป
  function liveCheck(t, bar) {
    if (!t || !bar) return { state: 'open', r: 0 };
    const dir = t.dir, ra = t.riskA || t.risk, sl = t.stop || t.sl, R = (p) => dir * (p - t.entryFill) / ra;
    if (dir > 0 ? bar.l <= sl : bar.h >= sl) return { state: 'sl', r: t.stop ? 0 : -1 };
    if (dir > 0 ? bar.h >= t.tp2 : bar.l <= t.tp2) return { state: 'tp2', r: R(t.tp2) };
    if (t.stop || (dir > 0 ? bar.h >= t.tp1 : bar.l <= t.tp1)) return { state: 'tp1', r: R(bar.c) };
    return { state: 'open', r: R(bar.c) };
  }

  // ย้อนดูทุกแท่ง → ไม้ที่จบแล้ว (res) · สัญญาณของแท่งล่าสุด (last) · เตรียมพร้อมสำหรับแท่งถัดไป (prep) · ไม้ที่ยังถืออยู่ (open)
  // + ข้อมูลสำหรับ journal: near (แตะโซนแต่ถูกคัดออก · lowscore มีผลสมมติ) · blocked (ควรเป็นสัญญาณแต่ติด kill/cool พร้อมผลสมมติ) · skips (ราคาเปิดหนีแผน) · gates (นับแท่งที่ถูกกรองตามเหตุผล)
  function analyze(ctx) {
    const d = ctx.d, n = d.length, res = [], st = { zoneLast: [], coolUntil: 0, killUntil: 0 };
    const near = [], blocked = [], skips = [], gates = {};
    let last = nope('warm'), open = null, prep = null, seen = false;
    const shadow = (s) => { const x = simulate(d, s.i, s); return x.skip || x.open ? { sh: null, skipWhy: x.skip ? x.why : null } : { sh: { kind: x.kind, r: x.r, cost: x.cost, bars: x.bars, mfe: x.mfe, mae: x.mae, both: x.both, slipR: x.slipR, entry: x.entry } }; };
    for (let i = CFG.warm; i < n; i++) {
      const s = signalAt(ctx, i, st);
      if (i === n - 1) { last = s; seen = true; if (!s.dir) prep = prepAt(ctx, i, st); break; }
      if (!s.dir) {
        gates[s.status] = (gates[s.status] || 0) + 1;
        if (s.near && i + 1 < n) for (const nr of s.near) if (nr.miss === 'lowscore') near.push(Object.assign({}, nr, shadow(Object.assign({ dir: nr.dir }, nr)))); else near.push(nr);
        if ((s.status === 'kill' || s.status === 'cool' || s.status === 'learn' || s.status === 'daily') && i + 1 < n) {   // บล็อกเพราะสถานะ (พักหลังแพ้/kill-switch) — ถ้าไม่ถูกบล็อกจะเป็นสัญญาณไหม? จำลองผลไว้ดูว่าตัวกรองช่วยหรือเสียโอกาส
          const keep = ctx.block; ctx.block = null;
          const w = signalAt(ctx, i, { zoneLast: st.zoneLast, coolUntil: 0, killUntil: 0 });
          ctx.block = keep;
          if (w.dir) blocked.push(Object.assign({ reason: s.status, dir: w.dir, i, bar: w.bar, score: w.score, grade: w.grade, setup: w.setup, parts: w.parts, feat: w.feat, sig: w.sig, trigCode: w.trigCode,
            entry: w.entry, sl: w.sl, tp1: w.tp1, tp2: w.tp2, risk: w.risk, zone: [w.zone.lo, w.zone.hi, w.zone.strength, w.zone.touches, w.zone.flip ? 1 : 0] }, shadow(w)));
        }
        continue;
      }
      const sim = simulate(d, i, s);
      if (sim.skip) { skips.push({ i, bar: s.bar, dir: s.dir, why: sim.why, slipR: sim.slipR, score: s.score, grade: s.grade, sig: s.sig, entry: s.entry, sl: s.sl, tp1: s.tp1, tp2: s.tp2, risk: s.risk, parts: s.parts, feat: s.feat, trigCode: s.trigCode, zone: [s.zone.lo, s.zone.hi, s.zone.strength, s.zone.touches, s.zone.flip ? 1 : 0] }); continue; }
      if (sim.open) { open = Object.assign({}, s, { entryFill: sim.entry, riskA: sim.riskA, entryT: d[i + 1].t, slipR: sim.slipR, stop: sim.stop }); break; }
      res.push({ i, bar: s.bar, t: d[i + 1].t, dir: s.dir, win: sim.win, r: sim.r, kind: sim.kind, why: sim.why, exitI: sim.exitI, exitT: sim.exitT, lvl: s.lvl, grade: s.grade, conf: s.conf,
        entry: sim.entry, sl: s.sl, tp1: s.tp1, tp2: s.tp2, tp3: s.tp3, setup: s.setup, zmid: s.zone.mid,
        // ข้อมูลประกอบสำหรับ journal
        score: s.score, parts: s.parts, feat: s.feat, sig: s.sig, trigCode: s.trigCode, risk: s.risk, plan: s.entry, zone: [s.zone.lo, s.zone.hi, s.zone.strength, s.zone.touches, s.zone.flip ? 1 : 0],
        cost: sim.cost, slipR: sim.slipR, mfe: sim.mfe, mae: sim.mae, bars: sim.bars, both: sim.both, gap: sim.gap, riskA: sim.riskA });
      st.zoneLast.push({ i: sim.exitI, zmid: s.zone.mid });
      if (st.zoneLast.length > 12) st.zoneLast.shift();
      const day = Math.floor(sim.exitT / 86400000);
      if (res.filter((x) => Math.floor(x.exitT / 86400000) === day).reduce((a, x) => a + x.r, 0) <= CFG.dayStopR) st.stopDay = day;
      if (!sim.win) st.coolUntil = sim.exitI + CFG.lossCool;
      if (res.length >= CFG.killN) {
        let sum = 0; for (let j = res.length - CFG.killN; j < res.length; j++) sum += res[j].r;
        if (sum < CFG.killR) st.killUntil = sim.exitI + CFG.killBars;
      }
      i = sim.exitI;   // ถือได้ทีละไม้: ข้ามไปหลังไม้จบ
    }
    if (open) last = nope('open');
    else if (!seen && n > CFG.warm) { last = signalAt(ctx, n - 1, st); if (!last.dir) prep = prepAt(ctx, n - 1, st); }   // ไม้เพิ่งจบที่แท่งล่าสุด
    return { res, last, prep, open, cooled: last.status === 'kill' || last.status === 'cool', status: st, near, blocked, skips, gates };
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

  root.NoarEngine = { CFG, cfgHash, prepare, signalAt, prepAt, analyze, simulate, liveCheck, stats, lossStreak, maxStreak, zonesAt, run };
  if (typeof module !== 'undefined') module.exports = root.NoarEngine;
})(typeof window !== 'undefined' ? window : globalThis);
