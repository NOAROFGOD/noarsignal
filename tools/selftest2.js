// ชุดทดสอบ P4–P6: node tools/selftest2.js   (ชุดเดิม P1–P3 อยู่ใน tools/selftest.js)
const E = require('../app/engine.js');
const { make } = require('./synth.js');
let fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };

/* ================= P4: โซน HTF · วงจรชีวิตโซน · RANGE_EXT ================= */
// สร้างแท่งทดสอบด้วยมือ: แต่ละแท่ง [o,h,l,c] · ช่วงราคาปกติ ~1 → ATR ≈ 1
const bar = (k, o, h, l, c) => ({ t: k * 300000, o, h, l, c });
const calm = (k, px) => bar(k, px, px + 0.5, px - 0.5, px);
function build(spec) { const d = []; spec.forEach((s, k) => d.push(typeof s === 'number' ? calm(k, s) : bar(k, s[0], s[1], s[2], s[3]))); return d; }
const Z = { lo: 95, hi: 96, mid: 95.5, j0: 1, htf: 0 };   // แนวรับ 95–96
const life = (spec, z) => { const d = build(spec), ctx = E.prepare({ m5: d }); return E.zoneLife(ctx, d.length, z || Z, 1); };   // ประเมินที่แท่ง i = ความยาว (ต้องใช้แท่งก่อน i เท่านั้น → เติมแท่งท้ายเป็นแท่งปัจจุบัน)
const rep = (n, v) => Array.from({ length: n }, () => v);
{
  const up = rep(20, 100);
  ok(life(up.concat([100])).s === 'ACTIVE', 'lifecycle: untouched zone → ACTIVE');
  ok(life(rep(5, 100).concat([[100, 100.5, 95.8, 99]], rep(10, 100), [100])).s === 'TESTED', 'lifecycle: one touch → TESTED');
  const t3 = [].concat(rep(5, 100), [[100, 100.5, 95.8, 99]], rep(5, 100), [[100, 100.5, 95.8, 99]], rep(5, 100), [[100, 100.5, 95.8, 99]], rep(5, 100), [100]);
  ok(life(t3).s === 'WEAKENING' && life(t3).tests === 3, 'lifecycle: 3 separate tests → WEAKENING');
  ok(life(rep(5, 100).concat([[96.5, 97, 94.5, 96.5]], rep(3, 100), [100])).s === 'SWEPT', 'lifecycle: wick through + close back → SWEPT (not broken)');
  const brk2 = rep(5, 100).concat([[96, 96.2, 93.8, 94], [94, 94.3, 93.6, 94]], [94, 94, 94]);
  ok(life(brk2.concat([94])).s === 'BROKEN', 'lifecycle: 2 closes beyond far edge → BROKEN');
  ok(life(rep(5, 100).concat([[96.5, 96.6, 93.9, 94]], [94, 94, 94])).s === 'BROKEN', 'lifecycle: 1 displacement close beyond → BROKEN');
  ok(life(brk2.concat([[94, 96.2, 93.9, 96], [96, 96.5, 95.6, 96.2], 97])).s === 'RECLAIMED', 'lifecycle: BROKEN then 2 closes above mid → RECLAIMED');
  ok(life(brk2.concat(rep(60, 90), [90])).s === 'INVALIDATED', 'lifecycle: broken, far away for ≥ invalBars → INVALIDATED');
  ok(life(rep(700, 100).concat([100])).s === 'EXPIRED', 'lifecycle: no activity > expireBars → EXPIRED');
  // ราคาอยู่ใต้โซนตลอด (โซนต้านที่ยังไม่ถูกทะลุ) ประเมินเป็น "แนวรับ" → ยังไม่ armed → ไม่ใช่ BROKEN
  ok(life(rep(60, 90).concat([90])).s !== 'BROKEN' && life(rep(60, 90).concat([90])).armed === false, 'lifecycle: price below zone since creation is not counted as a break (not armed)');
  // causal: เปลี่ยนแท่งตั้งแต่ i เป็นต้นไปไม่ทำให้ผลที่ i เปลี่ยน
  const a = build(rep(10, 100).concat([[100, 100.5, 95.8, 99]], rep(10, 100))), b = a.map((x, k) => (k >= 15 ? { t: x.t, o: 50, h: 51, l: 49, c: 50 } : x));
  const ca = E.prepare({ m5: a }), cb = E.prepare({ m5: b });
  ok(JSON.stringify(E.zoneLife(ca, 15, Z, 1)) === JSON.stringify(E.zoneLife(cb, 15, Z, 1)), 'lifecycle at bar i independent of bars ≥ i');
}
{
  const d = make(30000, 'sr', 31), k = 20000, alt = d.map((x, i) => (i > k ? { t: x.t, o: x.o * 1.4, h: x.h * 1.4, l: x.l * 1.4, c: x.c * 1.4 } : x));
  const A = E.prepare({ m5: d }), B = E.prepare({ m5: alt });
  let same = true, htfSeen = 0;
  for (let i = 3000; i <= k; i += 53) {
    const za = E.zonesAt(A, i).map((z) => z.id + z.lo.toFixed(6) + z.strength), zb = E.zonesAt(B, i).map((z) => z.id + z.lo.toFixed(6) + z.strength);
    htfSeen += E.zonesAt(A, i).filter((z) => z.htf).length;
    if (za.join() !== zb.join()) { same = false; break; }
  }
  ok(same && htfSeen > 0, 'HTF zones (H1/H4) causal: zones at bar ≤ k unchanged by future prices (' + htfSeen + ' HTF zones seen)');
  const A2 = E.prepare({ m5: d });
  ok(E.zonesAt(A, 9000).map((z) => z.id).join() === E.zonesAt(A2, 9000).map((z) => z.id).join() && E.zonesAt(A, 9000).every((z) => /^(M5|H1|H4)-\d+-/.test(z.id)), 'zone ids deterministic across re-runs');
  const info = E.zoneInfo(A, 9000);
  ok(info.length > 0 && info.every((r) => r.upper > r.lower && r.id && ['SUPPORT', 'RESISTANCE'].includes(r.type) && r.state && r.createdT <= r.confirmedT + 1 && r.liquidityContext === null), 'zoneInfo records complete; unknown fields are null (nothing fabricated)');
}
{
  const o = E.run({ m5: make(60000, 'sr', 13) }), R = o.res, S = ['BRK_RETEST', 'TREND_CONT', 'LIQ_SWEEP', 'REVERSAL', 'RANGE_EXT'];
  ok(R.length > 100 && R.every((x) => !['BROKEN', 'INVALIDATED', 'EXPIRED'].includes(x.feat.zl)), 'no trade is taken from a BROKEN/INVALIDATED/EXPIRED zone (' + R.length + ' trades)');
  ok(R.some((x) => x.feat.htf === 1) && R.some((x) => x.feat.htf === 2), 'trades occur at H1 and H4 zones');
  const rx = R.filter((x) => x.strat === 'RANGE_EXT');
  ok(rx.length > 0 && rx.every((x) => x.feat.rgm === 'RANGE' && x.feat.rp <= E.CFG.rangeEdge + 1e-9), 'RANGE_EXT only in RANGE regime at the range edge (' + rx.length + ')');
  ok(R.filter((x) => x.strat === 'REVERSAL' && x.feat.rgm === 'RANGE').every((x) => !(x.feat.rp > E.CFG.rangeMid[0] && x.feat.rp < E.CFG.rangeMid[1])), 'no reversal entries in the middle of a RANGE-regime range');
  ok(o.near.some((x) => x.miss === 'midrange'), 'mid-range entries are recorded as near-miss "midrange" (' + o.near.filter((x) => x.miss === 'midrange').length + ')');
  ok(R.every((x) => S.includes(x.strat) && Math.abs(x.parts.htf - E.CFG.wHtf[x.feat.htf]) < 1e-9), 'HTF confluence score equals wHtf[tier]');
}


