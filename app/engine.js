/* NOARSignal Engine v8 — Multi-Timeframe Support/Resistance (ฟังก์ชันล้วน ไม่แตะ DOM)
 *
 * โครงสร้างการตัดสินใจ (ทุกชั้นต้องผ่าน ไม่ใช่โหวตรวมกัน)
 *   H1  → ทิศทางใหญ่   : EMA20/50 + ตำแหน่งราคา + ความชัน + โครงสร้าง HH/HL–LH/LL
 *   M15 → โครงสร้างตลาด : Swing high/low, BOS / CHoCH (โครงสร้างหัก = ไม่เทรด)
 *   M5  → โซนสำคัญ     : รวม Swing pivot ของ M5/M15/H1 + High/Low วันก่อน → จัดกลุ่มเป็นโซน ให้คะแนนความแข็งแรง
 *   M1  → จุดเข้า       : แท่งปฏิเสธราคา (Pin / Engulfing / Break) ที่โซน ในทิศเดียวกับ H1
 *   กลยุทธ์หลัก = Support & Resistance: เด้งจากโซน และรีเทสต์โซนที่เพิ่งถูกเบรก (Flip)
 *
 * หลักการกันโกง
 *   1) ตัดสินใจที่แท่ง M1 ที่ "ปิดแล้ว" เท่านั้น · เข้าที่ราคาเปิดของแท่งถัดไป
 *   2) แท่ง H1/M15/M5 ใช้ได้เมื่อ "ปิดครบแล้ว ณ เวลาปิดของแท่ง M1" · Pivot ใช้ได้หลังยืนยันครบ (right bars)
 *   3) ผลลัพธ์จำลองด้วย SL/TP จริงบนแท่ง M1 ถัดไป · ถ้าแท่งเดียวแตะทั้ง SL และ TP นับว่าโดน SL ก่อน (เข้มงวด)
 *   4) หักสเปรด/ค่าธรรมเนียมเป็นหน่วย R · ถือได้ทีละ 1 ไม้ · หมดเวลาถือ = ปิดที่ราคาตลาด
 *   5) Kill-switch: ถ้า 12 ไม้ล่าสุดรวมแล้วเสียเกิน 4R จะพักสัญญาณ (ใช้เฉพาะไม้ที่จบแล้ว ณ เวลานั้น)
 *
 * ผลลัพธ์ที่วัด = R-multiple: ชนะ = ถึง TP1 ก่อน SL · แพ้ = โดน SL · TP2 เป็นเป้าต่อสำหรับเลื่อน SL / ปล่อยกำไร
 */
