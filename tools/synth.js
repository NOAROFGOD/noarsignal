// ตัวสร้างข้อมูลสังเคราะห์สำหรับทดสอบกลไกของ engine (ไม่ใช่หลักฐานว่าทำกำไรได้จริง)
//  random: random walk ล้วน ไม่มี S/R → engine ต้องไม่ได้เปรียบ (คาดหวัง ≈ −ต้นทุน)
//  sr    : ตลาดมีแนวรับ–ต้านเป็นขั้นบันได + เทรนด์ยาวสลับทิศ → ใช้ดูว่า engine "เห็น" S/R และไม่พังเมื่อมีโครงสร้าง
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function gauss(r) { return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()); }

function make(n, mode, seed) {
  const r = rng(seed || 12345), out = [];
  let p = 100, t = Date.UTC(2026, 0, 5, 0, 0), drift = 0, left = 0;
  const grid = 1.0, vol = 0.045, pBounce = 0.62;
  for (let i = 0; i < n; i++) {
    if (mode === 'sr' && left <= 0) { drift = (r() - 0.5) * 0.012; left = 400 + Math.floor(r() * 900); }
    left--;
    const o = p;
    let step = vol * gauss(r) + (mode === 'sr' ? drift : 0);
    let c = o + step;
    if (mode === 'sr') {
      // ผนังที่ทุกขั้น grid: ชนแล้วเด้งตามความน่าจะเป็น pBounce
      const a = Math.floor(o / grid), b = Math.floor(c / grid);
      if (a !== b) {
        const lvl = Math.max(a, b) * grid;
        if (r() < pBounce) c = lvl + (o < lvl ? -1 : 1) * Math.abs(c - lvl) * 0.6;
      }
    }
    const wickU = Math.abs(gauss(r)) * vol * 0.5, wickD = Math.abs(gauss(r)) * vol * 0.5;
    out.push({ t, o, h: Math.max(o, c) + wickU, l: Math.min(o, c) - wickD, c });
    p = c; t += 300000;
  }
  return out;
}
module.exports = { make };