/* ================= P5: Risk engine ================= */
const R = require('../app/risk.js');
const SPEC = { assetClass: 'forex', tickSize: 0.01, tickValue: 1, minVol: 0.01, maxVol: 50, volStep: 0.01, commissionPerLot: 5, spread: 0.02, slippage: 0.01, swapLong: -2, swapShort: 1 };
{
  // คำนวณมือ: เสี่ยง 100 · SL 1.00 = 100 tick = $100/lot · ต้นทุน (2+1 tick)=$3 + คอมฯ $5 = $8 → ขาดทุนต่อ lot = 108 → 100/108 = 0.9259 → ปัดลง 0.92
  const z = R.positionSize({ spec: SPEC, equity: 10000, riskMoney: 100, entry: 100, sl: 99, dir: 1 });
  ok(z.ok && z.lots === 0.92 && Math.abs(z.lossPerLot - 108) < 1e-9 && z.riskMoney <= 100 + 1e-9 && Math.abs(z.riskMoney - 99.36) < 1e-9, 'position size matches hand calc (0.92 lot, risk $99.36 ≤ $100)');
  // property: ปัดลงเสมอ → ความเสี่ยงจริงไม่เกินที่ตั้ง ไม่ว่าอินพุตเป็นอะไร
  let r = 1, viol = 0, n = 0; const rnd = () => ((r = (r * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let k = 0; k < 2000; k++) { const sp = Object.assign({}, SPEC, { tickValue: 0.05 + rnd() * 10, volStep: [0.01, 0.1, 1][k % 3], minVol: [0.01, 0.1, 1][k % 3] }), rm = 20 + rnd() * 5000, e = 50 + rnd() * 100, sl = e - (0.05 + rnd() * 3); const q = R.positionSize({ spec: sp, equity: 1e5, riskMoney: rm, entry: e, sl, dir: 1 }); if (q.ok) { n++; if (q.riskMoney > rm + 1e-7) viol++; } }
  ok(n > 500 && viol === 0, 'sizing never exceeds requested risk (' + n + ' random cases, 0 violations)');
  ok(R.positionSize({ spec: SPEC, equity: 10000, riskMoney: 1, entry: 100, sl: 99, dir: 1 }).reason === 'below_min_volume', 'below minimum volume → no trade (not rounded up)');
  ok(R.positionSize({ spec: Object.assign({}, SPEC, { commissionPerLot: undefined }), equity: 1e4, riskMoney: 100, entry: 100, sl: 99, dir: 1 }).reason === 'spec_missing', 'missing commission → rejected, not assumed zero');
  const sw = Object.assign({}, SPEC); delete sw.swapLong;
  ok(R.validateSpec(sw).missing.includes('swapLong/swapShort') && R.validateSpec(Object.assign({}, sw, { assetClass: 'stock' })).ok, 'swap required for non-stock; stocks exempt');
  ok(R.positionSize({ spec: Object.assign({}, SPEC, { maxVol: 0.5 }), equity: 1e5, riskMoney: 1000, entry: 100, sl: 99, dir: 1 }).lots === 0.5, 'max volume clamp');
  ok(Math.abs(R.costPerLot(SPEC, 1, 2) - (3 + 5 + 4)) < 1e-9 && Math.abs(R.costPerLot(SPEC, -1, 2) - (3 + 5 - 2)) < 1e-9, 'financing: long pays 2×$2, short earns 2×$1');
}
{
  const T0 = Date.UTC(2026, 0, 6, 10), mk = (o) => new R.RiskManager(10000, o && o.limits, o && o.opts);
  const req = (k, sym, dir, t, o) => Object.assign({ key: k, symbol: sym, spec: SPEC, dir, entry: 100, sl: 99, t: t == null ? T0 : t }, o || {});
  let m = mk();
  let a = m.evaluate(req('a', 'AAA', 1));
  ok(a.approved && a.riskMoney <= 0.005 * 10000 + 1e-9, 'per-trade risk ≤ riskPct × equity');
  ok(m.evaluate(req('a', 'AAA', 1)).reasons[0] === 'duplicate', 'duplicate order key rejected');
  let threw = false; try { m.openPosition('forged', 1, T0); } catch (e) { threw = true; } ok(threw, 'cannot open a position without a risk approval token');
  m.openPosition(a.token, 1, T0); threw = false; try { m.openPosition(a.token, 2, T0); } catch (e) { threw = true; } ok(threw, 'approval token is single-use');
  // ลิมิตต่อสัญลักษณ์: perSymbol 1% = 100 · เปิดไปแล้ว ~49.9 → ไม้ถัดไปถูกย่อ แล้วไม้ที่สามถูกปฏิเสธเมื่อเต็ม
  m = mk(); const s1 = m.evaluate(req('1', 'AAA', 1)); m.openPosition(s1.token, 1, T0);
  const s2 = m.evaluate(req('2', 'AAA', 1)); ok(s2.approved && m.openRisk() + s2.riskMoney <= 0.01 * 10000 + 1e-6, 'per-symbol cap holds (second trade sized to remaining room)');
  m.openPosition(s2.token, 2, T0); const s3 = m.evaluate(req('3', 'AAA', 1)); ok(!s3.approved && /^limit:symbol|below_min|limit:/.test(s3.reasons[0]), 'per-symbol cap blocks further trades (' + s3.reasons[0] + ')');
  // portfolio / class caps
  m = mk({ limits: { maxOpenRiskPct: 0.01, perSymbolRiskPct: 0.01 } }); const p1 = m.evaluate(req('1', 'AAA', 1)); m.openPosition(p1.token, 1, T0); const p2 = m.evaluate(req('2', 'BBB', 1)); m.openPosition(p2.token, 2, T0);
  ok(m.openRisk() <= 0.01 * 10000 + 1e-6 && !m.evaluate(req('3', 'CCC', 1)).approved, 'portfolio open-risk cap holds');
  m = mk({ limits: { perClassRiskPct: { forex: 0.005 }, perSymbolRiskPct: 0.01 } }); const c1 = m.evaluate(req('1', 'AAA', 1)); m.openPosition(c1.token, 1, T0);
  ok(!m.evaluate(req('2', 'BBB', 1)).approved, 'per-asset-class cap holds across symbols');
  ok(m.evaluate(req('3', 'SSS', 1, T0, { spec: Object.assign({}, SPEC, { assetClass: 'stock' }) })).approved, 'other asset class unaffected by forex class cap');
  // ความสัมพันธ์
  const hi = () => 0.95, lo = () => 0.1;
  m = mk({ opts: { corr: hi }, limits: { maxCorrelatedRiskPct: 0.005, maxOpenRiskPct: 0.05, perSymbolRiskPct: 0.02, perClassRiskPct: { default: 0.05 } } }); const k1 = m.evaluate(req('1', 'AAA', 1)); m.openPosition(k1.token, 1, T0);
  ok(!m.evaluate(req('2', 'BBB', 1)).approved, 'highly correlated same-direction trade blocked (same risk)');
  ok(m.evaluate(req('3', 'BBB', -1)).approved, 'opposite direction on positively correlated pair is not counted as same risk');
  m = mk({ opts: { corr: lo }, limits: { maxCorrelatedRiskPct: 0.005, maxOpenRiskPct: 0.05, perSymbolRiskPct: 0.02, perClassRiskPct: { default: 0.05 } } }); const k2 = m.evaluate(req('1', 'AAA', 1)); m.openPosition(k2.token, 1, T0);
  ok(m.evaluate(req('2', 'BBB', 1)).approved, 'uncorrelated pair allowed');
  // ขาดทุนรายวัน
  m = mk({ limits: { maxConsecLosses: 99, maxOpenRiskPct: 0.1, reduceAfterLosses: 99 } }); for (let k = 0; k < 7; k++) { const d = m.evaluate(req('x' + k, 'S' + k, 1, T0 + k * 60000)); if (!d.approved) break; m.openPosition(d.token, 100 + k, T0); m.closePosition(100 + k, -d.riskMoney, T0 + k * 60000 + 1000); }
  const dl = m.evaluate(req('y', 'ZZZ', 1, T0 + 3600000)); ok(!dl.approved && ['daily_loss', 'limit:daily_loss_room'].includes(dl.reasons[0]), 'daily loss limit blocks new trades (' + dl.reasons[0] + ')');
  ok(m.evaluate(req('z', 'ZZZ', 1, T0 + 86400000)).approved || m.halt, 'daily block lifts next UTC day (unless halted)');
  // drawdown → halt ต้องรีเซ็ตด้วยมือ
  m = mk({ limits: { dailyLossPct: 1, maxConsecLosses: 99, maxDrawdownPct: 0.03 } }); let day = 0;
  for (let k = 0; k < 20 && !m.halt; k++) { const d = m.evaluate(req('d' + k, 'DD' + (k % 3), 1, T0 + k * 86400000)); if (!d.approved) continue; m.openPosition(d.token, 200 + k, T0); m.closePosition(200 + k, -d.riskMoney, T0 + k * 86400000 + 1000); day = k; }
  ok(m.halt === 'max_drawdown' && (m.peak - m.equity) / m.peak >= 0.03 - 1e-9, 'max drawdown reached → trading halted');
  ok(m.evaluate(req('after', 'DD0', 1, T0 + 40 * 86400000)).reasons[0] === 'halt:max_drawdown', 'halt persists across days until manual reset');
  threw = false; try { m.resetHalt('', 1); } catch (e) { threw = true; } ok(threw, 'reset requires an operator id');
  m.resetHalt('ops', T0 + 41 * 86400000); ok(m.evaluate(req('after2', 'DD0', 1, T0 + 41 * 86400000)).approved, 'manual reset resumes trading and re-bases peak');
  // แพ้ติดกัน: ลดความเสี่ยง → พัก → กลับมา
  m = mk({ limits: { dailyLossPct: 1, maxDrawdownPct: 1, maxConsecLosses: 4, reduceAfterLosses: 2, pauseMs: 3600000 } }); const risks = [];
  for (let k = 0; k < 4; k++) { const d = m.evaluate(req('c' + k, 'CL' + k, 1, T0 + k * 60000)); risks.push(d.riskMoney); m.openPosition(d.token, 300 + k, T0); m.closePosition(300 + k, -d.riskMoney, T0 + k * 60000 + 500); }
  ok(risks[2] < risks[0] * 0.6 && m.evaluate(req('cx', 'CLX', 1, T0 + 10 * 60000)).reasons[0] === 'paused_consecutive_losses', 'losing streak: risk halved after 2, trading paused after 4');
  ok(m.evaluate(req('cy', 'CLY', 1, T0 + 2 * 3600000)).approved, 'pause expires');
  // หยุดฉุกเฉิน + snapshot/restore + audit
  m = mk(); const e1 = m.evaluate(req('e1', 'EMG', 1)); m.emergencyStop('test', T0);
  ok(m.evaluate(req('e2', 'EMG2', 1)).reasons[0].startsWith('halt:emergency'), 'emergency stop blocks all new trades');
  threw = false; try { m.openPosition(e1.token, 1, T0); } catch (e) { threw = true; } ok(threw, 'emergency stop also blocks opening with an earlier approval');
  m = mk(); const q1 = m.evaluate(req('q1', 'AAA', 1)); m.openPosition(q1.token, 1, T0); const snap = JSON.stringify(m.snapshot()), m2 = R.RiskManager.restore(JSON.parse(snap));
  const r1 = m.evaluate(req('q2', 'BBB', 1)), r2 = m2.evaluate(req('q2', 'BBB', 1));
  ok(r1.approved === r2.approved && r1.lots === r2.lots && JSON.stringify(m.snapshot().log.slice(0, -1)) === JSON.stringify(m2.snapshot().log.slice(0, -1)), 'snapshot/restore reproduces identical decisions and audit trail');
  ok(m.log.every((x) => typeof x.n === 'number' && x.type) && m.log.filter((x) => x.type === 'approve').length === 2, 'audit log records every decision');
}
{
  // จำลองพอร์ตหลายสัญลักษณ์: engine → ไม้ → ผ่านด่านความเสี่ยงเดียวกัน
  const syms = { S1: make(25000, 'sr', 41), S2: make(25000, 'sr', 42), S3: make(25000, 'sr', 41).map((x) => ({ t: x.t, o: x.o * 2, h: x.h * 2, l: x.l * 2, c: x.c * 2 })) /* S3 = S1 ×2 → corr = 1 */ };
  const spec = { assetClass: 'forex', tickSize: 0.001, tickValue: 0.1, minVol: 0.01, maxVol: 100, volStep: 0.01, commissionPerLot: 0.2, spread: 0.003, slippage: 0.002, swapLong: -0.05, swapShort: -0.05 }, specs = { S1: spec, S2: spec, S3: Object.assign({}, spec, { tickSize: 0.002 }) };
  const trades = []; for (const k of Object.keys(syms)) for (const x of E.run({ m5: syms[k] }, { kind: 'fx' }).res) trades.push({ symbol: k, dir: x.dir, t: x.t, exitT: x.exitT, entry: x.entry, sl: x.dir > 0 ? x.entry - x.riskA : x.entry + x.riskA, r: x.r, cost: x.cost });
  const cp = R.corrProvider(syms, 288), L0 = { riskPct: 0.005, maxOpenRiskPct: 0.015, maxCorrelatedRiskPct: 0.005, dailyLossPct: 0.2, maxDrawdownPct: 0.9, maxConsecLosses: 50, reduceAfterLosses: 99 };
  const A = R.simulate(trades, specs, 10000, L0, { corr: cp }), B = R.simulate(trades, specs, 10000, L0, { corr: cp }), N = R.simulate(trades, specs, 10000, L0, {});
  ok(trades.length > 500 && A.taken.length > 100 && A.taken.length + A.rejected.length === trades.length, 'portfolio sim: every signal either taken or rejected with a reason (' + A.taken.length + ' taken / ' + A.rejected.length + ' rejected of ' + trades.length + ')');
  ok(JSON.stringify(A.taken) === JSON.stringify(B.taken) && JSON.stringify(A.rm.log) === JSON.stringify(B.rm.log), 'portfolio sim deterministic (identical trades and audit log)');
  // ความเสี่ยงรวมที่เปิดพร้อมกันไม่เกินเพดานในทุกเวลา (ตรวจจากไม้ที่ถูกรับจริง)
  const ev = []; for (const x of A.taken) { ev.push([x.t, 1, x.riskMoney]); ev.push([x.exitT, 0, -x.riskMoney]); } ev.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  let cur = 0, mx = 0; for (const e of ev) { cur += e[2]; if (cur > mx) mx = cur; }
  ok(mx <= 0.015 * Math.max(...A.equity.map((q) => q.equity), 10000) + 1e-6, 'portfolio sim: simultaneous open risk never above cap (max ' + mx.toFixed(1) + ')');
  ok(Math.abs(A.endEquity - A.startEquity - A.pnl) < 1e-6, 'portfolio sim: end equity = start + Σ trade PnL');
  const sameDir = (S) => { let c = 0; const o = S.taken.slice().sort((p, q) => p.t - q.t); for (const x of o) for (const y of o) if (x !== y && x.symbol === 'S1' && y.symbol === 'S3' && x.dir === y.dir && x.t < y.exitT && y.t < x.exitT) c++; return c; };
  ok(sameDir(A) === 0 && sameDir(N) > 0, 'perfectly correlated S1/S3 never held same-direction together with correlation guard (' + sameDir(N) + ' overlaps without it)');
  ok(Object.keys(A.reasons).length > 0, 'rejection reasons recorded: ' + JSON.stringify(A.reasons));
  const D = R.simulate(trades, specs, 10000, {}, { corr: cp });
  ok(D.halted === 'max_drawdown' ? D.rm.log.some((x) => x.type === 'halt') && D.maxDDPct < 0.12 : true, 'default limits: if drawdown halt triggers, DD stays near the 10% cap (halted=' + D.halted + ', maxDD ' + (100 * D.maxDDPct).toFixed(1) + '%)');
}


/* ================= P6: Learning & validation ================= */
const L = require('../app/learn.js');
{
  // จัดผลไม้: TP1 touch แต่ net ≤ 0 ไม่ใช่ชนะ
  const c1 = L.classifyOutcome({ kind: 'tp1', r: -0.1, cost: 0.12 }), c2 = L.classifyOutcome({ kind: 'tp2', r: 1.4, cost: 0.1 }), c3 = L.classifyOutcome({ kind: 'time', r: 0.01, cost: 0.02 }), c4 = L.classifyOutcome({ kind: 'sl', r: -1.05, cost: 0.05 });
  ok(c1.grossTargetHit && c1.outcome === 'NET_LOSS' && c1.grossProfitable === false, 'target touched but net loss is NOT a win (gross target hit ≠ net win)');
  ok(c2.grossTargetHit && c2.outcome === 'NET_WIN' && c3.outcome === 'BREAKEVEN' && c4.outcome === 'NET_LOSS' && !c4.grossTargetHit, 'outcome classes: net win / breakeven / net loss');
  const oc = L.outcomeCounts([{ kind: 'tp1', r: -0.1, cost: 0.12 }, { kind: 'tp2', r: 1.4, cost: 0.1 }, { kind: 'sl', r: -1.05, cost: 0.05 }]);
  ok(oc.n === 3 && oc.NET_WIN + oc.NET_LOSS + oc.BREAKEVEN === 3 && oc.grossTargetHit === 2 && oc.targetHitButNotNetWin === 1, 'outcome counts consistent (sum = n; target-hit-not-win = 1)');
  // ตัวชี้วัดจากลำดับที่คำนวณด้วยมือ: [2,−1,−1,3,−2] → sum 1 · maxDD 2 · PF 5/4 · expectancy 0.2 · recovery 0.5
  const day = 86400000, seq = [2, -1, -1, 3, -2].map((r, k) => ({ r, cost: 0, kind: r > 0 ? 'tp2' : 'sl', t: k * day, exitT: k * day + 1000, bars: 10, mfe: 1, mae: 0.5 })), P = L.perf(seq);
  ok(Math.abs(P.sumR - 1) < 1e-9 && Math.abs(P.maxDD - 2) < 1e-9 && Math.abs(P.profitFactor - 1.25) < 1e-9 && Math.abs(P.expectancy - 0.2) < 1e-9 && Math.abs(P.recoveryFactor - 0.5) < 1e-9, 'perf: expectancy / PF / maxDD / recovery match hand calc');
  const dr = [2, -1, -1, 3, -2], m = 0.2, sdv = Math.sqrt(dr.reduce((a, x) => a + (x - m) ** 2, 0) / 4), dn = Math.sqrt((1 + 1 + 4) / 5);
  ok(Math.abs(P.sharpe - (m / sdv) * Math.sqrt(365)) < 1e-9 && Math.abs(P.sortino - (m / dn) * Math.sqrt(365)) < 1e-9, 'perf: Sharpe/Sortino from daily R match hand calc');
  const big = E.run({ m5: make(40000, 'sr', 13) }).res, Pb = L.perf(big);
  ok(Pb.netWinRate <= Pb.grossWinRate + 1e-9 && Pb.outcomes.NET_WIN + Pb.outcomes.NET_LOSS + Pb.outcomes.BREAKEVEN === Pb.n && Pb.stability.blocks === 5 && Pb.tradesPerDay > 0, 'perf on engine trades: net win rate ≤ gross win rate, outcome classes partition the trades');
  const g = L.perfBy(big, (x) => x.strat); ok(Object.values(g).reduce((a, q) => a + q.n, 0) === big.length, 'perfBy partitions trades (sum of group n = total)');
}
{
  // อนุกรมวิธาน
  const base = { dir: 1, r: -1.05, cost: 0.05, kind: 'sl', mfe: 0.1, mae: 1.1, slipR: 0, gap: false, bars: 5, strat: 'REVERSAL', feat: { bias: 0, h4: 0, disp: 'm', zl: 'ACTIVE', zt: 0 } };
  const tg = (o) => L.tagError(Object.assign({}, base, o, { feat: Object.assign({}, base.feat, (o || {}).feat) }));
  ok(L.tagError({ r: 0.5, cost: 0.05, kind: 'tp1' }).primary === null, 'winning trade gets no error label');
  ok(tg({ strat: 'BRK_RETEST' }).tags.includes('FALSE_BREAKOUT') && tg({ strat: 'LIQ_SWEEP' }).tags.includes('LIQUIDITY_MISINTERPRETATION'), 'strategy-specific stop-outs labelled');
  ok(tg({ feat: { bias: -1 } }).tags.includes('INCORRECT_TREND_CONTEXT') && tg({ feat: { zl: 'WEAKENING' } }).tags.includes('WRONG_ZONE_CLASSIFICATION') && tg({ feat: { disp: 'w' } }).tags.includes('WEAK_CONFIRMATION'), 'context labels: trend / zone state / weak confirmation');
  ok(tg({ gap: true }).primary === 'EXECUTION_FAILURE' && tg({ slipR: 0.4 }).tags.includes('EXECUTION_FAILURE'), 'execution failure: gap or adverse slippage ≥ 0.25R');
  ok(L.tagError({ r: -0.05, cost: 0.2, kind: 'tp1', mfe: 0.6 }).tags.includes('EXCESSIVE_TRADING_COSTS') && L.tagError({ r: -0.2, cost: 0.2, kind: 'time', mfe: 0.1 }).tags.includes('EXCESSIVE_TRADING_COSTS'), 'excessive cost: gross winner turned non-win, or cost ≥ 0.2R on a loser');
  ok(L.tagError({ r: 0, cost: 0.05, kind: 'time', mfe: 1.2, feat: {} }).tags.includes('POOR_TARGET_SELECTION'), 'poor target: price offered ≥ 0.8R but exit ≤ breakeven');
  ok(tg({ dq: 2 }).primary === 'DATA_QUALITY_FAILURE', 'data-quality flag takes priority');
  // STOP_TOO_TIGHT ต้องดูราคาหลังออก: BUY เข้า 100 SL 99 (1R=1) TP2 101 · หลังโดน SL ราคาขึ้นถึง 101.2 โดยไม่ทะลุ 98.5 = SL แคบไป
  const dA = [{ h: 100, l: 98.9 }, { h: 100.2, l: 99.5 }, { h: 101.2, l: 99.8 }], tr = { dir: 1, r: -1.05, cost: 0.05, kind: 'sl', exitI: 0, sl: 99, tp1: 100.5, tp2: 101, riskA: 1, mfe: 0.1, feat: {} };
  const dB = [{ h: 100, l: 98.9 }, { h: 100.2, l: 98.4 }, { h: 101.2, l: 99.8 }];   // วิ่งสวนไปอีก 0.5R ก่อนกลับ = ทิศผิดจริง ไม่ใช่ SL แคบ
  ok(L.tagError(tr, dA).tags.includes('STOP_TOO_TIGHT') && !L.tagError(tr, dA.slice(0, 2)).tags.includes('STOP_TOO_TIGHT') && !L.tagError(tr, dB).tags.includes('STOP_TOO_TIGHT'), 'STOP_TOO_TIGHT only when price later reaches full target without running a further 0.5R against the stop');
  const e = L.errorReport(big0(), null); function big0() { return E.run({ m5: make(40000, 'sr', 13) }).res; }
  ok(e.nonWins > 100 && Object.values(e.primary).reduce((a, b) => a + b, 0) === e.nonWins, 'error report: primary labels partition all non-winning trades (' + e.nonWins + ')');
}
{
  // Monte Carlo / bootstrap
  const rs = Array.from({ length: 300 }, (_, i) => (i % 3 === 0 ? -1 : 0.6)), M1 = L.monteCarlo(rs, { seed: 5, iters: 500 }), M2 = L.monteCarlo(rs, { seed: 5, iters: 500 });
  ok(M1 && JSON.stringify(M1) === JSON.stringify(M2), 'Monte Carlo reproducible with same seed');
  ok(M1.maxDD.p50 <= M1.maxDD.p95 && M1.maxDD.p95 <= M1.maxDD.p99 && M1.finalR.p5 <= M1.finalR.p50 && M1.finalR.p50 <= M1.finalR.p95, 'Monte Carlo quantiles ordered');
  ok(L.monteCarlo(Array.from({ length: 100 }, () => 0.5), { iters: 200 }).pFinalNegative === 0 && L.monteCarlo(Array.from({ length: 100 }, () => -0.5), { iters: 200 }).pFinalNegative === 1, 'Monte Carlo: all-win → P(final<0)=0 · all-loss → 1');
  ok(L.monteCarlo([1, 2], {}) === null, 'Monte Carlo refuses tiny samples (n<20)');
  const A = Array.from({ length: 200 }, (_, i) => (i % 2 ? 1 : -1)), B = Array.from({ length: 200 }, (_, i) => (i % 2 ? 1.5 : -0.5)), bd = L.bootstrapDiff(A, B, 500, 3);
  ok(bd && Math.abs(bd.diff - 0.5) < 1e-9 && bd.lo > 0.2 && bd.hi < 0.8, 'bootstrap diff recovers a known +0.5R improvement');
}
{
  // กระเป๋าที่แพ้: ฝังกระเป๋าจริง vs ไม่มีเลย (ต้องไม่หลอกตัวเอง)
  const rnd = L.rng(5), gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const mkRes = (n, pocket) => Array.from({ length: n }, (_, i) => { const s = ['A', 'B', 'C', 'D'][Math.floor(rnd() * 4)], rg = ['TREND', 'RANGE', 'MIX'][Math.floor(rnd() * 3)]; return { i, dir: rnd() < 0.5 ? 1 : -1, strat: s, feat: { rgm: rg, cls: 'N', zl: 'ACTIVE', htf: 0, ss: 'LON', disp: 'm', vol: 'norm' }, r: 0.05 + gauss() * 1 + (pocket && s === 'C' ? -0.6 : 0) }; });
  const withP = L.findPockets(mkRes(4000, true)), sigP = withP.pockets.filter((p) => p.significant);
  ok(sigP.length >= 1 && sigP[0].key === 'strat:C' && sigP[0].diff < 0, 'planted losing pocket (strat C, −0.6R) found as significant after Bonferroni (' + withP.tests + ' tests)');
  let falsePos = 0; const RUNS = 40; for (let k = 0; k < RUNS; k++) falsePos += L.findPockets(mkRes(1500, false)).pockets.some((p) => p.significant) ? 1 : 0;
  ok(falsePos / RUNS <= 0.1, 'no planted pocket: false-positive rate ' + falsePos + '/' + RUNS + ' (≤ 10% with Bonferroni, nominal 5%)');
  // discover: ใช้ train ค้น แล้วยืนยันใน validation · ข้อมูล test ไม่มีผลต่อสมมติฐาน
  const R1 = mkRes(6000, true), n = 6000, D1 = L.discover(R1, n), R2 = R1.map((x) => (x.i >= 0.7 * n ? Object.assign({}, x, { r: 9 }) : x)), D2 = L.discover(R2, n);
  ok(D1.confirmed.some((c) => c.key === 'strat:C') && D1.split.train.every((x) => x.i < D1.split.cut[0]) && D1.split.val.every((x) => x.i >= D1.split.cut[0] && x.i < D1.split.cut[1]) && D1.split.test.every((x) => x.i >= D1.split.cut[1]), 'discover: pocket confirmed on unseen validation; train/val/test chronological and disjoint');
  ok(JSON.stringify(D1.confirmed.map((c) => c.key)) === JSON.stringify(D2.confirmed.map((c) => c.key)), 'discover: changing test-window results does not change hypotheses (no test leakage)');
  const R3 = R1.map((x) => (x.i >= 0.5 * n && x.i < 0.7 * n && x.strat === 'C' ? Object.assign({}, x, { r: x.r + 0.6 }) : x)), D3 = L.discover(R3, n);
  ok(!D3.confirmed.some((c) => c.key === 'strat:C') && D3.rejected.some((c) => c.key === 'strat:C'), 'discover: a train-only pattern that does not replicate in validation is rejected');
}
{
  // ด่าน promote
  const rnd = L.rng(9), gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const mk = (n, mu) => Array.from({ length: n }, (_, i) => ({ i, r: mu + gauss() * 0.9 }));
  const champ = mk(400, 0.02), same = champ.slice(), better = mk(400, 0.35), small = mk(40, 0.5), noisy = mk(400, 0.06);
  ok(!L.evaluatePromotion(champ, same).promote, 'gate: identical versions → not promoted');
  const pb = L.evaluatePromotion(champ, better); ok(pb.promote && pb.checks.every((c) => c.pass), 'gate: clearly better, positive, enough samples → promoted');
  ok(!L.evaluatePromotion(champ, small).promote && !L.evaluatePromotion(champ, small).checks.find((c) => c.name === 'sample_size').pass, 'gate: too few samples → blocked even if average looks great');
  ok(!L.evaluatePromotion(champ, noisy).promote, 'gate: small, statistically insignificant improvement → blocked');
  ok(!L.evaluatePromotion(champ, better, { stress: mk(400, -0.05) }).promote, 'gate: fails when cost ×2 stress turns expectancy negative');
  const calmC = Array.from({ length: 400 }, (_, i) => ({ i, r: i % 4 === 3 ? -1 : 0.4 })), streaky = Array.from({ length: 400 }, (_, i) => ({ i, r: i % 40 < 8 ? -1 : 0.55 }));
  ok(L.maxDrawdown(streaky.map((x) => x.r)) > L.maxDrawdown(calmC.map((x) => x.r)) && !L.evaluatePromotion(calmC, streaky, { ddTolerance: 0.2 }).checks.find((c) => c.name === 'drawdown_not_worse').pass, 'gate: challenger with materially deeper drawdown fails the drawdown check');
  // ทะเบียนเวอร์ชัน
  const rg = new L.Registry(); rg.register('v1', { minScore: 55 }); rg.register('v2', { minScore: 60, block: ['strat:RANGE_EXT'] });
  let thr = false; try { rg.promote('v2', { promote: false }); } catch (e) { thr = true; } ok(thr && rg.champion === 'v1', 'registry: cannot promote without passing evidence');
  rg.promote('v2', pb); ok(rg.champion === 'v2' && rg.get('v1').status === 'retired', 'registry: promote with evidence');
  ok(rg.rollback() === 'v1' && rg.champion === 'v1' && rg.get('v2').status === 'rolled_back' && rg.current().cfg.minScore === 55, 'registry: rollback restores previous champion and its config');
  ok(JSON.stringify(L.Registry.from(JSON.parse(JSON.stringify(rg))).toJSON()) === JSON.stringify(rg.toJSON()), 'registry serialises and restores identically');
  thr = false; try { new L.Registry().rollback(); } catch (e) { thr = true; } ok(thr, 'registry: rollback with no history errors');
}
{
  // engine: CFG.block (ผลของรอบวิจัยถูกนำไปใช้ได้จริงและตรวจย้อนได้) + แฮชคอนฟิกครอบคลุมค่าที่ซ้อนอยู่
  const d = make(40000, 'sr', 13), h0 = E.cfgHash();
  E.CFG.compat.REVERSAL.RANGE += 1; const h1 = E.cfgHash(); E.CFG.compat.REVERSAL.RANGE -= 1;
  E.CFG.htfRaw.h4 += 0.1; const h2 = E.cfgHash(); E.CFG.htfRaw.h4 -= 0.1;
  ok(h0 !== h1 && h0 !== h2 && h0 === E.cfgHash(), 'config hash now covers nested values (compat / htfRaw)');
  E.CFG.block = ['strat:RANGE_EXT', 'dir:1']; const hb = E.cfgHash(), B = E.run({ m5: d }); E.CFG.block = [];
  ok(hb !== h0 && B.res.length > 0 && B.res.every((x) => x.strat !== 'RANGE_EXT' && x.dir !== 1) && B.near.some((x) => x.miss === 'blocked'), 'CFG.block removes blocked strategy/direction from trades, records near-miss "blocked", changes config hash');
}

console.log(fail ? '\n' + fail + ' FAILED' : '\nALL PASSED');
process.exit(fail ? 1 : 0);
