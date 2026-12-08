// ชุดทดสอบความถูกต้องของ engine v14 + journal: node tools/selftest.js
const E = require('../app/engine.js');
const J = require('../app/journal.js');
const { make } = require('./synth.js');
let fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };

// 1) ไม่มี look-ahead: ตัดข้อมูลท้ายทิ้ง สัญญาณก่อนหน้าต้องเหมือนเดิมทุกตัว
for (const mode of ['random', 'sr']) {
  const full = make(30000, mode, 99), cut = 22000;
  const A = E.run({ m1: full }), B = E.run({ m1: full.slice(0, cut) });
  const lim = cut - E.CFG.maxHold - 5;
  const a = A.res.filter((x) => x.exitI < lim).map((x) => x.i + ':' + x.dir + ':' + x.r.toFixed(6) + ':' + x.sig + ':' + x.score + ':' + x.mfe.toFixed(6));
  const b = B.res.filter((x) => x.exitI < lim).map((x) => x.i + ':' + x.dir + ':' + x.r.toFixed(6) + ':' + x.sig + ':' + x.score + ':' + x.mfe.toFixed(6));
  ok(a.length > 5 && a.join() === b.join(), 'no look-ahead (' + mode + ') ' + a.length + ' trades identical on truncated data');
}
// 2) เปลี่ยนราคาในอนาคต (หลังแท่ง k) ต้องไม่กระทบสัญญาณ/เตรียมพร้อมที่แท่ง k
{
  const base = make(20000, 'sr', 5), k = 15000, alt = base.map((x, i) => (i > k ? { t: x.t, o: x.o * 1.3, h: x.h * 1.3, l: x.l * 1.3, c: x.c * 1.3 } : x));
  const A = E.prepare({ m1: base }), B = E.prepare({ m1: alt });
  let same = true;
  for (let i = 100; i <= k; i++) {
    const s = E.signalAt(A, i), t = E.signalAt(B, i), p = E.prepAt(A, i), q = E.prepAt(B, i);
    if (s.dir !== t.dir || s.status !== t.status || (s.dir && (s.sl !== t.sl || s.sig !== t.sig || s.score !== t.score)) || (!!p !== !!q) || (p && p.dir !== q.dir)) { same = false; break; }
  }
  ok(same, 'signal + prepare at bar<=k independent of future prices');
}
// 3) SL/TP: แท่งเดียวแตะทั้งคู่ = แพ้ · ไม้ BUY/SELL สมมาตร
{
  const d = [{ t: 0, o: 100, h: 100.2, l: 99.8, c: 100 }, { t: 60000, o: 100, h: 103, l: 98, c: 100 }];
  const r = E.simulate(d, 0, { dir: 1, sl: 99, tp1: 101.5, risk: 1 });
  ok(r.kind === 'sl' && !r.win, 'same-bar SL+TP counts as loss');
  const d2 = [{ t: 0, o: 100, h: 100.2, l: 99.8, c: 100 }, { t: 60000, o: 100, h: 100.5, l: 99.5, c: 100 }, { t: 120000, o: 100, h: 101.6, l: 99.9, c: 101 }];
  const w = E.simulate(d2, 0, { dir: 1, sl: 99, tp1: 101.5, risk: 1 });
  ok(w.kind === 'tp1' && w.win && Math.abs(w.r - (1.5 - E.CFG.spreadPct * 100)) < 1e-9, 'TP1 win = +1.5R minus cost');
  const m = d2.map((x) => ({ t: x.t, o: -x.o, h: -x.l, l: -x.h, c: -x.c }));
  const w2 = E.simulate(m, 0, { dir: -1, sl: -99, tp1: -101.5, risk: 1 });
  ok(w2.kind === 'tp1' && Math.abs(w2.r - w.r) < 1e-9, 'SELL mirrors BUY');
}
// 4) ความเสถียรของค่า: ไม่มี NaN ใน SL/TP · เรขาคณิตถูกต้อง · RR ≥ 1R
{
  const o = E.run({ m1: make(40000, 'sr', 8) });
  ok(o.res.length > 0 && o.res.every((x) => isFinite(x.r) && isFinite(x.sl) && isFinite(x.tp1) && (x.dir > 0 ? x.sl < x.entry && x.tp1 > x.entry : x.sl > x.entry && x.tp1 < x.entry)), 'all trades have valid SL/TP geometry (' + o.res.length + ')');
}
// 6) ไม่ใช้ MTF: ส่ง m5/m15/h1 มาก็ต้องไม่มีผลต่อผลลัพธ์
{
  const m1 = make(15000, 'sr', 3), A = E.run({ m1 }), B = E.run({ m1, m5: [{ t: 0, o: 1, h: 1, l: 1, c: 1 }], h1: [{ t: 0, o: 9, h: 9, l: 9, c: 9 }] });
  ok(A.res.length === B.res.length && A.res.every((x, i) => x.i === B.res[i].i), 'engine ignores higher timeframes entirely');
}
// 7) M15 ที่สร้างจาก M1: ใช้เฉพาะแท่งที่ปิดแล้ว ณ เวลาตัดสินใจ
{
  const d = make(6000, 'sr', 21), ctx = E.prepare({ m1: d }), m = ctx.m15;
  let okc = true;
  for (let i = 0; i < d.length; i++) { const k = m.ptr[i]; if (k >= 0 && (m.bars[k].b + 1) * 900000 > d[i].t + 60000) { okc = false; break; } if (k + 1 < m.bars.length && (m.bars[k + 1].b + 1) * 900000 <= d[i].t + 60000) { okc = false; break; } }
  ok(okc, 'M15 context only uses closed M15 bars (and always the latest closed one)');
}
// 8) Journal: คีย์ไม่ซ้ำ · รันซ้ำได้ผลเดิม · ระเบียนปิดแล้วไม่ถอยกลับ · live ไม่ถูกทับเป็น replay · ไม้ ↔ ผลสอดคล้อง
{
  const d = make(30000, 'sr', 77), out = E.run({ m1: d }, { kind: 'fx' });
  const meta = { sym: 'TEST', kind: 'fx', dec: 2, ctx: out.ctx, ver: E.CFG.version, cfg: E.cfgHash(), liveFrom: d[20000].t };
  const a = J.makeRecords(out, meta), b = J.makeRecords(out, meta);
  const keys = new Set(a.map((x) => x.key));
  ok(a.length > 50 && keys.size === a.length, 'journal keys unique (' + a.length + ' records)');
  ok(JSON.stringify(a) === JSON.stringify(b), 'journal records deterministic on re-run');
  const T = a.filter((x) => x.k === 'T' && x.st === 'closed');
  ok(T.length > 0 && T.every((x) => Math.abs(x.nr - (x.gr - x.c)) < 0.002 && x.xt > x.t && x.nb >= 1 && x.mfe >= 0 && x.mae >= 0 && x.f && x.sig), 'closed trades: net = gross − cost, exit after decision, features present');
  ok(out.res.every((x) => (x.kind !== 'sl' || x.mae >= 1 - 1e-9) && (x.kind !== 'tp1' || x.mfe >= Math.abs(x.tp1 - x.entry) / x.riskA - 1e-9)), 'MFE/MAE consistent with exit kind (SL → MAE ≥ 1R, TP1 → MFE ≥ target R)');
  const N = a.filter((x) => x.k === 'N' && x.miss === 'lowscore' && x.st === 'closed'), B = a.filter((x) => x.k === 'B' && x.st === 'closed');
  ok(N.every((x) => x.sc < E.CFG.minScore && x.sh) && N.length > 0, 'low-score near-misses carry plan + hypothetical outcome (' + N.length + ')');
  ok(B.every((x) => x.sh && x.sc >= E.CFG.minScore), 'blocked (kill/cool) signals carry hypothetical outcome (' + B.length + ')');
  ok(a.some((x) => x.src === 'replay') && a.some((x) => x.src === 'live') && a.every((x) => (x.t > meta.liveFrom) === (x.src === 'live')), 'src split live/replay by decision time');
  const op = Object.assign({}, T[0], { st: 'open' }), keep = J.merge(T[0], op);
  ok(keep === T[0], 'closed record never regresses to open');
  const lv = Object.assign({}, T[0], { src: 'live' }), rp = Object.assign({}, T[0], { src: 'replay' });
  ok(J.merge(lv, rp).src === 'live', 'live source preserved when re-derived as replay');
  ok(a.every((x) => x.cfg === E.cfgHash() && x.ver === E.CFG.version), 'every record tagged with engine version + config hash');
  const h0 = E.cfgHash(); E.CFG.minScore += 1; const h1 = E.cfgHash(); E.CFG.minScore -= 1;
  ok(h0 !== h1 && h0 === E.cfgHash(), 'config hash changes when config changes');
}
// 9) สัญญาณที่ยังไม่มีผล: ตัดข้อมูลที่แท่งตัดสินใจ → st=signal · ตัดหลังนั้น 1 แท่ง → st=open · แล้วต้องรวมเข้ากับระเบียนปิดทีหลังได้ key เดิม
{
  const d = make(30000, 'sr', 77), full = E.run({ m1: d }, { kind: 'fx' }), x = full.res.find((q) => q.i > 2000 && q.exitI > q.i + 3);
  const mk = (n) => { const o = E.run({ m1: d.slice(0, n) }, { kind: 'fx' }); return J.makeRecords(o, { sym: 'TEST', kind: 'fx', dec: 2, ctx: o.ctx, ver: E.CFG.version, cfg: E.cfgHash(), src: 'backtest' }); };
  const kS = 'TEST:T:' + x.bar + ':' + x.dir;
  const r1 = mk(x.i + 1).find((q) => q.key === kS), r2 = mk(x.i + 2).find((q) => q.key === kS), r3 = mk(x.exitI + 1).find((q) => q.key === kS);
  ok(r1 && r1.st === 'signal' && r1.sig === x.sig && r1.sc === x.score, 'pending signal recorded at decision bar (status=signal)');
  ok(r2 && r2.st === 'open' && r2.ef != null, 'next bar → status=open with fill price');
  ok(r3 && r3.st === 'closed' && Math.abs(r3.nr - Math.round(x.r * 1000) / 1000) < 0.002, 'same key later becomes closed with same decision fields');
  ok(r1.sc === r3.sc && r1.sig === r3.sig && r1.sl === r3.sl, 'decision-time fields identical across signal/open/closed (no hindsight edits)');
}
console.log(fail ? '\n' + fail + ' FAILED' : '\nALL PASSED');
process.exit(fail ? 1 : 0);