(function (root) {
  'use strict';
  const MIN = 60000, DAY = 86400000;
  const DUR = { m1: MIN, m5: 5 * MIN, m15: 15 * MIN, h1: 60 * MIN };
  const CFG = {
    version: 'v8-SR',
    warm: { m1: 60, m5: 60, m15: 60, h1: 60 },   // จำนวนแท่งขั้นต่ำของแต่ละ TF ก่อนเริ่มคิด
    atrP: 14, rsiP: 14, emaF: 20, emaS: 50,
    piv: { m5: [3, 3], m15: [3, 3], h1: [2, 2] }, // [ซ้าย, ขวา] ของ Swing pivot
    pivKeep: { m5: 120, m15: 100, h1: 80 },        // ใช้ pivot ล่าสุดกี่ตัวต่อ TF (เพดาน)
    pivAgeDays: { m5: 1.5, m15: 5, h1: 20 },       // อายุ pivot สูงสุด · ต้องไม่เกินความลึกข้อมูลที่แอปดึง (600 แท่ง) เพื่อให้ผล live = backtest
    wTf: { m5: 1, m15: 2, h1: 3, day: 2.5 },       // น้ำหนักของ pivot ตาม TF
    halfLifeDays: 3,                               // pivot เก่าลง 50% ทุกกี่วัน
    clusterAtr: 0.5, maxZoneAtr: 1.6, padAtr: 0.12, minWidthAtr: 0.3, zoneNorm: 3.2,
    minZone: 38,       // ความแข็งแรงโซน (0–100) ขั้นต่ำที่ใช้เป็นจุดเข้า
    oppZone: 40,       // ความแข็งแรงโซนฝั่งตรงข้ามที่นับเป็นสิ่งกีดขวางเป้า
    nearAtr: 12,       // โซนที่อยู่ไกลเกินกี่ ATR(M5) ไม่นับ
    touchAtr: 0.15, breakAtr: 0.25,
    slBufAtr: 0.25, minRiskA1: 0.8, maxRiskA5: 2.0,
    rr1: 1.5, rr2: 3, minRoomR: 1.5,
    maxHold: 90,       // ถือได้สูงสุดกี่แท่ง M1
    minScore: 62, gradeA: 72, gradeAplus: 82,
    allowConflict: false,   // true = ยอมเทรดเมื่อ M15 สวน H1 (ปิดไว้เพื่อความแข็งแกร่ง)
    zoneCool: 30, lossCool: 5,
    killN: 12, killR: -4, killBars: 60,
    minAtrPct: 0.00004, spikeMult: 3.5,
    spreadPct: 0.00003,     // ต้นทุนไป-กลับ เป็นสัดส่วนของราคา (0.003%) ปรับได้ตามโบรกเกอร์
    flipLook: 80,
  };

  /* ---------- indicators ---------- */
  function ema(v, p) {
    const k = 2 / (p + 1), o = new Array(v.length);
    let e = v.length ? v[0] : 0;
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
  // Swing pivot แบบ fractal: ซ้ายต้อง "สูงกว่าจริง" ขวา "ไม่ต่ำกว่า" · ยืนยันที่แท่ง j+R (ก่อนหน้านั้นยังไม่รู้)
  function pivots(d, L, R) {
    const hi = [], lo = [];
    for (let j = L; j < d.length - R; j++) {
      let isH = true, isL = true;
      for (let k = 1; k <= L && (isH || isL); k++) { if (d[j - k].h >= d[j].h) isH = false; if (d[j - k].l <= d[j].l) isL = false; }
      for (let k = 1; k <= R && (isH || isL); k++) { if (d[j + k].h > d[j].h) isH = false; if (d[j + k].l < d[j].l) isL = false; }
      if (isH) hi.push({ j, c: j + R, p: d[j].h, t: d[j].t });
      if (isL) lo.push({ j, c: j + R, p: d[j].l, t: d[j].t });
    }
    return { hi, lo };
  }
  // จำนวน pivot ที่ยืนยันแล้ว ณ แท่ง ptr (arr เรียงตาม c อยู่แล้ว)
  function nConf(arr, ptr) {
    let a = 0, b = arr.length;
    while (a < b) { const m = (a + b) >> 1; if (arr[m].c <= ptr) a = m + 1; else b = m; }
    return a;
  }

  /* ---------- ข้อมูลหลาย TF ---------- */
  function aggregate(m1, ms) {
    const out = [];
    for (const k of m1) {
      const b = Math.floor(k.t / ms) * ms, o = out[out.length - 1];
      if (o && o.t === b) { o.h = Math.max(o.h, k.h); o.l = Math.min(o.l, k.l); o.c = k.c; }
      else out.push({ t: b, o: k.o, h: k.h, l: k.l, c: k.c });
    }
    return out;
  }
  function makeTf(d, key, fast, slow) {
    const c = d.map((x) => x.c), p = CFG.piv[key];
    return { d, key, dur: DUR[key], atr: atr(d, CFG.atrP), ef: ema(c, fast), es: ema(c, slow), rsi: rsi(c, CFG.rsiP), piv: p ? pivots(d, p[0], p[1]) : null };
  }
  // ดัชนีแท่งสุดท้ายของ TF ที่ "ปิดครบ" ณ เวลาปิดของแท่ง M1 แต่ละแท่ง
  function pointers(m1, d, dur) {
    const out = new Int32Array(m1.length);
    let k = -1;
    for (let i = 0; i < m1.length; i++) {
      const T = m1[i].t + MIN;
      while (k + 1 < d.length && d[k + 1].t + dur <= T) k++;
      out[i] = k;
    }
    return out;
  }
  // data = { m1, m5?, m15?, h1? } · TF ที่ไม่ส่งมาจะรวมจาก M1 ให้
  function prepare(data, opts) {
    const m1 = data.m1, o = opts || {};
    const m5 = data.m5 && data.m5.length ? data.m5 : aggregate(m1, DUR.m5);
    const m15 = data.m15 && data.m15.length ? data.m15 : aggregate(m1, DUR.m15);
    const h1 = data.h1 && data.h1.length ? data.h1 : aggregate(m1, DUR.h1);
    const ctx = {
      kind: o.kind || 'crypto',
      t1: makeTf(m1, 'm1', 8, 21), t5: makeTf(m5, 'm5', 9, 21), t15: makeTf(m15, 'm15', 20, 50), t1h: makeTf(h1, 'h1', CFG.emaF, CFG.emaS),
      cache: { zk: '', z: [], hk: -2, h: null, sk: -2, s: null },
    };
    ctx.m1 = ctx.t1;
    ctx.atrSlow = ema(ctx.t1.atr, 100);
    ctx.p5 = pointers(m1, m5, DUR.m5); ctx.p15 = pointers(m1, m15, DUR.m15); ctx.ph = pointers(m1, h1, DUR.h1);
    return ctx;
  }

  /* ---------- H1: ทิศทางใหญ่ ---------- */
  function trendH1(ctx, kh) {
    const C = ctx.cache;
    if (C.hk === kh) return C.h;
    const T = ctx.t1h;
    let out = { dir: 0, strength: 0, score: 0, slope: 0 };
    if (kh >= CFG.warm.h1) {
      const a = T.atr[kh] || 1, c = T.d[kh].c, e20 = T.ef[kh], e50 = T.es[kh];
      const slope = (T.es[kh] - T.es[kh - 6]) / a;
      let s = (e20 > e50 ? 1 : -1) + (c > e50 ? 1 : -1) + (slope > 0.25 ? 1 : slope < -0.25 ? -1 : 0);
      const nh = nConf(T.piv.hi, kh), nl = nConf(T.piv.lo, kh);
      if (nh >= 2 && nl >= 2) {
        const h1 = T.piv.hi[nh - 1].p, h2 = T.piv.hi[nh - 2].p, l1 = T.piv.lo[nl - 1].p, l2 = T.piv.lo[nl - 2].p;
        if (h1 > h2 && l1 > l2) s += 1; else if (h1 < h2 && l1 < l2) s -= 1;
      }
      out = { dir: s >= 2 ? 1 : s <= -2 ? -1 : 0, strength: Math.min(1, Math.abs(s) / 4), score: s, slope };
    }
    C.hk = kh; C.h = out;
    return out;
  }

  /* ---------- M15: โครงสร้างตลาด ---------- */
  function structM15(ctx, k) {
    const C = ctx.cache;
    if (C.sk === k) return C.s;
    const T = ctx.t15;
    let out = { state: 0, bos: 0, sh: null, sl: null, choch: false };
    if (k >= CFG.warm.m15) {
      const nh = nConf(T.piv.hi, k), nl = nConf(T.piv.lo, k);
      if (nh >= 2 && nl >= 2) {
        const h1 = T.piv.hi[nh - 1].p, h2 = T.piv.hi[nh - 2].p, l1 = T.piv.lo[nl - 1].p, l2 = T.piv.lo[nl - 2].p;
        let state = h1 > h2 && l1 > l2 ? 1 : h1 < h2 && l1 < l2 ? -1 : 0;
        const c = T.d[k].c, bos = c > h1 ? 1 : c < l1 ? -1 : 0;
        let choch = false;
        if (state !== 0 && bos === -state) { choch = true; state = 0; }   // โครงสร้างหัก → ไม่ถือว่ามีเทรนด์
        out = { state, bos, sh: h1, sl: l1, choch };
      }
    }
    C.sk = k; C.s = out;
    return out;
  }

  /* ---------- M5: โซน S/R ---------- */
  function addPiv(items, T, ptr, w, bit, keep) {
    const tmin = T.d[ptr].t + T.dur - CFG.pivAgeDays[T.key] * DAY;
    for (const arr of [T.piv.hi, T.piv.lo]) {
      const n = nConf(arr, ptr);
      for (let q = n - 1; q >= Math.max(0, n - keep) && arr[q].t >= tmin; q--) items.push({ p: arr[q].p, w, t: arr[q].t, bit });
    }
  }
  function buildZones(ctx, k5, k15, kh) {
    const a5 = ctx.t5.atr[k5];
    if (!(a5 > 0) || k5 < CFG.warm.m5) return [];
    const items = [], T5 = ctx.t5, nowT = T5.d[k5].t + DUR.m5;
    addPiv(items, ctx.t5, k5, CFG.wTf.m5, 1, CFG.pivKeep.m5);
    if (k15 >= 0) addPiv(items, ctx.t15, k15, CFG.wTf.m15, 2, CFG.pivKeep.m15);
    if (kh >= 0) {
      addPiv(items, ctx.t1h, kh, CFG.wTf.h1, 4, CFG.pivKeep.h1);
      // High/Low ของวันก่อน (UTC) จากแท่ง H1 ที่ปิดแล้ว
      const H = ctx.t1h.d, day0 = Math.floor((H[kh].t + DUR.h1 - 1) / DAY) * DAY;
      let hi = -Infinity, lo = Infinity, cnt = 0;
      for (let j = kh; j >= 0 && H[j].t >= day0 - DAY; j--) if (H[j].t < day0) { hi = Math.max(hi, H[j].h); lo = Math.min(lo, H[j].l); cnt++; }
      if (cnt >= 18) { items.push({ p: hi, w: CFG.wTf.day, t: day0 - 1, bit: 8 }); items.push({ p: lo, w: CFG.wTf.day, t: day0 - 1, bit: 8 }); }
    }
    items.sort((x, y) => x.p - y.p);
    const zones = [], tol = CFG.clusterAtr * a5, hl = CFG.halfLifeDays * DAY;
    let grp = [];
    const flush = () => {
      if (!grp.length) return;
      let lo = grp[0].p, hi = grp[grp.length - 1].p, raw = 0, mask = 0;
      for (const g of grp) { raw += g.w * Math.pow(0.5, Math.max(0, nowT - g.t) / hl); mask |= g.bit; }
      const nTf = (mask & 1 ? 1 : 0) + (mask & 2 ? 1 : 0) + (mask & 4 ? 1 : 0) + (mask & 8 ? 1 : 0);
      raw *= 1 + 0.25 * (nTf - 1);
      lo -= CFG.padAtr * a5; hi += CFG.padAtr * a5;
      if (hi - lo < CFG.minWidthAtr * a5) { const m = (hi + lo) / 2; lo = m - CFG.minWidthAtr * a5 / 2; hi = m + CFG.minWidthAtr * a5 / 2; }
      const z = { lo, hi, mid: (lo + hi) / 2, strength: Math.round(100 * (1 - Math.exp(-raw / CFG.zoneNorm))), touches: grp.length, mask,
        top: mask & 4 ? 'H1' : mask & 8 ? 'วันก่อน' : mask & 2 ? 'M15' : 'M5', flip: 0 };
      // Flip: ราคาปิด M5 ข้ามโซนในช่วงล่าสุด → +1 กลายเป็นแนวรับ · −1 กลายเป็นแนวต้าน
      let last = 0, fl = 0;
      for (let j = Math.max(0, k5 - CFG.flipLook); j <= k5; j++) {
        const c = T5.d[j].c, side = c > z.hi ? 1 : c < z.lo ? -1 : 0;
        if (!side) continue;
        if (last && side !== last) fl = side;
        last = side;
      }
      z.flip = fl;
      zones.push(z);
      grp = [];
    };
    for (const it of items) {
      if (grp.length && (it.p - grp[grp.length - 1].p > tol || it.p - grp[0].p > CFG.maxZoneAtr * a5)) flush();
      grp.push(it);
    }
    flush();
    return zones;
  }
  function zonesAt(ctx, i) {
    const k5 = ctx.p5[i], k15 = ctx.p15[i], kh = ctx.ph[i], key = k5 + ':' + k15 + ':' + kh, C = ctx.cache;
    if (C.zk !== key) { C.zk = key; C.z = buildZones(ctx, k5, k15, kh); }
    return C.z;
  }

  /* ---------- M1: ตัดสินใจ ---------- */
  const mirror = (b) => ({ o: -b.o, h: -b.l, l: -b.h, c: -b.c });
  const nope = (status, info, why) => ({ dir: 0, status, info: info || null, why: why || [], score: 0, lvl: 0 });

  function signalAt(ctx, i, st) {
    st = st || { zoneLast: [], coolUntil: 0, killUntil: 0 };
    const d = ctx.t1.d, c = d[i], k5 = ctx.p5[i], k15 = ctx.p15[i], kh = ctx.ph[i];
    if (i < CFG.warm.m1 || k5 < CFG.warm.m5 || k15 < CFG.warm.m15 || kh < CFG.warm.h1) return nope('warm');
    const a1 = ctx.t1.atr[i], a5 = ctx.t5.atr[k5];
    if (!(a1 > 0) || !(a5 > 0)) return nope('warm');
    const h = trendH1(ctx, kh), s = structM15(ctx, k15), zones = zonesAt(ctx, i);
    const info = { h1: h, m15: s, a1, a5, sup: null, res: null, price: c.c };
    for (const z of zones) {
      if (z.strength < CFG.minZone || Math.abs(z.mid - c.c) > CFG.nearAtr * a5) continue;
      if (z.mid < c.c) { if (!info.sup || z.mid > info.sup.mid) info.sup = z; } else if (!info.res || z.mid < info.res.mid) info.res = z;
    }
    // ตัวกรองสภาพตลาด
    if (a1 / c.c < CFG.minAtrPct) return nope('quiet', info);
    if (a1 > CFG.spikeMult * ctx.atrSlow[i]) return nope('wild', info);
    if (ctx.kind === 'fx') { const hr = new Date(c.t + MIN).getUTCHours(); if (hr === 21 || hr === 22) return nope('rollover', info); }
    if (i < st.killUntil) return nope('kill', info);
    if (i < st.coolUntil) return nope('cool', info);

    // ชั้นที่ 1–2: ทิศทาง H1 + โครงสร้าง M15
    let dir = 0, h1Aligned = false;
    if (h.dir) {
      if (s.state === -h.dir && !CFG.allowConflict) return nope('conflict', info);
      dir = h.dir; h1Aligned = true;
    } else if (s.state) dir = s.state;
    else return nope('notrend', info);

    // ชั้นที่ 3: หาโซนที่ราคากำลังทดสอบ (ทำงานในพื้นที่กระจกเงา: BUY เสมอ)
    const cur = dir > 0 ? c : mirror(c), p1 = dir > 0 ? d[i - 1] : mirror(d[i - 1]), p2 = dir > 0 ? d[i - 2] : mirror(d[i - 2]);
    const px = cur.c, minLow = Math.min(cur.l, p1.l, p2.l), minClose = Math.min(cur.c, p1.c, p2.c);
    const zs = [];
    for (const z of zones) {
      const lo = dir > 0 ? z.lo : -z.hi, hi = dir > 0 ? z.hi : -z.lo;
      zs.push({ z, lo, hi, mid: (lo + hi) / 2, flip: (dir > 0 ? z.flip : -z.flip) === 1 });
    }
    let cand = null, near = null;
    for (const q of zs) {
      if (q.z.strength < CFG.minZone || q.mid >= px || px - q.mid > CFG.nearAtr * a5) continue;
      if (!near || q.mid > near.mid) near = q;
      if (minLow > q.hi + CFG.touchAtr * a5) continue;               // ยังไม่แตะโซน
      if (minClose < q.lo - CFG.breakAtr * a5) continue;             // โซนถูกเบรกทะลุ
      if (px < q.mid) continue;                                      // ปิดต่ำกว่าครึ่งโซน = ยังไม่ยืนได้
      const pr = q.z.strength + (q.flip ? 6 : 0);
      if (!cand || pr > cand.pr) cand = Object.assign({ pr }, q);
    }
    info.dir = dir; info.near = near ? near.z : null;
    if (!cand) return nope(near && px - near.hi < 2 * a5 ? 'approach' : 'nozone', info);
    // ไม่เข้าโซนเดิมซ้ำถี่ๆ
    for (const l of st.zoneLast) if (i - l.i < CFG.zoneCool && Math.abs(l.zmid - cand.z.mid) < 0.5 * a5) return nope('zonecool', info);

    // ชั้นที่ 4: แท่งทริกเกอร์ M1
    const rng = cur.h - cur.l, body = Math.abs(cur.c - cur.o), lw = Math.min(cur.o, cur.c) - cur.l, bull = cur.c > cur.o;
    const pin = bull && rng > 0 && lw >= 0.5 * rng && cur.c >= cur.l + 0.6 * rng && body >= 0.15 * a1;
    const engulf = bull && p1.c < p1.o && cur.c >= p1.o && cur.o <= p1.c && body >= 0.3 * a1;
    const brk = bull && cur.c > Math.max(p1.h, p2.h) && body >= 0.35 * a1 && cur.c >= cur.l + 0.55 * rng;
    if (!(pin || engulf || brk)) return nope('trigger', info);
    const trig = Math.min(1, (engulf ? 0.9 : pin ? 0.85 : 0.7) + (pin && engulf ? 0.1 : 0) + (brk && (pin || engulf) ? 0.05 : 0));
    const trigName = engulf ? 'Engulfing' : pin ? 'Pin bar' : 'Break';

    // ชั้นที่ 5: SL / TP ตามโครงสร้าง + พื้นที่ถึงเป้า
    let sl = Math.min(cand.lo - CFG.slBufAtr * a5, minLow - 0.1 * a1), risk = px - sl;
    const minRisk = Math.max(CFG.minRiskA1 * a1, 0.25 * a5);
    if (risk < minRisk) { sl = px - minRisk; risk = minRisk; }
    if (risk > CFG.maxRiskA5 * a5) return nope('wide', info);
    let oppLo = Infinity, oppStr = 0;
    for (const q of zs) if (q.z.strength >= CFG.oppZone && q.lo > px + 0.2 * risk && q.lo < oppLo) { oppLo = q.lo; oppStr = q.z.strength; }
    const room = oppLo - px;
    if (room < CFG.minRoomR * risk) return nope('noroom', info);
    const tp1 = px + CFG.rr1 * risk;
    let tp2 = px + CFG.rr2 * risk;
    if (isFinite(oppLo)) tp2 = Math.min(tp2, Math.max(tp1, oppLo - 0.1 * a5));

    // คะแนนคุณภาพ (0–100) แยกส่วนให้ตรวจสอบได้
    const k5c = ctx.t5, m5ok = k5c.d[k5].c > k5c.ef[k5];
    const parts = {
      zone: Math.round(cand.z.strength * 0.30),
      h1: h1Aligned ? Math.round(10 + 10 * h.strength) : 4,
      m15: s.state === dir ? 15 + (s.bos === dir ? 3 : 0) : 6,
      trig: Math.round(trig * 15),
      room: isFinite(oppLo) ? Math.round(Math.min(1, (room / risk - CFG.minRoomR) / 2) * 8) : 8,
      extra: (cand.flip ? 4 : 0) + ((dir > 0 ? m5ok : !m5ok) ? 3 : 0) + (cand.z.mask & (2 | 4) ? 2 : 0),
    };
    const score = parts.zone + parts.h1 + parts.m15 + parts.trig + parts.room + parts.extra;
    if (score < CFG.minScore) return nope('lowscore', info, ['คะแนน ' + score + ' < ' + CFG.minScore]);

    const back = (v) => (dir > 0 ? v : -v);
    const lvl = score >= CFG.gradeAplus ? 3 : score >= CFG.gradeA ? 2 : 1;
    const zlo = Math.min(back(cand.lo), back(cand.hi)), zhi = Math.max(back(cand.lo), back(cand.hi));
    const why = [];
    why.push('H1 ' + (h.dir > 0 ? 'ขาขึ้น' : h.dir < 0 ? 'ขาลง' : 'กลาง'));
    why.push('M15 ' + (s.state > 0 ? 'HH/HL' : s.state < 0 ? 'LH/LL' : 'ไซด์เวย์'));
    why.push((dir > 0 ? 'แนวรับ ' : 'แนวต้าน ') + cand.z.top + ' (' + cand.z.strength + ')');
    why.push(trigName);
    if (cand.flip) why.push('Flip รีเทสต์');
    return {
      dir, status: 'signal', info, why, score, conf: Math.min(99, score), grade: lvl === 3 ? 'A+' : lvl === 2 ? 'A' : 'B', lvl, parts,
      setup: cand.flip ? (dir > 0 ? 'รีเทสต์แนวต้านที่กลายเป็นแนวรับ' : 'รีเทสต์แนวรับที่กลายเป็นแนวต้าน') : (dir > 0 ? 'เด้งจากแนวรับ' : 'ปฏิเสธแนวต้าน'),
      trigger: trigName, entry: back(px), sl: back(sl), tp1: back(tp1), tp2: back(tp2), risk, rr1: CFG.rr1,
      zone: { lo: zlo, hi: zhi, mid: (zlo + zhi) / 2, strength: cand.z.strength, top: cand.z.top, flip: cand.flip, touches: cand.z.touches },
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

  // ย้อนดูทุกแท่ง → ไม้ที่จบแล้ว (res) · สัญญาณของแท่งล่าสุด (last) · ไม้ที่ยังถืออยู่ (open)
  function analyze(ctx) {
    const d = ctx.t1.d, n = d.length, res = [], st = { zoneLast: [], coolUntil: 0, killUntil: 0 };
    let last = nope('warm'), open = null;
    for (let i = CFG.warm.m1; i < n; i++) {
      const s = signalAt(ctx, i, st);
      if (i === n - 1) { last = s; break; }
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
    return { res, last, open, cooled: last.status === 'kill' || last.status === 'cool', status: st };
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

  /* ---------- ข้อมูลสำหรับหน้าจอ ---------- */
  function tfRow(T, k, label, dirOverride) {
    if (k < 8) return { lab: label, dir: 0, rsi: null, chg: null, rng: null };
    const c = T.d[k].c, dir = dirOverride != null ? dirOverride : (T.ef[k] > T.es[k] && c > T.es[k] ? 1 : T.ef[k] < T.es[k] && c < T.es[k] ? -1 : 0);
    const lb = T.d.slice(Math.max(0, k - 11), k + 1), ref = T.d[k - 1].c;
    return { lab: label, dir, rsi: T.rsi[k], chg: (c - ref) / ref * 100, rng: [Math.min(...lb.map((x) => x.l)), Math.max(...lb.map((x) => x.h))] };
  }
  function snapshotAt(ctx, i) {
    const k5 = ctx.p5[i], k15 = ctx.p15[i], kh = ctx.ph[i], c = ctx.t1.d[i];
    const h = trendH1(ctx, kh), s = structM15(ctx, k15), a5 = k5 >= 0 ? ctx.t5.atr[k5] : 0, zones = [];
    if (a5 > 0) for (const z of zonesAt(ctx, i)) if (z.strength >= 25 && Math.abs(z.mid - c.c) <= CFG.nearAtr * a5) zones.push(z);
    zones.sort((a, b) => b.mid - a.mid);
    const m5dir = k5 >= 0 ? (ctx.t5.ef[k5] > ctx.t5.es[k5] && ctx.t5.d[k5].c > ctx.t5.es[k5] ? 1 : ctx.t5.ef[k5] < ctx.t5.es[k5] && ctx.t5.d[k5].c < ctx.t5.es[k5] ? -1 : 0) : 0;
    return {
      price: c.c, h1: h, m15: s, m5dir, a1: ctx.t1.atr[i], a5, zones,
      rows: [tfRow(ctx.t1h, kh, 'H1', h.dir), tfRow(ctx.t15, k15, 'M15', s.state), tfRow(ctx.t5, k5, 'M5', m5dir), tfRow(ctx.t1, i, 'M1')],
    };
  }

  function run(data, opts) { const ctx = prepare(data, opts); return Object.assign({ ctx }, analyze(ctx)); }

  root.NoarEngine = { CFG, DUR, prepare, aggregate, signalAt, analyze, simulate, liveCheck, snapshotAt, stats, lossStreak, maxStreak, trendH1, structM15, zonesAt, run };
  if (typeof module !== 'undefined') module.exports = root.NoarEngine;
})(typeof window !== 'undefined' ? window : globalThis);
