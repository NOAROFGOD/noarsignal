// ชุดทดสอบความถูกต้องของ engine: node tools/selftest.js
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
// 2) เปลี่ยนราคาในอนาคต (หลังแท่ง k) ต้องไม่กระทบการตัดสินใจที่แท่ง k
{
  const base = make(20000, 'sr', 5), k = 15000, alt = base.map((x, i) => (i > k ? { t: x.t, o: x.o * 1.3, h: x.h * 1.3, l: x.l * 1.3, c: x.c * 1.3 } : x));
  const A = E.prepare({ m1: base }), B = E.prepare({ m1: alt });
  let same = true;
  for (let i = 100; i <= k; i++) { const s = E.signalAt(A, i), t = E.signalAt(B, i); if (s.dir !== t.dir || s.status !== t.status || (s.dir && s.sl !== t.sl)) { same = false; break; } }
  ok(same, 'decision at bar<=k independent of future prices');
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
// 4) แท่งที่ยังไม่ปิดของ TF สูงต้องไม่ถูกใช้
{
  const m1 = make(3000, 'random', 3), ctx = E.prepare({ m1 });
  let bad = 0;
  for (let i = 0; i < m1.length; i += 7) {
    const T = m1[i].t + 60000;
    for (const [p, tf] of [[ctx.p5, ctx.t5], [ctx.p15, ctx.t15], [ctx.ph, ctx.t1h]]) if (p[i] >= 0 && tf.d[p[i]].t + tf.dur > T) bad++;
  }
  ok(bad === 0, 'higher-TF pointers only reference closed bars');
}
// 5) ความเสถียรของค่า: ไม่มี NaN ใน SL/TP ของสัญญาณ
{
  const o = E.run({ m1: make(40000, 'sr', 8) });
  ok(o.res.length > 0 && o.res.every((x) => isFinite(x.r) && isFinite(x.sl) && isFinite(x.tp1) && (x.dir > 0 ? x.sl < x.entry && x.tp1 > x.entry : x.sl > x.entry && x.tp1 < x.entry)), 'all trades have valid SL/TP geometry (' + o.res.length + ')');
}
console.log(fail ? '\n' + fail + ' FAILED' : '\nALL PASSED');
process.exit(fail ? 1 : 0);
