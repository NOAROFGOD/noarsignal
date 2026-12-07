/* NOARSignal M1 engine v2 — ฟังก์ชันล้วน ไม่แตะ DOM
 *
 * หลักการ
 *  1) สัญญาณของแท่งถัดไป คำนวณจากแท่งที่ "ปิดแล้ว" เท่านั้น (ไม่มี look-ahead)
 *  2) มี 3 กลยุทธ์ย่อย: A ตามเทรนด์ตอนย่อ · B เด้งกลับในตลาดไซด์เวย์ · C เบรกต่อเนื่องแรงๆ
 *     แต่ละตัวเปิดใช้เฉพาะ "สภาวะตลาดที่ตัวเองถนัด" (ใช้ ADX แยกเทรนด์/ไซด์เวย์) และต้องผ่านตัวกรอง M5
 *  3) Walk-forward: ทุกกลยุทธ์ถูกตรวจ winrate ย้อนหลัง (เฉพาะผลที่ "รู้แล้ว" ณ เวลานั้น) ถ้าช่วงนี้มันไม่เวิร์กกับคู่นี้
 *     จะถูกปิดอัตโนมัติ ใช้ค่าเฉลี่ยแบบถ่วง (Beta prior) กันการหลงตัวเลขจากตัวอย่างน้อย
 *  4) Cooling: ถ้าสัญญาณจริงล่าสุด 20 ไม้ชนะน้อยกว่า 40% → พักสัญญาณจนกว่าจะกลับมาดี
 *  ชนะ = แท่งถัดไปปิดทางเดียวกับสัญญาณ (close > open สำหรับ BUY) · แท่งเสมอไม่นับ
 */
