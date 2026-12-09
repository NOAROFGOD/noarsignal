/* NOARSignal Learning & Validation v36 (P6) — จัดผลไม้ (gross target / net กำไร / เสมอตัว / net ขาดทุน) · ตัวชี้วัดประสิทธิภาพ · อนุกรมวิธานความผิดพลาด ·
 * Monte Carlo (block bootstrap) · ค้นหา \"กระเป๋า\" ที่แพ้ซ้ำ ๆ พร้อมแก้ multiple-testing · ด่าน promote แบบมีหลักฐาน · ทะเบียนเวอร์ชัน + rollback
 * ฟังก์ชันล้วน ไม่แตะ DOM/เครือข่าย · ทำซ้ำได้ (ทุกการสุ่มใช้ seed)
 *
 * หลักการสำคัญ (จาก Master Prompt):
 *  - ไม่ปรับพารามิเตอร์จากการแพ้ไม้เดียว: การเปลี่ยนค่าต้องผ่าน discover(train) → validate(ข้อมูลที่ไม่เคยใช้) → compare(test) → promote เท่านั้น
 *  - อนุกรมวิธานความผิดพลาดเป็นกฎที่อ่านจากข้อมูลที่มีจริงของแต่ละไม้ = ป้ายสำหรับตั้งสมมติฐาน ไม่ใช่การพิสูจน์สาเหตุ
 *  - ไม้ในตัวอย่างเดียวกันไม่เป็นอิสระต่อกันเสมอไป (ตลาดเดียวกัน/ช่วงเวลาเดียวกัน) → ช่วงความเชื่อมั่นทั้งหมดเป็นการประมาณแบบหลวม
 */
