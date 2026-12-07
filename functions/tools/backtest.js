// ทดสอบย้อนหลัง engine v1 vs v2 ด้วยข้อมูลจริง
//   node tools/backtest.js klines.json [fx|crypto]
//   (klines.json = ผลลัพธ์ของ https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=1000
//    หรืออาร์เรย์ {t,o,h,l,c}) · ไม่ใส่ไฟล์ = สร้างข้อมูลสุ่ม (random walk) ไว้เช็กว่า engine ไม่ "โกง" (ต้องได้ ~50%)
const fs = require('fs');
const v1 = require('./engine_v1.js');
const v2 = require('../app/engine.js');

function synth(n) { // random walk ล้วน: ไม่มีทางทำนายได้
  let p = 100, t = Date.UTC(2026, 0, 5, 8, 0), s = 12345;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const g = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const out = [];
  for (let i = 0; i < n; i++) {
    const o = p, c = o * (1 + 0.0004 * g()), h = Math.max(o, c) * (1 + 0.0001 * rnd()), l = Math.min(o, c) * (1 - 0.0001 * rnd());
    out.push({ t, o, h, l, c }); p = c; t += 60000;
  }
  return out;
}
let cs, kind = process.argv[3] || 'crypto';
if (process.argv[2]) {
  const raw = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  cs = raw.map((k) => (Array.isArray(k) ? { t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4] } : k));
} else { cs = synth(20000); console.log('(ไม่มีไฟล์ → ใช้ random walk 20,000 แท่ง)'); }

const pct = (a, b) => (b ? (100 * a / b).toFixed(1) + '%' : '—');
// v1
const i1 = v1.build(cs), r1 = v1.backtest(cs, i1), w1 = r1.filter((x) => x.win).length;
console.log('v1  สัญญาณ', r1.length, ' ชนะ', pct(w1, r1.length));
// v2
const o2 = v2.run(cs, { kind }), w2 = o2.res.filter((x) => x.win).length;
console.log('v2  สัญญาณ', o2.res.length, ' ชนะ', pct(w2, o2.res.length), ' แพ้ติดสูงสุด', v2.maxStreak(o2.res));
// แบ่งครึ่งเวลา: ดูว่าผลนิ่งไหม
const half = Math.floor(cs.length / 2), a = o2.res.filter((x) => x.i < half), b = o2.res.filter((x) => x.i >= half);
console.log('v2  ครึ่งแรก', pct(a.filter((x) => x.win).length, a.length), `(${a.length})`, ' ครึ่งหลัง', pct(b.filter((x) => x.win).length, b.length), `(${b.length})`);
console.log('จุดคุ้มทุน payout 85% = 54.1% · ถ้า v2 ได้ต่ำกว่านี้ในข้อมูลจริง อย่าเทรดตาม');
