// เทียบ engine บนราคาจริง: node tools/bench.js prices.json [--set k=v ...] [--json out]
const fs = require('fs'); const E = require('../app/engine.js');
const args = process.argv.slice(2); const file = (args[0] && !args[0].startsWith('--')) ? args[0] : '/home/claude/prices.json';
const sets = []; for (let i = 0; i < args.length; i++) if (args[i] === '--set') sets.push(args[++i]);
const raw = JSON.parse(fs.readFileSync(file, 'utf8')).data;
const COST = { crypto: 0.001, fx: 0.0001 }, FXP = { EURUSD: 1e-5, GBPUSD: 1e-5, USDJPY: 1e-3 };
const BASE = JSON.parse(JSON.stringify(E.CFG));
function apply(extra) { Object.assign(E.CFG, JSON.parse(JSON.stringify(BASE))); for (const s of sets.concat(extra || [])) { const [k, v] = s.split('='); E.CFG[k] = JSON.parse(v); } }
function runAll(extra) {
  const all = [];
  for (const sym of Object.keys(raw)) {
    const kind = FXP[sym] ? 'fx' : 'crypto';
    apply(extra); E.CFG.spreadPct = /^GOLD/.test(sym) ? 0.0001 : COST[kind];   // ทอง = ต้นทุนแบบสเปรดโบรกเกอร์ 0.01% (แอปนับ XAUUSD เป็น fx) ไม่ใช่ crypto 0.1% 
    const cs = raw[sym].map((k) => ({ t: k[0], o: k[1], h: k[2], l: k[3], c: k[4] }));
    const o = E.run({ m5: cs }, { kind, sym, point: 0 });
    for (const x of o.res) all.push({ sym, t: x.t, r: x.r, win: x.win, dir: x.dir, strat: x.strat, score: x.score, kind: x.kind });
  }
  return all.sort((a, b) => a.t - b.t);
}
function sum(a) { const n = a.length; if (!n) return { n: 0 }; let eq = 0, pk = 0, dd = 0, gw = 0, gl = 0, w = 0; for (const x of a) { eq += x.r; pk = Math.max(pk, eq); dd = Math.max(dd, pk - eq); if (x.r > 0) gw += x.r; else gl -= x.r; if (x.r > 0) w++; }
  const m = eq / n, sd = Math.sqrt(a.reduce((s, x) => s + (x.r - m) ** 2, 0) / Math.max(1, n - 1)); return { n, win: w / n, avgR: m, sumR: eq, pf: gl ? gw / gl : Infinity, dd, t: sd ? m / sd * Math.sqrt(n) : 0 }; }
const f = (s) => s.n ? `n=${String(s.n).padStart(5)} win=${(100 * s.win).toFixed(1)}% avgR=${s.avgR.toFixed(3).padStart(7)} sumR=${s.sumR.toFixed(1).padStart(7)} PF=${s.pf.toFixed(2)} DD=${s.dd.toFixed(1)} t=${s.t.toFixed(2)}` : 'n=0';
module.exports = { runAll, sum, f, raw };
if (require.main === module) {
  const all = runAll(); const T0 = all[0].t, T1 = all[all.length - 1].t, cut = T0 + (T1 - T0) * 0.6;
  console.log('ALL ', f(sum(all)));
  console.log('TRN ', f(sum(all.filter((x) => x.t < cut)))); console.log('TST ', f(sum(all.filter((x) => x.t >= cut))));
  const by = {}; for (const x of all) (by[x.sym] = by[x.sym] || []).push(x); for (const k in by) console.log(k.padEnd(9), f(sum(by[k])));
  const bs = {}; for (const x of all) (bs[x.strat] = bs[x.strat] || []).push(x); for (const k in bs) console.log('strat', String(k).padEnd(11), f(sum(bs[k])));
}
