/* NOARSignal · Tradeify analyzer — วิเคราะห์แนวโน้มตลาดรายสัญลักษณ์ (ฟังก์ชันล้วน ไม่แตะ DOM)
 * อินพุต = ข้อมูลจาก /api/analyze (แท่งรายวัน ~1 ปี + VIX/ดัชนีอ้างอิง + พาดหัวข่าว + งบ/มูลค่า (ถ้ามี) + Fear&Greed คริปโต)
 * เอาต์พุต = แนวโน้ม · เหตุผลเทคนิค/พื้นฐาน · อารมณ์ตลาด · แผนเทรด 2 แบบ · ความเสี่ยง · ความมั่นใจ (%)
 * ข้อจำกัด: กฎทั้งหมดเป็นเกณฑ์มาตรฐานที่ตั้งเอง ยังไม่ได้ backtest · "ความมั่นใจ" = ความสอดคล้องของสัญญาณ ไม่ใช่โอกาสกำไร */
(function (root) {
  'use strict';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lastOf = (a) => a[a.length - 1];
  const nulls = (n) => new Array(n).fill(null);
  const sgn = (v) => (v > 0 ? 1 : v < 0 ? -1 : 0);

  /* ---------- ตัวชี้วัด ---------- */
  function sma(a, n) {
    const o = nulls(a.length); let s = 0;
    for (let i = 0; i < a.length; i++) { s += a[i]; if (i >= n) s -= a[i - n]; if (i >= n - 1) o[i] = s / n; }
    return o;
  }
  function ema(a, n, from) {
    from = from || 0;
    const o = nulls(a.length); if (a.length - from < n) return o;
    let e = 0; for (let i = from; i < from + n; i++) e += a[i]; e /= n; o[from + n - 1] = e;
    const k = 2 / (n + 1);
    for (let i = from + n; i < a.length; i++) { e = a[i] * k + e * (1 - k); o[i] = e; }
    return o;
  }
  function rsi(c, n) {
    n = n || 14; const o = nulls(c.length); if (c.length <= n) return o;
    let g = 0, l = 0;
    for (let i = 1; i <= n; i++) { const d = c[i] - c[i - 1]; if (d >= 0) g += d; else l -= d; }
    g /= n; l /= n; o[n] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
    for (let i = n + 1; i < c.length; i++) {
      const d = c[i] - c[i - 1];
      g = (g * (n - 1) + Math.max(d, 0)) / n; l = (l * (n - 1) + Math.max(-d, 0)) / n;
      o[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
    }
    return o;
  }
  function atr(h, l, c, n) {
    n = n || 14; const o = nulls(c.length); if (c.length <= n) return o;
    const tr = (i) => Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
    let a = 0; for (let i = 1; i <= n; i++) a += tr(i); a /= n; o[n] = a;
    for (let i = n + 1; i < c.length; i++) { a = (a * (n - 1) + tr(i)) / n; o[i] = a; }
    return o;
  }
  function adx(h, l, c, n) {
    n = n || 14; const len = c.length, A = nulls(len), P = nulls(len), M = nulls(len);
    if (len < 2 * n + 1) return { adx: A, pdi: P, mdi: M };
    let trS = 0, pS = 0, mS = 0; const dx = nulls(len);
    for (let i = 1; i < len; i++) {
      const up = h[i] - h[i - 1], dn = l[i - 1] - l[i];
      const pdm = up > dn && up > 0 ? up : 0, mdm = dn > up && dn > 0 ? dn : 0;
      const tr = Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
      if (i <= n) { trS += tr; pS += pdm; mS += mdm; } else { trS = trS - trS / n + tr; pS = pS - pS / n + pdm; mS = mS - mS / n + mdm; }
      if (i >= n) {
        const pdi = trS ? (100 * pS) / trS : 0, mdi = trS ? (100 * mS) / trS : 0, s = pdi + mdi;
        P[i] = pdi; M[i] = mdi; dx[i] = s === 0 ? 0 : (100 * Math.abs(pdi - mdi)) / s;
      }
    }
    let a = 0; for (let i = n; i < 2 * n; i++) a += dx[i]; a /= n; A[2 * n - 1] = a;
    for (let i = 2 * n; i < len; i++) { a = (a * (n - 1) + dx[i]) / n; A[i] = a; }
    return { adx: A, pdi: P, mdi: M };
  }
  function macd(c) {
    const e12 = ema(c, 12), e26 = ema(c, 26), line = nulls(c.length);
    let first = -1;
    for (let i = 0; i < c.length; i++) if (e12[i] != null && e26[i] != null) { line[i] = e12[i] - e26[i]; if (first < 0) first = i; }
    const sig = first < 0 ? nulls(c.length) : ema(line.map((v) => (v == null ? 0 : v)), 9, first);
    return { line, sig };
  }
  function boll(c, n, k) {
    n = n || 20; k = k || 2; const m = sma(c, n), up = nulls(c.length), lo = nulls(c.length);
    for (let i = n - 1; i < c.length; i++) {
      let s = 0; for (let j = i - n + 1; j <= i; j++) s += (c[j] - m[i]) * (c[j] - m[i]);
      const sd = Math.sqrt(s / n); up[i] = m[i] + k * sd; lo[i] = m[i] - k * sd;
    }
    return { mid: m, up, lo };
  }
  function pivots(h, l, k) {
    k = k || 4; const hi = [], lo = [];
    for (let i = k; i < h.length - k; i++) {
      let isH = true, isL = true;
      for (let j = i - k; j <= i + k; j++) { if (j === i) continue; if (h[j] > h[i]) isH = false; if (l[j] < l[i]) isL = false; }
      if (isH) hi.push({ i, v: h[i] }); if (isL) lo.push({ i, v: l[i] });
    }
    return { hi, lo };
  }
  const stdev = (a) => { if (a.length < 2) return 0; const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) * (y - m), 0) / a.length); };

  /* ---------- ข่าว: ประเมินน้ำเสียงคร่าวๆ จากพาดหัว (อังกฤษ) ---------- */
  const POS = /\b(surge[sd]?|soar[s]?|jump[s]?|rall(y|ies|ied)|beat[s]?|record|upgrade[sd]?|gain[s]?|rise[s]?|rose|growth|bullish|approval|approved|partnership|breakthrough|strong|outperform|buyback|profit)\b/i;
  const NEG = /\b(plunge[sd]?|slump[s]?|fall[s]?|fell|drop[s]?|dropped|miss(es|ed)?|downgrade[sd]?|lawsuit|probe|investigation|crash(es|ed)?|fraud|ban(s|ned)?|sell-?off|layoffs?|recall|warning|bearish|cuts?|weak|loss(es)?|hack(ed)?|bankrupt(cy)?|fine[sd]?|tariff)\b/i;
  function newsTone(news) {
    let pos = 0, neg = 0;
    (news || []).forEach((n) => { const t = String(n.title || ''); const p = POS.test(t), q = NEG.test(t); if (p && !q) pos++; else if (q && !p) neg++; });
    const k = pos + neg;
    return { pos, neg, n: (news || []).length, tone: k ? (pos - neg) / k : 0, k };
  }

  /* ---------- วิเคราะห์ ---------- */
  function analyze(d) {
    const cs = d && d.candles;
    if (!cs || cs.length < 60) return { ok: false, error: 'ข้อมูลราคาไม่พอวิเคราะห์ (ต้องมีแท่งรายวันอย่างน้อย 60 แท่ง) — สัญลักษณ์นี้อาจเพิ่งเข้าตลาดหรือไม่มีข้อมูล' };
    const T = cs.map((x) => x[0]), O = cs.map((x) => x[1]), H = cs.map((x) => x[2]), L = cs.map((x) => x[3]), C = cs.map((x) => x[4]), V = cs.map((x) => x[5] || 0);
    const n = C.length, i = n - 1;
    const type = d.type || '';
    const isCrypto = type === 'CRYPTOCURRENCY', isFx = type === 'CURRENCY', isEq = type === 'EQUITY' || type === 'ETF';
    const p = Number.isFinite(d.price) && d.price > 0 ? d.price : C[i];
    const dp = isFx && p >= 1 ? (p >= 50 ? 3 : 5) : !isFx && p >= 1 ? 2 : Math.min(10, Math.ceil(-Math.log10(p)) + 4);   // ราคาต่ำกว่า 1 → เก็บทศนิยมให้เหลืออย่างน้อย 4 หลักสำคัญ (เช่น SHIB)

    const s20 = sma(C, 20), s50 = sma(C, 50), s200 = n >= 200 ? sma(C, 200) : nulls(n);
    const e20 = ema(C, 20), R = rsi(C, 14), AT = atr(H, L, C, 14), AD = adx(H, L, C, 14), MC = macd(C), BB = boll(C, 20, 2);
    const A = AT[i], atrPct = (A / p) * 100;
    const rsiV = R[i], adxV = AD.adx[i], pdi = AD.pdi[i], mdi = AD.mdi[i];
    const hist = MC.line[i] - MC.sig[i];
    const pv = pivots(H, L, 4);
    const ret = (k) => (n > k ? C[i] / C[i - k] - 1 : 0);
    const ret20 = ret(20), ret60 = ret(60), ret5 = ret(5), chg1 = n > 1 ? p / C[i - 1] - 1 : 0;
    const z20 = ret20 / ((atrPct / 100) * Math.sqrt(20) || 1);

    /* โครงสร้างราคา: swing high/low 2 จุดล่าสุด */
    let struct = 0, structTxt = 'โครงสร้างราคายังไม่ชัด (ไม่มี swing ชัดเจนพอ)';
    if (pv.hi.length >= 2 && pv.lo.length >= 2) {
      const h1 = pv.hi[pv.hi.length - 1].v, h0 = pv.hi[pv.hi.length - 2].v, l1 = pv.lo[pv.lo.length - 1].v, l0 = pv.lo[pv.lo.length - 2].v;
      const hh = h1 > h0, hl = l1 > l0;
      if (hh && hl) { struct = 1; structTxt = 'โครงสร้าง Higher High + Higher Low (จุดสูง/จุดต่ำยกสูงขึ้น)'; }
      else if (!hh && !hl) { struct = -1; structTxt = 'โครงสร้าง Lower High + Lower Low (จุดสูง/จุดต่ำต่ำลง)'; }
      else structTxt = hh ? 'จุดสูงทำ High ใหม่ แต่จุดต่ำยังไม่ยกขึ้น — โครงสร้างผสม' : 'จุดต่ำยกขึ้น แต่จุดสูงยังไม่ผ่านเดิม — โครงสร้างผสม (บีบตัว)';
    }

    /* สัญญาณเทคนิค (dir −1..+1, w = น้ำหนัก) */
    const pc = (a, b) => (((a / b) - 1) * 100).toFixed(1) + '%';
    const sig = [];
    const add = (w, dir, t) => sig.push({ w, dir: clamp(dir, -1, 1), t });
    add(1.5, p > s50[i] ? 1 : -1, 'ราคา' + (p > s50[i] ? 'อยู่เหนือ' : 'อยู่ใต้') + ' SMA50 (' + s50[i].toFixed(dp) + ', ห่าง ' + pc(p, s50[i]) + ')');
    add(1, s20[i] > s50[i] ? 1 : -1, 'SMA20 ' + (s20[i] > s50[i] ? 'อยู่เหนือ' : 'อยู่ใต้') + ' SMA50 — ค่าเฉลี่ยระยะสั้น' + (s20[i] > s50[i] ? 'นำ' : 'ตาม') + 'ระยะกลาง');
    if (s200[i] != null) {
      add(1.5, s50[i] > s200[i] ? 1 : -1, 'SMA50 ' + (s50[i] > s200[i] ? 'เหนือ' : 'ใต้') + ' SMA200 ' + (s50[i] > s200[i] ? '(โซนขาขึ้นระยะยาว)' : '(โซนขาลงระยะยาว)'));
      add(1, p > s200[i] ? 1 : -1, 'ราคา' + (p > s200[i] ? 'ยืนเหนือ' : 'ต่ำกว่า') + ' SMA200 (' + s200[i].toFixed(dp) + ')');
    }
    if (n >= 61 && s50[i - 10] != null) {
      const sl = (s50[i] - s50[i - 10]) / A;
      add(1, clamp(sl / 1.0, -1, 1), 'SMA50 ' + (sl > 0.3 ? 'ชันขึ้น' : sl < -0.3 ? 'ชันลง' : 'แทบราบ') + ' (10 แท่งล่าสุด ' + (sl >= 0 ? '+' : '') + sl.toFixed(2) + ' ATR)');
    }
    add(2, struct, structTxt);
    {
      const same = (hist > 0) === (MC.line[i] > 0);
      add(1.5, sgn(hist) * (same ? 1 : 0.5), 'MACD ' + (MC.line[i] > 0 ? 'เหนือ' : 'ใต้') + ' 0 · ฮิสโตแกรม' + (hist > 0 ? 'บวก (แรงซื้อเพิ่ม)' : 'ลบ (แรงขายเพิ่ม)'));
    }
    {
      const r = rsiV, d = r >= 60 ? 1 : r >= 52 ? 0.5 : r > 48 ? 0 : r > 40 ? -0.5 : -1;
      add(1, d, 'RSI(14) = ' + r.toFixed(1) + (r >= 70 ? ' (ซื้อมากเกิน)' : r <= 30 ? ' (ขายมากเกิน)' : r >= 52 ? ' (โมเมนตัมฝั่งบวก)' : r <= 48 ? ' (โมเมนตัมฝั่งลบ)' : ' (กลางๆ)'));
    }
    add(1, clamp(z20 / 1.5, -1, 1), 'ผลตอบแทน 20 วัน ' + (ret20 >= 0 ? '+' : '') + (ret20 * 100).toFixed(1) + '% (60 วัน ' + (ret60 >= 0 ? '+' : '') + (ret60 * 100).toFixed(1) + '%)');
    add(1, sgn(pdi - mdi) * clamp(adxV / 30, 0, 1), 'ADX ' + adxV.toFixed(0) + ' · +DI ' + (pdi > mdi ? 'นำ' : 'ตาม') + ' −DI — ' + (adxV >= 25 ? 'เทรนด์แข็งแรง' : adxV >= 18 ? 'เทรนด์ปานกลาง' : 'เทรนด์อ่อน/ไม่มีเทรนด์'));

    let sw = 0, sd = 0; sig.forEach((x) => { sw += x.w; sd += x.w * x.dir; });
    const score = sd / sw;
    /* กันเข้าใจผิดว่าเป็นเทรนด์: ในกรอบไซด์เวย์ราคาแกว่งขึ้นลงเป็นคลื่น ตัวชี้วัดระยะสั้นจะเอนไปทางใดทางหนึ่งได้เสมอ
       เทรนด์จริงต้องให้ค่าเฉลี่ย SMA50 เคลื่อนไปทางเดียวกันอย่างน้อย 0.75 ATR ต่อ 20 แท่ง */
    const j50 = Math.max(49, i - 20);
    const slope20 = i - j50 >= 10 ? ((s50[i] - s50[j50]) / A) * (20 / (i - j50)) : null;
    const slopeOK = slope20 == null || (sgn(slope20) === sgn(score) && Math.abs(slope20) >= 0.75);
    let trend = 'side';
    if (adxV >= 15 && Math.abs(score) >= 0.25 && slopeOK) trend = score > 0 ? 'up' : 'down';
    const swingOnly = trend === 'side' && adxV >= 15 && Math.abs(score) >= 0.25 && !slopeOK;
    const tdir = trend === 'up' ? 1 : trend === 'down' ? -1 : 0;
    const dirSigs = sig.filter((x) => Math.abs(x.dir) >= 0.5);
    const agreeN = tdir ? dirSigs.filter((x) => sgn(x.dir) === tdir).length : 0;
    const agree = dirSigs.length ? agreeN / dirSigs.length : 0;

    /* ระดับสำคัญ */
    const hi20 = Math.max(...H.slice(-20)), lo20 = Math.min(...L.slice(-20));
    const hi52 = Number.isFinite(d.hi52) ? d.hi52 : Math.max(...H.slice(-252)), lo52 = Number.isFinite(d.lo52) ? d.lo52 : Math.min(...L.slice(-252));
    const uniq = (a) => a.filter((v, k) => k === 0 || Math.abs(v - a[k - 1]) > 0.5 * A);   // รวมระดับที่เกือบซ้ำกัน
    const supArr = uniq(pv.lo.filter((x) => x.v < p).map((x) => x.v).sort((a, b) => b - a));
    const resArr = uniq(pv.hi.filter((x) => x.v > p).map((x) => x.v).sort((a, b) => a - b));
    const sup = supArr.length ? supArr[0] : lo20, sup2 = supArr.length > 1 ? supArr[1] : null;
    const res = resArr.length ? resArr[0] : hi20, res2 = resArr.length > 1 ? resArr[1] : null;
    const swHi = pv.hi.length ? pv.hi[pv.hi.length - 1].v : hi20, swLo = pv.lo.length ? pv.lo[pv.lo.length - 1].v : lo20;

    /* ข้อมูลเสริม (ไม่ให้คะแนนเทรนด์) */
    const bbw = BB.mid[i] ? (BB.up[i] - BB.lo[i]) / BB.mid[i] : 0;
    const bbwHist = []; for (let k = Math.max(19, n - 120); k < n; k++) if (BB.mid[k]) bbwHist.push((BB.up[k] - BB.lo[k]) / BB.mid[k]);
    const squeeze = bbwHist.length > 30 && bbw <= bbwHist.slice().sort((a, b) => a - b)[Math.floor(bbwHist.length * 0.2)];
    const pctB = BB.up[i] > BB.lo[i] ? (p - BB.lo[i]) / (BB.up[i] - BB.lo[i]) : 0.5;
    const volOK = V.slice(-20).some((x) => x > 0);
    const vAvg = volOK ? V.slice(-21, -1).reduce((x, y) => x + y, 0) / 20 : 0;
    const vRatio = vAvg ? V[i] / vAvg : null;
    const pos52 = hi52 > lo52 ? (p - lo52) / (hi52 - lo52) : 0.5;
    const rets = []; for (let k = 1; k < n; k++) rets.push(C[k] / C[k - 1] - 1);
    const vol10 = stdev(rets.slice(-10)), vol60 = stdev(rets.slice(-60)), volRatio = vol60 ? vol10 / vol60 : 1;
    let maxGap = 0; for (let k = Math.max(1, n - 60); k < n; k++) maxGap = Math.max(maxGap, Math.abs(O[k] / C[k - 1] - 1));

    const tech = sig.map((x) => ({ d: Math.abs(x.dir) >= 0.5 ? sgn(x.dir) : 0, t: x.t }));
    const extra = [];
    extra.push({ d: 0, t: 'ATR(14) ≈ ' + A.toFixed(dp) + ' (' + atrPct.toFixed(1) + '% ของราคา) · 52 สัปดาห์: ' + lo52.toFixed(dp) + ' – ' + hi52.toFixed(dp) + ' (ราคาอยู่ที่ ' + Math.round(pos52 * 100) + '% ของกรอบ)' });
    if (slope20 != null) extra.push({ d: 0, t: 'SMA50 เคลื่อน ' + (slope20 >= 0 ? '+' : '') + slope20.toFixed(2) + ' ATR ต่อ 20 แท่ง' + (swingOnly ? ' — ตัวชี้วัดระยะสั้นเอนไปทาง' + (score > 0 ? 'บวก' : 'ลบ') + ' แต่ค่าเฉลี่ยระยะกลางแทบไม่ไปไหน จึงนับเป็นการแกว่งในกรอบ ไม่ใช่เทรนด์' : '') });
    extra.push({ d: 0, t: 'Bollinger: %B ' + Math.round(pctB * 100) + '%' + (squeeze ? ' · แบนด์วิดท์แคบสุดช่วง 20% ล่างของปีนี้ (บีบตัว — มักตามด้วยการเคลื่อนไหวแรง ทิศทางไม่แน่)' : '') });
    if (vRatio != null) extra.push({ d: 0, t: 'วอลุ่มล่าสุดเป็น ' + vRatio.toFixed(1) + '× ของค่าเฉลี่ย 20 วัน' + (vRatio >= 1.5 ? ' (คึกคักผิดปกติ)' : vRatio <= 0.6 ? ' (เบาบาง)' : '') });
    extra.push({ d: 0, t: 'แนวรับ ' + sup.toFixed(dp) + (sup2 ? ' / ' + sup2.toFixed(dp) : '') + ' · แนวต้าน ' + res.toFixed(dp) + (res2 ? ' / ' + res2.toFixed(dp) : '') + ' (จาก swing high/low รายวัน)' });

    /* ---------- ปัจจัยพื้นฐาน / ข่าว / ภาพรวมตลาด ---------- */
    const fund = d.fund || null, fl = [];
    const fadd = (w, dir, t) => fl.push({ w, dir, t });
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    if (fund) {
      const pe = num(fund.pe), fpe = num(fund.fpe), rg = num(fund.revGrowth), eg = num(fund.earnGrowth), pm = num(fund.margin), roe = num(fund.roe), de = num(fund.debtEq);
      const up = num(fund.target) && p ? fund.target / p - 1 : null, rec = num(fund.recMean);
      if (pe != null) fadd(1, pe < 0 ? -1 : pe < 15 ? 1 : pe > 40 ? -1 : 0, 'P/E ' + pe.toFixed(1) + (pe < 0 ? ' (ขาดทุน)' : pe < 15 ? ' (ถูกเมื่อเทียบกำไร)' : pe > 40 ? ' (แพง — ราคาพึ่งการเติบโตสูง)' : ' (ระดับกลาง)') + (fpe != null ? ' · Forward P/E ' + fpe.toFixed(1) : ''));
      else if (fpe != null) fadd(0.5, fpe < 15 ? 1 : fpe > 40 ? -1 : 0, 'Forward P/E ' + fpe.toFixed(1));
      if (rg != null) fadd(1, rg > 0.1 ? 1 : rg < 0 ? -1 : 0, 'รายได้โตเทียบปีก่อน ' + (rg * 100).toFixed(1) + '%');
      if (eg != null) fadd(1, eg > 0.1 ? 1 : eg < 0 ? -1 : 0, 'กำไรโตเทียบปีก่อน ' + (eg * 100).toFixed(1) + '%');
      if (pm != null) fadd(1, pm > 0.15 ? 1 : pm < 0.03 ? -1 : 0, 'อัตรากำไรสุทธิ ' + (pm * 100).toFixed(1) + '%');
      if (roe != null) fadd(0.5, roe > 0.15 ? 1 : roe < 0.05 ? -1 : 0, 'ROE ' + (roe * 100).toFixed(1) + '%');
      if (de != null) fadd(0.5, de > 200 ? -1 : de < 80 ? 1 : 0, 'หนี้สิน/ทุน ' + de.toFixed(0) + '%' + (de > 200 ? ' (ภาระหนี้สูง)' : ''));
      if (up != null) fadd(1, up > 0.15 ? 1 : up < 0 ? -1 : 0, 'ราคาเป้าหมายนักวิเคราะห์ (เฉลี่ย' + (num(fund.nAnalyst) ? ' ' + fund.nAnalyst + ' ราย' : '') + ') ' + fund.target.toFixed(dp) + ' → ' + (up >= 0 ? 'upside ' : 'downside ') + Math.abs(up * 100).toFixed(0) + '%');
      if (rec != null) fadd(0.5, rec <= 2 ? 1 : rec >= 3.5 ? -1 : 0, 'คำแนะนำนักวิเคราะห์เฉลี่ย ' + rec.toFixed(1) + '/5 (1 = ซื้อแรง, 5 = ขาย)');
    }
    // ภาพรวมตลาด / เทียบดัชนี
    if (d.bench && d.bench.closes && d.bench.closes.length > 60 && n > 60) {
      const bc = d.bench.closes, b60 = bc[bc.length - 1] / bc[bc.length - 61] - 1, rel = ret60 - b60;
      fadd(0.75, rel > 0.03 ? 1 : rel < -0.03 ? -1 : 0, '60 วัน ' + (rel >= 0 ? 'แรงกว่า' : 'อ่อนกว่า') + ' ' + (d.bench.name || d.bench.sym) + ' ' + Math.abs(rel * 100).toFixed(1) + ' จุด % (ตัวนี้ ' + (ret60 * 100).toFixed(1) + '% · ดัชนี ' + (b60 * 100).toFixed(1) + '%)');
    }
    if (d.fng && Number.isFinite(d.fng.value)) fadd(0.5, 0, 'ดัชนี Fear & Greed คริปโต ' + d.fng.value + '/100 (' + (d.fng.label || '') + ')');
    const vix = d.vix && Number.isFinite(d.vix.last) ? d.vix : null;
    if (vix && !isCrypto) fadd(0.5, 0, 'VIX ' + vix.last.toFixed(1) + (vix.last > 25 ? ' — ตลาดหุ้นสหรัฐตื่นกลัว' : vix.last < 15 ? ' — ตลาดสงบ/ชะล่าใจ' : ' — ระดับปกติ'));
    const nt = newsTone(d.news);
    if (nt.n) fadd(0.75, nt.k >= 2 ? sgn(nt.tone) * (Math.abs(nt.tone) >= 0.34 ? 1 : 0) : 0, 'พาดหัวข่าวล่าสุด ' + nt.n + ' ข่าว: บวก ' + nt.pos + ' · ลบ ' + nt.neg + ' (ประเมินคร่าวๆ จากคำในพาดหัว ไม่ได้อ่านเนื้อข่าว)');
    if (!fund && isEq) fl.unshift({ w: 0, dir: 0, t: 'ดึงงบการเงินไม่ได้ในตอนนี้ — สรุปพื้นฐานจากข่าวและภาพรวมตลาดเท่านั้น' });
    if (!fund && !isEq) fl.unshift({ w: 0, dir: 0, t: (isCrypto ? 'คริปโต' : isFx ? 'คู่เงิน' : 'สินทรัพย์ประเภทนี้') + 'ไม่มีงบการเงินแบบหุ้น — ใช้ข่าว ภาพรวมตลาด และอารมณ์ตลาดแทน' });
    let fw = 0, fs = 0; fl.forEach((x) => { fw += x.w; fs += x.w * x.dir; });
    const fundScore = fw ? fs / fw : 0;
    const fundDir = Math.abs(fundScore) >= 0.25 ? sgn(fundScore) : 0;
    const fundHas = fl.filter((x) => x.w > 0 && x.dir !== 0).length >= 2;
    const fundamentals = fl.map((x) => ({ d: Math.abs(x.dir) >= 0.5 ? sgn(x.dir) : 0, t: x.t }));

    /* ---------- อารมณ์ตลาด (0 = กลัวสุด, 100 = โลภสุด) ---------- */
    const mc = []; // [weight, score0-100, text]
    mc.push([25, clamp(((rsiV - 25) / 50) * 100, 0, 100), 'RSI ' + rsiV.toFixed(0)]);
    mc.push([20, clamp(pos52 * 100, 0, 100), 'ราคาอยู่ที่ ' + Math.round(pos52 * 100) + '% ของกรอบ 52 สัปดาห์']);
    mc.push([15, clamp(50 + (z20 / 2) * 50, 0, 100), 'โมเมนตัม 20 วัน ' + (ret20 >= 0 ? '+' : '') + (ret20 * 100).toFixed(1) + '%']);
    mc.push([15, clamp(50 + ((p - s50[i]) / A / 4) * 50, 0, 100), 'ห่างจาก SMA50 ' + ((p - s50[i]) / A).toFixed(1) + ' ATR']);
    {
      let vs = 50, vt = 'ความผันผวนช่วงสั้นปกติ';
      if (ret5 < 0 && volRatio > 1.3) { vs = clamp(50 - (volRatio - 1.3) * 40, 5, 50); vt = 'ราคาร่วง + ผันผวนเร่งตัว (ตื่นกลัว)'; }
      else if (ret5 > 0 && volRatio < 0.9) { vs = clamp(50 + (0.9 - volRatio) * 80, 50, 95); vt = 'ราคาขึ้นเงียบๆ ผันผวนต่ำ (ชะล่าใจ)'; }
      else if (ret5 > 0 && volRatio > 1.3) { vs = 62; vt = 'ราคาขึ้นแรง ผันผวนสูง (ไล่ราคา)'; }
      mc.push([10, vs, vt]);
    }
    if (isCrypto && d.fng && Number.isFinite(d.fng.value)) mc.push([15, clamp(d.fng.value, 0, 100), 'Fear & Greed คริปโต ' + d.fng.value]);
    else if (vix) mc.push([15, clamp(100 - ((vix.last - 12) / 18) * 85, 5, 95), 'VIX ' + vix.last.toFixed(1)]);
    let mw = 0, ms = 0; mc.forEach((x) => { mw += x[0]; ms += x[0] * x[1]; });
    const mood = Math.round(ms / mw);
    const moodKey = mood >= 65 ? 'greed' : mood <= 35 ? 'fear' : 'wait';
    const moodWhy = mc.slice().sort((a, b) => Math.abs(b[1] - 50) * b[0] - Math.abs(a[1] - 50) * a[0]).slice(0, 3).map((x) => x[2]);
    let moodNote;
    if (moodKey === 'greed') moodNote = mood >= 80 ? 'โลภจัด — ตลาดไล่ราคา ระวังการพักตัวแรง' : 'โลภ — ผู้ซื้อมั่นใจ แต่ราคาเริ่มตึง ไม่ควรไล่ซื้อปลายคลื่น';
    else if (moodKey === 'fear') moodNote = mood <= 20 ? 'กลัวจัด — แรงขายตื่นตระหนก มักใกล้จุดเด้งแต่ยังไม่รู้ว่าจบเมื่อไร' : 'กลัว — ผู้ขายคุมเกม รอสัญญาณฐานก่อนค่อยสวน';
    else moodNote = squeeze ? 'รอจังหวะ — ตลาดบีบตัว นักลงทุนรอตัวจุดชนวน (เบรกกรอบ)' : 'รอจังหวะ — อารมณ์กลางๆ ยังไม่มีฝ่ายใดครองตลาดชัด';

    /* ---------- แผนเทรด ---------- */
    const lc = (v) => Number(v.toFixed(dp));
    const mk = (side, label, status, cond, entry, sl, tp1, tp2) => {
      const risk = Math.abs(entry - sl) || A;
      return { side, label, status, cond, entry: lc(entry), sl: lc(sl), tp1: lc(tp1), tp2: lc(tp2), rr1: +(Math.abs(tp1 - entry) / risk).toFixed(2), rr2: +(Math.abs(tp2 - entry) / risk).toFixed(2), riskPct: +((risk / entry) * 100).toFixed(2) };
    };
    const rClamp = (r) => clamp(r, 1 * A, 3 * A);
    const follow = { title: 'Follow trend — เล่นตามเทรนด์', legs: [], notes: [] };
    const contra = { title: 'Contrarian — เล่นสวน/กลับตัว', legs: [], notes: [] };
    const ext = (p - e20[i]) / A;

    if (trend === 'up') {
      const pull = ext > 1.0, entry = pull ? e20[i] + 0.25 * A : p;
      const risk = rClamp(entry - (swLo < entry ? swLo - 0.25 * A : entry - 2 * A));
      follow.legs.push(mk('BUY', 'ซื้อตามเทรนด์ขาขึ้น', pull ? 'รอย่อ' : 'พร้อมเข้า',
        pull ? 'ราคาวิ่งห่าง EMA20 ' + ext.toFixed(1) + ' ATR — ไม่ไล่ราคา รอย่อมาแถว ' + lc(entry) + ' แล้วมีแท่งยืนยัน' : 'ราคายังไม่ห่าง EMA20 เกิน 1 ATR — เข้าได้ หรือรอย่อใกล้ EMA20 (' + lc(e20[i]) + ') จะได้ราคาดีกว่า',
        entry, entry - risk, entry + 1.5 * risk, entry + 3 * risk));
      if (res < entry + 1.5 * risk) follow.notes.push('แนวต้าน ' + lc(res) + ' อยู่ก่อน TP1 — พิจารณาทยอยปิดกำไรบางส่วนที่แนวต้าน');
      follow.notes.push('SL ใต้ swing low ล่าสุด (ห่างราว ' + (risk / entry * 100).toFixed(1) + '% ของราคา) · ถ้าราคาปิดรายวันใต้ SMA50 (' + lc(s50[i]) + ') ถือว่าเทรนด์เสีย');
    } else if (trend === 'down') {
      const pull = -ext > 1.0, entry = pull ? e20[i] - 0.25 * A : p;
      const risk = rClamp((swHi > entry ? swHi + 0.25 * A : entry + 2 * A) - entry);
      follow.legs.push(mk('SELL', 'ขาย/ชอร์ตตามเทรนด์ขาลง', pull ? 'รอเด้ง' : 'พร้อมเข้า',
        pull ? 'ราคาร่วงห่าง EMA20 ' + (-ext).toFixed(1) + ' ATR — ไม่ไล่ขาย รอเด้งขึ้นมาแถว ' + lc(entry) + ' แล้วมีแท่งกลับลง' : 'ราคายังไม่ห่าง EMA20 เกิน 1 ATR — เข้าฝั่งขายได้ หรือรอเด้งใกล้ EMA20 (' + lc(e20[i]) + ')',
        entry, entry + risk, entry - 1.5 * risk, entry - 3 * risk));
      if (sup > entry - 1.5 * risk) follow.notes.push('แนวรับ ' + lc(sup) + ' อยู่ก่อน TP1 — พิจารณาทยอยปิดกำไรบางส่วนที่แนวรับ');
      follow.notes.push('หุ้น/คริปโตแบบ spot ชอร์ตไม่ได้ → ทางเลือกคือถือเงินสด/ลดสถานะ · ถ้าราคาปิดรายวันเหนือ SMA50 (' + lc(s50[i]) + ') ถือว่าเทรนด์ขาลงเสีย');
    } else {
      const rh = res, rl = sup, h = Math.max(rh - rl, A);
      const e1 = rh + 0.25 * A, r1 = rClamp(1.25 * A), e2 = rl - 0.25 * A;
      follow.legs.push(mk('BUY', 'ซื้อเมื่อเบรกขึ้น', 'รอเบรก', 'รอแท่งรายวัน "ปิด" เหนือ ' + lc(rh) + ' (วอลุ่มหนุนยิ่งดี) แล้วค่อยเข้าที่ ' + lc(e1), e1, e1 - r1, e1 + 1.5 * r1, e1 + Math.max(h, 3 * r1)));
      follow.legs.push(mk('SELL', 'ขาย/ชอร์ตเมื่อเบรกลง', 'รอเบรก', 'รอแท่งรายวัน "ปิด" ใต้ ' + lc(rl) + ' แล้วค่อยเข้าที่ ' + lc(e2), e2, e2 + r1, e2 - 1.5 * r1, e2 - Math.max(h, 3 * r1)));
      follow.notes.push('ตลาดไซด์เวย์ — "ตามเทรนด์" คือรอให้เกิดเทรนด์ก่อน ยังไม่ต้องเข้าจนกว่าจะเบรกกรอบ ' + lc(rl) + ' – ' + lc(rh) + ' ด้วยแท่งปิด (กันเบรกหลอก)');
    }

    if (trend === 'up') {
      const ob = rsiV >= 70 || p >= BB.up[i] || ext >= 2.5, entry = ob ? p : res;
      const top = Math.max(Math.max(...H.slice(-10)), entry), risk = rClamp(top + 0.5 * A - entry);
      let t1 = e20[i]; if (!(t1 < entry - 0.5 * risk)) t1 = entry - 1.5 * risk;
      let t2 = s50[i]; if (!(t2 < t1 - 0.5 * risk)) t2 = Math.min(entry - 3 * risk, t1 - 1.5 * risk);
      contra.legs.push(mk('SELL', 'ขายสวนตอนตึงตัว (ทำกำไร/ชอร์ตสั้น)', ob ? 'พร้อมเข้า' : 'รอเงื่อนไข',
        ob ? 'ตลาดตึง (RSI ' + rsiV.toFixed(0) + (p >= BB.up[i] ? ', ราคาชนขอบบน Bollinger' : '') + ') — เข้าได้เมื่อมีแท่งกลับตัว/ปิดต่ำกว่าแท่งก่อน' : 'ยังไม่ตึงพอ — รอ RSI ≥ 70 หรือราคาขึ้นไปชนแนวต้าน ' + lc(res) + ' แล้วมีแท่งกลับตัว',
        entry, entry + risk, t1, t2));
      contra.notes.push('สวนเทรนด์ขึ้น = ชนะน้อยกว่าตามเทรนด์ · เป้าแค่ "ย่อกลับ" ไม่ใช่เปลี่ยนเทรนด์ · ถ้าถือซื้ออยู่แล้ว ใช้จุดนี้ทยอยขายทำกำไรได้');
    } else if (trend === 'down') {
      const os = rsiV <= 30 || p <= BB.lo[i] || -ext >= 2.5, entry = os ? p : sup;
      const bot = Math.min(Math.min(...L.slice(-10)), entry), risk = rClamp(entry - (bot - 0.5 * A));
      let t1 = e20[i]; if (!(t1 > entry + 0.5 * risk)) t1 = entry + 1.5 * risk;
      let t2 = s50[i]; if (!(t2 > t1 + 0.5 * risk)) t2 = Math.max(entry + 3 * risk, t1 + 1.5 * risk);
      contra.legs.push(mk('BUY', 'ซื้อเก็งกำไรเด้ง (รับมีด)', os ? 'พร้อมเข้า' : 'รอเงื่อนไข',
        os ? 'ขายมากเกิน (RSI ' + rsiV.toFixed(0) + (p <= BB.lo[i] ? ', ราคาชนขอบล่าง Bollinger' : '') + ') — เข้าได้เมื่อมีแท่งกลับตัวขึ้นยืนยัน อย่าซื้อทันทีที่ยังร่วง' : 'ยังไม่ขายมากเกินพอ — รอ RSI ≤ 30 หรือราคาลงไปทดสอบแนวรับ ' + lc(sup) + ' แล้วมีแท่งกลับตัว',
        entry, entry - risk, t1, t2));
      contra.notes.push('สวนเทรนด์ลง = ความเสี่ยงสูงสุดของสองแผน · เป้าแค่ "เด้งกลับค่าเฉลี่ย" · ถ้าหลุดแนวรับให้ตัดทันที ห้ามเฉลี่ยขาลง');
    } else {
      const rh = res, rl = sup, mid = (rh + rl) / 2, r1 = rClamp(0.75 * A + 0.25 * A);
      const nearL = p - rl <= 0.5 * A, nearH = rh - p <= 0.5 * A;
      const eB = nearL ? p : rl + 0.25 * A, eS = nearH ? p : rh - 0.25 * A;
      contra.legs.push(mk('BUY', 'ซื้อใกล้ขอบล่างกรอบ', nearL ? 'พร้อมเข้า' : 'รอเงื่อนไข', nearL ? 'ราคาอยู่ติดแนวรับ ' + lc(rl) + ' — เข้าได้เมื่อมีแท่งสะท้อนกลับ' : 'รอราคาลงมาแถวแนวรับ ' + lc(rl) + ' แล้วมีแท่งสะท้อนกลับ', eB, rl - r1, eB + Math.max(mid - eB, eB - (rl - r1)), Math.max(rh - 0.25 * A, eB + 1.5 * (eB - (rl - r1)))));
      contra.legs.push(mk('SELL', 'ขาย/ชอร์ตใกล้ขอบบนกรอบ', nearH ? 'พร้อมเข้า' : 'รอเงื่อนไข', nearH ? 'ราคาอยู่ติดแนวต้าน ' + lc(rh) + ' — เข้าได้เมื่อมีแท่งกลับลง' : 'รอราคาขึ้นมาแถวแนวต้าน ' + lc(rh) + ' แล้วมีแท่งกลับลง', eS, rh + r1, eS - Math.max(eS - mid, (rh + r1) - eS), Math.min(rl + 0.25 * A, eS - 1.5 * ((rh + r1) - eS))));
      contra.notes.push('ไซด์เวย์เหมาะกับการเล่นสวนขอบกรอบที่สุด · ถ้าแท่งรายวันปิดนอกกรอบ ให้ยกเลิกแผนทันที (กรอบกลายเป็นเบรกเอาต์)');
      if (rh - rl < 2 * A) contra.notes.push('กรอบแคบเกินไป (' + lc(rh - rl) + ' < 2 ATR) — กำไรต่อไม้น้อย ต้นทุนค่าธรรมเนียม/สเปรดกินง่าย');
    }

    /* ---------- ความเสี่ยง ---------- */
    const risks = [];
    const rk = (lv, t) => risks.push({ lv, t });
    const hiVol = isCrypto ? 6 : 4, midVol = isCrypto ? 3 : 2;
    const mainLeg = follow.legs[0];
    rk(atrPct > hiVol ? 'high' : atrPct > midVol ? 'med' : 'low', 'ผันผวนเฉลี่ยรายวันราว ' + atrPct.toFixed(1) + '% (ATR) — ราคาแกว่งวันละ ±' + (atrPct * 1.5).toFixed(1) + '% ได้ไม่แปลก');
    if (mainLeg) rk('med', 'ขนาดไม้: SL ตามแผนห่าง ' + mainLeg.riskPct + '% ของราคา → ถ้ายอมเสียไม่เกิน 1% ของพอร์ต สถานะใหญ่สุดทางทฤษฎี ≈ ' + Math.min(100, 100 / mainLeg.riskPct).toFixed(0) + '% ของพอร์ต (1% ÷ ' + mainLeg.riskPct + '%) — ในทางปฏิบัติควรเล็กกว่านี้มากเพื่อกระจายความเสี่ยง และ SL อาจโดนข้ามถ้าราคากระโดด');
    if (isEq && maxGap > 0.04) rk('high', 'เคยเปิดตลาดกระโดด (gap) สูงสุด ' + (maxGap * 100).toFixed(1) + '% ใน 60 วัน — SL อาจไม่ทำงานที่ราคาที่ตั้ง');
    if (adxV < 20 && trend !== 'side') rk('med', 'ADX ' + adxV.toFixed(0) + ' ต่ำ — เทรนด์ยังไม่แข็งแรง สัญญาณหลอกง่าย');
    if (trend === 'side') rk('med', 'ตลาดไซด์เวย์ — เบรกเอาต์หลอกและโดน SL ซ้ำๆ เป็นความเสี่ยงหลัก' + (squeeze ? ' (ตอนนี้บีบตัว อาจเบรกแรงทั้งสองทาง)' : ''));
    if (trend === 'up' && (rsiV >= 70 || ext >= 2.5)) rk('high', 'ราคาตึงตัว (RSI ' + rsiV.toFixed(0) + ', ห่าง EMA20 ' + ext.toFixed(1) + ' ATR) — เสี่ยงพักตัวแรงหลังไล่ซื้อ');
    if (trend === 'down' && (rsiV <= 30 || -ext >= 2.5)) rk('high', 'ขายมากเกินแล้ว (RSI ' + rsiV.toFixed(0) + ') — ชอร์ตตอนนี้เสี่ยงโดนเด้งสวนกลับแรง (short squeeze)');
    if (pos52 >= 0.95 && trend !== 'down') rk('med', 'ใกล้จุดสูงสุด 52 สัปดาห์ — มีแรงขายทำกำไร/แนวต้านจิตวิทยา');
    if (pos52 <= 0.1 && trend !== 'up') rk('med', 'ใกล้จุดต่ำสุด 52 สัปดาห์ — ถ้าหลุดอาจเร่งลงต่อ แต่ก็เสี่ยงเด้งแรงเช่นกัน');
    const ed = fund && num(fund.earningsAt) ? fund.earningsAt - (d.serverTime || Date.now()) : null;
    if (ed != null && ed > 0 && ed < 14 * 86400000) rk('high', 'งบจะประกาศใน ~' + Math.max(1, Math.round(ed / 86400000)) + ' วัน — ราคาอาจกระโดดสองทาง ลดไซส์หรือรอหลังงบ');
    if (vix && !isCrypto && vix.last > 25) rk('high', 'VIX ' + vix.last.toFixed(1) + ' สูง — ตลาดโดยรวมตื่นกลัว สินทรัพย์เสี่ยงมักผันผวนและร่วงพร้อมกัน');
    else if (vix && !isCrypto && vix.last > 20) rk('med', 'VIX ' + vix.last.toFixed(1) + ' เริ่มสูง — ตลาดโดยรวมระมัดระวัง');
    if (nt.k >= 2 && nt.tone <= -0.34) rk('med', 'พาดหัวข่าวเอนไปทางลบ (' + nt.neg + ' ลบ / ' + nt.pos + ' บวก) — ตรวจเนื้อข่าวก่อนเข้า');
    if (fund && num(fund.pe) > 40) rk('med', 'มูลค่าสูง (P/E ' + fund.pe.toFixed(0) + ') — ถ้าผลประกอบการพลาดเป้า ราคามักถูกลดระดับแรง');
    if (fundDir !== 0 && tdir !== 0 && fundDir !== tdir) rk('med', 'ปัจจัยพื้นฐาน/ข่าว' + (fundDir > 0 ? 'เอนบวก' : 'เอนลบ') + 'สวนทางกราฟ — สัญญาณขัดกัน ลดไซส์');
    rk('low', 'การวิเคราะห์ใช้แท่งรายวัน — จังหวะเข้าออกในกรอบเวลาสั้นอาจต่างออกไป และไม่มีข่าวนอกเหนือพาดหัวล่าสุด');
    const rs = risks.reduce((a, x) => a + (x.lv === 'high' ? 2 : x.lv === 'med' ? 1 : 0), 0);
    const riskLevel = rs >= 6 ? 'high' : rs >= 3 ? 'med' : 'low';
    risks.sort((a, b) => ({ high: 0, med: 1, low: 2 }[a.lv] - { high: 0, med: 1, low: 2 }[b.lv]));

    /* ---------- ความมั่นใจ ---------- */
    let conf;
    const parts = [];
    if (tdir) {
      conf = 40 + 30 * Math.min(1, Math.abs(score)) + 15 * agree + (adxV >= 25 ? 5 : 0);
      parts.push('ตัวชี้วัดเห็นตรงกับเทรนด์ ' + agreeN + '/' + dirSigs.length + ' ตัว', 'คะแนนเทรนด์ ' + (score >= 0 ? '+' : '') + score.toFixed(2) + ' (ช่วง −1 ถึง +1)', 'ADX ' + adxV.toFixed(0));
      if (fundHas && fundDir === tdir) { conf += 5; parts.push('พื้นฐาน/ข่าวสอดคล้อง (+5)'); }
      else if (fundHas && fundDir === -tdir) { conf -= 6; parts.push('พื้นฐาน/ข่าวสวนทาง (−6)'); }
      if ((tdir > 0 && rsiV >= 75) || (tdir < 0 && rsiV <= 25)) { conf -= 5; parts.push('RSI สุดโต่ง เสี่ยงพักตัว (−5)'); }
    } else {
      conf = 40 + 20 * (1 - Math.min(1, adxV / 25)) + 12 * (1 - Math.min(1, Math.abs(score) / 0.4));
      parts.push('ADX ' + adxV.toFixed(0) + ' (ยิ่งต่ำยิ่งไซด์เวย์)', 'คะแนนเทรนด์ ' + (score >= 0 ? '+' : '') + score.toFixed(2) + ' ใกล้ศูนย์');
      if (squeeze) { conf += 3; parts.push('Bollinger บีบตัว (+3)'); }
    }
    if (n < 200) { conf -= 5; parts.push('ข้อมูลน้อยกว่า 200 แท่ง ไม่มี SMA200 (−5)'); }
    conf = Math.round(clamp(conf, 30, 85));

    /* ---------- สรุป ---------- */
    const nm = d.name || d.sym;
    const tTxt = trend === 'up' ? 'ขาขึ้น' : trend === 'down' ? 'ขาลง' : 'Sideway';
    const moodTxt = moodKey === 'greed' ? 'โลภ' : moodKey === 'fear' ? 'กลัว' : 'รอจังหวะ';
    const summary = nm + ' แนวโน้มหลัก' + tTxt + ' (ความมั่นใจ ' + conf + '%) · อารมณ์ตลาด' + moodTxt + ' · ความเสี่ยง' + (riskLevel === 'high' ? 'สูง' : riskLevel === 'med' ? 'ปานกลาง' : 'ต่ำ');
    const why = trend === 'up' ? 'ราคาและค่าเฉลี่ยเรียงตัวขึ้น โมเมนตัมหนุน' : trend === 'down' ? 'ราคาและค่าเฉลี่ยเรียงตัวลง โมเมนตัมกด' : 'ราคาวนในกรอบ ' + lc(sup) + ' – ' + lc(res) + ' ไม่มีเทรนด์ชัด';

    return {
      ok: true, sym: d.sym, name: nm, type, currency: d.currency || '', exchange: d.exchange || '', dp, price: p, chg1d: chg1, ret5, ret20, ret60,
      trend, score: +score.toFixed(3), summary, why, techReasons: tech.concat(extra), fundReasons: fundamentals, fundDir, fundHas,
      mood: { score: mood, key: moodKey, label: moodTxt, note: moodNote, why: moodWhy },
      plans: { follow, contra }, risks, riskLevel,
      confidence: { pct: conf, parts },
      levels: { sup, sup2, res, res2, hi52, lo52, atr: A, atrPct },
      ind: { rsi: rsiV, adx: adxV, sma20: s20[i], sma50: s50[i], sma200: s200[i], ema20: e20[i], macdHist: hist },
      news: (d.news || []).slice(0, 6), alts: d.alts || [], asOf: T[n - 1], bars: n,
    };
  }

  root.NoarAnalyze = { analyze, sma, ema, rsi, atr, adx, macd, boll, pivots, newsTone };
  if (typeof module !== 'undefined') module.exports = root.NoarAnalyze;
})(typeof window !== 'undefined' ? window : globalThis);
