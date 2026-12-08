/* Auto-strategy: ลองชุดค่าบนข้อมูลย้อนหลัง เลือกจาก 70% แรก แล้วตรวจกับ 30% หลังที่ไม่ได้ใช้เลือก (รันใน Web Worker) */
(function (root) {
  'use strict';
  const COST = { crypto: 0.001, fx: 0.0001 };   // ต้นทุนไป-กลับโดยประมาณ (สเปรด+ค่าธรรมเนียม) ปรับตามโบรกเกอร์จริง
  function optimize(E, candles, kind) {
    const base = Object.assign({}, E.CFG), n = candles.length;
    if (n < 3000) return { ok: false, why: 'ข้อมูลไม่พอ' };
    const cut = candles[Math.floor(n * 0.7)].t, ctx0 = E.prepare({ m1: candles }, { kind });
    const avg = (a) => (a.length ? a.reduce((s, x) => s + x.r, 0) / a.length : 0);
    let best = null;
    for (const rr1 of [1, 1.5, 2]) for (const minScore of [40, 55, 65]) for (const wBiasAgainst of [-8, -100]) for (const maxHold of [20, 40]) {
      const p = { rr1, rr2: rr1 + 1, minRoomR: 1, minScore, wBiasAgainst, maxHold };
      Object.assign(E.CFG, base, p, { spreadPct: COST[kind] });
      ctx0.zc = {};
      const res = E.analyze(ctx0).res, tr = res.filter((x) => x.exitT < cut), te = res.filter((x) => x.bar >= cut);
      if (tr.length < 30) continue;
      const m = avg(tr), sd = Math.sqrt(tr.reduce((s, x) => s + (x.r - m) ** 2, 0) / (tr.length - 1)) || 1;
      const score = m / sd * Math.sqrt(tr.length);   // ได้เปรียบและมีจำนวนไม้พอ
      if (!best || score > best.score) best = { score, p, tr: m, te: avg(te), n: te.length, win: te.filter((x) => x.win).length / (te.length || 1) };
    }
    Object.assign(E.CFG, base);
    if (!best) return { ok: false, why: 'ไม้น้อยเกินไป' };
    return Object.assign(best, { ok: best.tr > 0 && best.te > 0 && best.n >= 15 });
  }
  root.NoarOptimizer = { COST, optimize };
  if (typeof module !== 'undefined') module.exports = root.NoarOptimizer;
  if (typeof importScripts === 'function') {
    importScripts('engine.js');
    root.onmessage = (e) => root.postMessage(Object.assign({ sym: e.data.sym }, optimize(root.NoarEngine, e.data.candles, e.data.kind)));
  }
})(typeof self !== 'undefined' ? self : globalThis);
