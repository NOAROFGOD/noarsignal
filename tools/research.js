// รอบวิจัย P6 (discover → validate → test → gate): node tools/research.js [klines1.json klines2.json ...] [--kind fx|crypto] [--n 80000] [--syms 3] [--seed 100] [--registry out.json]
//  1) รัน engine ค่าปัจจุบัน (champion) ทุกสัญลักษณ์  2) วัดประสิทธิภาพ/อนุกรมวิธานความผิดพลาด/Monte Carlo
//  3) ค้นหา \"กระเป๋าที่แพ้\" ใน train (50% แรก) → ยืนยันใน validation (20%) ที่ไม่เคยใช้ค้น  4) challenger = รัน engine ใหม่ด้วย CFG.block ของกระเป๋าที่ยืนยันแล้ว
//  5) เทียบ champion vs challenger \"เฉพาะช่วง test (30% ท้าย)\" + stress ต้นทุน ×2 ผ่านด่าน evaluatePromotion → ผล promote/ไม่ promote  (ไม่แก้ไฟล์ตั้งค่าใดๆ เอง)
// ข้อจำกัด: engine รันเต็มชุดแล้วตัดไม้ตามดัชนีเข้า (เหมือน walkforward.js) สถานะข้ามรอยต่อถูกพกข้ามช่วงได้เล็กน้อย · ไม้ในตลาดเดียวกันไม่เป็นอิสระต่อกันเต็มที่ ช่วงความเชื่อมั่นจึงหลวมกว่าที่ดูเหมือน
const fs = require('fs');
const E = require('../app/engine.js');
const L = require('../app/learn.js');
const { make } = require('./synth.js');
const args = process.argv.slice(2), opt = {}, files = [];
for (let i = 0; i < args.length; i++) { if (args[i].startsWith('--')) { opt[args[i].slice(2)] = args[i + 1]; i++; } else files.push(args[i]); }
const kind = opt.kind || 'crypto', f3 = (x) => (x == null ? '—' : (x >= 0 ? '+' : '') + x.toFixed(3)), pc = (x) => (x == null ? '—' : (100 * x).toFixed(1) + '%');
const series = {};
if (files.length) files.forEach((f, k) => { series['S' + (k + 1)] = JSON.parse(fs.readFileSync(f, 'utf8')).map((q) => (Array.isArray(q) ? { t: +q[0], o: +q[1], h: +q[2], l: +q[3], c: +q[4] } : q)); });
else for (let k = 0; k < +(opt.syms || 3); k++) series['SYN' + (k + 1)] = make(+(opt.n || 80000), 'sr', +(opt.seed || 100) + k);
const syms = Object.keys(series), t0 = Math.min.apply(null, syms.map((s) => series[s][0].t)), N = Math.max.apply(null, syms.map((s) => Math.round((series[s][series[s].length - 1].t - t0) / 300000) + 1));
console.log(files.length ? 'ข้อมูลจริงจากไฟล์ ' + files.length + ' ชุด' : 'ข้อมูลสังเคราะห์ ' + syms.length + ' สัญลักษณ์ (ตรวจกลไกเท่านั้น — ผลบวก/ลบจากข้อมูลนี้ไม่ใช่หลักฐานกับตลาดจริง)', '· แท่ง M5 ต่อสัญลักษณ์ ~' + series[syms[0]].length);
const runAll = () => { const all = [], per = {}; for (const s of syms) { const o = E.run({ m5: series[s] }, { kind }); per[s] = o; for (const x of o.res) all.push(Object.assign({}, x, { sym: s, i: Math.round((series[s][x.i].t - t0) / 300000) })); } return { all: all.sort((a, b) => a.t - b.t), per }; };
const cfgSave = JSON.stringify(E.CFG.block), base = runAll(), P = L.perf(base.all);
console.log('\n[1] Champion (ค่าปัจจุบัน ' + E.CFG.version + ' · cfg ' + E.cfgHash() + ')');
console.log('  ไม้', P.n, '· ชนะสุทธิ', pc(P.netWinRate), '· ชนะก่อนต้นทุน', pc(P.grossWinRate), '· ถึงเป้า', pc(P.targetHitRate), '· ถึงเป้าแต่ไม่ชนะสุทธิ', P.outcomes.targetHitButNotNetWin);
console.log('  expectancy', f3(P.expectancy) + 'R · PF', P.profitFactor == null ? '—' : P.profitFactor.toFixed(2), '· maxDD', P.maxDD.toFixed(1) + 'R · recovery', P.recoveryFactor == null ? '—' : P.recoveryFactor.toFixed(2), '· Sharpe', P.sharpe == null ? '—' : P.sharpe.toFixed(2), '· Sortino', P.sortino == null ? '—' : P.sortino.toFixed(2), '· ไม้/วัน', P.tradesPerDay.toFixed(1), '· ต้นทุนเฉลี่ย', P.avgCostR.toFixed(3) + 'R');
console.log('  เสถียรภาพ (avgR ต่อช่วงเวลา 5 ช่วง):', P.stability ? P.stability.blockAvgR.map(f3).join(' ') + ' · ช่วงบวก ' + P.stability.positiveBlocks + '/' + P.stability.blocks : '—');
const show = (title, g) => { console.log('  ' + title); for (const k of Object.keys(g).sort()) console.log('    ' + k.padEnd(11), 'n=' + String(g[k].n).padEnd(6), 'avgR', f3(g[k].avgR), 'ชนะสุทธิ', pc(g[k].netWinRate)); };
show('แยกกลยุทธ์', L.perfBy(base.all, (x) => x.strat)); show('แยกสัญลักษณ์', L.perfBy(base.all, (x) => x.sym)); show('แยก regime', L.perfBy(base.all, (x) => x.feat.rgm));
const ec = { nonWins: 0, primary: {} }; for (const s of syms) { const e = L.errorReport(base.per[s].res, series[s]); ec.nonWins += e.nonWins; for (const k of Object.keys(e.primary)) ec.primary[k] = (ec.primary[k] || 0) + e.primary[k]; }
console.log('\n[2] ความผิดพลาดของไม้ที่ไม่ชนะสุทธิ (' + ec.nonWins + ' ไม้ · ป้ายหลักตามลำดับความสำคัญ · เป็นกฎอ่านจากข้อมูลไม้ ไม่ใช่การพิสูจน์สาเหตุ)');
for (const k of Object.keys(ec.primary).sort((a, b) => ec.primary[b] - ec.primary[a])) if (ec.primary[k]) console.log('  ' + k.padEnd(30), String(ec.primary[k]).padEnd(6), pc(ec.primary[k] / ec.nonWins));
const mc = L.monteCarlo(base.all.map((x) => x.r), { seed: 3, iters: 2000, block: 5, ddThreshold: Math.max(10, 2 * P.maxDD) });
if (mc) console.log('\n[3] Monte Carlo (block bootstrap 2,000 รอบ · สลับลำดับไม้ ไม่ใช่พยากรณ์) · final R p5/p50/p95 =', mc.finalR.p5.toFixed(1), mc.finalR.p50.toFixed(1), mc.finalR.p95.toFixed(1), '· maxDD p50/p95/p99 =', mc.maxDD.p50.toFixed(1), mc.maxDD.p95.toFixed(1), mc.maxDD.p99.toFixed(1) + 'R · ที่เกิดจริง', mc.observedMaxDD.toFixed(1) + 'R · P(ผลรวม<0) =', pc(mc.pFinalNegative));
const dsc = L.discover(base.all, N, { minN: 50, alpha: +(opt.alpha || 0.05), valAlpha: +(opt.valalpha || 0.1) });   // --alpha/--valalpha ใช้ทดสอบว่าท่อทำงานครบเท่านั้น (ค่าหลวมเกินไปสำหรับสรุปผลจริง)
console.log('\n[4] Discover (train < แท่ง ' + dsc.split.cut[0] + ' · validation < ' + dsc.split.cut[1] + ' · test ที่เหลือ) · ทดสอบ ' + dsc.trainTests + ' กลุ่ม (Bonferroni) · ผ่านใน train ' + dsc.candidates + ' · ยืนยันใน validation ' + dsc.confirmed.length);
for (const c of dsc.confirmed) console.log('  ✓ ' + c.key.padEnd(16), 'train n=' + c.n, 'avgR', f3(c.avgR), 'vs', f3(c.restAvgR), 'pAdj', c.pAdj.toFixed(4), '→ validation n=' + c.val.n, 'avgR', f3(c.val.avgR), 'vs', f3(c.val.restAvgR), 'p', c.val.p.toFixed(3));
for (const c of dsc.rejected) console.log('  ✗ ' + c.key.padEnd(16), 'ไม่ยืนยันใน validation' + (c.val ? ' (n=' + c.val.n + ' avgR ' + f3(c.val.avgR) + ' vs ' + f3(c.val.restAvgR) + ' p ' + c.val.p.toFixed(3) + ')' : ' (ตัวอย่างไม่พอ)'));
console.log('\n[5] Promotion gate (เทียบบนช่วง test เท่านั้น)');
const testOf = (r) => r.filter((x) => x.i >= dsc.split.cut[1]);
if (opt.force) { dsc.confirmed = opt.force.split(',').map((k) => ({ key: k, forced: true })); console.log('  ⚠ --force: บังคับสมมติฐาน ' + opt.force + ' เพื่อทดสอบท่อ challenger/gate/registry เท่านั้น — ไม่ใช่ผลจากการค้นพบ ห้ามใช้เป็นหลักฐาน'); }
if (!dsc.confirmed.length) console.log('  ไม่มีสมมติฐานที่ผ่านทั้ง train และ validation → ไม่มีอะไรให้ทดสอบ · คงค่าเดิม (ไม่ใช่ความล้มเหลว: หมายความว่าตัวอย่างนี้ไม่มีหลักฐานพอให้เปลี่ยนค่า)');
else {
  const keys = dsc.confirmed.map((c) => c.key);
  E.CFG.block = keys; const hash = E.cfgHash(), chall = runAll(); const sp = E.CFG.spreadPct; E.CFG.spreadPct = sp * 2; const stress = runAll(); E.CFG.spreadPct = sp; E.CFG.block = JSON.parse(cfgSave);
  const g = L.evaluatePromotion(testOf(base.all), testOf(chall.all), { stress: testOf(stress.all) });
  console.log('  challenger = champion + block ' + JSON.stringify(keys) + ' · cfg ' + hash);
  for (const c of g.checks) console.log('  ' + (c.pass ? 'PASS' : 'FAIL'), c.name.padEnd(24), c.detail);
  console.log('  → ผล:', g.promote ? 'ผ่านด่าน (ควร forward-test เงินน้อยก่อนใช้จริง)' : 'ไม่ผ่านด่าน · ไม่ promote');
  if (opt.registry) { const R = new L.Registry(); R.register('champion', Object.assign({}, E.CFG)); const c2 = Object.assign({}, E.CFG, { block: keys }); R.register('challenger', c2, { evidence: g }); if (g.promote) R.promote('challenger', g); fs.writeFileSync(opt.registry, JSON.stringify(R.toJSON(), null, 1)); console.log('  ทะเบียนเวอร์ชัน →', opt.registry, '(champion =', R.champion + ')'); }
}