(function (root) {
  'use strict';
  const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
  const sd = (a) => { if (a.length < 2) return null; const m = avg(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1)); };
  function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  const quant = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * sorted.length)))] : null);
  // ฟังก์ชันการแจกแจงปกติสะสม (Abramowitz–Stegun) ใช้คำนวณค่า p แบบประมาณปกติ
  function normCdf(z) { const t = 1 / (1 + 0.2316419 * Math.abs(z)), p = 0.3989423 * Math.exp(-z * z / 2) * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; }

  /* ---------- 1) จัดผลไม้ ---------- */
  // trade: { r = net R หลังต้นทุน, cost = ต้นทุนเป็น R, kind = tp1|tp2|sl|time }
  // gross target hit = ราคาถึงเป้า (แม้ net ไม่กำไร) · net profitable = r > be · breakeven = |r| ≤ be · net losing = r < −be
  function classifyOutcome(x, be) {
    const e = be == null ? 0.02 : be, grossR = x.r + (x.cost || 0);
    return { grossTargetHit: x.kind === 'tp1' || x.kind === 'tp2', grossProfitable: grossR > e, outcome: x.r > e ? 'NET_WIN' : x.r < -e ? 'NET_LOSS' : 'BREAKEVEN', grossR };
  }
  function outcomeCounts(res, be) {
    const o = { n: res.length, grossTargetHit: 0, grossProfitable: 0, NET_WIN: 0, NET_LOSS: 0, BREAKEVEN: 0, targetHitButNotNetWin: 0 };
    for (const x of res) { const c = classifyOutcome(x, be); if (c.grossTargetHit) o.grossTargetHit++; if (c.grossProfitable) o.grossProfitable++; o[c.outcome]++; if (c.grossTargetHit && c.outcome !== 'NET_WIN') o.targetHitButNotNetWin++; }
    return o;
  }

  /* ---------- 2) ตัวชี้วัดประสิทธิภาพ ---------- */
  function maxDrawdown(rs) { let eq = 0, pk = 0, dd = 0; for (const r of rs) { eq += r; if (eq > pk) pk = eq; if (pk - eq > dd) dd = pk - eq; } return dd; }
  // opts: { be, periodsPerYear (365 = ตลาดเปิดทุกวัน · 252 = วันทำการ) }  · Sharpe/Sortino คิดจาก R รายวัน (UTC) ตามวันที่ไม้จบ
  function perf(res, opts) {
    const o = opts || {}, n = res.length, rs = res.map((x) => x.r), oc = outcomeCounts(res, o.be);
    if (!n) return { n: 0 };
    const gw = rs.filter((r) => r > 0).reduce((s, r) => s + r, 0), gl = -rs.filter((r) => r < 0).reduce((s, r) => s + r, 0), sum = rs.reduce((s, r) => s + r, 0), dd = maxDrawdown(rs);
    const byDay = {}; for (const x of res) { const k = Math.floor((x.exitT != null ? x.exitT : x.t) / 86400000); byDay[k] = (byDay[k] || 0) + x.r; }
    const days = Object.keys(byDay).map(Number).sort((a, b) => a - b), dr = days.map((k) => byDay[k]), ppy = o.periodsPerYear || 365;
    const m = avg(dr), s = sd(dr), down = Math.sqrt(dr.reduce((a, x) => a + (x < 0 ? x * x : 0), 0) / dr.length);
    const t0 = Math.min.apply(null, res.map((x) => x.t)), t1 = Math.max.apply(null, res.map((x) => (x.exitT != null ? x.exitT : x.t))), span = Math.max(1, (t1 - t0) / 86400000);
    const sl = res.map((x) => x.slipR).filter((v) => v != null && isFinite(v)).sort((a, b) => a - b);
    const blocks = 5, bs = [], sz = Math.floor(n / blocks);
    if (sz >= 5) for (let b = 0; b < blocks; b++) bs.push(avg(rs.slice(b * sz, b === blocks - 1 ? n : (b + 1) * sz)));
    return {
      n, outcomes: oc, netWinRate: oc.NET_WIN / n, grossWinRate: oc.grossProfitable / n, targetHitRate: oc.grossTargetHit / n,
      expectancy: sum / n, avgR: sum / n, sumR: sum, profitFactor: gl > 0 ? gw / gl : gw > 0 ? Infinity : null, maxDD: dd, recoveryFactor: dd > 0 ? sum / dd : null,
      sharpe: s && s > 0 ? (m / s) * Math.sqrt(ppy) : null, sortino: down > 0 ? (m / down) * Math.sqrt(ppy) : null, days: days.length,
      tradesPerDay: n / span, avgHoldBars: avg(res.map((x) => x.bars || 0)), avgMFE: avg(res.map((x) => x.mfe || 0)), avgMAE: avg(res.map((x) => x.mae || 0)), avgCostR: avg(res.map((x) => x.cost || 0)),
      slip: sl.length ? { p50: quant(sl, 0.5), p90: quant(sl, 0.9), p99: quant(sl, 0.99), max: sl[sl.length - 1] } : null,
      stability: bs.length ? { blockAvgR: bs, positiveBlocks: bs.filter((v) => v > 0).length, blocks: bs.length, sd: sd(bs) } : null,
    };
  }
  // แยกกลุ่ม (กลยุทธ์/สัญลักษณ์/regime ...): key = (x) => ชื่อกลุ่ม
  function perfBy(res, key, opts) { const g = {}; for (const x of res) { const k = key(x); (g[k] = g[k] || []).push(x); } const o = {}; for (const k of Object.keys(g)) o[k] = perf(g[k], opts); return o; }

  /* ---------- 3) อนุกรมวิธานความผิดพลาด ---------- */
  const TAX = ['DATA_QUALITY_FAILURE', 'EXECUTION_FAILURE', 'EXCESSIVE_TRADING_COSTS', 'STOP_TOO_TIGHT', 'FALSE_BREAKOUT', 'LIQUIDITY_MISINTERPRETATION', 'WRONG_ZONE_CLASSIFICATION', 'INCORRECT_TREND_CONTEXT', 'WEAK_CONFIRMATION', 'POOR_TARGET_SELECTION'];
  // ที่ \"ยังไม่ได้ทำ\" เพราะข้อมูลปัจจุบันนิยามไม่ได้ว่าไม่ซ้อนกับข้อด้านบน: PREMATURE_ENTRY, LATE_ENTRY, STOP_TOO_WIDE (ไม่คืนป้ายเหล่านี้ ไม่เดา)
  // d (ไม่บังคับ) = แท่ง M5 ของสัญลักษณ์เดียวกัน ใช้ดูราคาหลังออกไม้เพื่อตัดสิน STOP_TOO_TIGHT · opts: { be, postBars = 24 }
  function tagError(x, d, opts) {
    const o = opts || {}, be = o.be == null ? 0.02 : o.be, f = x.feat || {};
    if (x.r > be) return { primary: null, tags: [] };   // ไม้ชนะสุทธิ ไม่ติดป้ายความผิดพลาด
    const tags = [], sl = x.kind === 'sl', gross = x.r + (x.cost || 0);
    if (x.dq > 0) tags.push('DATA_QUALITY_FAILURE');
    if (x.gap || (x.slipR != null && x.slipR >= 0.25 && x.r < -be)) tags.push('EXECUTION_FAILURE');   // slipR > 0 = ได้ราคาเข้าแย่กว่าแผน
    if ((gross > be && x.r <= be) || ((x.cost || 0) >= 0.2 && x.r < -be)) tags.push('EXCESSIVE_TRADING_COSTS');
    if (sl && d && x.exitI != null && x.tp2 != null && x.sl != null && x.riskA > 0) {   // STOP_TOO_TIGHT = หลัง SL ถูกเก็บ ราคาไปถึง TP2 (เป้าเต็ม) ภายใน postBars แท่ง "ก่อน" ที่จะวิ่งต่อทะลุ SL ไปอีกครึ่ง R (ไม่ใช่เทรนด์สวนจริง) · ใช้ TP1 ไม่ได้เพราะ TP1 ใกล้มาก (≈0.5R) ราคาแตะได้ง่ายแม้ทิศผิด
      const N = o.postBars || 24, far = x.sl - x.dir * 0.5 * x.riskA;
      for (let j = x.exitI + 1; j <= Math.min(d.length - 1, x.exitI + N); j++) {
        if (x.dir > 0 ? d[j].l <= far : d[j].h >= far) break;
        if (x.dir > 0 ? d[j].h >= x.tp2 : d[j].l <= x.tp2) { tags.push('STOP_TOO_TIGHT'); break; }
      }
    }
    if (sl && x.strat === 'BRK_RETEST') tags.push('FALSE_BREAKOUT');
    if (sl && x.strat === 'LIQ_SWEEP') tags.push('LIQUIDITY_MISINTERPRETATION');
    if (sl && (f.zl === 'WEAKENING' || f.zl === 'RECLAIMED' || f.zt >= 3)) tags.push('WRONG_ZONE_CLASSIFICATION');   // โซนถูกทดสอบ/ใช้สภาพคล่องไปแล้ว หรือเพิ่งพังแล้วกลับ
    if (sl && (f.bias < 0 || f.h4 < 0)) tags.push('INCORRECT_TREND_CONTEXT');
    if (sl && f.disp === 'w' && (x.mfe || 0) < 0.3) tags.push('WEAK_CONFIRMATION');   // แท่งยืนยันอ่อน และราคาไม่เคยไปทางที่ได้ ≥ 0.3R
    if (!sl && x.r <= be && (x.mfe || 0) >= 0.8) tags.push('POOR_TARGET_SELECTION');   // ราคาเคยไปได้ ≥ 0.8R แต่ปิดได้ ≤ เสมอตัว
    return { primary: tags.length ? tags[0] : 'UNCLASSIFIED', tags };   // primary = ลำดับความสำคัญตาม TAX
  }
  function errorReport(res, d, opts) {
    const c = { UNCLASSIFIED: 0 }, any = {}; let nonWin = 0;
    for (const t of TAX) { c[t] = 0; any[t] = 0; }
    for (const x of res) { const e = tagError(x, d, opts); if (!e.primary) continue; nonWin++; c[e.primary]++; for (const t of e.tags) any[t]++; }
    return { nonWins: nonWin, primary: c, anyTag: any };   // primary รวม = nonWins · anyTag นับซ้อนได้ (ป้ายหลายอันต่อไม้)
  }

  /* ---------- 4) Monte Carlo (block bootstrap แบบวนรอบ — คงความต่อเนื่องของแพ้ติดกันบางส่วน) ---------- */
  // ตอบคำถาม \"ถ้าลำดับไม้เรียงต่างไป ความเสี่ยง drawdown/ผลรวมจะเป็นอย่างไร\" ไม่ใช่การพยากรณ์อนาคต
  function monteCarlo(rs, o) {
    const op = Object.assign({ iters: 2000, seed: 1, block: 5, ddThreshold: 10 }, o || {}), n = rs.length;
    if (n < 20) return null;
    const r = rng(op.seed), fin = [], dds = []; let ruin = 0, neg = 0;
    for (let t = 0; t < op.iters; t++) {
      let eq = 0, pk = 0, dd = 0, k = 0;
      while (k < n) { const st = Math.floor(r() * n); for (let b = 0; b < op.block && k < n; b++, k++) { eq += rs[(st + b) % n]; if (eq > pk) pk = eq; if (pk - eq > dd) dd = pk - eq; } }
      fin.push(eq); dds.push(dd); if (eq < 0) neg++; if (dd >= op.ddThreshold) ruin++;
    }
    fin.sort((a, b) => a - b); dds.sort((a, b) => a - b);
    return { n, iters: op.iters, block: op.block, finalR: { p5: quant(fin, 0.05), p50: quant(fin, 0.5), p95: quant(fin, 0.95) }, maxDD: { p50: quant(dds, 0.5), p95: quant(dds, 0.95), p99: quant(dds, 0.99) }, pFinalNegative: neg / op.iters, pDDAbove: ruin / op.iters, ddThreshold: op.ddThreshold, observedMaxDD: maxDrawdown(rs) };
  }
  function bootstrapMean(rs, iters, seed) {
    if (rs.length < 10) return null;
    const r = rng(seed || 1), n = rs.length, m = [];
    for (let t = 0; t < iters; t++) { let s = 0; for (let j = 0; j < n; j++) s += rs[Math.floor(r() * n)]; m.push(s / n); }
    m.sort((a, b) => a - b);
    return { mean: avg(rs), lo: m[Math.floor(0.025 * iters)], hi: m[Math.floor(0.975 * iters)], n };
  }
  // ผลต่างค่าเฉลี่ย (ชุด B − ชุด A) แบบ bootstrap อิสระ
  function bootstrapDiff(a, b, iters, seed) {
    if (a.length < 10 || b.length < 10) return null;
    const r = rng(seed || 1), d = [];
    for (let t = 0; t < iters; t++) { let sa = 0, sb = 0; for (let j = 0; j < a.length; j++) sa += a[Math.floor(r() * a.length)]; for (let j = 0; j < b.length; j++) sb += b[Math.floor(r() * b.length)]; d.push(sb / b.length - sa / a.length); }
    d.sort((x, y) => x - y);
    return { diff: avg(b) - avg(a), lo: d[Math.floor(0.025 * iters)], hi: d[Math.floor(0.975 * iters)] };
  }

  /* ---------- 5) หา \"กระเป๋า\" ที่ผลต่างจากส่วนที่เหลือ (ตั้งสมมติฐาน) ---------- */
  const FEATURES = { strat: (x) => x.strat, rgm: (x) => x.feat.rgm, cls: (x) => x.feat.cls, zl: (x) => x.feat.zl, htf: (x) => x.feat.htf, ss: (x) => x.feat.ss, disp: (x) => x.feat.disp, vol: (x) => x.feat.vol, dir: (x) => x.dir };
  // Welch t-test (ประมาณปกติ) ของ avgR กลุ่ม vs ส่วนที่เหลือ · แก้ multiple-testing แบบ Bonferroni ตามจำนวนกลุ่มที่ทดสอบ
  function findPockets(res, o) {
    const op = Object.assign({ minN: 50, alpha: 0.05, features: FEATURES }, o || {}), out = []; let tests = 0;
    const cand = [];
    for (const k of Object.keys(op.features)) {
      const g = {}; for (const x of res) { const v = String(op.features[k](x)); (g[v] = g[v] || []).push(x.r); }
      for (const v of Object.keys(g)) { if (g[v].length < op.minN || res.length - g[v].length < op.minN) continue; cand.push([k, v]); tests++; }
    }
    for (const [k, v] of cand) {
      const a = [], b = []; for (const x of res) (String(op.features[k](x)) === v ? a : b).push(x.r);
      const va = sd(a) ** 2 / a.length, vb = sd(b) ** 2 / b.length, se = Math.sqrt(va + vb);
      if (!(se > 0)) continue;
      const t = (avg(a) - avg(b)) / se, p = 2 * (1 - normCdf(Math.abs(t)));
      out.push({ key: k + ':' + v, feature: k, value: v, n: a.length, avgR: avg(a), restAvgR: avg(b), diff: avg(a) - avg(b), t, p, pAdj: Math.min(1, p * tests), significant: p * tests < op.alpha });
    }
    out.sort((x, y) => x.p - y.p);
    return { tests, pockets: out };
  }

  /* ---------- 6) แบ่งตามเวลา + รอบวิจัย (discover → validate → test) ---------- */
  // fr = [สัดส่วน train, สัดส่วน validation] ที่เหลือ = test · แบ่งตามดัชนีแท่งเข้า (i) เรียงเวลา ไม่ทับกัน
  function splitChrono(res, n, fr) {
    const f = fr || [0.5, 0.2], a = Math.floor(n * f[0]), b = Math.floor(n * (f[0] + f[1]));
    return { cut: [a, b], train: res.filter((x) => x.i < a), val: res.filter((x) => x.i >= a && x.i < b), test: res.filter((x) => x.i >= b) };
  }
  // 1) ค้นหากระเป๋าใน train (มีนัยสำคัญหลัง Bonferroni และผลเป็นลบ) 2) ยืนยันใน validation ที่ไม่เคยใช้: ต้องเป็นลบเช่นกันและทิศเดียวกัน (p < valAlpha แบบไม่แก้ เพราะเป็นสมมติฐานที่ระบุล่วงหน้าแล้ว)
  function discover(res, n, o) {
    const op = Object.assign({ fr: [0.5, 0.2], minN: 50, alpha: 0.05, valMinN: 20, valAlpha: 0.1 }, o || {}), sp = splitChrono(res, n, op.fr), tr = findPockets(sp.train, op), cands = tr.pockets.filter((p) => p.significant && p.diff < 0), confirmed = [], rejected = [];
    for (const c of cands) {
      const f = (op.features || FEATURES)[c.feature], a = [], b = [];
      for (const x of sp.val) (String(f(x)) === c.value ? a : b).push(x.r);
      let v = null;
      if (a.length >= op.valMinN && b.length >= op.valMinN) { const se = Math.sqrt(sd(a) ** 2 / a.length + sd(b) ** 2 / b.length), t = (avg(a) - avg(b)) / se; v = { n: a.length, avgR: avg(a), restAvgR: avg(b), p: 2 * (1 - normCdf(Math.abs(t))), diff: avg(a) - avg(b) }; }
      (v && v.diff < 0 && v.p < op.valAlpha ? confirmed : rejected).push(Object.assign({}, c, { val: v }));
    }
    return { split: sp, trainTests: tr.tests, candidates: cands.length, confirmed, rejected };
  }

  /* ---------- 7) ด่าน promote ---------- */
  // champ / chall = ไม้ (res) ของเวอร์ชันเดิม / เวอร์ชันใหม่ บน \"ช่วง test เดียวกันที่ไม่เคยใช้ตัดสินใจ\" · stress (ไม่บังคับ) = ไม้ของเวอร์ชันใหม่ที่ต้นทุน ×2
  function evaluatePromotion(champ, chall, o) {
    const op = Object.assign({ minN: 100, requirePositive: true, ddTolerance: 0.2, seed: 11, iters: 2000 }, o || {}), checks = [];
    const add = (name, pass, detail) => checks.push({ name, pass: !!pass, detail });
    const rc = champ.map((x) => x.r), rn = chall.map((x) => x.r), bn = bootstrapMean(rn, op.iters, op.seed), df = bootstrapDiff(rc, rn, op.iters, op.seed + 1);
    add('sample_size', chall.length >= op.minN && champ.length >= op.minN, 'champion n=' + champ.length + ' · challenger n=' + chall.length + ' · ต้อง ≥ ' + op.minN);
    add('improvement_significant', df && df.lo > 0, df ? 'ผลต่าง avgR ' + df.diff.toFixed(4) + ' · CI95 [' + df.lo.toFixed(4) + ', ' + df.hi.toFixed(4) + ']' : 'ตัวอย่างไม่พอ');
    if (op.requirePositive) add('positive_expectancy', bn && bn.lo > 0, bn ? 'challenger avgR ' + bn.mean.toFixed(4) + ' · CI95 [' + bn.lo.toFixed(4) + ', ' + bn.hi.toFixed(4) + ']' : 'ตัวอย่างไม่พอ');
    const dc = maxDrawdown(rc), dn = maxDrawdown(rn);
    add('drawdown_not_worse', dn <= dc * (1 + op.ddTolerance) + 1e-9, 'maxDD challenger ' + dn.toFixed(2) + 'R vs champion ' + dc.toFixed(2) + 'R (เผื่อ ' + (op.ddTolerance * 100) + '%)');
    if (op.stress) add('cost_stress_x2', avg(op.stress.map((x) => x.r)) > 0, 'avgR ที่ต้นทุน ×2 = ' + avg(op.stress.map((x) => x.r)).toFixed(4));
    return { promote: checks.every((c) => c.pass), checks };
  }

  /* ---------- 8) ทะเบียนเวอร์ชัน + rollback ---------- */
  class Registry {
    constructor() { this.versions = []; this.champion = null; this.history = []; }
    register(id, cfg, meta) { if (this.versions.some((v) => v.id === id)) throw new Error('registry: duplicate version ' + id); this.versions.push({ id, cfg: JSON.parse(JSON.stringify(cfg)), meta: meta || {}, status: this.champion == null ? 'champion' : 'candidate' }); if (this.champion == null) { this.champion = id; this.history.push(id); } return id; }
    get(id) { return this.versions.find((v) => v.id === id) || null; }
    current() { return this.get(this.champion); }
    // promote ได้เฉพาะเมื่อมีหลักฐานจาก evaluatePromotion ที่ promote === true
    promote(id, evidence) {
      if (!this.get(id)) throw new Error('registry: unknown version ' + id);
      if (!evidence || evidence.promote !== true) throw new Error('registry: promotion requires passing evidence');
      this.get(this.champion).status = 'retired'; this.get(id).status = 'champion'; this.get(id).evidence = evidence; this.champion = id; this.history.push(id); return id;
    }
    rollback() {
      if (this.history.length < 2) throw new Error('registry: nothing to roll back to');
      const cur = this.history.pop(), prev = this.history[this.history.length - 1];
      this.get(cur).status = 'rolled_back'; this.get(prev).status = 'champion'; this.champion = prev; return prev;
    }
    toJSON() { return { versions: this.versions, champion: this.champion, history: this.history }; }
    static from(j) { const r = new Registry(); r.versions = j.versions; r.champion = j.champion; r.history = j.history; return r; }
  }

  root.NoarLearn = { classifyOutcome, outcomeCounts, perf, perfBy, maxDrawdown, TAX, tagError, errorReport, monteCarlo, bootstrapMean, bootstrapDiff, FEATURES, findPockets, splitChrono, discover, evaluatePromotion, Registry, normCdf, rng };
  if (typeof module !== 'undefined') module.exports = root.NoarLearn;
})(typeof window !== 'undefined' ? window : globalThis);
