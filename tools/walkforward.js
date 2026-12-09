// Walk-forward + sensitivity + cost stress + bootstrap
//   node tools/walkforward.js [klines.json] [fx|crypto] [--n 120000] [--synth sr|random] [--folds 5] [--grid 50,55,60,65,70]
// ข้อควรรู้: รันเอนจินเต็มชุดต่อค่าพารามิเตอร์หนึ่งครั้ง แล้วแบ่งไม้ตามดัชนีแท่งเข้า (i) เป็น train/test
//   สถานะข้ามรอยต่อ (ไม้ที่ถืออยู่/kill-switch) ถูกพกข้ามช่วงได้เล็กน้อย — เป็นการประมาณ ไม่ใช่การรันใหม่ทุกรอบ
const fs = require('fs');
const E = require('../app/engine.js');
const W = require('./wf.js');
const { make } = require('./synth.js');
const args = process.argv.slice(2), opt = {}, pos = [];
for (let i = 0; i < args.length; i++) { if (args[i].startsWith('--')) { opt[args[i].slice(2)] = args[i + 1]; i++; } else pos.push(args[i]); }
const kind = pos[1] || 'crypto', K = +(opt.folds || 5), grid = (opt.grid || '50,55,60,65,70').split(',').map(Number);
let cs, src;
if (pos[0]) { cs = JSON.parse(fs.readFileSync(pos[0], 'utf8')).map((k) => (Array.isArray(k) ? { t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4] } : k)); src = 'ข้อมูลจริงจากไฟล์'; }
else { cs = make(+(opt.n || 120000), opt.synth || 'sr', +(opt.seed || 12345)); src = 'ข้อมูลสังเคราะห์ "' + (opt.synth || 'sr') + '" (ตรวจกลไกเท่านั้น ไม่ใช่หลักฐานกำไร)'; }
const f3 = (x) => (x == null ? '—' : (x >= 0 ? '+' : '') + x.toFixed(3));
console.log(src, '· แท่ง M5', cs.length, '· folds', K, '· ต้นทุน', (E.CFG.spreadPct * 100).toFixed(4) + '%');
const base = E.CFG.minScore, byParam = {};
console.log('\n[1] ความไวต่อพารามิเตอร์ (minScore) ทั้งชุด');
for (const g of grid) { E.CFG.minScore = g; const o = E.run({ m5: cs }, { kind }), s = E.stats(o.res); byParam[g] = o.res; console.log('  minScore', g, 'n=' + s.n, 'ชนะ', s.rate == null ? '—' : (100 * s.rate).toFixed(1) + '%', 'avgR', f3(s.avgR), 'PF', s.pf == null ? '—' : isFinite(s.pf) ? s.pf.toFixed(2) : '∞'); }
E.CFG.minScore = base;
console.log('\n[2] Walk-forward (expanding train → test ถัดไป · เลือก minScore จาก train เท่านั้น)');
const wf = W.walkForward(byParam, cs.length, K, 30);
for (const r of wf.rows) console.log(r.skip ? '  (ข้ามรอบ: train มีไม้ไม่พอ)' : '  fold ' + r.fold + ' เลือก minScore ' + r.p + ' · train n=' + r.trainN + ' avgR ' + f3(r.trainAvgR) + ' → TEST n=' + r.testN + ' avgR ' + f3(r.testAvgR));
const rs = wf.oos.map((x) => x.r), q = E.stats(wf.oos), bs = W.bootstrap(rs, 2000, 7);
console.log('  รวม out-of-sample: n=' + q.n, 'ชนะ', q.rate == null ? '—' : (100 * q.rate).toFixed(1) + '%', 'avgR', f3(q.avgR), 'PF', q.pf == null ? '—' : isFinite(q.pf) ? q.pf.toFixed(2) : '∞', 'maxDD', q.maxDD.toFixed(1) + 'R');
if (bs) console.log('  Bootstrap 95% CI ของ avgR: [' + f3(bs.lo) + ', ' + f3(bs.hi) + '] · P(avgR>0) = ' + (100 * bs.pPos).toFixed(0) + '%' + (bs.lo <= 0 && bs.hi >= 0 ? '  → ช่วงคร่อม 0: ยังแยกจากความบังเอิญไม่ได้' : bs.lo > 0 ? '  → เป็นบวกอย่างมีนัยสำคัญ (ในตัวอย่างนี้)' : '  → เป็นลบอย่างมีนัยสำคัญ'));
console.log('\n[3] Stress ต้นทุน (ค่า minScore ปัจจุบัน ' + base + ')');
const sp = E.CFG.spreadPct;
for (const m of [1, 2, 3]) { E.CFG.spreadPct = sp * m; const s = E.stats(E.run({ m5: cs }, { kind }).res); console.log('  ต้นทุน ×' + m, 'n=' + s.n, 'avgR', f3(s.avgR), 'PF', s.pf == null ? '—' : isFinite(s.pf) ? s.pf.toFixed(2) : '∞'); }
E.CFG.spreadPct = sp;
console.log('\n[4] แยกกลยุทธ์ / regime / ครึ่งเวลา (ค่าปัจจุบัน)');
const o = E.run({ m5: cs }, { kind });
const show = (title, g) => { console.log(' ', title); for (const k of Object.keys(g).sort()) console.log('    ' + k.padEnd(12), 'n=' + String(g[k].n).padEnd(6), 'ชนะ', (100 * g[k].rate).toFixed(1) + '%', 'avgR', f3(g[k].avgR)); };
show('กลยุทธ์', E.groupStats(o.res, (x) => x.feat.strat)); show('regime', E.groupStats(o.res, (x) => x.feat.rgm)); show('ความสัมพันธ์ MTF', E.groupStats(o.res, (x) => x.feat.cls));
