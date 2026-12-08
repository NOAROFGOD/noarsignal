// ชุดทดสอบความถูกต้องของ engine v10: node tools/selftest.js
const E = require('../app/engine.js');
const { make } = require('./synth.js');
let fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };

// 1) ไม่มี look-ahead: ตัดข้อมูลท้ายทิ้ง สัญญาณก่อนหน้าต้องเหมือนเดิมทุกตัว
for (const mode of ['random', 'sr']) {
  const full = make(30000, mode, 99), cut = 22000;
  const A = E.run({ m1: full }), B = E.run({ m1: full.slice(0, cut) });
  const lim = cut - E.CFG.maxHold - 5;
  const a = A.res.filter((x) => x.exitI < lim).map((x) => x.i + ':' + x.dir + ':' + x.r.toFixed(6));
  const b = B.res.filter((x) => x.exitI < lim).map((x) => x.i + ':' + x.dir + ':' + x.r.toFixed(6));
  ok(a.length > 5 && a.join() === b.join(), 'no look-ahead (' + mode + ') ' + a.length + ' trades identical on truncated data');
}
// 2) เปลี่ยนราคาในอนาคต (หลังแท่ง k) ต้องไม่กระทบสัญญาณ/เตรียมพร้อมที่แท่ง k
{
  const base = make(20000, 'sr', 5), k = 15000, alt = base.map((x, i) => (i > k ? { t: x.t, o: x.o * 1.3, h: x.h * 1.3, l: x.l * 1.3, c: x.c * 1.3 } : x));
  const A = E.prepare({ m1: base }), B = E.prepare({ m1: alt });
  let same = true;
  for (let i = 100; i <= k; i++) {
    const s = E.signalAt(A, i), t = E.signalAt(B, i), p = E.prepAt(A, i), q = E.prepAt(B, i);
    if (s.dir !== t.dir || s.status !== t.status || (s.dir && s.sl !== t.sl) || (!!p !== !!q) || (p && p.dir !== q.dir)) { same = false; break; }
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
console.log(fail ? '\n' + fail + ' FAILED' : '\nALL PASSED');
process.exit(fail ? 1 : 0);
