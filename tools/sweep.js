// node tools/sweep.js "k=v;k2=v2" ... → รันแต่ละชุดค่าแบบขนาน เทียบ train(60%)/test(40%) · FXATR=1 ใช้ ATR สำหรับ FX
const { spawnSync, spawn } = require('child_process');
if (process.argv[2] === '--one') {
  const B = require('./bench.js'); const cfg = process.argv[3] ? process.argv[3].split(';').filter(Boolean) : [];
  const all = B.runAll(cfg); const T0 = all[0].t, T1 = all[all.length - 1].t, cut = T0 + (T1 - T0) * 0.6;
  const tr = B.sum(all.filter((x) => x.t < cut)), te = B.sum(all.filter((x) => x.t >= cut)), a = B.sum(all);
  const q = (s) => s.n ? `${String(s.n).padStart(4)} ${(s.avgR >= 0 ? '+' : '') + s.avgR.toFixed(3)} PF${s.pf.toFixed(2)}` : '   0';
  console.log(JSON.stringify({ cfg: process.argv[3] || 'BASE', line: `ALL ${q(a)} sumR${a.sumR.toFixed(1).padStart(6)} DD${a.dd.toFixed(1).padStart(5)} | TRN ${q(tr)} | TST ${q(te)}` })); process.exit(0);
}
const cfgs = process.argv.slice(2); let run = 0, out = [], idx = 0; const P = +(process.env.P || 4);
function next() { if (idx >= cfgs.length) return; const c = cfgs[idx++]; run++; const p = spawn('node', [__filename, '--one', c], { env: process.env }); let s = ''; p.stdout.on('data', (d) => s += d); p.on('close', () => { run--; try { const j = JSON.parse(s.trim().split('\n').pop()); console.log(j.cfg.padEnd(34), j.line); } catch (e) { console.log(c, 'ERR', s.slice(0, 200)); } next(); }); }
for (let i = 0; i < P; i++) next();
