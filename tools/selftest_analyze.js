// node tools/selftest_analyze.js — ทดสอบ app/analyze.js ด้วยข้อมูลสังเคราะห์ (เทรนด์ขึ้น/ลง/ไซด์เวย์) + ลำดับ SL<Entry<TP + ตัวชี้วัดคำนวณมือ
const A = require('../app/analyze.js');
function gen(kind, n = 300, seed = 7) {
  let s = seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  let p = 100; const out = []; const t0 = Date.UTC(2026, 0, 1);
  for (let i = 0; i < n; i++) {
    const drift = kind === 'up' ? 0.0022 : kind === 'down' ? -0.0022 : 0;
    const mr = kind === 'side' ? -0.08 * Math.log(p / 100) : 0;
    const r = drift + mr + (rnd() - 0.5) * 0.02;
    const o = p, c = p * (1 + r), h = Math.max(o, c) * (1 + rnd() * 0.006), l = Math.min(o, c) * (1 - rnd() * 0.006);
    out.push([t0 + i * 864e5, o, h, l, c, 1e6 * (0.8 + rnd() * 0.4)]); p = c;
  }
  return out;
}
let fail = 0; const ok = (c, m) => { if (!c) { fail++; console.log('FAIL', m); } else console.log('ok  ', m); };
for (const k of ['up', 'down', 'side']) {
  const r = A.analyze({ sym: 'TST', name: 'Test', type: 'EQUITY', candles: gen(k), news: [{ title: 'Stock surges on record profit' }, { title: 'Analyst downgrade after lawsuit' }], vix: { last: 18 }, fund: { pe: 25, revGrowth: 0.12, margin: 0.2, target: 120, recMean: 2 } });
  ok(r.ok, k + ' ok');
  console.log(k, '→', r.trend, 'score', r.score, 'conf', r.confidence.pct, 'mood', r.mood.score, r.mood.label, 'risk', r.riskLevel, 'dp', r.dp);
  ok(r.plans.follow.legs.length >= 1 && r.plans.contra.legs.length >= 1, k + ' plans exist');
  for (const pl of [r.plans.follow, r.plans.contra]) for (const g of pl.legs) {
    const dir = g.side === 'BUY' ? 1 : -1;
    ok(dir * (g.tp1 - g.entry) > 0 && dir * (g.tp2 - g.tp1) > 0 && dir * (g.entry - g.sl) > 0, k + ' ' + g.label + ' ลำดับ SL<entry<TP1<TP2 ถูกทิศ ' + [g.sl, g.entry, g.tp1, g.tp2].join('/'));
    ok(Number.isFinite(g.rr1) && g.rr1 > 0 && g.riskPct > 0, k + ' rr ' + g.rr1 + '/' + g.rr2 + ' risk% ' + g.riskPct);
  }
  ok(r.confidence.pct >= 30 && r.confidence.pct <= 85, k + ' conf in range');
  if (k !== 'side') ok(r.trend === k, k + ' ตรวจเทรนด์ตรงกับข้อมูลที่สร้าง');
  else ok(r.trend === 'side', 'side detected as ' + r.trend);
}
// ข้อมูลสั้น / ว่าง
ok(!A.analyze({ candles: gen('up', 30) }).ok, 'ข้อมูลสั้นถูกปฏิเสธ');
ok(!A.analyze({}).ok, 'ไม่มีข้อมูลถูกปฏิเสธ');
// ไม่มี fund/vix/news/volume (คริปโต/FX)
const r2 = A.analyze({ sym: 'EURUSD=X', type: 'CURRENCY', candles: gen('up', 120).map((x) => x.slice(0, 5).concat([0])), news: null, fund: null, vix: null });
ok(r2.ok && r2.dp === 5 || r2.dp === 3, 'FX ไม่มี fund/vol ทำงานได้ dp=' + r2.dp);
// ตรวจตัวชี้วัดกับค่าที่คำนวณมือ
ok(Math.abs(A.sma([1, 2, 3, 4, 5], 3)[4] - 4) < 1e-9, 'SMA');
const rs = A.rsi([1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16], 14); ok(rs[15] === 100, 'RSI ขึ้นล้วน = 100');
const rd = A.rsi([16,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1], 14); ok(rd[15] === 0, 'RSI ลงล้วน = 0');
console.log(fail ? 'FAILED ' + fail : 'ALL PASS'); process.exit(fail ? 1 : 0);