(function (root) {
  'use strict';
  const CFG = {
    emaF: 8, emaS: 21, emaT: 50, rsiP: 7, bbP: 20, bbK: 2, atrP: 14, adxP: 14,
    m5F: 9, m5S: 21,
    warm: 60,            // จำนวนแท่งอุ่นเครื่องก่อนเริ่มคิด
    lookback: 300,       // หน้าต่าง walk-forward ของแต่ละกลยุทธ์ (แท่ง)
    minN: 6,             // ต้องมีผลย้อนหลังอย่างน้อยกี่ไม้ ถึงเชื่อกลยุทธ์นั้น
    prior: 10,          // น้ำหนัก prior 50% (ยิ่งมาก ยิ่งไม่เชื่อตัวอย่างน้อย)
    minP: 0.50,          // winrate (ถ่วงแล้ว) ขั้นต่ำที่ให้กลยุทธ์ทำงาน ≈ จุดคุ้มทุนที่ payout ~85%
    minAtrPct: 0.00003,  // ตลาดนิ่งเกินไปไม่เล่น
    spikeMult: 3,        // ATR พุ่งเกิน 3 เท่าของค่าเฉลี่ย = ตลาดวิ่งผิดปกติ ไม่เล่น
    adxTrend: 18, adxRange: 25, adxBreak: 20,
    coolN: 20, coolMin: 0.35,
    names: ['ตามเทรนด์ตอนย่อ', 'เด้งกลับในไซด์เวย์', 'เบรกต่อเนื่อง', 'โมเมนตัมตามเทรนด์',
      'EMA ตัดขึ้น/ลงตาม M5', 'RSI ย่อในเทรนด์', 'แท่งกลืนกิน (Engulfing)', 'ไส้เทียนปฏิเสธราคา (Pin bar)', 'บีบตัวแล้วระเบิด (Squeeze)'],
  };
  const NS = 9;

  /* ---------- indicators ---------- */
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
  // ADX (Wilder) — วัด "ความเป็นเทรนด์" ไม่สนทิศ
  function adx(cs, p) {
    const n = cs.length, o = new Array(n).fill(0);
    let trS = 0, pS = 0, mS = 0, dxSum = 0, a = 0, cnt = 0;
    for (let i = 1; i < n; i++) {
      const up = cs[i].h - cs[i - 1].h, dn = cs[i - 1].l - cs[i].l;
      const pdm = up > dn && up > 0 ? up : 0, mdm = dn > up && dn > 0 ? dn : 0;
      const tr = Math.max(cs[i].h - cs[i].l, Math.abs(cs[i].h - cs[i - 1].c), Math.abs(cs[i].l - cs[i - 1].c));
      if (i <= p) { trS += tr; pS += pdm; mS += mdm; } else { trS = trS - trS / p + tr; pS = pS - pS / p + pdm; mS = mS - mS / p + mdm; }
      if (i >= p && trS > 0) {
        const pdi = 100 * pS / trS, mdi = 100 * mS / trS, dx = 100 * Math.abs(pdi - mdi) / ((pdi + mdi) || 1);
        cnt++;
        if (cnt <= p) { dxSum += dx; a = dxSum / cnt; } else a = (a * (p - 1) + dx) / p;
        o[i] = a;
      }
    }
    return o;
  }
  // เทรนด์ M5 จากแท่ง M1 ที่ปิดแล้ว (ใช้เฉพาะแท่ง M5 ที่ครบ ไม่มี look-ahead)
  function trend5(cs) {
    const B = 300000, n = cs.length, out = new Array(n).fill(0);
    const kF = 2 / (CFG.m5F + 1), kS = 2 / (CFG.m5S + 1);
    let eF = 0, eS = 0, cnt = 0, curB = null, cl = 0;
    const fin = () => {
      if (!cnt) { eF = eS = cl; } else { eF = cl * kF + eF * (1 - kF); eS = cl * kS + eS * (1 - kS); }
      cnt++; curB = null;
    };
    for (let i = 0; i < n; i++) {
      const b = Math.floor(cs[i].t / B);
      if (curB !== null && b !== curB) fin();
      curB = b; cl = cs[i].c;
      if (cs[i].t % B === B - 60000) fin();
      out[i] = cnt >= CFG.m5S + 2 ? (eF > eS ? 1 : -1) : 0;
    }
    return out;
  }

  /* ---------- build ---------- */
  // opts.kind: 'fx' (ฟอเร็กซ์/ดัชนี มี rollover) | 'crypto' (24/7)
  function build(cs, opts) {
    const c = cs.map((x) => x.c), b = bands(c, CFG.bbP, CFG.bbK);
    const ind = {
      kind: (opts && opts.kind) || 'crypto',
      eF: ema(c, CFG.emaF), eS: ema(c, CFG.emaS), eT: ema(c, CFG.emaT),
      rsi: rsi(c, CFG.rsiP), atr: atr(cs, CFG.atrP), adx: adx(cs, CFG.adxP), t5: trend5(cs),
      up: b.up, lo: b.lo,
    };
    // กลยุทธ์ดิบทุกแท่ง + ผลแท่งถัดไป → prefix sum สำหรับ walk-forward
    const n = cs.length;
    ind.raw = []; ind.cw = []; ind.cn = [];
    for (let k = 0; k < NS; k++) { ind.raw.push(new Int8Array(n)); ind.cw.push(new Int32Array(n + 1)); ind.cn.push(new Int32Array(n + 1)); }
    for (let i = 0; i < n; i++) {
      if (i >= CFG.warm) { const r = rawAt(cs, ind, i); for (let k = 0; k < NS; k++) ind.raw[k][i] = r[k]; }
      for (let k = 0; k < NS; k++) {
        let w = 0, t = 0;
        const d = ind.raw[k][i];
        if (d && i + 1 < n) { const x = cs[i + 1].c - cs[i + 1].o; if (x !== 0) { t = 1; w = (x > 0) === (d > 0) ? 1 : 0; } }
        ind.cw[k][i + 1] = ind.cw[k][i] + w; ind.cn[k][i + 1] = ind.cn[k][i] + t;
      }
    }
    return ind;
  }

  const trendDir = (ind, i) => (ind.eF[i] > ind.eS[i] && ind.eS[i] > ind.eT[i] ? 1 : ind.eF[i] < ind.eS[i] && ind.eS[i] < ind.eT[i] ? -1 : 0);

  function rawAt(cs, ind, i) {
    const c = cs[i], a = ind.atr[i], out = new Array(NS).fill(0);
    if (!(a > 0)) return out;
    const body = Math.abs(c.c - c.o), rng = c.h - c.l, up = c.c > c.o, dn = c.c < c.o;
    const lw = Math.min(c.o, c.c) - c.l, uw = c.h - Math.max(c.o, c.c);
    const ax = ind.adx[i], t5 = ind.t5[i], t1 = trendDir(ind, i), r = ind.rsi[i];

    // A) ตามเทรนด์ตอนย่อ: M1 + M5 ไปทางเดียวกัน ราคาย่อแตะ EMA21 แล้วแท่งกลับตัวตามเทรนด์
    if (ax >= CFG.adxTrend && t5 !== 0 && t1 === t5) {
      let lo = Infinity, hi = -Infinity, rmin = 100, rmax = 0;
      for (let j = i - 3; j <= i; j++) { lo = Math.min(lo, cs[j].l); hi = Math.max(hi, cs[j].h); rmin = Math.min(rmin, ind.rsi[j]); rmax = Math.max(rmax, ind.rsi[j]); }
      if (t1 > 0 && up && lo <= ind.eS[i] + 0.5 * a && rmin < 48 && r > ind.rsi[i - 1] && c.c > ind.eF[i]) out[0] = 1;
      if (t1 < 0 && dn && hi >= ind.eS[i] - 0.5 * a && rmax > 52 && r < ind.rsi[i - 1] && c.c < ind.eF[i]) out[0] = -1;
    }
    // B) เด้งกลับในไซด์เวย์: ADX ต่ำ + หลุด Bollinger/RSI สุดโต่ง + ไส้เทียนปฏิเสธราคา
    if (ax < CFG.adxRange && body < 2 * a) {
      if ((c.l <= ind.lo[i] || r < 30) && (up || lw >= body) && lw >= 0.2 * a) out[1] = 1;
      if ((c.h >= ind.up[i] || r > 70) && (dn || uw >= body) && uw >= 0.2 * a) out[1] = -1;
    }
    // C) เบรกต่อเนื่อง: เทรนด์แรง แท่งใหญ่ปิดชิดปลาย ทะลุกรอบ 10 แท่ง ทิศเดียวกับ M5
    if (ax >= CFG.adxBreak && t5 !== 0 && rng > 0 && body >= 0.7 * a) {
      let hh = -Infinity, ll = Infinity;
      for (let j = i - 8; j < i; j++) { hh = Math.max(hh, cs[j].h); ll = Math.min(ll, cs[j].l); }
      if (t5 > 0 && up && (c.h - c.c) <= 0.35 * rng && c.c > hh && r < 88) out[2] = 1;
      if (t5 < 0 && dn && (c.c - c.l) <= 0.35 * rng && c.c < ll && r > 12) out[2] = -1;
    }
    // D) โมเมนตัมตามเทรนด์: เทรนด์ M1+M5 ตรงกัน แท่งปิดเขียว/แดงต่อเนื่อง 2 แท่งในทิศทางเทรนด์ และยังไม่ตึงเกิน
    if (ax >= 15 && t5 !== 0 && t1 === t5) {
      const p1 = cs[i - 1];
      if (t1 > 0 && up && p1.c > p1.o && c.c > ind.eF[i] && r < 72) out[3] = 1;
      if (t1 < 0 && dn && p1.c < p1.o && c.c < ind.eF[i] && r > 28) out[3] = -1;
    }
    const p = cs[i - 1];
    // E) EMA8 ตัด EMA21 ในทิศเดียวกับ M5 พร้อมแท่งยืนยัน
    if (t5 !== 0) {
      const crossUp = ind.eF[i - 1] <= ind.eS[i - 1] && ind.eF[i] > ind.eS[i];
      const crossDn = ind.eF[i - 1] >= ind.eS[i - 1] && ind.eF[i] < ind.eS[i];
      if (crossUp && t5 > 0 && up && body >= 0.3 * a) out[4] = 1;
      if (crossDn && t5 < 0 && dn && body >= 0.3 * a) out[4] = -1;
    }
    // F) RSI ย่อลึกในเทรนด์ M5 แล้วหันกลับ
    if (t5 !== 0) {
      const r1 = ind.rsi[i - 1];
      if (t5 > 0 && r1 < 35 && r > r1 + 3 && up) out[5] = 1;
      if (t5 < 0 && r1 > 65 && r < r1 - 3 && dn) out[5] = -1;
    }
    // G) Engulfing: แท่งปัจจุบันกลืนแท่งก่อนหน้า ใกล้ขอบ Bollinger หรือ EMA21 และไม่สวน M5
    {
      const pb = Math.abs(p.c - p.o);
      const nearLo = Math.min(c.l, p.l) <= Math.max(ind.lo[i] + 0.3 * a, ind.eS[i] + 0.3 * a) && Math.min(c.l, p.l) <= ind.eS[i] + 0.3 * a;
      const nearHi = Math.max(c.h, p.h) >= Math.min(ind.up[i] - 0.3 * a, ind.eS[i] - 0.3 * a) && Math.max(c.h, p.h) >= ind.eS[i] - 0.3 * a;
      if (up && p.c < p.o && c.c >= p.o && c.o <= p.c && body > pb && body >= 0.4 * a && nearLo && t5 >= 0) out[6] = 1;
      if (dn && p.c > p.o && c.c <= p.o && c.o >= p.c && body > pb && body >= 0.4 * a && nearHi && t5 <= 0) out[6] = -1;
    }
    // H) Pin bar: ไส้ยาว ≥2 เท่าของตัวแท่ง ปฏิเสธราคาตามทิศ M5
    if (rng > 0 && rng >= 0.6 * a) {
      if (t5 > 0 && lw >= 2 * body && lw >= 0.55 * rng && c.c >= c.l + 0.6 * rng) out[7] = 1;
      if (t5 < 0 && uw >= 2 * body && uw >= 0.55 * rng && c.c <= c.h - 0.6 * rng) out[7] = -1;
    }
    // I) Squeeze: Bollinger แคบที่สุดใน 60 แท่ง แล้วแท่งปิดทะลุกรอบ
    if (i >= 60 && isFinite(ind.up[i - 1])) {
      const w = (j) => ind.up[j] - ind.lo[j];
      let mn = Infinity; for (let j = i - 60; j < i - 1; j++) if (isFinite(w(j))) mn = Math.min(mn, w(j));
      if (w(i - 1) <= mn * 1.15) {
        if (up && c.c > ind.up[i - 1] && body >= 0.5 * a && t5 >= 0) out[8] = 1;
        if (dn && c.c < ind.lo[i - 1] && body >= 0.5 * a && t5 <= 0) out[8] = -1;
      }
    }
    return out;
  }

  // winrate ถ่วงน้ำหนักของกลยุทธ์ k ณ แท่ง i โดยใช้เฉพาะผลที่ "รู้แล้ว" (สัญญาณที่แท่ง ≤ i-1)
  function stratP(ind, k, i) {
    const lo = Math.max(CFG.warm, i - CFG.lookback);
    const n = ind.cn[k][i] - ind.cn[k][lo], w = ind.cw[k][i] - ind.cw[k][lo];
    return { n, w, p: (w + CFG.prior * 0.5) / (n + CFG.prior) };
  }

  function regime(ind, i) {
    const ax = ind.adx[i];
    return ax >= CFG.adxTrend ? 'trend' : ax < CFG.adxRange ? 'range' : 'mixed';
  }

  // สถานะตลาด (ใช้แสดงผล + กรอง)
  function snapshot(cs, ind, i, price) {
    const c = cs[i], pc = c ? (price || c.c) : 0;
    const avg = (() => { let s = 0, m = 0; for (let j = Math.max(0, i - 99); j <= i; j++) { s += ind.atr[j]; m++; } return m ? s / m : 0; })();
    const atrPct = c ? ind.atr[i] / c.c : 0;
    const hr = c ? new Date(c.t + 60000).getUTCHours() : 0;
    let block = '';
    if (!c) block = 'nodata';
    else if (atrPct < CFG.minAtrPct) block = 'quiet';
    else if (avg > 0 && ind.atr[i] > CFG.spikeMult * avg) block = 'wild';
    else if (ind.kind === 'fx' && (hr === 21 || hr === 22)) block = 'rollover';
    return { block, regime: c ? regime(ind, i) : 'mixed', adx: c ? ind.adx[i] : 0, rsi: c ? ind.rsi[i] : 50, t5: c ? ind.t5[i] : 0, t1: c ? trendDir(ind, i) : 0, atrPct, price: pc };
  }

  // คืน {dir: 1=BUY / -1=SELL / 0=รอ, score, lvl: 1-3, p, setup, why[], snap}
  function signalAt(cs, ind, i) {
    const none = (why, snap) => ({ dir: 0, score: 0, lvl: 0, p: null, setup: '', why: why ? [why] : [], snap });
    if (i < CFG.warm) return none('', null);
    const snap = snapshot(cs, ind, i);
    if (snap.block) return none('', snap);
    const act = [];
    for (let k = 0; k < NS; k++) {
      const d = ind.raw[k][i];
      if (!d) continue;
      const s = stratP(ind, k, i);
      if (s.n >= CFG.minN && s.p >= CFG.minP) act.push({ k, d, p: s.p, n: s.n });
    }
    if (!act.length) return none('', snap);
    // โหวตถ่วงน้ำหนักตามความแม่นของแต่ละกลยุทธ์ ถ้าสองฝั่งสูสีกันถือว่าขัดแย้ง
    let vb = 0, vs = 0;
    for (const x of act) { const w = x.p - 0.48; if (x.d > 0) vb += w; else vs += w; }
    if (vb > 0 && vs > 0 && Math.abs(vb - vs) < 0.6 * Math.max(vb, vs)) return none('สัญญาณขัดแย้งกัน', snap);
    const dir = vb >= vs ? 1 : -1;
    const side = act.filter((x) => x.d === dir);
    const best = side.reduce((a, b) => (b.p > a.p ? b : a));
    const p = Math.min(0.8, best.p + 0.015 * (side.length - 1));
    const lvl = side.length >= 2 || p >= 0.62 ? 3 : p >= 0.56 ? 2 : 1;
    const conf = Math.round(Math.min(99, 40 + (p - 0.5) * 300 + (side.length - 1) * 6 + (snap.t5 === dir ? 5 : 0)));
    const why = [CFG.names[best.k]];
    why.push('M5 ' + (snap.t5 > 0 ? 'ขึ้น' : snap.t5 < 0 ? 'ลง' : 'กลางๆ'));
    why.push('ADX ' + snap.adx.toFixed(0));
    why.push('RSI ' + snap.rsi.toFixed(0));
    return { dir, score: dir * p * 10, lvl, p, conf, grade: conf >= 75 ? 'A+' : conf >= 62 ? 'A' : 'B', setup: CFG.names[best.k], setupN: best.n, why, snap,
      active: side.map((x) => x.k), agree: side.length };
  }

  // ผลย้อนหลัง + สถานะ cooling: สัญญาณที่แท่ง i → ผลที่แท่ง i+1 (ปิดแล้วทั้งคู่)
  function analyze(cs, ind) {
    const n = cs.length, res = [], shadow = [];
    let last = { dir: 0, score: 0, lvl: 0, p: null, setup: '', why: [], snap: null }, cooled = false;
    for (let i = CFG.warm; i < n; i++) {
      const s = signalAt(cs, ind, i);
      let cool = false;
      if (shadow.length >= CFG.coolN) {
        let w = 0; for (let j = shadow.length - CFG.coolN; j < shadow.length; j++) w += shadow[j];
        cool = w / CFG.coolN < CFG.coolMin;
      }
      if (i === n - 1) {
        last = s; cooled = cool && !!s.dir;
        if (cooled) last = Object.assign({}, s, { dir: 0, lvl: 0, why: ['พักสัญญาณ: ผลล่าสุดแย่กว่าปกติ'] });
        break;
      }
      if (s.dir) {
        const r = cs[i + 1], d = r.c - r.o;
        if (d !== 0) {
          const win = (d > 0) === (s.dir > 0);
          shadow.push(win ? 1 : 0);
          if (!cool) res.push({ i, t: cs[i + 1].t, dir: s.dir, win, lvl: s.lvl });
        }
      }
    }
    return { res, last, cooled };
  }

  // สุขภาพของแต่ละกลยุทธ์ ณ แท่งล่าสุด (ใช้แสดงในแท็บวิเคราะห์)
  function health(ind, i) {
    const out = [];
    for (let k = 0; k < NS; k++) { const s = stratP(ind, k, i + 1); out.push({ k, name: CFG.names[k], n: s.n, p: s.p, on: s.n >= CFG.minN && s.p >= CFG.minP, now: ind.raw[k][i] || 0 }); }
    return out;
  }

  function stats(res, n) {
    const a = res.slice(-n), w = a.filter((x) => x.win).length;
    const b = a.filter((x) => x.dir > 0), s = a.filter((x) => x.dir < 0);
    return {
      n: a.length, wins: w, losses: a.length - w, rate: a.length ? w / a.length : null,
      buy: { n: b.length, w: b.filter((x) => x.win).length }, sell: { n: s.length, w: s.filter((x) => x.win).length },
    };
  }
  // จำนวนไม้ที่แพ้ติดท้ายสุด
  function lossStreak(res) { let k = 0; for (let i = res.length - 1; i >= 0 && !res[i].win; i--) k++; return k; }
  function maxStreak(res) { let m = 0, k = 0; for (const r of res) { k = r.win ? 0 : k + 1; if (k > m) m = k; } return m; }
  function martingaleStep(res, max) { return (lossStreak(res) % max) + 1; }

  // เผื่อใช้ทดสอบย้อนหลังด้วย Node: E.run(candles, {kind})
  function run(cs, opts) { const ind = build(cs, opts); return Object.assign({ ind }, analyze(cs, ind)); }

  root.NoarEngine = { CFG, NS, build, signalAt, analyze, stats, health, trendDir, lossStreak, maxStreak, martingaleStep, snapshot, run };
  if (typeof module !== 'undefined') module.exports = root.NoarEngine;
})(typeof window !== 'undefined' ? window : globalThis);
