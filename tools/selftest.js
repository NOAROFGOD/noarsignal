// ชุดทดสอบความถูกต้องของ engine v14 + journal: node tools/selftest.js
const E = require('../app/engine.js');
const J = require('../app/journal.js');
const { make } = require('./synth.js');
let fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };

// 1) ไม่มี look-ahead: ตัดข้อมูลท้ายทิ้ง สัญญาณก่อนหน้าต้องเหมือนเดิมทุกตัว
for (const mode of ['random', 'sr']) {
  const full = make(30000, mode, 99), cut = 22000;
  const A = E.run({ m5: full }), B = E.run({ m5: full.slice(0, cut) });
  const lim = cut - E.CFG.maxHold - 5;
  const a = A.res.filter((x) => x.exitI < lim).map((x) => x.i + ':' + x.dir + ':' + x.r.toFixed(6) + ':' + x.sig + ':' + x.score + ':' + x.mfe.toFixed(6));
  const b = B.res.filter((x) => x.exitI < lim).map((x) => x.i + ':' + x.dir + ':' + x.r.toFixed(6) + ':' + x.sig + ':' + x.score + ':' + x.mfe.toFixed(6));
  ok(a.length > 5 && a.join() === b.join(), 'no look-ahead (' + mode + ') ' + a.length + ' trades identical on truncated data');
}
// 2) เปลี่ยนราคาในอนาคต (หลังแท่ง k) ต้องไม่กระทบสัญญาณ/เตรียมพร้อมที่แท่ง k
{
  const base = make(20000, 'sr', 5), k = 15000, alt = base.map((x, i) => (i > k ? { t: x.t, o: x.o * 1.3, h: x.h * 1.3, l: x.l * 1.3, c: x.c * 1.3 } : x));
  const A = E.prepare({ m5: base }), B = E.prepare({ m5: alt });
  let same = true;
  for (let i = 100; i <= k; i++) {
    const s = E.signalAt(A, i), t = E.signalAt(B, i), p = E.prepAt(A, i), q = E.prepAt(B, i);
    if (s.dir !== t.dir || s.status !== t.status || (s.dir && (s.sl !== t.sl || s.sig !== t.sig || s.score !== t.score)) || (!!p !== !!q) || (p && p.dir !== q.dir)) { same = false; break; }
  }
  ok(same, 'signal + prepare at bar<=k independent of future prices');
}
// 3) SL/TP: แท่งเดียวแตะทั้งคู่ = แพ้ · ไม้ BUY/SELL สมมาตร
{
  const d = [{ t: 0, o: 100, h: 100.2, l: 99.8, c: 100 }, { t: 300000, o: 100, h: 103, l: 98, c: 100 }];
  const r = E.simulate(d, 0, { dir: 1, sl: 99, tp1: 101.5, risk: 1 });
  ok(r.kind === 'sl' && !r.win, 'same-bar SL+TP counts as loss');
  const d2 = [{ t: 0, o: 100, h: 100.2, l: 99.8, c: 100 }, { t: 300000, o: 100, h: 100.5, l: 99.5, c: 100 }, { t: 120000, o: 100, h: 101.6, l: 99.9, c: 101 }];
  const w = E.simulate(d2, 0, { dir: 1, sl: 99, tp1: 101, tp2: 101.5, risk: 1 });
  ok(w.kind === 'tp2' && w.win && Math.abs(w.r - (1.5 - E.CFG.spreadPct * 100)) < 1e-9, 'TP2 win = +1.5R minus cost');
  const m = d2.map((x) => ({ t: x.t, o: -x.o, h: -x.l, l: -x.h, c: -x.c }));
  const w2 = E.simulate(m, 0, { dir: -1, sl: -99, tp1: -101, tp2: -101.5, risk: 1 });
  ok(w2.kind === 'tp2' && Math.abs(w2.r - w.r) < 1e-9, 'SELL mirrors BUY');
}
// 4) ความเสถียรของค่า: ไม่มี NaN ใน SL/TP · เรขาคณิตถูกต้อง · RR ≥ 1R
{
  const o = E.run({ m5: make(40000, 'sr', 8) });
  ok(o.res.length > 0 && o.res.every((x) => isFinite(x.r) && isFinite(x.sl) && isFinite(x.tp1) && (x.dir > 0 ? x.sl < x.entry && x.tp1 > x.entry : x.sl > x.entry && x.tp1 < x.entry)), 'all trades have valid SL/TP geometry (' + o.res.length + ')');
}
// 6) MTF สร้างจาก M5 เองเท่านั้น: ส่ง m15/h1/h4 จากภายนอกมาก็ต้องไม่มีผลต่อผลลัพธ์
{
  const m5 = make(15000, 'sr', 3), A = E.run({ m5 }), B = E.run({ m5, m15: [{ t: 0, o: 1, h: 1, l: 1, c: 1 }], h1: [{ t: 0, o: 9, h: 9, l: 9, c: 9 }], h4: [{ t: 0, o: 5, h: 5, l: 5, c: 5 }] });
  ok(A.res.length === B.res.length && A.res.every((x, i) => x.i === B.res[i].i), 'engine builds MTF from M5 only (ignores external m15/h1/h4)');
}
// 7) MTF (M15/H1/H4) สร้างจาก M5: ใช้เฉพาะแท่งที่ปิดแล้ว ณ เวลาตัดสินใจ · OHLC รวมถูกต้อง
{
  const d = make(20000, 'sr', 21), ctx = E.prepare({ m5: d });
  for (const [name, mult] of [['M15', 3], ['H1', 12], ['H4', 48]]) {
    const m = ctx.tf[name.toLowerCase()], B = mult * 300000;
    let okc = true;
    for (let i = 0; i < d.length; i++) {
      const k = m.ptr[i], tc = d[i].t + 300000;
      if (k >= 0 && (m.bars[k].b + 1) * B > tc) { okc = false; break; }
      if (k + 1 < m.bars.length && (m.bars[k + 1].b + 1) * B <= tc) { okc = false; break; }
    }
    ok(okc, name + ' context only uses closed ' + name + ' bars');
  }
  const h = ctx.tf.h1.bars[10], mem = d.filter((x) => Math.floor(x.t / (12 * 300000)) === h.b);
  ok(h.o === mem[0].o && h.c === mem[mem.length - 1].c && h.h === Math.max(...mem.map((x) => x.h)) && h.l === Math.min(...mem.map((x) => x.l)), 'H1 OHLC aggregated correctly from M5');
}
// 7b) ไม้สวนทั้ง H1+H4 (countertrend) ต้องคะแนน ≥ minScore + ctExtra · ทุกสัญญาณมีชั้นบริบท MTF
{
  const o = E.run({ m5: make(60000, 'sr', 13) }), sg = o.res;
  const ct = sg.filter((x) => x.feat && x.feat.ct);
  ok(sg.length > 20 && sg.every((x) => x.feat && typeof x.feat.cls === 'string'), 'every trade carries MTF class (' + sg.length + ' trades)');
  ok(sg.every((x) => !(x.feat && x.feat.ct) || x.score >= E.CFG.minScore + E.CFG.ctExtra), 'countertrend trades (' + ct.length + ') all meet minScore + ctExtra');
}
// 7c) P2: FVG / OB / PDH-PDL / สถานะโซน (ตัวอย่างที่คำนวณด้วยมือ)
{
  const mk = (t, o, h, l, c) => ({ t: t * 300000, o, h, l, c });
  // แท่ง 0..: ช่อง Bullish FVG ระหว่าง h ของแท่ง 0 (101) กับ l ของแท่ง 2 (103) · แท่ง 5 ปิดต่ำกว่า 101 = เติมเต็ม
  const base = []; for (let i = 0; i < 30; i++) base.push(mk(i, 100, 100.6, 99.6, 100.1));
  const d = base.slice(); d[10] = mk(10, 100, 101, 99.8, 100.9); d[11] = mk(11, 100.9, 103.4, 100.8, 103.3); d[12] = mk(12, 103.3, 104, 103, 103.8);
  d[13] = mk(13, 103.8, 103.9, 100.2, 100.4);
  const c = E.prepare({ m5: d }), f = c.ev.fvg.find((x) => x.j === 12 && x.dir === 1);
  ok(f && f.lo === 101 && f.hi === 103 && f.fill === 13, 'FVG detected at j=12 (gap 101-103) and filled at bar 13');
  const o = c.ev.ob.find((x) => x.j === 11 && x.dir === 1);
  ok(!o || (o.lo === 99.8 && o.hi === 101), 'OB candidate = candle before displacement');
  const e = E.prepare({ m5: make(3000, 'sr', 4) }), D = e.d;
  let okd = true; for (let i = 600; i < 1500; i += 37) { const day = Math.floor(D[i].t / 86400000); let hh = -Infinity, ok2 = false; for (const x of D) { if (Math.floor(x.t / 86400000) === day - 1) { hh = Math.max(hh, x.h); ok2 = true; } } if (ok2 && Math.abs(e.dl.pdh[i] - hh) > 1e-9) okd = false; }
  ok(okd, 'PDH = high of previous UTC day only');
}
{
  const o = E.run({ m5: make(60000, 'sr', 13) }), R = o.res, st = {};
  for (const x of R) st[x.feat.zs] = (st[x.feat.zs] || 0) + 1;
  ok(R.every((x) => ['FRESH', 'TESTED', 'WEAKENING', 'SWEPT'].includes(x.feat.zs)), 'every trade has a zone lifecycle state ' + JSON.stringify(st));
  ok(R.some((x) => x.feat.fvg) && R.some((x) => x.feat.ob) && R.some((x) => x.feat.pdl), 'confluence flags (FVG/OB/PDL) occur in trades');
  ok(R.every((x) => x.parts.cf >= 0 && x.parts.cf <= E.CFG.cfCap), 'confluence score capped at cfCap (no double counting beyond cap)');
}
// 7d) P3: กลยุทธ์/regime ต่อไม้ · ตาราง compat · สถิติแยกกลุ่มรวมกลับเท่าทั้งหมด
{
  const o = E.run({ m5: make(60000, 'sr', 13) }), R = o.res, S = ['BRK_RETEST', 'TREND_CONT', 'LIQ_SWEEP', 'REVERSAL', 'RANGE_EXT'], G = ['TREND', 'RANGE', 'EXPANSION', 'COMPRESSION', 'MIX'];
  ok(R.every((x) => S.includes(x.strat) && x.strat === x.feat.strat && G.includes(x.feat.rgm)), 'every trade has strategy + regime tag');
  ok(R.every((x) => x.parts.rg === (E.CFG.sr ? 0 : ((E.CFG.compat[x.strat] || {})[x.feat.rgm] || 0))), 'regime-compat score equals compat table (0 in S/R-only mode)');
  if (E.CFG.sr) ok(R.every((x) => x.parts.bias === 0 && x.parts.h4 === 0 && x.parts.kz === 0 && x.parts.pd === 0 && x.parts.cf === (x.feat.pdl ? E.CFG.wPdl : 0)), 'S/R-only mode: no trend/bias/H4/killzone/premium-discount/FVG/OB in score');
  const g = E.groupStats(R, (x) => x.strat), tot = Object.values(g).reduce((a, q) => a + q.n, 0), sumR = Object.values(g).reduce((a, q) => a + q.sumR, 0);
  ok(tot === R.length && Math.abs(sumR - E.stats(R).sumR) < 1e-6 && Object.keys(g).length >= 3, 'per-strategy stats sum to total (' + Object.keys(g).join(',') + ')');
}
// 7e) P3: เครื่องมือ validate — folds ไม่ทับ/เรียงเวลา · walk-forward ไม่ใช้ไม้ใน test ตอนเลือกพารามิเตอร์ · bootstrap ทำซ้ำได้
{
  const W = require('./wf.js'), fs = W.folds(1000, 4);
  ok(fs.every((f, k) => f.b === f.c && f.c < f.d && (k === 0 || f.c === fs[k - 1].d)), 'walk-forward folds chronological, test windows contiguous & non-overlapping');
  // พารามิเตอร์ A ดีเฉพาะ train, B ดีเฉพาะ test → ต้องเลือก A (จาก train) แล้ววัดผลจริงใน test = แย่
  const mk = (i, r) => ({ i, r }), A = [], B = [];
  for (let i = 0; i < 400; i++) { A.push(mk(i, i < 200 ? 1 : -1)); B.push(mk(i, i < 200 ? -1 : 1)); }
  const w = W.walkForward({ A, B }, 400, 1, 10);
  ok(w.rows[0].p === 'A' && w.rows[0].testAvgR < 0, 'walk-forward selects on train only (no test leakage)');
  const rs = Array.from({ length: 200 }, (_, i) => (i % 3 === 0 ? -1 : 0.5)), b1 = W.bootstrap(rs, 500, 3), b2 = W.bootstrap(rs, 500, 3);
  ok(b1 && b1.lo <= b1.mean && b1.mean <= b1.hi && JSON.stringify(b1) === JSON.stringify(b2), 'bootstrap CI brackets mean and is reproducible');
}
// 8) Journal: คีย์ไม่ซ้ำ · รันซ้ำได้ผลเดิม · ระเบียนปิดแล้วไม่ถอยกลับ · live ไม่ถูกทับเป็น replay · ไม้ ↔ ผลสอดคล้อง
{
  const d = make(30000, 'sr', 77), out = E.run({ m5: d }, { kind: 'fx' });
  const meta = { sym: 'TEST', kind: 'fx', dec: 2, ctx: out.ctx, ver: E.CFG.version, cfg: E.cfgHash(), liveFrom: d[20000].t };
  const a = J.makeRecords(out, meta), b = J.makeRecords(out, meta);
  const keys = new Set(a.map((x) => x.key));
  ok(a.length > 50 && keys.size === a.length, 'journal keys unique (' + a.length + ' records)');
  ok(JSON.stringify(a) === JSON.stringify(b), 'journal records deterministic on re-run');
  const T = a.filter((x) => x.k === 'T' && x.st === 'closed');
  ok(T.length > 0 && T.every((x) => Math.abs(x.nr - (x.gr - x.c)) < 0.002 && x.xt > x.t && x.nb >= 1 && x.mfe >= 0 && x.mae >= 0 && x.f && x.sig), 'closed trades: net = gross − cost, exit after decision, features present');
  ok(out.res.every((x) => (x.kind !== 'sl' || x.mae >= 1 - 1e-9) && (x.kind !== 'tp1' || x.mfe >= Math.abs(x.tp1 - x.entry) / x.riskA - 1e-9)), 'MFE/MAE consistent with exit kind (SL → MAE ≥ 1R, TP1 → MFE ≥ target R)');
  const N = a.filter((x) => x.k === 'N' && x.miss === 'lowscore' && x.st === 'closed'), B = a.filter((x) => x.k === 'B' && x.st === 'closed');
  ok(N.every((x) => x.sc < E.CFG.minScore + (x.f && x.f.ct ? E.CFG.ctExtra : 0) && x.sh) && N.length > 0, 'low-score near-misses carry plan + hypothetical outcome (' + N.length + ')');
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
  const d = make(30000, 'sr', 77), full = E.run({ m5: d }, { kind: 'fx' }), x = full.res.find((q) => q.i > 2000 && q.exitI > q.i + 3);
  const mk = (n) => { const o = E.run({ m5: d.slice(0, n) }, { kind: 'fx' }); return J.makeRecords(o, { sym: 'TEST', kind: 'fx', dec: 2, ctx: o.ctx, ver: E.CFG.version, cfg: E.cfgHash(), src: 'backtest' }); };
  const kS = 'TEST:T:' + x.bar + ':' + x.dir;
  const r1 = mk(x.i + 1).find((q) => q.key === kS), r2 = mk(x.i + 2).find((q) => q.key === kS), r3 = mk(x.exitI + 1).find((q) => q.key === kS);
  ok(r1 && r1.st === 'signal' && r1.sig === x.sig && r1.sc === x.score, 'pending signal recorded at decision bar (status=signal)');
  ok(r2 && r2.st === 'open' && r2.ef != null, 'next bar → status=open with fill price');
  ok(r3 && r3.st === 'closed' && Math.abs(r3.nr - Math.round(x.r * 1000) / 1000) < 0.002, 'same key later becomes closed with same decision fields');
  ok(r1.sc === r3.sc && r1.sig === r3.sig && r1.sl === r3.sl, 'decision-time fields identical across signal/open/closed (no hindsight edits)');
}
console.log(fail ? '\n' + fail + ' FAILED' : '\nALL PASSED');
process.exit(fail ? 1 : 0);
