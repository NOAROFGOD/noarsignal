// เครื่องมือ validate: walk-forward (เลือกพารามิเตอร์จากช่วง train แล้ววัดผลเฉพาะช่วง test ถัดไป) + bootstrap (Monte Carlo) ช่วงความเชื่อมั่นของ expectancy
// ฟังก์ชันล้วน ใช้ซ้ำใน tools/walkforward.js และ selftest
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
// แบ่งแท่ง [0,n) เป็นรอบ train→test เรียงตามเวลา ไม่ทับกัน (test ของรอบหนึ่งไม่เคยอยู่ใน train ของรอบก่อนหน้า)
function folds(n, k, trainFrac) {
  const out = [], seg = Math.floor(n / (k + 1));   // แบบ expanding window: train = [0, (f+1)·seg) · test = [(f+1)·seg, (f+2)·seg)
  for (let f = 0; f < k; f++) out.push({ a: 0, b: (f + 1) * seg, c: (f + 1) * seg, d: (f + 2) * seg });
  return out;
}
// byParam: { paramValue: res[] } (ผลรันเต็มชุดต่อค่าพารามิเตอร์) · เลือกค่าที่ avgR ดีสุดใน train (ต้องมี ≥ minN ไม้) แล้ววัด test
function walkForward(byParam, n, k, minN) {
  const rows = [], oos = [];
  for (const f of folds(n, k)) {
    let best = null;
    for (const p of Object.keys(byParam)) {
      const tr = byParam[p].filter((x) => x.i >= f.a && x.i < f.b);
      if (tr.length < minN) continue;
      const m = avg(tr.map((x) => x.r));
      if (!best || m > best.m) best = { p, m, n: tr.length };
    }
    if (!best) { rows.push(Object.assign({ skip: true }, f)); continue; }
    const te = byParam[best.p].filter((x) => x.i >= f.c && x.i < f.d);
    rows.push({ fold: rows.length + 1, p: best.p, trainAvgR: best.m, trainN: best.n, testN: te.length, testAvgR: avg(te.map((x) => x.r)), a: f.a, b: f.b, c: f.c, d: f.d });
    oos.push(...te);
  }
  return { rows, oos };
}
// bootstrap ช่วงความเชื่อมั่น 95% ของ avgR (สุ่มไม้แบบใส่คืน) · seed คงที่ → ทำซ้ำได้
function bootstrap(rs, iters, seed) {
  if (rs.length < 10) return null;
  const r = rng(seed || 1), n = rs.length, m = [];
  for (let t = 0; t < iters; t++) { let s = 0; for (let j = 0; j < n; j++) s += rs[Math.floor(r() * n)]; m.push(s / n); }
  m.sort((a, b) => a - b);
  return { mean: avg(rs), lo: m[Math.floor(0.025 * iters)], hi: m[Math.floor(0.975 * iters)], pPos: m.filter((x) => x > 0).length / iters };
}
module.exports = { rng, folds, walkForward, bootstrap, avg };
