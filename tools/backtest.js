// ทดสอบย้อนหลัง NOARSignal Engine v9 (M1 S/R ล้วน ไม่อิง MTF + เตรียมพร้อม)
//   node tools/backtest.js                       → ข้อมูลสังเคราะห์ random walk (ต้องไม่ได้เปรียบ)
//   node tools/backtest.js --synth sr            → ข้อมูลสังเคราะห์ที่มี S/R (ทดสอบกลไก)
//   node tools/backtest.js klines.json [fx|crypto] [--cost 0.00003] [--minscore 62]
//   เพิ่ม --journal out.jsonl [--sym XAUUSD] เพื่อบันทึกทุกสัญญาณ/near-miss/blocked รูปแบบเดียวกับที่แอปบันทึก (src=backtest)
//     klines.json = ผลของ https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=1000
//                   (ต่อหลายไฟล์ได้ด้วยการรวมอาร์เรย์เอง) หรืออาร์เรย์ {t,o,h,l,c}
//   แนะนำ M1 ≥ 7 วัน ≈ 10,000 แท่ง ขึ้นไป · ปรับค่าด้วย --minscore / --cost / --rr1
const fs = require('fs');
const E = require('../app/engine.js');
const J = require('../app/journal.js');
const { make } = require('./synth.js');

const args = process.argv.slice(2), opt = {}, pos = [];
for (let i = 0; i < args.length; i++) { if (args[i].startsWith('--')) { opt[args[i].slice(2)] = args[i + 1]; i++; } else pos.push(args[i]); }
if (opt.cost != null) E.CFG.spreadPct = +opt.cost;
if (opt.minscore != null) E.CFG.minScore = +opt.minscore;
if (opt.rr1 != null) E.CFG.rr1 = +opt.rr1;
const kind = pos[1] || 'crypto';
let cs;
if (pos[0]) {
  const raw = JSON.parse(fs.readFileSync(pos[0], 'utf8'));
  cs = raw.map((k) => (Array.isArray(k) ? { t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4] } : k));
} else {
  const mode = opt.synth || 'random', n = +(opt.n || 900000);
  cs = make(n, mode, +(opt.seed || 12345));
  console.log('(ข้อมูลสังเคราะห์ "' + mode + '" ' + n + ' แท่ง M5 — ใช้ตรวจกลไก ไม่ใช่หลักฐานกำไร)');
}
const pct = (a, b) => (b ? (100 * a / b).toFixed(1) + '%' : '—');
const f2 = (x) => (x == null ? '—' : (x >= 0 ? '+' : '') + x.toFixed(2));
const t0 = Date.now();
const out = E.run({ m5: cs }, { kind }), s = E.stats(out.res);
console.log('แท่ง M5', cs.length, '· ใช้เวลา', Date.now() - t0, 'ms · ต้นทุน', (E.CFG.spreadPct * 100).toFixed(4) + '%', '· คะแนนขั้นต่ำ', E.CFG.minScore);
console.log('ไม้/ชั่วโมง ≈', (s.n / (cs.length / 60)).toFixed(2), '· เฉลี่ย 1 ไม้ทุก', (cs.length / Math.max(1, s.n)).toFixed(0), 'แท่ง M5');
console.log('สัญญาณ', s.n, '(BUY', s.buy.n, '/ SELL', s.sell.n + ')', ' ชนะ', pct(s.wins, s.n), ' (จุดคุ้มทุนที่ RR ' + E.CFG.rr1 + ' ≈ ' + (100 / (1 + E.CFG.rr1)).toFixed(0) + '%)');
console.log('Expectancy', f2(s.avgR), 'R/ไม้ · รวม', f2(s.sumR), 'R · Profit factor', s.pf == null ? '—' : isFinite(s.pf) ? s.pf.toFixed(2) : '∞', '· Max DD', s.maxDD.toFixed(1) + 'R · แพ้ติดสูงสุด', E.maxStreak(out.res));
const kinds = {}; out.res.forEach((x) => { kinds[x.kind] = (kinds[x.kind] || 0) + 1; });
console.log('จบด้วย', JSON.stringify(kinds));
for (const g of ['A+', 'A', 'B']) { const a = out.res.filter((x) => x.grade === g); if (a.length) { const q = E.stats(a); console.log('  เกรด', g.padEnd(2), 'n=' + String(q.n).padEnd(5), 'ชนะ', pct(q.wins, q.n).padEnd(6), 'avgR', f2(q.avgR)); } }
const half = Math.floor(cs.length / 2), a = out.res.filter((x) => x.i < half), b = out.res.filter((x) => x.i >= half);
const qa = E.stats(a), qb = E.stats(b);
console.log('ครึ่งแรก  n=' + qa.n, 'ชนะ', pct(qa.wins, qa.n), 'avgR', f2(qa.avgR), '| ครึ่งหลัง n=' + qb.n, 'ชนะ', pct(qb.wins, qb.n), 'avgR', f2(qb.avgR));
console.log('สัญญาณล่าสุด:', out.last.status, out.last.dir || '', '· เตรียมพร้อมล่าสุด:', out.prep ? (out.prep.dir > 0 ? 'BUY' : 'SELL') : '—');
if (opt.journal) {
  const recs = J.makeRecords(out, { sym: opt.sym || 'TEST', kind, dec: +(opt.dec || 5), ctx: out.ctx, ver: E.CFG.version, cfg: E.cfgHash(), src: 'backtest' });
  fs.writeFileSync(opt.journal, J.toJSONL(recs));
  const c = {}; recs.forEach((x) => { const g = x.k + ':' + x.st; c[g] = (c[g] || 0) + 1; });
  console.log('journal →', opt.journal, recs.length, 'รายการ', JSON.stringify(c), '· gates', JSON.stringify(out.gates));
}
